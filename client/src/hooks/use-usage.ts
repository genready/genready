import { useQuery } from '@tanstack/react-query';

export interface UsageInfo {
  used: number;
  limit: number | null;
  remaining: number | null;
  isUnlimited: boolean;
}

export interface UsageData {
  used: number;
  limit: number | null;
  remaining: number | null;
  isUnlimited: boolean;
  subscribed: boolean;
  plan: string;
  subscriptionPlan?: string;
  periodStart: string;
  periodEnd: string;
  /** @deprecated always 0 post-pivot; welcome/bonus credits were retired. */
  bonusCredits: number;
  /** @deprecated always null post-pivot; kept for older client caches. */
  dailyReports: UsageInfo | null;
  /** @deprecated always null post-pivot. */
  welcomeCreditsRemaining: number | null;
  nextResetAt: string | null;
  apiCredits?: {
    used: number;
    limit: number | null;
    remaining: number | null;
    isUnlimited: boolean;
  };
  // Guardrail-era fields (spec §7) - prefer these over the legacy fields above.
  /** Scans counted against today's fair-use guardrail. */
  scansToday: number;
  /** Daily fair-use cap for the viewer's plan; null = no daily guardrail (paid/internal). */
  dailyCap: number | null;
  /** ISO timestamp of the next daily-guardrail reset (always midnight UTC). */
  resetAt: string;
}

/** `enabled: false` sends no request (a client user has no usage of their own). */
export function useUsage(options: { enabled?: boolean } = {}) {
  return useQuery<UsageData>({
    queryKey: ['/api/usage'],
    refetchInterval: 60000,
    enabled: options.enabled ?? true,
  });
}
