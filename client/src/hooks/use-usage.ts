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
  bonusCredits: number;
  dailyReports: UsageInfo | null;
  welcomeCreditsRemaining: number | null;
  nextResetAt: string | null;
}

export function useUsage() {
  return useQuery<UsageData>({
    queryKey: ['/api/usage'],
    refetchInterval: 60000,
  });
}
