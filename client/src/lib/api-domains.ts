import { apiRequest } from './queryClient';
import type { RescanIssue, RescanView } from '@shared/rescan';
import type { SiteChecks } from '@shared/siteChecks';
import type { Confidence, Prevalence, SectionSnapshot } from '@shared/sections';
import type { ChecklistCategory, FixPlanCategory, Severity } from '@shared/fixChecklist';

export interface Domain {
  id: string;
  userId: string;
  hostname: string;
  displayName: string | null;
  clientName: string | null;
  /** The client of the site (the Clients page). Only on the owner's own reads. */
  client?: { id: string; name: string } | null;
  verificationStatus: 'unverified' | 'verified' | 'failed';
  verificationMethod: 'dns' | 'meta' | 'file' | 'wordpress' | 'search_console' | null;
  verificationToken: string;
  verifiedAt: string | null;
  createdAt: string;
  /** Set when the site is paused after a downgrade. The data is kept. */
  pausedAt: string | null;
  /** 'wordpress' when the site was connected through the WordPress plugin. */
  connectedVia?: string | null;
  pluginVersion?: string | null;
  lastSeenAt?: string | null;
  // Only on GET /api/domains: the latest completed site analysis, if any.
  latestScore?: number | null;
  lastAnalyzedAt?: string | null;
}

/** The public link of a site report (server/utils/siteReportAccess.ts). */
export interface SiteSharing {
  on: boolean;
  /** False when the account shares every site. */
  canStop: boolean;
}

export interface SiteAnalysisSummary {
  id: string;
  status: string;
  /** 'full' or 'rescan' (a re-check of the pages behind one issue). */
  kind?: string;
  totalPages: number;
  completedPages: number;
  failedPages: number;
  errorMessage: string | null;
  aggregateScores: {
    overall?: number;
    content?: number;
    crawlability?: number;
    byType?: Record<
      string,
      { overall: number; content: number; crawlability: number; count: number }
    >;
    bySection?: Record<
      string,
      {
        label: string;
        overall: number;
        content: number;
        crawlability: number;
        count: number;
        totalPages: number;
      }
    >;
  } | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  siteChecks?: SiteChecks | null;
}

export interface ClassifiedUrl {
  url: string;
  pageType: string;
  lastmod?: string;
  changefreq?: string;
  unchangedSinceLastRun?: boolean;
}

export interface IssueTrendPoint {
  siteAnalysisId: string;
  completedAt: string | null;
  totalIssues: number;
  byMetric: Record<string, number>;
  // Whether totalIssues/byMetric are extrapolated (section-scoped run) or
  // measured (legacy/targeted run). Adjacent points can carry different
  // regimes - see SiteAnalysisDelta.issues.comparable for the same concern
  // on the two-point delta.
  extrapolated: boolean;
}

export interface ScoreHistoryPoint {
  siteAnalysisId: string;
  completedAt: string | null;
  /** Null when a run stored no aggregate score for that dimension. */
  overall: number | null;
  content: number | null;
  crawlability: number | null;
}

export interface ScoreDelta {
  previous: number | null;
  current: number | null;
  delta: number | null;
}

export interface PageDeltaEntry {
  url: string;
  reportId?: string;
  previous: number | null;
  current: number | null;
  delta: number;
}

export interface SiteAnalysisDelta {
  aggregate: {
    overall: ScoreDelta;
    content: ScoreDelta;
    crawlability: ScoreDelta;
  };
  pages: {
    improved: PageDeltaEntry[];
    regressed: PageDeltaEntry[];
    unchanged: number;
    added: string[];
    removed: string[];
  };
  issues: {
    // False when the two runs come from different count regimes (one
    // extrapolated, one measured). When false, the arrays below are empty -
    // that emptiness means "not compared," not "zero issues changed."
    comparable: boolean;
    resolved: Array<{ metric: string; delta: number }>;
    newlyRaised: Array<{ metric: string; delta: number }>;
    worsened: Array<{ metric: string; delta: number }>;
    improved: Array<{ metric: string; delta: number }>;
  };
}

export interface SiteAnalysisDeltaResponse {
  delta: SiteAnalysisDelta | null;
  previousSiteAnalysisId: string | null;
  previousCompletedAt?: string | null;
  currentCompletedAt?: string | null;
}

export interface SiteAnalysisPageRow {
  id: string;
  url: string;
  pageType: string;
  weight: string;
  status: string;
  sectionId: string | null;
  analysisReportId: string | null;
  report: {
    id: string;
    finalScores: { overall?: number; content_score?: number; crawlability_score?: number } | null;
    status: string;
  } | null;
}

export interface SiteAnalysisDetail {
  siteAnalysis: SiteAnalysisSummary & {
    domainId: string;
    discoveredUrls: ClassifiedUrl[] | null;
    sections: SectionSnapshot[] | null;
    pageTypeDistribution: Record<string, number> | null;
    errorMessage: string | null;
  };
  pages: SiteAnalysisPageRow[];
}

export interface ExamplePage {
  reportId: string;
  url: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  problem: string;
}

export interface SectionImpact {
  signature: string;
  label: string;
  pageType: string;
  prevalence: Prevalence;
}

export interface AggregatedIssue {
  metric: string;
  category: ChecklistCategory;
  maxSeverity: Severity;
  affectedPageCount: number;
  scannedPageCount: number;
  confidence: Confidence;
  bySection: SectionImpact[];
  examplePages: ExamplePage[];
  commonFix: string;
  commonProblem: string;
}

