import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackingLlm } from '../aiTracking/llm';
import type { Candidate, CitedRow } from './candidates';

const h = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  readCitedRows: vi.fn(),
  readAnswerFacts: vi.fn(),
  classifyPlaces: vi.fn(),
  createTrackingLlm: vi.fn(),
  listenState: vi.fn(),
}));
vi.mock('../../db', () => ({ pool: { query: h.query } }));
vi.mock('../usageService', () => ({
  resolveEffectivePlan: (plan: string | null) => plan ?? 'free',
}));
vi.mock('../aiTracking/transaction', () => ({
  inTransaction: async (fn: (client: unknown) => Promise<unknown>) => fn({ query: h.clientQuery }),
}));
vi.mock('../aiTracking/llm', () => ({ createTrackingLlm: h.createTrackingLlm }));
vi.mock('../listen/config', () => ({ listenState: h.listenState }));
vi.mock('./classify', () => ({ classifyPlaces: h.classifyPlaces }));
vi.mock('./candidates', async (original) => ({
  ...(await original<typeof import('./candidates')>()),
  readCitedRows: h.readCitedRows,
  readAnswerFacts: h.readAnswerFacts,
}));

import {
  buildDueGapLists,
  buildWeek,
  listenBlocksBuild,
  listenCards,
  resetGapBuildState,
  sitesDue,
} from './build';

// Friday 2026-12-18: the week starts on Monday 2026-12-14.
const NOW = new Date('2026-12-18T10:00:00Z');
const WEEK = '2026-12-14';
const LLM: TrackingLlm = { complete: vi.fn() };

/** `count` places, place i is cited by (count - i) answers of one prompt. Run ids are unique per row. */
function rowsFor(count: number): CitedRow[] {
  const rows: CitedRow[] = [];
  for (let i = 0; i < count; i++) {
    for (let n = 0; n < count - i; n++) {
      rows.push({
        url: `https://site${i}.example/page`,
        host: `site${i}.example`,
        label: `Page ${i}`,
        runId: `run-${i}-${n}`,
        promptId: 'prompt-1',
        mentioned: false,
        runDate: '2026-12-10',
      });
    }
  }
  return rows;
}

const clientCalls = (text: string) =>
  h.clientQuery.mock.calls.filter(([sql]) => String(sql).includes(text));

beforeEach(() => {
  resetGapBuildState();
  h.query.mockReset().mockResolvedValue({ rows: [{ brand_names: ['Acme'] }] });
  h.clientQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  h.readCitedRows.mockReset().mockResolvedValue([]);
  h.readAnswerFacts.mockReset().mockResolvedValue(new Map());
  h.classifyPlaces
    .mockReset()
    .mockImplementation(async (_llm, candidates: Candidate[]) => candidates);
  h.createTrackingLlm.mockReset().mockReturnValue(LLM);
  h.listenState.mockReset().mockReturnValue('disabled');
});

