/**
 * The refs of one claimed Listen job and the Bright Data requests that add to them (phase 3d).
 * Each ref is saved right after its request, so a restart never repeats a request. The trigger
 * step and the Reddit SERP fallback both use it. The job must be claimed (leased) by the caller.
 */
import { pool } from '../../db';
import type { ListenSource } from '../../../shared/listen';
import { errorLabel, hasTracking } from '../aiTracking/queue';
import { inTransaction } from '../aiTracking/transaction';
import { VendorError } from '../aiTracking/vendors/types';
import { sendOpsAlert } from '../opsAlert';
import { isUnparseable, type BrightData, type DatasetCall } from './brightdata';
import { parseSerpLinks } from './brightdataRecords';
import { listenLimits } from './config';
import { refEstimate, type ListenJobRow, type SnapshotRef } from './jobs';
import { listenPaused, pauseListen } from './pause';
import { SERP_SOURCES, serpQuery } from './serpSources';
import {
  listenLevel,
  listenUsedUsd,
  lockListenSpend,
  recordListenSpend,
  type ListenCounts,
} from './spend';

/** A SERP call that keeps failing is given up this long after its clock started. */
export const SERP_GIVE_UP_MS = 60 * 60_000;

export type TriggerOutcome = 'ok' | 'later' | 'pause';

/**
 * What a step does with an error of Bright Data. `pause`: the key or the credits are the problem,
 * so every site waits. `later`: try again next tick. `other`: this request cannot work.
 * An error that is not a VendorError is thrown again.
 */
export async function classify(err: unknown, now: Date): Promise<'pause' | 'later' | 'other'> {
  if (!(err instanceof VendorError)) throw err;
  if (err.kind === 'auth' || err.kind === 'out_of_credits') {
    if (!listenPaused(now)) {
      pauseListen(now);
      const reason =
        err.kind === 'auth' ? 'Bright Data rejected the API key' : 'Bright Data has no credits';
      await sendOpsAlert(
        'Listen paused',
        `${reason}. Listen is paused for 1 hour for all sites.\nCheck BRIGHTDATA_API_KEY and the Bright Data account.`,
      );
    }
    return 'pause';
  }
  if (err.kind === 'unavailable' || err.kind === 'rate_limited') return 'later';
  return 'other';
}

export const hasRef = (refs: readonly SnapshotRef[], call: SnapshotRef['call']) =>
  refs.some((r) => r.call === call);

/** A Reddit collect by URL of the AI-cited threads. A ref without a purpose is one. */
export const isCitedRef = (r: SnapshotRef) =>
  r.call === 'reddit_posts_url' && r.purpose !== 'fallback';

/** The Reddit collect by URL of the threads that the SERP fallback found. */
export const isFallbackRef = (r: SnapshotRef) =>
  r.call === 'reddit_posts_url' && r.purpose === 'fallback';

/** The source of a SERP ref. A ref without one is of X: only X used SERP before. */
export const serpSource = (ref: SnapshotRef): ListenSource => ref.source ?? 'x';

const hasSerpRef = (refs: readonly SnapshotRef[], source: ListenSource, keyword: string) =>
  refs.some((r) => r.call === 'serp' && serpSource(r) === source && r.keyword === keyword);

/** The links that the SERP refs of a source found, in keyword order, each once. */
export function serpUrls(refs: readonly SnapshotRef[], source: ListenSource): string[] {
  const urls = refs.flatMap((r) =>
    r.call === 'serp' && serpSource(r) === source ? (r.urls ?? []) : [],
  );
  return [...new Set(urls)];
}

export function failedSnapshotCount(refs: readonly SnapshotRef[]): number {
  return refs.filter((r) => r.call !== 'serp' && r.state === 'failed').length;
}

/** The keyword ref with the fallback due, from `now`. Other refs are kept as they are. */
export const withFallbackDue = (refs: SnapshotRef[], now: Date): SnapshotRef[] =>
  refs.map((r) =>
    r.call === 'reddit_posts_keyword' && r.fallback === undefined
      ? { ...r, fallback: 'due', fallbackAt: now.toISOString() }
      : r,
  );

/** The keyword ref with the fallback ended. Other refs are kept as they are. */
export const withFallbackEnded = (refs: SnapshotRef[]): SnapshotRef[] =>
  refs.map((r) => (r.call === 'reddit_posts_keyword' ? { ...r, fallback: 'ended' } : r));

export async function siteIsActive(domainId: string): Promise<boolean> {
  const { rows } = await pool.query<{ plan: string | null; role: string }>(
    `SELECT u.plan, u.role
       FROM domains d
       JOIN users u ON u.id = d.user_id
       JOIN ai_tracking_profiles p ON p.domain_id = d.id
      WHERE d.id = $1 AND p.status = 'active' AND d.verification_status = 'verified'
        AND d.archived_at IS NULL AND d.paused_at IS NULL`,
    [domainId],
  );
  return rows.length > 0 && hasTracking(rows[0]);
}

/** True when the month spend is at the cap. The spend lock is taken first (R5). */
export async function monthCapped(now: Date): Promise<boolean> {
  const limits = listenLimits();
  return inTransaction(async (client) => {
    await lockListenSpend(client);
    return listenLevel(await listenUsedUsd(client, now, limits), limits) === 'capped';
  });
}

const SAVE_REFS = `UPDATE ai_listen_jobs SET snapshots = $3::jsonb, counts = counts || $4::jsonb
   WHERE domain_id = $1 AND week_start = $2::date`;

