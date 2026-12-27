import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackingLlm } from '../aiTracking/llm';

/**
 * The brief store with a fake pool. The SQL itself is proven in
 * server/tests/aiGaps.db.test.ts. Here: the rules around it.
 */
const h = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  writeBrief: vi.fn(),
  fetchPage: vi.fn(),
  collectSetupInputs: vi.fn(),
}));
vi.mock('../../db', () => ({ pool: { query: h.query } }));
vi.mock('../aiTracking/transaction', () => ({
  inTransaction: async (fn: (client: unknown) => Promise<unknown>) => fn({ query: h.clientQuery }),
}));
vi.mock('./pageText', () => ({ fetchPage: h.fetchPage }));
vi.mock('../aiTracking/setupInputs', () => ({ collectSetupInputs: h.collectSetupInputs }));
vi.mock('./briefWriter', async (original) => ({
  ...(await original<typeof import('./briefWriter')>()),
  writeBrief: h.writeBrief,
}));

import { BriefWriteError } from './briefWriter';
import {
  BriefError,
  briefsLeft,
  createBrief,
  dismiss,
  getGapList,
  markDone,
  monthName,
  nextMonthName,
} from './briefs';

const NOW = new Date('2026-12-18T10:00:00Z');
const LLM: TrackingLlm = { complete: vi.fn() };
const DOMAIN = 'domain-1';
const ARTICLE = 'https://a.example/post';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const CONTENT = { kind: 'article', summary: 's' };

interface State {
  build: { week_start: string; built_at: Date } | null;
  place: Record<string, unknown> | null;
  live: boolean;
  /** created_at of the briefs of the domain. */
  created: Date[];
  citations: { run_id: string; engine: string; host: string; excerpt: string | null }[];
  brief: Record<string, unknown> | null;
  hostname: string;
  summaries: Record<string, unknown>[];
  /** first_label of the cited links, by URL. */
  labels: Record<string, string | null>;
  listenPosts: Record<string, unknown>[];
}
let s: State;

const gapRow = (over: Record<string, unknown> = {}) => ({
  place_key: ARTICLE,
  kind: 'article',
  rank: 1,
  title: 'Best CRM',
  answers: 7,
  prompt_ids: [P1, P2],
  example_urls: [],
  ...over,
});

function fakePool(sql: string, params: unknown[] = []): { rows: unknown[]; rowCount?: number } {
  if (sql.includes('FROM ai_listen_posts')) return { rows: s.listenPosts };
  if (sql.includes('FROM ai_gap_builds')) return { rows: s.build ? [s.build] : [] };
  if (sql.includes('FROM ai_gap_weeks')) return { rows: s.place ? [s.place] : [] };
  if (sql.includes('FROM ai_briefs') && sql.includes('count(*)')) {
    const [, from, to] = params as [string, Date, Date];
    const n = s.created.filter((d) => d >= from && d < to).length;
    return { rows: [{ used: n }] };
  }
  if (sql.includes('FROM ai_briefs') && sql.includes("'closed')")) return { rows: s.summaries };
  if (sql.includes('FROM ai_briefs') && sql.includes("status IN ('open', 'done')")) {
    return { rows: s.live ? [{ id: 'live' }] : [] };
  }
  if (sql.includes('FROM ai_tracking_prompts')) {
    return {
      rows: [
        { id: P1, text: 'best crm', tracked: true },
        { id: P2, text: 'crm for teams', tracked: false },
      ],
    };
  }
  if (sql.includes('ai_answer_sources')) return { rows: s.citations };
  if (sql.includes('FROM ai_source_urls')) {
    const [urls] = params as [string[]];
    const rows = urls
      .filter((url) => url in s.labels)
      .map((url) => ({ url, first_label: s.labels[url] }));
    return { rows };
  }
  if (sql.includes('FROM ai_tracking_profiles')) return { rows: [{ brand_names: ['Acme'] }] };
  if (sql.includes('FROM domains')) return { rows: [{ hostname: s.hostname }] };
  if (sql.includes('FROM ai_briefs')) return { rows: s.brief ? [s.brief] : [] };
  if (sql.startsWith('UPDATE ai_briefs')) return { rows: s.brief ? [s.brief] : [], rowCount: 1 };
  throw new Error(`unexpected sql: ${sql}`);
}

