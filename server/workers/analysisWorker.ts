import { storage } from '../storage';
import { notifyReportCompleted, notifyReportFailed } from '../services/webhookService';
import { refundApiCredit } from '../services/apiKeyService';
import { pageLanguageFromHtml } from '@shared/pageLanguage';
import { reconcileReportFindings } from '../services/findings/reconcileReport';
import { trackReconcile, awaitReconcile } from './pendingReconciles';
import { db } from '../db';
import { analysisReports } from '@shared/schemas/reports';
import { eq, sql, and, inArray, notInArray } from 'drizzle-orm';
import {
  nextQueuedReport,
  staleQueued,
  MAX_QUEUED_MINUTES,
  QUEUE_TIMEOUT_MESSAGE,
} from './analysis/queuePlace';
import { performDeterministicAnalysis } from '../services/analysisService';
import { aiService } from '../services/ai';
import { aiUnavailableReason, type AiUnavailable } from '../services/ai/unavailable';
import { fetchWithTimeout, fetchWithTiming, UnsafeRedirectError } from '../utils/fetchWithTimeout';
import { readBoundedBody } from '../utils/boundedBody';
import { PAGE_TEXT_MAX_BYTES } from '../services/siteAnalysis/fetchPageText';
import fs from 'fs/promises';
import path from 'path';
import { calculateTotalAIReadinessScore, calculateDetailedContentScore } from '@shared/scoring';
import { buildScoreSnapshot } from './analysis/scoreSnapshot';
import { workerLogger } from '../utils/logger';
import { renderWithBrowser } from '../services/browserRenderer';
import {
  analyzeCrawlability,
  recalculateCrawlabilityWithJsGap,
  recalculateCrawlabilityWithExtractableContent,
  recalculateCrawlabilityWithBotRefusal,
  type BotRefusal,
} from '../services/crawlabilityAnalysis';
import {
  BASIC_FALLBACK,
  EXTRACTABLE_CONTENT_MIN_PERCENT,
  extractableContentPercent,
  measuredExtractableContent,
  type ExtractableContent,
} from '@shared/extractableContent';
import { extractMainText, type MainText } from './analysis/mainText';
import { analyzeAgentReadiness } from '../services/agentReadinessAnalysis';
import { hostCache } from '../utils/hostCache';
import { emitScreenshotReady } from '../events/reportEvents';
import { SCREENSHOT_CLEANUP_JS } from '../services/screenshotCleanup';

// ── Extracted modules ─────────────────────────────────────────────────────
import {
  computeContentHash,
  findCachedAnalysis,
  shouldReuseCachedAnalysis,
  cloneCachedResult,
  findScreenshotForContent,
} from './analysis/contentHashService';
import { extractQuotesFromHTML } from './analysis/quoteExtractor';
import { extractStatisticsFromHTML } from './analysis/statisticsExtractor';
import {
  crawlerRefused,
  detectPageErrors,
  formatErrorMessage,
  type ErrorDetectionResult,
} from './analysis/errorDetection';
import { giveTurn } from '../utils/eventLoopTurns';
import { withPageTree } from '../utils/pageTree';
import { stopAllScanWaits, withScanStop } from '../utils/scanStop';
import { firstElementBody, markupText } from './analysis/htmlStrip';
import { computeContentSignals } from './analysis/contentSignals';
import { startPageC2paScan } from '../services/c2paService';
import {
  detectFramework,
  calculateJsVisibilityGap,
  looksLikeJsShell,
} from './analysis/jsVisibilityGap';
import {
  countVisibleWords,
  measureHiddenRawText,
  measureVisibleText,
  type HiddenRawText,
  type VisibleTextGap,
  type VisibleTextLine,
} from './analysis/visibleTextGap';
import {
  RENDER_INCOMPLETE,
  rawWordCount,
  renderShowedThePage,
} from './analysis/renderCompleteness';
import { buildContentSummary } from '../services/contentSummaryService';
import { readOwnSites, type OwnSiteCheck } from '../services/ownSites';
import {
  sanitizeRawHtmlForExtraction,
  sanitizeRawHtmlForExtractionAsCheerio,
  convertHtmlToMarkdown,
  removeCSSFromHTML,
  extractReadableContent,
  cleanTextContent,
} from './analysis/htmlProcessing';
import {
  MAX_CONCURRENT_JOBS,
  AI_STAGE1_CHAR_LIMIT,
  JS_SHELL_CONFIRMED_GAP_PERCENT,
} from './analysis/config';
import { createSlotPool } from './analysisSlots';
import { isLargePage, largePages, LargePageWait, LARGE_PAGE_WAIT_MS } from './largePages';
import { createScreenshotGate } from './screenshotGate';
import { analysisErrorMessage } from './analysisErrorMessage';
import {
  BROWSER_USER_AGENT,
  browserPageHeaders,
  crawlerPageHeaders,
  REFUSAL_STATUSES,
} from '../utils/crawlerIdentity';

// ── Re-exports for external consumers ─────────────────────────────────────
export { extractReadableContent, cleanTextContent, convertHtmlToMarkdown, removeCSSFromHTML };

// In-memory tracking of jobs THIS INSTANCE is actively working on
const activeJobs = new Map<string, boolean>();
// Site pages and scheduled scans waiting for an analysis place.
const waitingJobs = new Set<string>();

/**
 * Check if a job has been cancelled. Throws CancelledError to exit the pipeline.
 */
class CancelledError extends Error {
  constructor(jobId: string) {
    super(`Analysis ${jobId} was cancelled`);
    this.name = 'CancelledError';
  }
}

async function checkCancelled(jobId: string): Promise<void> {
  const report = await storage.getAnalysisReport(jobId);
  if (report?.status === 'cancelled') {
    throw new CancelledError(jobId);
  }
}

// ── Exported helpers for graceful shutdown ──────────────────────────────────

export function hasActiveJobs(): boolean {
  return activeJobs.size > 0;
}

