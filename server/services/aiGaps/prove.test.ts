import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Prove with a fake pool. The SQL of signal 2 is proven in
 * server/tests/aiGaps.db.test.ts. Here: the rules around it.
 */
const h = vi.hoisted(() => ({
  query: vi.fn(),
  fetchPage: vi.fn(),
  readPageImpressions: vi.fn(),
  proveReply: vi.fn(),
  replyCheckReady: vi.fn(),
}));
vi.mock('../../db', () => ({ pool: { query: h.query } }));
vi.mock('./pageText', () => ({ fetchPageForCheck: h.fetchPage }));
vi.mock('../searchConsole/liveData', () => ({ readPageImpressions: h.readPageImpressions }));
vi.mock('../listen/prove', () => ({
  proveReply: h.proveReply,
  replyCheckReady: h.replyCheckReady,
}));

import { checkBriefs, namesBrand, readSignal2, signal1Of } from './prove';

const NOW = new Date('2026-12-18T10:00:00Z');
const TODAY = '2026-12-18';

interface Candidate {
  id: string;
  domain_id: string;
  user_id: string;
  place_key: string;
  kind: string;
  result_url: string | null;
  done_at: Date;
  last_check: string | null;
  brand_names: string[] | null;
}

const candidate = (over: Partial<Candidate> = {}): Candidate => ({
  id: 'b1',
  domain_id: 'd1',
  user_id: 'u1',
  place_key: 'https://a.example/post',
  kind: 'article',
  result_url: null,
  done_at: new Date('2026-12-10T10:00:00Z'),
  last_check: null,
  brand_names: ['GenReady'],
  ...over,
});

let candidates: Candidate[];
let inserts: unknown[][];
let closes: unknown[][];
let logged: string[];
let warned: string[];

beforeEach(() => {
  candidates = [];
  inserts = [];
  closes = [];
  logged = [];
  warned = [];
  h.query.mockReset().mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM ai_briefs b')) return { rows: candidates };
    if (sql.includes('INSERT INTO ai_brief_checks')) {
      inserts.push(params);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE ai_briefs')) {
      closes.push(params);
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`unexpected SQL: ${sql}`);
  });
  h.fetchPage.mockReset().mockResolvedValue({ status: 200, text: 'GenReady is here' });
  h.readPageImpressions.mockReset().mockResolvedValue(null);
  h.proveReply.mockReset().mockResolvedValue({ live: true, score: 12 });
  h.replyCheckReady.mockReset().mockReturnValue(true);
  vi.spyOn(console, 'error').mockImplementation((line: string) => void logged.push(line));
  vi.spyOn(console, 'warn').mockImplementation((line: string) => void warned.push(line));
});

describe('signal1Of', () => {
  const check = (named: boolean | null, httpStatus: number | null, impressions: number | null) => ({
    checkedOn: '2026-12-15',
    named,
    httpStatus,
    impressions,
  });

  it('maps each state', () => {
    expect(signal1Of('article', null)).toEqual({
      state: 'waiting',
      checkedOn: null,
      impressions: null,
      score: null,
    });
    expect(signal1Of('article', check(true, 200, null)).state).toBe('named');
    expect(signal1Of('platform', check(false, 200, null)).state).toBe('not_named');
    expect(signal1Of('own_site', check(false, 200, 40))).toEqual({
      state: 'live',
      checkedOn: '2026-12-15',
      impressions: 40,
      score: null,
    });
  });

  it('gives unreadable for a page that could not be read, such as a 403', () => {
    expect(signal1Of('article', check(null, 403, null)).state).toBe('unreadable');
    expect(signal1Of('platform', check(null, null, null)).state).toBe('unreadable');
    expect(signal1Of('own_site', check(null, 403, null)).state).toBe('unreadable');
  });

  it('calls an own-site page live at 200 without a brand match, unreadable at 404', () => {
    expect(signal1Of('own_site', check(null, 200, 5)).state).toBe('live');
    expect(signal1Of('own_site', check(null, 404, null)).state).toBe('unreadable');
  });

  it('does not call an own-site page live for a status other than 200', () => {
    expect(signal1Of('own_site', check(false, 404, null)).state).toBe('not_named');
  });
});

