/**
 * Prove for a reply (phase 3d): is the reply still live? One Bright Data scrape for each check.
 * It never throws: a check that cannot run gives `live: null`, which is "unreadable" in the view.
 * It never starts a call when Listen is paused or the estimate of the call does not fit the cap.
 */
import { pool } from '../../db';
import { redditCommentId, xStatusKey, redditThreadKey } from '../../../shared/listen';
import { errorLabel } from '../aiTracking/queue';
import { VendorError } from '../aiTracking/vendors/types';
import { inTransaction } from '../aiTracking/transaction';
import type { BrightData } from './brightdata';
import { isUnparseable } from './brightdata';
import { parseRedditComments, parseXPosts } from './brightdataRecords';
import { classify, recordCount } from './collect';
import { replyCheckCall, type ThreadStat } from './commentsInput';
import { createBrightData } from './brightdata';
import { listenLimits, listenState } from './config';
import { listenPaused } from './pause';
import { canSpend, lockListenSpend, recordListenSpend } from './spend';

export interface ReplyCheck {
  live: boolean | null;
  score: number | null;
}

const UNKNOWN: ReplyCheck = { live: null, score: null };

/** The stored post of the thread of a Reddit reply, the newest week first. Null when none is stored. */
async function threadStatOf(resultUrl: string): Promise<ThreadStat | null> {
  const key = redditThreadKey(resultUrl);
  if (!key) return null;
  const { rows } = await pool.query<{ comments: number | null; posted_at: Date | null }>(
    `SELECT comments, posted_at FROM ai_listen_posts WHERE url = $1
      ORDER BY week_start DESC LIMIT 1`,
    [key],
  );
  return rows[0] ? { comments: rows[0].comments, postedAt: rows[0].posted_at } : null;
}

/**
 * True when the estimate fits under the monthly cap. The spend lock is taken first (R5). A spend
 * that cannot be read does not fit: the guard never fails open.
 */
async function estimateFits(records: number, now: Date): Promise<boolean> {
  try {
    return await inTransaction(async (client) => {
      await lockListenSpend(client);
      return canSpend(client, now, listenLimits(), { records, serp: 0 });
    });
  } catch {
    return false;
  }
}

/** Adds records to the ledger. A ledger error is logged: the check result still counts. */
async function countRecords(records: number, now: Date): Promise<void> {
  try {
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

/** The numeric status id of a post on X (the last part of its key), else null. */
function xStatusId(url: string): string | null {
  const key = xStatusKey(url);
  return key ? key.slice(key.lastIndexOf('/') + 1) : null;
}

/**
 * An X reply is live when a record with its status id returns. The handle is not compared: a user
 * can change it. Any other answer is unknown, never removed.
 * UNCONFIRMED until the probe: the X dataset has no known signal for a deleted post. Until one is
 * confirmed, an X reply is never "removed".
 */
function readX(raw: unknown, resultUrl: string): ReplyCheck {
  const id = xStatusId(resultUrl);
  const mine = parseXPosts(raw).find((p) => id !== null && xStatusId(p.url) === id);
  return mine ? { live: true, score: scoreOf(mine.score) } : UNKNOWN;
}

const scoreOf = (score: number | null): number | null =>
  score === null ? null : Math.trunc(score);

/**
 * Is the reply at `resultUrl` live? One `scrape` call: `reddit_comments_url` for a Reddit reply
 * (find its comment id in the records), `x_posts_url` for a post on X. Reddit: gone only when the
 * id returns as removed or deleted, else unknown. X: live by the status id, else unknown. No
 * records, an error, a pause, a thread over the ceiling or an estimate over the cap: unknown.
 * The spend check takes the lock and the estimate of the call (R5). A billed failure counts the
 * estimate in the ledger.
 */
export async function checkReply(
  bd: BrightData,
  resultUrl: string,
  now: Date = new Date(),
): Promise<ReplyCheck> {
  if (listenPaused(now)) return UNKNOWN;
  let call: ReturnType<typeof replyCheckCall>;
  try {
    call = replyCheckCall(resultUrl, await threadStatOf(resultUrl), now);
  } catch (err) {
    console.error(`[listen] a reply check failed: ${errorLabel(err)}`);
    return UNKNOWN;
  }
  if (!call || !(await estimateFits(call.estimate, now))) return UNKNOWN;
  let raw: unknown;
  try {
    raw = await bd.scrape(call.dataset, call.inputs);
  } catch (err) {
    // A 202, a timeout or an answer that cannot be read is billed: count the estimate.
    const billed = (err instanceof VendorError && err.kind === 'unavailable') || isUnparseable(err);
    if (billed) await countRecords(call.estimate, now);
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
  // A call that succeeded was not free: at least 1 record.
  await countRecords(Math.max(1, recordCount(raw)), now);
  return call.dataset === 'x_posts_url' ? readX(raw, resultUrl) : readReddit(raw, resultUrl);
}

/** True when Listen can run a reply check now: it is enabled and not paused. */
export function replyCheckReady(now: Date = new Date()): boolean {
  return listenState() === 'enabled' && !listenPaused(now);
}

/**
 * The check that Prove runs. Null while Listen is not enabled or paused: the check is skipped, so
 * nothing is stored and the week's check is not used. Without a result URL: unknown, no call.
 */
export async function proveReply(
  resultUrl: string | null,
  now: Date = new Date(),
): Promise<ReplyCheck | null> {
  if (!replyCheckReady(now)) return null;
  if (!resultUrl) return UNKNOWN;
  const bd = createBrightData();
  return bd ? checkReply(bd, resultUrl, now) : UNKNOWN;
}
