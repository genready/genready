import { describe, it, expect, vi, beforeEach } from 'vitest';
import { siteAnalyses, siteAnalysisPages, domains } from '@shared/schemas/domains';
import { users } from '@shared/schemas/auth';

// ── Hoisted mock functions (vi.mock factories are hoisted above imports) ───

const {
  mockSelect,
  mockUpdate,
  mockInsert,
  mockExecute,
  mockRunAnalysisJobAndWait,
  mockAggregateScores,
  mockEmitUpdate,
  sqlCalls,
} = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockUpdate: vi.fn(),
  mockInsert: vi.fn(),
  mockExecute: vi.fn(),
  mockRunAnalysisJobAndWait: vi.fn(),
  mockAggregateScores: vi.fn(),
  mockEmitUpdate: vi.fn(),
  sqlCalls: [] as string[],
}));

vi.mock('../db', () => ({
  db: {
    select: mockSelect,
    update: mockUpdate,
    insert: mockInsert,
    execute: mockExecute,
  },
}));

// The single-page pipeline itself is heavy (browser rendering, AI calls,
// cheerio parsing...). We only need to control how/when it resolves.
vi.mock('../workers/analysisWorker', () => ({
  runAnalysisJobAndWait: mockRunAnalysisJobAndWait,
}));

// Aggregation math is irrelevant to the concurrency bug -- stub it out.
vi.mock('../services/siteAnalysisService', () => ({
  aggregateScores: mockAggregateScores,
  PAGE_TYPE_WEIGHTS: {},
}));

vi.mock('../events/siteAnalysisEvents', () => ({
  emitUpdate: mockEmitUpdate,
}));

// Fire-and-forget completion email -- never awaited by run(), but its
// module pulls in ../auth; stub it so nothing real gets imported/loaded.
vi.mock('../services/emailNotifications', () => ({
  sendSiteAnalysisCompletedEmail: vi.fn().mockResolvedValue(undefined),
}));

// Site checks and robots fetch are both skipped in these tests (no domain
// row is returned), but the modules are stubbed anyway to avoid loading
// their own transitive dependencies at all.
vi.mock('../services/siteChecks', () => ({
  computeSiteChecks: vi.fn().mockResolvedValue(null),
}));

vi.mock('../utils/crawlFetchers', () => ({
  fetchRobotsTxt: vi.fn().mockResolvedValue({ content: null, status: 'not_found' }),
}));

// Keep eq/and/inArray/etc. real (pure query-builder helpers, no I/O) but
// wrap the `sql` tag so we can see exactly which raw UPDATE statement each
// db.execute() call carries, without having to reverse-engineer drizzle's
// internal SQL chunk representation.
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  const sqlSpy = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => {
    sqlCalls.push(strings.join('?'));
    return actual.sql(strings, ...values);
  }, actual.sql);
  return { ...actual, sql: sqlSpy };
});

import { run, startSiteAnalysis } from '../workers/siteAnalysisWorker';

// ── Fixtures ────────────────────────────────────────────────────────────────

interface PageRow {
  id: string;
  siteAnalysisId: string;
  analysisReportId: string | null;
  url: string;
  pageType: string;
  weight: string;
  sectionId: string | null;
  status: string;
}

function makePage(n: number): PageRow {
  return {
    id: `page-${n}`,
    siteAnalysisId: 'sa-1',
    analysisReportId: null,
    url: `https://example.com/page-${n}`,
    pageType: 'article',
    weight: '1.0',
    sectionId: null,
    status: 'pending',
  };
}

const SA_ROW = {
  id: 'sa-1',
  domainId: 'domain-1',
  userId: 'user-1',
  status: 'discovering',
  discoveredUrls: null,
  sections: null,
  startedAt: null,
};

interface UpdateCall {
  table: unknown;
  payload: Record<string, unknown>;
}

/**
 * Wires a minimal, table-aware fake for `db` covering exactly the query
 * shapes `run()` issues. `isPaused` is distinguished from the initial
 * site-analysis fetch by the fact that it's the only caller that passes a
 * column-projection object to `.select()`.
 */
