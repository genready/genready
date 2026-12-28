/**
 * Everything the Site Health Report print document needs, behind one honest
 * ready flag.
 *
 * The headless-Chromium renderer navigates to the print route, waits for
 * data-print-ready="true", then captures the PDF and caches it for 30 days.
 * If `ready` flips true while a query is still in flight, a half-rendered
 * PDF gets banked into that cache - the old single-report code had exactly
 * this bug (it gated on `isComplete && report` only). So `ready` here means
 * every query has settled, and nothing weaker.
 *
 * Composes the existing per-resource hooks in ./use-domains rather than
 * rolling new useQuery calls, so this shares their query keys and cache
 * entries with the rest of the app instead of inventing a parallel set.
 */
import {
  useDomain,
  useFixPlan,
  useSiteAnalysis,
  useSiteAnalysisDelta,
  useSiteAnalysisIssues,
} from './use-domains';

export interface SiteReportReadyState {
  analysisStatus: string | undefined;
  analysisFetching: boolean;
  domainFetching: boolean;
  fixPlanFetching: boolean;
  issuesFetching: boolean;
  deltaFetching: boolean;
}

export function isSiteReportReady(s: SiteReportReadyState): boolean {
  return (
    s.analysisStatus === 'complete' &&
    !s.analysisFetching &&
    !s.domainFetching &&
    !s.fixPlanFetching &&
    !s.issuesFetching &&
    !s.deltaFetching
  );
}

export function useSiteReportData(analysisId: string | undefined) {
  // The printer waits for the report and has nobody to press "Try again".
  const analysis = useSiteAnalysis(analysisId, { keepTrying: true });
  const domainId = analysis.data?.siteAnalysis?.domainId;
  const domain = useDomain(domainId);
  const fixPlan = useFixPlan(analysisId);
  const issues = useSiteAnalysisIssues(analysisId);
  const delta = useSiteAnalysisDelta(analysisId);

  return {
    analysis: analysis.data?.siteAnalysis ?? null,
    pages: analysis.data?.pages ?? [],
    domain: domain.data?.domain ?? null,
    fixPlan: fixPlan.data?.fixPlan ?? null,
    issues: issues.data?.issues ?? [],
    delta: delta.data?.delta ?? null,
    ready: isSiteReportReady({
      analysisStatus: analysis.data?.siteAnalysis?.status,
      analysisFetching: analysis.isFetching,
      domainFetching: !!domainId && domain.isFetching,
      fixPlanFetching: fixPlan.isFetching,
      issuesFetching: issues.isFetching,
      deltaFetching: delta.isFetching,
    }),
  };
}
