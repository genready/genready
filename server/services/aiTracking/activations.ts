/**
 * The start limit of the tracking. A start sends the runs of a whole day at once,
 * so an account can start at most the sites of its plan + 2 in 30 days. A site
 * that is deleted and added again counts again, but when the same hostname
 * started in the 30 days, the new start has no runs on its first day.
 *
 * A start is the first track run of a domain. An archived domain keeps its runs,
 * so it still counts. An active profile without runs counts as a start of today,
 * until its domain is deleted: then it never gets runs.
 * No column holds the starts, so no migration is needed.
 */
import type { PoolClient } from '@neondatabase/serverless';
import { getPlanLimits } from '../../../shared/plans';
import { pool } from '../../db';
import { resolveEffectivePlan } from '../usageService';
import { addDays, todayUtc } from './schedule';

export const START_WINDOW_DAYS = 30;
const EXTRA_STARTS = 2;

interface Owner {
  plan: string | null;
  role: string;
}

/** Null: no limit (the internal plan and an admin). */
export function startLimitOf(owner: Owner): number | null {
  const sites = getPlanLimits(resolveEffectivePlan(owner.plan, owner.role)).monitoredDomains;
  return sites === null ? null : sites + EXTRA_STARTS;
}

export interface StartWindow {
  /** The start days (UTC) of the other domains of the account in the window, ascending. */
  startDays: string[];
  /** A domain of the account with the same hostname started in the window. */
  sameHost: boolean;
}

export type StartDecision =
  { allowed: true; firstDay: boolean } | { allowed: false; nextStart: string };

export function decideStart(limit: number | null, window: StartWindow): StartDecision {
  const firstDay = !window.sameHost;
  const { startDays } = window;
  if (limit === null || startDays.length < limit) return { allowed: true, firstDay };
  // A start is free again when the oldest starts over the limit leave the window.
  const leaving = startDays[startDays.length - limit];
  return { allowed: false, nextStart: addDays(leaving, START_WINDOW_DAYS) };
}

export async function readStartWindow(
  client: Pick<PoolClient, 'query'>,
  userId: string,
  domainId: string,
  now: Date,
): Promise<StartWindow> {
  const today = todayUtc(now);
  const { rows } = await client.query<{ start_days: string[] | null; same_host: boolean }>(
    `WITH starts AS (
       SELECT d.hostname,
              COALESCE(
                (SELECT MIN(r.run_date) FROM ai_tracking_runs r
                 WHERE r.domain_id = d.id AND r.kind = 'track'),
                CASE WHEN p.status = 'active' AND d.archived_at IS NULL THEN $3::date END
              ) AS start_day
       FROM domains d LEFT JOIN ai_tracking_profiles p ON p.domain_id = d.id
       WHERE d.user_id = $1 AND d.id <> $2
     )
     SELECT ARRAY_AGG(start_day::text ORDER BY start_day) AS start_days,
            COALESCE(BOOL_OR(hostname = (SELECT hostname FROM domains WHERE id = $2)), false)
              AS same_host
     FROM starts WHERE start_day > $4::date`,
    [userId, domainId, today, addDays(today, -START_WINDOW_DAYS)],
  );
  return { startDays: rows[0]?.start_days ?? [], sameHost: rows[0]?.same_host ?? false };
}

/**
 * Decides the start of a domain in the transaction of the caller. The lock of
 * the account makes 2 starts of the same account wait for each other, so both
 * cannot take the last free start.
 */
export async function checkStart(
  client: Pick<PoolClient, 'query'>,
  owner: Owner & { userId: string },
  domainId: string,
  now: Date,
): Promise<StartDecision> {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('ai-tracking-start:' || $1, 0))`,
    [owner.userId],
  );
  const window = await readStartWindow(client, owner.userId, domainId, now);
  return decideStart(startLimitOf(owner), window);
}

/** For the overview: the limit and the day of the next start, or null when the domain may start. */
export async function startBlockOf(
  userId: string,
  domainId: string,
  now: Date,
): Promise<{ limit: number; nextStart: string } | null> {
  const { rows } = await pool.query<Owner>('SELECT plan, role FROM users WHERE id = $1', [userId]);
  const limit = rows[0] ? startLimitOf(rows[0]) : null;
  if (limit === null) return null;
  const decision = decideStart(limit, await readStartWindow(pool, userId, domainId, now));
  return decision.allowed ? null : { limit, nextStart: decision.nextStart };
}
