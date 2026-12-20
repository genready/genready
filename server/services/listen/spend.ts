/**
 * The money guard of Listen (Bright Data). It uses the ledger of AI tracking
 * (ai_spend_daily) with 2 kinds of its own, so the cloro cap never counts it.
 * The ledger holds counts: records, and SERP calls. Dollars come from the prices.
 */
import type { PoolClient } from '@neondatabase/serverless';
import { pool } from '../../db';
import { sendOpsAlert } from '../opsAlert';
import { billingMonthStart, todayUtc } from '../aiTracking/schedule';
import { spendLevel, type SpendLevel } from '../aiTracking/spend';
import { listenLimits, type ListenLimits } from './config';

export const LISTEN_SPEND_KINDS = { records: 'listen', serp: 'listen_serp' } as const;

export interface ListenCounts {
  records: number;
  serp: number;
}

/** Added to 85 and 100, so the rows never collide with the cloro alert rows. */
const ALERT_BASE = 1000;
const ALERT_LEVELS = { high: 85, capped: 100 } as const;
/** Slack for floating point in the dollar comparison. */
const EPSILON = 1e-9;

export function listenLevel(usedUsd: number, limits: ListenLimits): SpendLevel {
  return spendLevel(usedUsd, limits.capUsd);
}

function countsToUsd(counts: ListenCounts, limits: ListenLimits): number {
  return (
    (counts.records * limits.usdPer1kRecords) / 1000 + (counts.serp * limits.usdPer1kSerp) / 1000
  );
}

/** A sum the guard counts must be a finite number of 0 or more. Anything else throws: the guard never fails open. */
function toCount(value: unknown): number {
  const n = value === null || value === undefined || value === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error('[listen] spend sum is not a number');
  return n;
}

/** Dollars spent on Listen in the billing month of `now`, from the ledger. Throws on a bad sum. */
export async function listenUsedUsd(
  client: PoolClient,
  now: Date,
  limits: ListenLimits,
): Promise<number> {
  const { rows } = await client.query(
    `SELECT kind, COALESCE(SUM(credits), 0) AS credits FROM ai_spend_daily
     WHERE day >= $1::date AND kind = ANY($2::text[]) GROUP BY kind`,
    [
      billingMonthStart(now, limits.billingDay).toISOString().slice(0, 10),
      Object.values(LISTEN_SPEND_KINDS),
    ],
  );
  const counts: ListenCounts = { records: 0, serp: 0 };
  for (const row of rows) {
    if (row.kind === LISTEN_SPEND_KINDS.records) counts.records = toCount(row.credits);
    else if (row.kind === LISTEN_SPEND_KINDS.serp) counts.serp = toCount(row.credits);
  }
  return countsToUsd(counts, limits);
}

/**
 * One caller at a time reads the spend and decides. Take it before canSpend, in
 * the same transaction: 2 calls that read the same usage could pass the cap together.
 */
export async function lockListenSpend(client: PoolClient): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('listen_spend'))`);
}

/** True when the month spend plus the estimate stays at or under the cap. */
export async function canSpend(
  client: PoolClient,
  now: Date,
  limits: ListenLimits,
  estimate: ListenCounts,
): Promise<boolean> {
  const used = await listenUsedUsd(client, now, limits);
  return used + countsToUsd(estimate, limits) <= limits.capUsd * (1 + EPSILON);
}

/** Adds the counts to the ledger rows of (UTC day, kind). Atomic; runs in the caller's transaction. */
export async function recordListenSpend(
  client: PoolClient,
  now: Date,
  used: ListenCounts,
): Promise<void> {
  for (const n of [used.records, used.serp]) {
    if (!Number.isInteger(n) || n < 0) {
      throw new RangeError(`[listen] invalid count to record: ${String(n)}`);
    }
  }
  const rows = [
    [LISTEN_SPEND_KINDS.records, used.records],
    [LISTEN_SPEND_KINDS.serp, used.serp],
  ] as const;
  for (const [kind, count] of rows) {
    if (count === 0) continue;
    await client.query(
      `INSERT INTO ai_spend_daily (day, kind, credits) VALUES ($1, $2, $3)
       ON CONFLICT (day, kind) DO UPDATE SET credits = ai_spend_daily.credits + EXCLUDED.credits`,
      [todayUtc(now), kind, count],
    );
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
      ? 'The cap is reached. Listen is paused until next billing month or until you raise the cap.'
      : 'The spend has passed 85% of the cap.';
  return `Listen spend (Bright Data) for the billing month from ${month}: ${used} of the $${capUsd.toFixed(2)} cap.\n${state}\nRaise BRIGHTDATA_MONTHLY_CAP_USD in .env to continue.`;
}

/** The used amount in dollars, or null when it cannot be read. Never throws. */
async function readUsedUsd(now: Date, limits: ListenLimits): Promise<number | null> {
  try {
    const client = await pool.connect();
    try {
      return await listenUsedUsd(client, now, limits);
    } finally {
      client.release();
    }
  } catch {
    return null;
  }
}

/**
 * After the cap was raised in the middle of a month, the next 85% and 100% of
 * the new cap must send a mail again. Same rule as the cloro alerts, on the
 * levels 1085 and 1100.
 */
async function resetStaleAlerts(month: string, usedPercent: number): Promise<void> {
  await pool.query(
    `DELETE FROM ai_spend_alerts
     WHERE billing_month = $1 AND ((level = $3 AND $2::float8 < 95) OR (level = $4 AND $2::float8 < 80))`,
    [month, usedPercent, ALERT_BASE + ALERT_LEVELS.capped, ALERT_BASE + ALERT_LEVELS.high],
  );
}

/**
 * One mail per billing month and level. Insert first, send second. A capped
 * call also sends the 85 alert when it is missing. Any call except capped
 * first clears alert rows that a raised cap made stale. Never throws.
 */
export async function maybeSendListenAlert(level: SpendLevel, now: Date): Promise<void> {
  const limits = listenLimits();
  const month = billingMonthStart(now, limits.billingDay).toISOString().slice(0, 10);
  let usedUsd: number | null = null;
  if (level !== 'capped') {
    usedUsd = await readUsedUsd(now, limits);
    if (usedUsd !== null) {
      try {
        await resetStaleAlerts(month, (usedUsd / limits.capUsd) * 100);
      } catch (err) {
        console.error(
          '[listen] spend alert reset failed:',
          err instanceof Error ? err.name : 'unknown',
        );
      }
    }
  }
  if (level === 'ok') return;
  const levels: ('high' | 'capped')[] = level === 'capped' ? ['high', 'capped'] : ['high'];
  for (const l of levels) {
    try {
      if (!(await claimAlert(month, ALERT_BASE + ALERT_LEVELS[l]))) continue;
      usedUsd ??= await readUsedUsd(now, limits);
      await sendOpsAlert(
        `Listen spend ${ALERT_LEVELS[l]}%`,
        alertText(l, usedUsd, limits.capUsd, month),
      );
    } catch (err) {
      console.error('[listen] spend alert failed:', err instanceof Error ? err.name : 'unknown');
    }
  }
}
