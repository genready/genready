/**
 * First-full-report unlock grants (spec §3).
 * Pure decision helpers up top, I/O wrappers below — same split as scanGuardrails.ts.
 */
import { sql } from 'drizzle-orm';
import { getPlanLimits } from '@shared/plans';
import { db } from '../db';
import { storage } from '../storage';
import { getAnniversaryMonthBounds, getCalendarMonthBounds } from './billingWindow';
import { findUnlock, countUnlocksInWindow, createUnlock } from '../repositories/unlockRepository';

export function normalizeDomain(url: string): string | null {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
  } catch {
    return null;
  }
}

export interface UnlockGrantInput {
  alreadyUnlocked: boolean;
  grantsThisMonth: number;
  cap: number;
}

export interface UnlockGrantResult {
  unlocked: boolean;
  granted: boolean;
}

export function decideUnlockGrant(input: UnlockGrantInput): UnlockGrantResult {
  if (input.alreadyUnlocked) return { unlocked: true, granted: false };
  if (input.grantsThisMonth < input.cap) return { unlocked: true, granted: true };
  return { unlocked: false, granted: false };
}

async function resolveMonthBounds(userId: string): Promise<{ start: Date; end: Date }> {
  const user = await storage.getUser(userId);
  if (user?.createdAt) return getAnniversaryMonthBounds(new Date(user.createdAt));
  return getCalendarMonthBounds();
}

/**
 * Called from POST /api/analyze for signed-in users. Grants a full-report
 * unlock for the URL's domain when the user is under their monthly cap.
 */
export async function ensureUnlockForScan(
  userId: string,
  url: string,
  plan: string,
): Promise<UnlockGrantResult> {
  const domain = normalizeDomain(url);
  if (!domain) return { unlocked: false, granted: false };

  const cap = getPlanLimits(plan).fullReportGrantsPerMonth ?? 0;
  const { start, end } = await resolveMonthBounds(userId);

  // Serialize the check-then-act (count → decide → insert) per user with a
  // transaction-scoped advisory lock. Without it, N concurrent scans at
  // different new domains could each read the same pre-insert count and all
  // grant, blowing past the monthly cap. The lock releases automatically at
  // commit/rollback.
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);

    const existing = await findUnlock(userId, domain, tx);
    const grantsThisMonth = await countUnlocksInWindow(userId, start, end, tx);

    const decision = decideUnlockGrant({
      alreadyUnlocked: existing !== null,
      grantsThisMonth,
      cap,
    });
    if (decision.granted) await createUnlock(userId, domain, tx);
    return decision;
  });
}

/** Read-side check: does this user hold an unlock for this URL's domain? */
export async function isUnlockedForUser(userId: string, url: string): Promise<boolean> {
  const domain = normalizeDomain(url);
  if (!domain) return false;
  return (await findUnlock(userId, domain)) !== null;
}

/**
 * Count first-full-report unlock grants used this month for a user, using
 * the same month-bounds resolution as ensureUnlockForScan (anniversary of
 * the user's createdAt, or calendar month as a fallback).
 */
export async function countGrantsThisMonth(userId: string): Promise<number> {
  const { start, end } = await resolveMonthBounds(userId);
  return countUnlocksInWindow(userId, start, end);
}
