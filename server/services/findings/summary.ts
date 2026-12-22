import { and, eq, gte, inArray, or } from 'drizzle-orm';
import { findings } from '@shared/schemas/findings';
import { RULES } from '@shared/findings/rules';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import { db } from '../../db';
import { ownerKeyForDomain } from './store';

const DAY_MS = 86_400_000;
const MAX_REGRESSIONS = 20;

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

/** Pure. The counts and the regression list of the rows of one site. */
export function summarizeFindings(rows: readonly SummaryRow[], now: Date): FindingsSummary {
  const since = now.getTime() - CLIENT_REPORT_DAYS * DAY_MS;
  const regressed = rows
    .filter((r) => r.status === 'regressed' && r.regressedAt)
    .sort(
      (a, b) => b.regressedAt!.getTime() - a.regressedAt!.getTime() || a.id.localeCompare(b.id),
    );
  return {
    open: rows.filter((r) => r.status === 'open' || r.status === 'fixed_pending').length,
    // Verified now, and checked in the period. A regressed or reopened finding keeps its old check time.
    verifiedInPeriod: rows.filter(
      (r) => r.status === 'verified' && r.lastVerifiedAt && r.lastVerifiedAt.getTime() >= since,
    ).length,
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
 * The findings of a site in numbers, for the client portal. One read of the
 * findings of the site. Nothing is written and no scan or check is started.
 */
export async function getFindingsSummary(domainId: string, now: Date): Promise<FindingsSummary> {
  const since = new Date(now.getTime() - CLIENT_REPORT_DAYS * DAY_MS);
  const rows = await db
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
  return summarizeFindings(rows, now);
}
