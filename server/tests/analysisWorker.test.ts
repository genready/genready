import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type * as ScanStopModule from '../utils/scanStop';
import type * as ErrorDetectionModule from '../workers/analysis/errorDetection';

// ── Mock all external dependencies BEFORE importing the worker ────────────
// vi.mock factories are hoisted — no external variable references allowed.

vi.mock('../db', () => {
  const mockDb: any = {};
  // Chain-friendly mock: each method returns mockDb or a resolved value
  const chain = () => {
    const c: any = {};
    c.set = vi.fn().mockReturnValue(c);
    c.where = vi.fn().mockReturnValue(c);
    c.returning = vi.fn().mockResolvedValue([]);
    c.from = vi.fn().mockReturnValue(c);
    c.orderBy = vi.fn().mockReturnValue(c);
    c.limit = vi.fn().mockResolvedValue([]);
    return c;
  };
  mockDb.update = vi.fn().mockImplementation(() => chain());
  mockDb.select = vi.fn().mockImplementation(() => chain());
  mockDb.execute = vi.fn().mockResolvedValue({ rowCount: 0 });
  return { db: mockDb };
});

vi.mock('drizzle-orm', () => ({
  eq: vi.fn((...args: any[]) => ({ op: 'eq', args })),
  sql: Object.assign(
    vi.fn((...args: any[]) => args),
    { raw: vi.fn((s: string) => s) },
  ),
  and: vi.fn((...args: any[]) => ({ op: 'and', args })),
  lt: vi.fn((...args: any[]) => ({ op: 'lt', args })),
  inArray: vi.fn((...args: any[]) => ({ op: 'inArray', args })),
  notInArray: vi.fn((...args: any[]) => ({ op: 'notInArray', args })),
  gt: vi.fn((...args: any[]) => ({ op: 'gt', args })),
  asc: vi.fn((col: any) => col),
  desc: vi.fn((col: any) => col),
  getTableColumns: vi.fn(() => ({})),
}));

// The queue order is SQL tested in queuePlace.test.ts. Here it reads the
// mocked db, so the claim tests drive it through mDb.select.
vi.mock('../workers/analysis/queuePlace', async () => {
  const { db } = await import('../db');
  return {
    nextQueuedReport: () =>
      (db as any).select({}).from('analysis_reports').where('queued').orderBy('queue').limit(1),
    staleQueued: { op: 'staleQueued' },
    MAX_QUEUED_MINUTES: 30,
    QUEUE_TIMEOUT_MESSAGE: 'The scan waited too long in line and did not start. Start it again.',
  };
});

vi.mock('@shared/schema', () => ({
  analysisReports: {
    id: 'id',
    status: 'status',
    createdAt: 'created_at',
    url: 'url',
    contentHash: 'content_hash',
  },
}));

vi.mock('../storage', () => ({
  storage: {
    getAnalysisReport: vi.fn(),
    updateAnalysisReport: vi.fn().mockResolvedValue({}),
    getAIPrompts: vi.fn().mockResolvedValue([]),
    createAnalysisReport: vi.fn(),
  },
}));

vi.mock('../utils/fetchWithTimeout', () => {
  const fetchWithTimeout = vi.fn();
  return {
    fetchWithTimeout,
    // The worker fetches the page through `fetchWithTiming` so it can report
    // the server's own response time rather than the whole round trip. Route
    // it through the same mock, so every `mFetch` setup in this file —
    // including the rejection cases — still drives the page fetch.
    fetchWithTiming: vi.fn(async (...args: unknown[]) => ({
      response: await (fetchWithTimeout as (...a: unknown[]) => Promise<unknown>)(...args),
      timing: { serverResponseMs: 12, dnsMs: 3, redirectCount: 0, totalMs: 15 },
    })),
    UnsafeRedirectError: class UnsafeRedirectError extends Error {
      constructor(msg: string) {
        super(msg);
        this.name = 'UnsafeRedirectError';
      }
    },
  };
});

// ownSites.test.ts tests the decision itself.
vi.mock('../services/ownSites', () => ({ readOwnSites: vi.fn() }));

vi.mock('../services/ai', () => ({
  aiService: {
    ensureInitialized: vi.fn().mockResolvedValue(undefined),
    performSemanticAnalysis: vi.fn().mockResolvedValue('AI analysis result'),
    analyzeContent: vi.fn(),
    getCurrentProviderName: vi.fn().mockReturnValue('groq'),
  },
}));

vi.mock('../services/browserRenderer', () => ({
  renderWithBrowser: vi.fn().mockResolvedValue({ html: null, error: 'PLAYWRIGHT_DISABLED' }),
}));

const { DETERMINISTIC_RESULT } = vi.hoisted(() => ({
  DETERMINISTIC_RESULT: {
    crawlability_analysis: { overallScore: 75 },
    structural_analysis: { heading_structure: { h1_count: 1 }, link_analysis: {} },
    helpful_content_signals: { word_count: 500 },
    technical_trust_signals: {},
    enhanced_schema_analysis: {},
  },
}));

vi.mock('../services/analysisService', () => ({
  performDeterministicAnalysis: vi.fn().mockResolvedValue(DETERMINISTIC_RESULT),
}));

vi.mock('../services/crawlabilityAnalysis', () => ({
  analyzeCrawlability: vi.fn().mockResolvedValue({ overallScore: 75 }),
  recalculateCrawlabilityWithExtractableContent: vi.fn((report: unknown) => report),
  recalculateCrawlabilityWithBotRefusal: vi.fn((report: unknown) => report),
}));

vi.mock('../workers/analysis/mainText', () => ({
  extractMainText: vi.fn().mockReturnValue({ html: '<p>main</p>', text: 'main', wordCount: 50 }),
}));

vi.mock('../workers/analysis/contentHashService', () => ({
  computeContentHash: vi.fn().mockReturnValue('abc123hash'),
  findCachedAnalysis: vi.fn().mockResolvedValue(null),
  shouldReuseCachedAnalysis: (status: number) => status >= 200 && status < 300,
  cloneCachedResult: vi.fn().mockResolvedValue(false),
  findScreenshotForContent: vi.fn().mockResolvedValue(null),
}));

vi.mock('../workers/analysis/quoteExtractor', () => ({
  extractQuotesFromHTML: vi.fn().mockResolvedValue([]),
}));

vi.mock('../workers/analysis/statisticsExtractor', () => ({
  extractStatisticsFromHTML: vi.fn().mockResolvedValue([]),
}));

vi.mock('../workers/analysis/errorDetection', async (importOriginal) => ({
  crawlerRefused: (await importOriginal<typeof ErrorDetectionModule>()).crawlerRefused,
  detectPageErrors: vi
    .fn()
    .mockReturnValue({ shouldFail: false, errorMessage: '', errorDetails: [] }),
  formatErrorMessage: vi.fn((msg: string, details: string[]) =>
    details.length > 0 ? `${msg}\n\n${details.join('\n')}` : msg,
  ),
}));

vi.mock('../workers/analysis/contentSignals', () => ({
  computeContentSignals: vi.fn().mockReturnValue({
    densitySignals: { entityScore: 5 },
    factualitySignals: {},
    structuralSignals: {},
    freshnessSignals: {},
    uniquenessSignals: {},
  }),
}));

vi.mock('../workers/analysis/jsVisibilityGap', async (importOriginal) => ({
  // looksLikeJsShell stays real: the render gate is what these tests exercise.
  ...(await importOriginal<typeof import('../workers/analysis/jsVisibilityGap')>()),
  detectFramework: vi.fn().mockReturnValue({ hasSPAMarkers: false, detectedFramework: null }),
  calculateJsVisibilityGap: vi.fn().mockReturnValue(null),
}));

vi.mock('../workers/analysis/visibleTextGap', async (importOriginal) => ({
  // countVisibleWords stays real: the render check counts the visible text with it.
  ...(await importOriginal<typeof import('../workers/analysis/visibleTextGap')>()),
  measureVisibleText: vi.fn().mockReturnValue(null),
  measureHiddenRawText: vi.fn().mockReturnValue(null),
}));

vi.mock('../workers/analysis/htmlProcessing', () => ({
  sanitizeRawHtmlForExtraction: vi.fn((html: string) => html),
  sanitizeRawHtmlForExtractionAsCheerio: vi.fn().mockReturnValue({}),
  convertHtmlToMarkdown: vi.fn().mockResolvedValue('# Test markdown content'),
  removeCSSFromHTML: vi.fn().mockResolvedValue('<p>clean html</p>'),
  extractReadableContent: vi.fn().mockResolvedValue({
    text: 'This is extracted readable content from the page with enough words to pass validation checks easily and has more than two hundred words to be considered substantial content by the error detection system which requires at least two hundred words before it will skip additional heuristic checks on the page so we need to pad this out with more and more text content to ensure the word count threshold is properly met during testing of the analysis worker pipeline orchestration logic and error handling paths including timeout handling and score calculation plus edge cases like empty HTML responses unreachable URLs redirect chains and very large pages plus content hash deduplication logic',
    cleanedHtml: '<p>cleaned content</p>',
    author: 'Test Author',
    publishedDate: '2024-01-15',
    lastUpdatedDate: null,
    _extractionMethod: 'trafilatura',
  }),
  cleanTextContent: vi.fn((text: string) => text),
}));

vi.mock('@shared/scoring', () => ({
  calculateTotalAIReadinessScore: vi.fn().mockReturnValue(72),
  calculateDetailedContentScore: vi.fn().mockReturnValue({ overall: 6.5 }),
  getCriticalCrawlabilityIssues: vi.fn().mockReturnValue([]),
}));

vi.mock('../services/contentSummaryService', () => ({
  buildContentSummary: vi.fn().mockReturnValue({
    verdict: 'Test verdict.',
    topIssues: [],
    quickWins: [],
    pageTypeNote: null,
    stats: { wordCount: 500, readingTime: 3 },
  }),
}));

vi.mock('../utils/logger', () => ({
  workerLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('../utils/hostCache', () => ({
  hostCache: { clearHost: vi.fn() },
}));

vi.mock('cheerio', () => ({
  load: vi.fn().mockReturnValue(
    Object.assign(
      vi.fn().mockReturnValue({
        map: vi.fn().mockReturnValue({ get: vi.fn().mockReturnValue([]) }),
      }),
      {},
    ),
  ),
}));

// The size comes from the parsed page, and cheerio is a stub here.
vi.mock('../workers/largePages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workers/largePages')>()),
  isLargePage: () => false,
}));

