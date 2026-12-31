/**
 * The money guard of AI visibility tracking. Credits are counted in the month
 * of completed_at, for rows of any status (a final failure or an expiry also
 * sets completed_at). Rows that are not complete yet still count their
 * credits_charged (pending, submitted) and their reservation (submitted), so
 * no money is ever invisible. All limits are compared in whole credits, never
 * in accumulated dollars.
 */
import type { PoolClient } from '../../dbTypes';
import { pool } from '../../db';
import {
  AI_RUN_KINDS,
  ENGINE_CREDITS,
  SNAPSHOT_PROMPTS,
  type AiRunKind,
} from '../../../shared/aiTracking';
import { sendOpsAlert } from '../opsAlert';
import { billingMonthStart, todayUtc } from './schedule';
import { spendLimits, type SpendLimits } from './config';

export type SpendLevel = 'ok' | 'high' | 'capped';

export interface SpendUsage {
  monthCredits: number;
  snapshotMonthCredits: number;
  snapshotsToday: number;
}

export interface BatchCandidate {
  runId: string;
  kind: AiRunKind;
  credits: number;
}

const HIGH_RATIO = 0.85;
/** Slack for floating point in dollar comparisons and in cap / price. */
const EPSILON = 1e-9;
const CREDIT_EPSILON = 1e-6;
/** The cheapest answer: when less than this is left, nothing can be sent any more. */
const MIN_ENGINE_CREDITS = Math.min(...Object.values(ENGINE_CREDITS));
/** A whole snapshot: every prompt on every engine. */
const SNAPSHOT_CREDITS =
  SNAPSHOT_PROMPTS * Object.values(ENGINE_CREDITS).reduce((sum, credits) => sum + credits, 0);
/** Percent of the cap. 70 leaves time to buy a larger plan before snapshots stop at 85. */
const ALERT_LEVELS = [70, 85, 100] as const;
type AlertLevel = (typeof ALERT_LEVELS)[number];

export function creditsToUsd(credits: number, usdPer1k: number): number {
  return (credits * usdPer1k) / 1000;
}

export function spendLevel(usedUsd: number, capUsd: number): SpendLevel {
  if (usedUsd >= capUsd * (1 - EPSILON)) return 'capped';
  if (usedUsd >= capUsd * (HIGH_RATIO - EPSILON)) return 'high';
  return 'ok';
}

/** The most whole credits that fit under `usd`. 249999.99999999997 counts as 250000. */
function creditsUnder(usd: number, usdPer1k: number): number {
  return Math.floor((usd / usdPer1k) * 1000 + CREDIT_EPSILON);
}

/**
 * The level of a month total. When no engine can fit any more (1 to 3 credits
 * below the cap), the level is capped, or the pause alert would never be sent.
 */
function levelOf(monthCredits: number, limits: SpendLimits): SpendLevel {
  const capCredits = creditsUnder(limits.capUsd, limits.usdPer1k);
  if (monthCredits >= capCredits || monthCredits + MIN_ENGINE_CREDITS > capCredits) return 'capped';
  return spendLevel(creditsToUsd(monthCredits, limits.usdPer1k), limits.capUsd);
}

function snapshotBudgetHasRoom(snapshotMonthCredits: number, limits: SpendLimits): boolean {
  const budget = creditsUnder(limits.snapshotMonthlyCapUsd, limits.usdPer1k);
  return snapshotMonthCredits + MIN_ENGINE_CREDITS <= budget;
}

/** False at level high or capped, or when the snapshot month budget has no room for the cheapest engine. */
export function snapshotsAllowed(usage: SpendUsage, limits: SpendLimits): boolean {
  return (
    levelOf(usage.monthCredits, limits) === 'ok' &&
    snapshotBudgetHasRoom(usage.snapshotMonthCredits, limits)
  );
}

/**
 * Pure. Keeps the order. A row that does not fit is dropped and a later,
 * cheaper row can still fit. The month total never passes the cap. `level`
 * is the level after the taken rows are added.
 */
