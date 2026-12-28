import { beforeEach, describe, expect, it, vi } from 'vitest';

// Scans of very large pages run one at a time, and a normal scan never waits
// for them. The real worker, the real line and the real places, with the
// reports in memory and a page analysis that ends when the test says so.

interface Row {
  id: string;
  url: string;
  status: string;
  createdAt: Date;
  userId: string | null;
  sessionId: string | null;
  plan: null;
  errorMessage?: string;
}

const state = vi.hoisted(() => ({
  rows: new Map<string, unknown>(),
  pages: {} as Record<string, string>,
  rendered: {} as Record<string, string>,
  /** The page analyses that run now: each ends with a call. */
  running: new Map<string, { end: () => void; fail: () => void }>(),
  mostLarge: 0,
  downloads: [] as string[],
  statuses: [] as string[],
  failNextQueueWrite: false,
  /** A write of 'queued' waits for this. */
  queueWrites: Promise.resolve(),
  /** In place of the 10 minutes of the worker. */
  longestWait: 600_000,
}));
const rows = state.rows as Map<string, Row>;

vi.mock('../db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const ACTIVE = ['queued', 'processing', 'analyzing', 'analyzing_ai'];
  const all = () => [...(state.rows as Map<string, Row>).values()];
  const select = () => {
    const query: Record<string, unknown> = {};
    for (const step of ['from', 'where', 'orderBy', 'leftJoin']) query[step] = () => query;
    query.limit = async () => all().filter((row) => ACTIVE.includes(row.status));
    return query;
  };
  // An update names the report first, and then the statuses that it may have.
  const update = () => ({
    set: (patch: Partial<Row>) => ({
      where: (condition: Parameters<typeof dialect.sqlToQuery>[0]) => {
        const change = async () => {
          if (patch.status === 'queued' && state.failNextQueueWrite) {
            state.failNextQueueWrite = false;
            throw new Error('No connection');
          }
          if (patch.status === 'queued') await state.queueWrites;
          const [id, ...statuses] = dialect.sqlToQuery(condition).params as string[];
          const row = (state.rows as Map<string, Row>).get(id);
          if (!row || (statuses.length > 0 && !statuses.includes(row.status))) return [];
          Object.assign(row, patch);
          state.statuses.push(`${id}:${row.status}`);
          return [{ id }];
        };
        return {
          returning: change,
          then: (ok: () => void, no: () => void) => change().then(ok, no),
        };
      },
    }),
  });
  return { db: { select, update }, pool: {} };
});
vi.mock('../workers/largePages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workers/largePages')>()),
  get LARGE_PAGE_WAIT_MS() {
    return state.longestWait;
  },
}));
vi.mock('../storage', () => ({
  storage: {
    getAnalysisReport: async (id: string) => ({ ...(state.rows as Map<string, Row>).get(id)! }),
    updateAnalysisReport: async (id: string, patch: Partial<Row>) => {
      const row = (state.rows as Map<string, Row>).get(id)!;
      if (row.status !== 'cancelled') Object.assign(row, patch);
    },
    getAIPrompts: async () => [],
  },
}));
vi.mock('../services/analysisService', () => ({
  performDeterministicAnalysis: (url: string) =>
    new Promise((resolve, reject) => {
      const id = new URL(url).pathname.slice(1);
      const settle = (done: () => void) => () => {
        state.running.delete(id);
        done();
      };
      state.running.set(id, {
        end: settle(() => resolve({})),
        fail: settle(() => reject(new Error('The analysis failed'))),
      });
      const large = [...state.running.keys()].filter((name) => name.startsWith('large'));
      state.mostLarge = Math.max(state.mostLarge, large.length);
    }),
}));
vi.mock('../utils/fetchWithTimeout', () => ({
  UnsafeRedirectError: class extends Error {},
  fetchWithTimeout: async () => new Response('', { status: 404 }),
  fetchWithTiming: async (url: string) => {
    const id = new URL(url).pathname.slice(1);
    state.downloads.push(id);
    const response = new Response(state.pages[id] ?? PAGE);
    return {
      response: Object.defineProperty(response, 'url', { value: url }),
      timing: { serverResponseMs: 1, dnsMs: 1, redirectCount: 0, totalMs: 2 },
    };
  },
}));
vi.mock('../services/browserRenderer', () => ({
  renderWithBrowser: async (url: string) => {
    const html = state.rendered[new URL(url).pathname.slice(1)];
    return html
      ? { html, visibleText: html.replace(/<[^>]*>/g, ' '), status: 200 }
      : { html: null, error: 'PLAYWRIGHT_DISABLED' };
  },
}));
vi.mock('../services/extractorService', () => ({
  extractContent: async () => ({
    success: true,
    result: {
      ...{ title: 'T', author: null, publishedDate: null, lastUpdatedDate: null },
      html: `<p>${WORDS}</p>`,
      text: WORDS,
      extractionMethod: 'trafilatura',
    },
  }),
}));
vi.mock('../services/ai', () => ({
  aiService: { ensureInitialized: async () => undefined, getCurrentProviderName: () => null },
}));
vi.mock('../services/webhookService', () => ({
  notifyReportCompleted: async () => undefined,
  notifyReportFailed: vi.fn(async () => undefined),
}));
vi.mock('../services/findings/reconcileReport', () => ({
  reconcileReportFindings: async () => undefined,
}));
vi.mock('../services/embeddingService', () => ({ calculateVectorConsensus: async () => null }));
vi.mock('../workers/screenshotGate', () => ({ createScreenshotGate: () => async () => null }));
vi.mock('../workers/analysis/contentHashService', () => ({
  computeContentHash: () => 'hash',
  findCachedAnalysis: async () => null,
  shouldReuseCachedAnalysis: () => false,
  cloneCachedResult: async () => false,
  findScreenshotForContent: async () => null,
}));

