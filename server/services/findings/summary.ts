import { RULES } from '@shared/findings/rules';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';

const DAY_MS = 86_400_000;
export const MAX_REGRESSIONS = 20;

export interface FindingsSummary {
  open: number;
  verifiedInPeriod: number;
  regressions: {
    findingId: string;
    ruleId: string;
    label: string;
    primaryUrl: string | null;
    regressedAt: string;
  }[];
}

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

/** Pure. The counts and the regression list of the rows of one site. */
export function summarizeFindings(rows: readonly SummaryRow[], now: Date): FindingsSummary {
  const regressed = rows
    .filter((r) => r.status === 'regressed' && r.regressedAt)
    .sort(
      (a, b) => b.regressedAt!.getTime() - a.regressedAt!.getTime() || a.id.localeCompare(b.id),
    );
  return {
    open: rows.filter((r) => r.status === 'open' || r.status === 'fixed_pending').length,
    verifiedInPeriod: rows.filter((r) => isVerifiedInPeriod(r, now)).length,
    regressions: regressed.slice(0, MAX_REGRESSIONS).map((r) => ({
      findingId: r.id,
      ruleId: r.ruleId,
      label: RULES[r.ruleId]?.metric ?? r.ruleId,
      primaryUrl: r.primaryUrl,
      regressedAt: r.regressedAt!.toISOString(),
    })),
  };
}
