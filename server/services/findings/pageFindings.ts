/**
 * What GenReady knows about the pages of a domain, by page: the findings, and which pages it
 * ever scanned. The Search Console view and the AI bot view join their pages with it.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import { analysisReports } from '@shared/schemas/reports';
import { normalizeUrl } from '../spiderUrlUtils';
import { ownerKeyForDomain } from './store';

/**
 * One key for a page, so a URL from Google or Cloudflare and a finding's primary URL compare
 * equal. normalizeUrl (the spider helper) drops the hash, tracking params and
 * a trailing slash and lowercases the host. Scheme and a leading www are also
 * folded: a Domain property reports one canonical form, a scan may store
 * another.
 */
export function pageKey(url: string): string {
  const normalized = normalizeUrl(url, url) ?? url.trim();
  return normalized.replace(/^https?:\/\/(www\.)?/i, '');
}

export interface PageFindings {
  open: number;
  reportId?: string;
  reportSeenAt: number;
}

/** Findings of the domain, by page: open count and the report of the latest finding that has one. */
export async function loadPageFindings(
  userId: string,
  domainId: string,
): Promise<{ any: boolean; byPage: Map<string, PageFindings> }> {
  const rows = await db
    .select({
      primaryUrl: findings.primaryUrl,
      status: findings.status,
      lastSeenAt: findings.lastSeenAt,
      lastSeenReportId: findings.lastSeenReportId,
    })
    .from(findings)
    .where(and(eq(findings.userId, userId), eq(findings.ownerKey, ownerKeyForDomain(domainId))));

  const byPage = new Map<string, PageFindings>();
  for (const row of rows) {
    if (!row.primaryUrl) continue;
    const key = pageKey(row.primaryUrl);
    const entry = byPage.get(key) ?? { open: 0, reportSeenAt: -1 };
    if (row.status === 'open' || row.status === 'regressed') entry.open += 1;
    const seenAt = row.lastSeenAt ? new Date(row.lastSeenAt).getTime() : 0;
    if (row.lastSeenReportId && seenAt > entry.reportSeenAt) {
      entry.reportId = row.lastSeenReportId;
      entry.reportSeenAt = seenAt;
    }
    byPage.set(key, entry);
  }
  return { any: rows.length > 0, byPage };
}

/** The forms a scan can have stored a page under: scheme, www and a trailing slash. */
function urlVariants(url: string): string[] {
  const bare = pageKey(url).replace(/\/$/, '');
  return ['https://', 'https://www.', 'http://', 'http://www.'].flatMap((prefix) => [
    `${prefix}${bare}`,
    `${prefix}${bare}/`,
  ]);
}

/**
 * The page keys of the URLs that GenReady scanned: the user has a complete report of the page,
 * or a site analysis of the domain completed it. The age of the scan does not matter. The
 * query has 8 forms of each URL, so the caller gives a short list.
 */
export async function scannedPageKeys(
  userId: string,
  domainId: string,
  urls: string[],
): Promise<Set<string>> {
  if (urls.length === 0) return new Set();
  const variants = [...new Set(urls.flatMap(urlVariants))];
  const [reports, pages] = await Promise.all([
    db
      .select({ url: analysisReports.url })
      .from(analysisReports)
      .where(
        and(
          eq(analysisReports.userId, userId),
          eq(analysisReports.status, 'complete'),
          inArray(analysisReports.url, variants),
        ),
      ),
    db
      .select({ url: siteAnalysisPages.url })
      .from(siteAnalysisPages)
      .innerJoin(siteAnalyses, eq(siteAnalyses.id, siteAnalysisPages.siteAnalysisId))
      .where(
        and(
          eq(siteAnalyses.userId, userId),
          eq(siteAnalyses.domainId, domainId),
          eq(siteAnalysisPages.status, 'complete'),
          inArray(siteAnalysisPages.url, variants),
        ),
      ),
  ]);
  return new Set([...reports, ...pages].map((r) => pageKey(r.url)));
}
