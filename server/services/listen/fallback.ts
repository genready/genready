/**
 * The Reddit SERP fallback of a weekly Listen job (phase 3d). When the Bright Data discover by
 * keyword gave no kept post (0 records, every post dropped, or a failed request), the keyword ref
 * holds `fallback: 'due'`. pollJobs then finds the threads of each keyword with Google through the
 * SERP API and starts 1 collect by URL of them. It runs at most once per job: the keyword ref gets
 * `fallback: 'ended'` in the same save as the fallback collect, or when there is nothing to collect.
 */
import { pool } from '../../db';
import { finishJob, type ListenJobRow, type SnapshotRef } from './jobs';
import {
  JobRefs,
  failedSnapshotCount,
  isFallbackRef,
  monthCapped,
  serpSource,
  serpUrls,
  siteIsActive,
  withFallbackEnded,
} from './jobRefs';
import type { BrightData } from './brightdata';

/**
 * `none`: no fallback is due. `moved`: a ref changed. `idle`: Bright Data cannot serve it now.
 * `pause`: Listen is paused. `ended`: the job ended.
 */
export type FallbackOutcome = 'none' | 'moved' | 'idle' | 'pause' | 'ended';

/** Why the fallback ended, in the job counts. */
type FallbackEnd = 'collected' | 'no_links' | 'capped';

/** The refs of a job that is still collecting, read again: the poll may have changed them. */
async function collectingRefs(job: ListenJobRow): Promise<SnapshotRef[] | null> {
  const { rows } = await pool.query<{ snapshots: SnapshotRef[] }>(
    `SELECT snapshots FROM ai_listen_jobs
      WHERE domain_id = $1 AND week_start = $2::date AND status = 'collecting'`,
    [job.domainId, job.weekStart],
  );
  return rows[0]?.snapshots ?? null;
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
 * what it has. A keyword whose SERP call is down is given up an hour after the fallback became due.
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
  if (!(await siteIsActive(job.domainId))) {
    await finishJob(job.domainId, job.weekStart, 'failed', { error: 'site_inactive' });
    return 'ended';
  }
  const started = snapshots.some((r) => r.call === 'serp' && serpSource(r) === 'reddit');
  if (!started && (await monthCapped(now))) return end(refs, 'capped');

  const since = keywordRef.fallbackAt ? new Date(keywordRef.fallbackAt) : now;
  const found = await refs.collectSerpLinks('reddit', since);
  if (found !== 'ok') return found === 'pause' ? 'pause' : refs.made ? 'moved' : 'idle';
  const urls = serpUrls(refs.refs, 'reddit');
  if (urls.length === 0) return end(refs, 'no_links');

  const outcome = await refs.trigger(
    'reddit_posts_url',
    urls.map((url) => ({ url })),
    { extra: { purpose: 'fallback' }, then: withFallbackEnded },
  );
  if (outcome !== 'ok') return outcome === 'pause' ? 'pause' : refs.made ? 'moved' : 'idle';
  await refs.save({ fallback: 'collected', redditLinks: urls.length });
  return 'moved';
}