describe('buildWeek', () => {
  it('stores at most 20 places with rank 1..n and reads facts only for the top 30', async () => {
    h.readCitedRows.mockResolvedValue(rowsFor(40));

    const count = await buildWeek('d1', 'mysite.example', LLM, NOW);

    expect(count).toBe(20);
    // The model sees the top 30, best first.
    const [llm, asked, brands, when] = h.classifyPlaces.mock.calls[0];
    expect(llm).toBe(LLM);
    expect(asked.map((c: Candidate) => c.placeKey)).toEqual(
      Array.from({ length: 30 }, (_, i) => `https://site${i}.example/page`),
    );
    expect(brands).toEqual(['Acme']);
    expect(when).toBe(NOW);
    // Answer facts: only the runs of the top 30, never of place 30 and below.
    const [runIds] = h.readAnswerFacts.mock.calls[0];
    expect(runIds).toHaveLength(
      Array.from({ length: 30 }, (_, i) => 40 - i).reduce((sum, n) => sum + n, 0),
    );
    expect(runIds).not.toContain('run-30-0');
    expect(h.readAnswerFacts).toHaveBeenCalledTimes(1);

    const inserted = clientCalls('INSERT INTO ai_gap_weeks')[0];
    const params = inserted[1] as unknown[];
    // 10 values per row: domain, week, key, kind, rank, answers, prompts, urls, title, note.
    expect(params).toHaveLength(20 * 10);
    const ranks = params.filter((_, i) => i % 10 === 4);
    expect(ranks).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(params[0]).toBe('d1');
    expect(params[1]).toBe(WEEK);
    expect(params[2]).toBe('https://site0.example/page');
    expect(clientCalls('INSERT INTO ai_gap_builds')[0][1]).toEqual(['d1', WEEK, NOW, 20]);
  });

  it('replaces the rows of the week in one transaction, delete first', async () => {
    h.readCitedRows.mockResolvedValue(rowsFor(2));
    await buildWeek('d1', 'mysite.example', LLM, NOW);
    const order = h.clientQuery.mock.calls.map(
      ([sql]) => String(sql).match(/(DELETE|INSERT) \w+ \w+/)![0],
    );
    expect(order).toEqual([
      'DELETE FROM ai_gap_weeks',
      'INSERT INTO ai_gap_weeks',
      'INSERT INTO ai_gap_builds',
    ]);
    expect(clientCalls('DELETE FROM ai_gap_weeks')[0][1]).toEqual(['d1', WEEK]);
    // Nothing is written outside the transaction.
    expect(h.query.mock.calls.filter(([sql]) => /INSERT|DELETE/.test(String(sql)))).toEqual([]);
  });

  it('an empty list still writes the build row', async () => {
    h.readCitedRows.mockResolvedValue([]);

    await expect(buildWeek('d1', 'mysite.example', LLM, NOW)).resolves.toBe(0);

    expect(clientCalls('INSERT INTO ai_gap_weeks')).toHaveLength(0);
    expect(clientCalls('DELETE FROM ai_gap_weeks')).toHaveLength(1);
    expect(clientCalls('INSERT INTO ai_gap_builds')[0][1]).toEqual(['d1', WEEK, NOW, 0]);
  });

  it('a list that the model empties still writes the build row', async () => {
    h.readCitedRows.mockResolvedValue(rowsFor(3));
    h.classifyPlaces.mockResolvedValue([]);
    await expect(buildWeek('d1', 'mysite.example', LLM, NOW)).resolves.toBe(0);
    expect(clientCalls('INSERT INTO ai_gap_builds')[0][1]).toEqual(['d1', WEEK, NOW, 0]);
  });

  it('without an llm the rule kinds are used and the model is not asked', async () => {
    h.readCitedRows.mockResolvedValue(rowsFor(3));

    await expect(buildWeek('d1', 'mysite.example', null, NOW)).resolves.toBe(3);

    expect(h.classifyPlaces).not.toHaveBeenCalled();
    const params = clientCalls('INSERT INTO ai_gap_weeks')[0][1] as unknown[];
    expect(params.filter((_, i) => i % 10 === 3)).toEqual(['article', 'article', 'article']);
  });

  it('turns an article into own_site when the answers that cite it name its brand', async () => {
    h.readCitedRows.mockResolvedValue([
      {
        url: 'https://magichour.ai/blog/post',
        host: 'magichour.ai',
        label: 'Post',
        runId: 'r1',
        promptId: 'p1',
        mentioned: false,
        runDate: '2026-12-10',
      },
    ]);
    h.readAnswerFacts.mockResolvedValue(
      new Map([['r1', { text: 'Magic Hour makes video.', entities: [] }]]),
    );
    await buildWeek('d1', 'mysite.example', null, NOW);
    const params = clientCalls('INSERT INTO ai_gap_weeks')[0][1] as unknown[];
    expect(params[3]).toBe('own_site');
    expect(params[2]).toBe('https://magichour.ai/blog/post');
  });

  it('fails when the write fails, so no build row says that the week is done', async () => {
    h.readCitedRows.mockResolvedValue(rowsFor(2));
    h.clientQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes('INSERT INTO ai_gap_weeks')) throw new Error('write failed');
      return { rows: [] };
    });
    await expect(buildWeek('d1', 'mysite.example', LLM, NOW)).rejects.toThrow('write failed');
    expect(clientCalls('INSERT INTO ai_gap_builds')).toHaveLength(0);
  });
});