export function fitBatch(
  candidates: readonly BatchCandidate[],
  usage: SpendUsage,
  limits: SpendLimits,
): { take: string[]; level: SpendLevel } {
  const capCredits = creditsUnder(limits.capUsd, limits.usdPer1k);
  const snapshotBudget = creditsUnder(limits.snapshotMonthlyCapUsd, limits.usdPer1k);
  const take: string[] = [];
  let month = usage.monthCredits;
  let snapshot = usage.snapshotMonthCredits;
  for (const c of candidates) {
    if (!Number.isFinite(c.credits) || c.credits <= 0) continue;
    if (month + c.credits > capCredits) continue;
    if (c.kind === 'snapshot') {
      const now: SpendUsage = { ...usage, monthCredits: month, snapshotMonthCredits: snapshot };
      if (!snapshotsAllowed(now, limits) || snapshot + c.credits > snapshotBudget) continue;
      snapshot += c.credits;
    }
    month += c.credits;
    take.push(c.runId);
  }
  return { take, level: levelOf(month, limits) };
}

/** Only the cloro kinds ($4 is AI_RUN_KINDS). Listen shares the table and has its own cap. */
const USAGE_SQL = `
  SELECT
    (SELECT COALESCE(SUM(credits), 0) FROM ai_spend_daily
        WHERE day >= $1::date AND kind = ANY($4::text[]))
      + (SELECT COALESCE(SUM(credits_reserved), 0) FROM ai_tracking_runs
          WHERE status = 'submitted' AND NOT (id = ANY($2::uuid[]))) AS month_credits,
    (SELECT COALESCE(SUM(credits), 0) FROM ai_spend_daily
        WHERE day >= $1::date AND kind = 'snapshot' AND kind = ANY($4::text[]))
      + (SELECT COALESCE(SUM(credits_reserved), 0) FROM ai_tracking_runs
          WHERE status = 'submitted' AND kind = 'snapshot' AND NOT (id = ANY($2::uuid[]))) AS snapshot_month_credits,
    (SELECT COALESCE(SUM(snapshots_started), 0) FROM ai_spend_daily
        WHERE day = $3::date AND kind = 'snapshot') AS snapshots_today`;

/** A sum the guard counts must be a finite number of 0 or more. Anything else throws: the guard never fails open. */
function toCount(value: unknown, name: string): number {
  const n = value === null || value === undefined || value === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(n) || n < 0)
    throw new Error(`[ai-tracking] spend sum ${name} is not a number`);
  return n;
}

/**
 * Spend of the current billing month: the ledger (ai_spend_daily, which
 * removing an account cannot lower) plus the reservations of submitted runs.
 * `excludeReservedRunIds` leaves the credits_reserved of those runs out (runs
 * the caller reclaims and offers again as candidates). Throws on a missing row
 * or a sum that is not a number.
 */
export async function readSpendUsage(
  client: PoolClient,
  now: Date,
  limits: SpendLimits,
  excludeReservedRunIds: readonly string[] = [],
): Promise<SpendUsage> {
  const { rows } = await client.query(USAGE_SQL, [
    billingMonthStart(now, limits.billingDay).toISOString().slice(0, 10),
    [...excludeReservedRunIds],
    todayUtc(now),
    [...AI_RUN_KINDS],
  ]);
  const row = rows[0];
  if (!row) throw new Error('[ai-tracking] spend usage query returned no row');
  return {
    monthCredits: toCount(row.month_credits, 'month_credits'),
    snapshotMonthCredits: toCount(row.snapshot_month_credits, 'snapshot_month_credits'),
    snapshotsToday: toCount(row.snapshots_today, 'snapshots_today'),
  };
}

/**
 * One decision about the spend at a time, until the transaction ends: 2 callers
 * that read the same usage could pass a limit together.
 */
