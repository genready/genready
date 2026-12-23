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

/** One open issue of a site. A title and two labels. No fix steps. */
export interface AuditIssue {
  ruleId: string;
  label: string;
  severity: Severity;
  category: FindingCategory;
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
  /** At most TOP_OPEN_LIMIT, highest severity first. */
  topOpen: AuditIssue[];
  /** Fixes verified in the last 28 days, newest first. date is YYYY-MM-DD. */
  fixedInPeriod: { ruleId: string; label: string; date: string }[];
  /** Every verified finding of the site. */
  fixedSinceStart: number;
  regressions: { ruleId: string; label: string; regressedAt: string }[];
}
