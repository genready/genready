/**
 * Collect the posts of a weekly Listen job (phase 3d). triggerJobs starts 1 Bright Data discover by
 * keyword for the Reddit posts of all the keywords, 1 collect by URL of the AI-cited threads, and
 * the X SERP calls and collect when X is on. It stores each snapshot id and SERP result at once,
 * so a restart never repeats a call.
 * pollJobs reads the snapshots of the jobs in `collecting`, keeps the useful posts and stores them.
 * When the discover by keyword gave no kept post, pollJobs runs the SERP fallback (fallback.ts).
 * Every claimed job is given back when the step ends its work on it: released when the tick moved
 * it on, else deferred for 5 minutes (deferJob), so a stuck job cannot hold a slot each tick.
 */
import type { PoolClient } from '@neondatabase/serverless';
import { pool } from '../../db';
import {
  CITED_THREADS_MAX,
  EXCERPT_CHARS,
  LISTEN_DAYS,
  redditThreadKey,
  xStatusKey,
  type ListenSource,
} from '../../../shared/listen';
import { isOwnHost } from '../aiGaps/places';
import { errorLabel } from '../aiTracking/queue';
import { inTransaction } from '../aiTracking/transaction';
import { isUnparseable, type BrightData } from './brightdata';
import { parseRedditPosts, parseXPosts, type ListenPost } from './brightdataRecords';
import { citedRedditThreads } from './citedThreads';
import { xEnabled } from './config';
import { fallbackIsDue, runRedditFallback } from './fallback';
import { keywordInput } from './serpSources';
import {
  JobRefs,
  SERP_GIVE_UP_MS,
  classify,
  failedSnapshotCount,
  hasRef,
  isCitedRef,
  monthCapped,
  serpSource,
  serpUrls,
  siteIsActive,
  withFallbackDue,
  type TriggerOutcome,
} from './jobRefs';
import {
  MAX_JOBS_PER_TICK,
  claimJobs,
  deferJob,
  finishJob,
  refEstimate,
  releaseJob,
  type ListenJobRow,
  type SnapshotRef,
} from './jobs';
import { listenPaused } from './pause';
import { recordListenSpend, type ListenCounts } from './spend';

// The error rule lives in jobRefs.ts. comments.ts and prove.ts import it from here.
export { classify } from './jobRefs';

const DAY_MS = 86_400_000;
/** Enough to look up any thread that a post may belong to. */
const CITED_LOOKUP_LIMIT = 1000;
const INT_MAX = 2_147_483_647;

type Counts = Record<string, number>;

// --- Filter -----------------------------------------------------------------

function linksToSite(links: readonly string[], siteHost: string): boolean {
  return links.some((link) => {
    try {
      return isOwnHost(new URL(link).hostname, siteHost);
    } catch {
      return false;
    }
  });
}

/** Reddit archives a post after this many days: nobody can reply any more. */
const REDDIT_ARCHIVE_DAYS = 180;

/**
 * False for a removed, locked, archived or NSFW post, a post that links to the site, and (when the
 * thread is not AI-cited) a post that is older than LISTEN_DAYS or has no date. AI cites old
 * threads, so a cited thread has no age limit of its own. A Reddit post older than 180 days counts
 * as archived, also when the flag is missing.
 */
export function keepPost(post: ListenPost, siteHost: string, now: Date, cited: boolean): boolean {
  if (post.removed || post.locked || post.archived || post.nsfw) return false;
  const archiveFrom = now.getTime() - REDDIT_ARCHIVE_DAYS * DAY_MS;
  if (post.source === 'reddit' && post.postedAt && post.postedAt.getTime() < archiveFrom) {
    return false;
  }
  if (linksToSite(post.links, siteHost)) return false;
  if (cited) return true;
  if (!post.postedAt) return false;
  return post.postedAt.getTime() >= now.getTime() - LISTEN_DAYS * DAY_MS;
}

// --- Trigger ----------------------------------------------------------------

/** Releases a job that moved on this tick, and defers one that did not (I-3). */
export async function giveBack(job: ListenJobRow, moved: boolean, now: Date): Promise<void> {
  if (moved) await releaseJob(job.domainId, job.weekStart);
  else await deferJob(job.domainId, job.weekStart, now);
}

