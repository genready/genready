/**
 * The Reddit SERP fallback of a weekly Listen job (phase 3d). When the Bright Data discover by
 * keyword gave no kept post (0 records, every post dropped, or a failed request), the keyword ref
 * holds `fallback: 'due'`. pollJobs then finds the threads of each keyword with Google through the
 * SERP API and starts 1 collect by URL of them. It runs at most once per job: the keyword ref gets
 * `fallback: 'ended'` in the same save as the fallback collect, or when there is nothing to collect.
 */
import { pool } from '../../db';
import { inTransaction } from '../aiTracking/transaction';
import { listenLimits } from './config';
import { openJobsReserve, type ListenJobRow, type SnapshotRef } from './jobs';
import {
  JobRefs,
  SERP_GIVE_UP_MS,
  failedSnapshotCount,
  isCitedRef,
  isFallbackRef,
  monthCapped,
  serpSource,
  serpUrls,
  siteIsActive,
  withFallbackEnded,
} from './jobRefs';
import type { BrightData } from './brightdata';
import { canSpend, lockListenSpend } from './spend';

/**
 * `none`: no fallback is due. `moved`: a ref changed. `idle`: Bright Data cannot serve it now.
 * `pause`: Listen is paused.
 */
export type FallbackOutcome = 'none' | 'moved' | 'idle' | 'pause';

/** Why the fallback ended, in the job counts. */
type FallbackEnd =
  'collected' | 'no_links' | 'capped' | 'no_room' | 'site_inactive' | 'trigger_down';

/**
 * True when `records` more fit under the monthly cap, counted as createDueJobs counts: the ledger,
 * the estimate of every open job (this one too), and the records. The spend lock is taken first
 * (R5).
 */
async function linksFit(records: number, now: Date): Promise<boolean> {
  return inTransaction(async (client) => {
    await lockListenSpend(client);
    const reserve = await openJobsReserve(client);
    return canSpend(client, now, listenLimits(), {
      records: reserve.records + Math.max(1, records),
      serp: reserve.serp,
    });
  });
}

/** The refs of a job that is still collecting, read again: the poll may have changed them. */
async function collectingRefs(job: ListenJobRow): Promise<SnapshotRef[] | null> {
  const { rows } = await pool.query<{ snapshots: SnapshotRef[] }>(
    `SELECT snapshots FROM ai_listen_jobs
      WHERE domain_id = $1 AND week_start = $2::date AND status = 'collecting'`,
    [job.domainId, job.weekStart],
  );
  return rows[0]?.snapshots ?? null;
}

/** True when the job is collecting and its Reddit SERP fallback is due. */
export async function fallbackIsDue(job: ListenJobRow): Promise<boolean> {
  const snapshots = await collectingRefs(job);
  return !!snapshots?.some((r) => r.call === 'reddit_posts_keyword' && r.fallback === 'due');
}

/**
 * The Reddit threads that the job has already: those the cited collect asked for, and the posts
 * that it stored this week. The fallback does not collect them (and pay for them) again.
 */
async function threadsTheJobHas(
  job: ListenJobRow,
  refs: readonly SnapshotRef[],
): Promise<Set<string>> {
  const { rows } = await pool.query<{ url: string }>(
    `SELECT url FROM ai_listen_posts
      WHERE domain_id = $1 AND week_start = $2::date AND source = 'reddit'`,
    [job.domainId, job.weekStart],
  );
  const cited = refs.filter(isCitedRef).flatMap((r) => r.urls ?? []);
  return new Set([...cited, ...rows.map((r) => r.url)]);
}

async function end(refs: JobRefs, reason: FallbackEnd): Promise<'moved'> {
  refs.refs = withFallbackEnded(refs.refs);
  await refs.save({
    fallback: reason,
    redditLinks: serpUrls(refs.refs, 'reddit').length,
    failedSnapshots: failedSnapshotCount(refs.refs),
  });
  return 'moved';
}

/**
 * Runs the due fallback of one claimed job, as far as Bright Data lets it this tick. The cap is
 * checked before the first SERP call: at the cap the fallback is skipped and the job goes on with
 * what it has. Before the collect, 1 record for each found link must fit under the cap, else the
 * fallback ends without posts. A keyword whose SERP call is down, or a collect trigger that
 * Bright Data keeps busy, is given up an hour after the fallback became due.
 */
export async function runRedditFallback(
  bd: BrightData,
  job: ListenJobRow,
  now: Date,
): Promise<FallbackOutcome> {
  const snapshots = await collectingRefs(job);
  const keywordRef = snapshots?.find((r) => r.call === 'reddit_posts_keyword');
  if (!snapshots || keywordRef?.fallback !== 'due') return 'none';
  const refs = new JobRefs(bd, { ...job, snapshots }, now);
  // A crash cannot leave this: the collect and the end are saved together. Never collect twice.
  if (snapshots.some(isFallbackRef)) return end(refs, 'collected');
  // An inactive site gets no new call. The job goes on, so the poll still stores (and books) the
  // collects that run.
  if (!(await siteIsActive(job.domainId))) return end(refs, 'site_inactive');
  const started = snapshots.some((r) => r.call === 'serp' && serpSource(r) === 'reddit');
  if (!started && (await monthCapped(now))) return end(refs, 'capped');

  const since = keywordRef.fallbackAt ? new Date(keywordRef.fallbackAt) : now;
  const found = await refs.collectSerpLinks('reddit', since);
  if (found !== 'ok') return found === 'pause' ? 'pause' : refs.made ? 'moved' : 'idle';
  const have = await threadsTheJobHas(job, refs.refs);
  const urls = serpUrls(refs.refs, 'reddit').filter((url) => !have.has(url));
  if (urls.length === 0) return end(refs, 'no_links');
  // The SERP calls may have used the last room: 1 record for each link must still fit.
  if (!(await linksFit(urls.length, now))) return end(refs, 'no_room');

  const outcome = await refs.trigger(
    'reddit_posts_url',
    urls.map((url) => ({ url })),
    { extra: { purpose: 'fallback' }, then: withFallbackEnded },
  );
  if (outcome === 'pause') return 'pause';
  if (outcome === 'later') {
    // A collect that Bright Data keeps busy for an hour is given up: no spend, the job goes on.
    if (now.getTime() - since.getTime() > SERP_GIVE_UP_MS) return end(refs, 'trigger_down');
    return refs.made ? 'moved' : 'idle';
  }
  await refs.save({ fallback: 'collected', redditLinks: urls.length });
  return 'moved';
}
