import { z } from 'zod';
import { db, pool } from './db';
import { sessions, passwordResetTokens } from '@shared/schemas/auth';
import { appEvents } from '@shared/schemas/analytics';
import { ANALYTICS_RETENTION_DAYS } from './services/analyticsPrivacy';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import { lt, lte, eq, or, sql, and, isNull, inArray } from 'drizzle-orm';
import { searchConsoleDaily, searchConsoleDomainLinks } from '@shared/schemas/searchConsole';
import { markLostAiBots, purgeLostAiBots, purgeOldAiBotRows } from './cleanupAiBots';
import { GAP_WEEKS_KEPT } from '@shared/aiGaps';
import { ANSWER_TEXT_RETENTION_DAYS } from '@shared/aiTracking';
import { LISTEN_WEEKS_KEPT, POST_TEXT_DAYS } from '@shared/listen';
import { hasFeature } from '@shared/plans';
import { weekStartOf } from './services/aiTracking/analysis';
import { dbSizeAlertGb } from './services/aiTracking/config';
import { errorLabel } from './services/aiTracking/queue';
import { addDays } from './services/aiTracking/schedule';
import { sendOpsAlert } from './services/opsAlert';
import { resolveEffectivePlan } from './services/usageService';
import { storage } from './storage';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // Run every hour
const SECURITY_LOG_RETENTION_DAYS = 90;
const SEARCH_CONSOLE_HISTORY_GRACE_DAYS = 90;
const STALE_REPORT_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const ANSWER_TEXT_BATCH = 5_000;
/** 100,000 texts a run, so one run always ends. The next hourly run deletes the rest. */
const MAX_ANSWER_TEXT_BATCHES = 20;
const GAP_BATCH = 5_000;
/** Per table: 100,000 rows a run. The next hourly run deletes the rest. */
const MAX_GAP_BATCHES = 20;
const BYTES_PER_GB = 1e9;

async function cleanupExpiredSessions(): Promise<number> {
  const now = new Date();
  const result = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, now))
    .returning({ id: sessions.id });
  return result.length;
}

async function cleanupExpiredPasswordResetTokens(): Promise<number> {
  const now = new Date();
  const result = await db
    .delete(passwordResetTokens)
    .where(or(lt(passwordResetTokens.expiresAt, now), eq(passwordResetTokens.used, true)))
    .returning({ id: passwordResetTokens.id });
  return result.length;
}

/**
 * Analytics events older than the retention window. The privacy policy
 * promises this (12 months), so it runs with the rest of the hourly cleanup.
 */
export async function purgeOldAnalyticsEvents(now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - ANALYTICS_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  await db.delete(appEvents).where(lt(appEvents.createdAt, cutoff));
}

/**
 * Sets `historyLostAt` on every Search Console link whose owner lacks the
 * `searchConsole.history` feature, and clears it for owners who have it.
 * Covers all links: archived domains and revoked connections too. It makes no
 * Google call and ignores SEARCH_CONSOLE_ENABLED, so the 90-day clock runs
 * with the feature off. A mark that is already set keeps its first date.
 */
export async function markLostSearchConsoleHistory(
  now: Date = new Date(),
): Promise<{ marked: number; cleared: number }> {
  const all = await db
    .select({
      linkId: searchConsoleDomainLinks.id,
      historyLostAt: searchConsoleDomainLinks.historyLostAt,
      plan: users.plan,
      role: users.role,
    })
    .from(searchConsoleDomainLinks)
    .innerJoin(domains, eq(domains.id, searchConsoleDomainLinks.domainId))
    .innerJoin(users, eq(users.id, domains.userId));
  const mark: string[] = [];
  const clear: string[] = [];
  for (const link of all) {
    const has = hasFeature(
      resolveEffectivePlan(link.plan, link.role ?? undefined),
      'searchConsole.history',
    );
    if (!has && !link.historyLostAt) mark.push(link.linkId);
    else if (has && link.historyLostAt) clear.push(link.linkId);
  }
  if (mark.length > 0) {
    await db
      .update(searchConsoleDomainLinks)
      .set({ historyLostAt: now, updatedAt: now })
      .where(
        and(
          inArray(searchConsoleDomainLinks.id, mark),
          isNull(searchConsoleDomainLinks.historyLostAt),
        ),
      );
  }
  if (clear.length > 0) {
    await db
      .update(searchConsoleDomainLinks)
      .set({ historyLostAt: null, updatedAt: now })
      .where(inArray(searchConsoleDomainLinks.id, clear));
  }
  return { marked: mark.length, cleared: clear.length };
}