/**
 * Starts the Bright Data requests of one job that it has not started yet: the Reddit discover by
 * keyword, the collect of the AI-cited threads, then the X SERP calls and collect when X is on.
 * `refs.made` tells the caller that the tick moved the job on.
 */
async function triggerOne(
  refs: JobRefs,
  job: ListenJobRow,
  now: Date,
): Promise<TriggerOutcome | 'ended'> {
  if (!(await siteIsActive(job.domainId))) {
    await finishJob(job.domainId, job.weekStart, 'failed', { error: 'site_inactive' });
    return 'ended';
  }
  if (job.topics.length === 0) {
    await finishJob(job.domainId, job.weekStart, 'failed', { error: 'no_topics' });
    return 'ended';
  }
  // A job that has not started yet waits for no money: at the cap it is skipped. A job that has
  // started goes on, because its estimate was counted when it was made.
  if (job.snapshots.length === 0 && (await monthCapped(now))) {
    await finishJob(job.domainId, job.weekStart, 'skipped', { error: 'capped' });
    return 'ended';
  }

  // Reddit: 1 discover by keyword with all the keywords, then 1 collect of the cited threads.
  if (!hasRef(refs.refs, 'reddit_posts_keyword')) {
    const outcome = await refs.trigger('reddit_posts_keyword', job.topics.map(keywordInput));
    // A keyword call that Bright Data keeps busy for an hour is given up, so the fallback runs.
    const giveUp = now.getTime() - job.createdAt.getTime() > SERP_GIVE_UP_MS;
    if (outcome === 'later' && giveUp) await refs.giveUp('reddit_posts_keyword');
    else if (outcome !== 'ok') return outcome;
  }
  if (!refs.refs.some(isCitedRef)) {
    const cited = await citedRedditThreads(job.domainId, now, CITED_THREADS_MAX);
    if (cited.length > 0) {
      const outcome = await refs.trigger(
        'reddit_posts_url',
        cited.map((c) => ({ url: c.url })),
        { extra: { purpose: 'cited', urls: cited.map((c) => c.url) } },
      );
      if (outcome !== 'ok') return outcome;
    }
  }

  if (xEnabled()) {
    const outcome = await refs.collectSerpLinks('x', job.createdAt);
    if (outcome !== 'ok') return outcome;
    if (!hasRef(refs.refs, 'x_posts_url')) {
      const urls = serpUrls(refs.refs, 'x');
      if (urls.length > 0) {
        const x = await refs.trigger(
          'x_posts_url',
          urls.map((url) => ({ url })),
        );
        if (x !== 'ok') return x;
      }
    }
  }

  await pool.query(
    `UPDATE ai_listen_jobs SET status = 'collecting', counts = counts || $3::jsonb, lease_until = NULL
      WHERE domain_id = $1 AND week_start = $2::date`,
    [
      job.domainId,
      job.weekStart,
      JSON.stringify({
        serpLinks: serpUrls(refs.refs, 'x').length,
        failedSnapshots: failedSnapshotCount(refs.refs),
      }),
    ],
  );
  return 'ok';
}

/**
 * Starts the requests of the `waiting` jobs. A job that has all its requests becomes `collecting`.
 * Returns how many jobs did. A job that Bright Data cannot serve now stays `waiting`: it is
 * released when the tick stored a ref, else deferred for 5 minutes, so it cannot hold a slot.
 * After a pause, the jobs are released: the pause holds every job back.
 */
export async function triggerJobs(bd: BrightData, now: Date): Promise<number> {
  if (listenPaused(now)) return 0;
  const jobs = await claimJobs('waiting', now, MAX_JOBS_PER_TICK);
  let started = 0;
  let stop = false;
  for (const job of jobs) {
    let moved = true;
    try {
      if (stop) continue;
      const refs = new JobRefs(bd, job, now);
      const outcome = await triggerOne(refs, job, now);
      if (outcome === 'ok') started += 1;
      if (outcome === 'pause') stop = true;
      if (outcome === 'later') moved = refs.made;
    } catch (err) {
      moved = false;
      console.error(`[listen] trigger of domain ${job.domainId} failed: ${errorLabel(err)}`);
    } finally {
      await giveBack(job, moved, now);
    }
  }
  return started;
}

