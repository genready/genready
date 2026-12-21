/**
 * Prove for a reply (phase 3d): is the reply still live? An async Bright Data collect for each
 * check. The first call triggers it and is `pending`. A later tick reads the snapshot (progress,
 * then download) and gives the result. The pending snapshot ids live in memory, by brief id, for 1
 * hour: a restart only costs one more trigger. The probe of 2026-12-21 found the sync scrape
 * unusable (0 records after 44 s, then a 202).
 * It never throws: a check that cannot run gives `live: null`, which is "unreadable" in the view.
 * It never starts a call when Listen is paused or the estimate of the call does not fit the cap.
 */
import { pool } from '../../db';
import { redditCommentId, xStatusKey, redditThreadKey } from '../../../shared/listen';
import { errorLabel } from '../aiTracking/queue';
import { inTransaction } from '../aiTracking/transaction';
import type { BrightData, DatasetCall } from './brightdata';
import { createBrightData, isUnparseable } from './brightdata';
import { parseRedditComments, parseXPosts } from './brightdataRecords';
import { recordCount } from './collect';
import { classify } from './jobRefs';
import { replyCheckCall, type ThreadStat } from './commentsInput';
import { listenLimits, listenState } from './config';
import { listenPaused } from './pause';
import { canSpend, lockListenSpend, recordListenSpend } from './spend';

export interface ReplyCheck {
  live: boolean | null;
  score: number | null;
}

/**
 * A check without a result yet. Prove stores no row and asks again next tick. `started`: this call
 * triggered the collect. `pending`: it only read the progress, or Bright Data was busy.
 */
export type ReplyResult = ReplyCheck | 'started' | 'pending';

/** A pending check is given up after this long, and a new one starts. */
export const REPLY_CHECK_TTL_MS = 60 * 60_000;

interface PendingCheck {
  resultUrl: string;
  dataset: DatasetCall;
  snapshotId: string;
  estimate: number;
  startedAt: number;
}

/** The pending checks by brief id. In memory: a restart forgets them and triggers once more. */
const pending = new Map<string, PendingCheck>();

/**
 * Gives up the checks older than the TTL, also those whose brief is not asked for any more (it
 * closed). Bright Data bills a collect that ran: their estimates go in the ledger.
 */
async function sweepOldChecks(now: Date): Promise<void> {
  let records = 0;
  for (const [briefId, check] of pending) {
    if (now.getTime() - check.startedAt < REPLY_CHECK_TTL_MS) continue;
    pending.delete(briefId);
    records += check.estimate;
  }
  if (records > 0) await countRecords(records, now);
}

/** For tests, and what a restart does: forget the pending checks. */
export function resetReplyChecks(): void {
  pending.clear();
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
  // A pending check is not in the ledger yet: its estimate counts too.
  let planned = records;
  for (const check of pending.values()) planned += check.estimate;
  try {
    return await inTransaction(async (client) => {
      await lockListenSpend(client);
      return canSpend(client, now, listenLimits(), { records: planned, serp: 0 });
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
 * What a check does with an error of Bright Data. A busy vendor or a pause: try again next tick
 * (`pending`). Any other error: unknown. A 2xx answer that cannot be read is billed: count it.
 */
async function onError(err: unknown, estimate: number, now: Date): Promise<'pending' | 'unknown'> {
  if (isUnparseable(err)) await countRecords(estimate, now);
  try {
    const kind = await classify(err, now);
    if (kind !== 'other') return 'pending';
  } catch {
    // Not a VendorError: logged below.
  }
  console.error(`[listen] a reply check failed: ${errorLabel(err)}`);
  return 'unknown';
}

/** Starts the collect of one check and keeps its snapshot id. */
async function startCheck(
  bd: BrightData,
  briefId: string,
  resultUrl: string,
  now: Date,
): Promise<ReplyResult> {
  let call: ReturnType<typeof replyCheckCall>;
  try {
    call = replyCheckCall(resultUrl, await threadStatOf(resultUrl), now);
  } catch (err) {
    console.error(`[listen] a reply check failed: ${errorLabel(err)}`);
    return UNKNOWN;
  }
  if (!call || !(await estimateFits(call.estimate, now))) return UNKNOWN;
  try {
    const snapshotId = await bd.trigger(call.dataset, call.inputs);
    pending.set(briefId, {
      resultUrl,
      dataset: call.dataset,
      snapshotId,
      estimate: call.estimate,
      startedAt: now.getTime(),
    });
    return 'started';
  } catch (err) {
    // A trigger that fails starts no collect. Only a 2xx answer that cannot be read is billed.
    return (await onError(err, call.estimate, now)) === 'pending' ? 'pending' : UNKNOWN;
  }
}

/** Reads a pending check: still running, or the result. The entry ends with the result. */
async function readCheck(
  bd: BrightData,
  briefId: string,
  check: PendingCheck,
  now: Date,
): Promise<ReplyResult> {
  try {
    const status = await bd.progress(check.snapshotId);
    if (status === 'running') return 'pending';
    if (status === 'failed') {
      pending.delete(briefId);
      return UNKNOWN;
    }
    const raw = await bd.download(check.snapshotId);
    pending.delete(briefId);
    // A collect that succeeded was not free: at least 1 record.
    await countRecords(Math.max(1, recordCount(raw)), now);
    return check.dataset === 'x_posts_url'
      ? readX(raw, check.resultUrl)
      : readReddit(raw, check.resultUrl);
  } catch (err) {
    if ((await onError(err, check.estimate, now)) === 'pending') return 'pending';
    pending.delete(briefId);
    return UNKNOWN;
  }
}

/**
 * Is the reply at `resultUrl` live? The first call triggers a collect (`reddit_comments_url` with
 * the comment URL for a Reddit reply, `x_posts_url` for a post on X) and returns `started`. A
 * later call reads it (`pending` while it runs). Reddit: live when its comment id returns, gone only when that id returns as
 * removed or deleted, else unknown. X: live by the status id, else unknown. A pause, an error, or
 * an estimate over the cap: unknown. A busy vendor: pending. A check pending for more than 1 hour
 * is given up (its estimate is counted, as Bright Data bills it) and a new one starts.
 */
export async function checkReply(
  bd: BrightData,
  briefId: string,
  resultUrl: string,
  now: Date = new Date(),
): Promise<ReplyResult> {
  if (listenPaused(now)) return UNKNOWN;
  await sweepOldChecks(now);
  const check = pending.get(briefId);
  if (check) {
    if (check.resultUrl === resultUrl) return readCheck(bd, briefId, check, now);
    // The reply link changed: the old collect is given up.
    pending.delete(briefId);
    await countRecords(check.estimate, now);
  }
  return startCheck(bd, briefId, resultUrl, now);
}

/** True when Listen can run a reply check now: it is enabled and not paused. */
export function replyCheckReady(now: Date = new Date()): boolean {
  return listenState() === 'enabled' && !listenPaused(now);
}

/**
 * The check that Prove runs for one brief. Null while Listen is not enabled or paused: the check
 * is skipped, so nothing is stored and the week's check is not used. `started` or `pending`: the
 * check runs, nothing is stored, and the next tick asks again. Without a result URL: unknown, no call.
 */
export async function proveReply(
  briefId: string,
  resultUrl: string | null,
  now: Date = new Date(),
): Promise<ReplyResult | null> {
  if (!replyCheckReady(now)) return null;
  if (!resultUrl) return UNKNOWN;
  const bd = createBrightData();
  return bd ? checkReply(bd, briefId, resultUrl, now) : UNKNOWN;
}