/**
 * Search Console daily rows of links whose owner lost the paid feature 90 or
 * more days ago. It does not matter whether the first load finished: a load
 * that failed partway leaves rows too. The link's `historyLoadedAt` and
 * `lastSyncedAt` go back to null, so an upgrade later loads the full history
 * again. Returns the number of links that had something to purge, so a link
 * purged earlier does not count again.
 */
export async function purgeLostSearchConsoleHistory(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - SEARCH_CONSOLE_HISTORY_GRACE_DAYS * 24 * 60 * 60 * 1000);
  const expired = await db
    .select({
      id: searchConsoleDomainLinks.id,
      domainId: searchConsoleDomainLinks.domainId,
      historyLoadedAt: searchConsoleDomainLinks.historyLoadedAt,
      lastSyncedAt: searchConsoleDomainLinks.lastSyncedAt,
    })
    .from(searchConsoleDomainLinks)
    .where(lte(searchConsoleDomainLinks.historyLostAt, cutoff));
  if (expired.length === 0) return 0;
  const deleted = await db
    .delete(searchConsoleDaily)
    .where(
      inArray(
        searchConsoleDaily.domainId,
        expired.map((l) => l.domainId),
      ),
    )
    .returning({ domainId: searchConsoleDaily.domainId });
  const hadRows = new Set(deleted.map((r) => r.domainId));
  const touched = expired.filter(
    (l) => l.historyLoadedAt || l.lastSyncedAt || hadRows.has(l.domainId),
  );
  if (touched.length === 0) return 0;
  await db
    .update(searchConsoleDomainLinks)
    .set({ historyLoadedAt: null, lastSyncedAt: null, updatedAt: now })
    .where(
      inArray(
        searchConsoleDomainLinks.id,
        touched.map((l) => l.id),
      ),
    );
  return touched.length;
}

/**
 * The texts of AI answers older than 90 days: the privacy policy promises this.
 * The facts and the sources of an answer stay. Deletes in batches, so no single
 * statement holds its locks for long. Returns how many texts are gone.
 */
export async function purgeOldAnswerTexts(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - ANSWER_TEXT_RETENTION_DAYS * DAY_MS);
  let total = 0;
  for (let batch = 0; batch < MAX_ANSWER_TEXT_BATCHES; batch++) {
    const { rowCount } = await pool.query(
      `DELETE FROM ai_answer_texts WHERE run_id IN (
         SELECT run_id FROM ai_answer_texts WHERE created_at < $1 ORDER BY created_at LIMIT $2)`,
      [cutoff, ANSWER_TEXT_BATCH],
    );
    const deleted = rowCount ?? 0;
    total += deleted;
    if (deleted < ANSWER_TEXT_BATCH) break;
  }
  return total;
}

/**
 * The text of Listen posts (title, excerpt, top comments) of weeks older than 90 days: the
 * rows stay, the text goes. Same batches as the answer texts. Returns how many posts changed.
 */
export async function purgeOldListenText(now: Date = new Date()): Promise<number> {
  const cutoff = addDays(now.toISOString().slice(0, 10), -POST_TEXT_DAYS);
  let total = 0;
  for (let batch = 0; batch < MAX_ANSWER_TEXT_BATCHES; batch++) {
    const { rowCount } = await pool.query(
      `UPDATE ai_listen_posts SET excerpt = NULL, title = NULL, top_comments = NULL
        WHERE id IN (
         SELECT id FROM ai_listen_posts
          WHERE week_start < $1
            AND (excerpt IS NOT NULL OR title IS NOT NULL OR top_comments IS NOT NULL)
          ORDER BY week_start LIMIT $2)`,
      [cutoff, ANSWER_TEXT_BATCH],
    );
    const changed = rowCount ?? 0;
    total += changed;
    if (changed < ANSWER_TEXT_BATCH) break;
  }
  return total;
}

/**
 * The stored gap lists and their build rows of weeks older than 26 weeks, and the Listen
 * posts and jobs of weeks older than 26 weeks. Same batches as the answer texts. Returns
 * how many rows are gone.
 */
