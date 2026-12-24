import { effectiveSiteLimit } from '../../shared/plans';
import { chooseKeptSites, type SiteRow } from './chooseKeptSites';
import { pool } from '../db';
import { linkCloudflareSoon } from './aiBots/linkSoon';
import { inTransaction } from './aiTracking/transaction';
import { resolveEffectivePlan } from './usageService';

export { chooseKeptSites, type SiteRow } from './chooseKeptSites';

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
  // After the commit: the nightly sync skipped these sites while they were paused.
  if (result.resumed.length > 0) linkCloudflareSoon(userId);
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

/** A live site with its name, for the pending-change line. */
export interface LiveSite extends SiteRow {
  hostname: string;
}

/** Live (not archived) sites of the account, paused or not. */
export async function listLiveSites(userId: string): Promise<LiveSite[]> {
  const { rows } = await pool.query<{
    id: string;
    hostname: string;
    created_at: Date;
    paused_at: Date | null;
  }>(
    'SELECT id, hostname, created_at, paused_at FROM domains WHERE user_id = $1 AND archived_at IS NULL',
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    hostname: r.hostname,
    createdAt: new Date(r.created_at),
    pausedAt: r.paused_at ? new Date(r.paused_at) : null,
  }));
}