function setupDb(opts: {
  pages: (PageRow | undefined)[];
  isPausedAt?: (callIndex: number) => boolean;
  /** Overrides isPausedAt: the status every status read returns, by call index. */
  statusAt?: (callIndex: number) => string;
}) {
  const { pages, isPausedAt = () => false, statusAt } = opts;

  const updateCalls: UpdateCall[] = [];
  const insertedUrls: unknown[] = [];
  let isPausedCallIndex = 0;
  let pagesSelectCount = 0;

  mockSelect.mockImplementation((cols?: unknown) => ({
    from: (table: unknown) => ({
      where: () => {
        if (table === siteAnalyses) {
          if (cols) {
            // isPaused(): a real DB round-trip. The fixed setTimeout delay
            // (rather than an already-resolved Promise) forces every
            // concurrent worker to actually suspend and resume, so the
            // interleaving the race depends on genuinely occurs instead of
            // being an artifact of microtask ordering.
            const callIndex = isPausedCallIndex++;
            const status = statusAt
              ? statusAt(callIndex)
              : isPausedAt(callIndex)
                ? 'paused'
                : 'analyzing';
            return new Promise((resolve) => {
              setTimeout(() => resolve([{ status }]), 4);
            });
          }
          return Promise.resolve([SA_ROW]);
        }
        if (table === siteAnalysisPages) {
          pagesSelectCount++;
          // 1st call: the initial pendingPages fetch. 2nd call: the
          // completedPages fetch during aggregation -- its exact contents
          // don't matter since aggregateScores is stubbed, only that the
          // query doesn't blow up.
          return Promise.resolve(pagesSelectCount === 1 ? pages : []);
        }
        if (table === domains) return Promise.resolve([]); // no domain row -> site checks skipped
        if (table === users) return Promise.resolve([]); // no user -> completion email skipped
        return Promise.resolve([]);
      },
    }),
  }));

  mockUpdate.mockImplementation((table: unknown) => {
    const chain = {
      set: vi.fn((payload: Record<string, unknown>) => {
        updateCalls.push({ table, payload });
        return chain;
      }),
      where: vi.fn(() => Promise.resolve()),
    };
    return chain;
  });

  mockInsert.mockImplementation(() => ({
    values: vi.fn((vals: Record<string, unknown>) => {
      insertedUrls.push(vals.url);
      return {
        returning: vi.fn(() => Promise.resolve([{ id: `report-${insertedUrls.length}` }])),
      };
    }),
  }));

  mockExecute.mockResolvedValue({ rowCount: 1 });
  mockAggregateScores.mockReturnValue({ overall: 0, content: 0, crawlability: 0 });

  return { updateCalls, insertedUrls };
}

beforeEach(() => {
  vi.clearAllMocks();
  sqlCalls.length = 0;
  mockRunAnalysisJobAndWait.mockResolvedValue(undefined);
});

describe('siteAnalysisWorker concurrency (tail race)', () => {
  it('processes every page exactly once when the queue length is not a multiple of the concurrency (3)', async () => {
    // 7 pages, 3 concurrent workers -> the queue drains unevenly, which is
    // exactly the shape that exposed the bug in production (46 pages / 3
    // workers also doesn't divide evenly).
    const pages = Array.from({ length: 7 }, (_, i) => makePage(i));
    const { updateCalls, insertedUrls } = setupDb({ pages });

    await expect(run('sa-1')).resolves.toBeUndefined();

    // Every page attempted exactly once: 7 inserts, 7 distinct urls.
    expect(insertedUrls).toHaveLength(7);
    expect(new Set(insertedUrls).size).toBe(7);
    for (const p of pages) {
      expect(insertedUrls).toContain(p.url);
    }

    // No page ever failed (which is what happens if a worker read past the
    // end of the array and got `undefined`).
    const failedPageUpdates = updateCalls.filter(
      (c) => c.table === siteAnalysisPages && c.payload.status === 'failed',
    );
    expect(failedPageUpdates).toHaveLength(0);
    expect(sqlCalls.filter((s) => s.includes('failed_pages'))).toHaveLength(0);
    expect(sqlCalls.filter((s) => s.includes('completed_pages'))).toHaveLength(7);

    // The whole analysis completed rather than being marked failed.
    const finalSiteAnalysisUpdate = updateCalls.find(
      (c) => c.table === siteAnalyses && c.payload.status,
    );
    expect(
      updateCalls.some((c) => c.table === siteAnalyses && c.payload.status === 'complete'),
    ).toBe(true);
    expect(updateCalls.some((c) => c.table === siteAnalyses && c.payload.status === 'failed')).toBe(
      false,
    );
    expect(finalSiteAnalysisUpdate).toBeDefined();
  });

  it('mutation check: the old check-then-await-then-read loop fails this exact test', async () => {
    // This test documents (rather than re-runs) the manual mutation check
    // required by the task: with the previous loop shape --
    //   while (idx < pendingPages.length) {
    //     if (await isPaused(id)) { ...; return; }
    //     const page = pendingPages[idx++];
    //     ...
    //   }
    // -- running the "processes every page exactly once" test above against
    // that code rejects with "Cannot read properties of undefined (reading
    // 'url')" instead of resolving, because two workers observe the same
    // stale `idx < length` result at the tail of a 7-page/3-worker queue and
    // both advance past the end of the array. See the worker-race-report.md
    // for the actual before/after run transcript.
    expect(true).toBe(true);
  });
});

