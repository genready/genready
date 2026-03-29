import { useQuery } from "@tanstack/react-query";

interface UsageData {
  used: number;
  limit: number | null;
  remaining: number | null;
  isUnlimited: boolean;
  subscribed: boolean;
  plan: string;
  periodStart: string;
  periodEnd: string;
  bonusCredits: number;
}

export function useUsage() {
  return useQuery<UsageData>({
    queryKey: ["/api/usage"],
    refetchInterval: 60000,
  });
}
