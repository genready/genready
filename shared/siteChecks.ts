/**
 * Site-level check result types, stored in site_analyses.site_checks (JSONB).
 * Spec: docs/superpowers/specs/2026-07-19-site-health-report-design.md
 * Server computes these (server/services/siteChecks/); client renders them.
 */

export type SiteCheckStatus = 'pass' | 'warn' | 'fail' | 'error' | 'skipped';

export interface LlmsTxtCoverageResult {
  status: SiteCheckStatus;
  present: boolean;
  fullVariantPresent: boolean;
  listedCount: number;
  matchedCount: number;
  /** High-weight pages (homepage/landing/product) absent from llms.txt. Capped at 20. */
  topPagesMissing: string[];
  /** URLs listed in llms.txt but not among discovered pages. Capped at 20. */
  staleEntries: string[];
}

export interface BotAccess {
  bot: string;
  fullyBlocked: boolean;
  blockedSections: Array<{ section: string; affectedPages: number }>;
}

export interface AiAccessMapResult {
  status: SiteCheckStatus;
  robotsFound: boolean;
  bots: BotAccess[];
  /** Unique analyzed pages blocked for at least one AI bot. */
  totalBlockedPages: number;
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

export interface AgentStandardEntry {
  key: string;
  label: string;
  detected: boolean;
  fix: string;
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
  version: 1;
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
