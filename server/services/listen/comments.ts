/**
 * The last steps of a weekly Listen job (phase 3d). finishCollectedJobs picks the cards when the
 * posts are stored, then reads the top comments of the picked Reddit threads, then ends the job.
 * It owns the comments snapshot ref (R3): trigger, progress, download, store.
 * Every claimed job is given back when the step ends its work on it: released when the tick moved
 * it on, else deferred for 5 minutes (deferJob), so a stuck job cannot hold a slot each tick.
 */
import { pool } from '../../db';
import {
  COMMENT_CHARS,
  TOP_COMMENTS,
  redditThreadKey,
  type Selection,
} from '../../../shared/listen';
import type { TrackingLlm } from '../aiTracking/llm';
import { errorLabel } from '../aiTracking/queue';
import { inTransaction } from '../aiTracking/transaction';
import { isUnparseable, type BrightData } from './brightdata';
import { parseRedditComments } from './brightdataRecords';
import { commentsInput, threadCommentEstimate, type ThreadStat } from './commentsInput';
import { cut, giveBack, lockedState, markFailed, recordCount, withState } from './collect';
import {
  MAX_JOBS_PER_TICK,
  claimJobs,
  finishJob,
  refEstimate,
  type ListenJobRow,
  type SnapshotRef,
} from './jobs';
import { listenLimits } from './config';
import { classify } from './jobRefs';
import { listenPaused } from './pause';
import { selectForJob } from './select';
import { canSpend, lockListenSpend, recordListenSpend } from './spend';

// The input and the estimate live in commentsInput.ts, which has no database, for the probe.
export { COMMENTS_INPUT_LIMITS } from './commentsInput';

/**
 * Jobs that one tick looks at. Most are not ready and cost nothing, so the number is larger than
 * MAX_JOBS_PER_TICK, and a job that waits for its posts cannot block a ready one behind it.
 */
const CLAIM_LIMIT = 30;

/**
 * The calls whose refs hold posts. A SERP ref that was given up is `failed`, so it counts as done.
 * A job whose Reddit SERP fallback is due is not done: the fallback adds refs.
 */
function postRefsDone(refs: readonly SnapshotRef[]): boolean {
  if (refs.some((r) => r.fallback === 'due')) return false;
  return refs
    .filter((r) => r.call !== 'reddit_comments_url')
    .every((r) => r.state === 'stored' || r.state === 'failed');
}

const commentsRef = (refs: readonly SnapshotRef[]) =>
  refs.find((r) => r.call === 'reddit_comments_url');

/** The Reddit threads of the cards. A thread of X has no comments step. */
function redditThreadsOf(selection: Selection): string[] {
  return selection.threads.map((t) => t.url).filter((url) => redditThreadKey(url) !== null);
}

// --- Comments ---------------------------------------------------------------

/** True when the estimate fits under the monthly cap. The spend lock is taken first (R5). */
async function commentsFit(records: number, now: Date): Promise<boolean> {
  return inTransaction(async (client) => {
    await lockListenSpend(client);
    return canSpend(client, now, listenLimits(), { records: Math.max(1, records), serp: 0 });
  });
}

/** The stored comment count and date of each thread of the job. */
async function threadStats(job: ListenJobRow, urls: string[]): Promise<Map<string, ThreadStat>> {
  const { rows } = await pool.query<{
    url: string;
    comments: number | null;
    posted_at: Date | null;
  }>(
    `SELECT url, comments, posted_at FROM ai_listen_posts
      WHERE domain_id = $1 AND week_start = $2::date AND url = ANY($3::text[])`,
    [job.domainId, job.weekStart, urls],
  );
  return new Map(rows.map((r) => [r.url, { comments: r.comments, postedAt: r.posted_at }]));
}

/** Stores a ref (and counts) of the comments step. */
async function addCommentsRef(
  job: ListenJobRow,
  ref: SnapshotRef,
  counts: Record<string, boolean | number> = {},
  spend: { now: Date; records: number } | null = null,
): Promise<void> {
  // A billed request whose ref is stored `failed`: the ref and its estimate go in together.
  await inTransaction(async (client) => {
    await client.query(
      `UPDATE ai_listen_jobs SET snapshots = snapshots || $3::jsonb, counts = counts || $4::jsonb
        WHERE domain_id = $1 AND week_start = $2::date`,
      [job.domainId, job.weekStart, JSON.stringify([ref]), JSON.stringify(counts)],
    );
    if (spend) await recordListenSpend(client, spend.now, { records: spend.records, serp: 0 });
  });
}

