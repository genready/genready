/**
 * The open problems of the pages that a site run could not scan.
 *
 * A site finding covers many pages. When a page with the problem gave no
 * result, the run does not show the problem, but nobody fixed it. Without this,
 * the finding would close, and the next good scan would report a regression.
 */
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../../db';
import { siteAnalysisPages } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import { normalizeTarget, targetKey } from './fingerprint';
import { ownerKeyForDomain, ownerKeyForOrigin } from './store';

export async function openRulesOfUnscannedPages(run: {
  id: string;
  userId: string;
  domainId: string;
  failedPages: number;
}): Promise<Set<string>> {
  if (!run.failedPages) return new Set();
  const pages = await db
    .select({ url: siteAnalysisPages.url })
    .from(siteAnalysisPages)
    .where(
      and(eq(siteAnalysisPages.siteAnalysisId, run.id), eq(siteAnalysisPages.status, 'failed')),
    );
  if (pages.length === 0) return new Set();

  // A page groups under its domain only when the domain is verified.
  const owners = [
    ownerKeyForDomain(run.domainId),
    ...new Set(pages.map((page) => ownerKeyForOrigin(page.url))),
  ];
  const rows = await db
    .select({ ruleId: findings.ruleId })
    .from(findings)
    .where(
      and(
        eq(findings.userId, run.userId),
        inArray(findings.ownerKey, owners),
        inArray(
          findings.targetKey,
          pages.map((page) => targetKey(normalizeTarget(page.url))),
        ),
        ne(findings.status, 'verified'),
      ),
    );
  return new Set(rows.map((row) => row.ruleId));
}
