/**
 * The weekly jobs of Listen (phase 3d). Table ai_listen_jobs is the queue: one
 * row per site and week. createDueJobs makes the rows, claimJobs hands them to a
 * worker with a lease, releaseJob gives one back, deferJob gives one back for
 * later, finishJob ends it and expireJobs ends the ones that run too long.
 * Every function is safe with 2 callers at the same time.
 */
import type { PoolClient } from '@neondatabase/serverless';
import { pool } from '../../db';
import {
  CITED_THREADS_MAX,
  JOB_MAX_HOURS,
  LISTEN_TOPICS,
  REDDIT_POSTS_PER_TOPIC,
  THREAD_CARDS_MAX,
  X_POSTS_PER_TOPIC,
  type ListenSource,
  type Selection,
} from '../../../shared/listen';
import type { TrackingLlm } from '../aiTracking/llm';
import { hasTracking, errorLabel } from '../aiTracking/queue';
import { weekStartOf } from '../aiTracking/analysis';
import { inTransaction } from '../aiTracking/transaction';
import type { DatasetCall } from './brightdata';
import {
  COMMENTS_THREAD_CEILING,
  COMMENT_RECORDS_PER_THREAD,
  threadCommentEstimate,
} from './commentsInput';
import { listenLimits, xEnabled } from './config';
import { canSpend, lockListenSpend, recordListenSpend, type ListenCounts } from './spend';
import { makeTopics } from './topics';

/** Jobs that one call of createDueJobs makes. */
export const MAX_JOBS_PER_TICK = 3;
const LEASE_MS = 10 * 60_000;
/** A site whose job failed to be made waits this long. Lost on restart: that is safe. */
const RETRY_AFTER_MS = 60 * 60_000;
const failedUntil = new Map<string, number>();

/** For tests: forget the sites that wait for a retry. */
export function resetListenJobState(): void {
  failedUntil.clear();
}

/**
 * The estimate of each request of a job, in records (SERP: calls). Reddit: the discover by keyword
 * (9 posts for each of the 10 keywords) and the collect of the AI-cited threads. The SERP fallback
 * collect (at most 90 found threads) uses the reserve of the keyword posts, and its SERP calls use
 * the 10 Reddit SERP calls of the estimate.
 */
const REDDIT_KEYWORD_RECORDS = LISTEN_TOPICS * REDDIT_POSTS_PER_TOPIC;
const REDDIT_CITED_RECORDS = CITED_THREADS_MAX;
/** The comments of every thread card: 5 threads x 25 records (comment_limit, confirmed). */
const COMMENT_RECORDS = THREAD_CARDS_MAX * COMMENT_RECORDS_PER_THREAD;
const X_RECORDS = LISTEN_TOPICS * X_POSTS_PER_TOPIC;
/** 1 SERP call for each keyword, for each source. For Reddit it is the reserve of the fallback. */
const SERP_CALLS = LISTEN_TOPICS;

/** The estimate of one job: the Reddit posts, SERP reserve and comments, and the X part. Never zero. */
export function jobEstimate(withX: boolean): ListenCounts {
  return {
    records:
      REDDIT_KEYWORD_RECORDS + REDDIT_CITED_RECORDS + COMMENT_RECORDS + (withX ? X_RECORDS : 0),
    serp: SERP_CALLS + (withX ? SERP_CALLS : 0),
  };
}

/**
 * The estimate of one request of a job, from the same numbers as jobEstimate. Counted for a call
 * that Bright Data bills but whose records were never read. A SERP ref is 1 call. A comments ref
 * that knows its threads (`urls`) is the estimate of one thread times their number. A Reddit
 * collect by URL is the cited threads, or the found threads of the fallback.
 */
export function refEstimate(ref: Pick<SnapshotRef, 'call' | 'urls' | 'purpose'>): ListenCounts {
  switch (ref.call) {
    case 'reddit_posts_keyword':
      return { records: REDDIT_KEYWORD_RECORDS, serp: 0 };
    case 'reddit_posts_url':
      return {
        records: ref.purpose === 'fallback' ? REDDIT_KEYWORD_RECORDS : REDDIT_CITED_RECORDS,
        serp: 0,
      };
    case 'reddit_comments_url': {
      if (!ref.urls) return { records: COMMENT_RECORDS, serp: 0 };
      const perThread = threadCommentEstimate(null) ?? COMMENTS_THREAD_CEILING + 1;
      return { records: perThread * ref.urls.length, serp: 0 };
    }
    case 'x_posts_url':
      return { records: X_RECORDS, serp: 0 };
    case 'serp':
      return { records: 0, serp: 1 };
  }
}