const dueRow = (id: string, plan: string | null = 'pro') => ({
  domain_id: id,
  hostname: `${id}.example`,
  plan,
  role: 'user',
});

describe('sitesDue', () => {
  it('keeps the order of the query, drops owners without tracking, and cuts at the limit', async () => {
    h.query.mockResolvedValue({
      rows: [dueRow('d1'), dueRow('d2', 'free'), dueRow('d3'), dueRow('d4'), dueRow('d5')],
    });
    const sites = await sitesDue(NOW, 2);
    expect(sites).toEqual([
      { domainId: 'd1', hostname: 'd1.example' },
      { domainId: 'd3', hostname: 'd3.example' },
    ]);
    // The week and the first day of the window are the parameters.
    expect(h.query.mock.calls[0][1]).toEqual([WEEK, '2026-11-20']);
  });
});

describe('buildDueGapLists', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  const lines = (spy: ReturnType<typeof vi.spyOn>) =>
    spy.mock.calls.map((c: unknown[]) => c.join(' '));

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The brand names query and the due query share the pool mock.
    h.query.mockImplementation(async (sql: string) =>
      String(sql).includes('brand_names')
        ? { rows: [{ brand_names: ['Acme'] }] }
        : { rows: ['d1', 'd2', 'd3', 'd4', 'd5'].map((id) => dueRow(id)) },
    );
  });
  afterEach(() => {
    warn.mockRestore();
    error.mockRestore();
  });

  it('builds at most 3 sites, one at a time, with one llm, and logs one summary line', async () => {
    let running = 0;
    let peak = 0;
    const built: string[] = [];
    h.readCitedRows.mockImplementation(async (id: string) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      built.push(id);
      return [];
    });

    await expect(buildDueGapLists(NOW)).resolves.toBe(3);

    expect(built).toEqual(['d1', 'd2', 'd3']);
    expect(peak).toBe(1);
    expect(h.createTrackingLlm).toHaveBeenCalledTimes(1);
    expect(lines(warn)).toEqual(['[ai-gaps] built 3 list(s)']);
    expect(lines(error)).toEqual([]);
  });

  it('a failed site logs one line with the label, and the next site still runs', async () => {
    h.readCitedRows.mockImplementation(async (id: string) => {
      if (id === 'd2') throw Object.assign(new Error('SECRET page text'), { code: '57014' });
      return [];
    });

    await expect(buildDueGapLists(NOW)).resolves.toBe(2);

    expect(lines(error)).toEqual(['[ai-gaps] the list of domain d2 failed: 57014']);
    expect(lines(warn)).toEqual(['[ai-gaps] built 2 list(s)']);
    expect(h.readCitedRows.mock.calls.map(([id]) => id)).toEqual(['d1', 'd2', 'd3']);
  });

  it('a site that failed waits an hour, so 3 failing sites do not starve the others', async () => {
    const failing = new Set(['d1', 'd2', 'd3']);
    h.readCitedRows.mockImplementation(async (id: string) => {
      if (failing.has(id)) throw new Error('down');
      return [];
    });
    await expect(buildDueGapLists(NOW)).resolves.toBe(0);
    expect(lines(warn)).toEqual([]);

    h.readCitedRows.mockClear();
    await expect(buildDueGapLists(new Date(NOW.getTime() + 60_000))).resolves.toBe(2);
    expect(h.readCitedRows.mock.calls.map(([id]) => id)).toEqual(['d4', 'd5']);

    h.readCitedRows.mockClear();
    failing.clear();
    await buildDueGapLists(new Date(NOW.getTime() + 61 * 60_000));
    expect(h.readCitedRows.mock.calls.map(([id]) => id)).toEqual(['d1', 'd2', 'd3']);
  });

  it('logs nothing and makes no llm when no site is due', async () => {
    h.query.mockResolvedValue({ rows: [] });
    await expect(buildDueGapLists(NOW)).resolves.toBe(0);
    expect(h.createTrackingLlm).not.toHaveBeenCalled();
    expect(lines(warn)).toEqual([]);
  });

  it('builds with the rule kinds when there is no llm key', async () => {
    h.createTrackingLlm.mockReturnValue(null);
    await buildDueGapLists(NOW);
    expect(h.classifyPlaces).not.toHaveBeenCalled();
    expect(clientCalls('INSERT INTO ai_gap_builds')).toHaveLength(3);
  });
});