// --- Poll -------------------------------------------------------------------

interface PostRow {
  source: 'reddit' | 'x';
  url: string;
  citedAnswers: number;
  community: string | null;
  title: string | null;
  excerpt: string | null;
  score: number | null;
  comments: number | null;
  postedAt: Date | null;
  topic: string | null;
}

/** Cuts to `max` characters, without a lone half of a surrogate pair at the end. */
export function cut(text: string, max: number): string {
  const part = text.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(part) ? part.slice(0, -1) : part;
}

function toInt(n: number | null): number | null {
  if (n === null) return null;
  return Math.max(-INT_MAX, Math.min(INT_MAX, Math.trunc(n)));
}

/** The number of records in a downloaded list: a bare array, or an object with the list in `data`. */
export function recordCount(raw: unknown): number {
  if (Array.isArray(raw)) return raw.length;
  const data = raw && typeof raw === 'object' ? (raw as { data?: unknown }).data : undefined;
  return Array.isArray(data) ? data.length : 0;
}

function toRow(post: ListenPost, url: string, citedAnswers: number, topic: string | null): PostRow {
  return {
    source: post.source,
    url,
    citedAnswers,
    community: post.community ? cut(post.community, 64) : null,
    title: post.title,
    excerpt: post.text ? cut(post.text, EXCERPT_CHARS) : null,
    score: toInt(post.score),
    comments: toInt(post.comments),
    postedAt: post.postedAt,
    topic,
  };
}

const UPSERT_POST = `INSERT INTO ai_listen_posts
    (domain_id, week_start, source, url, cited_answers, community, title, excerpt, score, comments, posted_at, topic)
  VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
  ON CONFLICT (domain_id, week_start, url) DO UPDATE SET
    cited_answers = GREATEST(ai_listen_posts.cited_answers, EXCLUDED.cited_answers),
    community = COALESCE(EXCLUDED.community, ai_listen_posts.community),
    title = COALESCE(EXCLUDED.title, ai_listen_posts.title),
    excerpt = COALESCE(EXCLUDED.excerpt, ai_listen_posts.excerpt),
    score = COALESCE(EXCLUDED.score, ai_listen_posts.score),
    comments = COALESCE(EXCLUDED.comments, ai_listen_posts.comments),
    posted_at = COALESCE(EXCLUDED.posted_at, ai_listen_posts.posted_at),
    topic = COALESCE(ai_listen_posts.topic, EXCLUDED.topic)`;

/** Locks the job row. Returns its refs and counts, or null when the ref is not `running` any more. */
export async function lockedState(
  client: PoolClient,
  job: ListenJobRow,
  ref: SnapshotRef,
): Promise<{ refs: SnapshotRef[]; counts: Counts } | null> {
  const { rows } = await client.query<{ snapshots: SnapshotRef[]; counts: Counts }>(
    `SELECT snapshots, counts FROM ai_listen_jobs
      WHERE domain_id = $1 AND week_start = $2::date FOR UPDATE`,
    [job.domainId, job.weekStart],
  );
  const refs = rows[0]?.snapshots ?? [];
  const mine = refs.find((r) => r.call === ref.call && r.snapshotId === ref.snapshotId);
  if (!mine || mine.state !== 'running') return null;
  return { refs, counts: rows[0].counts ?? {} };
}

export const withState = (refs: SnapshotRef[], ref: SnapshotRef, state: SnapshotRef['state']) =>
  refs.map((r) => (r.call === ref.call && r.snapshotId === ref.snapshotId ? { ...r, state } : r));

/**
 * Marks a running ref `failed`. `spend`: a billed call whose records were not read. Its estimate
 * goes in the ledger in the same transaction, once (only while the ref is still running). A failed
 * discover by keyword makes the Reddit SERP fallback due, from `now`.
 */
