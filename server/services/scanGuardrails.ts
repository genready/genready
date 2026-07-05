/**
 * Abuse guardrails for the unlimited-free-scans model (spec §7).
 * Pure decisions only — counting happens in usageService / storage.
 */
import { ANON_SCANS_PER_DAY_PER_IP } from '@shared/plans';

export interface ScanGuardrailInput {
  isAuthenticated: boolean;
  anonScansToday: number;
  userScansToday: number;
  /** Plan's scansPerDayPerUser; null = no daily guardrail (paid/internal). */
  dailyCap: number | null;
}

export type ScanGuardrailDecision =
  { allowed: true } | { allowed: false; reason: 'anon_daily_cap' | 'user_daily_cap' };

export function decideScanGuardrail(input: ScanGuardrailInput): ScanGuardrailDecision {
  if (!input.isAuthenticated) {
    return input.anonScansToday < ANON_SCANS_PER_DAY_PER_IP
      ? { allowed: true }
      : { allowed: false, reason: 'anon_daily_cap' };
  }
  if (input.dailyCap !== null && input.userScansToday >= input.dailyCap) {
    return { allowed: false, reason: 'user_daily_cap' };
  }
  return { allowed: true };
}

/**
 * Returns the next 00:00:00 UTC instant strictly after `now`.
 * Used to compute the daily-guardrail reset timestamp shown in the frontend
 * countdown.
 */
export function getNextUtcMidnight(now: Date = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
  );
}
