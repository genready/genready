import { eq, lte, and, isNull, inArray } from 'drizzle-orm';
import { pool, db } from './db';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import { aiBotSites, cloudflareDomainLinks } from '@shared/schemas/aiBots';
import { LOST_PLAN_DAYS, PAGE_ROWS_KEPT_DAYS, TOTALS_KEPT_MONTHS } from '@shared/aiBots';
import { hasFeature } from '@shared/plans';
import { addDays, todayUtc } from './services/aiTracking/schedule';
import { resolveEffectivePlan } from './services/usageService';

// The retention of the AI bot visits. Log lines, if any, hold ids and error
// labels only: no row holds an IP address or a token.

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 5_000;
/** 100,000 rows a table and run, so one run always ends. The next hourly run deletes the rest. */
const MAX_BATCHES = 20;

/** The day `months` before `day` (YYYY-MM-DD). A shorter month gives its last day. */
function monthsBefore(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/**
 * Sets `historyLostAt` on every AI bot site whose owner lacks the
 * `analytics.aiBots` feature, and clears it for owners who have it. Covers
 * all sites, archived domains too. It makes no Cloudflare call and ignores
 * the feature switch, so the 90-day clock runs with the feature off. A mark
 * that is already set keeps its first date. The owner is the owner of the
 * domain.
 */
export async function markLostAiBots(
  now: Date = new Date(),
): Promise<{ marked: number; cleared: number }> {
  const all = await db
    .select({
      domainId: aiBotSites.domainId,
      historyLostAt: aiBotSites.historyLostAt,
      plan: users.plan,
      role: users.role,
    })
    .from(aiBotSites)
    .innerJoin(domains, eq(domains.id, aiBotSites.domainId))
    .innerJoin(users, eq(users.id, domains.userId));
  const mark: string[] = [];
  const clear: string[] = [];
  for (const site of all) {
    const has = hasFeature(
      resolveEffectivePlan(site.plan, site.role ?? undefined),
      'analytics.aiBots',
    );
    if (!has && !site.historyLostAt) mark.push(site.domainId);
    else if (has && site.historyLostAt) clear.push(site.domainId);
  }
  if (mark.length > 0) {
    await db
      .update(aiBotSites)
      .set({ historyLostAt: now, updatedAt: now })
      .where(and(inArray(aiBotSites.domainId, mark), isNull(aiBotSites.historyLostAt)));
  }
  if (clear.length > 0) {
    await db
      .update(aiBotSites)
      .set({ historyLostAt: null, updatedAt: now })
      .where(inArray(aiBotSites.domainId, clear));
  }
  return { marked: mark.length, cleared: clear.length };
}

/**
 * Deletes in batches until a short batch. Returns the domains that had a
 * row, and whether the table is empty of matches (false when the limit of
 * batches ended the loop).
 */
async function deleteBatches(
  sql: string,
  params: (batch: number) => unknown[],
): Promise<{ domains: Set<string>; done: boolean }> {
  const found = new Set<string>();
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const { rows } = await pool.query(sql, params(batch));
    for (const row of rows as { domain_id: string }[]) found.add(row.domain_id);
    if (rows.length < BATCH) return { domains: found, done: true };
  }
  return { domains: found, done: false };
}

const LOST_DELETE: Record<'ai_bot_daily' | 'ai_bot_page_daily', string> = {
  ai_bot_daily: `DELETE FROM ai_bot_daily WHERE (domain_id, source, date, bot) IN (
       SELECT domain_id, source, date, bot FROM ai_bot_daily
        WHERE domain_id = ANY($1::uuid[]) LIMIT $2)
     RETURNING domain_id`,
  ai_bot_page_daily: `DELETE FROM ai_bot_page_daily WHERE (domain_id, source, date, bot, path_hash, status) IN (
       SELECT domain_id, source, date, bot, path_hash, status FROM ai_bot_page_daily
        WHERE domain_id = ANY($1::uuid[]) LIMIT $2)
     RETURNING domain_id`,
};

/**
 * The visit rows of sites whose owner lost the feature 90 or more days ago.
 * The link's `historyLoadedAt` and `lastSyncedDay` go back to null, so an
 * upgrade later loads the history again. It does not matter whether the
 * first load finished: a load that failed partway leaves rows too. When the
 * batch limit ends a table early, the links stay as they are and the next
 * run goes on. Returns the number of sites that had something to purge, so a
 * site purged earlier does not count again.
 */
export async function purgeLostAiBots(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - LOST_PLAN_DAYS * DAY_MS);
  const expired = await db
    .select({ domainId: aiBotSites.domainId })
    .from(aiBotSites)
    .where(lte(aiBotSites.historyLostAt, cutoff));
  if (expired.length === 0) return 0;
  const ids = expired.map((s) => s.domainId);

  const hadRows = new Set<string>();
  let complete = true;
  for (const sql of Object.values(LOST_DELETE)) {
    const result = await deleteBatches(sql, () => [ids, BATCH]);
    for (const id of result.domains) hadRows.add(id);
    complete = complete && result.done;
  }

  const linked = await db
    .select({
      domainId: cloudflareDomainLinks.domainId,
      historyLoadedAt: cloudflareDomainLinks.historyLoadedAt,
      lastSyncedDay: cloudflareDomainLinks.lastSyncedDay,
    })
    .from(cloudflareDomainLinks)
    .where(inArray(cloudflareDomainLinks.domainId, ids));
  const stateful = new Set(
    linked.filter((l) => l.historyLoadedAt || l.lastSyncedDay).map((l) => l.domainId),
  );
  const touched = ids.filter((id) => hadRows.has(id) || stateful.has(id));
  if (touched.length === 0) return 0;
  if (complete) {
    await db
      .update(cloudflareDomainLinks)
      .set({ historyLoadedAt: null, lastSyncedDay: null, updatedAt: now })
      .where(inArray(cloudflareDomainLinks.domainId, touched));
  }
  return touched.length;
}

const OLD_DELETE = {
  pages: `DELETE FROM ai_bot_page_daily WHERE (domain_id, source, date, bot, path_hash, status) IN (
       SELECT domain_id, source, date, bot, path_hash, status FROM ai_bot_page_daily
        WHERE date < $1 ORDER BY date LIMIT $2)`,
  totals: `DELETE FROM ai_bot_daily WHERE (domain_id, source, date, bot) IN (
       SELECT domain_id, source, date, bot FROM ai_bot_daily
        WHERE date < $1 ORDER BY date LIMIT $2)`,
};

/**
 * Page rows older than 90 days and daily totals older than 16 months. This
 * is the retention the privacy page promises. Same batches as the answer
 * texts. Returns how many rows are gone.
 */
export async function purgeOldAiBotRows(now: Date = new Date()): Promise<number> {
  const today = todayUtc(now);
  const jobs = [
    { sql: OLD_DELETE.pages, cutoff: addDays(today, -PAGE_ROWS_KEPT_DAYS) },
    { sql: OLD_DELETE.totals, cutoff: monthsBefore(today, TOTALS_KEPT_MONTHS) },
  ];
  let total = 0;
  for (const { sql, cutoff } of jobs) {
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const { rowCount } = await pool.query(sql, [cutoff, BATCH]);
      const deleted = rowCount ?? 0;
      total += deleted;
      if (deleted < BATCH) break;
    }
  }
  return total;
}