export interface SnapshotRef {
  call: DatasetCall | 'serp';
  snapshotId: string | null;
  state: 'running' | 'ready' | 'failed' | 'stored';
  keyword?: string;
  /** A SERP ref only: the source whose links it holds. A ref without it is of X (older refs). */
  source?: ListenSource;
  /**
   * A SERP ref: the thread or status links of the keyword (normalized), so a restart does not
   * repeat the call. A comments ref and a cited ref: the threads asked for.
   */
  urls?: string[];
  /**
   * A Reddit collect by URL only: the AI-cited threads ('cited'), or the threads that the SERP
   * fallback found ('fallback'). A ref without it holds cited threads.
   */
  purpose?: 'cited' | 'fallback';
  /**
   * The keyword ref only: 'due' when the discover by keyword gave no kept post, so the SERP
   * fallback must run; 'ended' when it ran or was skipped. It runs at most once per job.
   */
  fallback?: 'due' | 'ended';
  /** The keyword ref only: when the fallback became due (ISO). Its give-up clock starts here. */
  fallbackAt?: string;
}

export interface ListenJobRow {
  domainId: string;
  hostname: string;
  weekStart: string;
  topics: string[];
  status: 'waiting' | 'collecting';
  snapshots: SnapshotRef[];
  selection: Selection | null;
  createdAt: Date;
}

// --- Create -----------------------------------------------------------------

interface DueRow {
  domain_id: string;
  hostname: string;
  plan: string | null;
  role: string;
}

/**
 * Sites that have no job of this week: active profile, verified, not archived,
 * not paused, an owner with tracking. Sites never listened to first, then the
 * one that waited longest. The owner check is in code, so the limit is applied
 * after it.
 */
export async function sitesDueForListen(
  now: Date,
  limit: number,
): Promise<{ domainId: string; hostname: string }[]> {
  const { rows } = await pool.query<DueRow>(
    `SELECT d.id AS domain_id, d.hostname, u.plan, u.role
       FROM ai_tracking_profiles p
       JOIN domains d ON d.id = p.domain_id
       JOIN users u ON u.id = d.user_id
      WHERE p.status = 'active' AND d.verification_status = 'verified' AND d.archived_at IS NULL
        AND d.paused_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM ai_listen_jobs j WHERE j.domain_id = d.id AND j.week_start = $1::date)
      ORDER BY (SELECT MAX(j.week_start) FROM ai_listen_jobs j WHERE j.domain_id = d.id) ASC NULLS FIRST,
               d.id`,
    [weekStartOf(now)],
  );
  return rows
    .filter((row) => hasTracking(row))
    .slice(0, limit)
    .map((row) => ({ domainId: row.domain_id, hostname: row.hostname }));
}

/** The active, non-branded track prompts of a site and the language of its profile. */
async function readPromptsAndLanguage(
  domainId: string,
): Promise<{ prompts: string[]; language: string | null }> {
  const [prompts, profile] = await Promise.all([
    pool.query<{ text: string }>(
      `SELECT text FROM ai_tracking_prompts
        WHERE domain_id = $1 AND kind = 'track' AND retired_at IS NULL AND branded = false
        ORDER BY created_at, id`,
      [domainId],
    ),
    pool.query<{ language: string | null }>(
      'SELECT language FROM ai_tracking_profiles WHERE domain_id = $1',
      [domainId],
    ),
  ]);
  return { prompts: prompts.rows.map((r) => r.text), language: profile.rows[0]?.language ?? null };
}

const INSERT_JOB = `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, error)
  VALUES ($1, $2::date, $3::text[], $4, $5) ON CONFLICT DO NOTHING`;

/**
 * Makes the job of this week for up to MAX_JOBS_PER_TICK due sites. A site with
 * no prompts, or one that does not fit under the cap, gets a skipped job
 * (error no_prompts or capped), so it is not looked at again this week.
 * The cap check counts the estimate of every waiting or collecting job, because
 * their spend is not in the ledger yet. Returns how many rows it inserted. A site
 * that fails is logged and left alone for an hour, so it cannot keep a slot.
 */