describe('namesBrand', () => {
  it('a brand name matches as a whole word only', () => {
    expect(namesBrand('GenReady is a tool', ['GenReady'])).toBe(true);
    expect(namesBrand('GenReadyX is a tool', ['GenReady'])).toBe(false);
    expect(namesBrand('the XGenReady tool', ['GenReady'])).toBe(false);
    expect(namesBrand('We like genready.', ['GenReady'])).toBe(true);
  });

  it('works for names that end in a symbol', () => {
    expect(namesBrand('We write C++ daily', ['C++'])).toBe(true);
    expect(namesBrand('We write C+++ daily', ['C++'])).toBe(true);
    expect(namesBrand('Call AT&T now', ['AT&T'])).toBe(true);
    expect(namesBrand('Call AT&Tx now', ['AT&T'])).toBe(false);
  });

  it('matches any of the names and ignores an empty name', () => {
    expect(namesBrand('Acme rocks', ['GenReady', 'Acme'])).toBe(true);
    expect(namesBrand('anything', ['', '  '])).toBe(false);
    expect(namesBrand('anything', [])).toBe(false);
  });
});

describe('checkBriefs', () => {
  it('checks the cited URL of an article brief and stores one row', async () => {
    candidates = [candidate()];
    expect(await checkBriefs(NOW)).toBe(1);
    expect(h.fetchPage).toHaveBeenCalledWith('https://a.example/post');
    expect(inserts).toEqual([['b1', TODAY, true, 200, null]]);
    expect(closes).toEqual([]);
    expect(warned).toEqual(['[ai-gaps] checked 1 brief(s)']);
  });

  it('stores named as null when the page has no text', async () => {
    candidates = [candidate()];
    h.fetchPage.mockResolvedValue({ status: 403, text: null });
    await checkBriefs(NOW);
    expect(inserts).toEqual([['b1', TODAY, null, 403, null]]);
  });

  it('fetches the result URL of a platform and an own-site brief, never a host key', async () => {
    candidates = [
      candidate({
        id: 'p1',
        kind: 'platform',
        place_key: 'host:reddit.com',
        result_url: 'https://reddit.com/r/x/1',
      }),
      candidate({
        id: 'p2',
        kind: 'platform',
        place_key: 'https://other.example/a',
        result_url: 'https://other.example/mine',
      }),
      candidate({
        id: 'o1',
        kind: 'own_site',
        place_key: 'https://own.example/gap',
        result_url: 'https://own.example/new',
      }),
      candidate({ id: 'x1', kind: 'platform', place_key: 'host:quora.com', result_url: null }),
    ];
    await checkBriefs(NOW);
    expect(h.fetchPage.mock.calls.map((c) => c[0])).toEqual([
      'https://reddit.com/r/x/1',
      'https://other.example/mine',
      'https://own.example/new',
    ]);
    // The brief without a URL gets a row of unknowns and no fetch.
    expect(inserts[3]).toEqual(['x1', TODAY, null, null, null]);
  });

  it('reads the Search Console impressions of an own-site page from Done to today', async () => {
    candidates = [
      candidate({
        id: 'o1',
        kind: 'own_site',
        place_key: 'https://own.example/gap',
        result_url: 'https://own.example/new',
      }),
    ];
    h.readPageImpressions.mockResolvedValue(57);
    await checkBriefs(NOW);
    expect(h.readPageImpressions).toHaveBeenCalledWith(
      'u1',
      'd1',
      'https://own.example/new',
      '2026-12-10',
      TODAY,
    );
    expect(inserts).toEqual([['o1', TODAY, true, 200, 57]]);
  });

  it('does not read Search Console for an article or a platform brief', async () => {
    candidates = [candidate()];
    await checkBriefs(NOW);
    expect(h.readPageImpressions).not.toHaveBeenCalled();
  });

  it('inserts with ON CONFLICT DO NOTHING', async () => {
    candidates = [candidate()];
    await checkBriefs(NOW);
    const sql = h.query.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO ai_brief_checks'),
    )![0];
    expect(sql).toContain('ON CONFLICT (brief_id, checked_on) DO NOTHING');
  });

  it('a brief closes 4 weeks after done, after one last check in the same pass', async () => {
    candidates = [
      // Done 28 days ago, last check 3 days ago.
      candidate({ done_at: new Date('2026-11-20T10:00:00Z'), last_check: '2026-12-15' }),
    ];
    expect(await checkBriefs(NOW)).toBe(1);
    expect(inserts).toEqual([['b1', TODAY, true, 200, null]]);
    expect(closes).toHaveLength(1);
    expect(closes[0]).toEqual(['b1', NOW]);
    expect(h.query.mock.calls.map((c) => String(c[0]).split(/\s+/)[0])).toEqual([
      'SELECT',
      'INSERT',
      'UPDATE',
    ]);
  });

  it('a brief that is not 4 weeks old stays done', async () => {
    candidates = [candidate({ done_at: new Date('2026-11-21T10:00:00Z') })];
    await checkBriefs(NOW);
    expect(closes).toEqual([]);
  });

  it('closes a brief that has a check today without a second fetch', async () => {
    candidates = [candidate({ done_at: new Date('2026-11-01T10:00:00Z'), last_check: TODAY })];
    expect(await checkBriefs(NOW)).toBe(0);
    expect(h.fetchPage).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
    expect(closes).toHaveLength(1);
    expect(warned).toEqual([]);
  });

  it('at most 10 checks per tick', async () => {
    candidates = Array.from({ length: 12 }, (_, i) => candidate({ id: `b${i}` }));
    expect(await checkBriefs(NOW)).toBe(10);
    expect(h.fetchPage).toHaveBeenCalledTimes(10);
    expect(inserts).toHaveLength(10);
    expect(warned).toEqual(['[ai-gaps] checked 10 brief(s)']);
  });

  it('asks the database for the briefs without a check in the last 7 days, oldest check first', async () => {
    await checkBriefs(NOW);
    const [sql, params] = h.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("b.status = 'done'");
    expect(sql).toMatch(/ORDER BY[^;]*NULLS FIRST/i);
    expect(params).toEqual(
      expect.arrayContaining(['2026-12-11', new Date('2026-11-20T10:00:00Z')]),
    );
  });

  it('a failure of one brief is logged with its id and the others still run', async () => {
    candidates = [candidate({ id: 'bad' }), candidate({ id: 'good' })];
    h.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM ai_briefs b')) return { rows: candidates };
      if (sql.includes('INSERT INTO ai_brief_checks')) {
        if (params[0] === 'bad')
          throw Object.assign(new Error('secret https://x.example'), { code: '57014' });
        inserts.push(params);
        return { rows: [] };
      }
      return { rows: [] };
    });
    expect(await checkBriefs(NOW)).toBe(1);
    expect(logged).toEqual(['[ai-gaps] the check of brief bad failed: 57014']);
    expect(inserts).toEqual([['good', TODAY, true, 200, null]]);
    expect(warned).toEqual(['[ai-gaps] checked 1 brief(s)']);
  });

  it('logs nothing when no brief is checked', async () => {
    expect(await checkBriefs(NOW)).toBe(0);
    expect(warned).toEqual([]);
    expect(logged).toEqual([]);
  });

  it('never logs a URL, page text or a brand name', async () => {
    candidates = [candidate()];
    await checkBriefs(NOW);
    for (const line of [...warned, ...logged]) {
      expect(line).not.toMatch(/a\.example|GenReady|here/);
    }
  });
});

