import { and, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { siteAnalyses } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import { RULES } from '@shared/findings/rules';
import type { FindingCategory, Severity } from '@shared/findings/contract';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import {
  AUDIT_CATEGORIES,
  AUDIT_SEVERITIES,
  FIXED_LIST_LIMIT,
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
export interface AuditRow extends Omit<SummaryRow, 'primaryUrl'> {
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

const isSeverity = (v: string): v is Severity =>
  (AUDIT_SEVERITIES as readonly string[]).includes(v);
const isCategory = (v: string): v is FindingCategory =>
  (AUDIT_CATEGORIES as readonly string[]).includes(v);

/** The severity of a finding for a list: one that is not known counts as the lowest. */
const severityOf = (raw: string): Severity => (isSeverity(raw) ? raw : 'low');
const categoryOf = (raw: string): FindingCategory => (isCategory(raw) ? raw : 'content');
const severityRank = (raw: string): number => AUDIT_SEVERITIES.indexOf(severityOf(raw));

function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
}

/**
 * Pure. The open findings grouped by rule: one issue per rule, with the count
 * of findings (pages) and the highest severity among them. The category is
 * that of the highest-severity finding (ties: newest first seen, then id).
 * Order: severity, pages (most first), newest first seen, rule id. At most
 * TOP_OPEN_LIMIT.
 */
function topIssues(open: readonly AuditRow[]): AuditIssue[] {
  const byRule = new Map<string, AuditRow[]>();
  for (const r of open) byRule.set(r.ruleId, [...(byRule.get(r.ruleId) ?? []), r]);
  return [...byRule.entries()]
    .map(([ruleId, group]) => {
      const [worst] = [...group].sort(
        (a, b) =>
          severityRank(a.severity) - severityRank(b.severity) ||
          b.firstSeenAt.getTime() - a.firstSeenAt.getTime() ||
          a.id.localeCompare(b.id),
      );
      const newest = Math.max(...group.map((r) => r.firstSeenAt.getTime()));
      return { ruleId, pages: group.length, newest, worst };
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
      severity: severityOf(worst.severity),
      category: categoryOf(worst.category),
      pages,
    }));
}

/**
 * Pure. The fixes of the period grouped by rule: pages is the count of fixed
 * findings, date the newest check. Newest date first, then pages, then rule id.
 */
function fixedIssues(fixed: readonly (AuditRow & { lastVerifiedAt: Date })[]) {
  const byRule = new Map<string, { pages: number; newest: Date }>();
  for (const r of fixed) {
    const g = byRule.get(r.ruleId);
    byRule.set(r.ruleId, {
      pages: (g?.pages ?? 0) + 1,
      newest: g && g.newest > r.lastVerifiedAt ? g.newest : r.lastVerifiedAt,
    });
  }
  return [...byRule.entries()]
    .map(([ruleId, g]) => ({ ruleId, label: label(ruleId), pages: g.pages, date: day(g.newest) }))
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.pages - a.pages || a.ruleId.localeCompare(b.ruleId),
    )
    .slice(0, FIXED_LIST_LIMIT);
}

/**
 * Pure. The audit summary of one site from its findings, its score now and
 * its earlier score. The client portal and the client report both use it.
 * Open means open, pending or regressed. An ignored finding is in no count and
 * no list. A fix of the period is the rule of isVerifiedInPeriod.
 * verifiedTotal is the count of all verified findings of the site. When the
 * rows hold only the verified findings of the period, the caller passes it;
 * else it is the count of the verified rows.
 */
