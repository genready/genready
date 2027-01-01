import type { Channel, Origin } from '@shared/accountOrigins';
import type { Bucket } from '@shared/analyticsPeriod';
import { withPeriod, type Period } from '@/lib/analytics-period';
import { withWho, type Who } from './traffic-switch';
import { useNumbers } from './use-numbers';

/** `before` is the same number of days before the period. Null when it is not known. */
export interface Change {
  now: number;
  before: number | null;
}

/** The answer of GET /api/admin/analytics/overview. */
export interface Overview {
  from: string;
  bucket: Bucket;
  totalAccounts: number;
  totalScans: number;
  accounts: Change;
  scans: Change;
  active: Change;
  /** The first day with the use of the website. */
  activeFrom: string;
  finished: { complete: number; failed: number };
  origins: Record<Origin, number>;
  channels: Record<Channel, number>;
  /** The new accounts of each day, week or month, by where they started. */
  accountColumns: ({ date: string } & Record<Origin, number>)[];
  /** The scans of the period by where somebody started them. */
  scanChannels: Record<Channel, number>;
  scanColumns: ({ date: string } & Record<Channel, number>)[];
  topDomains: { domain: string; count: number }[];
  /** Now, not in the period. */
  planDistribution: Record<string, number>;
}

export const useOverview = (who: Who, period: Period) =>
  useNumbers<Overview>(withPeriod(withWho('/api/admin/analytics/overview', who), period));