/**
 * The refs of one claimed job. `made` is true once a ref was saved, so the caller knows that the
 * tick moved the job on.
 */
export class JobRefs {
  refs: SnapshotRef[];
  made = false;

  constructor(
    private readonly bd: BrightData,
    private readonly job: ListenJobRow,
    private readonly now: Date,
  ) {
    this.refs = [...job.snapshots];
  }

  /** Saves the refs, adds `counts` to the job counts and, for a paid call, books `spend`. */
  async save(counts: object = {}, spend: ListenCounts | null = null): Promise<void> {
    const params = [
      this.job.domainId,
      this.job.weekStart,
      JSON.stringify(this.refs),
      JSON.stringify(counts),
    ];
    if (spend) {
      // The call is paid for, so the ref and the count go in together.
      await inTransaction(async (client) => {
        await client.query(SAVE_REFS, params);
        await recordListenSpend(client, this.now, spend);
      });
    } else {
      await pool.query(SAVE_REFS, params);
    }
    this.made = true;
  }

  /**
   * One dataset request. The snapshot id is stored before anything else happens. `extra` goes on
   * the new ref (the purpose and the threads asked for; the trigger sets call, snapshotId and
   * state); `then` changes the
   * refs in the same save. A keyword request that fails for good makes the fallback due.
   */
  async trigger(
    call: DatasetCall,
    inputs: Record<string, unknown>[],
    opts: {
      extra?: Pick<SnapshotRef, 'purpose' | 'urls'>;
      then?: (refs: SnapshotRef[]) => SnapshotRef[];
    } = {},
  ): Promise<TriggerOutcome> {
    let ref: SnapshotRef;
    let billed = false;
    try {
      ref = {
        call,
        ...opts.extra,
        snapshotId: await this.bd.trigger(call, inputs),
        state: 'running',
      };
    } catch (err) {
      const kind = await classify(err, this.now);
      if (kind !== 'other') return kind;
      console.error(`[listen] ${call} trigger failed: ${errorLabel(err)}`);
      ref = { call, ...opts.extra, snapshotId: null, state: 'failed' };
      // A 2xx answer without a readable snapshot id: the request may run and is billed.
      billed = isUnparseable(err);
    }
    let refs = [...this.refs, ref];
    if (ref.state === 'failed' && call === 'reddit_posts_keyword') {
      refs = withFallbackDue(refs, this.now);
    }
    this.refs = opts.then ? opts.then(refs) : refs;
    // The failed ref and the estimate of a billed request go in together.
    const spend = billed ? refEstimate({ call, purpose: opts.extra?.purpose }) : null;
    await this.save({ failedSnapshots: failedSnapshotCount(this.refs) }, spend);
    return 'ok';
  }

  /**
   * Gives up a request that Bright Data never took: a failed ref with no snapshot, and no spend
   * (nothing was billed). A keyword request given up makes the fallback due.
   */
  async giveUp(call: DatasetCall): Promise<void> {
    const refs: SnapshotRef[] = [...this.refs, { call, snapshotId: null, state: 'failed' }];
    this.refs = call === 'reddit_posts_keyword' ? withFallbackDue(refs, this.now) : refs;
    await this.save({ failedSnapshots: failedSnapshotCount(this.refs) });
  }

  /**
   * One SERP call for each keyword of the source that has none. The ref stores the links that
   * normalize to a thread (Reddit) or a status (X) and that no other keyword found, at most
   * SERP_SOURCES limits per keyword and in all. A failed keyword does not lose the others. A
   * keyword that is down is given up SERP_GIVE_UP_MS after `since`.
   */
  async collectSerpLinks(source: ListenSource, since: Date): Promise<TriggerOutcome> {
    // The collect of these links has started: a new link would never be collected, so no call.
    const collected =
      source === 'reddit' ? this.refs.some(isFallbackRef) : hasRef(this.refs, 'x_posts_url');
    if (collected) return 'ok';
    const { perKeyword, total, key } = SERP_SOURCES[source];
    let waiting = 0;
    for (const keyword of this.job.topics) {
      if (hasSerpRef(this.refs, source, keyword)) continue;
      let ref: SnapshotRef;
      try {
        const raw = await this.bd.serp(serpQuery(source, keyword));
        const seen = new Set(serpUrls(this.refs, source));
        const room = Math.max(0, total - seen.size);
        const urls = parseSerpLinks(raw)
          .map((link) => key(link))
          .filter((k): k is string => k !== null && !seen.has(k));
        ref = {
          call: 'serp',
          source,
          snapshotId: null,
          state: 'stored',
          keyword,
          urls: [...new Set(urls)].slice(0, Math.min(perKeyword, room)),
        };
      } catch (err) {
        const kind = await classify(err, this.now);
        if (kind === 'pause') return 'pause';
        if (kind === 'later') {
          waiting += 1;
          continue;
        }
        console.error(`[listen] ${source} serp failed: ${errorLabel(err)}`);
        this.refs = [
          ...this.refs,
          { call: 'serp', source, snapshotId: null, state: 'failed', keyword },
        ];
        // An answer that cannot be read is billed.
        await this.save({}, isUnparseable(err) ? refEstimate({ call: 'serp' }) : null);
        continue;
      }
      this.refs = [...this.refs, ref];
      await this.save({}, { records: 0, serp: 1 });
    }
    // A keyword that is down for an hour is given up, so the job is not held back.
    const giveUp = this.now.getTime() - since.getTime() > SERP_GIVE_UP_MS;
    return waiting > 0 && !giveUp ? 'later' : 'ok';
  }
}
