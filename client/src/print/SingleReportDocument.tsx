/**
 * The single-page report as a print document.
 *
 * Body components are reused as-is; they have been rendering into PDFs for
 * months. What this owns is the frame, the cover, and the ready flag.
 *
 * Page order matches report.tsx's print branch as it shipped before this
 * route existed (verified against git history, not the design doc's
 * composition table, which misstates this order): cover, fix
 * checklist, screenshot panel, analysis results, score history.
 */
import { useParams, useSearch } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { getAnalysisReport } from '@/lib/api';
import { useReportScores } from '@/hooks/use-report-scores';
import { useLazyScreenshot } from '@/hooks/use-lazy-screenshot';
import { getSessionId } from '@/lib/session';
import { AnalysisResults } from '@/components/analysis-results';
import { ContentSection } from '@/components/content-section';
import { PrintModeProvider } from '@/components/ui/print-mode';
import { ReportScreenshotPanel, SCREENSHOT_HEIGHT } from '@/components/report-screenshot-panel';
import { PrintFixChecklistPage } from '@/components/print-fix-checklist-page';
import { ScoreHistoryChart } from '@/components/score-history-chart';
import type { AnalysisReport } from '@shared/schemas/reports';
import { PrintDocumentFrame } from './PrintDocumentFrame';
import { parsePrintBranding } from './branding-context';
import { PrintCover } from './blocks/PrintCover';

export default function SingleReportDocument() {
  const { jobId } = useParams<{ jobId: string }>();
  const branding = parsePrintBranding(useSearch());

  // Same query key and fetcher report.tsx uses for the full report.
  const reportQuery = useQuery({
    queryKey: ['/api/report', jobId],
    queryFn: () => getAnalysisReport(jobId!),
    enabled: !!jobId,
    refetchInterval: false,
  });
  const report = reportQuery.data as AnalysisReport | undefined;

  const isComplete = (report as any)?.status === 'complete';

  const scores = useReportScores(report);

  // Same fallback report.tsx uses when a report has no screenshot yet
  // (e.g. a site-analysis run that skipped capture).
  const screenshot = useLazyScreenshot({
    reportId: jobId,
    existingUrl: report?.screenshotUrl ?? null,
    enabled: isComplete,
  });

  // Same query key and fetcher ScoreHistoryChart uses internally - declaring
  // it here too lets `ready` read its fetch state without duplicating the
  // request (react-query dedupes identical query keys against one cache
  // entry, so this shares the fetch the chart below triggers rather than
  // starting a second one).
  const historyQuery = useQuery<AnalysisReport[]>({
    queryKey: ['/api/history', report?.url],
    queryFn: async () => {
      const res = await fetch(`/api/history?url=${encodeURIComponent(report!.url)}`, {
        credentials: 'include',
        headers: { 'X-Session-Id': getSessionId() },
      });
      if (!res.ok) throw new Error('Failed to fetch history');
      return res.json();
    },
    enabled: !!report?.url,
    staleTime: 30_000,
  });

  // True only once every query this document needs has settled - a partial
  // render banked into the 30-day PDF cache is worse than a slow one.
  const ready = isComplete && !reportQuery.isFetching && !historyQuery.isFetching;

  let domain = '';
  try {
    domain = report ? new URL(report.url).hostname : '';
  } catch {
    domain = report?.url ?? '';
  }

  return (
    <PrintDocumentFrame branding={branding} ready={ready} title={`AI Readiness Report - ${domain}`}>
      {isComplete && report && jobId && (
        <PrintModeProvider>
          <PrintCover
            url={report.url}
            jobId={jobId}
            score={scores.totalAIReadinessScore}
            createdAt={report.createdAt}
          />

          <PrintFixChecklistPage
            report={report}
            contentScoreData={scores.contentScore}
            crawlabilityReport={(report.deterministicData as any)?.crawlability_analysis ?? null}
          />

          <ReportScreenshotPanel
            screenshot={screenshot}
            url={report.url}
            printMode
            height={SCREENSHOT_HEIGHT}
          />

          {/* Same order as the web report: content, then crawlability and agents.
              The content section was missing, so the PDF had no content score. */}
          <ContentSection
            report={report}
            contentScoreData={scores.contentScore}
            contentVerdict={
              (report.deterministicData as any)?.content_insights?.pageSummary?.verdict ?? null
            }
          />

          <AnalysisResults report={report} />

          {report.url && jobId && (
            <ScoreHistoryChart url={report.url} currentReportId={jobId} printMode />
          )}
        </PrintModeProvider>
      )}
    </PrintDocumentFrame>
  );
}
