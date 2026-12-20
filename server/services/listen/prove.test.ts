import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VendorError } from '../aiTracking/vendors/types';
import type { BrightData } from './brightdata';

const h = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  /** Records in the month ledger: 1.5 USD per 1000 records, cap 50 USD. */
  monthRecords: 0,
  record: vi.fn(),
  classify: vi.fn(),
  paused: vi.fn(),
}));
vi.mock('../../db', () => ({ pool: { query: h.query } }));
vi.mock('../aiTracking/transaction', () => ({
  inTransaction: async (fn: (client: unknown) => Promise<unknown>) => fn({ query: h.clientQuery }),
}));
vi.mock('./spend', async (original) => ({
  ...(await original<typeof import('./spend')>()),
  recordListenSpend: h.record,
}));
vi.mock('./collect', async (original) => ({
  ...(await original<typeof import('./collect')>()),
  classify: h.classify,
}));
vi.mock('./pause', () => ({ listenPaused: h.paused }));

import { checkReply, proveReply, replyCheckReady } from './prove';

const NOW = new Date('2026-12-20T10:00:00Z');
const REDDIT = 'https://www.reddit.com/r/saas/comments/1abc2d/t/kx9z1/';
const X = 'https://x.com/me/status/555';

function bdWith(scrape: BrightData['scrape']): BrightData {
  return { scrape } as unknown as BrightData;
}

/** The stored post of the thread of REDDIT. Null: no stored post. */
let threadRow: { comments: number | null; posted_at: Date | null } | null;