export async function waitForJobCompletion(timeoutMs: number = 30000): Promise<void> {
  stopAllScanWaits();
  const start = Date.now();
  while (activeJobs.size > 0 && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (activeJobs.size > 0) {
    workerLogger.warn(
      `[shutdown] Timed out waiting for ${activeJobs.size} active jobs to complete`,
    );
  }
}

/** After a scan is marked failed: give back its API credit and tell webhook subscribers. */
function reportFailed(
  jobId: string,
  url: string,
  finalScores: Record<string, any> | null,
  errorMessage: string,
): void {
  const logId = finalScores?.apiUsageLogId;
  if (typeof logId === 'number') {
    refundApiCredit(logId).catch((err) =>
      workerLogger.error({ err, jobId }, 'API credit refund failed'),
    );
  }
  notifyReportFailed(jobId, url, finalScores, errorMessage).catch((err) =>
    workerLogger.error({ err, jobId }, 'Failure webhook notify failed'),
  );
}

// ── Clean up reports that a stopped process left behind ─────────────────────

/** The statuses of a scan between the line and its end. */
const RUNNING_STATUSES = ['processing', 'fetching', 'rendering', 'analyzing', 'analyzing_ai'];

export async function cleanupStaleReports(): Promise<void> {
  try {
    // A job this process is running, or one waiting for an analysis place,
    // is not stranded however old its row is: with the shared limit a site
    // page or a queued scan can wait well past 10 minutes. The sweep runs in
    // this process (cleanup.ts), so it can ask. After a restart both sets are
    // empty and real orphans are failed as before.
    const liveIds = [...activeJobs.keys(), ...waitingJobs];
    const result = await db
      .update(analysisReports)
      .set({ status: 'failed', errorMessage: 'Analysis timed out or was interrupted' })
      .where(
        and(
          inArray(analysisReports.status, RUNNING_STATUSES),
          sql`${analysisReports.createdAt} < NOW() - INTERVAL '10 minutes'`,
          ...(liveIds.length > 0 ? [notInArray(analysisReports.id, liveIds)] : []),
        ),
      )
      .returning({
        id: analysisReports.id,
        url: analysisReports.url,
        finalScores: analysisReports.finalScores,
      });
    // A scan that waited in line past the limit will most likely never be
    // looked at: fail it so it leaves the line and the owner can start again.
    const staleInLine = await db
      .update(analysisReports)
      .set({ status: 'failed', errorMessage: QUEUE_TIMEOUT_MESSAGE })
      .where(staleQueued)
      .returning({
        id: analysisReports.id,
        url: analysisReports.url,
        finalScores: analysisReports.finalScores,
      });
    if (staleInLine.length > 0) {
      workerLogger.warn(
        { count: staleInLine.length, maxMinutes: MAX_QUEUED_MINUTES },
        `Failed ${staleInLine.length} queued scan(s) that waited too long in line`,
      );
    }
    for (const row of staleInLine) {
      reportFailed(row.id, row.url, row.finalScores as any, QUEUE_TIMEOUT_MESSAGE);
    }
    workerLogger.info(
      { count: result.length },
      `Cleaned up ${result.length} stale analysis report(s) stuck in active states`,
    );
    for (const row of result) {
      reportFailed(
        row.id,
        row.url,
        row.finalScores as any,
        'Analysis timed out or was interrupted',
      );
    }
  } catch (error) {
    workerLogger.error({ err: (error as any)?.message }, 'Error cleaning up stale reports');
  }
}

// ── Concurrency ─────────────────────────────────────────────────────────────

/**
 * Starts one queued single scan in a place the pool has reserved. The claim
 * flips 'queued' to 'processing' only if the row is still queued, so a job is
 * never started twice.
 */
async function claimQueuedSingle(): Promise<boolean> {
  const [row] = await nextQueuedReport();
  if (!row || activeJobs.has(row.id)) return false;
  // Another scan took the place for very large pages meanwhile: this one has
  // to wait, and the next in line can start.
  if (largePages.isKnown(row.id) && !largePages.tryTake(row.id)) return claimQueuedSingle();
  let started = false;
  try {
    const updated = await db
      .update(analysisReports)
      .set({ status: 'processing' })
      .where(and(eq(analysisReports.id, row.id), eq(analysisReports.status, 'queued')))
      .returning({ id: analysisReports.id });
    started = updated.length > 0;
  } finally {
    if (!started) largePages.release(row.id);
  }
  if (started) runSingle(row.id, true);
  return started;
}

// Site pages may hold all places but one, so a single scan always has room.
const slots = createSlotPool({
  capacity: MAX_CONCURRENT_JOBS,
  siteCapacity: Math.max(1, MAX_CONCURRENT_JOBS - 1),
  claimQueuedSingle,
});

/** Runs a single scan. `counted` is false only when the job could not be queued. */
function runSingle(jobId: string, counted: boolean): void {
  activeJobs.set(jobId, true);
  let waitsInMemory = false;
  processAnalysisJob(jobId)
    .catch(async (error) => {
      if (!(error instanceof LargePageWait)) throw error;
      waitsInMemory = !(await returnToLine(jobId));
    })
    .finally(() => {
      activeJobs.delete(jobId);
      workerLogger.info({ jobId, remaining: activeJobs.size }, 'Job finished');
      largePages.release(jobId);
      if (counted) slots.release('single');
      // Without a place to give back, nothing else looks for a scan that is in the line again.
      else void slots.drain();
      if (waitsInMemory) void runAnalysisJobAndWait(jobId);
    });
}

/**
 * Puts a scan that has to wait for another very large page back into the line,
 * unless it was cancelled. False when the line cannot be written.
 */
async function returnToLine(jobId: string): Promise<boolean> {
  try {
    await db
      .update(analysisReports)
      .set({ status: 'queued', currentStage: null })
      .where(
        and(
          eq(analysisReports.id, jobId),
          inArray(analysisReports.status, ['processing', 'fetching', 'rendering']),
        ),
      );
    workerLogger.info({ jobId }, 'Very large page: the scan waits until another one ends');
    return true;
  } catch (error) {
    workerLogger.error({ jobId, err: error }, 'Could not queue job, it waits in memory');
    return false;
  }
}

/** Starts single scans that were queued before this process started. */
export function startQueuedAnalyses(): Promise<void> {
  return slots.drain();
}

/**
 * Capture screenshot of a webpage using site-shot.com API. Each call is paid:
 * call it only through `captureScreenshot` below.
 */
async function captureScreenshotUncached(url: string, reportId: string): Promise<string | null> {
  try {
    const apiKey = process.env.SITESHOT_API_KEY;
    if (!apiKey) {
      workerLogger.warn('SITESHOT_API_KEY not found, screenshot capture disabled');
      return null;
    }

    const urlParams = new URLSearchParams({
      url,
      userkey: apiKey,
      width: '1200',
      height: '800',
      format: 'png',
      scaled_width: '480',
      response_type: 'json',
      delay_time: '1500',
      country: 'us',
      no_cookie_popup: '1',
      no_ads: '1',
      // Removes consent walls and large overlays that no_cookie_popup misses
      // (see screenshotCleanup.ts).
      javascript_code: SCREENSHOT_CLEANUP_JS,
      timeout: '30000',
    });

    const response = await fetchWithTimeout(
      `https://api.site-shot.com/?${urlParams.toString()}`,
      { method: 'GET', headers: { Accept: 'application/json' } },
      70000,
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Site-shot API error: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    const result = await response.json();
    if (result.error) throw new Error(`Site-shot API error: ${result.error}`);

    if (result.image) {
      const dataUrl: string = result.image;
      const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      const screenshotsDir = path.join(process.cwd(), 'uploads', 'screenshots');
      await fs.mkdir(screenshotsDir, { recursive: true });
      const filePath = path.join(screenshotsDir, `${reportId}.png`);
      await fs.writeFile(filePath, buffer);
      return `/uploads/screenshots/${reportId}.png`;
    } else {
      throw new Error('No screenshot data returned from API');
    }
  } catch (error) {
    workerLogger.warn({ err: error }, 'Screenshot capture failed with site-shot.com');
    return null;
  }
}

/** One capture per report at a time, none for a day after a failure. */
export const captureScreenshot = createScreenshotGate(captureScreenshotUncached);

/** Groq when it has a key, else the provider from the settings or the first one with a key. */
const JOB_AI_CONFIG = { provider: 'groq' as const };

/**
 * Why the report has no AI text, or null when it has some. The page description
 * is the text a reader sees, so its own failure counts first.
 */
function missingTextReason(
  outcomes: { name: string; failure: AiUnavailable | null }[],
): AiUnavailable | null {
  const description = outcomes.find((o) => o.name === 'page_description');
  if (description) return description.failure;
  if (outcomes.some((o) => !o.failure)) return null;
  return outcomes[0]?.failure ?? null;
}

/**
 * Run all active AI prompts on the markdown content. When there is no AI text,
 * the result carries `ai_status` with the reason.
 */
async function runAIPrompts(
  markdownContent: string,
  url: string,
  skipPrompts: string[] = [],
): Promise<Record<string, any>> {
  try {
    await aiService.ensureInitialized();
    const provider = aiService.getCurrentProviderName(JOB_AI_CONFIG);
    if (!provider) {
      workerLogger.info('No AI provider has a key, the report gets no AI text');
      return { ai_status: { reason: 'no_key' } };
    }

    const prompts = await storage.getAIPrompts();
    const activePrompts = prompts.filter((p) => p.isActive);
    if (activePrompts.length === 0) {
      workerLogger.info('No active AI prompts found');
      return {};
    }

    workerLogger.info(`Running ${activePrompts.length} AI prompts for URL: ${url}`);

    // Quotes and stats come from deterministic extraction, and page type detection
    // runs its own prompt with its own text.
    const skipReason = (name: string): string | null => {
      if (name === 'quotes' || name === 'stats') return ' (using deterministic extraction)';
      if (name === 'page_type_detection') return ' (page type detection runs it)';
      if (skipPrompts.includes(name)) return '';
      return null;
    };
    const canRun = activePrompts.filter((p) => skipReason(p.name) === null);
    // The summary only fills the gap when no other prompt can run.
    const summaryYields = canRun.some((p) => p.name !== 'semantic_summary');

    const promptsToRun = activePrompts.filter((prompt) => {
      const reason = skipReason(prompt.name);
      if (reason !== null) {
        workerLogger.info(`Skipping prompt: ${prompt.name}${reason}`);
        return false;
      }
      return !(prompt.name === 'semantic_summary' && summaryYields);
    });

    workerLogger.info(`Running ${promptsToRun.length} AI prompts in parallel`);
    const outcomes = await Promise.all(
      promptsToRun.map(async (prompt) => {
        const startTime = Date.now();
        workerLogger.info(`Starting prompt: ${prompt.name}`);
        const entry = { id: prompt.id, name: prompt.name, description: prompt.description };

        try {
          const result = await aiService.performSemanticAnalysis(
            markdownContent.substring(0, AI_STAGE1_CHAR_LIMIT),
            prompt.name,
            undefined,
            JOB_AI_CONFIG,
          );
          if (!result.trim()) throw new Error('The AI answer is empty');
          workerLogger.info(`Completed prompt: ${prompt.name} in ${Date.now() - startTime}ms`);
          return {
            name: prompt.name,
            failure: null,
            data: { ...entry, result, timestamp: new Date().toISOString(), provider },
          };
        } catch (error) {
          workerLogger.error(
            { err: error, prompt: prompt.name, durationMs: Date.now() - startTime },
            `Error running prompt ${prompt.name}`,
          );
          // Only the reason is stored: anyone with the link can read the report.
          const failure = aiUnavailableReason(error);
          return {
            name: prompt.name,
            failure,
            data: { ...entry, error: failure, timestamp: new Date().toISOString() },
          };
        }
      }),
    );

    const reason = missingTextReason(outcomes);
    return {
      ...Object.fromEntries(outcomes.map(({ name, data }) => [name, data])),
      ...(reason && { ai_status: { reason } }),
    };
  } catch (error) {
    workerLogger.error({ err: error }, 'Error running AI prompts');
    return { ai_status: { reason: aiUnavailableReason(error) } };
  }
}

/**
 * What every finished scan owes the outside world, cached or not: the API
 * webhook (a no-op for web-UI reports) and the findings memory. A cache hit
 * used to skip both, so a re-scan of an unchanged page never told its
 * subscriber it had finished, and a revert to an earlier version of a page
 * never raised finding.regressed. Neither may fail the scan.
 */
function announceCompletion(
  jobId: string,
  url: string,
  finalScores: Record<string, unknown>,
  opts: AnalysisJobOptions,
): void {
  notifyReportCompleted(jobId, url, finalScores).catch((err) =>
    workerLogger.error({ err, jobId }, 'Completion webhook notify failed'),
  );
  // Remember what this scan found, so a later session can tell a new problem
  // from one that came back. Runs after the scores are written: it reads them.
  // Tracked, so runAnalysisJobAndWait can wait for it.
  trackReconcile(
    jobId,
    reconcileReportFindings(jobId, { regressionEmail: opts.regressionEmail === true }).catch(
      (err) => workerLogger.error({ err, jobId }, 'Finding state reconciliation failed'),
    ),
  );
}

export async function startAnalysisWorker(jobId: string): Promise<void> {
  if (activeJobs.has(jobId)) {
    workerLogger.debug({ jobId }, 'Job is already active on this instance');
    return;
  }

  if (slots.tryAcquireSingle()) {
    workerLogger.info(
      { jobId, running: slots.running, max: MAX_CONCURRENT_JOBS },
      'Starting job immediately',
    );
    runSingle(jobId, true);
    return;
  }

  workerLogger.info(
    { jobId, running: slots.running, max: MAX_CONCURRENT_JOBS },
    'Queueing job — max concurrent reached',
  );
  try {
    await db.update(analysisReports).set({ status: 'queued' }).where(eq(analysisReports.id, jobId));
    // A place freed while the write was in flight found no queued row, and
    // nothing else would look again until another job ended.
    void slots.drain();
  } catch (error) {
    // A job that cannot be queued would sit in 'processing' until the stale
    // cleanup fails it. Running it over the limit is the lesser harm.
    workerLogger.error({ jobId, err: (error as any)?.message }, 'Could not queue job, running it');
    runSingle(jobId, false);
  }
}

export interface AnalysisJobOptions {
  // Skip screenshot capture entirely. Site-analysis bulk runs use this so
  // we don't burn a screenshot credit per page; the single-page report view
  // lazily triggers the capture on first open instead.
  skipScreenshot?: boolean;
  // Email the owner when this scan finds an alertable regression. Only
  // scheduled page scans set it; hand-started scans never email.
  regressionEmail?: boolean;
}

// Exposed so callers (like the site-analysis worker) can `await` a single
// page analysis to completion instead of fire-and-forget launching it via
// `startAnalysisWorker`, which returns as soon as it schedules the job.
// Resolves only after the job's findings reconcile settled, so a site run
// sees every page's finding state.
export async function runAnalysisJobAndWait(
  jobId: string,
  opts?: AnalysisJobOptions,
): Promise<void> {
  let deadline: number | undefined;
  while (!(await runSitePage(jobId, opts))) {
    // Another very large page was first: wait without a place, and try again.
    deadline ??= Date.now() + LARGE_PAGE_WAIT_MS;
    if (!(await waitForLargePagePlace(jobId, deadline))) return failLongWait(jobId);
  }
  // After the slot is free: the reconcile does not need it.
  await awaitReconcile(jobId);
}

/** False when the deadline passed first. */
async function waitForLargePagePlace(jobId: string, deadline: number): Promise<boolean> {
  const left = deadline - Date.now();
  if (left <= 0) return false;
  waitingJobs.add(jobId);
  try {
    return await largePages.whenFree(left);
  } finally {
    waitingJobs.delete(jobId);
  }
}

/** Ends a scan that is not in the line and did not get the place for very large pages. */
async function failLongWait(jobId: string): Promise<void> {
  workerLogger.warn({ jobId }, 'Very large page: the scan waited too long for its place');
  try {
    const [row] = await db
      .update(analysisReports)
      .set({ status: 'failed', errorMessage: QUEUE_TIMEOUT_MESSAGE })
      .where(and(eq(analysisReports.id, jobId), inArray(analysisReports.status, RUNNING_STATUSES)))
      .returning({ url: analysisReports.url, finalScores: analysisReports.finalScores });
    if (row) reportFailed(jobId, row.url, row.finalScores as any, QUEUE_TIMEOUT_MESSAGE);
  } catch (error) {
    // The cleanup of stale reports closes it.
    workerLogger.error({ jobId, err: error }, 'Could not close the scan');
  }
}

/** Runs a site page in an analysis place. False when it has to wait for another very large page. */
async function runSitePage(jobId: string, opts?: AnalysisJobOptions): Promise<boolean> {
  // Site pages share the single-scan limit; they used to run outside it.
  waitingJobs.add(jobId);
  try {
    await slots.acquireSite();
  } finally {
    waitingJobs.delete(jobId);
  }
  activeJobs.set(jobId, true);
  try {
    if (largePages.isKnown(jobId) && !largePages.tryTake(jobId)) return false;
    await processAnalysisJob(jobId, opts);
    return true;
  } catch (error) {
    if (error instanceof LargePageWait) return false;
    throw error;
  } finally {
    activeJobs.delete(jobId);
    largePages.release(jobId);
    slots.release('site');
  }
}

/** Takes the place for very large pages when this page is one. The end of the job gives it back. */
function takeLargePagePlace(jobId: string, html: string): void {
  if (!isLargePage(html) || largePages.tryTake(jobId)) return;
  largePages.waitFor(jobId);
  throw new LargePageWait();
}

/** Ends a scan of a page that gave nothing to analyze. */
async function endWithoutResult(
  report: { id: string; url: string; finalScores: unknown },
  { errorMessage, errorDetails }: ErrorDetectionResult,
): Promise<void> {
  const fullErrorMessage = formatErrorMessage(errorMessage, errorDetails);
  await storage.updateAnalysisReport(report.id, {
    status: 'failed',
    errorMessage: fullErrorMessage,
  });
  workerLogger.info(`Analysis job ${report.id} failed: ${errorMessage}`);
  // Blocked, missing and empty pages are the usual way a scan fails, so
  // this path must tell report.failed subscribers too, not only crashes.
  reportFailed(report.id, report.url, (report.finalScores as any) ?? null, fullErrorMessage);
}

/** The steps of a scan share one tree of the page (server/utils/pageTree.ts). */
function processAnalysisJob(jobId: string, opts: AnalysisJobOptions = {}): Promise<void> {
  return withScanStop(jobId, () => withPageTree(() => analyzePage(jobId, opts)));
}

async function analyzePage(jobId: string, opts: AnalysisJobOptions) {
  const startTime = Date.now();
  const stages: Record<string, number> = {};
  // Hoisted above the try block so the failure-webhook notify in `catch` can
  // still read report.url / report.finalScores.
  let report: Awaited<ReturnType<typeof storage.getAnalysisReport>>;

  try {
    report = await storage.getAnalysisReport(jobId);
    if (!report) {
      workerLogger.error(`Analysis report ${jobId} not found`);
      return;
    }

    // ── Check cancellation before starting ─────────────────────────────────
    await checkCancelled(jobId);

    // ── PASS 1: Plain HTTP fetch ──────────────────────────────────────────
    await storage.updateAnalysisReport(jobId, {
      status: 'fetching',
      currentStage: 'Fetching page...',
    });
    workerLogger.info('Fetching HTML content once for all processing...');
    const startFetch = Date.now();
    // The timer in fetchWithTiming stops at the headers; the body gets its own
    // byte cap and deadline (security audit run-2).
    const bodyDeadline = startFetch + 30_000;
    const ownNameFetch = await fetchWithTiming(
      report.url,
      {
        headers: crawlerPageHeaders(),
      },
      15000,
    );
    let { response, timing } = ownNameFetch;

    const scanned = report;
    const { url: requestedUrl, userId } = report;
    // A request with a browser name goes only to sites of the user, also after a
    // redirect or a script. What it did not follow is kept in `otherSites`. The
    // sites are read once, so that every check of the scan has the same answer.
    let isOwnSite: OwnSiteCheck | null = null;
    const otherSites: string[] = [];
    const allowOwnSite = async (url: string) => {
      const isOwn = isOwnSite?.(url) ?? false;
      if (!isOwn) otherSites.push(url);
      return isOwn;
    };
    const endAsRefused = async (
      more: Pick<
        Parameters<typeof crawlerRefused>[0],
        'isFinalAdded' | 'areSitesUnknown' | 'browserSentTo'
      >,
    ) => {
      await checkCancelled(jobId);
      const refused = crawlerRefused({
        status: ownNameFetch.response.status,
        requestedUrl,
        finalUrl: ownNameFetch.response.url || requestedUrl,
        isSignedIn: Boolean(userId),
        ...more,
      });
      await endWithoutResult(scanned, refused);
    };

    // The site refused GenReadyBot. For a site that the user did not add, that
    // is the answer: no second request, no render, no score. The scan ends.
    // For a site of the user, ask once more under a browser name. If that gets
    // the page, the site turns away crawlers it does not know, which is a
    // finding: the report is made from the page the browser name got, and says
    // so. If that is refused too, nothing shows the name is the reason, and the
    // scan goes on as before.
    let botRefusal: BotRefusal | null = null;
    if (REFUSAL_STATUSES.has(response.status)) {
      const finalUrl = response.url || requestedUrl;
      isOwnSite = await readOwnSites(userId);
      const isFinalAdded = isOwnSite?.(finalUrl) ?? false;
      if (!isFinalAdded || !isOwnSite?.(requestedUrl)) {
        void response.body?.cancel().catch(() => undefined);
        return await endAsRefused({ isFinalAdded, areSitesUnknown: isOwnSite === null });
      }
      const browserNameFetch = await fetchWithTiming(
        report.url,
        { headers: browserPageHeaders() },
        15000,
        undefined,
        allowOwnSite,
      ).catch(() => null);
      if (otherSites.length > 0) {
        void response.body?.cancel().catch(() => undefined);
        return await endAsRefused({ browserSentTo: otherSites[0] });
      }
      if (browserNameFetch?.response.status === 200) {
        botRefusal = { status: response.status };
        void response.body?.cancel().catch(() => undefined);
        ({ response, timing } = browserNameFetch);
        workerLogger.info(
          `Site refused GenReadyBot (HTTP ${botRefusal.status}) and served a browser name — reading the page with the browser name`,
        );
      } else {
        void browserNameFetch?.response.body?.cancel().catch(() => undefined);
      }
    }
    // The site's response time is the final request only. Timing the whole
    // call charged the site for our two DNS lookups, our IP-safety check, a
    // fresh TLS handshake per hop and every redirect it was following — one
    // http-to-https hop was enough to turn a 36ms page into a 204ms reading.
    const ttfbMs = timing.serverResponseMs;
    const { body: staticHtml } = await readBoundedBody(response, PAGE_TEXT_MAX_BYTES, bodyDeadline);
    const fetchDuration = Date.now() - startFetch;
    stages['Fetch HTML'] = fetchDuration;
    stages['Server Response'] = ttfbMs;
    workerLogger.info(
      `HTML fetched in ${fetchDuration}ms (server ${ttfbMs}ms, dns ${timing.dnsMs}ms, ` +
        `${timing.redirectCount} redirect(s)), size: ${staticHtml.length} bytes`,
    );

    await giveTurn();
    takeLargePagePlace(jobId, staticHtml);

    // ── Cache deduplication ───────────────────────────────────────────────
    const contentHash = computeContentHash(staticHtml);
    // A refused crawler is scored on its own, so no cached analysis stands in for it.
    const cachedReportId =
      !botRefusal && shouldReuseCachedAnalysis(response.status)
        ? await findCachedAnalysis(report.url, contentHash)
        : null;
    if (cachedReportId && cachedReportId !== jobId) {
      const cloned = await cloneCachedResult(cachedReportId, jobId);
      if (cloned) {
        workerLogger.info(
          `[cache] Page unchanged — cloned content results from ${cachedReportId} into ${jobId} (hash: ${contentHash.slice(0, 12)}…)`,
        );
        await storage.updateAnalysisReport(jobId, { currentStage: 'Re-checking crawlability...' });

        try {
          const hostname = new URL(report.url).hostname;
          hostCache.clearHost(hostname);
          workerLogger.info(
            `[cache] Cleared host cache for ${hostname} — re-running crawlability checks`,
          );
        } catch (e) {
          workerLogger.warn({ err: e }, 'Could not clear host cache');
        }

        try {
          const clonedReport = await storage.getAnalysisReport(jobId);
          if (clonedReport) {
            const freshCrawlability = await analyzeCrawlability(report.url, staticHtml, {
              finalUrl: response.url,
              ttfbMs,
              responseHeaders: response.headers,
              normalStatusCode: response.status,
              altTextCoverage: (clonedReport.deterministicData as any)?.structural_analysis
                ?.multimedia_analysis?.alt_text_coverage,
              internalLinkCount: (clonedReport.deterministicData as any)?.structural_analysis
                ?.link_analysis?.internal_links,
              jsVisibilityGapPercent:
                (clonedReport.deterministicData as any)?.jsVisibilityGap?.missingPercent ?? null,
              extractableContentPercent:
                measuredExtractableContent(clonedReport.deterministicData)?.percent ?? null,
            });
            workerLogger.info(
              `[cache] Fresh crawlability score: ${freshCrawlability.overallScore} (was ${(clonedReport.deterministicData as any)?.crawlability_analysis?.overallScore || 'unknown'})`,
            );

            const freshAgentReadiness = await analyzeAgentReadiness(report.url, staticHtml);
            workerLogger.info(
              `[cache] Fresh agent readiness: ${freshAgentReadiness.detectedCount}/8 detected (+${freshAgentReadiness.bonusPoints})`,
            );

            const patchedDeterministicData = {
              ...(clonedReport.deterministicData as any),
              technical_trust_signals: {
                ...(clonedReport.deterministicData as any)?.technical_trust_signals,
                https_enabled: (response.url || report.url).startsWith('https://'),
              },
              crawlability_analysis: freshCrawlability,
              agent_readiness_analysis: freshAgentReadiness,
            };

            const reportForScoring = {
              url: clonedReport.url,
              deterministicData: patchedDeterministicData,
              aiPromptResults: clonedReport.aiPromptResults,
              contentAuthor: clonedReport.contentAuthor,
              contentPublishedDate: clonedReport.contentPublishedDate,
              contentLastUpdatedDate: clonedReport.contentLastUpdatedDate,
              llmData: clonedReport.llmData,
            };
            const clientContentScore =
              Math.round(calculateDetailedContentScore(reportForScoring).overall * 10 * 10) / 10;
            const clientOverallScore = calculateTotalAIReadinessScore(reportForScoring);
            const clientCrawlabilityScore =
              Math.round((freshCrawlability.overallScore || 0) * 10) / 10;

            const cachedScores = {
              // Same reason as the fresh-analysis path below: the route
              // layer wrote apiScope, source and apiKeyId here before the
              // worker started. Replacing the object instead of merging it
              // drops them, and apiKeyId is how a webhook finds its
              // subscriber, so a cached scan would silently notify nobody.
              ...((report.finalScores as any) ?? {}),
              overall: clientOverallScore,
              content_score: clientContentScore,
              crawlability_score: clientCrawlabilityScore,
              _fromCache: true,
              _crawlabilityRefreshed: true,
              snapshot: buildScoreSnapshot(reportForScoring),
            };
            await storage.updateAnalysisReport(jobId, {
              currentStage: null,
              deterministicData: patchedDeterministicData,
              fromCache: true,
              finalScores: cachedScores,
            });
            announceCompletion(jobId, report.url, cachedScores, opts);
            workerLogger.info(
              `[cache] Updated report ${jobId} with fresh crawlability (score: ${clientCrawlabilityScore}) and recomputed overall: ${clientOverallScore}`,
            );
          }
        } catch (err) {
          workerLogger.warn(
            { err },
            'Could not refresh crawlability on cached report, falling back to cloned scores',
          );
          try {
            const clonedReport = await storage.getAnalysisReport(jobId);
            if (clonedReport) {
              const reportForScoring = {
                url: clonedReport.url,
                deterministicData: clonedReport.deterministicData,
                aiPromptResults: clonedReport.aiPromptResults,
                contentAuthor: clonedReport.contentAuthor,
                contentPublishedDate: clonedReport.contentPublishedDate,
                contentLastUpdatedDate: clonedReport.contentLastUpdatedDate,
                llmData: clonedReport.llmData,
              };
              const clientContentScore =
                Math.round(calculateDetailedContentScore(reportForScoring).overall * 10 * 10) / 10;
              const clientOverallScore = calculateTotalAIReadinessScore(reportForScoring);
              const clientCrawlabilityScore =
                Math.round(
                  ((clonedReport.deterministicData as any)?.crawlability_analysis?.overallScore ||
                    0) * 10,
                ) / 10;
              const fallbackScores = {
                // As above: keep what the route layer put here.
                ...((report.finalScores as any) ?? {}),
                overall: clientOverallScore,
                content_score: clientContentScore,
                crawlability_score: clientCrawlabilityScore,
                _fromCache: true,
                snapshot: buildScoreSnapshot(reportForScoring),
              };
              await storage.updateAnalysisReport(jobId, {
                currentStage: null,
                fromCache: true,
                finalScores: fallbackScores,
              });
              announceCompletion(jobId, report.url, fallbackScores, opts);
            }
          } catch (innerErr) {
            workerLogger.warn({ err: innerErr }, 'Could not patch scores on cloned report');
            await storage.updateAnalysisReport(jobId, { currentStage: null });
          }
        }
        return;
      }
      workerLogger.warn(
        `[cache] Clone failed for ${cachedReportId} → ${jobId}, proceeding with fresh analysis`,
      );
    }

    // The steps below read the whole page, and most of them do not wait for
    // anything. giveTurn lets the web server answer between them.
    // ── Raw static text extraction ────────────────────────────────────────
    const rawStaticText = markupText(staticHtml);
    const rawStaticWordCount = rawStaticText.split(' ').filter((w: string) => w.length > 1).length;
    const rawStaticSnippet = rawStaticText.slice(0, 300) || '(no readable content in raw HTML)';

    // Readability extraction for content quality analysis
    const staticExtracted = await extractReadableContent(staticHtml, report.url);
    const staticReadabilityText = (staticExtracted.text || '').trim();
    const staticReadabilityWordCount = staticReadabilityText
      .split(/\s+/)
      .filter((w: string) => w.length > 0).length;

    // Framework detection
    await giveTurn();
    const frameworkDetection = detectFramework(staticHtml);
    const hasSPAMarkers = frameworkDetection.hasSPAMarkers;
    const detectedFramework = frameworkDetection.detectedFramework;
    // No framework marker, but almost no text and code that runs: likely built in the browser anyway.
    const looksLikeShell = !hasSPAMarkers && looksLikeJsShell(staticHtml, rawStaticWordCount);
    const quickJsCheck = hasSPAMarkers || looksLikeShell;

    // ── PASS 2: Headless browser fetch ─────────────────────────────────────
    // Triggered by JS rendering detection (framework markers, or a thin page
    // that runs JavaScript), or by a plain-fetch 403: our PASS-1
    // request self-identifies via User-Agent, which is exactly what bot
    // management (Cloudflare etc.) exists to block, while a real browser
    // clears its JS challenge and gets through. Not guaranteed to help — the
    // headless UA self-identifies too — but currently we never even try.
    let pageHtml = staticHtml;
    let renderedWordCount: number | null = null;
    let renderedWithBrowser = false;
    let browserRenderError: string | undefined;
    let rawRenderedWordCount: number = 0;
    let visibleTextGap: VisibleTextGap | null = null;
    // The lines the gap was measured on: the report's Fast and Deep Crawler views.
    let visibleTextLines: VisibleTextLine[] | null = null;
    // How much of the raw HTML's main text visitors don't see: with a large gap, a page that replaces its content.
    let hiddenRawText: HiddenRawText | null = null;
    let effectiveStatus = response.status;
    // 402 is pay-per-crawl (Cloudflare charges unpaid bots); treat it like a block.
    const plainFetchLooksBlocked = response.status === 403 || response.status === 402;

    if (quickJsCheck || plainFetchLooksBlocked) {
      await checkCancelled(jobId);
      workerLogger.info(
        plainFetchLooksBlocked
          ? '[browserRenderer] Plain fetch returned 403 — retrying with a headless render in case a real browser clears the block'
          : looksLikeShell
            ? `[browserRenderer] Only ${rawStaticWordCount} words in the raw HTML and it runs JavaScript — attempting headless render`
            : `[browserRenderer] JS-rendered page detected (${rawStaticWordCount} static words) — attempting headless render`,
      );
      await storage.updateAnalysisReport(jobId, {
        status: 'rendering',
        currentStage: 'Rendering JavaScript...',
      });

      // The same name as the fetch, so the render is of the same page.
      const renderResult = botRefusal
        ? await renderWithBrowser(report.url, {
            userAgent: BROWSER_USER_AGENT,
            allowNavigation: allowOwnSite,
          })
        : await renderWithBrowser(report.url);
      if (otherSites.length > 0) return await endAsRefused({ browserSentTo: otherSites[0] });
      // Every render, also one that failed: a long slot wait is the sign of too few page slots.
      stages['Render Slot Wait'] = renderResult.waitMs ?? 0;
      stages['Browser Render'] = renderResult.renderMs ?? 0;
      if (typeof renderResult.status === 'number') {
        effectiveStatus = renderResult.status;
      }

      if (renderResult.error === 'PLAYWRIGHT_DISABLED') {
        workerLogger.info('[browserRenderer] Playwright disabled — continuing with static HTML');
        browserRenderError = 'PLAYWRIGHT_DISABLED';
      } else if (renderResult.error) {
        browserRenderError = renderResult.error;
        workerLogger.warn(`[browserRenderer] Browser render error: ${renderResult.error}`);
      } else if (
        renderResult.html &&
        !renderShowedThePage({
          visibleText: renderResult.visibleText ?? '',
          rawStaticWordCount,
          rawRenderedWordCount: rawWordCount(renderResult.html),
        })
      ) {
        // The render is not the page: an error screen, a challenge or a wall in
        // its place. Read it as a render that failed, so no gap is measured.
        // renderedWordCount stays null, which reports the gap as unknown.
        rawRenderedWordCount = rawWordCount(renderResult.html);
        browserRenderError = `${RENDER_INCOMPLETE}: the browser showed ${countVisibleWords(renderResult.visibleText ?? '')} visible words (${rawRenderedWordCount} in its markup), the raw HTML has ${rawStaticWordCount}`;
        workerLogger.warn(
          `[browserRenderer] Render did not show the page (${rawRenderedWordCount} words vs ${rawStaticWordCount} static) — no JS gap measured`,
        );
      } else if (renderResult.html) {
        const rawRenderedText = markupText(renderResult.html);
        rawRenderedWordCount = rawRenderedText
          .split(' ')
          .filter((w: string) => w.length > 1).length;

        // Against the raw HTML a crawler gets, not pageHtml, which may become the rendered page below.
        // Optional: if it fails, the extractor gap alone is reported, as before.
        try {
          const measured = measureVisibleText({
            visibleText: renderResult.visibleText,
            staticHtml,
          });
          visibleTextGap = measured?.gap ?? null;
          visibleTextLines = measured?.lines ?? null;
          hiddenRawText = measureHiddenRawText({
            rawText: staticReadabilityText,
            visibleText: renderResult.visibleText,
          });
          if (visibleTextGap) {
            workerLogger.info(
              `[browserRenderer] Visible-text gap: ${visibleTextGap.missingPercent}% ` +
                `(${visibleTextGap.missingWords} of ${visibleTextGap.visibleWords} visible words not in the raw HTML)`,
            );
          }
        } catch (err) {
          workerLogger.warn(
            `[browserRenderer] Visible-text gap failed, using the extractor gap alone: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }

        if (rawRenderedWordCount > rawStaticWordCount) {
          takeLargePagePlace(jobId, renderResult.html);
          pageHtml = renderResult.html;
          renderedWordCount = rawRenderedWordCount;
          renderedWithBrowser = true;
          workerLogger.info(
            `[browserRenderer] Rendered HTML: ${rawRenderedWordCount} words (vs ${rawStaticWordCount} static)`,
          );
        } else {
          renderedWordCount = rawRenderedWordCount || rawStaticWordCount;
          renderedWithBrowser = true;
          workerLogger.info(
            `[browserRenderer] Rendered ${rawRenderedWordCount} words (vs ${rawStaticWordCount} static) — SSR content is adequate`,
          );
        }
      }
    }

    // ── C2PA provenance: started here, awaited after the AI stages ────────
    // The scan only needs the final pageHtml and the URL, so it runs across
    // readability, deterministic analysis and the AI prompts rather than
    // adding its own network round trips to the end of the critical path.
    // startPageC2paScan never rejects, which is what makes it safe to hold an
    // unawaited promise across all of that work.
    await giveTurn();
    const c2paStartedAt = Date.now();
    let c2paElapsedMs = 0;
    const c2paScan = startPageC2paScan(pageHtml, report.url).then((result) => {
      c2paElapsedMs = Date.now() - c2paStartedAt;
      return result;
    });

    // Extract readable content
    workerLogger.info('Extracting content with Mozilla Readability...');
    const startReadability = Date.now();
    const extractedContent = renderedWithBrowser
      ? await extractReadableContent(pageHtml, report.url)
      : staticExtracted;
    stages['Mozilla Readability'] = Date.now() - startReadability;

    const extractedText = extractedContent.text;
    // Which engine actually read the page. The pipeline silently falls back from
    // the trafilatura sidecar to Readability (and then to the main text) when the
    // sidecar times out or its circuit breaker opens, and the three produce
    // materially different text. Recording it is what makes a surprising score
    // traceable after the fact.
    const extractionMethod = extractedContent._extractionMethod ?? null;
    let cleanedHtml = extractedContent.cleanedHtml;
    const contentAuthor = extractedContent.author;
    const contentPublishedDate = extractedContent.publishedDate
      ? new Date(extractedContent.publishedDate)
      : null;
    const contentLastUpdatedDate = extractedContent.lastUpdatedDate
      ? new Date(extractedContent.lastUpdatedDate)
      : null;

    const safeExtractedText = extractedText || '';
    const wordCount = safeExtractedText
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 0).length;
    const renderedReadabilityWordCount = renderedWithBrowser
      ? wordCount
      : staticReadabilityWordCount;

    // ── Error detection ───────────────────────────────────────────────────
    // `response.url` is the URL the redirect chain actually ended on, which
    // is how a site that routes missing pages to /404 with a 200 is caught.
    // `effectiveStatus` prefers the headless-browser navigation's status over
    // the plain fetch's when a render was attempted — a blocked PASS-1 fetch
    // shouldn't fail the whole analysis if the browser got past it.
    await giveTurn();
    const errorResult = detectPageErrors(
      effectiveStatus,
      pageHtml,
      wordCount,
      safeExtractedText.trim().length,
      {
        requestedUrl: report.url,
        finalUrl: response.url,
        headers: response.headers,
      },
    );

    if (errorResult.shouldFail) {
      return await endWithoutResult(report, errorResult);
    }

    // Start screenshot capture in parallel — unless the caller asked us to
    // skip it (site-analysis bulk runs skip to preserve screenshot credits;
    // the single-page report view triggers capture lazily on first open).
    let screenshotPromise: Promise<void> = Promise.resolve();
    if (!opts.skipScreenshot) {
      workerLogger.info('Starting parallel screenshot capture...');
      const screenshotStartTime = Date.now();
      const pageUrl = report.url;
      // A full scan of a page that has a report already (its AI call failed)
      // uses the stored screenshot. A new capture is paid.
      screenshotPromise = findScreenshotForContent(pageUrl, contentHash)
        .catch(() => null)
        // Keyed by page content, so a clone's screenshot request joins this capture.
        .then((stored) => stored ?? captureScreenshot(pageUrl, jobId, `${pageUrl}|${contentHash}`))
        .then(async (screenshotUrl) => {
          if (screenshotUrl) {
            await storage.updateAnalysisReport(jobId, { screenshotUrl });
            emitScreenshotReady(jobId, screenshotUrl);
            workerLogger.info(
              `Screenshot saved in ${Date.now() - screenshotStartTime}ms for job ${jobId}`,
            );
          }
        })
        .catch((err) => {
          workerLogger.warn({ err, jobId }, 'Screenshot capture failed');
        });
    } else {
      workerLogger.info({ jobId }, 'Screenshot capture skipped (bulk run)');
    }

    // ── Extractable content ────────────────────────────────────────────────
    // How much of the page's main text the AI extractor kept. When it kept too
    // little, the content is scored on the main text instead; the stored AI
    // view (extractedText, readabilityMarkdown) still shows what it kept.
    let mainText: MainText | null = null;
    await giveTurn();
    try {
      mainText = extractMainText(pageHtml);
    } catch (err) {
      workerLogger.warn(
        `Main text could not be read, scoring the extractor's text: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    // After the basic fallback the text is the main text itself, and no
    // extractor read the page: there is nothing to compare.
    const measured = extractionMethod !== BASIC_FALLBACK;
    const extractablePercent =
      mainText && measured ? extractableContentPercent(wordCount, mainText.wordCount) : null;
    const scoreOnMainText =
      extractablePercent != null && extractablePercent < EXTRACTABLE_CONTENT_MIN_PERCENT;
    const extractableContent: ExtractableContent | null =
      mainText && measured
        ? {
            percent: extractablePercent,
            extractorWords: wordCount,
            mainTextWords: mainText.wordCount,
            scoredOn: scoreOnMainText ? 'main-text' : 'extractor',
          }
        : null;
    const scoringText = scoreOnMainText && mainText ? mainText.text : safeExtractedText;
    const scoringWordCount = scoreOnMainText && mainText ? mainText.wordCount : wordCount;
    if (scoreOnMainText && mainText) {
      workerLogger.info(
        `AI extractor kept ${wordCount} of ${mainText.wordCount} main-text words (${extractablePercent}%) — scoring the main text`,
      );
    }

    // Stage 1: Deterministic Analysis
    await giveTurn();
    await checkCancelled(jobId);
    await storage.updateAnalysisReport(jobId, {
      status: 'processing',
      currentStage: 'Analyzing content...',
    });
    workerLogger.info('Performing deterministic analysis with cached HTML...');
    const startDeterministic = Date.now();
    const deterministicData = await performDeterministicAnalysis(
      report.url,
      pageHtml,
      scoringText,
      {
        finalUrl: response.url,
        ttfbMs,
        responseHeaders: response.headers,
        normalStatusCode: response.status,
      },
    );
    stages['Deterministic Analysis'] = Date.now() - startDeterministic;

    // Remove CSS + convert to markdown
    await giveTurn();
    const startCssRemoval = Date.now();
    if (cleanedHtml) {
      cleanedHtml = await removeCSSFromHTML(cleanedHtml);
    }
    stages['CSS Removal'] = Date.now() - startCssRemoval;

    const startMarkdown = Date.now();
    let readabilityMarkdown: string | null = null;
    if (cleanedHtml) {
      readabilityMarkdown = await convertHtmlToMarkdown(cleanedHtml);
    }
    stages['HTML to Markdown'] = Date.now() - startMarkdown;

    let readabilityStaticMarkdown: string | null = null;
    if (renderedWithBrowser && staticExtracted.cleanedHtml) {
      const cleanedStaticHtml = await removeCSSFromHTML(staticExtracted.cleanedHtml);
      readabilityStaticMarkdown = await convertHtmlToMarkdown(cleanedStaticHtml);
    } else {
      readabilityStaticMarkdown = readabilityMarkdown;
    }

    // The scored text as markdown: content signals and the AI prompts read its structure.
    const scoringMarkdown =
      scoreOnMainText && mainText
        ? await convertHtmlToMarkdown(await removeCSSFromHTML(mainText.html))
        : readabilityMarkdown;

    // ── Parallel: Quotes/Stats + AI Prompts ───────────────────────────────
    await checkCancelled(jobId);
    await storage.updateAnalysisReport(jobId, {
      status: 'analyzing_ai',
      currentStage: 'Running AI analysis...',
    });
    workerLogger.info('Starting parallel processing: Quotes/Stats, AI Prompts...');
    const startParallel = Date.now();

    const normalizeText = (text: string | undefined | null): string => {
      if (!text) return '';
      return text.toLowerCase().trim().replace(/\s+/g, ' ').substring(0, 100);
    };
    const getQuoteKey = (q: { text: string }) => normalizeText(q.text);
    const getStatKey = (s: { statistic: string }) => normalizeText(s.statistic);

    const quotesStatsTask = async () => {
      const start = Date.now();
      const deterministicResults: Record<string, any> = {};

      workerLogger.info('Extracting quotes and statistics from rendered HTML (single pass)...');

      // ── Issue #6 + #8: Parse rendered HTML once, extract once, classify by text-matching ──
      await giveTurn();
      const $rendered = sanitizeRawHtmlForExtractionAsCheerio(pageHtml);
      const renderedQuotes = await extractQuotesFromHTML($rendered);
      const renderedStats = await extractStatisticsFromHTML($rendered);

      // For visibility classification: instead of re-extracting from static/cleaned HTML,
      // get plain text from each variant and use simple text-matching to classify.
      const getPlainText = (html: string): string => markupText(html).toLowerCase();

      const staticText = renderedWithBrowser ? getPlainText(staticHtml) : null;
      const cleanedText = cleanedHtml ? getPlainText(cleanedHtml) : null;

      const textAppearsIn = (needle: string, haystack: string | null): boolean => {
        if (!haystack || !needle) return false;
        const normalized = needle.toLowerCase().trim().replace(/\s+/g, ' ');
        return normalized.length > 5 && haystack.includes(normalized);
      };

      // Classify each quote/stat into visibility tiers by checking if its text
      // appears in the static and cleaned HTML plain text.
      const classifyQuoteVisibility = (q: { text: string }) => {
        const t = q.text;
        if (cleanedText && textAppearsIn(t, cleanedText)) return 'full' as const;
        if (!renderedWithBrowser) return 'full' as const; // no browser = static is all we have
        if (staticText && textAppearsIn(t, staticText)) return 'low' as const;
        return 'invisible' as const;
      };

      const classifyStatVisibility = (s: { statistic: string; context: string }) => {
        // Use statistic value + a snippet of context for matching
        const t = s.statistic;
        if (cleanedText && textAppearsIn(t, cleanedText)) return 'full' as const;
        if (!renderedWithBrowser) return 'full' as const;
        if (staticText && textAppearsIn(t, staticText)) return 'low' as const;
        return 'invisible' as const;
      };

      const classifiedQuotes = renderedQuotes.map((q) => ({
        ...q,
        visibleToAI: classifyQuoteVisibility(q),
      }));
      const classifiedStats = renderedStats.map((s) => ({
        ...s,
        visibleToAI: classifyStatVisibility(s),
      }));

      const cleanedQuotes = classifiedQuotes.filter((q) => q.visibleToAI === 'full');
      const lowQuotes = classifiedQuotes.filter((q) => q.visibleToAI === 'low');
      const invisibleQuotes = classifiedQuotes.filter((q) => q.visibleToAI === 'invisible');

      const cleanedStatistics = classifiedStats.filter((s) => s.visibleToAI === 'full');
      const lowStats = classifiedStats.filter((s) => s.visibleToAI === 'low');
      const invisibleStats = classifiedStats.filter((s) => s.visibleToAI === 'invisible');

      workerLogger.info(
        `Found ${renderedQuotes.length} quotes, ${renderedStats.length} stats (single extraction)`,
      );
      workerLogger.info(
        `Visibility: quotes — ${cleanedQuotes.length} full / ${lowQuotes.length} low / ${invisibleQuotes.length} invisible`,
      );
      workerLogger.info(
        `Visibility: stats  — ${cleanedStatistics.length} full / ${lowStats.length} low / ${invisibleStats.length} invisible`,
      );

      const quotesEffective = cleanedQuotes.length + lowQuotes.length * 0.25;
      const statsEffective = cleanedStatistics.length + lowStats.length * 0.25;

      const quoteTotal = classifiedQuotes.length;
      const statTotal = classifiedStats.length;

      const quotesInvisibleRatio = quoteTotal > 0 ? invisibleQuotes.length / quoteTotal : 0;
      const statsInvisibleRatio = statTotal > 0 ? invisibleStats.length / statTotal : 0;
      const quotesVisibilityMultiplier = Math.max(0.5, 1 - quotesInvisibleRatio * 0.5);
      const statsVisibilityMultiplier = Math.max(0.5, 1 - statsInvisibleRatio * 0.5);

      if (renderedQuotes.length > 0) {
        deterministicResults['quotes'] = {
          id: 'deterministic_quotes',
          name: 'quotes',
          description: 'Quotes extracted deterministically from the content',
          result: JSON.stringify(cleanedQuotes, null, 2),
          allItems: JSON.stringify(classifiedQuotes, null, 2),
          timestamp: new Date().toISOString(),
          provider: 'deterministic',
          rawCount: renderedQuotes.length,
          cleanedCount: cleanedQuotes.length,
          missedCount: lowQuotes.length + invisibleQuotes.length,
          visibilityBreakdown: {
            full: cleanedQuotes.length,
            low: lowQuotes.length,
            invisible: invisibleQuotes.length,
            effectiveCount: quotesEffective,
            visibilityMultiplier: quotesVisibilityMultiplier,
          },
        };
      }

      if (renderedStats.length > 0) {
        deterministicResults['stats'] = {
          id: 'deterministic_stats',
          name: 'stats',
          description: 'Statistics and data points extracted deterministically from the content',
          result: JSON.stringify(cleanedStatistics, null, 2),
          allItems: JSON.stringify(classifiedStats, null, 2),
          timestamp: new Date().toISOString(),
          provider: 'deterministic',
          rawCount: renderedStats.length,
          cleanedCount: cleanedStatistics.length,
          missedCount: lowStats.length + invisibleStats.length,
          visibilityBreakdown: {
            full: cleanedStatistics.length,
            low: lowStats.length,
            invisible: invisibleStats.length,
            effectiveCount: statsEffective,
            visibilityMultiplier: statsVisibilityMultiplier,
          },
        };
      }

      stages['Quotes & Stats Extraction'] = Date.now() - start;
      return deterministicResults;
    };

    const aiPromptsTask = async () => {
      const start = Date.now();
      workerLogger.info('Running AI prompts on markdown content...');
      // Non-null assertion is safe: `report` was checked for existence above,
      // before this closure is defined and invoked (same synchronous try block).
      const result = await runAIPrompts(scoringMarkdown || '', report!.url);
      stages['AI Prompts'] = Date.now() - start;
      return result;
    };

    const vectorConsensusTask = async () => {
      try {
        const titleMatch = staticHtml.match(/<title[^<>]*>([^<]+)<\/title>/i);
        const pageTitle = titleMatch ? titleMatch[1].trim() : '';
        const h1Body = firstElementBody(staticHtml, 'h1');
        const h1Text = h1Body ? h1Body.replace(/<[^<>]+>/g, '').trim() : '';
        if ((!pageTitle && !h1Text) || !scoringText || scoringText.length < 100) {
          return { vector_consensus: null };
        }
        const { calculateVectorConsensus } = await import('../services/embeddingService');
        // Race against a 15s timeout as safety net
        const result = await Promise.race([
          calculateVectorConsensus(pageTitle, h1Text, scoringText),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 15000)),
        ]);
        return { vector_consensus: result };
      } catch (err: any) {
        workerLogger.warn({ err: err?.message }, 'Vector consensus failed');
        return { vector_consensus: null };
      }
    };

    const [deterministicResults, aiResults, vectorConsensusResult] = await Promise.all([
      quotesStatsTask(),
      aiPromptsTask(),
      vectorConsensusTask(),
    ]);

    const parallelDuration = Date.now() - startParallel;
    workerLogger.info(`Parallel processing completed in ${parallelDuration}ms`);

    const aiPromptResults = { ...aiResults, ...deterministicResults, ...vectorConsensusResult };

    // JS rendering detection + visibility gap
    // Framework markers say the page is built in the browser. A thin page without
    // them counts only once rendering showed content its raw HTML lacks, so a
    // static page with an analytics script isn't reported as a JavaScript app.
    const isJavascriptRendered =
      hasSPAMarkers ||
      (looksLikeShell && (visibleTextGap?.missingPercent ?? 0) >= JS_SHELL_CONFIRMED_GAP_PERCENT);
    // Extract page type from deterministic analysis
    const likelyPageType: string | null =
      (deterministicData as any)?.enhanced_schema_analysis?.likelyPageType ?? null;

    const jsVisibilityGap = calculateJsVisibilityGap({
      isJavascriptRendered,
      staticReadabilityWordCount,
      renderedReadabilityWordCount,
      renderedWordCount,
      renderedWithBrowser,
      browserRenderError,
      rawStaticSnippet,
      detectedFramework,
      rawStaticWordCount,
      rawRenderedWordCount,
      pageType: likelyPageType,
      visibleTextGap,
      hiddenRawText,
    });

    // ── Content signals ───────────────────────────────────────────────────
    await giveTurn();
    const contentSignalsStart = Date.now();
    const {
      densitySignals,
      factualitySignals,
      structuralSignals,
      freshnessSignals,
      uniquenessSignals,
      duplicateSignals,
      frontLoadedDensity,
      anaphoraResolution,
      aiTextSignals,
      invisibleCharSignals,
    } = await computeContentSignals(
      scoringText,
      pageHtml,
      report.url,
      scoringMarkdown || undefined,
      likelyPageType || undefined,
    );
    stages['Content Signals'] = Date.now() - contentSignalsStart;

    // Collect the provenance scan started before readability. By now it has
    // almost always settled behind the AI stages, so this rarely waits.
    const c2paSignals = await c2paScan;
    // The scan's own duration, not the wall clock it was hidden behind.
    stages['C2PA Provenance'] = c2paElapsedMs;
    const c2paFailures = c2paSignals.images.filter((img) => img.status === 'error').length;
    if (c2paFailures > 0) {
      workerLogger.warn(
        `C2PA scan: ${c2paFailures}/${c2paSignals.checked} images unreachable for ${report.url}`,
      );
    }

    // Build content summary insights
    const contentSummary = buildContentSummary({
      densitySignals,
      structuralSignals,
      freshnessSignals,
      uniquenessSignals,
      factualitySignals,
      frontLoadedDensity,
      // The scored text's length: a page whose extractor dropped most of it is not thin.
      extractedWordCount: scoringWordCount,
      rawStaticWordCount,
      pageType: likelyPageType || 'Unknown',
      aiTextSignals,
      pageLanguage: pageLanguageFromHtml(pageHtml),
    });

    // Recalculate crawlability score now that JS visibility gap is known
    const jsGapPercent = jsVisibilityGap?.missingPercent ?? null;
    if (jsGapPercent != null && (deterministicData as any).crawlability_analysis) {
      const updatedCrawl = recalculateCrawlabilityWithJsGap(
        (deterministicData as any).crawlability_analysis,
        jsGapPercent,
      );
      (deterministicData as any).crawlability_analysis = updatedCrawl;
      workerLogger.info(
        `Crawlability score adjusted for JS gap (${jsGapPercent}%): ${updatedCrawl.overallScore}`,
      );
    }

    // ...and for how much of the main text the AI extractor kept.
    if (extractableContent?.percent != null && deterministicData.crawlability_analysis) {
      deterministicData.crawlability_analysis = recalculateCrawlabilityWithExtractableContent(
        deterministicData.crawlability_analysis,
        extractableContent.percent,
      );
      workerLogger.info(
        `Crawlability score adjusted for extractable content (${extractableContent.percent}%): ${deterministicData.crawlability_analysis.overallScore}`,
      );
    }

    // ...and for a site that refused our crawler and served a browser name.
    if (botRefusal && deterministicData.crawlability_analysis) {
      deterministicData.crawlability_analysis = recalculateCrawlabilityWithBotRefusal(
        deterministicData.crawlability_analysis,
        botRefusal,
      );
      workerLogger.info(
        `Crawlability score capped: the site refused GenReadyBot (HTTP ${botRefusal.status}): ${deterministicData.crawlability_analysis.overallScore}`,
      );
    }

    const deterministicDataWithTiming = {
      ...deterministicData,
      density_signals: densitySignals,
      factuality_signals: factualitySignals,
      structural_signals: structuralSignals,
      freshness_signals: freshnessSignals,
      uniqueness_signals: uniquenessSignals,
      duplicate_signals: duplicateSignals,
      front_loaded_density: frontLoadedDensity,
      anaphora_resolution: anaphoraResolution,
      ai_text_signals: aiTextSignals,
      // Declared language, so English-only metrics can stand aside.
      page_language: pageLanguageFromHtml(pageHtml),
      provenance_signals: {
        invisibleChars: invisibleCharSignals,
        c2pa: c2paSignals,
      },
      content_insights: { pageSummary: contentSummary },
      isJavascriptRendered,
      jsVisibilityGap,
      detectedFramework,
      rawStaticWordCount,
      rawRenderedWordCount: renderedWithBrowser ? rawRenderedWordCount : null,
      extractedWordCount: wordCount,
      extractableContent,
      extraction_method: extractionMethod,
      extraction_source: renderedWithBrowser ? 'browser-rendered' : 'static',
      _stageTiming: { ...stages, 'Parallel Processing (Total)': parallelDuration },
      _analysisStartTime: startTime,
    };

    await checkCancelled(jobId);
    await storage.updateAnalysisReport(jobId, {
      currentStage: 'Finalizing analysis...',
    });

    const totalTime = Date.now() - startTime;
    const finalStageTiming = {
      ...stages,
      'Parallel Processing (Total)': parallelDuration,
      'Total Analysis Time': totalTime,
    };

    const finalDeterministicData = {
      ...deterministicDataWithTiming,
      _stageTiming: finalStageTiming,
      _analysisEndTime: Date.now(),
    };

    const reportForScoring = {
      url: report.url,
      deterministicData: finalDeterministicData,
      aiPromptResults,
      contentAuthor,
      contentPublishedDate,
      contentLastUpdatedDate,
    };
    const clientOverallScore = calculateTotalAIReadinessScore(reportForScoring);
    const clientContentScore =
      Math.round(calculateDetailedContentScore(reportForScoring).overall * 10 * 10) / 10;
    const clientCrawlabilityScore =
      Math.round((finalDeterministicData.crawlability_analysis?.overallScore || 0) * 10) / 10;

    // Screenshot runs in background — its .then() handler writes screenshotUrl to DB independently.
    // We don't await it here so the report can be marked complete immediately.

    // Single combined write: all data + final scores + complete status
    await storage.updateAnalysisReport(jobId, {
      status: 'complete',
      currentStage: null,
      deterministicData: finalDeterministicData,
      extractedText,
      cleanedHtml,
      readabilityMarkdown,
      markdownContent: readabilityMarkdown,
      contentAuthor,
      contentPublishedDate,
      contentLastUpdatedDate,
      readabilityStaticMarkdown,
      visibleTextLines,
      finalScores: {
        // Preserve fields set by the route layer before the worker started
        // (e.g. limitedView, apiScope, source, apiKeyId) — otherwise the
        // gating logic in routes/reports.ts loses context.
        ...((report.finalScores as any) ?? {}),
        overall: clientOverallScore,
        content_score: clientContentScore,
        crawlability_score: clientCrawlabilityScore,
        snapshot: buildScoreSnapshot(reportForScoring),
      },
      aiPromptResults,
      contentHash,
    });

    announceCompletion(
      jobId,
      report.url,
      {
        ...((report.finalScores as any) ?? {}),
        overall: clientOverallScore,
        content_score: clientContentScore,
        crawlability_score: clientCrawlabilityScore,
      },
      opts,
    );

    workerLogger.info(`Analysis job ${jobId} completed successfully in ${totalTime}ms`);
    workerLogger.info('Breakdown by stages:');
    Object.entries(stages).forEach(([stage, duration]) => {
      workerLogger.info(
        `- ${stage}: ${duration}ms (${((duration / totalTime) * 100).toFixed(1)}%)`,
      );
    });
  } catch (error) {
    // Not a failure: the caller starts the scan again when its turn comes.
    if (error instanceof LargePageWait) throw error;

    // Don't overwrite cancelled status
    if (error instanceof CancelledError) {
      workerLogger.info({ jobId }, `Analysis ${jobId} cancelled by user`);
      return;
    }

    workerLogger.error({ err: error, jobId }, `Error processing analysis job ${jobId}`);

    const errorMessage = analysisErrorMessage(error);

    await storage.updateAnalysisReport(jobId, { status: 'failed', errorMessage });

    reportFailed(jobId, report?.url ?? '', (report?.finalScores as any) ?? null, errorMessage);
  }
}
