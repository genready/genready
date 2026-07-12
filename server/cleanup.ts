import { db } from './db';
import { sessions, passwordResetTokens } from '@shared/schemas/auth';
import { lt, eq, or, sql } from 'drizzle-orm';
import { storage } from './storage';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // Run every hour
const SECURITY_LOG_RETENTION_DAYS = 90;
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

async function runCleanup() {
  try {
    const sessionsRemoved = await cleanupExpiredSessions();
    const tokensRemoved = await cleanupExpiredPasswordResetTokens();
    const securityLogsRemoved = await storage.deleteOldSecurityLogs(SECURITY_LOG_RETENTION_DAYS);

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