export async function lockSpend(client: PoolClient): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('ai_tracking_spend'))`);
}

/**
 * True when one more free snapshot can start: the level is ok, the daily cap is
 * not reached, and the snapshot month budget has room for a whole snapshot next
 * to the pending runs of the started ones, which hold no reservation yet. Only
 * an answer after lockSpend in the same transaction stays true.
 */
export async function canStartSnapshot(
  client: PoolClient,
  now: Date,
  limits: SpendLimits,
): Promise<boolean> {
  const usage = await readSpendUsage(client, now, limits);
  if (usage.snapshotsToday >= limits.snapshotDailyCap) return false;
  if (levelOf(usage.monthCredits, limits) !== 'ok') return false;
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(e.credits), 0) AS open_credits
     FROM ai_tracking_runs r JOIN unnest($1::text[], $2::int[]) AS e(engine, credits)
       ON e.engine = r.engine
     WHERE r.status = 'pending' AND r.kind = 'snapshot'`,
    [Object.keys(ENGINE_CREDITS), Object.values(ENGINE_CREDITS)],
  );
  const open = toCount(rows[0]?.open_credits, 'open_credits');
  const budget = creditsUnder(limits.snapshotMonthlyCapUsd, limits.usdPer1k);
  return usage.snapshotMonthCredits + open + SNAPSHOT_CREDITS <= budget;
}

/** Adds charged credits to the ledger row of (UTC day, kind). Atomic; runs in the caller's transaction. */
export async function recordCharge(
  client: PoolClient,
  now: Date,
  kind: AiRunKind,
  credits: number,
): Promise<void> {
  if (!Number.isInteger(credits) || credits < 0) {
    throw new RangeError(`[ai-tracking] invalid credits to record: ${String(credits)}`);
  }
  if (credits === 0) return;
  await client.query(
    `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, $2, $3)
     ON CONFLICT (day, kind) DO UPDATE SET credits = ai_spend_daily.credits + EXCLUDED.credits`,
    [todayUtc(now), kind, credits],
  );
}

/** Counts one started free snapshot on the ledger row of (UTC day, 'snapshot'). Same rules as recordCharge. */
export async function recordSnapshotStart(client: PoolClient, now: Date): Promise<void> {
  await client.query(
    `INSERT INTO ai_spend_daily (day, kind, snapshots_started) VALUES ($1, $2, 1)
     ON CONFLICT (day, kind) DO UPDATE SET snapshots_started = ai_spend_daily.snapshots_started + 1`,
    [todayUtc(now), 'snapshot'],
  );
}

export async function getSpendStatus(
  now: Date = new Date(),
): Promise<{ level: SpendLevel; usedUsd: number; capUsd: number }> {
  const limits = spendLimits();
  const client = await pool.connect();
  try {
    const usage = await readSpendUsage(client, now, limits);
    return {
      level: levelOf(usage.monthCredits, limits),
      usedUsd: creditsToUsd(usage.monthCredits, limits.usdPer1k),
      capUsd: limits.capUsd,
    };
  } finally {
    client.release();
  }
}

/** Inserts the (month, level) row. True when this call made the row: only then is a mail due. */
async function claimAlert(billingMonth: string, level: number): Promise<boolean> {
  const { rows } = await pool.query(
    `INSERT INTO ai_spend_alerts (billing_month, level) VALUES ($1, $2)
     ON CONFLICT DO NOTHING RETURNING level`,
    [billingMonth, level],
  );
  return rows.length > 0;
}

const ALERT_STATE: Record<AlertLevel, string> = {
  70: 'The spend has passed 70% of the cap. AI snapshots stop at 85% and all AI tracking stops at 100%.',
  85: 'The spend has passed 85% of the cap. AI snapshots stop now.',
  100: 'The cap is reached. AI tracking is paused until next billing month or until you raise the cap.',
};

/** Only a larger plan adds credits: a higher cap alone does not. */
const NEXT_STEP = `To continue before the next billing month:
1. In your cloro account, buy a larger cloro plan.
2. In .env, set CLORO_MONTHLY_CAP_USD and CLORO_USD_PER_1K_CREDITS to the price of that plan, and raise AI_SNAPSHOT_MONTHLY_CAP_USD.
3. Restart the app.`;