beforeEach(() => {
  threadRow = { comments: 40, posted_at: null };
  h.monthRecords = 0;
  h.query.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes('FROM ai_listen_posts')) return { rows: threadRow ? [threadRow] : [] };
    throw new Error(`unexpected SQL: ${sql}`);
  });
  h.clientQuery.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes('ai_spend_daily')) {
      return { rows: [{ kind: 'listen', credits: String(h.monthRecords) }] };
    }
    return { rows: [] };
  });
  h.record.mockReset().mockResolvedValue(undefined);
  h.classify.mockReset().mockResolvedValue('other');
  h.paused.mockReset().mockReturnValue(false);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('checkReply', () => {
  it('Reddit: finds the comment in the records, gives its score and counts the records', async () => {
    const scrape = vi.fn().mockResolvedValue([
      {
        post_url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/',
        url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/aaaa/',
        comment: 'other',
        num_upvotes: 9,
      },
      {
        post_url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/',
        url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/kx9z1/',
        comment: 'mine',
        num_upvotes: 7,
      },
    ]);
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: true, score: 7 });
    expect(scrape).toHaveBeenCalledTimes(1);
    expect(scrape.mock.calls[0][0]).toBe('reddit_comments_url');
    expect(scrape.mock.calls[0][1][0]).toMatchObject({ url: REDDIT });
    expect(h.record).toHaveBeenCalledWith(expect.anything(), NOW, { records: 2, serp: 0 });
  });

  it('Reddit: records without the comment id are unknown, never removed', async () => {
    const scrape = vi.fn().mockResolvedValue([
      {
        post_url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/',
        url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/aaaa/',
        comment: 'other',
        num_upvotes: 9,
      },
    ]);
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
  });

  it('Reddit: the comment id back with "[removed]" or "[deleted]" is removed', async () => {
    for (const text of ['[removed]', '[Deleted]']) {
      const scrape = vi.fn().mockResolvedValue([
        {
          post_url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/',
          url: 'https://www.reddit.com/r/saas/comments/1abc2d/x/kx9z1/',
          comment: text,
        },
      ]);
      expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: false, score: null });
    }
  });

  it('no records at all is unknown, and a successful call counts at least 1 record', async () => {
    const scrape = vi.fn().mockResolvedValue([]);
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(h.record).toHaveBeenCalledWith(expect.anything(), NOW, { records: 1, serp: 0 });
  });

  it('X: live when a record with the status key returns', async () => {
    const scrape = vi
      .fn()
      .mockResolvedValue([
        { url: 'https://twitter.com/me/status/555', description: 'hi', likes: 3 },
      ]);
    expect(await checkReply(bdWith(scrape), X, NOW)).toEqual({ live: true, score: 3 });
    expect(scrape.mock.calls[0][0]).toBe('x_posts_url');
    expect(scrape.mock.calls[0][1]).toEqual([{ url: X }]);
  });

  it('a failing scrape gives live null and never throws', async () => {
    const scrape = vi
      .fn()
      .mockRejectedValue(new VendorError('other', 'brightdata scrape returned HTTP 400'));
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(h.record).not.toHaveBeenCalled();
    const scrape2 = vi.fn().mockRejectedValue(new Error('boom'));
    expect(await checkReply(bdWith(scrape2), REDDIT, NOW)).toEqual({ live: null, score: null });
  });

  it('skips the call when the cap is reached or Listen is paused', async () => {
    const scrape = vi.fn();
    h.monthRecords = 40_000;
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    h.monthRecords = 0;
    h.paused.mockReturnValue(true);
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(scrape).not.toHaveBeenCalled();
  });

  it('skips the call when the spend cannot be read', async () => {
    const scrape = vi.fn();
    h.clientQuery.mockRejectedValue(new Error('bad sum'));
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(scrape).not.toHaveBeenCalled();
  });

  it('takes the spend lock and checks the estimate of the thread, not only the level', async () => {
    const scrape = vi.fn().mockResolvedValue([]);
    // 49 USD used: the level is "high", not "capped". 901 records (1.35 USD) do not fit.
    h.monthRecords = 32_667;
    threadRow = { comments: 900, posted_at: null };
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(scrape).not.toHaveBeenCalled();
    expect(h.clientQuery.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
    // A small thread fits.
    threadRow = { comments: 3, posted_at: null };
    await checkReply(bdWith(scrape), REDDIT, NOW);
    expect(scrape).toHaveBeenCalledTimes(1);
  });

  it('makes no call for a thread over the ceiling of 1000 comments', async () => {
    const scrape = vi.fn();
    threadRow = { comments: 1001, posted_at: null };
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(scrape).not.toHaveBeenCalled();
  });

  it('looks back from the date of the thread', async () => {
    const scrape = vi.fn().mockResolvedValue([]);
    threadRow = { comments: 2, posted_at: new Date('2026-11-20T10:00:00Z') };
    await checkReply(bdWith(scrape), REDDIT, NOW);
    expect(scrape.mock.calls[0][1][0]).toMatchObject({ url: REDDIT, days_back: 32 });
    expect(h.query.mock.calls[0][1]).toEqual(['https://www.reddit.com/r/saas/comments/1abc2d/']);
  });

  it('a thread that is not stored is estimated at the ceiling and still checked', async () => {
    const scrape = vi.fn().mockResolvedValue([]);
    threadRow = null;
    await checkReply(bdWith(scrape), REDDIT, NOW);
    expect(scrape.mock.calls[0][1][0]).toMatchObject({ days_back: 3650 });
  });

  it('a scrape that is not ready (202) or unavailable still counts its estimate', async () => {
    h.classify.mockResolvedValue('later');
    const notReady = vi
      .fn()
      .mockRejectedValue(new VendorError('unavailable', 'brightdata scrape not ready (202)'));
    expect(await checkReply(bdWith(notReady), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(h.record).toHaveBeenCalledWith(expect.anything(), NOW, { records: 41, serp: 0 });
    h.record.mockClear();
    expect(await checkReply(bdWith(notReady), X, NOW)).toEqual({ live: null, score: null });
    expect(h.record).toHaveBeenCalledWith(expect.anything(), NOW, { records: 1, serp: 0 });
  });

  it('a 2xx answer that cannot be parsed still counts its estimate', async () => {
    const bad = vi
      .fn()
      .mockRejectedValue(new VendorError('other', 'brightdata scrape unparseable_response'));
    expect(await checkReply(bdWith(bad), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(h.record).toHaveBeenCalledWith(expect.anything(), NOW, { records: 41, serp: 0 });
  });

  it('a rejected key or a rate limit counts nothing', async () => {
    for (const kind of ['auth', 'rate_limited'] as const) {
      const scrape = vi.fn().mockRejectedValue(new VendorError(kind, `brightdata scrape ${kind}`));
      await checkReply(bdWith(scrape), REDDIT, NOW);
    }
    expect(h.record).not.toHaveBeenCalled();
  });

  it('X: compares the status id, not the handle', async () => {
    const scrape = vi
      .fn()
      .mockResolvedValue([{ url: 'https://x.com/NewHandle/status/555', likes: 2 }]);
    expect(await checkReply(bdWith(scrape), X, NOW)).toEqual({ live: true, score: 2 });
  });

  it('X: records without the status id are unknown, never removed', async () => {
    const scrape = vi
      .fn()
      .mockResolvedValue([{ url: 'https://x.com/me/status/999', description: 'other' }]);
    expect(await checkReply(bdWith(scrape), X, NOW)).toEqual({ live: null, score: null });
  });

  it('X: a record of another post with the same handle is unknown, not removed', async () => {
    const scrape = vi.fn().mockResolvedValue([{ url: 'https://x.com/me/status/5550' }]);
    expect(await checkReply(bdWith(scrape), X, NOW)).toEqual({ live: null, score: null });
  });

  it('a URL that is neither Reddit nor X makes no call', async () => {
    const scrape = vi.fn();
    expect(await checkReply(bdWith(scrape), 'https://example.com/a', NOW)).toEqual({
      live: null,
      score: null,
    });
    expect(scrape).not.toHaveBeenCalled();
  });
});

describe('proveReply', () => {
  it('skips (null) while Listen is not enabled or paused, so no check row is stored', async () => {
    vi.stubEnv('BRIGHTDATA_API_KEY', '');
    expect(replyCheckReady(NOW)).toBe(false);
    expect(await proveReply(REDDIT, NOW)).toBeNull();
    vi.stubEnv('BRIGHTDATA_API_KEY', 'k');
    vi.stubEnv('LISTEN_ENABLED', '1');
    vi.stubEnv('AI_TRACKING_ENABLED', '1');
    vi.stubEnv('CLORO_API_KEY', 'c');
    h.paused.mockReturnValue(true);
    expect(replyCheckReady(NOW)).toBe(false);
    expect(await proveReply(REDDIT, NOW)).toBeNull();
    vi.unstubAllEnvs();
  });
});
