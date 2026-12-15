/**
 * The money guard of AI visibility tracking. Credits are counted in the month
 * of completed_at, for rows of any status (a final failure or an expiry also
 * sets completed_at). Rows that are not complete yet still count their
 * credits_charged (pending, submitted) and their reservation (submitted), so
 * no money is ever invisible. All limits are compared in whole credits, never
 * in accumulated dollars.
 */
import type { PoolClient } from '@neondatabase/serverless';
import { pool } from '../../db';
import { ENGINE_CREDITS, type AiRunKind } from '../../../shared/aiTracking';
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

const DAY_MS = 86_400_000;
const HIGH_RATIO = 0.85;
/** Slack for floating point in dollar comparisons and in cap / price. */
const EPSILON = 1e-9;
const CREDIT_EPSILON = 1e-6;
/** The cheapest answer: when less than this is left, nothing can be sent any more. */
const MIN_ENGINE_CREDITS = Math.min(...Object.values(ENGINE_CREDITS));
const ALERT_LEVELS = { high: 85, capped: 100 } as const;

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

const USAGE_SQL = `
  WITH usage AS (
    SELECT kind,
      (CASE WHEN completed_at >= $1
              OR (completed_at IS NULL AND status IN ('pending', 'submitted'))
            THEN credits_charged ELSE 0 END)
      + (CASE WHEN status = 'submitted' AND NOT (id = ANY($2::uuid[]))
              THEN credits_reserved ELSE 0 END) AS credits
    FROM ai_tracking_runs
    WHERE completed_at >= $1 OR status IN ('pending', 'submitted')
  )
  SELECT
    COALESCE(SUM(credits), 0)::bigint AS month_credits,
    COALESCE(SUM(credits) FILTER (WHERE kind = 'snapshot'), 0)::bigint AS snapshot_month_credits,
    (SELECT COUNT(*) FROM ai_snapshots
      WHERE status IN ('running', 'done') AND reused_from_user_id IS NULL
        AND requested_at >= $3 AND requested_at < $4)::int AS snapshots_today
  FROM usage`;

function toCount(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Spend of the current billing month. `excludeReservedRunIds` leaves the
 * credits_reserved of those rows out (rows the caller reclaims and offers
 * again as candidates). Their credits_charged still counts.
 */
export async function readSpendUsage(
  client: PoolClient,
  now: Date,
  limits: SpendLimits,
  excludeReservedRunIds: readonly string[] = [],
): Promise<SpendUsage> {
  const dayStart = new Date(`${todayUtc(now)}T00:00:00Z`);
  const dayEnd = new Date(dayStart.getTime() + DAY_MS);
  const { rows } = await client.query(USAGE_SQL, [
    billingMonthStart(now, limits.billingDay),
    [...excludeReservedRunIds],
    dayStart,
    dayEnd,
  ]);
  const row = rows[0] ?? {};
  return {
    monthCredits: toCount(row.month_credits),
    snapshotMonthCredits: toCount(row.snapshot_month_credits),
    snapshotsToday: toCount(row.snapshots_today),
  };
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

function alertText(
  level: 'high' | 'capped',
  usedUsd: number | null,
  capUsd: number,
  month: string,
): string {
  const used = usedUsd === null ? 'an unknown amount' : `$${usedUsd.toFixed(2)}`;
  const state =
    level === 'capped'
      ? 'The cap is reached. AI tracking is paused until next billing month or until you raise the cap.'
      : 'The spend is at 85% of the cap. AI snapshots stop now.';
  return `AI tracking spend for the billing month from ${month}: ${used} of the $${capUsd.toFixed(2)} cap.\n${state}\nRaise CLORO_MONTHLY_CAP_USD in .env to continue.`;
}

/**
 * One mail per billing month and level. Insert first, send second. A capped
 * call also sends the 85 alert when it is missing. Never throws.
 */
export async function maybeSendSpendAlert(level: SpendLevel, now: Date): Promise<void> {
  if (level === 'ok') return;
  const levels: ('high' | 'capped')[] = level === 'capped' ? ['high', 'capped'] : ['high'];
  for (const l of levels) {
    try {
      const limits = spendLimits();
      const month = billingMonthStart(now, limits.billingDay).toISOString().slice(0, 10);
      if (!(await claimAlert(month, ALERT_LEVELS[l]))) continue;
      const usedUsd = await getSpendStatus(now)
        .then((s) => s.usedUsd)
        .catch(() => null);
      await sendOpsAlert(
        `AI tracking spend ${ALERT_LEVELS[l]}%`,
        alertText(l, usedUsd, limits.capUsd, month),
      );
    } catch (err) {
      console.error(
        '[ai-tracking] spend alert failed:',
        err instanceof Error ? err.name : 'unknown',
      );
    }
  }
}
