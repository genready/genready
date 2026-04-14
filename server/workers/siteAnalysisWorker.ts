import { db } from '../db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { siteAnalyses, siteAnalysisPages, domains } from '@shared/schemas/domains';
import { analysisReports } from '@shared/schemas/reports';
import { users } from '@shared/schemas/auth';
import { runAnalysisJobAndWait } from './analysisWorker';
import {
  aggregateScores,
  PAGE_TYPE_WEIGHTS,
  type PageReportScores,
} from '../services/siteAnalysisService';
import type { PageType } from '../services/pageTypeDetector';
import { emitUpdate } from '../events/siteAnalysisEvents';
import { sendSiteAnalysisCompletedEmail } from '../services/emailNotifications';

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

export async function resumeSiteAnalysis(siteAnalysisId: string): Promise<void> {
  await db
    .update(siteAnalyses)
    .set({ status: 'analyzing' })
    .where(eq(siteAnalyses.id, siteAnalysisId));
  emitUpdate({ siteAnalysisId, type: 'resumed' });
  await startSiteAnalysis(siteAnalysisId);
}

// Cooperative pause: the per-domain worker loop checks the current status in
// the database before starting each new page. Setting status='paused' causes
// any in-flight page to finish its current iteration and then exit cleanly.
async function isPaused(siteAnalysisId: string): Promise<boolean> {
  const [row] = await db
    .select({ status: siteAnalyses.status })
    .from(siteAnalyses)
    .where(eq(siteAnalyses.id, siteAnalysisId));
  return row?.status === 'paused';
}

async function run(siteAnalysisId: string): Promise<void> {
  const [sa] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, siteAnalysisId));
  if (!sa) throw new Error('site analysis not found');

  await db
    .update(siteAnalyses)
    .set({ status: 'analyzing', startedAt: sa.startedAt ?? new Date() })
    .where(eq(siteAnalyses.id, siteAnalysisId));

  // Resume-aware: only process pages that have not already completed or
  // failed on a previous run. Running pages from a previous worker crash
  // are reclaimed as pending.
  await db
    .update(siteAnalysisPages)
    .set({ status: 'pending' })
    .where(
      and(
        eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId),
        eq(siteAnalysisPages.status, 'running'),
      ),
    );

  const pendingPages = await db
    .select()
    .from(siteAnalysisPages)
    .where(
      and(
        eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId),
        eq(siteAnalysisPages.status, 'pending'),
      ),
    );

  // Concurrency-bounded page runner
  let idx = 0;
  let pausedAfterThisRun = false;

  async function nextWorker(): Promise<void> {
    while (idx < pendingPages.length) {
      if (await isPaused(siteAnalysisId)) {
        pausedAfterThisRun = true;
        return;
      }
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

  if (pausedAfterThisRun) {
    emitUpdate({ siteAnalysisId, type: 'paused' });
    return;
  }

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

  // Fire-and-forget completion email. Failures are logged but must not
  // poison the main site-analysis flow.
  void sendCompletionEmail(siteAnalysisId, sa.userId, sa.domainId, agg).catch((err) => {
    console.warn('[site-analysis] completion email failed', err);
  });
}

async function sendCompletionEmail(
  siteAnalysisId: string,
  userId: string,
  domainId: string,
  agg: ReturnType<typeof aggregateScores>,
): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user?.email) return;
  const [domain] = await db.select().from(domains).where(eq(domains.id, domainId));
  if (!domain) return;
  await sendSiteAnalysisCompletedEmail({
    to: user.email,
    hostname: domain.hostname,
    overall: agg.overall,
    content: agg.content,
    crawlability: agg.crawlability,
    domainId,
    siteAnalysisId,
  });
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
  // `skipScreenshot: true` avoids burning N screenshot credits on a bulk
  // run; the single-page report page triggers capture lazily on first open.
  await runAnalysisJobAndWait(report.id, { skipScreenshot: true });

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