export async function createDueJobs(now: Date, llm: TrackingLlm | null): Promise<number> {
  const time = now.getTime();
  for (const [domainId, retryAt] of failedUntil) if (retryAt <= time) failedUntil.delete(domainId);
  // Ask for the sites that wait for a retry too, so they do not take the places of the others.
  const due = await sitesDueForListen(now, MAX_JOBS_PER_TICK + failedUntil.size);
  const sites = due.filter((site) => !failedUntil.has(site.domainId)).slice(0, MAX_JOBS_PER_TICK);
  const week = weekStartOf(now);
  const limits = listenLimits();
  const estimate = jobEstimate(xEnabled());
  let inserted = 0;
  for (const site of sites) {
    try {
      const { prompts, language } = await readPromptsAndLanguage(site.domainId);
      if (prompts.length === 0) {
        inserted += await insertJob(site.domainId, week, [], 'skipped', 'no_prompts');
        continue;
      }
      const topics = await makeTopics(llm, prompts, language);
      const rows = await inTransaction(async (client) => {
        await lockListenSpend(client);
        // A job that waits or collects has spent nothing in the ledger yet. Count the
        // estimate of each one (also those made earlier in this call), and of this job.
        const pending = await countOpenJobs(client);
        const planned: ListenCounts = {
          records: estimate.records * (pending + 1),
          serp: estimate.serp * (pending + 1),
        };
        const fits = await canSpend(client, now, limits, planned);
        const status = fits ? 'waiting' : 'skipped';
        const { rowCount } = await client.query(INSERT_JOB, [
          site.domainId,
          week,
          topics,
          status,
          fits ? null : 'capped',
        ]);
        return rowCount ?? 0;
      });
      inserted += rows;
    } catch (err) {
      failedUntil.set(site.domainId, time + RETRY_AFTER_MS);
      console.error(`[listen] job of domain ${site.domainId} not created: ${errorLabel(err)}`);
    }
  }
  return inserted;
}

/**
 * The estimates of all the waiting and collecting jobs: their spend is not in the ledger yet.
 * Runs in the caller's transaction, after lockListenSpend.
 */
export async function openJobsReserve(client: PoolClient): Promise<ListenCounts> {
  const open = await countOpenJobs(client);
  const one = jobEstimate(xEnabled());
  return { records: one.records * open, serp: one.serp * open };
}