/**
 * Starts the one comments request of a job. The snapshot id and the threads asked for are stored
 * at once. A thread that is too large gets no request. Over the cap, or with no thread left, no
 * request starts: the ref is `failed`, so the job ends with its cards and without comments.
 * Returns false when nothing changed (Bright Data is busy or Listen paused).
 */
async function triggerComments(
  bd: BrightData,
  job: ListenJobRow,
  urls: string[],
  now: Date,
): Promise<boolean> {
  const failed: SnapshotRef = { call: 'reddit_comments_url', snapshotId: null, state: 'failed' };
  const stats = await threadStats(job, urls);
  const asked: string[] = [];
  let estimate = 0;
  for (const url of urls) {
    const records = threadCommentEstimate(stats.get(url)?.comments ?? null);
    if (records === null) continue;
    asked.push(url);
    estimate += records;
  }
  const tooLarge = urls.length - asked.length;
  if (asked.length === 0) {
    await addCommentsRef(job, failed, { commentsTooLarge: tooLarge });
    return true;
  }
  if (!(await commentsFit(estimate, now))) {
    await addCommentsRef(job, failed, { commentsCapped: true });
    return true;
  }
  let ref: SnapshotRef;
  let billed = false;
  try {
    const inputs = asked.map((url) => commentsInput(url, stats.get(url)?.postedAt ?? null, now));
    ref = {
      call: 'reddit_comments_url',
      snapshotId: await bd.trigger('reddit_comments_url', inputs),
      state: 'running',
      urls: asked,
    };
  } catch (err) {
    const kind = await classify(err, now);
    if (kind !== 'other') return false;
    console.error(`[listen] reddit_comments_url trigger failed: ${errorLabel(err)}`);
    ref = failed;
    // A 2xx answer without a readable snapshot id: the request may run and is billed.
    billed = isUnparseable(err);
  }
  await addCommentsRef(
    job,
    ref,
    tooLarge > 0 ? { commentsTooLarge: tooLarge } : {},
    billed ? { now, records: estimate } : null,
  );
  return true;
}

interface StoredComment {
  text: string;
  score: number;
}

/** The top comments of each selected thread: best score first, text cut, no author. */
function topCommentsByThread(
  raw: unknown,
  threads: readonly string[],
): Map<string, StoredComment[]> {
  const wanted = new Set(threads);
  const byThread = new Map<string, { text: string; score: number | null }[]>();
  for (const c of parseRedditComments(raw)) {
    const key = redditThreadKey(c.postUrl);
    if (!key || !wanted.has(key)) continue;
    byThread.set(key, [...(byThread.get(key) ?? []), { text: c.text, score: c.score }]);
  }
  const out = new Map<string, StoredComment[]>();
  for (const thread of threads) {
    const sorted = [...(byThread.get(thread) ?? [])].sort(
      (a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity),
    );
    out.set(
      thread,
      sorted
        .slice(0, TOP_COMMENTS)
        .map((c) => ({ text: cut(c.text, COMMENT_CHARS), score: Math.trunc(c.score ?? 0) })),
    );
  }
  return out;
}

async function storeComments(
  job: ListenJobRow,
  ref: SnapshotRef,
  raw: unknown,
  threads: string[],
  now: Date,
): Promise<void> {
  const top = topCommentsByThread(raw, threads);
  await inTransaction(async (client) => {
    const state = await lockedState(client, job, ref);
    if (!state) return;
    for (const [url, comments] of top) {
      await client.query(
        `UPDATE ai_listen_posts SET top_comments = $4::jsonb
          WHERE domain_id = $1 AND week_start = $2::date AND url = $3`,
        [job.domainId, job.weekStart, url, JSON.stringify(comments)],
      );
    }
    await recordListenSpend(client, now, { records: recordCount(raw), serp: 0 });
    const refs = withState(state.refs, ref, 'stored');
    const counts = { ...state.counts, commentRecords: recordCount(raw) };
    await client.query(
      `UPDATE ai_listen_jobs SET snapshots = $3::jsonb, counts = $4::jsonb
        WHERE domain_id = $1 AND week_start = $2::date`,
      [job.domainId, job.weekStart, JSON.stringify(refs), JSON.stringify(counts)],
    );
  });
}

/**
 * Reads the running comments snapshot of a job once. The ref stays `running` when Bright Data is
 * busy. Returns false when nothing changed. The comments are stored for the threads asked for.
 */