// --- Listen (phase 3d) ----------------------------------------------------------

const SELECTION = {
  threads: [
    {
      url: 'https://www.reddit.com/r/crm/comments/aaa/',
      fit: 'Asks which CRM to use',
      promptIds: ['p1'],
      cited: true,
    },
    {
      url: 'https://www.reddit.com/r/crm/comments/bbb/',
      fit: 'Wants a cheap tool',
      promptIds: [],
      cited: false,
    },
  ],
  topics: [
    {
      title: 'CRM for tiny teams',
      question: 'What should a team of 3 use?',
      postUrls: ['https://x.com/a/status/1', 'https://x.com/b/status/2'],
      promptIds: ['p2'],
    },
  ],
};

const POSTS = [
  { url: 'https://www.reddit.com/r/crm/comments/aaa/', title: 'Best CRM?', cited_answers: 4 },
  { url: 'https://www.reddit.com/r/crm/comments/bbb/', title: 'Cheap CRM', cited_answers: 0 },
];

/** Routes the pool by SQL: due sites, brand names, the listen job and its posts. */
function routePool(over: { selection?: unknown; open?: Set<string>; posts?: unknown[] } = {}) {
  h.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
    const text = String(sql);
    if (text.includes('brand_names')) return { rows: [{ brand_names: ['Acme'] }] };
    if (text.includes('ai_listen_posts')) return { rows: over.posts ?? POSTS };
    if (text.includes("'waiting', 'collecting'")) {
      return { rows: over.open?.has(String(params[0])) ? [{ one: 1 }] : [] };
    }
    if (text.includes('ai_listen_jobs')) {
      return { rows: over.selection === undefined ? [] : [{ selection: over.selection }] };
    }
    return { rows: ['d1', 'd2', 'd3', 'd4', 'd5'].map((id) => dueRow(id)) };
  });
}

describe('listenBlocksBuild', () => {
  it('is false and asks nothing when Listen is not enabled', async () => {
    routePool({ open: new Set(['d1']) });
    await expect(listenBlocksBuild('d1', WEEK, NOW)).resolves.toBe(false);
    expect(h.query).not.toHaveBeenCalled();
  });

  it('is true for a waiting or collecting job that is younger than 6 hours', async () => {
    h.listenState.mockReturnValue('enabled');
    routePool({ open: new Set(['d1']) });
    await expect(listenBlocksBuild('d1', WEEK, NOW)).resolves.toBe(true);
    await expect(listenBlocksBuild('d2', WEEK, NOW)).resolves.toBe(false);
    const [sql, params] = h.query.mock.calls[0];
    expect(String(sql)).toMatch(/status IN \('waiting', 'collecting'\)/);
    expect(String(sql)).toMatch(/created_at > \$3/);
    expect(params).toEqual(['d1', WEEK, new Date('2026-12-18T04:00:00Z')]);
  });
});

describe('listenCards', () => {
  it('turns the selection into candidates: threads first, then topics', async () => {
    routePool({ selection: SELECTION });
    const cards = await listenCards('d1', WEEK);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toMatchObject({
      placeKey: 'https://www.reddit.com/r/crm/comments/aaa/',
      kind: 'listen_thread',
      answers: 4,
      promptIds: ['p1'],
      exampleUrls: ['https://www.reddit.com/r/crm/comments/aaa/'],
      title: 'Best CRM?',
      note: 'Asks which CRM to use',
    });
    expect(cards[1]).toMatchObject({ answers: 0, title: 'Cheap CRM', note: 'Wants a cheap tool' });
    expect(cards[2]).toMatchObject({
      placeKey: `topic:${WEEK}:1`,
      kind: 'listen_topic',
      answers: 0,
      promptIds: ['p2'],
      exampleUrls: ['https://x.com/a/status/1', 'https://x.com/b/status/2'],
      title: 'CRM for tiny teams',
      note: 'What should a team of 3 use?',
    });
    // Only a done job counts.
    expect(String(h.query.mock.calls[0][0])).toMatch(/status = 'done'/);
  });

  it('is empty without a done job, and for a job with no selection', async () => {
    routePool();
    await expect(listenCards('d1', WEEK)).resolves.toEqual([]);
    routePool({ selection: null });
    await expect(listenCards('d1', WEEK)).resolves.toEqual([]);
  });

  it('drops a thread whose post row is gone', async () => {
    routePool({ selection: SELECTION, posts: [POSTS[1]] });
    const cards = await listenCards('d1', WEEK);
    expect(cards.map((c) => c.kind)).toEqual(['listen_thread', 'listen_topic']);
  });
});