const WORDS = 'the tools of this company are good for every customer '.repeat(12);
const PAGE = `<html><head><title>T</title></head><body><main><p>${WORDS}</p></main></body></html>`;
const LARGE = PAGE.replace('</body>', `<!--${'x'.repeat(1_100_000)}--></body>`);
const APP = '<html><body><div id="root"></div><script src="/app.js"></script></body></html>';

vi.spyOn(console, 'log').mockImplementation(() => undefined);
const { startAnalysisWorker, runAnalysisJobAndWait, hasActiveJobs } =
  await import('../workers/analysisWorker');
const { LARGE_PAGE_SIZE } = await import('../workers/largePages');
const { notifyReportFailed } = await import('../services/webhookService');

let clock = 0;
function add(id: string, status = 'processing') {
  state.pages[id] = id.startsWith('large') ? LARGE : PAGE;
  const report = { id, url: `https://page.test/${id}`, status, createdAt: new Date(++clock) };
  rows.set(id, { ...report, userId: null, sessionId: null, plan: null });
}
const start = (id: string) => {
  add(id);
  return startAnalysisWorker(id);
};
const status = (id: string) => rows.get(id)!.status;
/** Most time for something that must happen. It is long, because a busy computer can be slow. */
const WAIT = { timeout: 30_000 };
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });
const isRunning = (id: string) =>
  vi.waitFor(() => expect([...state.running.keys()]).toContain(id), WAIT);
const becomes = (id: string, value: string) =>
  vi.waitFor(() => expect(status(id)).toBe(value), WAIT);
const end = (id: string) => state.running.get(id)!.end();
/** Time for work that must not happen. */
const later = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeEach(async () => {
  await vi.waitFor(() => expect(hasActiveJobs()).toBe(false), WAIT);
  rows.clear();
  Object.assign(state, { pages: {}, rendered: {}, mostLarge: 0, downloads: [], statuses: [] });
  state.longestWait = 600_000;
  vi.mocked(notifyReportFailed).mockClear();
});

