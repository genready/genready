import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { siteAnalyses } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import { RULES } from '@shared/findings/rules';
import type { FindingCategory, Severity } from '@shared/findings/contract';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import {
  AUDIT_CATEGORIES,
  AUDIT_SEVERITIES,
  TOP_OPEN_LIMIT,
  type AuditIssue,
  type SiteAuditSummary,
} from '@shared/ee/auditSummary';
import { db } from '../db';
import { extractOverallScore } from '../services/domainService';
import { isVerifiedInPeriod, MAX_REGRESSIONS, type SummaryRow } from '../services/findings/summary';
import { ownerKeyForDomain } from '../services/findings/store';

const DAY_MS = 86_400_000;
const OPEN_STATUSES = ['open', 'fixed_pending', 'regressed'] as const;

/** A finding of a site, with what the audit summary reads. */
export interface AuditRow extends SummaryRow {
  severity: string;
  category: string;
  firstSeenAt: Date;
}

export interface EarlierScore {
  score: number | null;
  /** The day (YYYY-MM-DD) that scan finished. */
  at: string | null;
}

const label = (ruleId: string): string => RULES[ruleId]?.metric ?? ruleId;
const day = (d: Date): string => d.toISOString().slice(0, 10);
const isOpen = (r: AuditRow): boolean => (OPEN_STATUSES as readonly string[]).includes(r.status);

function severityRank(severity: string): number {
  const i = (AUDIT_SEVERITIES as readonly string[]).indexOf(severity);
  return i === -1 ? AUDIT_SEVERITIES.length : i;
}

function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
}

/**
 * Pure. The open findings grouped by rule: one issue per rule, with the count
 * of findings (pages) and the highest severity among them. Order: severity,
 * pages (most first), newest first seen, rule id. At most TOP_OPEN_LIMIT.
 */
function topIssues(open: readonly AuditRow[]): AuditIssue[] {
  const groups = new Map<string, { rows: AuditRow[]; newest: number }>();
  for (const r of open) {
    const g = groups.get(r.ruleId) ?? { rows: [], newest: 0 };
    g.rows.push(r);
    g.newest = Math.max(g.newest, r.firstSeenAt.getTime());
    groups.set(r.ruleId, g);
  }
  return [...groups.entries()]
    .map(([ruleId, g]) => {
      const worst = [...g.rows].sort(
        (a, b) => severityRank(a.severity) - severityRank(b.severity),
      )[0];
      return { ruleId, pages: g.rows.length, newest: g.newest, worst };
    })
    .sort(
      (a, b) =>
        severityRank(a.worst.severity) - severityRank(b.worst.severity) ||
        b.pages - a.pages ||
        b.newest - a.newest ||
        a.ruleId.localeCompare(b.ruleId),
    )
    .slice(0, TOP_OPEN_LIMIT)
    .map(({ ruleId, pages, worst }) => ({
      ruleId,
      label: label(ruleId),
      severity: worst.severity as Severity,
      category: worst.category as FindingCategory,
      pages,
    }));
}

/**
 * Pure. The audit summary of one site from its findings, its score now and
 * its earlier score. The client portal and the client report both use it.
 * Open means open, pending or regressed. An ignored finding is in no count and
 * no list. A fix of the period is the rule of isVerifiedInPeriod.
 */
export function summarizeAudit(
  rows: readonly AuditRow[],
  score: number | null,
  then: EarlierScore,
  now: Date,
): SiteAuditSummary {
  const open = rows.filter(isOpen);
  const bySeverity = zeroed<Severity>(AUDIT_SEVERITIES);
  const byCategory = zeroed<FindingCategory>(AUDIT_CATEGORIES);
  for (const r of open) {
    if (r.severity in bySeverity) bySeverity[r.severity as Severity] += 1;
    if (r.category in byCategory) byCategory[r.category as FindingCategory] += 1;
  }

  const topOpen = topIssues(open);

  const fixedInPeriod = rows
    .filter((r) => isVerifiedInPeriod(r, now))
    .sort(
      (a, b) =>
        b.lastVerifiedAt!.getTime() - a.lastVerifiedAt!.getTime() || a.id.localeCompare(b.id),
    )
    .map((r) => ({ ruleId: r.ruleId, label: label(r.ruleId), date: day(r.lastVerifiedAt!) }));

  const regressions = rows
    .filter((r) => r.status === 'regressed' && r.regressedAt)
    .sort((a, b) => b.regressedAt!.getTime() - a.regressedAt!.getTime() || a.id.localeCompare(b.id))
    .slice(0, MAX_REGRESSIONS)
    .map((r) => ({
      ruleId: r.ruleId,
      label: label(r.ruleId),
      regressedAt: r.regressedAt!.toISOString(),
    }));

  return {
    score,
    scoreThen: then.score,
    scoreThenAt: then.at,
    open: open.length,
    bySeverity,
    byCategory,
    topOpen,
    fixedInPeriod,
    fixedSinceStart: rows.filter((r) => r.status === 'verified').length,
    regressions,
  };
}

