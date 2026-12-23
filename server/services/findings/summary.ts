import { and, eq, gte, inArray, or } from 'drizzle-orm';
import { findings } from '@shared/schemas/findings';
import { RULES } from '@shared/findings/rules';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import { db } from '../../db';
import { ownerKeyForDomain } from './store';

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

/**
 * The rows that the summary and the client report read, in one read: the open,
 * pending and regressed findings of the site, and the verified ones that were
 * checked in the period. Nothing is written and no scan or check is started.
 */
export async function readSummaryRows(domainId: string, now: Date): Promise<SummaryRow[]> {
  const since = new Date(now.getTime() - CLIENT_REPORT_DAYS * DAY_MS);
  return db
    .select({
      id: findings.id,
      ruleId: findings.ruleId,
      status: findings.status,
      primaryUrl: findings.primaryUrl,
      lastVerifiedAt: findings.lastVerifiedAt,
      regressedAt: findings.regressedAt,
    })
    .from(findings)
    .where(
      and(
        eq(findings.ownerKey, ownerKeyForDomain(domainId)),
        or(
          inArray(findings.status, ['open', 'fixed_pending', 'regressed']),
          and(eq(findings.status, 'verified'), gte(findings.lastVerifiedAt, since)),
        ),
      ),
    );
}

/** The findings of a site in numbers, for the client portal. One read of the findings of the site. */
export async function getFindingsSummary(domainId: string, now: Date): Promise<FindingsSummary> {
  return summarizeFindings(await readSummaryRows(domainId, now), now);
}
