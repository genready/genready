import { db } from './db';
import { sessions, passwordResetTokens } from '@shared/schemas/auth';
import { appEvents } from '@shared/schemas/analytics';
import { ANALYTICS_RETENTION_DAYS } from './services/analyticsPrivacy';
import { lt, lte, eq, or, sql, and, isNotNull, inArray } from 'drizzle-orm';
import { searchConsoleDaily, searchConsoleDomainLinks } from '@shared/schemas/searchConsole';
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
 * Search Console daily rows of links whose owner lost the paid feature 90 or
 * more days ago. The link's `historyLoadedAt` goes back to null, so an
 * upgrade later loads the full history again. Returns the number of links.
 */
export async function purgeLostSearchConsoleHistory(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - SEARCH_CONSOLE_HISTORY_GRACE_DAYS * 24 * 60 * 60 * 1000);
  const expired = await db
    .select({
      id: searchConsoleDomainLinks.id,
      domainId: searchConsoleDomainLinks.domainId,
    })
    .from(searchConsoleDomainLinks)
    .where(
      and(
        lte(searchConsoleDomainLinks.historyLostAt, cutoff),
        isNotNull(searchConsoleDomainLinks.historyLoadedAt),
      ),
    );
  if (expired.length === 0) return 0;
  await db.delete(searchConsoleDaily).where(
    inArray(
      searchConsoleDaily.domainId,
      expired.map((l) => l.domainId),
    ),
  );
  await db
    .update(searchConsoleDomainLinks)
    .set({ historyLoadedAt: null, updatedAt: now })
    .where(
      inArray(
        searchConsoleDomainLinks.id,
        expired.map((l) => l.id),
      ),
    );
  return expired.length;
}

/** One hourly run. Exported for tests. */
export async function runCleanup(): Promise<void> {
  try {
    const sessionsRemoved = await cleanupExpiredSessions();
    const tokensRemoved = await cleanupExpiredPasswordResetTokens();
    const securityLogsRemoved = await storage.deleteOldSecurityLogs(SECURITY_LOG_RETENTION_DAYS);
    await purgeOldAnalyticsEvents();
    // Its own try: a missing Search Console table (or any failure there)
    // must not stop the rest of the hourly cleanup.
    try {
      await purgeLostSearchConsoleHistory();
    } catch (err) {
      console.warn('[cleanup] Search Console history purge failed:', (err as Error)?.name);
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