export interface FixPlanAction {
  id: string;
  source: 'issue' | 'site_check';
  title: string;
  /** Same vocabulary as the page-scoped checklist's ChecklistItem.metric. */
  metric: string;
  severity: Severity;
  impactTier: 'high' | 'medium' | 'low';
  category: FixPlanCategory;
  affectedPageCount: number;
  confidence: Confidence;
  problem: string;
  fix: string;
  verifyUrls: string[];
}

export interface FixPlan {
  actions: FixPlanAction[];
  generatedAt: string;
}

export const domainsApi = {
  list: async () => {
    const res = await apiRequest('/api/domains', 'GET');
    return (await res.json()) as { domains: Domain[] };
  },
  create: async (input: { hostname: string; displayName?: string }) => {
    const res = await apiRequest('/api/domains', 'POST', input);
    return (await res.json()) as { domain: Domain };
  },
  get: async (id: string) => {
    const res = await apiRequest(`/api/domains/${id}`, 'GET');
    // isOwner is false for a link viewer of a public report (no owner fields).
    return (await res.json()) as {
      domain: Domain;
      latestSiteAnalysis: SiteAnalysisSummary | null;
      /** Only while the newest run is not complete: the report that the page still shows. */
      lastCompleteSiteAnalysis?: SiteAnalysisSummary | null;
      /** Only after a failed run: why the limit refuses a new one now. */
      nextRunRefusal?: { error: string; nextAvailable: string | null } | null;
      isOwner?: boolean;
      /** Only for the owner. */
      sharing?: SiteSharing;
    };
  },
  setSharing: async (id: string, on: boolean) => {
    const res = await apiRequest(`/api/domains/${id}/sharing`, 'PUT', { on });
    return (await res.json()) as { sharing: SiteSharing };
  },
  verify: async (id: string, method: 'dns' | 'meta' | 'file') => {
    const res = await apiRequest(`/api/domains/${id}/verify`, 'POST', { method });
    return (await res.json()) as { status: 'verified' | 'failed'; detail?: string };
  },
  archive: async (id: string) => {
    await apiRequest(`/api/domains/${id}`, 'DELETE');
  },
  updateClientName: async (id: string, clientName: string) => {
    const res = await apiRequest(`/api/domains/${id}`, 'PATCH', { clientName });
    return (await res.json()) as { domain: Domain };
  },
  startSiteAnalysis: async (id: string, seedUrls?: string[]) => {
    const body = seedUrls && seedUrls.length > 0 ? { seedUrls } : {};
    const res = await apiRequest(`/api/domains/${id}/site-analyses`, 'POST', body);
    return (await res.json()) as { siteAnalysisId: string };
  },
  startTargetedAnalysis: async (id: string, urls: string[], issue?: RescanIssue) => {
    const res = await apiRequest(`/api/domains/${id}/targeted-analyses`, 'POST', { urls, issue });
    return (await res.json()) as { siteAnalysisId: string; accepted: number };
  },
  getIssuesTrend: async (id: string) => {
    const res = await apiRequest(`/api/domains/${id}/issues-trend`, 'GET');
    return (await res.json()) as { series: IssueTrendPoint[] };
  },
  getScoreHistory: async (id: string) => {
    const res = await apiRequest(`/api/domains/${id}/score-history`, 'GET');
    return (await res.json()) as { series: ScoreHistoryPoint[] };
  },
};

export const siteAnalysesApi = {
  get: async (id: string) => {
    const res = await apiRequest(`/api/site-analyses/${id}`, 'GET');
    return (await res.json()) as SiteAnalysisDetail;
  },
  curate: async (id: string, selectedUrls: string[]) => {
    const res = await apiRequest(`/api/site-analyses/${id}/curate`, 'POST', { selectedUrls });
    return (await res.json()) as { status: string };
  },
  curateSections: async (
    id: string,
    sections: Array<{ signature: string; sampleSize: number }>,
    extraUrls: string[],
  ) => {
    const res = await apiRequest(`/api/site-analyses/${id}/curate`, 'POST', {
      sections,
      extraUrls,
    });
    return (await res.json()) as { status: string };
  },
  getIssues: async (id: string) => {
    const res = await apiRequest(`/api/site-analyses/${id}/issues`, 'GET');
    return (await res.json()) as { issues: AggregatedIssue[] };
  },
  getRescan: async (id: string) => {
    const res = await apiRequest(`/api/site-analyses/${id}/rescan`, 'GET');
    return (await res.json()) as RescanView;
  },
  getDelta: async (id: string) => {
    const res = await apiRequest(`/api/site-analyses/${id}/delta`, 'GET');
    return (await res.json()) as SiteAnalysisDeltaResponse;
  },
  pause: async (id: string) => {
    const res = await apiRequest(`/api/site-analyses/${id}/pause`, 'POST');
    return (await res.json()) as { status: string };
  },
  resume: async (id: string) => {
    const res = await apiRequest(`/api/site-analyses/${id}/resume`, 'POST');
    return (await res.json()) as { status: string };
  },
  fixPlan: async (id: string) => {
    const res = await apiRequest(`/api/site-analyses/${id}/fix-plan`, 'GET');
    return (await res.json()) as { fixPlan: FixPlan };
  },
};