describe('buildWeek with Listen cards', () => {
  it('stores the 3b places, then the cards ranked after them, with the note', async () => {
    routePool({ selection: SELECTION });
    h.readCitedRows.mockResolvedValue(rowsFor(2));
    await expect(buildWeek('d1', 'mysite.example', null, NOW)).resolves.toBe(5);
    const params = clientCalls('INSERT INTO ai_gap_weeks')[0][1] as unknown[];
    expect(params).toHaveLength(5 * 10);
    const at = (row: number, col: number) => params[row * 10 + col];
    expect([0, 1, 2, 3, 4].map((r) => at(r, 4))).toEqual([1, 2, 3, 4, 5]);
    expect([0, 1, 2, 3, 4].map((r) => at(r, 3))).toEqual([
      'article',
      'article',
      'listen_thread',
      'listen_thread',
      'listen_topic',
    ]);
    expect(at(0, 9)).toBeNull();
    expect(at(2, 2)).toBe('https://www.reddit.com/r/crm/comments/aaa/');
    expect(at(2, 5)).toBe(4);
    expect(at(2, 9)).toBe('Asks which CRM to use');
    expect(clientCalls('INSERT INTO ai_gap_builds')[0][1]).toEqual(['d1', WEEK, NOW, 5]);
  });

  it('keeps the 20 places of 3b and adds the cards after them', async () => {
    routePool({ selection: SELECTION });
    h.readCitedRows.mockResolvedValue(rowsFor(40));
    await expect(buildWeek('d1', 'mysite.example', null, NOW)).resolves.toBe(23);
  });

  it('skips a card whose key is already in the 3b list', async () => {
    routePool({ selection: SELECTION });
    h.readCitedRows.mockResolvedValue([
      {
        url: 'https://www.reddit.com/r/crm/comments/aaa/',
        host: 'www.reddit.com',
        label: 'Same',
        runId: 'r1',
        promptId: 'p1',
        mentioned: false,
        runDate: '2026-12-10',
      },
    ]);
    const count = await buildWeek('d1', 'mysite.example', null, NOW);
    const params = clientCalls('INSERT INTO ai_gap_weeks')[0][1] as unknown[];
    const keys = params.filter((_, i) => i % 10 === 2);
    expect(new Set(keys).size).toBe(keys.length);
    expect(count).toBe(keys.length);
  });
});

describe('buildDueGapLists with Listen', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.listenState.mockReturnValue('enabled');
  });
  afterEach(() => vi.restoreAllMocks());

  it('skips a blocked site without a failure, and it does not take one of the 3 slots', async () => {
    routePool({ open: new Set(['d1']) });
    await expect(buildDueGapLists(NOW)).resolves.toBe(3);
    expect(h.readCitedRows.mock.calls.map(([id]) => id)).toEqual(['d2', 'd3', 'd4']);
    expect((console.error as ReturnType<typeof vi.fn>).mock.calls).toEqual([]);

    // One minute later the job is done: no retry delay, the site is built at once.
    routePool();
    h.readCitedRows.mockClear();
    await buildDueGapLists(new Date(NOW.getTime() + 60_000));
    expect(h.readCitedRows.mock.calls.map(([id]) => id)).toEqual(['d1', 'd2', 'd3']);
  });

  it('builds nothing when every due site is blocked, and makes no llm', async () => {
    routePool({ open: new Set(['d1', 'd2', 'd3', 'd4', 'd5']) });
    await expect(buildDueGapLists(NOW)).resolves.toBe(0);
    expect(h.createTrackingLlm).not.toHaveBeenCalled();
  });
});