vi.mock('fs/promises', () => ({
  default: {
    mkdir: vi.fn().mockResolvedValue(undefined),
    writeFile: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../services/embeddingService', () => ({
  calculateVectorConsensus: vi.fn().mockResolvedValue({ score: 7, error: null }),
}));

vi.mock('../utils/crawlFetchers', () => ({
  fetchRobotsTxt: vi
    .fn()
    .mockResolvedValue({ status: 'success', content: 'User-agent: *\nAllow: /' }),
  fetchSitemap: vi.fn().mockResolvedValue({ status: 'not_found', content: null }),
}));

vi.mock('../workers/analysis/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workers/analysis/config')>()),
  MAX_CONCURRENT_JOBS: 3,
  AI_STAGE1_CHAR_LIMIT: 50000,
}));

// The real function keeps the fact that the server stops, for all tests after it.
// geminiRetry.test.ts tests it.
vi.mock('../utils/scanStop', async (importOriginal) => ({
  ...(await importOriginal<typeof ScanStopModule>()),
  stopAllScanWaits: vi.fn(),
}));

vi.mock('../services/webhookService', () => ({
  notifyReportCompleted: vi.fn().mockResolvedValue(undefined),
  notifyReportFailed: vi.fn().mockResolvedValue(undefined),
  notifyFindingsRegressed: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../services/apiKeyService', () => ({
  refundApiCredit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../services/findings/reconcileReport', () => ({
  reconcileReportFindings: vi.fn().mockResolvedValue(undefined),
}));

// ── Now import the module under test + mocked modules ─────────────────────

import {
  startAnalysisWorker,
  runAnalysisJobAndWait,
  cleanupStaleReports,
  hasActiveJobs,
  waitForJobCompletion,
} from '../workers/analysisWorker';
import { storage } from '../storage';
import { aiService } from '../services/ai';
import { scanStopSignal, stopAllScanWaits, stopScanWaits } from '../utils/scanStop';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { db } from '../db';
import { detectPageErrors } from '../workers/analysis/errorDetection';
import { notifyReportCompleted, notifyReportFailed } from '../services/webhookService';
import { refundApiCredit } from '../services/apiKeyService';
import { reconcileReportFindings } from '../services/findings/reconcileReport';
import {
  computeContentHash,
  findCachedAnalysis,
  cloneCachedResult,
  findScreenshotForContent,
} from '../workers/analysis/contentHashService';
import { detectFramework, calculateJsVisibilityGap } from '../workers/analysis/jsVisibilityGap';
import { measureHiddenRawText, measureVisibleText } from '../workers/analysis/visibleTextGap';
import { renderWithBrowser } from '../services/browserRenderer';
import { performDeterministicAnalysis } from '../services/analysisService';
import {
  analyzeCrawlability,
  recalculateCrawlabilityWithExtractableContent,
  recalculateCrawlabilityWithBotRefusal,
} from '../services/crawlabilityAnalysis';
import { extractMainText } from '../workers/analysis/mainText';
import { extractReadableContent } from '../workers/analysis/htmlProcessing';
import { computeContentSignals } from '../workers/analysis/contentSignals';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';
import { readOwnSites } from '../services/ownSites';

// ── Typed mock accessors ──────────────────────────────────────────────────

const mStorage = storage as any;
const mFetch = fetchWithTimeout as ReturnType<typeof vi.fn>;
const mDb = db as any;
const mDetectPageErrors = detectPageErrors as ReturnType<typeof vi.fn>;
const mComputeContentHash = computeContentHash as ReturnType<typeof vi.fn>;
const mFindCachedAnalysis = findCachedAnalysis as ReturnType<typeof vi.fn>;
const mCloneCachedResult = cloneCachedResult as ReturnType<typeof vi.fn>;
const mFindScreenshot = findScreenshotForContent as ReturnType<typeof vi.fn>;
const mDetectFramework = detectFramework as ReturnType<typeof vi.fn>;
const mCalculateJsVisibilityGap = calculateJsVisibilityGap as ReturnType<typeof vi.fn>;
const mMeasureVisibleText = measureVisibleText as ReturnType<typeof vi.fn>;
const mMeasureHiddenRawText = measureHiddenRawText as ReturnType<typeof vi.fn>;
const mRenderWithBrowser = renderWithBrowser as ReturnType<typeof vi.fn>;
const mPerformDeterministicAnalysis = performDeterministicAnalysis as ReturnType<typeof vi.fn>;
const mAnalyzeCrawlability = analyzeCrawlability as ReturnType<typeof vi.fn>;
const mRecalculateCrawlabilityWithExtractableContent =
  recalculateCrawlabilityWithExtractableContent as ReturnType<typeof vi.fn>;
const mRecalculateCrawlabilityWithBotRefusal = recalculateCrawlabilityWithBotRefusal as ReturnType<
  typeof vi.fn
>;
const mExtractMainText = extractMainText as ReturnType<typeof vi.fn>;
const mExtractReadableContent = extractReadableContent as ReturnType<typeof vi.fn>;
const mComputeContentSignals = computeContentSignals as ReturnType<typeof vi.fn>;
const mFetchRobotsTxt = fetchRobotsTxt as ReturnType<typeof vi.fn>;
const mFetchSitemap = fetchSitemap as ReturnType<typeof vi.fn>;
const mReadOwnSites = readOwnSites as ReturnType<typeof vi.fn>;
const mAiService = aiService as any;

// ── Helpers ───────────────────────────────────────────────────────────────

function makeReport(overrides: any = {}) {
  return {
    id: 'test-job-123',
    url: 'https://example.com/article/test',
    status: 'processing',
    finalScores: null,
    deterministicData: null,
    aiPromptResults: null,
    contentAuthor: null,
    contentPublishedDate: null,
    contentLastUpdatedDate: null,
    llmData: null,
    screenshotUrl: null,
    ...overrides,
  };
}

function makeFetchResponse(html: string, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    text: vi.fn().mockResolvedValue(html),
    json: vi.fn().mockResolvedValue({}),
    // The worker reads the page stream with a byte cap (readBoundedBody).
    body: new Response(html).body,
    headers: new Map([['content-type', 'text/html']]),
  };
}

const VALID_HTML = `<!DOCTYPE html>
<html><head><title>Test Page</title></head>
<body>
<h1>Hello World</h1>
<p>This is a test page with enough content to pass word count validation. 
It contains multiple paragraphs and sentences to simulate real web content 
that would be analyzed by the worker pipeline. The content needs to be 
sufficiently long to avoid being flagged as empty or too short.</p>
<p>Additional paragraph with more meaningful content about various topics
including technology, science, and general knowledge that provides substance
for the analysis engine to work with properly.</p>
</body></html>`;

/** What a browser shows of VALID_HTML: its text, one line per block. */
const VALID_VISIBLE_TEXT = VALID_HTML.replace(/<title>[\s\S]*?<\/title>/, '')
  .replace(/<\/(h1|p|li|div)>/g, '\n')
  .replace(/<[^>]+>/g, ' ')
  .split('\n')
  .map((line) => line.replace(/\s+/g, ' ').trim())
  .filter(Boolean)
  .join('\n');

/** Wait for the async processAnalysisJob to finish */
async function waitForJob(timeoutMs = 5000) {
  // setImmediate, not a timer: the mocked job finishes in a few event-loop
  // turns, and a 50 ms poll plus a 100 ms tail cost about 10 s per run.
  const tick = () => new Promise((r) => setImmediate(r));
  const start = Date.now();
  while (hasActiveJobs() && Date.now() - start < timeoutMs) {
    await tick();
  }
  // A few more turns, so the job's final .finally() callbacks run.
  for (let i = 0; i < 5; i++) await tick();
}

// ── Setup ─────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks keeps implementations, so set every mock that a test
  // overrides back to its default here. Without this, a value set by one test
  // (a browser render, a crawlability failure) leaked into the next, and the
  // file passed only in its written order.
  mRenderWithBrowser.mockResolvedValue({ html: null, error: 'PLAYWRIGHT_DISABLED' });
  mPerformDeterministicAnalysis.mockResolvedValue(DETERMINISTIC_RESULT);
  mAnalyzeCrawlability.mockResolvedValue({ overallScore: 75 });
  mFetchRobotsTxt.mockResolvedValue({ status: 'success', content: 'User-agent: *\nAllow: /' });
  mFetchSitemap.mockResolvedValue({ status: 'not_found', content: null });
  mAiService.performSemanticAnalysis.mockResolvedValue('AI analysis result');
  mAiService.getCurrentProviderName.mockReturnValue('Groq');

  // Default happy-path mocks
  mStorage.getAnalysisReport.mockResolvedValue(makeReport());
  mStorage.updateAnalysisReport.mockResolvedValue({});
  mStorage.getAIPrompts.mockResolvedValue([]);
  mFetch.mockResolvedValue(makeFetchResponse(VALID_HTML));

  // DB concurrency: allow jobs through (0 active)
  mDb.select.mockImplementation(() => {
    const c: any = {};
    c.from = vi.fn().mockReturnValue(c);
    c.where = vi.fn().mockResolvedValue([{ count: 0 }]);
    c.orderBy = vi.fn().mockReturnValue(c);
    c.limit = vi.fn().mockResolvedValue([]);
    return c;
  });
  mDb.update.mockImplementation(() => {
    const c: any = {};
    c.set = vi.fn().mockReturnValue(c);
    c.where = vi.fn().mockReturnValue(c);
    c.returning = vi.fn().mockResolvedValue([{ id: 'test-job-123' }]);
    return c;
  });

  // Default: the page is not on a site that the user added
  mReadOwnSites.mockResolvedValue(() => false);

  // Default: no cached analysis
  mFindCachedAnalysis.mockResolvedValue(null);
  mComputeContentHash.mockReturnValue('abc123hash');
  mCloneCachedResult.mockResolvedValue(false);
  mFindScreenshot.mockResolvedValue(null);

  // Default: no SPA markers
  mDetectFramework.mockReturnValue({ hasSPAMarkers: false, detectedFramework: null });
  mMeasureVisibleText.mockReturnValue(null);
  mExtractMainText.mockReturnValue({ html: '<p>main</p>', text: 'main', wordCount: 50 });

  // Default: error detection passes
  mDetectPageErrors.mockReturnValue({ shouldFail: false, errorMessage: '', errorDetails: [] });
});