export async function purgeOldGapWeeks(now: Date = new Date()): Promise<number> {
  const gapCutoff = addDays(weekStartOf(now), -GAP_WEEKS_KEPT * 7);
  const listenCutoff = addDays(weekStartOf(now), -LISTEN_WEEKS_KEPT * 7);
  const deleteBatch = [
    {
      cutoff: gapCutoff,
      sql: `DELETE FROM ai_gap_weeks WHERE (domain_id, week_start, place_key) IN (
         SELECT domain_id, week_start, place_key FROM ai_gap_weeks
          WHERE week_start < $1 ORDER BY week_start LIMIT $2)`,
    },
    {
      cutoff: gapCutoff,
      sql: `DELETE FROM ai_gap_builds WHERE (domain_id, week_start) IN (
         SELECT domain_id, week_start FROM ai_gap_builds
          WHERE week_start < $1 ORDER BY week_start LIMIT $2)`,
    },
    {
      cutoff: listenCutoff,
      sql: `DELETE FROM ai_listen_posts WHERE id IN (
         SELECT id FROM ai_listen_posts
          WHERE week_start < $1 ORDER BY week_start LIMIT $2)`,
    },
    {
      cutoff: listenCutoff,
      sql: `DELETE FROM ai_listen_jobs WHERE (domain_id, week_start) IN (
         SELECT domain_id, week_start FROM ai_listen_jobs
          WHERE week_start < $1 ORDER BY week_start LIMIT $2)`,
    },
  ];
  let total = 0;
  for (const { sql, cutoff } of deleteBatch) {
    for (let batch = 0; batch < MAX_GAP_BATCHES; batch++) {
      const { rowCount } = await pool.query(sql, [cutoff, GAP_BATCH]);
      const deleted = rowCount ?? 0;
      total += deleted;
      if (deleted < GAP_BATCH) break;
    }
  }
  return total;
}

/** Postgres sends a bigint as text. */
const byteCount = z.string().regex(/^\d+$/).transform(Number);
const databaseSizeRows = z.tuple([z.object({ bytes: byteCount })]);
const tableSizeRows = z.array(z.object({ name: z.string(), bytes: byteCount }));

