/**
 * The open problems of the pages that a site run could not scan.
 *
 * A site finding covers many pages. When a page with the problem gave no
 * result, the run does not show the problem, but nobody fixed it. Without this,
 * the finding would close, and the next good scan would report a regression.
 *
 * A finding must not stay open for ever either: while it is open, the problem
 * can come back without an email. So a page does not hold a finding
 * - when a site check answered the rule in this run,
 * - when the page does not exist any more,
 * - when no scan saw the problem on it for UNSCANNED_PAGE_DAYS.
 */
import { and, eq, gte, inArray, ne } from 'drizzle-orm';
import { db } from '../../db';
import { siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import type { SiteChecks } from '@shared/siteChecks';
import { isPageGone } from '../../workers/analysis/errorDetection';
import { findings } from '@shared/schemas/findings';
import { normalizeTarget, targetKey } from './fingerprint';
import { ownerKeyForDomain, ownerKeyForOrigin } from './store';
import { checkedSiteRules } from './uncheckedRules';

/** One scan can fail, also for a site that is scanned once a month. */
export const UNSCANNED_PAGE_DAYS = 35;

/** The pages of a run without a result that still exist, as far as we know. */
async function existingUnscannedPages(siteAnalysisId: string): Promise<string[]> {
  const pages = await db
    .select({ url: siteAnalysisPages.url, reportId: siteAnalysisPages.analysisReportId })
    .from(siteAnalysisPages)
    .where(
      and(
        eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId),
        eq(siteAnalysisPages.status, 'failed'),
      ),
    );
  const reportIds = pages.flatMap((page) => (page.reportId ? [page.reportId] : []));
  if (reportIds.length === 0) return pages.map((page) => page.url);
  const reports = await db
    .select({ id: analysisReports.id, errorMessage: analysisReports.errorMessage })
    .from(analysisReports)
    .where(inArray(analysisReports.id, reportIds));
  const gone = new Set(reports.filter((r) => isPageGone(r.errorMessage)).map((r) => r.id));
  return pages.filter((p) => !p.reportId || !gone.has(p.reportId)).map((p) => p.url);
}

export async function openRulesOfUnscannedPages(run: {
  id: string;
  userId: string;
  domainId: string;
  failedPages: number;
  siteChecks?: unknown;
}): Promise<Set<string>> {
  if (!run.failedPages) return new Set();
  const urls = await existingUnscannedPages(run.id);
  if (urls.length === 0) return new Set();
  const since = new Date(Date.now() - UNSCANNED_PAGE_DAYS * 24 * 3600 * 1000);

  // A page groups under its domain only when the domain is verified.
  const owners = [ownerKeyForDomain(run.domainId), ...new Set(urls.map(ownerKeyForOrigin))];
  const rows = await db
    .select({ ruleId: findings.ruleId })
    .from(findings)
    .where(
      and(
        eq(findings.userId, run.userId),
        inArray(findings.ownerKey, owners),
        inArray(
          findings.targetKey,
          urls.map((url) => targetKey(normalizeTarget(url))),
        ),
        ne(findings.status, 'verified'),
        gte(findings.lastSeenAt, since),
      ),
    );
  const answered = checkedSiteRules(run.siteChecks as SiteChecks | null);
  return new Set(rows.map((row) => row.ruleId).filter((ruleId) => !answered.has(ruleId)));
}