describe('scans of very large pages', () => {
  it('run one at a time, and a normal scan does not wait for them', async () => {
    await start('large1');
    await isRunning('large1');
    await start('large2');
    await becomes('large2', 'queued');
    // Both other places are free for normal scans.
    await start('a');
    await start('b');
    await isRunning('a');
    await isRunning('b');
    // Another normal scan waits behind large2 in the line, and passes it.
    await start('c');
    await becomes('c', 'queued');
    end('a');
    await isRunning('c');
    expect(status('large2')).toBe('queued');

    end('large1');
    await isRunning('large2');
    for (const id of ['b', 'c', 'large2']) end(id);
    for (const id of rows.keys()) await becomes(id, 'complete');
    expect(state.mostLarge).toBe(1);
    expect(notifyReportFailed).not.toHaveBeenCalled();
    // The page is downloaded again only when its turn comes.
    expect(state.downloads.filter((id) => id === 'large2')).toHaveLength(2);
  });

  it('all end, also many at once', async () => {
    const ids = ['large1', 'a', 'large2', 'b', 'large3', 'large4', 'c'];
    for (const id of ids) await start(id);
    const ends = setInterval(() => state.running.forEach(({ end: finish }) => finish()), 5);
    try {
      for (const id of ids) await becomes(id, 'complete');
    } finally {
      clearInterval(ends);
    }
    expect(state.mostLarge).toBe(1);
  });

  it('give the place back when a scan fails', async () => {
    await start('large1');
    await isRunning('large1');
    await start('large2');
    await becomes('large2', 'queued');
    state.running.get('large1')!.fail();
    await becomes('large1', 'failed');
    await isRunning('large2');
    end('large2');
    await becomes('large2', 'complete');
  });

  it('give the place back when a scan is cancelled', async () => {
    await start('large1');
    await isRunning('large1');
    await start('large2');
    await becomes('large2', 'queued');
    rows.get('large1')!.status = 'cancelled';
    end('large1');
    await isRunning('large2');
    expect(status('large1')).toBe('cancelled');
    end('large2');
    await becomes('large2', 'complete');
  });

  it('do not start when they are cancelled in the line', async () => {
    await start('large1');
    await isRunning('large1');
    await start('large2');
    await becomes('large2', 'queued');
    rows.get('large2')!.status = 'cancelled';
    end('large1');
    await becomes('large1', 'complete');
    await later();
    expect(status('large2')).toBe('cancelled');
    await start('large3');
    await isRunning('large3');
    end('large3');
    await becomes('large3', 'complete');
  });

  it('do not go back into the line when they are cancelled during the download', async () => {
    await start('large1');
    await isRunning('large1');
    add('large2');
    const started = startAnalysisWorker('large2');
    await vi.waitFor(() => expect(state.downloads).toContain('large2'), WAIT);
    rows.get('large2')!.status = 'cancelled';
    await started;
    await later();
    expect(status('large2')).toBe('cancelled');
    end('large1');
    await becomes('large1', 'complete');
  });

  it('count the page after its scripts ran', async () => {
    await start('large1');
    await isRunning('large1');
    add('app');
    state.pages.app = APP;
    state.rendered.app = LARGE;
    await startAnalysisWorker('app');
    await becomes('app', 'queued');
    end('large1');
    await isRunning('app');
    end('app');
    await becomes('app', 'complete');
  });

  // A big page, and the coverage run on a slow computer needs 10 times longer.
  it('count the elements of the page, not only its source', async () => {
    await start('large1');
    await isRunning('large1');
    add('table');
    const cells = '<td class="a" id="b">1<!-- -->'.repeat(LARGE_PAGE_SIZE / 9);
    state.pages.table = PAGE.replace('</main>', `<table><tr>${cells}</table></main>`);
    await startAnalysisWorker('table');
    await becomes('table', 'queued');
    end('large1');
    await isRunning('table');
    end('table');
    await becomes('table', 'complete');
  }, 60_000);

  it('wait in memory when the report cannot go back into the line', async () => {
    await start('large1');
    await isRunning('large1');
    state.failNextQueueWrite = true;
    await start('large2');
    await later();
    expect(state.running.has('large2')).toBe(false);
    end('large1');
    await isRunning('large2');
    end('large2');
    await becomes('large2', 'complete');
  });

  it('start from the line also when nothing else runs after a failed queue write', async () => {
    for (const id of ['large1', 'a', 'b']) {
      await start(id);
      await isRunning(id);
    }
    // All places are taken and the line cannot be written: the scan runs over the limit.
    state.failNextQueueWrite = true;
    let write!: () => void;
    state.queueWrites = new Promise((resolve) => (write = resolve));
    await start('largeOver');
    await vi.waitFor(() => expect(state.downloads).toContain('largeOver'), WAIT);
    await later();
    // The others end before it is back in the line, so none of them starts it.
    for (const id of ['large1', 'a', 'b']) end(id);
    for (const id of ['large1', 'a', 'b']) await becomes(id, 'complete');
    await later();
    write();
    await isRunning('largeOver');
    end('largeOver');
    await becomes('largeOver', 'complete');
  });
});

describe('very large pages of a site scan', () => {
  it('give their analysis place to other pages while they wait', async () => {
    await start('large1');
    await isRunning('large1');
    add('large2');
    add('a');
    add('b');
    const pages = ['large2', 'a', 'b'].map((id) => runAnalysisJobAndWait(id));
    await isRunning('a');
    await isRunning('b');
    expect(state.running.has('large2')).toBe(false);
    end('a');
    end('b');
    await later();
    expect(state.running.has('large2')).toBe(false);
    end('large1');
    await isRunning('large2');
    end('large2');
    await Promise.all(pages);
    expect(status('large2')).toBe('complete');
    expect(state.mostLarge).toBe(1);
  });

  it('end with a clear message when the other page takes too long', async () => {
    await start('large1');
    await isRunning('large1');
    state.longestWait = 200;
    add('largeLate');
    await runAnalysisJobAndWait('largeLate');
    expect(rows.get('largeLate')).toMatchObject({
      status: 'failed',
      errorMessage: 'The scan waited too long in line and did not start. Start it again.',
    });
    expect(notifyReportFailed).toHaveBeenCalledOnce();
    end('large1');
    await becomes('large1', 'complete');
    await later();
    expect(state.running.has('largeLate')).toBe(false);
  });

  it('stay cancelled when the wait ends', async () => {
    await start('large1');
    await isRunning('large1');
    state.longestWait = 400;
    add('largeCancelled');
    const page = runAnalysisJobAndWait('largeCancelled');
    await vi.waitFor(() => expect(state.downloads).toContain('largeCancelled'), WAIT);
    await later();
    rows.get('largeCancelled')!.status = 'cancelled';
    await page;
    expect(status('largeCancelled')).toBe('cancelled');
    expect(notifyReportFailed).not.toHaveBeenCalled();
    end('large1');
    await becomes('large1', 'complete');
  });

  it('wait for each other too', async () => {
    const ids = ['large1', 'large2', 'large3'];
    ids.forEach((id) => add(id));
    const pages = ids.map((id) => runAnalysisJobAndWait(id));
    const ends = setInterval(() => state.running.forEach(({ end: finish }) => finish()), 5);
    await Promise.all(pages).finally(() => clearInterval(ends));
    expect(ids.map(status)).toEqual(['complete', 'complete', 'complete']);
    expect(state.mostLarge).toBe(1);
  });
});