beforeEach(() => {
  s = {
    build: { week_start: '2026-12-14', built_at: new Date('2026-12-15T04:00:00Z') },
    place: gapRow(),
    live: false,
    created: [],
    citations: [],
    brief: null,
    hostname: 'mysite.example',
    summaries: [],
    labels: {},
    listenPosts: [],
  };
  h.query
    .mockReset()
    .mockImplementation(async (sql: string, params: unknown[]) => fakePool(sql, params));
  h.clientQuery.mockReset().mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes('count(*)')) return fakePool(sql, params);
    if (sql.startsWith('INSERT INTO ai_briefs')) {
      return {
        rows: [briefRow({ content: CONTENT })],
        rowCount: 1,
      };
    }
    return { rows: [] };
  });
  h.writeBrief.mockReset().mockResolvedValue(CONTENT);
  h.fetchPage.mockReset().mockResolvedValue({ status: 200, text: 'The page lists tools.' });
  h.collectSetupInputs.mockReset().mockResolvedValue({
    hostname: 'mysite.example',
    displayName: 'My Site',
    pages: [{ url: 'https://mysite.example/', excerpt: 'text' }],
    queries: ['secret query'],
    topCountry: 'BG',
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.unstubAllEnvs());

function briefRow(over: Record<string, unknown> = {}) {
  return {
    id: 'b1',
    domain_id: DOMAIN,
    place_key: ARTICLE,
    kind: 'article',
    title: 'Best CRM',
    prompt_ids: [P1, P2],
    example_urls: [],
    content: CONTENT,
    status: 'open',
    result_url: null,
    created_at: NOW,
    done_at: null,
    ...over,
  };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof BriefError) return err.code;
    throw err;
  }
  return null;
};

describe('briefsLeft', () => {
  it('the month is the UTC calendar month', async () => {
    s.created = [1, 2, 3].map((n) => new Date(`2026-12-31T23:3${n}:00Z`));
    // 3 briefs on Dec 31 count in December, not in January.
    expect(await briefsLeft(DOMAIN, new Date('2027-01-01T00:10:00Z'))).toBe(4);
    expect(await briefsLeft(DOMAIN, new Date('2026-12-31T23:59:00Z'))).toBe(1);
  });

  it('never goes below 0', async () => {
    s.created = Array.from({ length: 6 }, () => new Date('2026-12-02T00:00:00Z'));
    expect(await briefsLeft(DOMAIN, NOW)).toBe(0);
  });

  it('a dismissed brief counts: the count has no status filter', async () => {
    await briefsLeft(DOMAIN, NOW);
    const sql = String(h.query.mock.calls[0][0]);
    expect(sql).toContain('count(*)');
    expect(sql).not.toMatch(/status/);
  });
});

describe('monthName', () => {
  it('is the English name of the UTC month', () => {
    expect(monthName(new Date('2026-12-31T23:30:00Z'))).toBe('December');
    expect(monthName(new Date('2027-01-01T00:00:00Z'))).toBe('January');
  });
});

describe('nextMonthName', () => {
  it('is the English name of the next UTC month', () => {
    expect(nextMonthName(new Date('2026-12-31T23:59:00Z'))).toBe('January');
    expect(nextMonthName(new Date('2026-01-01T00:00:00Z'))).toBe('February');
  });
});

