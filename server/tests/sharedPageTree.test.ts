import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { CheerioAPI } from 'cheerio';
import type * as PageTreeModule from '../utils/pageTree';
import { RENDERED_APP, SCAN_PAGES } from './fixtures/scanPages';

// The steps of a scan share one tree of the page. A step that changes this
// tree changes what the later steps report. So this file runs whole scans, with
// the real steps, and only the network, the database and the models replaced:
// - with a shared tree the report is the same as with a new parse for each step;
// - after the scan the shared tree is still what a new parse gives.

type Report = Record<string, unknown> & { status?: string };

const state = vi.hoisted(() => ({
  html: '',
  extractor: 'full' as 'full' | 'part' | 'down',
  isShared: true,
  /** The shared trees that the steps got, with the page of each. */
  trees: new Map<unknown, string>(),
  steps: 0,
  prompts: [] as string[],
  reports: {} as Record<string, Record<string, unknown>>,
  /** The site answers 403 to the name of our crawler. */
  refuses: false,
  /** An earlier report of the same page, or null. */
  cached: null as string | null,
  /** The long steps of the scan, and the turns that other work gets, in order. */
  order: null as string[] | null,
}));

/** The real functions of a module, each of them a long step while `state.order` is set. */
const asLongSteps = vi.hoisted(() => async (load: () => Promise<object>, ...names: string[]) => {
  const real = (await load()) as Record<string, (...args: unknown[]) => unknown>;
  const slow = (name: string) => [
    name,
    (...args: unknown[]) => {
      if (state.order) {
        state.order.push(name);
        for (const start = Date.now(); Date.now() - start < 60;);
      }
      return real[name](...args);
    },
  ];
  return { ...real, ...Object.fromEntries(names.map(slow)) };
});
vi.mock('../workers/analysis/mainText', (load) => asLongSteps(load, 'extractMainText'));
vi.mock('../workers/analysis/errorDetection', (load) => asLongSteps(load, 'detectPageErrors'));
vi.mock('../workers/analysis/pageDates', (load) => asLongSteps(load, 'findPageDates'));
vi.mock('../services/c2paService', (load) => asLongSteps(load, 'startPageC2paScan'));
vi.mock('../services/analysisService', (load) => asLongSteps(load, 'performDeterministicAnalysis'));
vi.mock('../workers/analysis/contentSignals', (load) => asLongSteps(load, 'computeContentSignals'));
vi.mock('../workers/analysis/htmlProcessing', (load) =>
  asLongSteps(
    load,
    'removeCSSFromHTML',
    'convertHtmlToMarkdown',
    'sanitizeRawHtmlForExtractionAsCheerio',
  ),
);

vi.mock('../utils/pageTree', async (importOriginal) => {
  const real = await importOriginal<typeof PageTreeModule>();
  const seen = (html: string) => {
    state.steps++;
    const $ = real.readPage(html);
    state.trees.set($, html);
    return $;
  };
  return {
    ...real,
    // Without a scan around it, each step gets a new parse.
    withPageTree: <T>(scan: () => Promise<T>) =>
      state.isShared ? real.withPageTree(scan) : scan(),
    readPage: seen,
    copyPage: (html: string, without?: string) => {
      seen(html);
      return real.copyPage(html, without);
    },
  } satisfies typeof PageTreeModule;
});

vi.mock('../db', () => {
  const query: Record<string, unknown> = {};
  for (const step of ['set', 'from', 'where', 'orderBy', 'leftJoin']) query[step] = () => query;
  query.limit = async () => [];
  query.returning = async () => [];
  const start = () => query;
  return { db: { update: start, select: start, insert: start }, pool: {} };
});
vi.mock('../workers/analysis/contentHashService', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findCachedAnalysis: async () => state.cached,
  cloneCachedResult: async (from: string, to: string) => {
    const { id, url } = state.reports[to];
    state.reports[to] = { ...structuredClone(state.reports[from]), id, url };
    return true;
  },
}));
vi.mock('../storage', () => ({
  storage: {
    getAnalysisReport: async (id: string) => state.reports[id],
    updateAnalysisReport: async (id: string, patch: object) =>
      Object.assign(state.reports[id], patch),
    getAIPrompts: async () => [
      { id: 1, name: 'page_description', description: 'd', isActive: true },
    ],
  },
}));
vi.mock('../services/ai', () => ({
  aiService: {
    ensureInitialized: async () => undefined,
    getCurrentProviderName: () => 'groq',
    performSemanticAnalysis: async (text: string, name: string) => {
      state.prompts.push(`${name}: ${text}`);
      if (name === 'page_type_detection') throw new Error('No answer');
      return 'An answer';
    },
  },
}));
vi.mock('../services/webhookService', () => ({
  notifyReportCompleted: async () => undefined,
  notifyReportFailed: async () => undefined,
}));
vi.mock('../services/findings/reconcileReport', () => ({
  reconcileReportFindings: async () => undefined,
}));
// A site that the user added, so the scan asks again with the name of a browser.
vi.mock('../services/ownSites', () => ({ readOwnSites: async () => () => true }));
vi.mock('../services/embeddingService', () => ({
  calculateVectorConsensus: async (...texts: string[]) => texts,
}));
vi.mock('../utils/crawlFetchers', () => ({
  fetchRobotsTxt: async () => ({ status: 'success', content: 'User-agent: *\nAllow: /' }),
  fetchSitemap: async () => ({ status: 'not_found', content: null }),
}));
vi.mock('../utils/fetchWithTimeout', () => {
  const answer = (body: string, status: number, url: string) =>
    Object.defineProperty(new Response(body, { status }), 'url', { value: url });
  return {
    UnsafeRedirectError: class extends Error {},
    fetchWithTimeout: async (url: string) => answer('Not here', 404, url),
    fetchWithTiming: async (url: string, { headers }: { headers: Record<string, string> }) => ({
      response:
        state.refuses && /GenReady/i.test(JSON.stringify(headers))
          ? answer('No', 403, url)
          : answer(state.html, 200, url),
      timing: { serverResponseMs: 5, dnsMs: 1, redirectCount: 0, totalMs: 6 },
    }),
  };
});
vi.mock('../services/extractorService', () => ({
  extractContent: async (html: string) => {
    if (state.extractor === 'down') return { success: false, error: 'It is down' };
    const { loadHtml } = await import('../utils/htmlDepth');
    const main = loadHtml(html)('main, body').first();
    const part = state.extractor === 'part' ? main.find('p').first() : main;
    return {
      success: true,
      result: {
        ...{ title: 'T', author: null, publishedDate: null, lastUpdatedDate: null },
        html: part.html() ?? '',
        text: part.text(),
        extractionMethod: 'trafilatura',
      },
    };
  },
}));
vi.mock('../services/browserRenderer', () => ({
  closeBrowser: async () => undefined,
  renderWithBrowser: async () => ({
    html: RENDERED_APP,
    visibleText: RENDERED_APP.replace(/<[^>]*>/g, ' '),
    status: 200,
  }),
}));

