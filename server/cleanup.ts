import { db } from './db';
import { sessions, passwordResetTokens } from '@shared/schemas/auth';
import { appEvents } from '@shared/schemas/analytics';
import { ANALYTICS_RETENTION_DAYS } from './services/analyticsPrivacy';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import { lt, lte, eq, or, sql, and, isNull, inArray } from 'drizzle-orm';
import { searchConsoleDaily, searchConsoleDomainLinks } from '@shared/schemas/searchConsole';
import { hasFeature } from '@shared/plans';
import { resolveEffectivePlan } from './services/usageService';
import { storage } from './storage';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // Run every hour
const SECURITY_LOG_RETENTION_DAYS = 90;
const SEARCH_CONSOLE_HISTORY_GRACE_DAYS = 90;
const STALE_REPORT_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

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