export async function markFailed(
  job: ListenJobRow,
  ref: SnapshotRef,
  spend: { now: Date; counts: ListenCounts } | null = null,
  now: Date = spend?.now ?? new Date(),
): Promise<void> {
  await inTransaction(async (client) => {
    const state = await lockedState(client, job, ref);
    if (!state) return;
    if (spend) await recordListenSpend(client, spend.now, spend.counts);
    const failed = withState(state.refs, ref, 'failed');
    const refs = ref.call === 'reddit_posts_keyword' ? withFallbackDue(failed, now) : failed;
    const counts = { ...state.counts, failedSnapshots: failedSnapshotCount(refs) };
    await client.query(
      `UPDATE ai_listen_jobs SET snapshots = $3::jsonb, counts = $4::jsonb
        WHERE domain_id = $1 AND week_start = $2::date`,
      [job.domainId, job.weekStart, JSON.stringify(refs), JSON.stringify(counts)],
    );
  });
}

/** The counts of found and kept posts of a ref. */
function countKeys(ref: SnapshotRef): [string, string] {
  if (ref.call === 'x_posts_url') return ['xFound', 'xKept'];
  if (ref.call === 'reddit_posts_keyword') return ['redditFound', 'redditKept'];
  return ref.purpose === 'fallback'
    ? ['fallbackFound', 'fallbackKept']
    : ['citedFound', 'citedKept'];
}

/**
 * The topic of a post of the discover by keyword: the job keyword that its input names. A record
 * without a keyword belongs to the only keyword of a job with 1 keyword. Else no topic: a topic is
 * never guessed.
 */
function keywordTopic(post: ListenPost, topics: readonly string[]): string | null {
  if (post.keyword === null) return topics.length === 1 ? topics[0] : null;
  const want = post.keyword.trim().toLowerCase();
  return topics.find((t) => t.trim().toLowerCase() === want) ?? null;
}

/** Keeps the useful posts of one downloaded snapshot, stores them, counts the spend, ends the ref. */
async function storeSnapshot(
  job: ListenJobRow,
  ref: SnapshotRef,
  raw: unknown,
  cited: ReadonlyMap<string, number>,
  now: Date,
): Promise<void> {
  const isX = ref.call === 'x_posts_url';
  const isKeyword = ref.call === 'reddit_posts_keyword';
  const posts = isX ? parseXPosts(raw) : parseRedditPosts(raw);
  // A record of a collect by URL has no keyword. The SERP refs know which keyword found each link.
  // A thread that only AI cites has no topic.
  const source: ListenSource = isX ? 'x' : 'reddit';
  const keywordOf = new Map<string, string>();
  for (const r of job.snapshots) {
    if (r.call !== 'serp' || serpSource(r) !== source || !r.keyword) continue;
    for (const url of r.urls ?? []) if (!keywordOf.has(url)) keywordOf.set(url, r.keyword);
  }
  const rows = new Map<string, PostRow>();
  let kept = 0;
  for (const post of posts) {
    // R7: a post whose URL does not normalize is dropped.
    const key = isX ? xStatusKey(post.url) : redditThreadKey(post.url);
    if (!key) continue;
    const answers = isX ? 0 : (cited.get(key) ?? 0);
    if (!keepPost(post, job.hostname, now, answers > 0)) continue;
    kept += 1;
    const topic = isKeyword ? keywordTopic(post, job.topics) : (keywordOf.get(key) ?? null);
    rows.set(key, toRow(post, key, answers, topic));
  }
  const [found, keptKey] = countKeys(ref);

  await inTransaction(async (client) => {
    const state = await lockedState(client, job, ref);
    if (!state) return;
    for (const row of rows.values()) {
      await client.query(UPSERT_POST, [
        job.domainId,
        job.weekStart,
        row.source,
        row.url,
        row.citedAnswers,
        row.community,
        row.title,
        row.excerpt,
        row.score,
        row.comments,
        row.postedAt,
        row.topic,
      ]);
    }
    await recordListenSpend(client, now, { records: recordCount(raw), serp: 0 });
    const stored = withState(state.refs, ref, 'stored');
    // A discover by keyword that gave no kept post makes the Reddit SERP fallback due.
    const refs = isKeyword && kept === 0 ? withFallbackDue(stored, now) : stored;
    const counts: Counts = {
      ...state.counts,
      [found]: (state.counts[found] ?? 0) + posts.length,
      [keptKey]: (state.counts[keptKey] ?? 0) + kept,
      failedSnapshots: failedSnapshotCount(refs),
    };
    await client.query(
      `UPDATE ai_listen_jobs SET snapshots = $3::jsonb, counts = $4::jsonb
        WHERE domain_id = $1 AND week_start = $2::date`,
      [job.domainId, job.weekStart, JSON.stringify(refs), JSON.stringify(counts)],
    );
  });
}

