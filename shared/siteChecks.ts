/**
 * Site-level check result types, stored in site_analyses.site_checks (JSONB).
 * Spec: docs/superpowers/specs/2026-07-19-site-health-report-design.md
 * Server computes these (server/services/siteChecks/); client renders them.
 */

import type { MarkdownReason } from './agentReadiness';
import type { PreferenceIssue } from './aiUsagePreferences';

export type SiteCheckStatus = 'pass' | 'warn' | 'fail' | 'error' | 'skipped';

/** Conformance tiers from the llms.txt v2 spec evaluator. */
export type LlmsTxtConformanceLevel = 'malformed' | 'conformant' | 'exemplary';

export interface LlmsTxtFindingSummary {
  code: string;
  severity: 'fail' | 'warn';
  message: string;
}

export interface LlmsTxtStructureSummary {
  hasTitle: boolean;
  hasSummary: boolean;
  sectionCount: number;
  linkCount: number;
  linksWithNotes: number;
  markdownLinkCount: number;
}

/**
 * v2 link relations that let an agent find these files without guessing:
 * `rel="describedby"` points at the llms.txt covering a page, and
 * `rel="alternate" type="text/markdown"` at the page's markdown version.
 */
export interface LlmsTxtDiscoverySummary {
  describedByLink: boolean;
  markdownAlternateLink: boolean;
}

export interface LlmsTxtCoverageResult {
  status: SiteCheckStatus;
  present: boolean;
  /**
   * Community convention, not part of the llms.txt spec in either version.
   * Reported as a bonus signal only.
   */
  fullVariantPresent: boolean;
  listedCount: number;
  matchedCount: number;
  /** High-weight pages (homepage/landing/product) absent from llms.txt. Capped at 20. */
  topPagesMissing: string[];
  /**
   * Same-site URLs listed in llms.txt that were checked and did not resolve,
   * plus entries that are not parseable URLs at all. Capped at 20.
   *
   * "Stale" is a verified claim, not an inference from absence. A listed URL
   * missing from the discovered set used to land here, but discovery is a
   * link crawl capped at 500 pages when a site has no sitemap, and a
   * markdown-only companion has no HTML twin to match by construction - so
   * both produced dead-link reports for pages that were perfectly alive.
   *
   * Off-site links are never stale: the spec names linking out as a reason
   * llms.txt beats sitemap.xml.
   */
  staleEntries: string[];

  /**
   * Listed URLs we could not confirm either way - the check errored, or there
   * were more candidates than the verification budget. Reported so the count
   * is visible, but never treated as a finding. Absent on rows stored before
   * verification existed.
   */
  unverifiedEntries?: string[];

  // Fields below arrived with site-checks v2 and are absent on rows stored
  // before it. Consumers must tolerate `undefined`.

  /** Where the file was actually found - the root, or a subpath via `describedby`. */
  sourceUrl?: string;
  conformance?: {
    level: LlmsTxtConformanceLevel;
    findings: LlmsTxtFindingSummary[];
  };
  structure?: LlmsTxtStructureSummary;
  /** Listed URLs pointing off-site. Legitimate, counted separately from stale. */
  externalLinkCount?: number;
  discovery?: LlmsTxtDiscoverySummary;
}

/**
 * The AI crawlers every robots.txt check evaluates. Shared so the client can
 * say "3 of 8 blocked" against the same list the server checked.
 */
export const AI_BOTS = [
  'GPTBot',
  'ChatGPT-User',
  'OAI-SearchBot',
  'ClaudeBot',
  'anthropic-ai',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
] as const;

export interface BotAccess {
  bot: string;
  fullyBlocked: boolean;
  blockedSections: Array<{ section: string; affectedPages: number }>;
}

export interface AiAccessMapResult {
  status: SiteCheckStatus;
  robotsFound: boolean;
  bots: BotAccess[];
  /** Unique analyzed pages blocked for at least one AI bot by robots.txt. */
  totalBlockedPages: number;
  /**
   * Pages where a web application firewall turned an AI bot away.
   *
   * robots.txt is a request; a firewall is enforcement, and it happens before
   * robots.txt is ever consulted. A site can therefore permit every AI bot in
   * robots.txt while its firewall blocks them at the edge - which is exactly
   * the case that made this card read "all crawlers can reach every page"
   * next to a crawlability score of 10. Undefined on runs computed before
   * this field existed.
   */
  firewallBlockedPages?: number;
}

export interface SchemaGap {
  pageType: string;
  expectedType: string;
  withCount: number;
  missingCount: number;
  /** Capped at 20. */
  missingUrls: string[];
}

export interface SchemaConsistencyResult {
  status: SiteCheckStatus;
  gaps: SchemaGap[];
}

export interface MarkdownCoverage {
  /** Pages with status detected or not_detected. */
  checkedPages: number;
  servedPages: number;
  viaAlternatePages: number;
  /** Pages we could not check. Not in checkedPages. */
  unknownPages: number;
  /** Max 10, sorted by URL. `reason` is null for reports from before 2026-10. */
  failingPages: Array<{ url: string; reason: MarkdownReason | null }>;
  failingPagesTotal: number;
  /** Max 10, sorted. */
  varyMissingPages: string[];
  varyMissingTotal: number;
  medianSavingsPct: number | null;
}

export interface AgentStandardEntry {
  key: string;
  label: string;
  detected: boolean;
  fix: string;
  /** Markdown for agents only. Absent on runs from before 2026-10. */
  coverage?: MarkdownCoverage;
  /** AI usage preferences only: errors and warnings from the site robots.txt. */
  aiUsageIssues?: PreferenceIssue[];
}

export interface AgentStandardsResult {
  status: SiteCheckStatus;
  detectedCount: number;
  totalCount: number;
  standards: AgentStandardEntry[];
}

export interface CheckError {
  status: 'error';
}

export interface SiteChecks {
  version: 1 | 2;
  computedAt: string;
  llmsTxt: LlmsTxtCoverageResult | CheckError;
  aiAccess: AiAccessMapResult | CheckError;
  schemaConsistency: SchemaConsistencyResult | CheckError;
  agentStandards: AgentStandardsResult | CheckError;
}

export function isCheckError<T extends { status: string }>(
  check: T | CheckError,
): check is CheckError {
  return check.status === 'error';
}