/** What the mail says about the month. Null: the number cannot be read. */
interface AlertFacts {
  usedUsd: number | null;
  waitingSnapshots: number | null;
}

function alertText(level: AlertLevel, facts: AlertFacts, limits: SpendLimits, month: string) {
  const { usedUsd, waitingSnapshots } = facts;
  const used = usedUsd === null ? 'an unknown amount' : `$${usedUsd.toFixed(2)}`;
  const left =
    usedUsd === null
      ? 'an unknown number of'
      : creditsUnder(Math.max(0, limits.capUsd - usedUsd), limits.usdPer1k).toLocaleString('en-US');
  return [
    `AI tracking spend for the billing month from ${month}: ${used} of the $${limits.capUsd.toFixed(2)} cap, so ${left} credits are left.`,
    ALERT_STATE[level],
    `Free snapshots in the queue: ${waitingSnapshots ?? 'unknown'}.`,
    '',
    NEXT_STEP,
  ].join('\n');
}

/** The used amount in dollars, or null when it cannot be read. Never throws. */
async function readUsedUsd(now: Date): Promise<number | null> {
  try {
    return (await getSpendStatus(now)).usedUsd;
  } catch {
    return null;
  }
}

/** Snapshots that wait for a free place, or null when they cannot be read. Never throws. */
async function readWaitingSnapshots(): Promise<number | null> {
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*) AS waiting FROM ai_snapshots WHERE status = 'queued'`,
    );
    return toCount(rows[0]?.waiting, 'waiting');
  } catch {
    return null;
  }
}

/**
 * After the cap was raised in the middle of a month, the next 70%, 85% and 100%
 * of the new cap must send a mail again. Remove the alert rows of this month that
 * are more than 5 points above the used percentage. The gap stops repeated
 * mails when a released reservation moves the total a little.
 */
async function resetStaleAlerts(month: string, usedPercent: number): Promise<void> {
  await pool.query(
    `DELETE FROM ai_spend_alerts
     WHERE billing_month = $1
       AND ((level = 100 AND $2::float8 < 95) OR (level = 85 AND $2::float8 < 80)
         OR (level = 70 AND $2::float8 < 65))`,
    [month, usedPercent],
  );
}

/** The mails that are due. A later level brings the earlier ones that are missing. */
function dueAlerts(level: SpendLevel, usedPercent: number | null): readonly AlertLevel[] {
  if (level === 'capped') return ALERT_LEVELS;
  if (level === 'high') return [70, 85];
  return usedPercent !== null && usedPercent >= 70 - EPSILON ? [70] : [];
}

/**
 * One mail per billing month and level. Insert first, send second. Any call
 * except capped first clears alert rows that a raised cap made stale. Never throws.
 */
export async function maybeSendSpendAlert(level: SpendLevel, now: Date): Promise<void> {
  const limits = spendLimits();
  const month = billingMonthStart(now, limits.billingDay).toISOString().slice(0, 10);
  const usedUsd = await readUsedUsd(now);
  const usedPercent = usedUsd === null ? null : (usedUsd / limits.capUsd) * 100;
  if (level !== 'capped' && usedPercent !== null) {
    try {
      await resetStaleAlerts(month, usedPercent);
    } catch (err) {
      console.error(
        '[ai-tracking] spend alert reset failed:',
        err instanceof Error ? err.name : 'unknown',
      );
    }
  }
  for (const due of dueAlerts(level, usedPercent)) {
    try {
      if (!(await claimAlert(month, due))) continue;
      const facts = { usedUsd, waitingSnapshots: await readWaitingSnapshots() };
      await sendOpsAlert(`AI tracking spend ${due}%`, alertText(due, facts, limits, month));
    } catch (err) {
      console.error(
        '[ai-tracking] spend alert failed:',
        err instanceof Error ? err.name : 'unknown',
      );
    }
  }
}