async function pollComments(
  bd: BrightData,
  job: ListenJobRow,
  ref: SnapshotRef,
  threads: string[],
  now: Date,
): Promise<boolean> {
  if (ref.state !== 'running' || !ref.snapshotId) return false;
  try {
    const status = await bd.progress(ref.snapshotId);
    if (status === 'running') return false;
    if (status === 'failed') {
      await markFailed(job, ref);
      return true;
    }
    const raw = await bd.download(ref.snapshotId);
    await storeComments(job, ref, raw, ref.urls ?? threads, now);
    return true;
  } catch (err) {
    const kind = await classify(err, now);
    if (kind !== 'other') return false;
    console.error(`[listen] reddit_comments_url snapshot failed: ${errorLabel(err)}`);
    // An answer that cannot be read is billed: count the estimate of the ref.
    await markFailed(job, ref, isUnparseable(err) ? { now, counts: refEstimate(ref) } : null);
    return true;
  }
}

/**
 * One step of the comments of a job: trigger the request when there is none, or read the running
 * snapshot. A busy vendor leaves the ref `running` for the next tick. The top comments of each
 * Reddit thread that was asked for go into `ai_listen_posts.top_comments`. Returns false when
 * nothing changed.
 */
export async function readComments(
  bd: BrightData,
  job: ListenJobRow,
  selection: Selection,
  now: Date = new Date(),
): Promise<boolean> {
  const threads = redditThreadsOf(selection);
  if (threads.length === 0) return false;
  const ref = commentsRef(job.snapshots);
  if (!ref) return triggerComments(bd, job, threads, now);
  return pollComments(bd, job, ref, threads, now);
}

// --- Finish -----------------------------------------------------------------

const SELECTION_EMPTY: Selection = { threads: [], topics: [] };

async function currentRefs(job: ListenJobRow): Promise<SnapshotRef[]> {
  const { rows } = await pool.query<{ snapshots: SnapshotRef[] }>(
    'SELECT snapshots FROM ai_listen_jobs WHERE domain_id = $1 AND week_start = $2::date',
    [job.domainId, job.weekStart],
  );
  return rows[0]?.snapshots ?? [];
}

/** Stores the selection and its counts. False when the job is not `collecting` any more. */
async function storeSelection(job: ListenJobRow, selection: Selection): Promise<boolean> {
  const counts = {
    selectedThreads: selection.threads.length,
    selectedTopics: selection.topics.length,
  };
  const { rowCount } = await pool.query(
    `UPDATE ai_listen_jobs SET selection = $3::jsonb, counts = counts || $4::jsonb
      WHERE domain_id = $1 AND week_start = $2::date AND status = 'collecting'`,
    [job.domainId, job.weekStart, JSON.stringify(selection), JSON.stringify(counts)],
  );
  return (rowCount ?? 0) > 0;
}

/** What one tick did with a job: ended it, moved it on, or nothing. */
type FinishResult = 'done' | 'moved' | 'idle';

async function finishOne(
  bd: BrightData,
  llm: TrackingLlm | null,
  job: ListenJobRow,
  now: Date,
): Promise<FinishResult> {
  let selection = job.selection;
  let moved = false;
  if (!selection) {
    selection = await selectForJob(llm, job, now);
    if (!(await storeSelection(job, selection))) return 'moved';
    moved = true;
  }
  const threads = redditThreadsOf(selection);
  if (threads.length > 0 && !listenPaused(now)) {
    if (await readComments(bd, { ...job, selection }, selection, now)) moved = true;
  }
  const ref = commentsRef(await currentRefs(job));
  const waiting = threads.length > 0 && (!ref || ref.state === 'running' || ref.state === 'ready');
  if (waiting) return moved ? 'moved' : 'idle';
  // A comments failure still ends the job: the cards work without comments.
  await finishJob(job.domainId, job.weekStart, 'done', {});
  return 'done';
}

/**
 * Finishes the `collecting` jobs whose post refs are all `stored` or `failed`: picks the cards,
 * stores the selection, reads the comments, then ends the job `done`. A job that waits for
 * Bright Data stays `collecting`. A job that this tick did not move on, or that threw, is deferred
 * for 5 minutes, so it cannot hold a slot each tick. Returns how many jobs ended.
 */
export async function finishCollectedJobs(
  bd: BrightData,
  llm: TrackingLlm | null,
  now: Date,
): Promise<number> {
  const jobs = await claimJobs('collecting', now, CLAIM_LIMIT);
  let finished = 0;
  let worked = 0;
  for (const job of jobs) {
    let moved = true;
    try {
      if (!postRefsDone(job.snapshots) || worked >= MAX_JOBS_PER_TICK) continue;
      worked += 1;
      const result = await finishOne(bd, llm, job, now);
      if (result === 'done') finished += 1;
      moved = result !== 'idle';
    } catch (err) {
      moved = false;
      console.error(`[listen] finish of domain ${job.domainId} failed: ${errorLabel(err)}`);
    } finally {
      await giveBack(job, moved, now);
    }
  }
  return finished;
}