/** Query 1: the findings of all sites of the owner, open, pending, regressed and verified. Never ignored ones. */
async function readRows(ownerId: string, domainIds: readonly string[]) {
  const rows = await db
    .select({
      ownerKey: findings.ownerKey,
      id: findings.id,
      ruleId: findings.ruleId,
      status: findings.status,
      severity: findings.severity,
      category: findings.category,
      primaryUrl: findings.primaryUrl,
      firstSeenAt: findings.firstSeenAt,
      lastVerifiedAt: findings.lastVerifiedAt,
      regressedAt: findings.regressedAt,
    })
    .from(findings)
    .where(
      and(
        eq(findings.userId, ownerId),
        inArray(findings.ownerKey, domainIds.map(ownerKeyForDomain)),
        inArray(findings.status, [...OPEN_STATUSES, 'verified']),
      ),
    );
  const byKey = new Map<string, AuditRow[]>();
  for (const { ownerKey, ...row } of rows) {
    const list = byKey.get(ownerKey) ?? [];
    list.push(row);
    byKey.set(ownerKey, list);
  }
  return byKey;
}

/**
 * Query 2: for each site, its newest complete scan (the score now) and its
 * newest complete scan that finished at or before now minus the report window
 * (the score then). Two selects joined with UNION ALL: one read. A scan is
 * complete with the rule of listLatestSiteRunsForUser.
 */
async function readScores(ownerId: string, domainIds: readonly string[], now: Date) {
  const cutoff = new Date(now.getTime() - CLIENT_REPORT_DAYS * DAY_MS);
  const base = (kind: 'latest' | 'then', ...extra: ReturnType<typeof lte>[]) =>
    db
      .selectDistinctOn([siteAnalyses.domainId], {
        kind: sql<string>`${kind}`.as('kind'),
        domainId: siteAnalyses.domainId,
        aggregateScores: siteAnalyses.aggregateScores,
        completedAt: siteAnalyses.completedAt,
      })
      .from(siteAnalyses)
      .where(
        and(
          eq(siteAnalyses.userId, ownerId),
          eq(siteAnalyses.status, 'complete'),
          inArray(siteAnalyses.domainId, [...domainIds]),
          ...extra,
        ),
      )
      .orderBy(siteAnalyses.domainId, sql`${siteAnalyses.completedAt} DESC NULLS LAST`);
  const rows = await base('latest').unionAll(base('then', lte(siteAnalyses.completedAt, cutoff)));
  const latest = new Map<string, number | null>();
  const earlier = new Map<string, EarlierScore>();
  for (const r of rows) {
    if (r.kind === 'latest') latest.set(r.domainId, extractOverallScore(r.aggregateScores));
    else {
      earlier.set(r.domainId, {
        score: extractOverallScore(r.aggregateScores),
        at: r.completedAt ? day(r.completedAt) : null,
      });
    }
  }
  return { latest, earlier };
}

/**
 * The audit summaries of the sites of one owner, in 2 reads whatever the
 * count of sites: the findings, then the scores (now and then). Every id of
 * domainIds has an entry. The caller checked that the sites belong to the
 * owner. Nothing is written and no scan or check is started.
 */
export async function readAuditSummaries(
  ownerId: string,
  domainIds: string[],
  now: Date,
): Promise<Map<string, SiteAuditSummary>> {
  const out = new Map<string, SiteAuditSummary>();
  if (domainIds.length === 0) return out;
  const [rows, scores] = await Promise.all([
    readRows(ownerId, domainIds),
    readScores(ownerId, domainIds, now),
  ]);
  for (const id of domainIds) {
    out.set(
      id,
      summarizeAudit(
        rows.get(ownerKeyForDomain(id)) ?? [],
        scores.latest.get(id) ?? null,
        scores.earlier.get(id) ?? { score: null, at: null },
        now,
      ),
    );
  }
  return out;
}
