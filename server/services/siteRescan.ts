import { eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import { domains, siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import type { RescanIssue, RescanOf, RescanPageState } from '@shared/rescan';
import { RESCAN_PAGE_CAP } from '@shared/plans';
import { hasScanResult } from '@shared/scanResult';
import { belongsToHost, PAGE_TYPE_WEIGHTS, startTargetedAnalysis } from './siteAnalysisService';
import { findLatestCompleteRun } from './siteFixPlanLoader';
import { classifyByUrlPattern } from './pageTypeDetector';
import { pageIssueItem } from './domainIssuesAggregator';

type PageRow = typeof siteAnalysisPages.$inferSelect;

export interface PlannedPage {
  url: string;
  pageType: string;
  weight: string;
  sectionId: string | null;
  status: 'pending' | 'complete' | 'failed';
  analysisReportId: string | null;
}

export interface RescanPlan {
  pages: PlannedPage[];
  /** Pages that will be analyzed again. */
  rescanned: number;
  /** Copied pages that already have a result. */
  completed: number;
  failed: number;
}

/**
 * The pages of a re-scan run: every page of the base run, with the chosen
 * URLs set back to pending and the rest copied with their existing result.
 * The worker analyzes only pending pages and then aggregates all completed
 * ones, so the run is a complete site report in which only the re-scanned
 * pages changed. A URL the base run did not have is added as a new page. A page
 * whose report the user deleted has nothing to copy, so it is left out.
 */
export function planRescanPages(
  basePages: readonly Pick<
    PageRow,
    'url' | 'pageType' | 'weight' | 'sectionId' | 'status' | 'analysisReportId'
  >[],
  urls: readonly string[],
  classify: (url: string) => string,
  existingReports: Pick<ReadonlySet<string>, 'has'>,
): RescanPlan {
  const wanted = new Set(urls);
  const pages: PlannedPage[] = [];
  let completed = 0;
  let failed = 0;

  for (const base of basePages) {
    if (wanted.has(base.url)) {
      wanted.delete(base.url);
      pages.push({
        url: base.url,
        pageType: base.pageType,
        weight: base.weight,
        sectionId: base.sectionId,
        status: 'pending',
        analysisReportId: null,
      });
    } else if (base.analysisReportId && !existingReports.has(base.analysisReportId)) {
      continue;
    } else if (base.status === 'complete' || base.status === 'failed') {
      if (base.status === 'complete') completed++;
      else failed++;
      pages.push({
        url: base.url,
        pageType: base.pageType,
        weight: base.weight,
        sectionId: base.sectionId,
        status: base.status,
        analysisReportId: base.analysisReportId,
      });
    }
  }

  for (const url of wanted) {
    const pageType = classify(url);
    pages.push({
      url,
      pageType,
      weight: String(PAGE_TYPE_WEIGHTS[pageType as keyof typeof PAGE_TYPE_WEIGHTS] ?? 1),
      sectionId: null,
      status: 'pending',
      analysisReportId: null,
    });
  }

  return { pages, rescanned: pages.length - completed - failed, completed, failed };
}

/**
 * Start a re-scan of a few pages of a site, merged into its last complete run.
 * With no complete run to merge into, it falls back to a standalone run of
 * just these pages, marked as a rescan so it does not use the weekly run.
 */
/**
 * A page report's state for the re-scan page: its score and, when an issue
 * was named, whether the page carries it. Shared by the "before" snapshot
 * taken here and the "after" state the re-scan view computes.
 */
export function pageRescanState(
  report:
    | (Record<string, unknown> & { id: string; status?: string | null; finalScores?: unknown })
    | null
    | undefined,
  metric: string | null,
): RescanPageState | null {
  if (!report) return null;
  const overall = (report.finalScores as { overall?: number } | null)?.overall;
  // An empty report shows every issue, so without a result the state is unknown.
  const item = metric && hasScanResult(report) ? pageIssueItem(report, metric) : undefined;
  return {
    reportId: report.id,
    score: typeof overall === 'number' ? Math.round(overall) : null,
    hasIssue: metric && item !== undefined ? item !== null : null,
    problem: item ? item.problem : null,
  };
}

export async function startRescan(
  userId: string,
  domainId: string,
  urls: readonly string[],
  issue: RescanIssue | null = null,
): Promise<{ siteAnalysisId: string; accepted: number }> {
  const [domainRow] = await db.select().from(domains).where(eq(domains.id, domainId));
  if (!domainRow || domainRow.userId !== userId) throw new Error('domain not found');

  const own = [...new Set(urls)].filter((u) => belongsToHost(u, domainRow.hostname));
  if (own.length === 0) throw new Error('no valid URLs for this domain');
  const chosen = own.slice(0, RESCAN_PAGE_CAP);

  const base = await findLatestCompleteRun(domainId);
  if (!base) {
    const started = await startTargetedAnalysis(
      userId,
      domainId,
      chosen,
      RESCAN_PAGE_CAP,
      'rescan',
    );
    const rescanOf: RescanOf = {
      baseRunId: null,
      baseScore: null,
      issue,
      pages: chosen.map((url) => ({ url, before: null })),
    };
    await db
      .update(siteAnalyses)
      .set({ rescanOf })
      .where(eq(siteAnalyses.id, started.siteAnalysisId));
    return started;
  }

  const basePages = await db
    .select()
    .from(siteAnalysisPages)
    .where(eq(siteAnalysisPages.siteAnalysisId, base.id));
  const baseReportIds = basePages.flatMap((p) => (p.analysisReportId ? [p.analysisReportId] : []));
  const baseReports =
    baseReportIds.length > 0
      ? await db
          .select({ id: analysisReports.id })
          .from(analysisReports)
          .where(inArray(analysisReports.id, baseReportIds))
      : [];
  const plan = planRescanPages(
    basePages,
    chosen,
    (u) => classifyByUrlPattern(u, domainRow.hostname),
    new Set(baseReports.map((r) => r.id)),
  );

  // Each re-scanned page's state now, before the re-scan replaces its report.
  // Taken once here, so the re-scan page never has to reload the old reports.
  const beforeIds = plan.pages
    .filter((p) => p.status === 'pending')
    .map((p) => basePages.find((b) => b.url === p.url)?.analysisReportId)
    .filter((id): id is string => !!id);
  const beforeReports =
    beforeIds.length > 0
      ? await db.select().from(analysisReports).where(inArray(analysisReports.id, beforeIds))
      : [];
  const reportById = new Map(beforeReports.map((r) => [r.id, r]));
  const rescanOf: RescanOf = {
    baseRunId: base.id,
    baseScore: (base.aggregateScores as { overall?: number } | null)?.overall ?? null,
    issue,
    pages: plan.pages
      .filter((p) => p.status === 'pending')
      .map((p) => {
        const reportId = basePages.find((b) => b.url === p.url)?.analysisReportId;
        return {
          url: p.url,
          before: pageRescanState(
            reportId ? reportById.get(reportId) : null,
            issue?.metric ?? null,
          ),
        };
      }),
  };

  const [row] = await db
    .insert(siteAnalyses)
    .values({
      domainId,
      userId,
      kind: 'rescan',
      rescanOf,
      status: 'queued',
      discoveredUrls: base.discoveredUrls,
      selectedUrls: base.selectedUrls,
      sampledUrls: base.sampledUrls,
      sections: base.sections,
      pageTypeDistribution: base.pageTypeDistribution,
      totalPages: plan.pages.length,
      completedPages: plan.completed,
      failedPages: plan.failed,
      startedAt: new Date(),
    })
    .returning();

  await db
    .insert(siteAnalysisPages)
    .values(plan.pages.map((p) => ({ ...p, siteAnalysisId: row.id })));

  return { siteAnalysisId: row.id, accepted: plan.rescanned };
}
