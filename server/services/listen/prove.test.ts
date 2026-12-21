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

import {
  REPLY_CHECK_TTL_MS,
  checkReply,
  proveReply,
  replyCheckReady,
  resetReplyChecks,
} from './prove';

const NOW = new Date('2026-12-20T10:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const REDDIT = 'https://www.reddit.com/r/saas/comments/1abc2d/t/kx9z1/';
const X = 'https://x.com/me/status/555';
const POST = 'https://www.reddit.com/r/saas/comments/1abc2d/x/';
/** The cap of 50 USD in records: one more record does not fit. */
const CAP_RECORDS = 33_334;

/** A Bright Data that lives in memory. Every snapshot is ready unless `state` says otherwise. */
class FakeBd {
  triggers: { dataset: string; inputs: Record<string, unknown>[] }[] = [];
  downloads: string[] = [];
  state: 'running' | 'ready' | 'failed' = 'ready';
  records: unknown = [];
  failTrigger: unknown = null;
  failDownload: unknown = null;
  trigger = vi.fn(async (dataset: string, inputs: Record<string, unknown>[]) => {
    if (this.failTrigger) throw this.failTrigger;
    this.triggers.push({ dataset, inputs });
    return `snap-${this.triggers.length}`;
  });
  progress = vi.fn(async () => this.state);
  download = vi.fn(async (id: string) => {
    this.downloads.push(id);
    if (this.failDownload) throw this.failDownload;
    return this.records;
  });
  serp = vi.fn();
  get bd(): BrightData {
    return this as unknown as BrightData;
  }
}

/** Runs a check twice: the first call starts it, the second reads it. */
async function startAndRead(fake: FakeBd, url: string, briefId = 'b1') {
  expect(await checkReply(fake.bd, briefId, url, NOW)).toBe('started');
  return checkReply(fake.bd, briefId, url, later(2));
}

/** The stored post of the thread of REDDIT. Null: no stored post. */
let threadRow: { comments: number | null; posted_at: Date | null } | null;

beforeEach(() => {
  resetReplyChecks();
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

describe('checkReply: an async check', () => {
  it('Reddit: triggers the comments dataset (started), then reads the comment on a later tick', async () => {
    const fake = new FakeBd();
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toBe('started');
    expect(fake.triggers).toEqual([
      {
        dataset: 'reddit_comments_url',
        inputs: [expect.objectContaining({ url: REDDIT, days_back: 3650, comment_limit: 25 })],
      },
    ]);
    expect(fake.download).not.toHaveBeenCalled();
    expect(h.record).not.toHaveBeenCalled();
    fake.records = [
      { post_url: POST, url: `${POST}aaaa/`, comment: 'other', num_upvotes: 9 },
      { post_url: POST, url: `${POST}kx9z1/`, comment: 'mine', num_upvotes: 7 },
    ];
    expect(await checkReply(fake.bd, 'b1', REDDIT, later(2))).toEqual({ live: true, score: 7 });
    expect(fake.triggers).toHaveLength(1);
    expect(fake.downloads).toEqual(['snap-1']);
    expect(h.record).toHaveBeenCalledWith(expect.anything(), later(2), { records: 2, serp: 0 });
    // The check is done: the next call starts a new one.
    expect(await checkReply(fake.bd, 'b1', REDDIT, later(4))).toBe('started');
    expect(fake.triggers).toHaveLength(2);
  });

  it('is pending (no trigger, no download) while the snapshot runs, and never triggers twice', async () => {
    const fake = new FakeBd();
    fake.state = 'running';
    expect(await startAndRead(fake, REDDIT)).toBe('pending');
    expect(await checkReply(fake.bd, 'b1', REDDIT, later(4))).toBe('pending');
    expect(fake.triggers).toHaveLength(1);
    expect(fake.download).not.toHaveBeenCalled();
  });

  it('stays pending when the download is not ready (202) or Bright Data is busy', async () => {
    const fake = new FakeBd();
    h.classify.mockResolvedValue('later');
    fake.failDownload = new VendorError('unavailable', 'brightdata download not ready (202)');
    expect(await startAndRead(fake, REDDIT)).toBe('pending');
    expect(h.record).not.toHaveBeenCalled();
    fake.failDownload = null;
    fake.records = [{ post_url: POST, url: `${POST}kx9z1/`, comment: 'mine', num_upvotes: 1 }];
    expect(await checkReply(fake.bd, 'b1', REDDIT, later(4))).toEqual({ live: true, score: 1 });
    expect(fake.triggers).toHaveLength(1);
  });

  it('Reddit: records without the comment id are unknown, never removed', async () => {
    const fake = new FakeBd();
    fake.records = [{ post_url: POST, url: `${POST}aaaa/`, comment: 'other', num_upvotes: 9 }];
    expect(await startAndRead(fake, REDDIT)).toEqual({ live: null, score: null });
  });

  it('Reddit: the comment id back with "[removed]" or "[deleted]" is removed', async () => {
    for (const text of ['[removed]', '[Deleted]']) {
      resetReplyChecks();
      const fake = new FakeBd();
      fake.records = [{ post_url: POST, url: `${POST}kx9z1/`, comment: text }];
      expect(await startAndRead(fake, REDDIT)).toEqual({ live: false, score: null });
    }
  });

  it('no records at all is unknown, and a read counts at least 1 record', async () => {
    const fake = new FakeBd();
    expect(await startAndRead(fake, REDDIT)).toEqual({ live: null, score: null });
    expect(h.record).toHaveBeenCalledWith(expect.anything(), later(2), { records: 1, serp: 0 });
  });

  it('a failed snapshot is unknown and counts nothing', async () => {
    const fake = new FakeBd();
    fake.state = 'failed';
    expect(await startAndRead(fake, REDDIT)).toEqual({ live: null, score: null });
    expect(h.record).not.toHaveBeenCalled();
  });

  it('a download whose 2xx answer cannot be read is unknown and counts the estimate of 1', async () => {
    const fake = new FakeBd();
    fake.failDownload = new VendorError('other', 'brightdata download unparseable_response');
    expect(await startAndRead(fake, REDDIT)).toEqual({ live: null, score: null });
    expect(h.record).toHaveBeenCalledWith(expect.anything(), later(2), { records: 1, serp: 0 });
  });

  it('X: triggers the X dataset and is live when a record with the status id returns', async () => {
    const fake = new FakeBd();
    fake.records = [{ url: 'https://twitter.com/NewHandle/status/555', likes: 3 }];
    expect(await startAndRead(fake, X)).toEqual({ live: true, score: 3 });
    expect(fake.triggers[0]).toEqual({ dataset: 'x_posts_url', inputs: [{ url: X }] });
  });

  it('X: records without the status id are unknown, never removed', async () => {
    for (const url of ['https://x.com/me/status/999', 'https://x.com/me/status/5550']) {
      resetReplyChecks();
      const fake = new FakeBd();
      fake.records = [{ url, description: 'other' }];
      expect(await startAndRead(fake, X)).toEqual({ live: null, score: null });
    }
  });

  it('keeps one pending check for each brief', async () => {
    const fake = new FakeBd();
    fake.state = 'running';
    await checkReply(fake.bd, 'b1', REDDIT, NOW);
    await checkReply(fake.bd, 'b2', X, NOW);
    await checkReply(fake.bd, 'b1', REDDIT, later(2));
    expect(fake.triggers.map((t) => t.dataset)).toEqual(['reddit_comments_url', 'x_posts_url']);
  });

  it('a restart forgets the pending checks: one new trigger', async () => {
    const fake = new FakeBd();
    fake.state = 'running';
    await checkReply(fake.bd, 'b1', REDDIT, NOW);
    resetReplyChecks();
    expect(await checkReply(fake.bd, 'b1', REDDIT, later(2))).toBe('started');
    expect(fake.triggers).toHaveLength(2);
  });

  it('after 1 hour a pending check is given up: its estimate is counted and a new one starts', async () => {
    const fake = new FakeBd();
    fake.state = 'running';
    await checkReply(fake.bd, 'b1', REDDIT, NOW);
    const after = new Date(NOW.getTime() + REPLY_CHECK_TTL_MS + 60_000);
    expect(await checkReply(fake.bd, 'b1', REDDIT, after)).toBe('started');
    expect(fake.triggers).toHaveLength(2);
    expect(h.record).toHaveBeenCalledWith(expect.anything(), after, { records: 1, serp: 0 });
  });

  it('sweeps every check older than 1 hour on each call, so a closed brief leaves no entry', async () => {
    const fake = new FakeBd();
    fake.state = 'running';
    // Room for 1 record only: the old check of b1 holds it.
    h.monthRecords = CAP_RECORDS - 2;
    await checkReply(fake.bd, 'b1', REDDIT, NOW);
    const after = new Date(NOW.getTime() + REPLY_CHECK_TTL_MS + 60_000);
    // b1 is never asked for again (its brief closed). A check of b2 sweeps it and fits.
    expect(await checkReply(fake.bd, 'b2', X, after)).toBe('started');
    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.record).toHaveBeenCalledWith(expect.anything(), after, { records: 1, serp: 0 });
    // b1 has no entry any more: its next check starts fresh and counts nothing more.
    h.monthRecords = 0;
    expect(await checkReply(fake.bd, 'b1', REDDIT, after)).toBe('started');
    expect(h.record).toHaveBeenCalledTimes(1);
  });

  it('a trigger that Bright Data cannot take now is pending, with no entry, and is tried again', async () => {
    const fake = new FakeBd();
    h.classify.mockResolvedValue('later');
    fake.failTrigger = new VendorError('rate_limited', 'brightdata trigger rate limit (429)');
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toBe('pending');
    fake.failTrigger = null;
    expect(await checkReply(fake.bd, 'b1', REDDIT, later(2))).toBe('started');
    expect(fake.triggers).toHaveLength(1);
    expect(fake.progress).not.toHaveBeenCalled();
  });

  it('a trigger whose 2xx answer cannot be read is unknown and counts the estimate of the call', async () => {
    const fake = new FakeBd();
    fake.failTrigger = new VendorError('other', 'brightdata trigger unparseable_response');
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.record).toHaveBeenCalledWith(expect.anything(), NOW, { records: 1, serp: 0 });
  });

  it('a trigger that fails for good is unknown and counts nothing', async () => {
    const fake = new FakeBd();
    fake.failTrigger = new VendorError('other', 'brightdata trigger returned HTTP 400');
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toEqual({ live: null, score: null });
    fake.failTrigger = new Error('boom');
    h.classify.mockRejectedValue(new Error('boom'));
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(h.record).not.toHaveBeenCalled();
  });

  it('takes the spend lock and checks the estimate of 1 record plus the pending checks', async () => {
    const fake = new FakeBd();
    fake.state = 'running';
    // Room for 1 record only.
    h.monthRecords = CAP_RECORDS - 2;
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toBe('started');
    expect(h.clientQuery.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
    // The pending check of b1 holds that record: b2 does not fit.
    expect(await checkReply(fake.bd, 'b2', X, NOW)).toEqual({ live: null, score: null });
    expect(fake.triggers).toHaveLength(1);
  });

  it('makes no call at the cap, when the spend cannot be read, or while Listen is paused', async () => {
    const fake = new FakeBd();
    h.monthRecords = CAP_RECORDS;
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toEqual({ live: null, score: null });
    h.monthRecords = 0;
    h.clientQuery.mockRejectedValueOnce(new Error('bad sum'));
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toEqual({ live: null, score: null });
    h.paused.mockReturnValue(true);
    expect(await checkReply(fake.bd, 'b1', REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(fake.trigger).not.toHaveBeenCalled();
  });

  it('looks back from the date of the thread', async () => {
    const fake = new FakeBd();
    threadRow = { comments: 2, posted_at: new Date('2026-11-20T10:00:00Z') };
    await checkReply(fake.bd, 'b1', REDDIT, NOW);
    expect(fake.triggers[0].inputs[0]).toMatchObject({ url: REDDIT, days_back: 32 });
    expect(h.query.mock.calls[0][1]).toEqual(['https://www.reddit.com/r/saas/comments/1abc2d/']);
  });

  it('a URL that is neither Reddit nor X makes no call', async () => {
    const fake = new FakeBd();
    expect(await checkReply(fake.bd, 'b1', 'https://example.com/a', NOW)).toEqual({
      live: null,
      score: null,
    });
    expect(fake.trigger).not.toHaveBeenCalled();
  });
});

describe('proveReply', () => {
  it('skips (null) while Listen is not enabled or paused, so no check row is stored', async () => {
    vi.stubEnv('BRIGHTDATA_API_KEY', '');
    expect(replyCheckReady(NOW)).toBe(false);
    expect(await proveReply('b1', REDDIT, NOW)).toBeNull();
    vi.stubEnv('BRIGHTDATA_API_KEY', 'k');
    vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'zone1');
    vi.stubEnv('LISTEN_ENABLED', '1');
    vi.stubEnv('AI_TRACKING_ENABLED', '1');
    vi.stubEnv('CLORO_API_KEY', 'c');
    h.paused.mockReturnValue(true);
    expect(replyCheckReady(NOW)).toBe(false);
    expect(await proveReply('b1', REDDIT, NOW)).toBeNull();
    vi.unstubAllEnvs();
  });
});
