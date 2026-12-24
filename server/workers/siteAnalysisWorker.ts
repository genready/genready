import { db } from '../db';
import { pageBlockedByFirewall } from '@shared/firewallCheck';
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
import { computeSiteChecks } from '../services/siteChecks';
import { reconcileSiteAnalysisFindings } from '../services/findings/reconcileSiteAnalysis';
import { emailSiteRunRegressions } from '../services/regressionAlerts';
import { fetchRobotsTxt } from '../utils/crawlFetchers';
import type { ClassifiedUrl } from '../services/siteAnalysisService';
import type { SiteChecks } from '@shared/siteChecks';
import type { SectionSnapshot } from '@shared/sections';

const CONCURRENT_PER_DOMAIN = 3;

/** Site runs with a worker loop alive in this process (PM2 runs one instance). */
const liveRuns = new Set<string>();
/** Runs resumed while their previous loop was still finishing in-flight pages. */
const restartRequested = new Set<string>();

/**
 * Starts the worker loop for a site run, unless one is already alive.
 *
 * Pause only stops a loop between pages, so a quick Pause then Resume used to
 * start a second loop beside the first. The new loop reset the old loop's
 * in-flight pages to pending and ran them again, and both loops then worked
 * through the rest: every page counted twice, and twice the pages in memory at
 * once (on 2026-10-07 that pushed production past its memory limit 21 times).
 * Now a resume during wind-down is remembered, and acted on once the old loop
 * has returned: by then nothing is in flight.
 */
