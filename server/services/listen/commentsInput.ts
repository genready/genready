/**
 * The input of a Reddit comments request and its spend estimate (phase 3d). Pure: no database, so
 * the probe script can send exactly what production sends. Used by the comments step and by Prove.
 */
import { redditCommentId, redditThreadKey, xStatusKey } from '../../../shared/listen';
import type { DatasetCall } from './brightdata';

/**
 * The size limits of one comments input: comments per thread, and no replies of replies.
 * UNCONFIRMED: Bright Data ignores a field name that it does not know, so these may not limit
 * anything. The probe checks them. Until then the spend estimate does not trust them.
 */
export const COMMENTS_INPUT_LIMITS = { comment_limit: 25, load_all_replies: false } as const;

/**
 * Set to true only after the probe shows that Bright Data keeps to COMMENTS_INPUT_LIMITS. While
 * false, a thread is estimated at its stored comment count, and a very large thread gets no request.
 */
export const COMMENTS_LIMIT_CONFIRMED = false;

/** While the limit is not confirmed, a thread with more comments than this gets no request. */
export const COMMENTS_THREAD_CEILING = 1000;

/** The estimate of one thread when the limit is confirmed. */
export const COMMENT_RECORDS_PER_THREAD = 25;

/** The largest days_back. AI cites old threads, so a thread of unknown age looks this far back. */
export const COMMENTS_DAYS_BACK = 3650;
const COMMENTS_DAYS_BACK_MIN = 7;
const DAY_MS = 86_400_000;

/** What the stored post knows about a thread. */
export interface ThreadStat {
  comments: number | null;
  postedAt: Date | null;
}

/** Days since the post plus 2, at least 7 and at most 3650. An unknown date gives 3650. */
export function commentsDaysBack(postedAt: Date | null, now: Date): number {
  if (!postedAt) return COMMENTS_DAYS_BACK;
  const days = Math.ceil((now.getTime() - postedAt.getTime()) / DAY_MS) + 2;
  return Math.min(COMMENTS_DAYS_BACK, Math.max(COMMENTS_DAYS_BACK_MIN, days));
}

/**
 * The records that the comments of one thread can cost, or null when the thread gets no request.
 * Not confirmed: the stored comment count plus 1 (the worst case), null above the ceiling, and the
 * ceiling for an unknown count. Confirmed: COMMENT_RECORDS_PER_THREAD.
 */
export function threadCommentEstimate(
  comments: number | null,
  confirmed: boolean = COMMENTS_LIMIT_CONFIRMED,
): number | null {
  if (confirmed) return COMMENT_RECORDS_PER_THREAD;
  const count = comments === null ? COMMENTS_THREAD_CEILING : Math.max(0, comments);
  return count > COMMENTS_THREAD_CEILING ? null : count + 1;
}

/** One input of the comments dataset. */
export function commentsInput(
  url: string,
  postedAt: Date | null,
  now: Date,
): Record<string, unknown> {
  return { url, days_back: commentsDaysBack(postedAt, now), ...COMMENTS_INPUT_LIMITS };
}

export interface ReplyCheckCall {
  dataset: DatasetCall;
  inputs: Record<string, unknown>[];
  /** Records for the spend check. */
  estimate: number;
}

/**
 * The one place that shapes the input of a reply check. A Reddit reply: the comments dataset with
 * the URL of the reply comment, estimated with the stat of its thread (null when the thread is
 * too large). A post on X: the X dataset, 1 record. Any other URL: null.
 */
export function replyCheckCall(
  resultUrl: string,
  thread: ThreadStat | null,
  now: Date,
): ReplyCheckCall | null {
  if (redditThreadKey(resultUrl) && redditCommentId(resultUrl)) {
    const estimate = threadCommentEstimate(thread?.comments ?? null);
    if (estimate === null) return null;
    return {
      dataset: 'reddit_comments_url',
      inputs: [commentsInput(resultUrl, thread?.postedAt ?? null, now)],
      estimate,
    };
  }
  if (xStatusKey(resultUrl)) {
    return { dataset: 'x_posts_url', inputs: [{ url: resultUrl }], estimate: 1 };
  }
  return null;
}