async function countOpenJobs(client: PoolClient): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM ai_listen_jobs WHERE status IN ('waiting', 'collecting')`,
  );
  return rows[0].n;
}

async function insertJob(
  domainId: string,
  week: string,
  topics: string[],
  status: 'skipped',
  error: string,
): Promise<number> {
  const { rowCount } = await pool.query(INSERT_JOB, [domainId, week, topics, status, error]);
  return rowCount ?? 0;
}

// --- Claim ------------------------------------------------------------------

interface ClaimedRow {
  domain_id: string;
  hostname: string;
  week_start: string;
  topics: string[];
  status: 'waiting' | 'collecting';
  snapshots: SnapshotRef[];
  selection: Selection | null;
  created_at: Date;
}

/**
 * Claims up to `limit` jobs of the status whose lease is empty or over, and
 * leases them for 10 minutes. SKIP LOCKED: a job that another worker changes now
 * is judged on the next call, so this never waits and cannot deadlock. The
 * worker calls releaseJob or finishJob when it ends its work on a job.
 */
export async function claimJobs(
  status: 'waiting' | 'collecting',
  now: Date,
  limit: number,
  opts: { runningPostRef?: boolean } = {},
): Promise<ListenJobRow[]> {
  // pollJobs asks for the jobs that still wait for a post snapshot or for the Reddit SERP fallback.
  // A job that is in its selection or comments step has neither, and must not take a slot.
  const runningFilter = opts.runningPostRef
    ? `AND EXISTS (SELECT 1 FROM jsonb_array_elements(snapshots) r
                    WHERE (r->>'call' <> 'reddit_comments_url' AND r->>'state' = 'running')
                       OR r->>'fallback' = 'due')`
    : '';
  const { rows } = await pool.query<ClaimedRow>(
    `WITH due AS (
       SELECT domain_id, week_start FROM ai_listen_jobs
        WHERE status = $1 AND (lease_until IS NULL OR lease_until < $2) ${runningFilter}
        ORDER BY created_at, domain_id
        LIMIT $3
        FOR UPDATE SKIP LOCKED
     ), leased AS (
       UPDATE ai_listen_jobs j SET lease_until = $4, attempts = j.attempts + 1
         FROM due
        WHERE j.domain_id = due.domain_id AND j.week_start = due.week_start
        RETURNING j.domain_id, j.week_start, j.topics, j.status, j.snapshots, j.selection, j.created_at
     )
     SELECT l.domain_id, d.hostname, l.week_start::text AS week_start, l.topics, l.status,
            l.snapshots, l.selection, l.created_at
       FROM leased l JOIN domains d ON d.id = l.domain_id
      ORDER BY l.created_at, l.domain_id`,
    [status, now, limit, new Date(now.getTime() + LEASE_MS)],
  );
  return rows.map((r) => ({
    domainId: r.domain_id,
    hostname: r.hostname,
    weekStart: r.week_start,
    topics: r.topics,
    status: r.status,
    snapshots: r.snapshots,
    selection: r.selection,
    createdAt: r.created_at,
  }));
}

/** Gives a claimed job back: the lease is empty, so the next claim can take it. */
export async function releaseJob(domainId: string, weekStart: string): Promise<void> {
  await pool.query(
    'UPDATE ai_listen_jobs SET lease_until = NULL WHERE domain_id = $1 AND week_start = $2::date',
    [domainId, weekStart],
  );
}

/**
 * Gives a claimed job back for later: the lease ends in `minutes`. A step uses it for a job that
 * made no progress this tick or threw, so the job steps aside and cannot hold a slot each tick.
 */
export async function deferJob(
  domainId: string,
  weekStart: string,
  now: Date,
  minutes = 5,
): Promise<void> {
  await pool.query(
    `UPDATE ai_listen_jobs SET lease_until = $3
      WHERE domain_id = $1 AND week_start = $2::date AND status IN ('waiting', 'collecting')`,
    [domainId, weekStart, new Date(now.getTime() + minutes * 60_000)],
  );
}

/** Ends a job. `counts` and `selection` replace the stored value when given. */
export async function finishJob(
  domainId: string,
  weekStart: string,
  status: 'done' | 'failed' | 'skipped',
  patch: { error?: string; counts?: object; selection?: object },
): Promise<void> {
  await pool.query(
    `UPDATE ai_listen_jobs
        SET status = $3, error = $4, counts = COALESCE($5::jsonb, counts),
            selection = COALESCE($6::jsonb, selection), lease_until = NULL, done_at = NOW()
      WHERE domain_id = $1 AND week_start = $2::date`,
    [
      domainId,
      weekStart,
      status,
      patch.error ?? null,
      patch.counts === undefined ? null : JSON.stringify(patch.counts),
      patch.selection === undefined ? null : JSON.stringify(patch.selection),
    ],
  );
}

/**
 * Ends the waiting and collecting jobs that are older than JOB_MAX_HOURS. Returns how many. A job
 * in its comments step (it has a selection) ends `done` with error timeout_comments: its cards
 * work without comments. Any other job fails with error timeout. Bright Data bills a request that still runs, so the estimate of each running ref goes in the
 * ledger, in the same transaction.
 */
export async function expireJobs(now: Date): Promise<number> {
  return inTransaction(async (client) => {
    const { rows } = await client.query<{ snapshots: SnapshotRef[] | null }>(
      `UPDATE ai_listen_jobs
          SET status = CASE WHEN selection IS NULL THEN 'failed' ELSE 'done' END,
              error = CASE WHEN selection IS NULL THEN 'timeout' ELSE 'timeout_comments' END,
              lease_until = NULL, done_at = $1
        WHERE status IN ('waiting', 'collecting') AND created_at < $2
        RETURNING snapshots`,
      [now, new Date(now.getTime() - JOB_MAX_HOURS * 3_600_000)],
    );
    const spend: ListenCounts = { records: 0, serp: 0 };
    for (const ref of rows.flatMap((r) => r.snapshots ?? [])) {
      if (ref.state !== 'running' || !ref.snapshotId) continue;
      const one = refEstimate(ref);
      spend.records += one.records;
      spend.serp += one.serp;
    }
    if (spend.records > 0 || spend.serp > 0) await recordListenSpend(client, now, spend);
    return rows.length;
  });
}
