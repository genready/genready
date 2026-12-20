/**
 * The last steps of a weekly Listen job (phase 3d). finishCollectedJobs picks the cards when the
 * posts are stored, then reads the top comments of the picked Reddit threads, then ends the job.
 * It owns the comments snapshot ref (R3): trigger, progress, download, store.
 * Every claimed job is released when the step ends its work on it.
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
import type { BrightData } from './brightdata';
import { parseRedditComments } from './brightdataRecords';
import { classify, cut, lockedState, markFailed, recordCount, withState } from './collect';
import {
  MAX_JOBS_PER_TICK,
  claimJobs,
  finishJob,
  releaseJob,
  type ListenJobRow,
  type SnapshotRef,
} from './jobs';
import { listenLimits } from './config';
import { listenPaused } from './pause';
import { selectForJob } from './select';
import { canSpend, lockListenSpend, recordListenSpend } from './spend';

/** AI cites old threads, so the comments request looks far back. */
export const COMMENTS_DAYS_BACK = 3650;
/**
 * The size limits of one comments input: comments per thread, and no replies of replies.
 * UNCONFIRMED: the field names and values wait for the live probe of Task 11. A wrong name is
 * ignored by Bright Data, so the spend check below is the guard that does not depend on them.
 */
export const COMMENTS_INPUT_LIMITS = { comment_limit: 25, load_all_replies: false } as const;
/** The estimate of the spend check, in records for each thread. */
const COMMENT_RECORDS_PER_THREAD = 25;
/**
 * Jobs that one tick looks at. Most are not ready and cost nothing, so the number is larger than
 * MAX_JOBS_PER_TICK, and a job that waits for its posts cannot block a ready one behind it.
 */
const CLAIM_LIMIT = 30;

/** The calls whose refs hold posts. A SERP ref that was given up is `failed`, so it counts as done. */
function postRefsDone(refs: readonly SnapshotRef[]): boolean {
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

/** True when the estimate of the comments of these threads fits under the monthly cap. */
async function commentsFit(threads: number, now: Date): Promise<boolean> {
  return inTransaction(async (client) => {
    await lockListenSpend(client);
    return canSpend(client, now, listenLimits(), {
      records: Math.max(1, threads) * COMMENT_RECORDS_PER_THREAD,
      serp: 0,
    });
  });
}

/** Stores a ref (and counts) of the comments step. */
async function addCommentsRef(
  job: ListenJobRow,
  ref: SnapshotRef,
  counts: Record<string, boolean> = {},
): Promise<void> {
  await pool.query(
    `UPDATE ai_listen_jobs SET snapshots = snapshots || $3::jsonb, counts = counts || $4::jsonb
      WHERE domain_id = $1 AND week_start = $2::date`,
    [job.domainId, job.weekStart, JSON.stringify([ref]), JSON.stringify(counts)],
  );
}

/**
 * Starts the one comments request of a job. The snapshot id is stored at once. Over the cap, no
 * request starts: the ref is `failed`, so the job ends with its cards and without comments.
 */
async function triggerComments(
  bd: BrightData,
  job: ListenJobRow,
  urls: string[],
  now: Date,
): Promise<void> {
  const failed: SnapshotRef = { call: 'reddit_comments_url', snapshotId: null, state: 'failed' };
  if (!(await commentsFit(urls.length, now))) {
    await addCommentsRef(job, failed, { commentsCapped: true });
    return;
  }
  let ref: SnapshotRef;
  try {
    const inputs = urls.map((url) => ({
      url,
      days_back: COMMENTS_DAYS_BACK,
      ...COMMENTS_INPUT_LIMITS,
    }));
    ref = {
      call: 'reddit_comments_url',
      snapshotId: await bd.trigger('reddit_comments_url', inputs),
      state: 'running',
    };
  } catch (err) {
    const kind = await classify(err, now);
    if (kind !== 'other') return;
    console.error(`[listen] reddit_comments_url trigger failed: ${errorLabel(err)}`);
    ref = failed;
  }
  await addCommentsRef(job, ref);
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

/** Reads the running comments snapshot of a job once. The ref stays `running` when Bright Data is busy. */
async function pollComments(
  bd: BrightData,
  job: ListenJobRow,
  ref: SnapshotRef,
  threads: string[],
  now: Date,
): Promise<void> {
  if (ref.state !== 'running' || !ref.snapshotId) return;
  try {
    const status = await bd.progress(ref.snapshotId);
    if (status === 'running') return;
    if (status === 'failed') {
      await markFailed(job, ref);
      return;
    }
    const raw = await bd.download(ref.snapshotId);
    await storeComments(job, ref, raw, threads, now);
  } catch (err) {
    const kind = await classify(err, now);
    if (kind !== 'other') return;
    console.error(`[listen] reddit_comments_url snapshot failed: ${errorLabel(err)}`);
    await markFailed(job, ref);
  }
}

/**
 * One step of the comments of a job: trigger the request when there is none, or read the running
 * snapshot. A busy vendor leaves the ref `running` for the next tick. The top comments of each
 * Reddit thread of the selection go into `ai_listen_posts.top_comments`.
 */
export async function readComments(
  bd: BrightData,
  job: ListenJobRow,
  selection: Selection,
  now: Date = new Date(),
): Promise<void> {
  const threads = redditThreadsOf(selection);
  if (threads.length === 0) return;
  const ref = commentsRef(job.snapshots);
  if (!ref) {
    await triggerComments(bd, job, threads, now);
    return;
  }
  await pollComments(bd, job, ref, threads, now);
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

/** Returns true when the job ended `done`. */
async function finishOne(
  bd: BrightData,
  llm: TrackingLlm | null,
  job: ListenJobRow,
  now: Date,
): Promise<boolean> {
  let selection = job.selection;
  if (!selection) {
    selection = await selectForJob(llm, job, now);
    if (!(await storeSelection(job, selection))) return false;
  }
  const threads = redditThreadsOf(selection);
  if (threads.length > 0 && !listenPaused(now)) {
    await readComments(bd, { ...job, selection }, selection, now);
  }
  const ref = commentsRef(await currentRefs(job));
  const waiting = threads.length > 0 && (!ref || ref.state === 'running' || ref.state === 'ready');
  if (waiting) return false;
  // A comments failure still ends the job: the cards work without comments.
  await finishJob(job.domainId, job.weekStart, 'done', {});
  return true;
}

/**
 * Finishes the `collecting` jobs whose post refs are all `stored` or `failed`: picks the cards,
 * stores the selection, reads the comments, then ends the job `done`. A job that waits for
 * Bright Data stays `collecting`. Returns how many jobs ended.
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
    try {
      if (!postRefsDone(job.snapshots) || worked >= MAX_JOBS_PER_TICK) continue;
      worked += 1;
      if (await finishOne(bd, llm, job, now)) finished += 1;
    } catch (err) {
      console.error(`[listen] finish of domain ${job.domainId} failed: ${errorLabel(err)}`);
    } finally {
      await releaseJob(job.domainId, job.weekStart);
    }
  }
  return finished;
}
