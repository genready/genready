/**
 * Loading a run's fix plan: the shared step under every fix-plan surface.
 *
 * The dashboard route and the versioned API must answer with the same plan
 * for the same run, so the pages/reports join, the aggregation and the cache
 * policy live here once rather than being restated per route. Routes are left
 * with auth, ownership and shaping.
 */
import { db } from '../db';
import { siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { isPageGone } from '../workers/analysis/errorDetection';
import { computeDomainIssues } from './domainIssuesAggregator';
import { buildFixPlan, getCachedFixPlan, setCachedFixPlan, type FixPlan } from './fixPlanService';
import type { SectionSnapshot } from '@shared/sections';
import type { SiteChecks } from '@shared/siteChecks';

type SiteAnalysisRow = typeof siteAnalyses.$inferSelect;

/**
 * The newest run of a domain that actually finished, or null.
 *
 * "The domain's fix plan" has to mean a plan built from a full set of pages.
 * A run still discovering or analyzing would produce one that shrinks and
 * reorders under the caller between polls. With `full`, a re-scan does not
 * count: it reads only chosen pages and copies the others.
 */
export async function findLatestCompleteRun(
  domainId: string,
  { full = false } = {},
): Promise<SiteAnalysisRow | null> {
  const rows = await db
    .select()
    .from(siteAnalyses)
    .where(
      and(
        eq(siteAnalyses.domainId, domainId),
        eq(siteAnalyses.status, 'complete'),
        full ? ne(siteAnalyses.kind, 'rescan') : undefined,
      ),
    )
    // The run that finished last is the current picture of the site. A
    // re-scan can finish before an older run that was paused or waiting for
    // curation, and that older run, once done, is the newer report.
    .orderBy(desc(siteAnalyses.completedAt))
    .limit(1);
  return rows[0] ?? null;
}

/** One run by its id, whatever its status. Callers check ownership themselves. */
export async function findRunById(siteAnalysisId: string): Promise<SiteAnalysisRow | null> {
  const rows = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, siteAnalysisId));
  return rows[0] ?? null;
}

/**
 * Pages of a run with a usable name: the page's own H1 where a report
 * measured one, otherwise null so callers can fall back to the URL. Used to
 * list real pages in a generated llms.txt.
 */
export async function loadRunPages(
  siteAnalysisId: string,
): Promise<{ url: string; pageType: string; title: string | null }[]> {
  const rows = await db
    .select({
      url: siteAnalysisPages.url,
      pageType: siteAnalysisPages.pageType,
      deterministicData: analysisReports.deterministicData,
    })
    .from(siteAnalysisPages)
    .leftJoin(analysisReports, eq(siteAnalysisPages.analysisReportId, analysisReports.id))
    .where(eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId));

  return rows.map((row) => {
    const headings = (row.deterministicData as any)?.structural_signals?.heading_details;
    const h1 = Array.isArray(headings)
      ? headings.find((h: any) => h?.level === 1 && typeof h.text === 'string')?.text?.trim()
      : undefined;
    return { url: row.url, pageType: row.pageType, title: h1 || null };
  });
}

/**
 * The pages that the robots.txt check of a run looked at: the scanned ones, and
 * the ones without a result that still exist.
 */
export async function loadRunPageUrls(siteAnalysisId: string): Promise<string[]> {
  const rows = await db
    .select({
      url: siteAnalysisPages.url,
      status: siteAnalysisPages.status,
      errorMessage: analysisReports.errorMessage,
    })
    .from(siteAnalysisPages)
    .leftJoin(analysisReports, eq(siteAnalysisPages.analysisReportId, analysisReports.id))
    .where(
      and(
        eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId),
        inArray(siteAnalysisPages.status, ['complete', 'failed']),
      ),
    );
  return rows
    .filter((row) => row.status === 'complete' || !isPageGone(row.errorMessage))
    .map((row) => row.url);
}

/** Pages of a run, each joined to its analysis report where one exists. */
export async function loadEnrichedPages(siteAnalysisId: string) {
  const pages = await db
    .select()
    .from(siteAnalysisPages)
    .where(eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId));

  const reportIds = pages.map((p) => p.analysisReportId).filter((x): x is string => !!x);
  const reports =
    reportIds.length > 0
      ? await db.select().from(analysisReports).where(inArray(analysisReports.id, reportIds))
      : [];
  const reportsById = new Map(reports.map((r) => [r.id, r]));

  return pages.map((p) => ({
    id: p.id,
    url: p.url,
    pageType: p.pageType,
    status: p.status,
    sectionId: p.sectionId,
    report: p.analysisReportId ? (reportsById.get(p.analysisReportId) ?? null) : null,
  }));
}

export type EnrichedPage = Awaited<ReturnType<typeof loadEnrichedPages>>[number];

/**
 * Build (or return the cached) fix plan for one run.
 *
 * Only a complete run is cached: its inputs are immutable, so the plan is
 * too. Caching a mid-flight run would pin an answer that is still wrong.
 */
export async function loadFixPlanForRun(sa: SiteAnalysisRow): Promise<FixPlan> {
  const cached = getCachedFixPlan(sa.id);
  if (cached) return cached;

  const enriched = await loadEnrichedPages(sa.id);
  const issues = computeDomainIssues(
    enriched as any,
    (sa.sections as SectionSnapshot[] | null) ?? null,
  );
  const fixPlan = buildFixPlan({
    issues,
    checks: (sa.siteChecks as SiteChecks | null) ?? null,
    sections: (sa.sections as SectionSnapshot[] | null) ?? null,
  });

  if (sa.status === 'complete') setCachedFixPlan(sa.id, fixPlan);
  return fixPlan;
}