describe('Listen kinds', () => {
  const check = (named: boolean | null, httpStatus: number | null, impressions: number | null) => ({
    checkedOn: '2026-12-15',
    named,
    httpStatus,
    impressions,
  });
  const REPLY = 'https://www.reddit.com/r/s/comments/a1/t/c1/';

  it('signal1Of: a reply is live with its score, removed, or unreadable', () => {
    expect(signal1Of('listen_thread', check(true, null, 12))).toEqual({
      state: 'live',
      checkedOn: '2026-12-15',
      impressions: null,
      score: 12,
    });
    expect(signal1Of('listen_thread', check(false, null, null)).state).toBe('removed');
    expect(signal1Of('listen_thread', check(null, null, null)).state).toBe('unreadable');
  });

  it('signal1Of: a topic page is live at 200, as an own-site page is', () => {
    expect(signal1Of('listen_topic', check(null, 200, 5)).state).toBe('live');
    expect(signal1Of('listen_topic', check(null, 404, null)).state).toBe('unreadable');
  });

  it('checks a reply with the Listen check: live in named, the score in impressions', async () => {
    candidates = [
      candidate({
        kind: 'listen_thread',
        place_key: 'https://www.reddit.com/r/s/comments/a1/',
        result_url: REPLY,
      }),
    ];
    await checkBriefs(NOW);
    expect(h.proveReply).toHaveBeenCalledWith('b1', REPLY, NOW);
    expect(h.fetchPage).not.toHaveBeenCalled();
    expect(inserts).toEqual([['b1', TODAY, true, null, 12]]);
  });

  it('a reply check that cannot run stores unknowns', async () => {
    h.proveReply.mockResolvedValue({ live: null, score: null });
    candidates = [
      candidate({
        kind: 'listen_thread',
        place_key: 'https://www.reddit.com/r/s/comments/a1/',
        result_url: REPLY,
      }),
    ];
    await checkBriefs(NOW);
    expect(inserts).toEqual([['b1', TODAY, null, null, null]]);
  });

  it('a reply check that Listen skips stores no row, so the week is not used', async () => {
    h.proveReply.mockResolvedValue(null);
    candidates = [
      candidate({
        kind: 'listen_thread',
        place_key: 'https://www.reddit.com/r/s/comments/a1/',
        result_url: REPLY,
      }),
    ];
    expect(await checkBriefs(NOW)).toBe(0);
    expect(inserts).toEqual([]);
  });

  it('a skipped reply of 4 weeks is still closed', async () => {
    h.proveReply.mockResolvedValue(null);
    candidates = [
      candidate({
        kind: 'listen_thread',
        place_key: 'https://www.reddit.com/r/s/comments/a1/',
        result_url: REPLY,
        done_at: new Date('2026-11-01T10:00:00Z'),
      }),
    ];
    await checkBriefs(NOW);
    expect(inserts).toEqual([]);
    expect(closes).toHaveLength(1);
  });

  const replyBrief = (over: Partial<Candidate> = {}) =>
    candidate({
      kind: 'listen_thread',
      place_key: 'https://www.reddit.com/r/s/comments/a1/',
      result_url: REPLY,
      ...over,
    });

  it('a pending reply check stores no row, so the next tick of the same day picks it again', async () => {
    h.proveReply.mockResolvedValue('pending');
    candidates = [replyBrief()];
    expect(await checkBriefs(NOW)).toBe(0);
    expect(inserts).toEqual([]);
    expect(closes).toEqual([]);
  });

  it('a pending reply of 4 weeks waits for its last check; a day later it is closed anyway', async () => {
    h.proveReply.mockResolvedValue('pending');
    candidates = [replyBrief({ done_at: new Date(NOW.getTime() - 28 * 86_400_000 - 3_600_000) })];
    await checkBriefs(NOW);
    expect(closes).toEqual([]);
    candidates = [replyBrief({ done_at: new Date(NOW.getTime() - 29 * 86_400_000 - 3_600_000) })];
    await checkBriefs(NOW);
    expect(closes).toHaveLength(1);
  });

  it('a started reply check counts toward the 10 checks of a tick', async () => {
    h.proveReply.mockResolvedValue('started');
    candidates = Array.from({ length: 12 }, (_, i) => replyBrief({ id: `b${i}` }));
    expect(await checkBriefs(NOW)).toBe(0);
    expect(h.proveReply).toHaveBeenCalledTimes(10);
    expect(inserts).toEqual([]);
  });

  it('reply checks that only read progress take no slot: an article check still runs', async () => {
    h.proveReply.mockResolvedValue('pending');
    candidates = [
      ...Array.from({ length: 12 }, (_, i) => replyBrief({ id: `r${i}` })),
      candidate({ id: 'art' }),
    ];
    expect(await checkBriefs(NOW)).toBe(1);
    expect(h.proveReply).toHaveBeenCalledTimes(12);
    expect(h.fetchPage).toHaveBeenCalledTimes(1);
    expect(inserts.map((row) => row[0])).toEqual(['art']);
  });

  it('a started reply of 4 weeks also waits for its last check', async () => {
    h.proveReply.mockResolvedValue('started');
    candidates = [replyBrief({ done_at: new Date(NOW.getTime() - 28 * 86_400_000 - 3_600_000) })];
    await checkBriefs(NOW);
    expect(closes).toEqual([]);
  });

  it('asks for reply briefs only when Listen can check them, or when they are due to close', async () => {
    await checkBriefs(NOW);
    expect(h.query.mock.calls[0][1][2]).toBe(true);
    h.replyCheckReady.mockReturnValue(false);
    await checkBriefs(NOW);
    const [sql, params] = h.query.mock.calls.at(-1) as [string, unknown[]];
    expect(params[2]).toBe(false);
    expect(sql).toMatch(/\$3::boolean OR b\.kind <> 'listen_thread' OR b\.done_at <= \$2/);
  });

  it('a topic page goes the own-site way: fetch and Search Console impressions', async () => {
    candidates = [
      candidate({
        kind: 'listen_topic',
        place_key: 'topic:2026-12-14:1',
        result_url: 'https://own.example/new',
      }),
    ];
    h.readPageImpressions.mockResolvedValue(9);
    await checkBriefs(NOW);
    expect(h.fetchPage).toHaveBeenCalledWith('https://own.example/new');
    expect(h.readPageImpressions).toHaveBeenCalled();
    expect(inserts[0][4]).toBe(9);
    expect(h.proveReply).not.toHaveBeenCalled();
  });
});