describe('createBrief', () => {
  it('stores the brief that the writer made', async () => {
    const view = await createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW);
    expect(view).toMatchObject({
      id: 'b1',
      placeKey: ARTICLE,
      kind: 'article',
      status: 'open',
      prove: null,
      prompts: [
        { text: 'best crm', tracked: true },
        { text: 'crm for teams', tracked: false },
      ],
    });
    const insert = h.clientQuery.mock.calls.find(([sql]) => String(sql).startsWith('INSERT'))!;
    expect(String(h.clientQuery.mock.calls[0][0])).toContain('pg_advisory_xact_lock');
    expect(String(h.clientQuery.mock.calls[0][0])).toContain("'ai-brief:'");
    expect(insert[1]).toContain(DOMAIN);
  });

  it('fills the writer input from the gap row and the citing answers', async () => {
    s.place = gapRow({ answers: 9, prompt_ids: [P1, P2], example_urls: ['https://e.example/x'] });
    s.citations = [
      { run_id: 'r1', engine: 'perplexity', host: 'a.example', excerpt: 'x'.repeat(600) },
      { run_id: 'r2', engine: 'chatgpt', host: 'a.example', excerpt: 'second' },
      { run_id: 'r3', engine: 'chatgpt', host: 'a.example', excerpt: null },
      { run_id: 'r4', engine: 'chatgpt', host: 'a.example', excerpt: 'third' },
      { run_id: 'r5', engine: 'chatgpt', host: 'a.example', excerpt: 'fourth' },
    ];
    await createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW);
    expect(h.writeBrief).toHaveBeenCalledWith(LLM, {
      kind: 'article',
      place: { placeKey: ARTICLE, title: 'Best CRM', exampleUrls: ['https://e.example/x'] },
      prompts: ['best crm', 'crm for teams'],
      answerExcerpts: ['x'.repeat(600), 'second', 'third'],
      engines: ['chatgpt', 'perplexity'],
      answerCount: 9,
      brandNames: ['Acme'],
      siteInputs: {
        hostname: 'mysite.example',
        displayName: 'My Site',
        pages: [{ url: 'https://mysite.example/', excerpt: 'text' }],
      },
      pageText: 'The page lists tools.',
    });
    expect(h.fetchPage).toHaveBeenCalledWith(ARTICLE);
    // No Search Console, so no network call beyond the page.
    expect(h.collectSetupInputs).toHaveBeenCalledWith('user-1', DOMAIN, {
      useSearchConsole: false,
    });
  });

  it('sends the pages of the site without a query string or a fragment', async () => {
    h.collectSetupInputs.mockResolvedValue({
      hostname: 'mysite.example',
      displayName: 'My Site',
      pages: [
        { url: 'https://mysite.example/pricing?token=SECRET#frag', excerpt: 'prices' },
        { url: 'not a url', excerpt: 'odd' },
      ],
      queries: ['secret query'],
      topCountry: 'BG',
    });
    await createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW);
    const { siteInputs } = h.writeBrief.mock.calls[0][1];
    expect(siteInputs.pages).toEqual([
      { url: 'https://mysite.example/pricing', excerpt: 'prices' },
      { url: '', excerpt: 'odd' },
    ]);
    expect(JSON.stringify(h.writeBrief.mock.calls[0][1])).not.toContain('SECRET');
  });

  it('a platform brief has no page text and reads the citing answers by the platform host', async () => {
    s.place = gapRow({ place_key: 'host:reddit.com', kind: 'platform', title: null });
    s.citations = [
      { run_id: 'r1', engine: 'chatgpt', host: 'www.reddit.com', excerpt: 'on reddit' },
      { run_id: 'r2', engine: 'chatgpt', host: 'old.reddit.com', excerpt: 'again' },
      // medium.com subdomains are not the platform; a foreign host is not either.
      { run_id: 'r3', engine: 'gemini', host: 'evilreddit.com', excerpt: 'other' },
    ];
    await createBrief('user-1', DOMAIN, 'host:reddit.com', LLM, NOW);
    expect(h.fetchPage).not.toHaveBeenCalled();
    const input = h.writeBrief.mock.calls[0][1];
    expect(input.pageText).toBeNull();
    expect(input.engines).toEqual(['chatgpt']);
    expect(input.answerExcerpts).toEqual(['on reddit', 'again']);
  });

  it('a page that cannot be read still gives a brief', async () => {
    h.fetchPage.mockResolvedValue({ status: null, text: null });
    await createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW);
    expect(h.writeBrief.mock.calls[0][1].pageText).toBeNull();
  });

  it('refuses a place that is not in the list: NOT_IN_LIST', async () => {
    s.place = null;
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('NOT_IN_LIST');
    expect(h.writeBrief).not.toHaveBeenCalled();
  });

  it('refuses when no list is built: NOT_IN_LIST', async () => {
    s.build = null;
    s.place = null;
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('NOT_IN_LIST');
  });

  it('refuses a place with an open or done brief: OPEN_BRIEF', async () => {
    s.live = true;
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('OPEN_BRIEF');
    expect(h.writeBrief).not.toHaveBeenCalled();
  });

  it('refuses after 4 briefs this month: LIMIT, before the model call', async () => {
    s.created = Array.from({ length: 4 }, () => new Date('2026-12-02T00:00:00Z'));
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('LIMIT');
    expect(h.writeBrief).not.toHaveBeenCalled();
    expect(h.collectSetupInputs).not.toHaveBeenCalled();
  });

  it('checks the list before the open brief and the open brief before the limit', async () => {
    s.place = null;
    s.live = true;
    s.created = Array.from({ length: 4 }, () => new Date('2026-12-02T00:00:00Z'));
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('NOT_IN_LIST');
    s.place = gapRow();
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('OPEN_BRIEF');
    s.live = false;
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('LIMIT');
  });

  it('a second brief of the site while one is written is BUSY, and the flag is cleared after', async () => {
    let release: (value: unknown) => void = () => {};
    h.writeBrief.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    const first = createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW);
    await vi.waitFor(() => expect(h.writeBrief).toHaveBeenCalledTimes(1));
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('BUSY');
    // Another site is not blocked.
    h.writeBrief.mockResolvedValueOnce(CONTENT);
    await createBrief('user-2', 'domain-2', ARTICLE, LLM, NOW);
    release(CONTENT);
    await first;
    await createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW);
    expect(h.writeBrief).toHaveBeenCalledTimes(3);
  });

  it('a failed write does not count and inserts nothing', async () => {
    h.writeBrief.mockRejectedValueOnce(new BriefWriteError(['invalid_shape']));
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('WRITE_FAILED');
    expect(h.clientQuery).not.toHaveBeenCalled();
    expect(s.created).toHaveLength(0);
    // The flag is clear: the next try is not BUSY.
    expect(await createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW)).toMatchObject({ id: 'b1' });
  });

  it('a request error of the model is also WRITE_FAILED, and the log holds the label only', async () => {
    const err = Object.assign(new Error(`failed for ${ARTICLE} The page lists tools.`), {
      name: 'APIConnectionError',
    });
    h.writeBrief.mockRejectedValueOnce(err);
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('WRITE_FAILED');
    expect(h.clientQuery).not.toHaveBeenCalled();
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain('[ai-gaps] a brief of domain domain-1 failed: APIConnectionError');
    expect(logged).not.toContain('a.example');
    expect(logged).not.toContain('page lists');
  });

  it('the limit is checked again in the transaction: LIMIT, nothing inserted', async () => {
    h.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('count(*)')) return { rows: [{ used: 4 }] };
      return { rows: [] };
    });
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('LIMIT');
    expect(h.clientQuery.mock.calls.some(([sql]) => String(sql).startsWith('INSERT'))).toBe(false);
  });

  it('a brief that took the place while the model wrote is OPEN_BRIEF', async () => {
    h.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('count(*)')) return { rows: [{ used: 0 }] };
      return { rows: [], rowCount: 0 };
    });
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('OPEN_BRIEF');
  });
});

