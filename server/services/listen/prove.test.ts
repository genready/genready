import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VendorError } from '../aiTracking/vendors/types';
import type { BrightData } from './brightdata';

const h = vi.hoisted(() => ({
  connect: vi.fn(),
  used: vi.fn(),
  record: vi.fn(),
  classify: vi.fn(),
  paused: vi.fn(),
}));
vi.mock('../../db', () => ({ pool: { connect: h.connect } }));
vi.mock('../aiTracking/transaction', () => ({
  inTransaction: async (fn: (client: unknown) => Promise<unknown>) => fn({}),
}));
vi.mock('./spend', async (original) => ({
  ...(await original<typeof import('./spend')>()),
  listenUsedUsd: h.used,
  recordListenSpend: h.record,
}));
vi.mock('./collect', async (original) => ({
  ...(await original<typeof import('./collect')>()),
  classify: h.classify,
}));
vi.mock('./pause', () => ({ listenPaused: h.paused }));

import { checkReply } from './prove';

const NOW = new Date('2026-12-20T10:00:00Z');
const REDDIT = 'https://www.reddit.com/r/saas/comments/1abc2d/t/kx9z1/';
const X = 'https://x.com/me/status/555';

function bdWith(scrape: BrightData['scrape']): BrightData {
  return { scrape } as unknown as BrightData;
}

beforeEach(() => {
  h.connect.mockReset().mockResolvedValue({ release: vi.fn() });
  h.used.mockReset().mockResolvedValue(1);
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
    h.used.mockResolvedValue(1000);
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    h.used.mockResolvedValue(1);
    h.paused.mockReturnValue(true);
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(scrape).not.toHaveBeenCalled();
  });

  it('skips the call when the spend cannot be read', async () => {
    const scrape = vi.fn();
    h.used.mockRejectedValue(new Error('bad sum'));
    expect(await checkReply(bdWith(scrape), REDDIT, NOW)).toEqual({ live: null, score: null });
    expect(scrape).not.toHaveBeenCalled();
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