export function summarizeAudit(
  rows: readonly AuditRow[],
  score: number | null,
  then: EarlierScore,
  now: Date,
  verifiedTotal: number = rows.filter((r) => r.status === 'verified').length,
): SiteAuditSummary {
  const open = rows.filter(isOpen);
  const bySeverity = zeroed<Severity>(AUDIT_SEVERITIES);
  const byCategory = zeroed<FindingCategory>(AUDIT_CATEGORIES);
  for (const r of open) {
    if (isSeverity(r.severity)) bySeverity[r.severity] += 1;
    if (isCategory(r.category)) byCategory[r.category] += 1;
  }

  const topOpen = topIssues(open);

  const fixed = rows.filter((r) => isVerifiedInPeriod(r, now));
  const fixedInPeriod = fixedIssues(fixed);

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
    fixedInPeriodTotal: fixed.length,
    fixedSinceStart: verifiedTotal,
    regressions,
    regressionsOpen: rows.filter((r) => r.status === 'regressed').length,
  };
}

interface SiteRows {
  rows: AuditRow[];
  /** All verified findings of the site, from the count branch of the read. */
  verified: number;
}

/**
 * Query 1: for all sites of the owner, the open, pending and regressed
 * findings and the verified ones of the period (kind 'row'), joined with
 * UNION ALL to one count of all verified findings per site (kind 'count').
 * Ignored findings are never read. The count branch has no rows to read, so a
 * site with many old fixes costs one row here.
 */
async function readRows(ownerId: string, domainIds: readonly string[], now: Date) {
  const since = new Date(now.getTime() - CLIENT_REPORT_DAYS * DAY_MS);
  const scope = [
    eq(findings.userId, ownerId),
    inArray(findings.ownerKey, domainIds.map(ownerKeyForDomain)),
  ];
  const detail = db
    .select({
      kind: sql<string>`'row'`.as('kind'),
      ownerKey: findings.ownerKey,
      id: findings.id,
      ruleId: findings.ruleId,
      status: findings.status,
      severity: findings.severity,
      category: findings.category,
      firstSeenAt: findings.firstSeenAt,
      lastVerifiedAt: findings.lastVerifiedAt,
      regressedAt: findings.regressedAt,
      n: sql<number>`0::int`.as('n'),
    })
    .from(findings)
    .where(
      and(
        ...scope,
        or(
          inArray(findings.status, [...OPEN_STATUSES]),
          and(eq(findings.status, 'verified'), gte(findings.lastVerifiedAt, since)),
        ),
      ),
    );
  const count = db
    .select({
      kind: sql<string>`'count'`.as('kind'),
      ownerKey: findings.ownerKey,
      id: sql<string>`null::uuid`.as('id'),
      ruleId: sql<string>`null::varchar`.as('rule_id'),
      status: sql<string>`null::varchar`.as('status'),
      severity: sql<string>`null::varchar`.as('severity'),
      category: sql<string>`null::varchar`.as('category'),
      firstSeenAt: sql<Date>`null::timestamptz`.as('first_seen_at'),
      lastVerifiedAt: sql<Date | null>`null::timestamptz`.as('last_verified_at'),
      regressedAt: sql<Date | null>`null::timestamptz`.as('regressed_at'),
      n: sql<number>`count(*)::int`.as('n'),
    })
    .from(findings)
    .where(and(...scope, eq(findings.status, 'verified')))
    .groupBy(findings.ownerKey);

  const bySite = new Map<string, SiteRows>();
  const site = (key: string): SiteRows => {
    const found = bySite.get(key) ?? { rows: [], verified: 0 };
    bySite.set(key, found);
    return found;
  };
  for (const { kind, ownerKey, n, ...row } of await detail.unionAll(count)) {
    if (kind === 'count') site(ownerKey).verified = n;
    else site(ownerKey).rows.push(row);
  }
  return bySite;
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
    readRows(ownerId, domainIds, now),
    readScores(ownerId, domainIds, now),
  ]);
  for (const id of domainIds) {
    const found = rows.get(ownerKeyForDomain(id)) ?? { rows: [], verified: 0 };
    out.set(
      id,
      summarizeAudit(
        found.rows,
        scores.latest.get(id) ?? null,
        scores.earlier.get(id) ?? { score: null, at: null },
        now,
        found.verified,
      ),
    );
  }
  return out;
}
