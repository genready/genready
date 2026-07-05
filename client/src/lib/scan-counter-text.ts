import type { UsageData } from '@/hooks/use-usage';

export type ScanCounterKind = 'available' | 'used-up';

export interface ScanCounterState {
  kind: ScanCounterKind;
  label: string;
  /** True when the counter should render in a warning color. */
  warning: boolean;
}

/**
 * Compute the header scan-counter label for a given usage payload, driven by
 * the fair-use daily guardrail (Task 7: unlimited scans, daily cap only).
 * Callers should only invoke this when `usage.dailyCap != null` (equivalently
 * `!usage.isUnlimited`) - unlimited plans have nothing to count down.
 */
export function getScanCounterState(usage: UsageData): ScanCounterState {
  if (usage.dailyCap == null) {
    return { kind: 'available', label: '', warning: false };
  }

  const remaining = Math.max(0, usage.dailyCap - usage.scansToday);
  return {
    kind: remaining > 0 ? 'available' : 'used-up',
    label: `${remaining} scan${remaining !== 1 ? 's' : ''} left today`,
    warning: remaining === 0,
  };
}
