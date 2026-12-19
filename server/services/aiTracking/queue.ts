/**
 * The run queue of AI visibility tracking: plan the runs of a day, claim them,
 * and keep the state of a submitted run. The table ai_tracking_runs is the
 * queue. answers.ts stores the results. Every function is safe with 2 callers
 * at the same time.
 *
 * A "waiting" run is pending, or it was claimed but its lease is over and no
 * task id was stored (the worker stopped between the claim and the submit).
 *
 * lease_until has 2 meanings on a submitted run. Without a task id it is the
 * time until which the claim holds. With a task id it is the time of the next
 * poll: such a run is never claimed again, only polled or expired.
 */
import type { PoolClient } from '@neondatabase/serverless';
import { pool } from '../../db';
import {
  AI_ENGINES,
  DEFAULT_COUNTRY,
  ENGINE_CREDITS,
  type AiEngine,
  type AiRunKind,
  type Schedule,
} from '../../../shared/aiTracking';
import { hasFeature } from '../../../shared/plans';
import { resolveEffectivePlan } from '../usageService';
import type { SpendLimits } from './config';
import { addDays, minuteOfDayUtc, nextScheduledDay, todayUtc } from './schedule';
import { inTransaction } from './transaction';
import {
  fitBatch,
  lockSpend,
  maybeSendSpendAlert,
  readSpendUsage,
  snapshotsAllowed,
  type SpendLevel,
} from './spend';

const LEASE_MS = 5 * 60_000;
const POLL_DELAY_MS = 30_000;
const POLL_LEASE_MS = 90_000;
const EXPIRE_MS = 20 * 3_600_000;

/** A short label of an error: its database code or its class. Never the message. */
export function errorLabel(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code !== '') return code;
  return err instanceof Error ? err.name : 'unknown';
}

/** The owner's plan includes the tracking. */
export function hasTracking(owner: { plan: string | null; role: string }): boolean {
  return hasFeature(resolveEffectivePlan(owner.plan, owner.role), 'tracking.citations');
}

// --- Plan -------------------------------------------------------------------

/**
 * One pending run for each active prompt of the kind and each engine. Returns
 * the rows inserted: a second call for the same day inserts nothing. Give the
 * client of an open transaction to make the runs a part of it.
 */
export async function createRunsForDay(
  domainId: string,
  runDate: string,
  kind: AiRunKind,
  client: Pick<PoolClient, 'query'> = pool,
): Promise<number> {
  // The fixed order stops a deadlock between 2 calls for the same domain.
  const { rowCount } = await client.query(
    `INSERT INTO ai_tracking_runs (domain_id, prompt_id, engine, kind, run_date)
     SELECT q.domain_id, q.id, e.engine, q.kind, $2::date
     FROM ai_tracking_prompts q CROSS JOIN unnest($4::text[]) AS e(engine)
     WHERE q.domain_id = $1 AND q.kind = $3 AND q.retired_at IS NULL
     ORDER BY q.id, e.engine
     ON CONFLICT DO NOTHING`,
    [domainId, runDate, kind, [...AI_ENGINES]],
  );
  return rowCount ?? 0;
}

interface DueProfile {
  domain_id: string;
  schedule: Schedule;
  slot_minute: number;
  next_run_date: string | null;
  plan: string | null;
  role: string;
}

async function setNextRunDate(domainId: string, day: string): Promise<void> {
  await pool.query(
    'UPDATE ai_tracking_profiles SET next_run_date = $2, last_error = NULL WHERE domain_id = $1',
    [domainId, day],
  );
}

async function planProfile(profile: DueProfile, today: string, minute: number): Promise<number> {
  if (profile.next_run_date !== today) {
    // A new profile, or a missed day, which is not made up. The next call plans today's runs.
    await setNextRunDate(profile.domain_id, nextScheduledDay(profile.schedule, today));
    return 0;
  }
  if (minute < profile.slot_minute) return 0;
  const inserted = await createRunsForDay(profile.domain_id, today, 'track');
  await setNextRunDate(profile.domain_id, nextScheduledDay(profile.schedule, addDays(today, 1)));
  return inserted;
}

