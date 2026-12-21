import { describe, expect, it } from 'vitest';
import {
  COMMENTS_INPUT_LIMITS,
  COMMENTS_LIMIT_CONFIRMED,
  COMMENTS_THREAD_CEILING,
  commentsDaysBack,
  commentsInput,
  replyCheckCall,
  threadCommentEstimate,
} from './commentsInput';

const NOW = new Date('2026-12-20T10:00:00Z');
const DAY = 86_400_000;
const THREAD = 'https://www.reddit.com/r/saas/comments/1abc2d/';
const REPLY = 'https://www.reddit.com/r/saas/comments/1abc2d/t/kx9z1/';

describe('commentsDaysBack', () => {
  it('is the days since the post plus 2, at least 7 and at most 3650', () => {
    expect(commentsDaysBack(new Date(NOW.getTime() - 30 * DAY), NOW)).toBe(32);
    expect(commentsDaysBack(new Date(NOW.getTime() - 30.5 * DAY), NOW)).toBe(33);
    expect(commentsDaysBack(new Date(NOW.getTime() - 1 * DAY), NOW)).toBe(7);
    expect(commentsDaysBack(new Date(NOW.getTime() + 3 * DAY), NOW)).toBe(7);
    expect(commentsDaysBack(new Date(NOW.getTime() - 5000 * DAY), NOW)).toBe(3650);
  });

  it('is 3650 for an unknown date', () => {
    expect(commentsDaysBack(null, NOW)).toBe(3650);
  });
});

describe('threadCommentEstimate', () => {
  it('the probe of 2026-12-21 confirmed the limit', () => {
    expect(COMMENTS_LIMIT_CONFIRMED).toBe(true);
    expect(COMMENTS_THREAD_CEILING).toBe(1000);
  });

  it('unconfirmed: the stored comment count plus 1', () => {
    expect(threadCommentEstimate(0, false)).toBe(1);
    expect(threadCommentEstimate(240, false)).toBe(241);
    expect(threadCommentEstimate(1000, false)).toBe(1001);
  });

  it('unconfirmed: a thread over the ceiling gets no request (null)', () => {
    expect(threadCommentEstimate(1001, false)).toBeNull();
  });

  it('unconfirmed: an unknown count is the worst case that still gets a request', () => {
    expect(threadCommentEstimate(null, false)).toBe(1001);
  });

  it('confirmed: 25 for each thread, whatever the count', () => {
    expect(threadCommentEstimate(5000, true)).toBe(25);
    expect(threadCommentEstimate(null, true)).toBe(25);
    expect(threadCommentEstimate(3, true)).toBe(25);
  });

  it('uses the constant by default', () => {
    expect(threadCommentEstimate(1001)).toBe(25);
  });
});

describe('commentsInput', () => {
  it('sends the URL, the days back of the post and the size limits', () => {
    expect(commentsInput(THREAD, new Date(NOW.getTime() - 10 * DAY), NOW)).toEqual({
      url: THREAD,
      days_back: 12,
      ...COMMENTS_INPUT_LIMITS,
    });
  });
});

describe('replyCheckCall', () => {
  it('Reddit: the comments dataset with the comment URL, 1 record (the probe: one comment URL gives that comment)', () => {
    const call = replyCheckCall(REPLY, { comments: 40, postedAt: null }, NOW);
    expect(call).toEqual({
      dataset: 'reddit_comments_url',
      inputs: [{ url: REPLY, days_back: 3650, ...COMMENTS_INPUT_LIMITS }],
      estimate: 1,
    });
  });

  it('Reddit: a large thread is still 1 record', () => {
    expect(replyCheckCall(REPLY, { comments: 5000, postedAt: null }, NOW)?.estimate).toBe(1);
  });

  it('X: one record', () => {
    expect(replyCheckCall('https://x.com/me/status/555', null, NOW)).toEqual({
      dataset: 'x_posts_url',
      inputs: [{ url: 'https://x.com/me/status/555' }],
      estimate: 1,
    });
  });

  it('any other URL, or a thread link without a comment id, makes no call', () => {
    expect(replyCheckCall('https://example.com/a', null, NOW)).toBeNull();
    expect(replyCheckCall(THREAD, null, NOW)).toBeNull();
  });
});