describe('a self-hosted copy', () => {
  const MANY = 30;
  beforeEach(() => {
    vi.stubEnv('SELF_HOSTED', '1');
    s.created = Array.from({ length: MANY }, () => new Date('2026-12-02T00:00:00Z'));
  });

  it('has no monthly limit for plans', async () => {
    expect(await briefsLeft(DOMAIN, NOW)).toBeNull();
    expect(await getGapList(DOMAIN, NOW)).toMatchObject({ briefsLeft: null });
    expect(await createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW)).toMatchObject({ id: 'b1' });
  });

  it('still makes one plan for a place', async () => {
    s.live = true;
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('OPEN_BRIEF');
  });

  it.each(['0', 'true', ''])('the cloud keeps the limit (SELF_HOSTED=%j)', async (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    expect(await briefsLeft(DOMAIN, NOW)).toBe(0);
    expect(await code(createBrief('user-1', DOMAIN, ARTICLE, LLM, NOW))).toBe('LIMIT');
  });
});

describe('getGapList', () => {
  it('an empty list before the first build', async () => {
    s.build = null;
    expect(await getGapList(DOMAIN, NOW)).toEqual({
      weekStart: null,
      builtAt: null,
      places: [],
      briefsLeft: 4,
      monthLabel: 'December',
      briefs: [],
    });
  });

  it('lists the briefs of the site, also those of places that left the list', async () => {
    s.summaries = [
      {
        id: 'b-done',
        place_key: 'host:reddit.com',
        kind: 'platform',
        title: null,
        status: 'done',
        created_at: new Date('2026-12-10T08:00:00Z'),
        done_at: new Date('2026-12-12T08:00:00Z'),
      },
      {
        id: 'b-closed',
        place_key: 'https://old.example/post',
        kind: 'article',
        title: 'Old post',
        status: 'closed',
        created_at: new Date('2026-11-01T08:00:00Z'),
        done_at: new Date('2026-11-02T08:00:00Z'),
      },
    ];
    const list = await getGapList(DOMAIN, NOW);
    expect(list.briefs).toEqual([
      {
        id: 'b-done',
        placeKey: 'host:reddit.com',
        kind: 'platform',
        title: null,
        host: 'reddit.com',
        status: 'done',
        createdAt: '2026-12-10T08:00:00.000Z',
        doneAt: '2026-12-12T08:00:00.000Z',
      },
      {
        id: 'b-closed',
        placeKey: 'https://old.example/post',
        kind: 'article',
        title: 'Old post',
        host: 'old.example',
        status: 'closed',
        createdAt: '2026-11-01T08:00:00.000Z',
        doneAt: '2026-11-02T08:00:00.000Z',
      },
    ]);
    // The query is for this domain, without dismissed briefs, newest first, at most 20.
    const call = h.query.mock.calls.find(([sql]) => String(sql).includes("'closed')"))!;
    expect(call[1]).toEqual([DOMAIN]);
    expect(String(call[0])).toMatch(/ORDER BY created_at DESC/);
    expect(String(call[0])).toMatch(/LIMIT 20/);
    expect(String(call[0])).not.toMatch(/dismissed/);
  });

  it('gives each example link its title, or null when the link has none', async () => {
    const [v1, v2, v3] = [1, 2, 3].map((n) => `https://www.youtube.com/watch?v=${n}`);
    s.place = gapRow({
      place_key: 'host:youtube.com',
      kind: 'platform',
      title: null,
      example_urls: [v1, v2, v3],
    });
    s.labels = { [v1]: 'How to edit a video', [v2]: '  ' };
    const [place] = (await getGapList(DOMAIN, NOW)).places;
    expect(place.examples).toEqual([
      { url: v1, title: 'How to edit a video' },
      { url: v2, title: null },
      { url: v3, title: null },
    ]);
    expect(place).not.toHaveProperty('exampleUrls');
  });

  it('gives a listen thread its note and its post facts, and other kinds null', async () => {
    const url = 'https://www.reddit.com/r/crm/comments/aaa/';
    s.place = gapRow({
      place_key: url,
      kind: 'listen_thread',
      example_urls: [url],
      note: 'Asks which CRM to use',
    });
    s.listenPosts = [
      {
        url,
        source: 'reddit',
        community: 'r/crm',
        posted_at: new Date('2026-12-16T08:00:00Z'),
      },
    ];
    const [place] = (await getGapList(DOMAIN, NOW)).places;
    expect(place.note).toBe('Asks which CRM to use');
    expect(place.listen).toEqual({
      source: 'reddit',
      community: 'r/crm',
      postedAt: '2026-12-16T08:00:00.000Z',
    });
    const call = h.query.mock.calls.find(([sql]) => String(sql).includes('ai_listen_posts'))!;
    expect(call[1]).toEqual([DOMAIN, '2026-12-14', [url]]);
  });

  it('a 3b place has note null and listen null, and the listen table is not read', async () => {
    const [place] = (await getGapList(DOMAIN, NOW)).places;
    expect(place.note).toBeNull();
    expect(place.listen).toBeNull();
    for (const [sql] of h.query.mock.calls) expect(String(sql)).not.toMatch(/ai_listen_posts/);
  });

  it('reads no link titles when no place has examples', async () => {
    const list = await getGapList(DOMAIN, NOW);
    expect(list.places[0].examples).toEqual([]);
    for (const [sql] of h.query.mock.calls) expect(String(sql)).not.toMatch(/ai_source_urls/);
  });

  it('the month label is the current UTC month, also on the last day', async () => {
    s.build = null;
    expect((await getGapList(DOMAIN, new Date('2026-12-31T23:30:00Z'))).monthLabel).toBe(
      'December',
    );
  });

  it('never reads the shared place table', async () => {
    await getGapList(DOMAIN, NOW);
    for (const [sql] of h.query.mock.calls) {
      expect(String(sql)).not.toMatch(/ai_gap_places/);
    }
  });
});