async function storePlanError(domainId: string, err: unknown): Promise<void> {
  const label = `plan failed: ${errorLabel(err)}`;
  console.error(`[ai-tracking] ${label} (domain ${domainId})`);
  try {
    await pool.query('UPDATE ai_tracking_profiles SET last_error = $2 WHERE domain_id = $1', [
      domainId,
      label,
    ]);
  } catch (storeErr) {
    console.error(`[ai-tracking] the plan error was not stored: ${errorLabel(storeErr)}`);
  }
}

/** Creates the track runs of every profile that is due. Returns the rows inserted. */
export async function planDueRuns(now: Date): Promise<number> {
  const today = todayUtc(now);
  const minute = minuteOfDayUtc(now);
  const { rows } = await pool.query<DueProfile>(
    `SELECT p.domain_id, p.schedule, p.slot_minute, p.next_run_date::text AS next_run_date,
            u.plan, u.role
     FROM ai_tracking_profiles p
     JOIN domains d ON d.id = p.domain_id
     JOIN users u ON u.id = d.user_id
     WHERE p.status = 'active' AND d.verification_status = 'verified' AND d.archived_at IS NULL
       AND d.paused_at IS NULL
       AND (p.next_run_date IS NULL OR p.next_run_date <= $1::date)
     ORDER BY p.domain_id`,
    [today],
  );
  let inserted = 0;
  for (const profile of rows) {
    if (!hasTracking(profile)) continue;
    try {
      inserted += await planProfile(profile, today, minute);
    } catch (err) {
      await storePlanError(profile.domain_id, err);
    }
  }
  return inserted;
}

// --- Claim ------------------------------------------------------------------

export interface ClaimedRun {
  runId: string;
  domainId: string;
  engine: AiEngine;
  kind: AiRunKind;
  attempts: number;
  idempotencyKey: string;
  promptText: string;
  searchQuery: string;
  country: string;
  language: string | null;
}

interface WaitingRow {
  id: string;
  domain_id: string;
  engine: AiEngine;
  kind: AiRunKind;
  attempts: number;
  status: 'pending' | 'submitted';
  prompt_text: string;
  search_query: string;
  country: string;
  language: string | null;
}

/** $1 is now. The alias of ai_tracking_runs is r. */
const RECLAIMABLE = `(r.status = 'submitted' AND r.vendor_task_id IS NULL AND r.lease_until < $1)`;
const WAITING = `(r.status = 'pending' OR ${RECLAIMABLE})`;

/**
 * SKIP LOCKED: a row that another worker changes now is judged on the next
 * call, so this never waits for a row and cannot deadlock.
 */
const SKIP_SQL = `
  WITH dead AS (
    SELECT r.id FROM ai_tracking_runs r
    JOIN ai_tracking_prompts q ON q.id = r.prompt_id
    JOIN domains d ON d.id = r.domain_id
    LEFT JOIN ai_tracking_profiles p ON p.domain_id = r.domain_id
    WHERE ${WAITING}
      AND (q.retired_at IS NOT NULL OR d.archived_at IS NOT NULL OR d.paused_at IS NOT NULL
        OR p.domain_id IS NULL
        OR (r.kind = 'track' AND (d.verification_status <> 'verified'
          OR d.user_id = ANY($2::uuid[]) OR r.run_date < $3::date)))
    FOR UPDATE OF r SKIP LOCKED
  )
  UPDATE ai_tracking_runs r
  SET status = 'skipped', completed_at = $1, lease_until = NULL, credits_reserved = 0
  FROM dead WHERE r.id = dead.id`;

/**
 * A snapshot never uses the country of the profile: the profile of an earlier
 * paid plan can hold a country from Search Console.
 */
const SELECT_SQL = `
  SELECT r.id, r.domain_id, r.engine, r.kind, r.attempts, r.status,
         q.text AS prompt_text, q.search_query,
         CASE WHEN r.kind = 'snapshot' THEN '${DEFAULT_COUNTRY}'
              ELSE COALESCE(p.country, '${DEFAULT_COUNTRY}') END AS country, p.language
  FROM ai_tracking_runs r
  JOIN ai_tracking_prompts q ON q.id = r.prompt_id
  JOIN ai_tracking_profiles p ON p.domain_id = r.domain_id
  WHERE ${WAITING} AND ($2::boolean OR r.kind <> 'snapshot')
  ORDER BY (r.kind = 'snapshot') DESC, r.created_at, r.id
  LIMIT $3
  FOR UPDATE OF r SKIP LOCKED`;