const TIMES = new Set(['timestamp', '_stageTiming', '_analysisStartTime', '_analysisEndTime']);
const withoutTimes = (report: Report) =>
  JSON.parse(JSON.stringify(report, (key, value) => (TIMES.has(key) ? undefined : value)));

let scan: (id: string) => Promise<void>;
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { runAnalysisJobAndWait } = await import('../workers/analysisWorker');
  scan = (id) => runAnalysisJobAndWait(id, { skipScreenshot: true });
}, 60_000);

async function reportOf(isShared: boolean) {
  Object.assign(state, { isShared, trees: new Map(), steps: 0, prompts: [] });
  state.reports.scan = { id: 'scan', url: 'https://page.test/blog/post' };
  await scan('scan');
  return { report: withoutTimes(state.reports.scan), prompts: state.prompts };
}

/** The whole tree as text: the order, the names, the attributes and the texts. */
const contentOf = ($: CheerioAPI) => $.root().html();

describe.each(Object.entries(SCAN_PAGES))('a scan of the page: %s', (name, html) => {
  it.each(['full', 'part', 'down'] as const)(
    'gives the same report with one shared tree (extractor: %s)',
    async (extractor) => {
      Object.assign(state, { html, extractor });
      const separate = await reportOf(false);
      const parses = state.trees.size;
      const shared = await reportOf(true);
      expect(shared).toEqual(separate);

      const versions = name === 'app' ? 2 : 1;
      expect(state.trees.size).toBeLessThanOrEqual(versions);
      expect(parses).toBeGreaterThanOrEqual(state.trees.size);
      const { loadHtml } = await import('../utils/htmlDepth');
      for (const [$, page] of state.trees)
        expect(contentOf($ as CheerioAPI)).toBe(contentOf(loadHtml(page)));
    },
  );
});

// These scans take another way through the worker.
describe.each(['article', 'openTags', 'app'])('a scan with another way, page: %s', (name) => {
  const compare = async () => {
    const separate = await reportOf(false);
    const shared = await reportOf(true);
    expect(shared).toEqual(separate);
    const { loadHtml } = await import('../utils/htmlDepth');
    for (const [$, page] of state.trees)
      expect(contentOf($ as CheerioAPI)).toBe(contentOf(loadHtml(page)));
    return shared.report;
  };

  it('ends with the report of an earlier scan', async () => {
    Object.assign(state, { html: SCAN_PAGES[name], extractor: 'full' });
    await reportOf(false);
    state.reports.earlier = { ...state.reports.scan, id: 'earlier' };
    state.cached = 'earlier';
    const report = await compare().finally(() => (state.cached = null));
    expect(report).toMatchObject({ status: 'complete', fromCache: true });
    expect(report.finalScores).toMatchObject({ _crawlabilityRefreshed: true });
  });

  it('reads the page of a site that refuses the crawler', async () => {
    Object.assign(state, { html: SCAN_PAGES[name], extractor: 'full', refuses: true });
    const report = await compare().finally(() => (state.refuses = false));
    expect(report.status).toBe('complete');
    expect(JSON.stringify(report.deterministicData)).toContain('403');
  });
});

it('covers all the steps: a complete scan reads the page more than 10 times', async () => {
  Object.assign(state, { html: SCAN_PAGES.article, extractor: 'full' });
  const { report } = await reportOf(true);
  expect(report.status).toBe('complete');
  expect(state.steps).toBeGreaterThan(10);
  expect(state.trees.size).toBe(1);
});

it('gives other work a turn between the long steps', async () => {
  Object.assign(state, { html: SCAN_PAGES.article, extractor: 'full' });
  const order: string[] = (state.order = []);
  const turn = () => {
    if (state.order !== order) return;
    if (order.at(-1) !== 'turn') order.push('turn');
    setImmediate(turn);
  };
  setImmediate(turn);
  await reportOf(true).finally(() => (state.order = null));
  const steps = order.filter((step) => step !== 'turn');
  expect(new Set(steps).size).toBe(9);
  const withoutTurn = order.filter(
    (step, i) => step !== 'turn' && (order[i - 1] ?? 'turn') !== 'turn',
  );
  expect(withoutTurn).toEqual([]);
});