afterEach(async () => {
  // Ensure no jobs leak between tests
  await waitForJob(2000);
  vi.restoreAllMocks();
});

// ── Tests ─────────────────────────────────────────────────────────────────

describe('analysisWorker', () => {
  describe('job initialization and processing flow', () => {
    it('should fetch the report from storage and begin processing', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mStorage.getAnalysisReport).toHaveBeenCalledWith('test-job-123');
    });

    it('should update status to fetching at the start of processing', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const fetchingCall = calls.find((c: any) => c[1]?.status === 'fetching');
      expect(fetchingCall).toBeTruthy();
      expect(fetchingCall[1].currentStage).toContain('Fetching');
    });

    it('should return early without failing when report not found', async () => {
      mStorage.getAnalysisReport.mockResolvedValue(null);
      await startAnalysisWorker('nonexistent-id');
      await waitForJob();
      // No failed status update — just returns early
      const failCalls = mStorage.updateAnalysisReport.mock.calls.filter(
        (c: any) => c[0] === 'nonexistent-id' && c[1]?.status === 'failed',
      );
      expect(failCalls.length).toBe(0);
    });

    it('should call fetchWithTimeout with the report URL', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mFetch).toHaveBeenCalledWith(
        'https://example.com/article/test',
        expect.objectContaining({ headers: expect.any(Object) }),
        15000,
      );
    });

    it('fetches the page as GenReadyBot and asks for HTML, like a crawler', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mFetch).toHaveBeenCalledWith(
        'https://example.com/article/test',
        expect.objectContaining({
          headers: expect.objectContaining({
            'User-Agent': expect.stringContaining('GenReadyBot/1.0'),
            Accept: expect.stringMatching(/^text\/html/),
          }),
        }),
        15000,
      );
    });
  });

  describe('stage progression through the pipeline', () => {
    it('should progress through fetching → processing → analyzing_ai → complete', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const statuses = calls.map((c: any) => c[1]?.status).filter(Boolean);
      expect(statuses).toContain('fetching');
      expect(statuses).toContain('processing');
      expect(statuses).toContain('complete');
    });

    it('should set descriptive currentStage messages', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const stages = calls.map((c: any) => c[1]?.currentStage).filter(Boolean);
      expect(stages.some((s: string) => s.includes('Fetching'))).toBe(true);
      expect(stages.some((s: string) => s.includes('Analyzing'))).toBe(true);
    });

    it('should call performDeterministicAnalysis with page HTML and URL', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mPerformDeterministicAnalysis).toHaveBeenCalled();
      const call = mPerformDeterministicAnalysis.mock.calls[0];
      expect(call[0]).toBe('https://example.com/article/test');
      expect(call[1]).toContain('Hello World');
    });

    it('hands on the address that the redirects ended on', async () => {
      const finalUrl = 'https://www.example.com/article/test';
      mFetch.mockResolvedValue({ ...makeFetchResponse(VALID_HTML), url: finalUrl });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mPerformDeterministicAnalysis.mock.calls[0][3]).toMatchObject({ finalUrl });
    });

    it('should enter analyzing_ai stage for full scope reports', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const aiStage = calls.find((c: any) => c[1]?.status === 'analyzing_ai');
      expect(aiStage).toBeTruthy();
    });
  });

  describe('final score calculation and report completion', () => {
    it('a hand-started scan never asks for the regression email', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(reconcileReportFindings).toHaveBeenCalledWith('test-job-123', {
        regressionEmail: false,
      });
    });

    it('runAnalysisJobAndWait passes the email option and waits for the reconcile', async () => {
      let finishReconcile!: () => void;
      (reconcileReportFindings as any).mockImplementationOnce(
        () => new Promise<null>((resolve) => (finishReconcile = () => resolve(null))),
      );

      let done = false;
      const run = runAnalysisJobAndWait('test-job-123', {
        skipScreenshot: true,
        regressionEmail: true,
      }).then(() => {
        done = true;
      });
      await vi.waitFor(() => expect(reconcileReportFindings).toHaveBeenCalled());
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

      expect(reconcileReportFindings).toHaveBeenCalledWith('test-job-123', {
        regressionEmail: true,
      });
      expect(done).toBe(false);

      finishReconcile();
      await run;
      expect(done).toBe(true);
    });

    it('should calculate and store final scores on completion', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const completeCall = calls.find((c: any) => c[1]?.status === 'complete');
      expect(completeCall).toBeTruthy();
      expect(completeCall[1].finalScores).toMatchObject({
        overall: 72,
        content_score: 65,
        crawlability_score: 75,
      });
    });

    it('should include finalScores.snapshot with the precomputed breakdown', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const completeCall = calls.find((c: any) => c[1]?.status === 'complete');
      expect(completeCall).toBeTruthy();
      const snapshot = completeCall[1].finalScores.snapshot;
      expect(snapshot).toBeDefined();
      // Concrete values derived from this file's @shared/scoring mocks:
      // calculateTotalAIReadinessScore -> 72; calculateDetailedContentScore ->
      // { overall: 6.5 } so contentScore = 65 and contentBreakdown is that
      // object verbatim; getCriticalCrawlabilityIssues -> [] so count = 0;
      // crawlability from performDeterministicAnalysis mock (overallScore 75).
      expect(snapshot.overall).toBe(72);
      expect(snapshot.contentScore).toBe(65);
      expect(snapshot.crawlabilityScore).toBe(75);
      expect(snapshot.criticalIssueCount).toBe(0);
      expect(snapshot.contentBreakdown).toEqual({ overall: 6.5 });
      // Fresh analysis must NOT flag the report as cache-cloned
      expect(completeCall[1].fromCache).toBeUndefined();
    });

    it('should store extractedText, markdown, and contentHash', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const completeCall = calls.find((c: any) => c[1]?.status === 'complete');
      expect(completeCall[1].extractedText).toBeDefined();
      expect(completeCall[1].readabilityMarkdown).toBe('# Test markdown content');
      expect(completeCall[1].contentHash).toBe('abc123hash');
    });

    it('should record which engine extracted the page', async () => {
      // The pipeline silently falls back between trafilatura, Readability and a
      // tag-strip, and the three read pages very differently. Without this
      // recorded, an unexpected content score cannot be traced to its cause.
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const completeCall = calls.find((c: any) => c[1]?.status === 'complete');
      expect(completeCall[1].deterministicData.extraction_method).toBe('trafilatura');
      expect(completeCall[1].deterministicData.extraction_source).toBe('static');
    });

    it('should preserve limitedView flag from pre-analysis scores', async () => {
      // In production, routes/reports.ts sets finalScores.limitedView BEFORE
      // starting the worker. The worker's single read of the report must
      // preserve existing finalScores fields when writing final scores.
      mStorage.getAnalysisReport.mockResolvedValue(
        makeReport({ finalScores: { limitedView: true } }),
      );

      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const completeCall = calls.find((c: any) => c[1]?.status === 'complete');
      expect(completeCall[1].finalScores.limitedView).toBe(true);
    });

    it('should store content author and dates from extraction', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const completeCall = calls.find((c: any) => c[1]?.status === 'complete');
      expect(completeCall[1].contentAuthor).toBe('Test Author');
      // Worker converts the extracted ISO string to a Date object before
      // storing (schema columns are timestamptz).
      expect(completeCall[1].contentPublishedDate).toEqual(new Date('2024-01-15'));
    });
  });

  describe('error handling — fetch failures', () => {
    it('should mark report as failed on timeout', async () => {
      mFetch.mockRejectedValue(new Error('timeout exceeded'));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const failedCall = calls.find((c: any) => c[1]?.status === 'failed');
      expect(failedCall).toBeTruthy();
      expect(failedCall[1].errorMessage).toContain('too long to respond');
    });

    it('should mark report as failed when domain not found', async () => {
      mFetch.mockRejectedValue(new Error('getaddrinfo ENOTFOUND example.invalid'));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const failedCall = calls.find((c: any) => c[1]?.status === 'failed');
      expect(failedCall).toBeTruthy();
      expect(failedCall[1].errorMessage).toContain('domain could not be found');
    });

    it('should mark report as failed when connection refused', async () => {
      mFetch.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:443'));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const failedCall = calls.find((c: any) => c[1]?.status === 'failed');
      expect(failedCall).toBeTruthy();
      expect(failedCall[1].errorMessage).toContain('Could not connect');
    });

    it('should use UnsafeRedirectError message directly', async () => {
      const error = new Error('Redirect to private IP 192.168.1.1 blocked');
      error.name = 'UnsafeRedirectError';
      mFetch.mockRejectedValue(error);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const failedCall = calls.find((c: any) => c[1]?.status === 'failed');
      expect(failedCall).toBeTruthy();
      expect(failedCall[1].errorMessage).toBe('Redirect to private IP 192.168.1.1 blocked');
    });

    it('should use generic message for unknown errors', async () => {
      mFetch.mockRejectedValue(new Error('some random error'));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const failedCall = calls.find((c: any) => c[1]?.status === 'failed');
      expect(failedCall).toBeTruthy();
      expect(failedCall[1].errorMessage).toContain('unexpected error');
    });
  });

  describe('error handling — page content detection', () => {
    it('should fail when detectPageErrors finds a 404 page', async () => {
      mDetectPageErrors.mockReturnValue({
        shouldFail: true,
        errorMessage: 'This page was not found.',
        errorDetails: ['The URL may have changed'],
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const failedCall = calls.find((c: any) => c[1]?.status === 'failed');
      expect(failedCall).toBeTruthy();
      expect(failedCall[1].errorMessage).toContain('not found');
    });

    it('should fail when bot protection is detected', async () => {
      mDetectPageErrors.mockReturnValue({
        shouldFail: true,
        errorMessage: 'This website has bot protection.',
        errorDetails: ['CAPTCHA detected'],
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const failedCall = calls.find((c: any) => c[1]?.status === 'failed');
      expect(failedCall).toBeTruthy();
      expect(failedCall[1].errorMessage).toContain('bot protection');
    });

    it('tells report.failed subscribers when an API scan hits a page error', async () => {
      const finalScores = { apiKeyId: 'key-1', apiScope: 'full', source: 'api' };
      mStorage.getAnalysisReport.mockResolvedValue(makeReport({ finalScores }));
      mDetectPageErrors.mockReturnValue({
        shouldFail: true,
        errorMessage: 'This page was not found.',
        errorDetails: [],
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(notifyReportFailed).toHaveBeenCalledWith(
        'test-job-123',
        'https://example.com/article/test',
        finalScores,
        expect.stringContaining('not found'),
      );
    });

    it('gives back the API credit when an API scan fails', async () => {
      const finalScores = { apiKeyId: 'key-1', apiScope: 'full', apiUsageLogId: 42 };
      mStorage.getAnalysisReport.mockResolvedValue(makeReport({ finalScores }));
      mDetectPageErrors.mockReturnValue({
        shouldFail: true,
        errorMessage: 'This page was not found.',
        errorDetails: [],
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(refundApiCredit).toHaveBeenCalledWith(42, 'site');
    });

    it('blames the website for a failed fetch, and us for a failure after it', async () => {
      const finalScores = { apiKeyId: 'key-1', apiScope: 'full', apiUsageLogId: 42 };
      mStorage.getAnalysisReport.mockResolvedValue(makeReport({ finalScores }));

      mFetch.mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND example.invalid'));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(refundApiCredit).toHaveBeenLastCalledWith(42, 'site');

      const stalled = new ReadableStream({ pull: (c) => c.error(new Error('terminated')) });
      mFetch.mockResolvedValueOnce({ ...makeFetchResponse(VALID_HTML), body: stalled });
      vi.mocked(refundApiCredit).mockClear();
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(refundApiCredit).toHaveBeenLastCalledWith(42, 'site');

      // The name of the error is the same as for a slow website.
      mPerformDeterministicAnalysis.mockRejectedValueOnce(new Error('database timeout'));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(refundApiCredit).toHaveBeenLastCalledWith(42, 'internal');
    });

    it('should NOT call performDeterministicAnalysis when error detected', async () => {
      mDetectPageErrors.mockReturnValue({
        shouldFail: true,
        errorMessage: 'No readable content.',
        errorDetails: [],
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mPerformDeterministicAnalysis).not.toHaveBeenCalled();
    });
  });

  describe('a site of the user that refuses our crawler name', () => {
    beforeEach(() => {
      mReadOwnSites.mockResolvedValue(() => true);
    });

    const PAGE = 'https://example.com/article/test';
    const pageFetches = () => mFetch.mock.calls.filter((c: any) => c[0] === PAGE);
    const agentOf = (call: any) => call[1].headers['User-Agent'] as string;
    const failedUpdates = () =>
      mStorage.updateAnalysisReport.mock.calls.filter((c: any) => c[1]?.status === 'failed');
    /** GenReadyBot gets a 403. Any other name gets the page. */
    const refuseOurName = () =>
      mFetch.mockImplementation(async (_url: string, init: any) =>
        String(init?.headers?.['User-Agent'] ?? '').includes('GenReadyBot')
          ? makeFetchResponse('Forbidden', 403)
          : makeFetchResponse(VALID_HTML),
      );

    it('reads the page again with a browser name', async () => {
      refuseOurName();
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const [first, second] = pageFetches();
      expect(agentOf(first)).toContain('GenReadyBot/1.0');
      expect(agentOf(second)).toMatch(/Chrome\/\d+/);
      expect(agentOf(second)).not.toContain('GenReadyBot');
    });

    it('makes a report from the page the browser name got, not a failed scan', async () => {
      refuseOurName();
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(failedUpdates()).toEqual([]);
      expect(mPerformDeterministicAnalysis).toHaveBeenCalledWith(
        PAGE,
        VALID_HTML,
        expect.anything(),
        expect.objectContaining({ normalStatusCode: 200 }),
      );
    });

    it('scores the page as closed to crawlers the site does not know', async () => {
      refuseOurName();
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mRecalculateCrawlabilityWithBotRefusal).toHaveBeenCalledWith(expect.anything(), {
        status: 403,
      });
    });

    it('renders with the browser name too, so the render is of the same page', async () => {
      refuseOurName();
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mRenderWithBrowser).toHaveBeenCalledWith(PAGE, {
        userAgent: expect.stringMatching(/Chrome\/\d+/),
        allowNavigation: expect.any(Function),
      });
    });

    it('treats the page as refused when the site refuses a browser name as well', async () => {
      mFetch.mockImplementation(async () => makeFetchResponse('Forbidden', 403));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      // Refused under both names: nothing shows that the name is the reason,
      // so the page goes to the error check as a 403, as before.
      expect(mDetectPageErrors.mock.calls.at(-1)?.[0]).toBe(403);
      expect(mRecalculateCrawlabilityWithBotRefusal).not.toHaveBeenCalled();
    });

    describe('that sends a browser on to another site', () => {
      const OTHER = 'https://other.test/start';
      const isOwn = (url: string) => !url.includes('other.test');
      const TEXT =
        'example.com refused our crawler, GenReadyBot, with HTTP 403 (forbidden), and sends a browser on to other.test, so we made no report.';
      beforeEach(() => {
        mReadOwnSites.mockResolvedValue(isOwn);
      });
      const scan = async () => {
        await startAnalysisWorker('test-job-123');
        await waitForJob();
      };
      const expectRefused = () => {
        expect(failedUpdates()).toHaveLength(1);
        expect(failedUpdates()[0][1].errorMessage).toContain(TEXT);
        // One read for the whole scan: a later read could fail and change the answer.
        expect(mReadOwnSites).toHaveBeenCalledTimes(1);
        expect(mPerformDeterministicAnalysis).not.toHaveBeenCalled();
        expect(reconcileReportFindings).not.toHaveBeenCalled();
      };

      it('ends the scan when the redirect is in the answer', async () => {
        mFetch.mockImplementation(async (_url, init, _timeout, _max, allowRedirect) => {
          if (init.headers['User-Agent'].includes('GenReadyBot')) {
            // Our own name may go everywhere, so this request has no check.
            expect(allowRedirect).toBeUndefined();
            return makeFetchResponse('Forbidden', 403);
          }
          expect(await allowRedirect('https://www.example.com/')).toBe(true);
          expect(await allowRedirect(OTHER)).toBe(false);
          throw new Error('Redirect not followed');
        });
        await scan();
        expect(mRenderWithBrowser).not.toHaveBeenCalled();
        expectRefused();
      });

      it('ends the scan when a script moves the page there', async () => {
        refuseOurName();
        mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
        mRenderWithBrowser.mockImplementation(async (_url, { allowNavigation }) => {
          expect(await allowNavigation(OTHER)).toBe(false);
          return { html: '', visibleText: '', error: 'blocked' };
        });
        await scan();
        expectRefused();
      });
    });

    it('asks one time only when our name gets the page', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(pageFetches().length).toBe(1);
      expect(mRecalculateCrawlabilityWithBotRefusal).not.toHaveBeenCalled();
    });
  });

  describe('a site that the user did not add, and that refuses our crawler name', () => {
    const PAGE = 'https://example.com/article/test';
    const finalScores = { apiKeyId: 'key-1', apiScope: 'full', apiUsageLogId: 42 };
    const refuse = (status = 403, url?: string) =>
      mFetch.mockImplementation(async () => ({ ...makeFetchResponse('No', status), url }));
    const updates = () => mStorage.updateAnalysisReport.mock.calls.map((c: any) => c[1]);
    const scan = async (report: object = {}) => {
      mStorage.getAnalysisReport.mockResolvedValue(makeReport({ userId: 'user-1', ...report }));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      return updates().find((u: any) => u.status === 'failed');
    };

    it.each([401, 402, 403])(
      'takes HTTP %i as the answer and asks no second time',
      async (status) => {
        refuse(status);
        const failed = await scan();
        expect(mFetch).toHaveBeenCalledTimes(1);
        expect(mFetch.mock.calls[0][1].headers['User-Agent']).toContain('GenReadyBot/1.0');
        expect(mRenderWithBrowser).not.toHaveBeenCalled();
        expect(failed.errorMessage).toContain(
          `example.com refused our crawler, GenReadyBot, with HTTP ${status}`,
        );
      },
    );

    it('opens no browser for a page that needs JavaScript', async () => {
      refuse();
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
      await scan();
      expect(mRenderWithBrowser).not.toHaveBeenCalled();
    });

    it('needs the address after redirects in the sites of the user too', async () => {
      refuse(403, 'https://shop.test/');
      mReadOwnSites.mockResolvedValue((url: string) => url === PAGE);
      expect((await scan()).errorMessage).toContain('If shop.test is your site, add it');
      expect(mReadOwnSites).toHaveBeenCalledWith('user-1');
      expect(mFetch).toHaveBeenCalledTimes(1);
    });

    it('asks no second time, and does not say "add it", when we cannot read the sites', async () => {
      refuse();
      mReadOwnSites.mockResolvedValue(null);
      const { errorMessage } = await scan();
      expect(mFetch).toHaveBeenCalledTimes(1);
      expect(mRenderWithBrowser).not.toHaveBeenCalled();
      expect(errorMessage).toContain('We could not check your sites, so scan again');
      expect(errorMessage).not.toContain('add it');
    });

    it('does not say "add it" when a redirect ends on a site that is added', async () => {
      refuse(403, 'https://shop.test/');
      mReadOwnSites.mockResolvedValue((url: string) => url !== PAGE);
      const { errorMessage } = await scan();
      expect(errorMessage).toContain('If shop.test is in your sites, scan the final address.');
      expect(errorMessage).not.toContain('add it');
    });

    it('scores nothing, takes no picture and leaves the findings of the page as they are', async () => {
      refuse();
      await scan();
      expect(mPerformDeterministicAnalysis).not.toHaveBeenCalled();
      expect(mAnalyzeCrawlability).not.toHaveBeenCalled();
      expect(mFindCachedAnalysis).not.toHaveBeenCalled();
      expect(mFindScreenshot).not.toHaveBeenCalled();
      expect(reconcileReportFindings).not.toHaveBeenCalled();
      expect(notifyReportCompleted).not.toHaveBeenCalled();
      expect(updates().some((u: any) => u.finalScores || u.deterministicData)).toBe(false);
    });

    it('gives back the API credit and tells the webhook why', async () => {
      refuse();
      const failed = await scan({ finalScores });
      expect(refundApiCredit).toHaveBeenCalledWith(42, 'site');
      expect(notifyReportFailed).toHaveBeenCalledWith(
        'test-job-123',
        PAGE,
        finalScores,
        failed.errorMessage,
      );
    });

    it('tells a visitor to sign in first', async () => {
      refuse();
      expect((await scan({ userId: null })).errorMessage).toContain('create a free account');
      expect(mReadOwnSites).toHaveBeenCalledWith(null);
    });

    it('does not end a scan that was cancelled as a failed one', async () => {
      refuse();
      mReadOwnSites.mockImplementation(async () => {
        mStorage.getAnalysisReport.mockResolvedValue(makeReport({ status: 'cancelled' }));
        return () => false;
      });
      expect(await scan()).toBeUndefined();
    });

    it.each([404, 429, 500, 503])('does not ask for HTTP %i: it is no refusal', async (status) => {
      refuse(status);
      await scan();
      expect(mReadOwnSites).not.toHaveBeenCalled();
      expect(mDetectPageErrors.mock.calls.at(-1)?.[0]).toBe(status);
    });
  });

  describe('bot-protection recovery via headless render', () => {
    beforeEach(() => {
      mReadOwnSites.mockResolvedValue(() => true);
    });

    it('should attempt a browser render on a plain-fetch 403 even without SPA markers', async () => {
      mFetch.mockImplementation(async () => makeFetchResponse(VALID_HTML, 403));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mRenderWithBrowser).toHaveBeenCalledWith('https://example.com/article/test');
    });

    it('should classify on the browser status when a render clears a plain-fetch 403', async () => {
      mFetch.mockImplementation(async () => makeFetchResponse(VALID_HTML, 403));
      mRenderWithBrowser.mockResolvedValue({
        html: VALID_HTML,
        wordCount: 120,
        timedOut: false,
        status: 200,
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mDetectPageErrors).toHaveBeenCalledWith(
        200,
        expect.any(String),
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
    });

    it('should still classify as blocked when the browser render also comes back 403', async () => {
      mFetch.mockImplementation(async () => makeFetchResponse(VALID_HTML, 403));
      mRenderWithBrowser.mockResolvedValue({
        html: '',
        wordCount: 0,
        timedOut: false,
        status: 403,
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mDetectPageErrors).toHaveBeenCalledWith(
        403,
        expect.any(String),
        expect.any(Number),
        expect.any(Number),
        expect.any(Object),
      );
    });
  });

  describe('content hash deduplication', () => {
    it('should compute content hash from fetched HTML', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mComputeContentHash).toHaveBeenCalled();
    });

    it('should check for cached analysis with URL and hash', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mFindCachedAnalysis).toHaveBeenCalledWith(
        'https://example.com/article/test',
        'abc123hash',
      );
    });

    it('should clone cached result and skip full analysis on cache hit', async () => {
      mFindCachedAnalysis.mockResolvedValue('cached-report-id');
      mCloneCachedResult.mockResolvedValue(true);
      mStorage.getAnalysisReport
        .mockResolvedValueOnce(makeReport()) // initial fetch
        .mockResolvedValueOnce(
          makeReport({
            // cloned report
            deterministicData: { crawlability_analysis: { overallScore: 80 } },
            aiPromptResults: {},
          }),
        )
        .mockResolvedValueOnce(makeReport({ finalScores: {} })); // pre-scores

      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mCloneCachedResult).toHaveBeenCalledWith('cached-report-id', 'test-job-123');
      expect(mPerformDeterministicAnalysis).not.toHaveBeenCalled();
    });

    it('keeps the API metadata the route layer wrote, on a cache hit', async () => {
      // apiKeyId is how a webhook finds its subscriber. A cache hit used to
      // replace finalScores wholesale, so a scan of an unchanged page told
      // nobody it had finished - which is every repeat scan of a stable URL.
      mFindCachedAnalysis.mockResolvedValue('cached-report-id');
      mCloneCachedResult.mockResolvedValue(true);
      mAnalyzeCrawlability.mockResolvedValue({ overallScore: 75 });
      mFetchRobotsTxt.mockResolvedValue({
        status: 'success',
        content: 'User-agent: *\nAllow: /',
      });
      mFetchSitemap.mockResolvedValue({ status: 'not_found', content: null });

      const routeMetadata = { apiScope: 'crawlability', source: 'api', apiKeyId: 'key-1' };
      mStorage.getAnalysisReport
        .mockResolvedValueOnce(makeReport({ finalScores: routeMetadata }))
        .mockResolvedValueOnce(
          makeReport({
            finalScores: routeMetadata,
            deterministicData: { crawlability_analysis: { overallScore: 80 } },
            aiPromptResults: {},
          }),
        );

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      const cacheWrite = mStorage.updateAnalysisReport.mock.calls.find(
        (c: any) => c[1]?.finalScores?._fromCache === true,
      );
      expect(cacheWrite).toBeTruthy();
      expect(cacheWrite[1].finalScores).toMatchObject(routeMetadata);
      // And still writes the scores it computed.
      expect(cacheWrite[1].finalScores.overall).toBe(72);
    });

    it('checks https again on a cache hit, in both places that store it', async () => {
      mFindCachedAnalysis.mockResolvedValue('cached-report-id');
      mCloneCachedResult.mockResolvedValue(true);
      mAnalyzeCrawlability.mockResolvedValue({ overallScore: 75 });
      const finalUrl = 'https://example.com/article/test';
      mFetch.mockResolvedValue({ ...makeFetchResponse(VALID_HTML), url: finalUrl });
      const technical_trust_signals = { https_enabled: false, title_tag_present: true };
      mStorage.getAnalysisReport
        .mockResolvedValueOnce(makeReport({ url: 'http://example.com/article/test' }))
        .mockResolvedValue(
          makeReport({ deterministicData: { technical_trust_signals }, aiPromptResults: {} }),
        );

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      expect(mAnalyzeCrawlability.mock.calls[0][2]).toMatchObject({ finalUrl });
      const write = mStorage.updateAnalysisReport.mock.calls.find(
        (c: any) => c[1]?.finalScores?._fromCache === true,
      );
      expect(write[1].deterministicData.technical_trust_signals).toEqual({
        https_enabled: true,
        title_tag_present: true,
      });
    });

    // The metadata was kept, but nothing read it: the cache path returned
    // before the webhook and the findings memory. An API client waiting on
    // report.completed for a re-scan of an unchanged page waited forever, and
    // a revert to an earlier version of a page never raised finding.regressed.
    it('sends report.completed and reconciles findings on a cache hit', async () => {
      mFindCachedAnalysis.mockResolvedValue('cached-report-id');
      mCloneCachedResult.mockResolvedValue(true);
      mAnalyzeCrawlability.mockResolvedValue({ overallScore: 75 });
      mFetchRobotsTxt.mockResolvedValue({ status: 'success', content: 'User-agent: *\nAllow: /' });
      mFetchSitemap.mockResolvedValue({ status: 'not_found', content: null });

      const routeMetadata = { apiScope: 'full', source: 'api', apiKeyId: 'key-1' };
      mStorage.getAnalysisReport
        .mockResolvedValueOnce(makeReport({ finalScores: routeMetadata }))
        .mockResolvedValueOnce(
          makeReport({
            finalScores: routeMetadata,
            deterministicData: { crawlability_analysis: { overallScore: 80 } },
            aiPromptResults: {},
          }),
        );

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      expect(notifyReportCompleted).toHaveBeenCalledTimes(1);
      expect(notifyReportCompleted).toHaveBeenCalledWith(
        'test-job-123',
        'https://example.com/article/test',
        expect.objectContaining({ apiKeyId: 'key-1', overall: 72 }),
      );
      expect(reconcileReportFindings).toHaveBeenCalledTimes(1);
      expect(reconcileReportFindings).toHaveBeenCalledWith('test-job-123', {
        regressionEmail: false,
      });
      // Only after the cached scores are stored: reconciliation reads them.
      const writeOrder = mStorage.updateAnalysisReport.mock.invocationCallOrder.at(-1)!;
      expect((reconcileReportFindings as any).mock.invocationCallOrder[0]).toBeGreaterThan(
        writeOrder,
      );
    });

    describe('when the page is unchanged', () => {
      const oldChecks = { crawlability_analysis: { overallScore: 80 } };
      const routeMetadata = { apiScope: 'full', source: 'api', apiKeyId: 'key-2' };
      const writes = () => mStorage.updateAnalysisReport.mock.calls.map((c: any) => c[1]);
      const completeWrites = () => writes().filter((w: any) => w.status === 'complete');

      beforeEach(() => {
        mFindCachedAnalysis.mockResolvedValue('cached-report-id');
        mCloneCachedResult.mockResolvedValue(true);
        mStorage.getAnalysisReport.mockResolvedValue(
          makeReport({
            finalScores: routeMetadata,
            deterministicData: oldChecks,
            aiPromptResults: {},
          }),
        );
      });

      it('is complete only together with the fresh crawlability check', async () => {
        const fresh = { overallScore: 75 };
        mAnalyzeCrawlability.mockImplementation(async () => {
          expect(completeWrites()).toEqual([]);
          return fresh;
        });

        await startAnalysisWorker('test-job-123');
        await waitForJob();

        expect(mAnalyzeCrawlability).toHaveBeenCalled();
        expect(completeWrites()).toHaveLength(1);
        expect(completeWrites()[0].deterministicData.crawlability_analysis).toEqual(fresh);
      });

      // It used to end as complete with the old result of robots.txt.
      it('scans the page in full when the fresh check fails', async () => {
        mAnalyzeCrawlability
          .mockRejectedValueOnce(new Error('crawlability refresh failed'))
          .mockResolvedValue({ overallScore: 75 });

        await startAnalysisWorker('test-job-123');
        await waitForJob();

        expect(mPerformDeterministicAnalysis).toHaveBeenCalled();
        expect(completeWrites()).toHaveLength(1);
        expect(completeWrites()[0].finalScores).toMatchObject(routeMetadata);
        expect(completeWrites()[0].finalScores._fromCache).toBeUndefined();
        expect(notifyReportCompleted).toHaveBeenCalledTimes(1);
        expect(reconcileReportFindings).toHaveBeenCalledTimes(1);
      });

      it('ends as failed when the full scan fails too', async () => {
        mAnalyzeCrawlability.mockRejectedValue(new Error('crawlability check failed'));
        mPerformDeterministicAnalysis.mockRejectedValue(new Error('no analysis'));

        await startAnalysisWorker('test-job-123');
        await waitForJob();

        expect(completeWrites()).toEqual([]);
        expect(writes().at(-1)).toMatchObject({ status: 'failed' });
        expect(notifyReportCompleted).not.toHaveBeenCalled();
      });

      it('stays cancelled when the cancel comes during the fresh check', async () => {
        mAnalyzeCrawlability.mockImplementation(async () => {
          mStorage.getAnalysisReport.mockResolvedValue(makeReport({ status: 'cancelled' }));
          return { overallScore: 75 };
        });

        await startAnalysisWorker('test-job-123');
        await waitForJob();

        expect(completeWrites()).toEqual([]);
        expect(mPerformDeterministicAnalysis).not.toHaveBeenCalled();
        expect(notifyReportCompleted).not.toHaveBeenCalled();
      });
    });

    it('should persist fromCache and finalScores.snapshot on cache hit (fresh crawlability path)', async () => {
      mFindCachedAnalysis.mockResolvedValue('cached-report-id');
      mCloneCachedResult.mockResolvedValue(true);
      // Pin every mock the crawlability-refresh path depends on so this test
      // deterministically exercises the FIRST cache-clone write site.
      mAnalyzeCrawlability.mockResolvedValue({ overallScore: 75 });
      mFetchRobotsTxt.mockResolvedValue({
        status: 'success',
        content: 'User-agent: *\nAllow: /',
      });
      mFetchSitemap.mockResolvedValue({ status: 'not_found', content: null });
      mStorage.getAnalysisReport
        .mockResolvedValueOnce(makeReport()) // initial fetch
        .mockResolvedValueOnce(
          makeReport({
            // cloned report
            deterministicData: { crawlability_analysis: { overallScore: 80 } },
            aiPromptResults: {},
          }),
        );

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      const calls = mStorage.updateAnalysisReport.mock.calls;
      const cacheWrite = calls.find((c: any) => c[1]?.finalScores?._crawlabilityRefreshed === true);
      expect(cacheWrite).toBeTruthy();
      expect(cacheWrite[1].fromCache).toBe(true);
      const snapshot = cacheWrite[1].finalScores.snapshot;
      expect(snapshot).toBeDefined();
      // Values derived from the mocks: overall 72, contentScore 6.5*10 = 65,
      // crawlability from the FRESH analyzeCrawlability result (75, not the
      // cloned report's stale 80), criticalIssueCount [] -> 0.
      expect(snapshot.overall).toBe(72);
      expect(snapshot.contentScore).toBe(65);
      expect(snapshot.crawlabilityScore).toBe(75);
      expect(snapshot.criticalIssueCount).toBe(0);
      expect(snapshot.contentBreakdown).toEqual({ overall: 6.5 });
    });

    it.each([
      ['trafilatura', 5],
      ['basic-fallback', null],
    ])('scores the extractable content of a stored %s report as %s', async (method, percent) => {
      mFindCachedAnalysis.mockResolvedValue('cached-report-id');
      mCloneCachedResult.mockResolvedValue(true);
      mAnalyzeCrawlability.mockResolvedValue({ overallScore: 75 });
      mStorage.getAnalysisReport.mockResolvedValue(
        makeReport({
          deterministicData: {
            crawlability_analysis: { overallScore: 80 },
            extraction_method: method,
            extractableContent: { percent: 5, extractorWords: 50, mainTextWords: 1000 },
          },
          aiPromptResults: {},
        }),
      );
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mAnalyzeCrawlability.mock.calls[0][2]).toMatchObject({
        extractableContentPercent: percent,
      });
    });

    it('should fall back to fresh analysis when clone fails', async () => {
      mFindCachedAnalysis.mockResolvedValue('cached-report-id');
      mCloneCachedResult.mockResolvedValue(false);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mPerformDeterministicAnalysis).toHaveBeenCalled();
    });
  });

  describe('JavaScript rendering detection', () => {
    it('should attempt browser render when SPA markers detected', async () => {
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mRenderWithBrowser).toHaveBeenCalledWith('https://example.com/article/test');
    });

    it('should skip browser render when no SPA markers', async () => {
      mDetectFramework.mockReturnValue({ hasSPAMarkers: false, detectedFramework: null });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mRenderWithBrowser).not.toHaveBeenCalled();
    });

    it('should continue with static HTML when Playwright is disabled', async () => {
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
      mRenderWithBrowser.mockResolvedValue({ html: null, error: 'PLAYWRIGHT_DISABLED' });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const completeCall = calls.find((c: any) => c[1]?.status === 'complete');
      expect(completeCall).toBeTruthy();
    });

    it('should measure what the rendered page shows against the raw HTML crawlers get', async () => {
      const renderedHtml = VALID_HTML.replace(
        '</body>',
        '<p>Pricing loaded by the client bundle after hydration.</p>\n</body>',
      );
      const visibleText = `${VALID_VISIBLE_TEXT}\nPricing loaded by the client bundle after hydration.`;
      const gap = { missingPercent: 40, missingWords: 8, visibleWords: 20 };
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
      mRenderWithBrowser.mockResolvedValue({
        html: renderedHtml,
        wordCount: 60,
        timedOut: false,
        status: 200,
        visibleText,
      });
      const lines = [
        { text: 'Hello World', words: 2, missing: false },
        { text: 'Pricing loaded by the client bundle after hydration.', words: 8, missing: true },
      ];
      mMeasureVisibleText.mockReturnValue({ gap, lines });

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      // The raw HTML, not the rendered HTML the worker goes on to analyse.
      expect(mMeasureVisibleText).toHaveBeenCalledWith({
        visibleText,
        staticHtml: VALID_HTML,
      });
      expect(mCalculateJsVisibilityGap).toHaveBeenCalledWith(
        expect.objectContaining({ visibleTextGap: gap }),
      );
    });

    it('stores the visible lines the gap was measured on, for the crawler views', async () => {
      const lines = [
        { text: 'Hello World', words: 2, missing: false },
        { text: 'Pricing loaded after hydration.', words: 4, missing: true },
      ];
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
      mRenderWithBrowser.mockResolvedValue({
        html: VALID_HTML.replace('</body>', '<p>Pricing loaded after hydration.</p></body>'),
        wordCount: 60,
        timedOut: false,
        status: 200,
        visibleText: `${VALID_VISIBLE_TEXT}\nPricing loaded after hydration.`,
      });
      mMeasureVisibleText.mockReturnValue({
        gap: { missingPercent: 67, missingWords: 4, visibleWords: 6 },
        lines,
      });

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      const completeCall = mStorage.updateAnalysisReport.mock.calls.find(
        ([, update]: [string, { status?: string }]) => update?.status === 'complete',
      );
      expect(completeCall?.[1].visibleTextLines).toEqual(lines);
    });

    it('stores no visible lines when the page was not rendered', async () => {
      await startAnalysisWorker('test-job-123');
      await waitForJob();

      const completeCall = mStorage.updateAnalysisReport.mock.calls.find(
        ([, update]: [string, { status?: string }]) => update?.status === 'complete',
      );
      expect(completeCall?.[1].visibleTextLines).toBeNull();
    });

    it('does not report a gap when the page crashed in the browser and shows an error screen', async () => {
      // returnmytime.com and vibecodeapp.com, 2026-11-15: full pages in the raw
      // HTML, and a 13-word Next.js error screen in the render. That read as a
      // 92% and a 100% gap and capped both scores at 15.
      const errorScreen = 'Application error: a client-side exception has occurred';
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'Next.js' });
      mRenderWithBrowser.mockResolvedValue({
        html: `<html><body><h2>${errorScreen}</h2></body></html>`,
        wordCount: 7,
        timedOut: false,
        status: 200,
        visibleText: errorScreen,
      });

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      expect(mMeasureVisibleText).not.toHaveBeenCalled();
      expect(mCalculateJsVisibilityGap).toHaveBeenCalledWith(
        expect.objectContaining({
          renderedWordCount: null,
          renderedWithBrowser: false,
          visibleTextGap: null,
          browserRenderError: expect.stringMatching(/^RENDER_INCOMPLETE/),
        }),
      );
    });

    it('measures the gap when the page replaces its text with a shorter page', async () => {
      // aibusinesssummit.com, 2026-11-29: 1,447 words of raw HTML, a 417-word
      // sales page in the browser. The old size rule called that a failed render.
      const salesPage = Array.from({ length: 120 }, (_, i) => `offer${i}`).join(' ');
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'Vue/Nuxt' });
      mRenderWithBrowser.mockResolvedValue({
        html: `<html><body><p>${salesPage}</p></body></html>`,
        wordCount: 120,
        timedOut: false,
        status: 200,
        visibleText: salesPage,
      });

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      expect(mMeasureVisibleText).toHaveBeenCalledWith(
        expect.objectContaining({ visibleText: salesPage }),
      );
      expect(mCalculateJsVisibilityGap).toHaveBeenCalledWith(
        expect.objectContaining({ renderedWithBrowser: true, browserRenderError: undefined }),
      );
    });

    it("checks how much of the raw HTML's main text visitors do not see", async () => {
      const hidden = { rawWords: 979, hiddenWords: 931, hiddenPercent: 95 };
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'Vue/Nuxt' });
      mRenderWithBrowser.mockResolvedValue({
        html: VALID_HTML,
        wordCount: 60,
        timedOut: false,
        status: 200,
        visibleText: VALID_VISIBLE_TEXT,
      });
      mMeasureHiddenRawText.mockReturnValue(hidden);

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      // The extractor's main text of the raw HTML, against what the browser showed.
      expect(mMeasureHiddenRawText).toHaveBeenCalledWith({
        rawText: expect.stringContaining('This is extracted readable content'),
        visibleText: VALID_VISIBLE_TEXT,
      });
      expect(mCalculateJsVisibilityGap).toHaveBeenCalledWith(
        expect.objectContaining({ hiddenRawText: hidden }),
      );
    });

    it('should finish the analysis without a visible-text gap when measuring it throws', async () => {
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
      mRenderWithBrowser.mockResolvedValue({
        html: VALID_HTML,
        wordCount: 60,
        timedOut: false,
        status: 200,
        visibleText: VALID_VISIBLE_TEXT,
      });
      mMeasureVisibleText.mockImplementation(() => {
        throw new RangeError('Invalid string length');
      });

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      expect(mMeasureVisibleText).toHaveBeenCalled();

      const completeCall = mStorage.updateAnalysisReport.mock.calls.find(
        ([, update]: [string, { status?: string }]) => update?.status === 'complete',
      );
      expect(completeCall).toBeTruthy();
      expect(mCalculateJsVisibilityGap).toHaveBeenCalledWith(
        expect.objectContaining({ visibleTextGap: null }),
      );
    });

    it('should not measure a visible-text gap when the browser render fails', async () => {
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'React' });
      mRenderWithBrowser.mockResolvedValue({
        html: '',
        wordCount: 0,
        timedOut: false,
        visibleText: '',
        error: 'PLAYWRIGHT_DISABLED',
      });

      await startAnalysisWorker('test-job-123');
      await waitForJob();

      expect(mMeasureVisibleText).not.toHaveBeenCalled();
      expect(mCalculateJsVisibilityGap).toHaveBeenCalledWith(
        expect.objectContaining({ visibleTextGap: null }),
      );
    });

    describe('a thin page that runs JavaScript, without framework markers', () => {
      // An app root no framework marker matches, as Vite, Flutter and in-house builds ship it.
      const SHELL_HTML =
        '<!DOCTYPE html><html><head><title>Pokédex</title></head><body><div id="main"></div>' +
        '<script src="/assets/main.4f2a.js"></script></body></html>';
      const renderedShell = {
        html: SHELL_HTML.replace(
          '<div id="main"></div>',
          '<div id="main"><h1>Pokédex</h1><p>Browse all 1,025 Pokémon by type and generation.</p></div>',
        ),
        wordCount: 12,
        timedOut: false,
        status: 200,
        visibleText: 'Pokédex\nBrowse all 1,025 Pokémon by type and generation.',
      };

      beforeEach(() => {
        mFetch.mockResolvedValue(makeFetchResponse(SHELL_HTML));
        mRenderWithBrowser.mockResolvedValue(renderedShell);
      });

      it('should be rendered', async () => {
        await startAnalysisWorker('test-job-123');
        await waitForJob();
        expect(mRenderWithBrowser).toHaveBeenCalledWith('https://example.com/article/test');
      });

      it('should count as JavaScript-rendered once rendering shows what its raw HTML lacks', async () => {
        mMeasureVisibleText.mockReturnValue({
          gap: { missingPercent: 95, missingWords: 19, visibleWords: 20 },
          lines: [],
        });
        await startAnalysisWorker('test-job-123');
        await waitForJob();
        expect(mCalculateJsVisibilityGap).toHaveBeenCalledWith(
          expect.objectContaining({ isJavascriptRendered: true }),
        );
      });

      it('should not count as JavaScript-rendered when rendering adds nothing', async () => {
        mMeasureVisibleText.mockReturnValue({
          gap: { missingPercent: 0, missingWords: 0, visibleWords: 20 },
          lines: [],
        });
        await startAnalysisWorker('test-job-123');
        await waitForJob();
        expect(mCalculateJsVisibilityGap).toHaveBeenCalledWith(
          expect.objectContaining({ isJavascriptRendered: false }),
        );
      });
    });

    it('should update status to rendering when attempting browser render', async () => {
      mDetectFramework.mockReturnValue({ hasSPAMarkers: true, detectedFramework: 'Vue' });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const renderingCall = calls.find((c: any) => c[1]?.status === 'rendering');
      expect(renderingCall).toBeTruthy();
    });
  });

  describe('extractable content', () => {
    const words = (n: number, prefix: string) =>
      Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(' ');
    const EXTRACTOR_TEXT = words(110, 'kept');
    const MAIN_TEXT = words(1000, 'main');
    const URL = 'https://example.com/article/test';
    const mostlyDropped = {
      html: '<article><p>reviews</p></article>',
      text: MAIN_TEXT,
      wordCount: 1000,
    };

    const completeUpdate = () =>
      mStorage.updateAnalysisReport.mock.calls.find(
        ([, update]: [string, { status?: string }]) => update?.status === 'complete',
      )?.[1];

    beforeEach(() => {
      mExtractReadableContent.mockResolvedValueOnce({
        text: EXTRACTOR_TEXT,
        cleanedHtml: '<p>kept</p>',
        author: null,
        publishedDate: null,
        lastUpdatedDate: null,
        _extractionMethod: 'trafilatura',
      });
    });

    it('scores the content on the main text when AI extractors keep under 20% of it', async () => {
      mExtractMainText.mockReturnValue(mostlyDropped);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mPerformDeterministicAnalysis).toHaveBeenCalledWith(
        URL,
        expect.any(String),
        MAIN_TEXT,
        expect.any(Object),
      );
      expect(mComputeContentSignals.mock.calls[0][0]).toBe(MAIN_TEXT);
    });

    it("keeps the extractor's text as the AI view and records the coverage", async () => {
      mExtractMainText.mockReturnValue(mostlyDropped);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const update = completeUpdate();
      expect(update.extractedText).toBe(EXTRACTOR_TEXT);
      expect(update.deterministicData.extractableContent).toEqual({
        percent: 11,
        extractorWords: 110,
        mainTextWords: 1000,
        scoredOn: 'main-text',
      });
    });

    it('takes the extractable-content deduction off the crawlability score', async () => {
      mExtractMainText.mockReturnValue(mostlyDropped);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mRecalculateCrawlabilityWithExtractableContent).toHaveBeenCalledWith(
        { overallScore: 75 },
        11,
      );
    });

    it("scores the extractor's text when it keeps enough of the main text", async () => {
      mExtractMainText.mockReturnValue({
        html: '<p>main</p>',
        text: words(200, 'm'),
        wordCount: 200,
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mPerformDeterministicAnalysis).toHaveBeenCalledWith(
        URL,
        expect.any(String),
        EXTRACTOR_TEXT,
        expect.any(Object),
      );
      expect(completeUpdate().deterministicData.extractableContent).toEqual({
        percent: 55,
        extractorWords: 110,
        mainTextWords: 200,
        scoredOn: 'extractor',
      });
    });

    it('does not measure it when no AI extractor read the page', async () => {
      mExtractReadableContent.mockReset().mockResolvedValue({
        text: EXTRACTOR_TEXT,
        cleanedHtml: '<p>kept</p>',
        author: null,
        publishedDate: null,
        lastUpdatedDate: null,
        _extractionMethod: 'basic-fallback',
      });
      mExtractMainText.mockReturnValue(mostlyDropped);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const { deterministicData } = completeUpdate();
      expect(deterministicData.extraction_method).toBe('basic-fallback');
      expect(deterministicData.extractableContent).toBeNull();
      expect(mRecalculateCrawlabilityWithExtractableContent).not.toHaveBeenCalled();
      expect(mComputeContentSignals.mock.calls[0][0]).toBe(EXTRACTOR_TEXT);
    });

    it("scores the extractor's text when the main text can't be read", async () => {
      mExtractMainText.mockImplementation(() => {
        throw new Error('parse failed');
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mPerformDeterministicAnalysis).toHaveBeenCalledWith(
        URL,
        expect.any(String),
        EXTRACTOR_TEXT,
        expect.any(Object),
      );
      expect(completeUpdate().deterministicData.extractableContent).toBeNull();
    });
  });

  describe('screenshot of a full scan', () => {
    const paidCalls = () => mFetch.mock.calls.filter(([u]) => String(u).includes('site-shot.com'));
    beforeEach(() => vi.stubEnv('SITESHOT_API_KEY', 'placeholder'));
    afterEach(() => vi.unstubAllEnvs());

    it('reuses the stored one of the same page content and pays for none', async () => {
      mFindScreenshot.mockResolvedValue('/uploads/screenshots/first.png');
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(mFindScreenshot).toHaveBeenCalledWith(
        'https://example.com/article/test',
        'abc123hash',
      );
      expect(mStorage.updateAnalysisReport).toHaveBeenCalledWith('test-job-123', {
        screenshotUrl: '/uploads/screenshots/first.png',
      });
      expect(paidCalls()).toHaveLength(0);
    });

    it.each([
      ['there is none', () => mFindScreenshot.mockResolvedValue(null)],
      ['the lookup fails', () => mFindScreenshot.mockRejectedValue(new Error('db down'))],
    ])('takes a new one when %s', async (_name, setup) => {
      setup();
      // A new page for each case: a failed capture is not repeated for a day.
      mComputeContentHash.mockReturnValue(`hash-${_name}`);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(paidCalls()).toHaveLength(1);
    });
  });

  describe('AI text', () => {
    const PROMPTS = ['page_description', 'tone_analysis'].map((name) => ({
      id: name,
      name,
      description: name,
      prompt: '{{content}}',
      isActive: true,
    }));
    const completed = () =>
      mStorage.updateAnalysisReport.mock.calls.find((c: any) => c[1]?.status === 'complete')?.[1];
    /** Runs one scan in which each prompt answers with its text or fails with its error. */
    async function scan(answers: Record<string, string | object>) {
      mStorage.getAIPrompts.mockResolvedValue(PROMPTS);
      mAiService.performSemanticAnalysis.mockImplementation(async (_text: string, name: string) => {
        const answer = answers[name];
        if (typeof answer === 'string') return answer;
        throw answer;
      });
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      return completed();
    }
    const limit = Object.assign(new Error('429'), { status: 429 });
    const refused = Object.assign(new Error('401'), { status: 401 });

    it('completes and says limit_reached when both calls answer 429', async () => {
      const report = await scan({ page_description: limit, tone_analysis: limit });
      expect(report.status).toBe('complete');
      expect(report.aiPromptResults.ai_status).toEqual({ reason: 'limit_reached' });
      expect(report.aiPromptResults.page_description?.result).toBeUndefined();
    });

    it('has no ai_status when the AI text exists', async () => {
      const report = await scan({ page_description: 'A shop.', tone_analysis: limit });
      expect(report.aiPromptResults.page_description.result).toBe('A shop.');
      expect(report.aiPromptResults).not.toHaveProperty('ai_status');
    });

    it('gives the reason of the page description when only the tone worked', async () => {
      const report = await scan({ page_description: refused, tone_analysis: '{}' });
      expect(report.aiPromptResults.ai_status).toEqual({ reason: 'key_refused' });
    });

    describe('with all 4 default prompts', () => {
      const ALL = [
        'semantic_summary',
        'page_description',
        'page_type_detection',
        'tone_analysis',
      ].map((name) => ({ ...PROMPTS[0], id: name, name, description: name }));
      const calledNames = () =>
        mAiService.performSemanticAnalysis.mock.calls.map((c: any[]) => c[1]).sort();

      it('sends only page_description and tone_analysis', async () => {
        mStorage.getAIPrompts.mockResolvedValue(ALL);
        mAiService.performSemanticAnalysis.mockResolvedValue('ok');
        await startAnalysisWorker('test-job-123');
        await waitForJob();
        expect(calledNames()).toEqual(['page_description', 'tone_analysis']);
        expect(completed().aiPromptResults).not.toHaveProperty('page_type_detection');
      });

      it('runs semantic_summary when the other active prompts never run here', async () => {
        const only = ALL.filter((p) =>
          ['semantic_summary', 'page_type_detection'].includes(p.name),
        );
        mStorage.getAIPrompts.mockResolvedValue([
          ...only,
          { ...PROMPTS[0], id: 'quotes', name: 'quotes', description: 'quotes' },
          { ...PROMPTS[0], id: 'stats', name: 'stats', description: 'stats' },
        ]);
        mAiService.performSemanticAnalysis.mockResolvedValue('A shop.');
        await startAnalysisWorker('test-job-123');
        await waitForJob();
        expect(calledNames()).toEqual(['semantic_summary']);
      });

      it('says limit_reached when the two prompts fail, and page_type_detection does not hide it', async () => {
        mStorage.getAIPrompts.mockResolvedValue(ALL);
        mAiService.performSemanticAnalysis.mockImplementation(async (_t: string, name: string) => {
          if (name === 'page_type_detection') return '{"pageType":"Article"}';
          throw limit;
        });
        await startAnalysisWorker('test-job-123');
        await waitForJob();
        expect(calledNames()).not.toContain('page_type_detection');
        expect(completed().aiPromptResults.ai_status).toEqual({ reason: 'limit_reached' });
      });
    });

    it('says no_key and calls nothing when no provider has a key', async () => {
      mAiService.getCurrentProviderName.mockReturnValue(null);
      const report = await scan({});
      expect(report.status).toBe('complete');
      expect(report.aiPromptResults.ai_status).toEqual({ reason: 'no_key' });
      expect(mAiService.performSemanticAnalysis).not.toHaveBeenCalled();
    });

    it('invents no summary when the summary prompt fails', async () => {
      mStorage.getAIPrompts.mockResolvedValue([{ ...PROMPTS[0], name: 'semantic_summary' }]);
      mAiService.performSemanticAnalysis.mockRejectedValue(limit);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      expect(completed().aiPromptResults.semantic_summary?.result).toBeUndefined();
      expect(completed().aiPromptResults.ai_status).toEqual({ reason: 'limit_reached' });
    });

    it.each(['', '  \n '])('reads a blank answer (%j) as an error', async (blank) => {
      const report = await scan({ page_description: blank, tone_analysis: '{}' });
      expect(report.aiPromptResults.ai_status).toEqual({ reason: 'error' });
      expect(report.aiPromptResults.page_description).not.toHaveProperty('result');
    });

    it('stores no provider message, because anyone with the link reads the report', async () => {
      const report = await scan({
        page_description: Object.assign(new Error('org_123 is over its limit'), { status: 429 }),
        tone_analysis: limit,
      });
      expect(JSON.stringify(report.aiPromptResults)).not.toContain('org_123');
    });

    it('asks for Groq without naming a model', async () => {
      await scan({ page_description: 'A shop.', tone_analysis: '{}' });
      for (const call of mAiService.performSemanticAnalysis.mock.calls) {
        expect(call[3]).toEqual({ provider: 'groq' });
      }
    });

    it('does not run the old second analysis', async () => {
      const report = await scan({ page_description: 'A shop.', tone_analysis: '{}' });
      expect(mAiService.analyzeContent).not.toHaveBeenCalled();
      expect(report).not.toHaveProperty('llmData');
    });

    it('should complete when no AI prompts are configured', async () => {
      mStorage.getAIPrompts.mockResolvedValue([]);
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const completeCall = calls.find((c: any) => c[1]?.status === 'complete');
      expect(completeCall).toBeTruthy();
    });
  });

  describe('graceful shutdown helpers', () => {
    it('hasActiveJobs returns false when idle', () => {
      expect(hasActiveJobs()).toBe(false);
    });

    it('waitForJobCompletion stops the waits of a running scan', async () => {
      vi.mocked(stopAllScanWaits).mockImplementationOnce(() => stopScanWaits('test-job-123'));
      mStorage.getAIPrompts.mockResolvedValue([
        { id: 'p1', name: 'page_description', isActive: true },
      ]);
      let waits!: () => void;
      const isWaiting = new Promise<void>((resolve) => (waits = resolve));
      // An AI request that waits for its next try, until the scan has to stop.
      mAiService.performSemanticAnalysis.mockImplementation(async () => {
        const signal = scanStopSignal();
        await new Promise((resolve) => {
          signal?.addEventListener('abort', resolve);
          waits();
        });
        throw new Error('limit');
      });
      await startAnalysisWorker('test-job-123');
      await isWaiting;
      expect(hasActiveJobs()).toBe(true);
      await waitForJobCompletion(3000);
      expect(hasActiveJobs()).toBe(false);
    });

    it('waitForJobCompletion resolves immediately when no jobs', async () => {
      const start = Date.now();
      await waitForJobCompletion(1000);
      expect(Date.now() - start).toBeLessThan(600);
    });
  });

  describe('concurrency control', () => {
    // The limit used to count reports in status 'processing', which a job
    // leaves within milliseconds, so it almost never applied. It is now the
    // number of analyses this process is running.
    it('queues a fourth single scan while three are running, then starts it', async () => {
      let finish!: () => void;
      const held = new Promise<null>((resolve) => (finish = () => resolve(null)));
      mStorage.getAnalysisReport.mockImplementation(() => held);
      const queueWrites: unknown[] = [];
      mDb.update.mockImplementation(() => {
        const c: any = {};
        c.set = vi.fn((payload: unknown) => {
          queueWrites.push(payload);
          return c;
        });
        c.where = vi.fn(() => {
          const result: any = Promise.resolve();
          result.returning = vi.fn().mockResolvedValue([{ id: 'job-4' }]);
          return result;
        });
        return c;
      });
      let queued = ['job-4'];
      mDb.select.mockImplementation(() => {
        const c: any = {};
        c.from = vi.fn().mockReturnValue(c);
        c.where = vi.fn().mockReturnValue(c);
        c.orderBy = vi.fn().mockReturnValue(c);
        c.limit = vi.fn(async () => {
          const rows = queued.map((id) => ({ id }));
          queued = [];
          return rows;
        });
        return c;
      });

      for (const id of ['job-1', 'job-2', 'job-3', 'job-4']) await startAnalysisWorker(id);
      expect(queueWrites).toEqual([{ status: 'queued' }]);

      finish(); // the three running jobs end ('report not found')
      await new Promise((r) => setTimeout(r, 50));
      expect(queueWrites).toContainEqual({ status: 'processing' });
      await waitForJob();
    });
  });

  describe('stale report sweep', () => {
    // With the shared limit a queued scan or a site page can wait well past
    // the sweep's 10 minutes. Failing it then sent report.failed for a job
    // that went on to complete.
    it('never fails a report this process is still running', async () => {
      let finish!: () => void;
      const held = new Promise<null>((resolve) => (finish = () => resolve(null)));
      mStorage.getAnalysisReport.mockImplementation(() => held);
      await startAnalysisWorker('live-job');

      const wheres: any[] = [];
      mDb.update.mockImplementation(() => {
        const c: any = {};
        c.set = vi.fn().mockReturnValue(c);
        c.where = vi.fn((w: any) => {
          wheres.push(w);
          return c;
        });
        c.returning = vi.fn().mockResolvedValue([]);
        return c;
      });
      await cleanupStaleReports();

      const excluded = wheres[0].args.find((a: any) => a?.op === 'notInArray');
      expect(excluded?.args[1]).toContain('live-job');
      finish();
      await waitForJob();
    });

    // A process can end in each step. The report page then showed the scan as
    // running, with no message, and the API credit did not come back.
    it.each(['processing', 'fetching', 'rendering', 'analyzing', 'analyzing_ai'])(
      'fails a scan that stopped in the step %s, and gives the credit back',
      async (status) => {
        const row = { id: 'old', url: 'https://x.test/', finalScores: { apiUsageLogId: 7 } };
        mDb.update.mockImplementation(() => {
          let where: any;
          const c: any = { set: vi.fn(() => c) };
          c.where = vi.fn((w: any) => ((where = w), c));
          c.returning = vi.fn(async () => {
            const steps = where.args?.find((a: any) => a?.op === 'inArray');
            return steps?.args[1].includes(status) ? [row] : [];
          });
          return c;
        });
        vi.mocked(refundApiCredit).mockClear();
        await cleanupStaleReports();

        expect(refundApiCredit).toHaveBeenCalledExactlyOnceWith(7, 'internal');
        expect(notifyReportFailed).toHaveBeenCalledWith(
          'old',
          'https://x.test/',
          row.finalScores,
          'Analysis timed out or was interrupted',
        );
      },
    );

    // With priority in the queue a free scan can wait behind paid scans for
    // as long as they keep coming. Past the limit its owner has left.
    it('fails queued scans that waited too long in line and notifies their owners', async () => {
      const sets: any[] = [];
      const wheres: any[] = [];
      mDb.update.mockImplementation(() => {
        const c: any = {};
        c.set = vi.fn((v: any) => {
          sets.push(v);
          return c;
        });
        c.where = vi.fn((w: any) => {
          wheres.push(w);
          return c;
        });
        c.returning = vi.fn(async () =>
          wheres.at(-1)?.op === 'staleQueued'
            ? [{ id: 'old-queued', url: 'https://x.test/', finalScores: null }]
            : [],
        );
        return c;
      });
      vi.mocked(notifyReportFailed).mockClear();
      await cleanupStaleReports();

      expect(wheres).toContainEqual({ op: 'staleQueued' });
      expect(sets).toContainEqual({
        status: 'failed',
        errorMessage: 'The scan waited too long in line and did not start. Start it again.',
      });
      expect(notifyReportFailed).toHaveBeenCalledWith(
        'old-queued',
        'https://x.test/',
        null,
        'The scan waited too long in line and did not start. Start it again.',
      );
    });
  });

  describe('resilience — unexpected pipeline errors', () => {
    it('should mark report as failed when deterministic analysis crashes', async () => {
      mPerformDeterministicAnalysis.mockRejectedValue(new Error('Unexpected DB crash'));
      await startAnalysisWorker('test-job-123');
      await waitForJob();
      const calls = mStorage.updateAnalysisReport.mock.calls;
      const failedCall = calls.find((c: any) => c[1]?.status === 'failed');
      expect(failedCall).toBeTruthy();
      expect(failedCall[1].errorMessage).toContain('unexpected error');
    });
  });
});