describe('readSignal2 for Listen kinds', () => {
  const ZERO = {
    before_answers: 0,
    before_mentioned: 0,
    before_cited: 0,
    after_answers: 0,
    after_mentioned: 0,
    after_cited: 0,
  };

  it('counts the answers since Done that cite the thread, by thread key', async () => {
    const thread = 'https://www.reddit.com/r/saas/comments/1abc2d/';
    h.query.mockReset().mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT DISTINCT r.id AS run_id')) {
        return {
          rows: [
            {
              run_id: 'r1',
              host: 'reddit.com',
              url: 'https://www.reddit.com/r/SaaS/comments/1abc2d/which_crm/',
            },
            {
              run_id: 'r1',
              host: 'reddit.com',
              url: 'https://reddit.com/r/saas/comments/1abc2d/which_crm/kx9z1/',
            },
            {
              run_id: 'r2',
              host: 'reddit.com',
              url: 'https://www.reddit.com/r/saas/comments/1abc2d99/other/',
            },
            {
              run_id: 'r3',
              host: 'reddit.com',
              url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/',
            },
          ],
        };
      }
      return { rows: [ZERO] };
    });
    const doneAt = new Date('2026-12-10T10:00:00Z');
    const out = await readSignal2(
      'd1',
      { promptIds: ['p1'], placeKey: thread, kind: 'listen_thread', doneAt },
      NOW,
    );
    expect(out.placeNamesYou).toBe(2);
  });

  it('a topic plan has no placeNamesYou, as an own-site plan', async () => {
    h.query.mockReset().mockResolvedValue({ rows: [ZERO] });
    const doneAt = new Date('2026-12-10T10:00:00Z');
    const out = await readSignal2(
      'd1',
      { promptIds: ['p1'], placeKey: 'topic:2026-12-14:1', kind: 'listen_topic', doneAt },
      NOW,
    );
    expect(out.placeNamesYou).toBeNull();
  });
});
