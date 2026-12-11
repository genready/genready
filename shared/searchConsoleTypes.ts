/**
 * Payload types of the Search Console routes (server/routes/searchConsole.ts),
 * shared by the server and the client. Types only: nothing here runs.
 * Not under shared/schemas/, because drizzle-kit reads every file there.
 */

/** One Google connection of a user, as GET /api/search-console/connections lists it. */
export interface ConnectionView {
  id: string;
  googleEmail: string;
  status: string;
  /** `domainIds` is empty when no monitored domain uses the property yet. */
  properties: { siteUrl: string; permissionLevel: string; domainIds: string[] }[];
}

export interface SearchConsolePage {
  url: string;
  clicks: number;
  impressions: number;
  openIssues: number;
  reportId?: string;
}

/** GET /api/domains/:id/search-console/summary: the live 28-day view. */
export interface SearchConsoleSummary {
  status: 'ok' | 'no_property' | 'revoked' | 'error';
  property?: string;
  filtered?: boolean;
  aiScopeWholeProperty?: boolean;
  range: { start: string; end: string };
  ai?: { clicks: number; impressions: number };
  pages?: SearchConsolePage[];
  noFindings?: boolean;
  /** Google reported web traffic on some page, even when `pages` (open issues only) is empty. */
  hasWebTraffic?: boolean;
}

export type SeriesRange = '28d' | '3m' | '16m';

export interface SeriesRow {
  date: string;
  /** Null when the AI numbers of the day are unknown: before 2026-05-18, or outside the days the stored history covers. A covered day without traffic is 0. */
  aiClicks: number | null;
  aiImpressions: number | null;
  webClicks: number;
}

export interface FixMarker {
  date: string;
  fixes: { findingId: string; ruleId: string; primaryUrl: string | null }[];
}

/** GET /api/domains/:id/search-console/daily (paid plans). */
export interface SearchConsoleDaily {
  status: 'ok' | 'error';
  series: SeriesRow[];
  markers: FixMarker[];
  /** Set with aiScopeWholeProperty: the AI numbers are the whole property's, not only this site's. */
  property?: string;
  aiScopeWholeProperty?: boolean;
}

export interface Totals {
  clicks: number;
  impressions: number;
}

/** GET /api/domains/:id/search-console/fixes/:findingId (paid plans). */
export interface FixImpact {
  status: 'ok' | 'not_available' | 'error';
  /** history_incomplete: the stored history does not cover a window yet (its numbers are null). */
  reason?: 'before_ai_data' | 'outside_window' | 'ai_page_unsupported' | 'history_incomplete';
  level: 'page' | 'site';
  /** Final days in the after window: at most 28, 0 when no final day has passed. Site level: only the days the stored history covers. */
  daysAfter: number;
  before: { ai: Totals | null; web: Totals | null };
  after: { ai: Totals | null; web: Totals | null };
  /** Set with aiScopeWholeProperty: the AI numbers are the whole property's, not only this site's. */
  property?: string;
  aiScopeWholeProperty?: boolean;
}
