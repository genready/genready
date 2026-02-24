import { db } from "./db";
import { sessions, passwordResetTokens } from "@shared/schema";
import { lt, eq, or } from "drizzle-orm";

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // Run every hour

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
    .where(
      or(
        lt(passwordResetTokens.expiresAt, now),
        eq(passwordResetTokens.used, "true")
      )
    )
    .returning({ id: passwordResetTokens.id });
  return result.length;
}

async function runCleanup() {
  try {
    const sessionsRemoved = await cleanupExpiredSessions();
    const tokensRemoved = await cleanupExpiredPasswordResetTokens();

    if (sessionsRemoved > 0 || tokensRemoved > 0) {
      console.log(
        `[cleanup] Removed ${sessionsRemoved} expired sessions, ${tokensRemoved} expired/used password reset tokens`
      );
    }
  } catch (error) {
    console.warn("[cleanup] Error during cleanup:", (error as Error).message);
  }
}

let cleanupInterval: ReturnType<typeof setInterval> | null = null;

export function startCleanupScheduler() {
  runCleanup();

  cleanupInterval = setInterval(runCleanup, CLEANUP_INTERVAL_MS);
  console.log("[cleanup] Scheduled cleanup job running every hour");
}

export function stopCleanupScheduler() {
  if (cleanupInterval) {
    clearInterval(cleanupInterval);
    cleanupInterval = null;
  }
}