export async function startSiteAnalysis(siteAnalysisId: string): Promise<void> {
  if (liveRuns.has(siteAnalysisId)) {
    restartRequested.add(siteAnalysisId);
    return;
  }
  liveRuns.add(siteAnalysisId);
  void run(siteAnalysisId)
    .catch(async (err) => {
      await db
        .update(siteAnalyses)
        .set({ status: 'failed', errorMessage: String((err as Error)?.message ?? err) })
        .where(eq(siteAnalyses.id, siteAnalysisId));
      emitUpdate({ siteAnalysisId, type: 'failed', payload: { error: String(err) } });
    })
    .finally(async () => {
      liveRuns.delete(siteAnalysisId);
      if (!restartRequested.delete(siteAnalysisId)) return;
      // The old loop may have seen the resume in time and finished the run.
      // Only a run still waiting to analyze needs a new loop.
      if ((await currentStatus(siteAnalysisId)) === 'analyzing') {
        await startSiteAnalysis(siteAnalysisId);
      }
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
async function currentStatus(siteAnalysisId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ status: siteAnalyses.status })
    .from(siteAnalyses)
    .where(eq(siteAnalyses.id, siteAnalysisId));
  return row?.status;
}

async function isPaused(siteAnalysisId: string): Promise<boolean> {
  return (await currentStatus(siteAnalysisId)) === 'paused';
}

// Exported (in addition to being used internally by startSiteAnalysis) so
// tests can await a single run to completion/rejection directly, rather
// than reaching into the fire-and-forget wrapper below.
export async function run(siteAnalysisId: string): Promise<void> {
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
    while (true) {
      // Cheap, non-atomic peek: lets a worker skip the isPaused round-trip
      // once the queue is already drained. Purely an optimization -- the
      // authoritative bounds check is the one right after the claim below.
      if (idx >= pendingPages.length) return;

      // Pause is checked BEFORE claiming a page, not after. If we claimed a
      // page (advanced idx) and only then discovered we were paused, we'd
      // have to choose between processing a page we said we wouldn't
      // (undermining "pause takes effect between pages") or abandoning a
      // claimed page without running it -- but its DB row is still
      // 'pending' (only runOnePage flips it to 'running'), so on resume the
      // fresh query would pick it up again anyway. Still, checking first
      // means no page is ever claimed-and-abandoned in the same run: a
      // worker either fully processes the page it claims, or it never
      // claims one. That preserves "any in-flight page finishes" cleanly
      // and keeps pausedAfterThisRun meaningful.
      if (await isPaused(siteAnalysisId)) {
        pausedAfterThisRun = true;
        return;
      }

      // Claim the index synchronously -- no `await` between reading `idx`
      // and incrementing it, and none between the bounds check and the
      // array read. That closes the tail race: with N workers racing to
      // grab the last item, only one of them can observe a given `myIdx`
      // value, so `page` is never undefined here.
      const myIdx = idx++;
      if (myIdx >= pendingPages.length) return;
      const page = pendingPages[myIdx];

      try {
        await runOnePage(sa.userId, sa.domainId, siteAnalysisId, page);
      } catch (err) {
        // Defensive: even though `page` can no longer be undefined given
        // the atomic claim above, this catch must never itself throw --
        // doing so would escape nextWorker, reject the Promise.all below,
        // and fail the whole analysis over a single page's error. Guard
        // every field access so a malformed `page` degrades to a logged,
        // per-page failure instead of a run-wide one.
        const url = page?.url ?? 'unknown';
        console.error(`page ${url} failed`, err);
        if (page?.id) {
          await db
            .update(siteAnalysisPages)
            .set({ status: 'failed' })
            .where(eq(siteAnalysisPages.id, page.id));
        }
        await db.execute(
          sql`UPDATE site_analyses SET failed_pages = failed_pages + 1 WHERE id = ${siteAnalysisId}`,
        );
        emitUpdate({
          siteAnalysisId,
          type: 'page_failed',
          payload: { url },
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
        sectionId: page.sectionId,
      },
    ];
  });

  const agg = aggregateScores(scores, (sa.sections as SectionSnapshot[] | null) ?? null);

  // Site checks: never allowed to fail the run. Errors inside individual
  // checks are captured per-check; a total failure stores null.
  let siteChecksResult: SiteChecks | null = null;
  try {
    const [domainRow] = await db.select().from(domains).where(eq(domains.id, sa.domainId));
    if (domainRow) {
      const robots = await fetchRobotsTxt(domainRow.hostname, `https://${domainRow.hostname}`);
      const discovered = ((sa.discoveredUrls as ClassifiedUrl[] | null) ?? []).map((d) => ({
        url: d.url,
        pageType: d.pageType as string,
      }));
      const checkPages = completedPages.map((p) => {
        const report = p.analysisReportId ? reportsById.get(p.analysisReportId) : undefined;
        const det = (report?.deterministicData ?? {}) as {
          schema_analysis?: { schema_types_found?: string[] };
          agent_readiness_analysis?: Record<string, unknown>;
          crawlability_analysis?: {
            wafAnalysis?: { status: 'Pass' | 'Warn' | 'Fail'; message: string };
            botRefusal?: { status: number };
          };
        };
        return {
          url: p.url,
          pageType: p.pageType,
          schemaTypesFound: det.schema_analysis?.schema_types_found ?? [],
          agentReadiness: det.agent_readiness_analysis,
          // Same signal that caps this page's crawlability score at 10, so
          // the AI access card cannot report a clean pass while the score
          // says the page is unreachable.
          wafBlocked: pageBlockedByFirewall(det.crawlability_analysis),
        };
      });
      siteChecksResult = await computeSiteChecks({
        hostname: domainRow.hostname,
        robotsTxt: robots.content,
        robotsUnread: robots.status === 'error',
        discovered,
        pages: checkPages,
      });
    }
  } catch (err) {
    console.warn('[site-analysis] site checks failed, completing run without them', err);
  }

  await db
    .update(siteAnalyses)
    .set({
      status: 'complete',
      completedAt: new Date(),
      aggregateScores: agg,
      siteChecks: siteChecksResult,
    })
    .where(eq(siteAnalyses.id, siteAnalysisId));

  emitUpdate({ siteAnalysisId, type: 'completed', payload: { aggregate: agg } });

  // Fire-and-forget completion email. Failures are logged but must not
  // poison the main site-analysis flow. A re-scan is a few pages the user is
  // watching on screen, up to 10 a day, so it sends none.
  if (sa.kind !== 'rescan') {
    void sendCompletionEmail(siteAnalysisId, sa.userId, sa.domainId, agg).catch((err) => {
      console.warn('[site-analysis] completion email failed', err);
    });
  }

  // Same rule for remembering the findings: an agent resuming tomorrow should
  // see which site-wide fixes held, but failing to write that down must not
  // fail the run. Every page job, and its reconcile, has settled by now, so the
  // regression email can count the pages' regressions as well as the site's.
  void reconcileSiteAnalysisFindings(siteAnalysisId)
    .then((siteResult) => emailSiteRunRegressions(siteAnalysisId, siteResult))
    .catch((err) => {
      console.warn('[site-analysis] finding reconciliation or regression email failed', err);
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
