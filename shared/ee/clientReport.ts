import type { AiEngine } from '../aiTracking';
import type { BriefStatus, GapPlace, ProveView } from '../aiGapTypes';
import type { GapKind } from '../aiGaps';
import type { SiteAuditSummary } from './auditSummary';

/** The share of answers that name the brand over the weeks of a period. A percentage is 0 to 100. */
export interface PeriodShare {
  /** The mean of the weeks, weighted by their answers. Null when the weeks have no answer. */
  mentionedPct: number | null;
  /** The lowest low value of the weeks. Null when no week has one. */
  lowPct: number | null;
  /** The highest high value of the weeks. Null when no week has one. */
  highPct: number | null;
  /** Every engine, in the order of AI_ENGINES. */
  engines: { engine: AiEngine; mentionedPct: number | null }[];
}

export interface ClientReportSite {
  domainId: string;
  hostname: string;
  displayName: string | null;
  /** Null for a site with no tracking. */
  visibility: { current: PeriodShare; previous: PeriodShare } | null;
  /** Null for a site with no tracking. */
  gaps: {
    weekStart: string | null;
    top: GapPlace[];
    plans: {
      title: string | null;
      kind: GapKind;
      status: BriefStatus;
      prove: ProveView | null;
    }[];
  } | null;
  /**
   * What the audit found and what the agency fixed: the same value that the
   * client portal shows (server/ee/auditSummary.ts). A site with no scan has
   * a null score and the zero counts.
   */
  audit: SiteAuditSummary;
}

export interface ClientReportData {
  clientName: string;
  /** The first day (UTC) of the period: the Monday 3 weeks before this week. */
  periodStart: string;
  /** The last day (UTC) of the period: the day of the report. */
  periodEnd: string;
  totals: {
    sites: number;
    visibility: { current: number | null; previous: number | null };
    /**
     * The mean of the AI readiness scores of the sites that have one, rounded.
     * previous is the mean of the same sites 28 days ago: a site with no scan
     * of that age counts with its score now, so a new site does not move the
     * change. Null when no site has an earlier score.
     */
    score: { current: number | null; previous: number | null };
    /** Open issues over all sites, per finding. */
    openIssues: number;
    /** Fixes of the last 28 days over all sites, per finding. */
    fixes: number;
  };
  sites: ClientReportSite[];
}
