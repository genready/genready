import type { Channel, Origin } from '@shared/accountOrigins';
import { withPeriod, type Period } from '@/lib/analytics-period';
import { useNumbers } from './use-numbers';

interface Activation {
  accounts: number;
  activated: number;
}

/** The answer of GET /api/admin/analytics/cohorts: the accounts that signed up in the period. */
export interface Cohorts {
  /** The first day with the use of the website. */
  exactFrom: string;
  /** One row for each week of sign-ups, the newest first. `active[0]` is the week after it. */
  rows: (Activation & { week: string; active: number[] })[];
  total: Activation & {
    medianHoursToFirstScan: number | null;
    origins: Record<Origin, Activation>;
    active: { accounts: number; active: number }[];
    channels: Record<Channel, number>;
  };
}

export const useCohorts = (period: Period) =>
  useNumbers<Cohorts>(withPeriod('/api/admin/analytics/cohorts', period));