/** The owners of waiting track runs who do not have the tracking feature (any more). */
async function ownersWithoutTracking(): Promise<string[]> {
  const { rows } = await pool.query<{ id: string; plan: string | null; role: string }>(
    `SELECT u.id, u.plan, u.role FROM users u
     WHERE u.id IN (
       SELECT d.user_id FROM ai_tracking_runs r JOIN domains d ON d.id = r.domain_id
       WHERE r.kind = 'track' AND r.status IN ('pending', 'submitted') AND r.vendor_task_id IS NULL)`,
  );
  return rows.filter((owner) => !hasTracking(owner)).map((owner) => owner.id);
}

/**
 * Which rows fit under the cap. A reclaimed row already holds a reservation, so
 * that reservation is left out of the usage while the row is a candidate. When
 * the row does not fit, it keeps its reservation: count it again and fit again.
 */
async function fitWaiting(
  client: PoolClient,
  now: Date,
  limits: SpendLimits,
  rows: readonly WaitingRow[],
): Promise<{ take: ReadonlySet<string>; level: SpendLevel }> {
  let offered = rows;
  for (;;) {
    const reclaimed = offered.filter((r) => r.status === 'submitted').map((r) => r.id);
    const usage = await readSpendUsage(client, now, limits, reclaimed);
    const candidates = offered.map((r) => ({
      runId: r.id,
      kind: r.kind,
      credits: ENGINE_CREDITS[r.engine],
    }));
    const fit = fitBatch(candidates, usage, limits);
    const take = new Set(fit.take);
    const refused = new Set(reclaimed.filter((id) => !take.has(id)));
    if (refused.size === 0) return { take, level: fit.level };
    offered = offered.filter((r) => !refused.has(r.id));
  }
}

async function takeRows(
  client: PoolClient,
  now: Date,
  rows: readonly WaitingRow[],
): Promise<ClaimedRun[]> {
  if (rows.length === 0) return [];
  // The same task (id and attempt) always has the same key, so the vendor runs it once.
  const taken = rows.map((r) => ({ row: r, key: `${r.id}:${r.attempts}` }));
  await client.query(
    `UPDATE ai_tracking_runs r
     SET status = 'submitted', lease_until = $1,
         credits_reserved = t.credits, idempotency_key = t.key
     FROM unnest($2::uuid[], $3::text[], $4::int[]) AS t(id, key, credits)
     WHERE r.id = t.id`,
    [
      new Date(now.getTime() + LEASE_MS),
      taken.map((t) => t.row.id),
      taken.map((t) => t.key),
      taken.map((t) => ENGINE_CREDITS[t.row.engine]),
    ],
  );
  return taken.map(({ row, key }) => ({
    runId: row.id,
    domainId: row.domain_id,
    engine: row.engine,
    kind: row.kind,
    attempts: row.attempts,
    idempotencyKey: key,
    promptText: row.prompt_text,
    searchQuery: row.search_query,
    country: row.country,
    language: row.language,
  }));
}

async function claimBatch(
  client: PoolClient,
  now: Date,
  limit: number,
  limits: SpendLimits,
  withoutTracking: readonly string[],
): Promise<{ runs: ClaimedRun[]; level: SpendLevel }> {
  // One claim at a time: 2 claims that read the same usage could pass the cap together.
  await lockSpend(client);
  // A missed run day is not made up, so a track run of an older day is not sent any more.
  await client.query(SKIP_SQL, [now, [...withoutTracking], addDays(todayUtc(now), -1)]);
  // With no room for a snapshot, waiting snapshot rows must not fill the LIMIT.
  const reclaimable = await client.query<{ reclaimable_id: string }>(
    `SELECT r.id AS reclaimable_id FROM ai_tracking_runs r WHERE ${RECLAIMABLE}`,
    [now],
  );
  const usage = await readSpendUsage(
    client,
    now,
    limits,
    reclaimable.rows.map((r) => r.reclaimable_id),
  );
  const { rows } = await client.query<WaitingRow>(SELECT_SQL, [
    now,
    snapshotsAllowed(usage, limits),
    limit,
  ]);
  const { take, level } = await fitWaiting(client, now, limits, rows);
  const runs = await takeRows(
    client,
    now,
    rows.filter((r) => take.has(r.id)),
  );
  return { runs, level };
}

