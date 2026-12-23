import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';

const DAY_MS = 86_400_000;
export const MAX_REGRESSIONS = 20;

export interface SummaryRow {
  id: string;
  ruleId: string;
  status: string;
  primaryUrl: string | null;
  lastVerifiedAt: Date | null;
  regressedAt: Date | null;
}

/**
 * Pure. A fix of the period: verified now, and checked in the last
 * CLIENT_REPORT_DAYS days (a rolling window). A regressed or reopened finding
 * keeps its old check time and is not one. The portal number and the client
 * report PDF both use this, so they cannot differ on the same day.
 */
export function isVerifiedInPeriod<T extends Pick<SummaryRow, 'status' | 'lastVerifiedAt'>>(
  row: T,
  now: Date,
): row is T & { lastVerifiedAt: Date } {
  return (
    row.status === 'verified' &&
    row.lastVerifiedAt !== null &&
    row.lastVerifiedAt.getTime() >= now.getTime() - CLIENT_REPORT_DAYS * DAY_MS
  );
}