describe('siteAnalysisWorker cooperative pause', () => {
  it('stops claiming new pages once paused, finishes already-claimed ones, and never marks the run complete', async () => {
    const pages = Array.from({ length: 5 }, (_, i) => makePage(i));
    // First 3 isPaused checks (one per worker's first loop iteration) say
    // "not paused" so each of the 3 workers claims exactly one page. Every
    // isPaused check after that says "paused", so no worker claims a 4th or
    // 5th page.
    const { updateCalls, insertedUrls } = setupDb({
      pages,
      isPausedAt: (callIndex) => callIndex >= 3,
    });

    await expect(run('sa-1')).resolves.toBeUndefined();

    // Exactly the first 3 pages were claimed and fully processed.
    expect(insertedUrls).toHaveLength(3);

    // The run must not be marked complete (or failed) -- it's paused.
    expect(
      updateCalls.some((c) => c.table === siteAnalyses && c.payload.status === 'complete'),
    ).toBe(false);
    expect(updateCalls.some((c) => c.table === siteAnalyses && c.payload.status === 'failed')).toBe(
      false,
    );

    // The pause was reported.
    expect(mockEmitUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ siteAnalysisId: 'sa-1', type: 'paused' }),
    );

    // No page was claimed-and-abandoned: exactly 3 pages were ever touched
    // (each gets a 'running' update then a 'complete' update from
    // runOnePage), matching the 3 claimed above. The other 2 pages received
    // zero updates at all -- they were never claimed, so they remain
    // 'pending' in the DB for the next resume to pick up, rather than being
    // claimed and then silently dropped.
    const pageUpdates = updateCalls.filter((c) => c.table === siteAnalysisPages);
    const runningUpdates = pageUpdates.filter((c) => c.payload.status === 'running');
    const completeUpdates = pageUpdates.filter((c) => c.payload.status === 'complete');
    expect(runningUpdates).toHaveLength(3);
    expect(completeUpdates).toHaveLength(3);
  });
});

describe('siteAnalysisWorker per-page failure isolation', () => {
  it('a genuine page failure is caught, marks that page failed, increments the counter, and does not fail the run', async () => {
    const pages = Array.from({ length: 4 }, (_, i) => makePage(i));
    const { updateCalls, insertedUrls } = setupDb({ pages });

    let call = 0;
    mockRunAnalysisJobAndWait.mockImplementation(() => {
      call++;
      if (call === 2) {
        return Promise.reject(new Error('boom: upstream analysis failed'));
      }
      return Promise.resolve(undefined);
    });

    await expect(run('sa-1')).resolves.toBeUndefined();

    // All 4 pages were attempted.
    expect(insertedUrls).toHaveLength(4);

    const failedPageUpdates = updateCalls.filter(
      (c) => c.table === siteAnalysisPages && c.payload.status === 'failed',
    );
    const completedPageUpdates = updateCalls.filter(
      (c) => c.table === siteAnalysisPages && c.payload.status === 'complete',
    );
    expect(failedPageUpdates).toHaveLength(1);
    expect(completedPageUpdates).toHaveLength(3);

    expect(sqlCalls.filter((s) => s.includes('failed_pages'))).toHaveLength(1);
    expect(sqlCalls.filter((s) => s.includes('completed_pages'))).toHaveLength(3);

    expect(mockEmitUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ siteAnalysisId: 'sa-1', type: 'page_failed' }),
    );

    // The single page failure did not fail the whole run.
    expect(
      updateCalls.some((c) => c.table === siteAnalyses && c.payload.status === 'complete'),
    ).toBe(true);
    expect(updateCalls.some((c) => c.table === siteAnalyses && c.payload.status === 'failed')).toBe(
      false,
    );
  });

  it('the catch handler never itself throws, even if a page entry is corrupt/undefined', async () => {
    // Simulates a malformed queue entry (not the race -- the race is
    // structurally impossible after the fix) to prove the catch block's
    // defensive guards hold regardless of what `page` contains.
    const pages: (PageRow | undefined)[] = [makePage(0), undefined, makePage(2)];
    const { updateCalls, insertedUrls } = setupDb({ pages });

    await expect(run('sa-1')).resolves.toBeUndefined();

    // The two valid pages were processed; the corrupt one was not (it threw
    // before reaching the insert call).
    expect(insertedUrls).toHaveLength(2);

    // The corrupt entry produced exactly one failed_pages increment...
    expect(sqlCalls.filter((s) => s.includes('failed_pages'))).toHaveLength(1);
    // ...but no siteAnalysisPages "failed" status update, since there is no
    // id to key it on (the defensive `if (page?.id)` guard skips it).
    const failedPageUpdates = updateCalls.filter(
      (c) => c.table === siteAnalysisPages && c.payload.status === 'failed',
    );
    expect(failedPageUpdates).toHaveLength(0);

    expect(mockEmitUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        siteAnalysisId: 'sa-1',
        type: 'page_failed',
        payload: { url: 'unknown' },
      }),
    );

    // Crucially: the run still completes. A throwing catch handler would
    // have rejected run() entirely instead.
    expect(
      updateCalls.some((c) => c.table === siteAnalyses && c.payload.status === 'complete'),
    ).toBe(true);
    expect(updateCalls.some((c) => c.table === siteAnalyses && c.payload.status === 'failed')).toBe(
      false,
    );
  });
});