/**
 * Polls the running refs of one job. Returns how many it stored, whether a ref changed (stored or
 * failed), and whether Listen is paused.
 */
async function pollOne(
  bd: BrightData,
  job: ListenJobRow,
  now: Date,
): Promise<{ stored: number; changed: boolean; pause: boolean }> {
  let stored = 0;
  let changed = false;
  let cited: Map<string, number> | null = null;
  for (const ref of job.snapshots) {
    // The comments ref belongs to finishCollectedJobs (R3). A SERP ref has no snapshot.
    if (ref.call === 'serp' || ref.call === 'reddit_comments_url') continue;
    if (ref.state !== 'running' || !ref.snapshotId) continue;
    try {
      const status = await bd.progress(ref.snapshotId);
      if (status === 'running') continue;
      if (status === 'failed') {
        await markFailed(job, ref, null, now);
        changed = true;
        continue;
      }
      const raw = await bd.download(ref.snapshotId);
      if (cited === null) {
        const threads = await citedRedditThreads(job.domainId, now, CITED_LOOKUP_LIMIT);
        cited = new Map(threads.map((t) => [t.url, t.answers]));
      }
      await storeSnapshot(job, ref, raw, cited, now);
      stored += 1;
      changed = true;
    } catch (err) {
      const kind = await classify(err, now);
      if (kind === 'pause') return { stored, changed, pause: true };
      if (kind === 'other') {
        console.error(`[listen] ${ref.call} snapshot failed: ${errorLabel(err)}`);
        // An answer that cannot be read is billed: count the estimate of the ref.
        const spend = isUnparseable(err) ? { now, counts: refEstimate(ref) } : null;
        await markFailed(job, ref, spend, now);
        changed = true;
      }
    }
  }
  return { stored, changed, pause: false };
}

/** Jobs that one poll looks at. A progress call is cheap, so this is more than MAX_JOBS_PER_TICK. */
const POLL_CLAIM_LIMIT = 10;

/**
 * Reads the snapshots of the `collecting` jobs. A ready snapshot is downloaded, filtered and stored
 * (once: a stored ref is never read again). A snapshot that is not ready, or a vendor that is busy,
 * leaves the ref `running` for the next tick, and the job is deferred for 5 minutes. A job whose
 * Reddit SERP fallback is due runs it (runRedditFallback), for at most MAX_JOBS_PER_TICK jobs per
 * tick: each can make 10 SERP calls. Returns how many snapshots it stored.
 */
export async function pollJobs(bd: BrightData, now: Date): Promise<number> {
  if (listenPaused(now)) return 0;
  const jobs = await claimJobs('collecting', now, POLL_CLAIM_LIMIT, {
    runningPostRef: true,
  });
  let stored = 0;
  let stop = false;
  let fallbacks = 0;
  for (const job of jobs) {
    let moved = true;
    try {
      if (stop) continue;
      const result = await pollOne(bd, job, now);
      stored += result.stored;
      if (result.pause) {
        stop = true;
        continue;
      }
      if (fallbacks >= MAX_JOBS_PER_TICK) {
        // This tick has run its fallbacks. A due job is released, so the next tick takes it.
        moved = result.changed || (await fallbackIsDue(job));
        continue;
      }
      // The Reddit SERP fallback runs right after the poll that made it due.
      const fallback = await runRedditFallback(bd, job, now);
      if (fallback !== 'none') fallbacks += 1;
      if (fallback === 'pause') stop = true;
      moved = result.changed || fallback === 'moved' || fallback === 'pause';
    } catch (err) {
      moved = false;
      console.error(`[listen] poll of domain ${job.domainId} failed: ${errorLabel(err)}`);
    } finally {
      await giveBack(job, moved, now);
    }
  }
  return stored;
}