describe('markDone and dismiss', () => {
  const open = (over: Record<string, unknown> = {}) => (s.brief = briefRow(over));

  it('an article needs no URL, and a URL must be http or https', async () => {
    open();
    expect(await markDone(DOMAIN, 'b1', null, NOW)).toMatchObject({ id: 'b1' });
    expect(await code(markDone(DOMAIN, 'b1', 'ftp://a.example/x', NOW))).toBe('URL_INVALID');
    expect(await code(markDone(DOMAIN, 'b1', 'javascript:alert(1)', NOW))).toBe('URL_INVALID');
    expect(await code(markDone(DOMAIN, 'b1', 'not a url', NOW))).toBe('URL_INVALID');
    expect(await code(markDone(DOMAIN, 'b1', 'https://u:p@a.example/x', NOW))).toBe('URL_INVALID');
    expect(await markDone(DOMAIN, 'b1', 'https://a.example/x', NOW)).toMatchObject({ id: 'b1' });
  });

  it('a platform brief needs a URL on the platform host', async () => {
    open({ kind: 'platform', place_key: 'host:reddit.com' });
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('URL_REQUIRED');
    expect(await code(markDone(DOMAIN, 'b1', 'https://x.com/post', NOW))).toBe('URL_WRONG_HOST');
    expect(await code(markDone(DOMAIN, 'b1', 'https://evilreddit.com/x', NOW))).toBe(
      'URL_WRONG_HOST',
    );
    expect(await markDone(DOMAIN, 'b1', 'https://www.reddit.com/r/crm/x', NOW)).toMatchObject({
      id: 'b1',
    });
  });

  it('a platform brief on a URL key: the page is fetched and Done needs a URL on the same host', async () => {
    s.place = gapRow({ place_key: 'https://forum.example/thread/1', kind: 'platform' });
    await createBrief('user-1', DOMAIN, 'https://forum.example/thread/1', LLM, NOW);
    expect(h.fetchPage).toHaveBeenCalledWith('https://forum.example/thread/1');
    expect(h.writeBrief.mock.calls[0][1].pageText).toBe('The page lists tools.');

    open({ kind: 'platform', place_key: 'https://forum.example/thread/1' });
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('URL_REQUIRED');
    expect(await code(markDone(DOMAIN, 'b1', 'https://other.example/post', NOW))).toBe(
      'URL_WRONG_HOST',
    );
    expect(await code(markDone(DOMAIN, 'b1', 'https://notforum.example/post', NOW))).toBe(
      'URL_WRONG_HOST',
    );
    expect(await code(markDone(DOMAIN, 'b1', 'ftp://forum.example/post', NOW))).toBe('URL_INVALID');
    expect(await markDone(DOMAIN, 'b1', 'https://www.forum.example/post', NOW)).toMatchObject({
      id: 'b1',
    });
    expect(await markDone(DOMAIN, 'b1', 'https://sub.forum.example/post', NOW)).toMatchObject({
      id: 'b1',
    });
  });

  it('the platform rule follows the key, not the kind', async () => {
    open({ kind: 'article', place_key: 'host:reddit.com' });
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('URL_REQUIRED');
  });

  it('an own-site brief needs a URL on the site host or its subdomain', async () => {
    open({ kind: 'own_site', place_key: 'https://other.example/crm' });
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('URL_REQUIRED');
    expect(await code(markDone(DOMAIN, 'b1', 'https://other.example/new', NOW))).toBe(
      'URL_WRONG_HOST',
    );
    expect(await code(markDone(DOMAIN, 'b1', 'https://notmysite.example/new', NOW))).toBe(
      'URL_WRONG_HOST',
    );
    expect(await markDone(DOMAIN, 'b1', 'https://blog.mysite.example/new', NOW)).toMatchObject({
      id: 'b1',
    });
    expect(await markDone(DOMAIN, 'b1', 'https://mysite.example/new', NOW)).toMatchObject({
      id: 'b1',
    });
  });

  it('a done brief cannot be done again, and a dismissed one cannot be done', async () => {
    open({ status: 'done' });
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('NOT_OPEN');
    expect(await code(dismiss(DOMAIN, 'b1', NOW))).toBe('NOT_OPEN');
    open({ status: 'dismissed' });
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('NOT_OPEN');
  });

  it('a lost race on the update is NOT_OPEN', async () => {
    open();
    h.query.mockImplementation(async (sql: string, params: unknown[]) =>
      sql.startsWith('UPDATE ai_briefs') ? { rows: [], rowCount: 0 } : fakePool(sql, params),
    );
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('NOT_OPEN');
    expect(await code(dismiss(DOMAIN, 'b1', NOW))).toBe('NOT_OPEN');
  });

  it('a brief of another domain is NOT_FOUND', async () => {
    s.brief = null;
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('NOT_FOUND');
    expect(await code(dismiss(DOMAIN, 'b1', NOW))).toBe('NOT_FOUND');
  });

  it('dismiss closes an open brief', async () => {
    open();
    expect(await dismiss(DOMAIN, 'b1', NOW)).toMatchObject({ id: 'b1' });
    const update = h.query.mock.calls.find(([sql]) => String(sql).startsWith('UPDATE'))!;
    expect(String(update[0])).toContain("'dismissed'");
  });
});

