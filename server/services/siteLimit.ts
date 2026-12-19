import { effectiveSiteLimit } from '../../shared/plans';
import { pool } from '../db';
import { inTransaction } from './aiTracking/transaction';
import { resolveEffectivePlan } from './usageService';

/** A live (not archived) site of one account. */
export interface SiteRow {
  id: string;
  createdAt: Date;
  pausedAt: Date | null;
}

const byCreatedAt = (a: SiteRow, b: SiteRow) => a.createdAt.getTime() - b.createdAt.getTime();
const byPausedAt = (a: SiteRow, b: SiteRow) =>
  (a.pausedAt?.getTime() ?? 0) - (b.pausedAt?.getTime() ?? 0);

/**
 * Picks the sites that stay active under the limit.
 * 1. No limit: all sites.
 * 2. The picked sites that are live, when they fit: those come first.
 *    Otherwise (no pick, or it does not fit) the list starts empty.
 * 3. Free places go to the other sites: unpaused first (oldest creation date
 *    first), then paused (oldest pause first). With no pause on any site this
 *    keeps the oldest sites by creation date.
 */
export function chooseKeptSites(
  sites: readonly SiteRow[],
  pick: readonly string[] | null,
  limit: number | null,
): Set<string> {
  if (limit === null) return new Set(sites.map((s) => s.id));

  const picked = new Set(pick ?? []);
  const pickMembers = sites.filter((s) => picked.has(s.id));
  const base = pickMembers.length <= limit ? pickMembers : [];
  const inBase = new Set(base.map((s) => s.id));
  const rest = sites.filter((s) => !inBase.has(s.id));
  const unpaused = rest.filter((s) => s.pausedAt === null).sort(byCreatedAt);
  const paused = rest.filter((s) => s.pausedAt !== null).sort(byPausedAt);
  const fill = [...unpaused, ...paused].slice(0, limit - base.length);
  return new Set([...base, ...fill].map((s) => s.id));
}

interface UserPlanRow {
  plan: string | null;
  role: string | null;
  site_pick: string[] | null;
  trial_ends_at: Date | null;
}

interface SiteDbRow {
  id: string;
  created_at: Date;
  paused_at: Date | null;
}

/**
 * Pauses the live sites over the plan limit and resumes the ones that fit
 * again. Data is never deleted. One transaction with a lock on the account, so
 * 2 plan changes of the same account do not race. Safe to call again: a site
 * that is already paused keeps its first pause time.
 */
export async function applySiteLimit(
  userId: string,
  now: Date = new Date(),
): Promise<{ paused: string[]; resumed: string[] }> {
  const result = await inTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('site-limit:' || $1, 0))`, [
      userId,
    ]);
    const { rows: users } = await client.query<UserPlanRow>(
      'SELECT plan, role, site_pick, trial_ends_at FROM users WHERE id = $1',
      [userId],
    );
    const user = users[0];
    if (!user) return { paused: [] as string[], resumed: [] as string[] };

    const { rows } = await client.query<SiteDbRow>(
      'SELECT id, created_at, paused_at FROM domains WHERE user_id = $1 AND archived_at IS NULL',
      [userId],
    );
    const sites: SiteRow[] = rows.map((r) => ({
      id: r.id,
      createdAt: new Date(r.created_at),
      pausedAt: r.paused_at ? new Date(r.paused_at) : null,
    }));

    const plan = resolveEffectivePlan(user.plan, user.role ?? undefined);
    const trialEndsAt = user.trial_ends_at ? new Date(user.trial_ends_at) : null;
    const limit = effectiveSiteLimit(plan, trialEndsAt, now);
    const kept = chooseKeptSites(sites, user.site_pick, limit);

    const toPause = sites.filter((s) => !kept.has(s.id) && s.pausedAt === null).map((s) => s.id);
    const toResume = sites.filter((s) => kept.has(s.id) && s.pausedAt !== null).map((s) => s.id);

    if (toPause.length > 0) {
      await client.query(
        'UPDATE domains SET paused_at = $1 WHERE id = ANY($2::uuid[]) AND paused_at IS NULL',
        [now, toPause],
      );
    }
    if (toResume.length > 0) {
      await client.query('UPDATE domains SET paused_at = NULL WHERE id = ANY($1::uuid[])', [
        toResume,
      ]);
    }
    return { paused: toPause, resumed: toResume };
  });

  if (result.paused.length > 0 || result.resumed.length > 0) {
    console.log(
      `[site-limit] user ${userId}: paused ${result.paused.length}, resumed ${result.resumed.length}`,
    );
  }
  return result;
}

/** Stores the sites the user chose to keep. The caller validated the ids. Does not apply the limit. */
export async function saveSitePick(userId: string, domainIds: readonly string[]): Promise<void> {
  await pool.query('UPDATE users SET site_pick = $2::uuid[] WHERE id = $1', [
    userId,
    [...new Set(domainIds)],
  ]);
}

/** Live sites of the account: active (not paused) and paused. */
export async function liveSiteCount(userId: string): Promise<{ active: number; paused: number }> {
  const { rows } = await pool.query<{ active: string; paused: string }>(
    `SELECT COUNT(*) FILTER (WHERE paused_at IS NULL) AS active,
            COUNT(*) FILTER (WHERE paused_at IS NOT NULL) AS paused
     FROM domains WHERE user_id = $1 AND archived_at IS NULL`,
    [userId],
  );
  return { active: Number(rows[0]?.active ?? 0), paused: Number(rows[0]?.paused ?? 0) };
}

/** IDs of the live (not archived) sites of the account, paused or not. */
export async function listLiveSiteIds(userId: string): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM domains WHERE user_id = $1 AND archived_at IS NULL',
    [userId],
  );
  return rows.map((r) => r.id);
}
