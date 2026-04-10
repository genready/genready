/**
 * Pure decision helpers for the daily free scan quota.
 * No I/O, no side effects. All db fetching happens in usageService.ts.
 */

export interface FreeScanQuotaInput {
  /** Number of scans the user has created in today's UTC window. */
  dailyUsed: number;
  /** Daily limit for free plan (typically 1). */
  dailyLimit: number;
  /** Unexpired bonus-credit balance from scan_credits (welcome + any other bonus). */
  welcomeBalance: number;
  /** Next UTC midnight after which the daily counter resets. */
  resetAt: Date;
}

export type FreeScanQuotaDecision =
  | { allowed: true; bucket: 'daily' | 'welcome' }
  | { allowed: false; reason: 'daily_exhausted'; resetAt: Date };

/**
 * Given the current state of a free user's quota buckets, decide whether
 * the next scan is allowed and which bucket it consumes.
 *
 * Consumption order:
 *  1. Daily (if unused today)
 *  2. Welcome bonus (if any remaining)
 *  3. Blocked
 */
export function decideFreeScanQuota(
  input: FreeScanQuotaInput,
): FreeScanQuotaDecision {
  if (input.dailyUsed < input.dailyLimit) {
    return { allowed: true, bucket: 'daily' };
  }
  if (input.welcomeBalance > 0) {
    return { allowed: true, bucket: 'welcome' };
  }
  return {
    allowed: false,
    reason: 'daily_exhausted',
    resetAt: input.resetAt,
  };
}

/**
 * Returns the next 00:00:00 UTC instant strictly after `now`.
 * Used to compute the reset timestamp shown in the frontend countdown.
 */
export function getNextUtcMidnight(now: Date = new Date()): Date {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
      0,
      0,
      0,
      0,
    ),
  );
}