/**
 * Claims up to `limit` waiting runs for this worker and reserves their credits.
 * Runs that must not be sent any more become skipped. The worker has 5 minutes
 * to call markSubmitted, releaseRuns or recordFailure for each run.
 */
export async function claimRuns(
  now: Date,
  limit: number,
  limits: SpendLimits,
): Promise<{ runs: ClaimedRun[]; level: SpendLevel }> {
  // Before the transaction: no second connection while the advisory lock is held.
  const withoutTracking = await ownersWithoutTracking();
  const claimed = await inTransaction((client) =>
    claimBatch(client, now, limit, limits, withoutTracking),
  );
  await maybeSendSpendAlert(claimed.level, now);
  return claimed;
}

// --- State of a submitted run -------------------------------------------------

/**
 * Stores the task id of the vendor. The first poll is due 30 seconds later. The
 * run must still be the attempt that was sent: submitted, no task id, the same
 * idempotency key. When it is not, the task (which is paid) is not stored, and
 * one line is logged.
 */
export async function markSubmitted(
  runId: string,
  taskId: string,
  idempotencyKey: string,
): Promise<void> {
  const { rowCount } = await pool.query(
    `UPDATE ai_tracking_runs
     SET vendor_task_id = $2, submitted_at = NOW(),
         lease_until = NOW() + $4::int * interval '1 millisecond'
     WHERE id = $1 AND status = 'submitted' AND vendor_task_id IS NULL AND idempotency_key = $3`,
    [runId, taskId, idempotencyKey, POLL_DELAY_MS],
  );
  if (!rowCount) {
    console.error(`[ai-tracking] the task id of run ${runId} was not stored: the run has changed`);
  }
}

/**
 * Gives claimed runs back after the vendor refused the batch. `attempts` stays,
 * so the next claim makes the same idempotency key.
 */
export async function releaseRuns(runIds: string[]): Promise<void> {
  if (runIds.length === 0) return;
  // Locks in id order: 2 calls that share rows cannot deadlock.
  await pool.query(
    `WITH mine AS (
       SELECT id FROM ai_tracking_runs
       WHERE id = ANY($1::uuid[]) AND status = 'submitted' AND vendor_task_id IS NULL
       ORDER BY id FOR UPDATE
     )
     UPDATE ai_tracking_runs r SET status = 'pending', lease_until = NULL, credits_reserved = 0
     FROM mine WHERE r.id = mine.id`,
    [runIds],
  );
}

export interface PollableRun {
  runId: string;
  taskId: string;
  domainId: string;
  runDate: string;
  kind: AiRunKind;
}

/**
 * The submitted runs whose next poll is due, the longest waiting first. Each
 * one is leased for 90 seconds, so another worker does not get it and a task
 * that stays pending goes behind the others.
 */
export async function listPollable(now: Date, limit: number): Promise<PollableRun[]> {
  const { rows } = await pool.query<PollableRun>(
    `WITH due AS (
       SELECT id, lease_until FROM ai_tracking_runs
       WHERE status = 'submitted' AND vendor_task_id IS NOT NULL AND lease_until <= $1
       ORDER BY lease_until, id LIMIT $2
       FOR UPDATE SKIP LOCKED
     ), leased AS (
       UPDATE ai_tracking_runs r SET lease_until = $3
       FROM due WHERE r.id = due.id
       RETURNING r.id, r.vendor_task_id, r.domain_id, r.run_date, r.kind, due.lease_until AS due_at
     )
     SELECT id AS "runId", vendor_task_id AS "taskId", domain_id AS "domainId",
            run_date::text AS "runDate", kind
     FROM leased ORDER BY due_at, id`,
    [now, limit, new Date(now.getTime() + POLL_LEASE_MS)],
  );
  return rows;
}

/** Fails the runs that got no answer in 20 hours. Returns how many. */
export async function expireStale(now: Date): Promise<number> {
  const { rowCount } = await pool.query(
    `WITH stale AS (
       SELECT id FROM ai_tracking_runs
       WHERE status = 'submitted' AND submitted_at < $2
       FOR UPDATE SKIP LOCKED
     )
     UPDATE ai_tracking_runs r
     SET status = 'failed', error = 'expired', completed_at = $1,
         lease_until = NULL, credits_reserved = 0
     FROM stale WHERE r.id = stale.id`,
    [now, new Date(now.getTime() - EXPIRE_MS)],
  );
  return rowCount ?? 0;
}