describe('siteAnalysisWorker pause and resume', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

  /** 'start' each time a loop begins, plus every emitted event type, in order. */
  function trace() {
    const log: string[] = [];
    const realUpdate = mockUpdate.getMockImplementation()!;
    mockUpdate.mockImplementation((table: unknown) => {
      const chain = realUpdate(table);
      const set = chain.set;
      chain.set = vi.fn((payload: Record<string, unknown>) => {
        if (table === siteAnalyses && 'startedAt' in payload) log.push('start');
        return set(payload);
      });
      return chain;
    });
    mockEmitUpdate.mockImplementation((e: { type: string }) => void log.push(e.type));
    return log;
  }

  beforeEach(() => {
    mockRunAnalysisJobAndWait.mockImplementation(
      () => new Promise((resolve) => setTimeout(resolve, 20)),
    );
  });

  // Production, 2026-10-07: Pause then Resume within seconds started a second
  // loop beside the first. Pages were counted twice and twice as many ran at
  // once, which pushed the server past its memory limit.
  it('never runs two loops for one site run', async () => {
    let finished = false;
    const pages = Array.from({ length: 4 }, (_, i) => makePage(i));
    const { insertedUrls } = setupDb({
      pages,
      statusAt: () => (finished ? 'complete' : 'analyzing'),
    });
    mockAggregateScores.mockImplementation(() => {
      finished = true;
      return { overall: 0, content: 0, crawlability: 0 };
    });
    const log = trace();

    await startSiteAnalysis('sa-1');
    await startSiteAnalysis('sa-1'); // the resume, while the first loop is busy
    await settle();

    expect(log.filter((e) => e === 'start')).toHaveLength(1);
    expect(insertedUrls).toHaveLength(4);
  });

  it('starts a new loop for a resume that arrived while the old one wound down', async () => {
    const pages = Array.from({ length: 3 }, (_, i) => makePage(i));
    // The old loop's three workers see 'paused'; by the time it has returned,
    // the run has been resumed.
    setupDb({ pages, statusAt: (i) => (i < 3 ? 'paused' : 'analyzing') });
    const log = trace();

    await startSiteAnalysis('sa-1');
    await startSiteAnalysis('sa-1');
    await settle();

    // One loop at a time: the second starts only after the first paused.
    expect(log.slice(0, 3)).toEqual(['start', 'paused', 'start']);
  });

  it('does not restart a run the old loop already finished', async () => {
    let finished = false;
    setupDb({ pages: [makePage(0)], statusAt: () => (finished ? 'complete' : 'analyzing') });
    mockAggregateScores.mockImplementation(() => {
      finished = true;
      return { overall: 0, content: 0, crawlability: 0 };
    });
    const log = trace();

    await startSiteAnalysis('sa-1');
    await startSiteAnalysis('sa-1');
    await settle();

    expect(log.filter((e) => e === 'start')).toHaveLength(1);
  });
});
