/**
 * Prove for a reply (phase 3d): is the reply still live? One Bright Data scrape for each check.
 * It never throws: a check that cannot run gives `live: null`, which is "unreadable" in the view.
 * It never starts a call when Listen is paused or the monthly cap is reached.
 */
import { pool } from '../../db';
import { redditCommentId, xStatusKey, redditThreadKey } from '../../../shared/listen';
import { errorLabel } from '../aiTracking/queue';
import { inTransaction } from '../aiTracking/transaction';
import type { BrightData, DatasetCall } from './brightdata';
import { parseRedditComments, parseXPosts } from './brightdataRecords';
import { classify, recordCount } from './collect';
import { COMMENTS_DAYS_BACK, COMMENTS_INPUT_LIMITS } from './comments';
import { createBrightData } from './brightdata';
import { listenLimits, listenState } from './config';
import { listenPaused } from './pause';
import { listenLevel, listenUsedUsd, recordListenSpend } from './spend';

export interface ReplyCheck {
  live: boolean | null;
  score: number | null;
}

const UNKNOWN: ReplyCheck = { live: null, score: null };

/**
 * The one place that shapes the input of a reply check. UNCONFIRMED until the live probe of Task
 * 11: the comments dataset takes the URL of the reply comment itself, with the size limits of
 * comments.ts. A wrong field name is ignored by Bright Data, and the result is then read as
 * "unreadable" or "gone" by the id of the comment, so the check never invents a live reply.
 */
function replyCheckCall(resultUrl: string): {
  dataset: DatasetCall;
  inputs: Record<string, unknown>[];
} | null {
  if (redditThreadKey(resultUrl) && redditCommentId(resultUrl)) {
    return {
      dataset: 'reddit_comments_url',
      inputs: [{ url: resultUrl, days_back: COMMENTS_DAYS_BACK, ...COMMENTS_INPUT_LIMITS }],
    };
  }
  if (xStatusKey(resultUrl)) return { dataset: 'x_posts_url', inputs: [{ url: resultUrl }] };
  return null;
}

/** True when the cap is reached. A spend that cannot be read counts as reached: the guard never fails open. */
async function capReached(now: Date): Promise<boolean> {
  try {
    const limits = listenLimits();
    const client = await pool.connect();
    try {
      return listenLevel(await listenUsedUsd(client, now, limits), limits) === 'capped';
    } finally {
      client.release();
    }
  } catch {
    return true;
  }
}

/** Counts the records that the call returned, and at least 1: a call that succeeded was not free. */
async function countSpend(raw: unknown, now: Date): Promise<void> {
  try {
    const records = Math.max(1, recordCount(raw));
    await inTransaction((client) => recordListenSpend(client, now, { records, serp: 0 }));
  } catch (err) {
    console.error(`[listen] the spend of a reply check was not recorded: ${errorLabel(err)}`);
  }
}

const REMOVED_TEXT = new Set(['[removed]', '[deleted]']);

/**
 * True when a record of the answer is the reply comment and its text says removed or deleted.
 * The comment parser drops such records, so this reads the raw records for that one case.
 * UNCONFIRMED until the Task 11 probe: the field names `url`, `comment` and `text` and the
 * "[removed]" and "[deleted]" texts are those of the comments dataset docs.
 */
function replyCameBackRemoved(raw: unknown, id: string | null): boolean {
  if (id === null) return false;
  const list = Array.isArray(raw) ? raw : (raw as { data?: unknown } | null)?.data;
  if (!Array.isArray(list)) return false;
  return list.some((item) => {
    const r = item as { url?: unknown; comment?: unknown; text?: unknown } | null;
    if (!r || typeof r.url !== 'string' || redditCommentId(r.url) !== id) return false;
    const text = typeof r.comment === 'string' ? r.comment : r.text;
    return typeof text === 'string' && REMOVED_TEXT.has(text.trim().toLowerCase());
  });
}

/**
 * A Reddit reply is live when its comment id returns in the records. It is removed only when that
 * id returns with the text "[removed]" or "[deleted]". Any other answer is unknown: records
 * without the id can come from the limits of the input (a long thread), so they never say "gone".
 */
function readReddit(raw: unknown, resultUrl: string): ReplyCheck {
  const id = redditCommentId(resultUrl);
  const mine = parseRedditComments(raw).find(
    (c) => c.url !== null && redditCommentId(c.url) === id,
  );
  if (mine) return { live: true, score: scoreOf(mine.score) };
  return replyCameBackRemoved(raw, id) ? { live: false, score: null } : UNKNOWN;
}

function readX(raw: unknown, resultUrl: string): ReplyCheck {
  const records = parseXPosts(raw);
  if (records.length === 0) return UNKNOWN;
  const key = xStatusKey(resultUrl);
  const mine = records.find((p) => xStatusKey(p.url) === key);
  return mine ? { live: true, score: scoreOf(mine.score) } : { live: false, score: null };
}

const scoreOf = (score: number | null): number | null =>
  score === null ? null : Math.trunc(score);

/**
 * Is the reply at `resultUrl` live? One `scrape` call: `reddit_comments_url` for a Reddit reply
 * (find its comment id in the records), `x_posts_url` for a post on X. Reddit: gone only when the
 * id returns as removed or deleted, else unknown. X: records without the post mean gone. No
 * records, an error, a pause or the cap: unknown.
 */
export async function checkReply(
  bd: BrightData,
  resultUrl: string,
  now: Date = new Date(),
): Promise<ReplyCheck> {
  const call = replyCheckCall(resultUrl);
  if (!call || listenPaused(now) || (await capReached(now))) return UNKNOWN;
  let raw: unknown;
  try {
    raw = await bd.scrape(call.dataset, call.inputs);
  } catch (err) {
    try {
      // A bad key or no credits pauses Listen, as in every other step.
      if ((await classify(err, now)) === 'other') {
        console.error(`[listen] a reply check failed: ${errorLabel(err)}`);
      }
    } catch {
      console.error(`[listen] a reply check failed: ${errorLabel(err)}`);
    }
    return UNKNOWN;
  }
  await countSpend(raw, now);
  return call.dataset === 'x_posts_url' ? readX(raw, resultUrl) : readReddit(raw, resultUrl);
}

/** The check that Prove runs. Without a result URL or without a configured Listen it makes no call. */
export async function proveReply(
  resultUrl: string | null,
  now: Date = new Date(),
): Promise<ReplyCheck> {
  if (!resultUrl || listenState() !== 'enabled') return UNKNOWN;
  const bd = createBrightData();
  return bd ? checkReply(bd, resultUrl, now) : UNKNOWN;
}
