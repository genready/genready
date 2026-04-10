import type { UsageData } from '@/hooks/use-usage';

export type ScanCounterKind = 'free-daily-available' | 'free-daily-used' | 'legacy';

export interface ScanCounterState {
  kind: ScanCounterKind;
  label: string;
  /** True when the counter should render in a warning color. */
  warning: boolean;
}

/**
 * Compute the header scan-counter label for a given usage payload.
 * Free plan logged-in users get the new daily/welcome mental model.
 * Everyone else keeps the legacy "X scans left" string.
 */
export function getScanCounterState(usage: UsageData): ScanCounterState {
  const isFreeDailyThrottled =
    usage.plan === 'free' && usage.dailyReports != null;

  if (isFreeDailyThrottled) {
    const dailyRemaining = usage.dailyReports?.remaining ?? 0;
    const welcomeRemaining = usage.welcomeCreditsRemaining ?? 0;

    if (welcomeRemaining > 0) {
      const todayPart = dailyRemaining > 0 ? '1 today' : '0 today';
      return {
        kind: 'free-daily-available',
        label: `${welcomeRemaining} welcome + ${todayPart}`,
        warning: false,
      };
    }

    if (dailyRemaining > 0) {
      return {
        kind: 'free-daily-available',
        label: '1 scan available today',
        warning: false,
      };
    }

    return {
      kind: 'free-daily-used',
      label: '', // Rendered by NextScanCountdown component, not a static label
      warning: true,
    };
  }

  // Legacy fallback: paid users + any plan without the new daily fields.
  const remaining = usage.remaining ?? 0;
  const unit = usage.plan === 'free' ? 'free scan' : 'scan';
  return {
    kind: 'legacy',
    label: `${remaining} ${unit}${remaining !== 1 ? 's' : ''} left`,
    warning: remaining === 0,
  };
}
