import { useQuery } from "@tanstack/react-query";

interface UsageData {
  used: number;
  limit: number;
  remaining: number;
  unlimited: boolean;
  period: { start: string; end: string };
}

export function useUsage() {
  return useQuery<UsageData>({
    queryKey: ["/api/usage"],
    refetchInterval: 60000, // refresh every minute
  });
}
