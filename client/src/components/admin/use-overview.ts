import { useQuery } from '@tanstack/react-query';
import { withWho, type Who } from './traffic-switch';

/** The answer of GET /api/admin/analytics/overview. */
export interface Overview {
  totalUsers: number;
  signupsToday: number;
  usersDailyChange: number;
  totalReports: number;
  reportsToday: number;
  reportsDailyChange: number;
  activeUsersToday: number;
  scanSuccessRate: number | null;
  planDistribution: Record<string, number>;
  topDomains: { domain: string; count: number }[];
}

/** Partial: the page also shows an answer without a number. */
export function useOverview(who: Who): Partial<Overview> | undefined {
  return useQuery<Partial<Overview>>({
    queryKey: [withWho('/api/admin/analytics/overview', who)],
  }).data;
}
