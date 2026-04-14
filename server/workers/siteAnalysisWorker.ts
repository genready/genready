import { db } from '../db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { siteAnalyses, siteAnalysisPages } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import { runAnalysisJobAndWait } from './analysisWorker';
import {
  aggregateScores,
  PAGE_TYPE_WEIGHTS,
  type PageReportScores,
} from '../services/siteAnalysisService';
import type { PageType } from '../services/pageTypeDetector';
import { emitUpdate } from '../events/siteAnalysisEvents';

const CONCURRENT_PER_DOMAIN = 3;

export async function startSiteAnalysis(siteAnalysisId: string): Promise<void> {
  void run(siteAnalysisId).catch(async (err) => {
    await db
      .update(siteAnalyses)
      .set({ status: 'failed', errorMessage: String((err as Error)?.message ?? err) })
      .where(eq(siteAnalyses.id, siteAnalysisId));
    emitUpdate({ siteAnalysisId, type: 'failed', payload: { error: String(err) } });
  });
}

async function run(siteAnalysisId: string): Promise<void> {
  const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, siteAnalysisId));
  if (!sa) throw new Error('site analysis not found');

  await db
    .update(siteAnalyses)
    .set({ status: 'analyzing', startedAt: new Date() })
    .where(eq(siteAnalyses.id, siteAnalysisId));

  const pendingPages = await db
    .select()
    .from(siteAnalysisPages)
    .where(eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId));

  // Concurrency-bounded page runner
  let idx = 0;
  async function nextWorker(): Promise<void> {
    while (idx < pendingPages.length) {
      const page = pendingPages[idx++];
      try {
        await runOnePage(sa.userId, sa.domainId, siteAnalysisId, page);
      } catch (err) {
        console.error(`page ${page.url} failed`, err);
        await db
          .update(siteAnalysisPages)
          .set({ status: 'failed' })
          .where(eq(siteAnalysisPages.id, page.id));
        await db.execute(
          sql`UPDATE site_analyses SET failed_pages = failed_pages + 1 WHERE id = ${siteAnalysisId}`,
        );
        emitUpdate({
          siteAnalysisId,
          type: 'page_failed',
          payload: { url: page.url },
        });
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENT_PER_DOMAIN }, () => nextWorker()));

  // Aggregation — pull all completed pages
  const completedPages = await db
    .select()
    .from(siteAnalysisPages)
    .where(
      and(
        eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId),
        eq(siteAnalysisPages.status, 'complete'),
      ),
    );

  const reportIds = completedPages
    .map((p) => p.analysisReportId)
    .filter((id): id is string => !!id);

  const reports =
    reportIds.length > 0
      ? await db.select().from(analysisReports).where(inArray(analysisReports.id, reportIds))
      : [];

  const reportsById = new Map(reports.map((r) => [r.id, r]));
  const scores: PageReportScores[] = completedPages.flatMap((page) => {
    if (!page.analysisReportId) return [];
    const report = reportsById.get(page.analysisReportId);
    if (!report) return [];
    const fs = (report.finalScores ?? {}) as {
      overall?: number;
      content_score?: number;
      crawlability_score?: number;
    };
    return [
      {
        pageType: page.pageType as PageType,
        overall: Number(fs.overall ?? 0),
        content: Number(fs.content_score ?? 0),
        crawlability: Number(fs.crawlability_score ?? 0),
      },
    ];
  });

  const agg = aggregateScores(scores);

  await db
    .update(siteAnalyses)
    .set({
      status: 'complete',
      completedAt: new Date(),
      aggregateScores: agg,
    })
    .where(eq(siteAnalyses.id, siteAnalysisId));

  emitUpdate({ siteAnalysisId, type: 'completed', payload: { aggregate: agg } });
}

async function runOnePage(
  userId: string,
  domainId: string,
  siteAnalysisId: string,
  page: typeof siteAnalysisPages.$inferSelect,
): Promise<void> {
  // Create a new analysis_report row linked to this domain
  const [report] = await db
    .insert(analysisReports)
    .values({
      userId,
      url: page.url,
      status: 'processing',
      domainId,
    })
    .returning();

  // Link the site_analysis_page to this report
  await db
    .update(siteAnalysisPages)
    .set({ status: 'running', analysisReportId: report.id })
    .where(eq(siteAnalysisPages.id, page.id));

  // Run the existing single-page pipeline and wait for it to finish. The
  // public `startAnalysisWorker` is fire-and-forget — awaiting it would
  // return immediately and leave the report in a pending state while the
  // site-analysis worker marches on and marks the page "complete".
  await runAnalysisJobAndWait(report.id);

  // Mark page complete
  await db
    .update(siteAnalysisPages)
    .set({ status: 'complete' })
    .where(eq(siteAnalysisPages.id, page.id));

  // Atomically increment completed count
  await db.execute(
    sql`UPDATE site_analyses SET completed_pages = completed_pages + 1 WHERE id = ${siteAnalysisId}`,
  );

  emitUpdate({
    siteAnalysisId,
    type: 'page_completed',
    payload: { url: page.url, reportId: report.id, pageType: page.pageType },
  });
}
