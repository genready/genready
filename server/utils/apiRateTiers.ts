import { getPlanLimits } from '@shared/plans';

/**
 * Per-minute API rate limit derived from a plan's monthly allowance,
 * so new plans get sane limits without touching this file.
 */
export function apiRateLimitPerMinute(plan: string): number {
  const monthly = getPlanLimits(plan).apiCallsPerMonth;
  if (monthly === null) return 600; // internal / unlimited
  if (monthly >= 3000) return 300; // agency tier
  if (monthly >= 500) return 120; // pro tier
  return 60; // free tier and anything unknown (getPlanLimits falls back to free)
}
