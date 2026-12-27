import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db';
import { domains, siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import {
  rescanVerdict,
  type RescanOf,
  type RescanPageState,
  type RescanView,
} from '@shared/rescan';
import { pageRescanState } from './siteRescan';
import { setBounded } from '../utils/setBounded';

const leanRun = {
  id: siteAnalyses.id,
  domainId: siteAnalyses.domainId,
  kind: siteAnalyses.kind,
  status: siteAnalyses.status,
  createdAt: siteAnalyses.createdAt,
  aggregateScores: siteAnalyses.aggregateScores,
  rescanOf: siteAnalyses.rescanOf,
};
type RunRow = {
  [K in keyof typeof leanRun]: (typeof siteAnalyses.$inferSelect)[K];
};

/**
 * The user's re-scan run, with only the columns the re-scan page needs. A
 * re-scan carries a copy of the base run's discovered URLs (up to 20,000) for
 * its site checks, and this route is polled, so it must never load them.
 */
export async function loadOwnedRescan(id: string, userId: string): Promise<RunRow | null> {
  const rows = await db
    .select(leanRun)
    .from(siteAnalyses)
    .innerJoin(domains, eq(domains.id, siteAnalyses.domainId))
    .where(
      and(
        eq(siteAnalyses.id, id),
        eq(siteAnalyses.userId, userId),
        eq(siteAnalyses.kind, 'rescan'),
        isNull(domains.archivedAt),
      ),
    );
  return rows[0] ?? null;
}

/**
 * A finished report never changes, so its state for an issue is computed once
 * and kept. The re-scan page polls every few seconds; without this, every poll
 * would reload up to 25 full reports.
 */
const afterCache = new Map<string, RescanPageState | null>();
const AFTER_CACHE_MAX = 1000;

/** Test hook. */
export function clearRescanViewCache(): void {
  afterCache.clear();
}

/**
 * What the re-scan page shows: only the re-scanned pages, each with its state
 * before and after and a verdict for the issue, plus the site score change.
 */
export async function buildRescanView(run: RunRow): Promise<RescanView> {
  const rescanOf = (run.rescanOf as RescanOf | null) ?? null;
  const metric = rescanOf?.issue?.metric ?? null;

  const pages = await db
    .select()
    .from(siteAnalysisPages)
    .where(eq(siteAnalysisPages.siteAnalysisId, run.id));

  // Which pages were re-scanned. Runs from before rescan_of existed did not
  // record it: their re-scanned pages are the ones whose report is newer
  // than the run.
  let rescannedUrls: string[];
  if (rescanOf) {
    rescannedUrls = rescanOf.pages.map((p) => p.url);
  } else {
    const ids = pages.map((p) => p.analysisReportId).filter((id): id is string => !!id);
    const created =
      ids.length > 0
        ? await db
            .select({ id: analysisReports.id, createdAt: analysisReports.createdAt })
            .from(analysisReports)
            .where(inArray(analysisReports.id, ids))
        : [];
    const createdById = new Map(created.map((r) => [r.id, r.createdAt]));
    rescannedUrls = pages
      .filter((p) => {
        if (p.status === 'pending' || p.status === 'running') return true;
        const at = p.analysisReportId ? createdById.get(p.analysisReportId) : undefined;
        return !!at && at >= run.createdAt;
      })
      .map((p) => p.url);
  }

  const beforeByUrl = new Map((rescanOf?.pages ?? []).map((p) => [p.url, p.before]));
  // A page with its old report gave no result in this re-scan: the worker kept
  // the last good one for the site report.
  const pageByUrl = new Map(
    pages.map((p) => {
      const keptOld =
        !!p.analysisReportId && p.analysisReportId === beforeByUrl.get(p.url)?.reportId;
      return [p.url, keptOld ? { ...p, status: 'failed' } : p];
    }),
  );

  // Load only finished reports whose state is not cached yet.
  const keyFor = (reportId: string) => `${reportId}|${metric ?? ''}`;
  const toLoad = rescannedUrls
    .map((url) => pageByUrl.get(url))
    .filter((p) => p?.status === 'complete' && p.analysisReportId)
    .map((p) => p!.analysisReportId!)
    .filter((id) => !afterCache.has(keyFor(id)));
  if (toLoad.length > 0) {
    const reports = await db
      .select()
      .from(analysisReports)
      .where(inArray(analysisReports.id, toLoad));
    const byId = new Map(reports.map((r) => [r.id, r]));
    for (const id of toLoad) {
      setBounded(afterCache, keyFor(id), pageRescanState(byId.get(id), metric), AFTER_CACHE_MAX);
    }
  }

  const views = rescannedUrls.map((url) => {
    const page = pageByUrl.get(url);
    const status = page?.status ?? 'failed';
    const after =
      status === 'complete' && page?.analysisReportId
        ? (afterCache.get(keyFor(page.analysisReportId)) ?? null)
        : null;
    return {
      url,
      verdict: rescanVerdict(status, after?.hasIssue, !!metric),
      before: beforeByUrl.get(url) ?? null,
      after,
    };
  });

  const afterScore =
    run.status === 'complete'
      ? ((run.aggregateScores as { overall?: number } | null)?.overall ?? null)
      : null;

  return {
    id: run.id,
    domainId: run.domainId,
    status: run.status,
    createdAt: run.createdAt.toISOString(),
    issue: rescanOf?.issue ?? null,
    pages: views,
    otherPages: Math.max(0, pages.length - views.length),
    siteScore: { before: rescanOf?.baseScore ?? null, after: afterScore },
  };
}