describe('Listen kinds', () => {
  const open = (over: Record<string, unknown> = {}) => (s.brief = briefRow(over));
  const THREAD = 'https://www.reddit.com/r/saas/comments/1abc2d/';

  it('a Reddit reply needs the link of a comment in the thread of the card', async () => {
    open({ kind: 'listen_thread', place_key: THREAD });
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('URL_REQUIRED');
    expect(await code(markDone(DOMAIN, 'b1', 'https://reddit.com/r/saas/s/AbCd', NOW))).toBe(
      'URL_WRONG_THREAD',
    );
    expect(
      await code(
        markDone(DOMAIN, 'b1', 'https://www.reddit.com/r/saas/comments/9zzz/t/kx9z1/', NOW),
      ),
    ).toBe('URL_WRONG_THREAD');
    expect(await code(markDone(DOMAIN, 'b1', THREAD, NOW))).toBe('URL_WRONG_THREAD');
    expect(
      await code(
        markDone(DOMAIN, 'b1', 'https://example.com/r/saas/comments/1abc2d/t/kx9z1/', NOW),
      ),
    ).toBe('URL_WRONG_THREAD');
    expect(await code(markDone(DOMAIN, 'b1', 'ftp://reddit.com/x', NOW))).toBe('URL_INVALID');
    expect(
      await markDone(DOMAIN, 'b1', 'https://www.reddit.com/r/saas/comments/1abc2d/t/kx9z1/', NOW),
    ).toMatchObject({ id: 'b1' });
  });

  it('an X reply needs a status link, and not the post of the card', async () => {
    open({ kind: 'listen_thread', place_key: 'https://x.com/acme/status/100' });
    expect(await code(markDone(DOMAIN, 'b1', 'https://x.com/acme', NOW))).toBe('URL_WRONG_THREAD');
    expect(await code(markDone(DOMAIN, 'b1', 'https://x.com/acme/status/100', NOW))).toBe(
      'URL_WRONG_THREAD',
    );
    expect(await markDone(DOMAIN, 'b1', 'https://x.com/me/status/555', NOW)).toMatchObject({
      id: 'b1',
    });
  });

  it('a topic plan needs a URL on the site, as an own-site plan does', async () => {
    open({ kind: 'listen_topic', place_key: 'topic:2026-12-14:1' });
    expect(await code(markDone(DOMAIN, 'b1', null, NOW))).toBe('URL_REQUIRED');
    expect(await code(markDone(DOMAIN, 'b1', 'https://other.example/new', NOW))).toBe(
      'URL_WRONG_HOST',
    );
    expect(await markDone(DOMAIN, 'b1', 'https://mysite.example/new', NOW)).toMatchObject({
      id: 'b1',
    });
  });

  it('getGapList gives a topic row no url and no host', async () => {
    s.place = gapRow({
      place_key: 'topic:2026-12-14:1',
      kind: 'listen_topic',
      title: 'CRM for small teams',
      example_urls: [],
      note: 'Which CRM fits 5 people?',
    });
    const [place] = (await getGapList(DOMAIN, NOW)).places;
    expect(place.url).toBeNull();
    expect(place.host).toBe('');
    expect(place.note).toBe('Which CRM fits 5 people?');
  });

  it('createBrief builds the Listen input and never fetches the thread page', async () => {
    const thread = 'https://www.reddit.com/r/saas/comments/1abc2d/';
    s.place = gapRow({
      place_key: thread,
      kind: 'listen_thread',
      example_urls: [thread],
      answers: 0,
      note: 'fit',
    });
    await createBrief('user-1', DOMAIN, thread, LLM, NOW);
    expect(h.fetchPage).not.toHaveBeenCalled();
    expect(h.writeBrief.mock.calls[0][1]).toMatchObject({
      kind: 'listen_thread',
      note: 'fit',
      siteHost: 'mysite.example',
    });
  });
});
