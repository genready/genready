import type { FindingCategory, Severity } from '../findings/contract';

/** Severities, highest first. The order of the lists and of the counts. */
export const AUDIT_SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low'];

/** Categories, in the order that the page lists them. */
export const AUDIT_CATEGORIES: readonly FindingCategory[] = [
  'content',
  'crawlability',
  'discovery',
  'agent_readiness',
];

/** The names of the categories, in plain words, for a client. */
export const CATEGORY_LABELS: Record<FindingCategory, string> = {
  content: 'Content',
  crawlability: 'Crawlability',
  discovery: 'Discovery',
  agent_readiness: 'Agent readiness',
};

/** The most issues that the list of open issues shows. */
export const TOP_OPEN_LIMIT = 5;

/** The most fixes (one per rule) that the list of fixes shows. */
export const FIXED_LIST_LIMIT = 10;

/**
 * One open issue of a site: one rule, however many pages it fails on. A title,
 * two labels and the count of pages. No fix steps. The severity is the highest
 * of the open findings of the rule.
 */
export interface AuditIssue {
  ruleId: string;
  label: string;
  severity: Severity;
  category: FindingCategory;
  /** The open findings of this rule. */
  pages: number;
}

/**
 * What an audit found on one site and what the agency fixed, for the client
 * portal and the client report. One definition: both read it from
 * server/ee/auditSummary.ts, so they agree on the same day.
 */
export interface SiteAuditSummary {
  score: number | null;
  /** The score of the newest complete scan at or before 28 days ago. */
  scoreThen: number | null;
  /** The day (YYYY-MM-DD) that scan finished. */
  scoreThenAt: string | null;
  /** Open, pending and regressed findings. Ignored ones are not counted. */
  open: number;
  bySeverity: Record<Severity, number>;
  byCategory: Record<FindingCategory, number>;
  /** At most TOP_OPEN_LIMIT rules: highest severity, then most pages. */
  topOpen: AuditIssue[];
  /**
   * Fixes verified in the last 28 days, one entry per rule: pages is the count
   * of its fixed findings, date (YYYY-MM-DD) is the newest check of them.
   * Newest date first, then most pages, then rule id. At most FIXED_LIST_LIMIT.
   */
  fixedInPeriod: { ruleId: string; label: string; pages: number; date: string }[];
  /** All fixes of the period, per finding (the list above groups them). */
  fixedInPeriodTotal: number;
  /** Every verified finding of the site. */
  fixedSinceStart: number;
  /** The newest regressions, at most 20. */
  regressions: { ruleId: string; label: string; regressedAt: string }[];
  /** All open regressions, per finding (the list above is capped). */
  regressionsOpen: number;
}