const inGb = (bytes: number) => `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
const utcDay = (now: Date) => now.toISOString().slice(0, 10);

/** The UTC day of the last size mail. In memory: a second mail after a restart does no harm. */
let sizeAlertedOn: string | null = null;
/** The UTC day on which the daily steps succeeded. In memory: after a restart they run again. */
let textsPurgedOn: string | null = null;
let gapsPurgedOn: string | null = null;
let listenTextPurgedOn: string | null = null;
let sizeCheckedOn: string | null = null;

/**
 * Logs the size of the database and of its 5 largest tables. Over
 * DB_SIZE_ALERT_GB it also mails the operator, at most once per UTC day. Never
 * throws: without the permission, or with an odd answer, it logs one line, and
 * the next hourly run tries again.
 */
export async function checkDatabaseSize(now: Date = new Date()): Promise<void> {
  try {
    const [database, tables] = await Promise.all([
      pool.query('SELECT pg_database_size(current_database())::text AS bytes'),
      pool.query(
        `SELECT relname AS name, pg_total_relation_size(relid)::text AS bytes
         FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 5`,
      ),
    ]);
    const [{ bytes }] = databaseSizeRows.parse(database.rows);
    const largest = tableSizeRows
      .parse(tables.rows)
      .map((table) => `${table.name} ${inGb(table.bytes)}`)
      .join(', ');
    console.warn(`[db-size] database ${inGb(bytes)}; largest tables: ${largest}`);
    sizeCheckedOn = utcDay(now);
    const limitGb = dbSizeAlertGb();
    if (bytes <= limitGb * BYTES_PER_GB || sizeAlertedOn === utcDay(now)) return;
    sizeAlertedOn = utcDay(now);
    await sendOpsAlert(
      'The database is over its size limit',
      `The database is ${inGb(bytes)}. The limit for this mail is ${limitGb} GB (DB_SIZE_ALERT_GB).\nThe largest tables: ${largest}.`,
    );
  } catch (err) {
    // Never the message: it can hold names and values.
    console.warn(`[db-size] check failed: ${errorLabel(err)}`);
  }
}

/** The steps that succeed once a UTC day. An error in one stops nothing else. */
async function runDailySteps(now: Date): Promise<void> {
  const today = utcDay(now);
  if (textsPurgedOn !== today) {
    try {
      const removed = await purgeOldAnswerTexts(now);
      // At the limit there can be more, and after an error all are left: the next hour goes on.
      if (removed < ANSWER_TEXT_BATCH * MAX_ANSWER_TEXT_BATCHES) textsPurgedOn = today;
    } catch (err) {
      console.warn(`[cleanup] Purge of AI answer texts failed: ${errorLabel(err)}`);
    }
  }
  if (listenTextPurgedOn !== today) {
    try {
      const changed = await purgeOldListenText(now);
      if (changed < ANSWER_TEXT_BATCH * MAX_ANSWER_TEXT_BATCHES) listenTextPurgedOn = today;
    } catch (err) {
      console.warn(`[cleanup] Purge of Listen post text failed: ${errorLabel(err)}`);
    }
  }
  if (gapsPurgedOn !== today) {
    try {
      const removed = await purgeOldGapWeeks(now);
      // Under the limit of one table, so both tables are empty of old rows.
      if (removed < GAP_BATCH * MAX_GAP_BATCHES) gapsPurgedOn = today;
    } catch (err) {
      console.warn(`[cleanup] Purge of AI gap lists failed: ${errorLabel(err)}`);
    }
  }
  if (sizeCheckedOn !== today) await checkDatabaseSize(now);
}

/** One hourly run. Exported for tests. */
export async function runCleanup(): Promise<void> {
  try {
    const sessionsRemoved = await cleanupExpiredSessions();
    const tokensRemoved = await cleanupExpiredPasswordResetTokens();
    const securityLogsRemoved = await storage.deleteOldSecurityLogs(SECURITY_LOG_RETENTION_DAYS);
    await purgeOldAnalyticsEvents();
    // Their own try: a missing Search Console table (or any failure there)
    // must not stop the rest of the hourly cleanup. The plan pass runs first,
    // so the purge sees fresh marks. If the plan pass fails, a stale mark may
    // belong to an owner who is paid again, so that run skips the purge.
    let planPassOk = true;
    try {
      await markLostSearchConsoleHistory();
    } catch (err) {
      planPassOk = false;
      console.warn('[cleanup] Search Console history mark failed:', (err as Error)?.name);
    }
    if (planPassOk) {
      try {
        await purgeLostSearchConsoleHistory();
      } catch (err) {
        console.warn('[cleanup] Search Console history purge failed:', (err as Error)?.name);
      }
    } else {
      console.warn('[cleanup] Search Console history purge skipped: the plan pass failed');
    }

    // The AI bot visits follow the same plan: mark first, purge after a good mark.
    // The old-row purge needs no mark. Each step has its own try.
    let aiBotsMarkOk = true;
    try {
      await markLostAiBots();
    } catch (err) {
      aiBotsMarkOk = false;
      console.warn(`[cleanup] AI bot history mark failed: ${errorLabel(err)}`);
    }
    if (aiBotsMarkOk) {
      try {
        await purgeLostAiBots();
      } catch (err) {
        console.warn(`[cleanup] AI bot history purge failed: ${errorLabel(err)}`);
      }
    } else {
      console.warn('[cleanup] AI bot history purge skipped: the plan pass failed');
    }
    try {
      await purgeOldAiBotRows();
    } catch (err) {
      console.warn(`[cleanup] Purge of old AI bot rows failed: ${errorLabel(err)}`);
    }

    await runDailySteps(new Date());

    // Purge expired rate-limit windows (rows are worthless after reset_at)
    await db
      .execute(sql`DELETE FROM api_rate_limits WHERE reset_at < NOW() - INTERVAL '1 hour'`)
      .catch(() => {});

    if (sessionsRemoved > 0 || tokensRemoved > 0 || securityLogsRemoved > 0) {
      console.log(
        `[cleanup] Removed ${sessionsRemoved} expired sessions, ${tokensRemoved} expired/used password reset tokens, ${securityLogsRemoved} old security logs`,
      );
    }
  } catch (error) {
    console.warn('[cleanup] Error during cleanup:', (error as Error).message);
  }
}

let cleanupInterval: ReturnType<typeof setInterval> | null = null;
let staleReportInterval: ReturnType<typeof setInterval> | null = null;

export function startCleanupScheduler() {
  runCleanup();

  cleanupInterval = setInterval(runCleanup, CLEANUP_INTERVAL_MS);
  console.log('[cleanup] Scheduled cleanup job running every hour');

  // Sweep reports stuck in active states — a pm2 restart mid-analysis
  // otherwise strands them in 'processing' until the next restart.
  staleReportInterval = setInterval(() => {
    import('./workers/analysisWorker')
      .then((m) => m.cleanupStaleReports())
      .catch((err) => console.warn('[cleanup] Stale report sweep failed:', err?.message));
  }, STALE_REPORT_SWEEP_INTERVAL_MS);
  staleReportInterval.unref();
}

export function stopCleanupScheduler() {
  if (cleanupInterval) {
    clearInterval(cleanupInterval);
    cleanupInterval = null;
  }
  if (staleReportInterval) {
    clearInterval(staleReportInterval);
    staleReportInterval = null;
  }
}
