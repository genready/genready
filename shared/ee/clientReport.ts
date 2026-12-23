import type { AiEngine } from '../aiTracking';
import type { BriefStatus, GapPlace, ProveView } from '../aiGapTypes';
import type { GapKind } from '../aiGaps';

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

export interface ClientReportFix {
  ruleId: string;
  label: string;
  primaryUrl: string | null;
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
  fixes: {
    verified: (ClientReportFix & { date: string })[];
    regressions: (ClientReportFix & { regressedAt: string })[];
  };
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
    fixes: number;
  };
  sites: ClientReportSite[];
}
