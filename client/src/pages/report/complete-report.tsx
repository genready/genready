import { lazy, Suspense, useEffect, useMemo, type ReactNode } from 'react';
import { AIPromptResults } from '@/components/ai-prompt-results';
import { ReportAgentReadiness, ReportCrawlability } from '@/components/analysis-results';
import { PageWidth } from '@/components/app-page';
import { ContentSection } from '@/components/content-section';
import { JsGapDetails } from '@/components/js-visibility-gap';
import { ReportSignupBanner } from '@/components/report-signup-banner';
import { HelpPanelProvider } from '@/components/ui/help-panel';
import { useDashboardContext } from '@/contexts/dashboard-context';
import { useDebugTiming } from '@/hooks/use-debug-timing';
import { useLazyScreenshot } from '@/hooks/use-lazy-screenshot';
import { useReportScores } from '@/hooks/use-report-scores';
import { useUsage } from '@/hooks/use-usage';
import { buildHelpReportData } from '@/lib/help-report-data';
import { queryClient } from '@/lib/queryClient';
import { REPORT_TABS, type ReportTab } from '@/lib/report-tabs';
import { toDisplayHostname } from '@/lib/url-display';
import type { AnalysisReport } from '@shared/schemas/reports';
import { AiViewTab } from './ai-view-tab';
import { FixesTab } from './fixes-tab';
import { RecentScansMenu } from './recent-scans-menu';
import { checksOf, metaOf, type ReportView } from './report-data';
import { ReportHead } from './report-head';
import { NoData, PartCards, ReportTabs } from './report-tabs';
import { SummaryTab } from './summary-tab';
import type { ReportActions } from './use-report-actions';
import { useReportTab, type ReportTabState } from './use-report-tab';

// recharts is ~110 KB gzipped, and most readers never open History.
const ScoreHistoryChart = lazy(() =>
  import('@/components/score-history-chart').then((m) => ({ default: m.ScoreHistoryChart })),
);

interface CompleteReportProps {
  jobId: string;
  report: AnalysisReport;
  statusScreenshotUrl: string | null;
  isAuthenticated: boolean;
  readOnly: boolean;
  actions: ReportActions;
}

export function CompleteReport(props: CompleteReportProps) {
  const { jobId, report, isAuthenticated, readOnly, actions } = props;
  const { insideDashboard } = useDashboardContext();
  const { data: usage } = useUsage();
  const scores = useReportScores(report);
  const meta = metaOf(report);
  const screenshotUrl = useLazyScreenshot({
    reportId: jobId,
    existingUrl: props.statusScreenshotUrl,
    enabled: !readOnly,
  });
  const helpData = useMemo(() => buildHelpReportData(report), [report]);
  useFreshUsage();
  useDocumentTitle(report);
  useDebugTiming(checksOf(report), report.status, jobId);

  const view: ReportView = {
    jobId,
    report,
    scores,
    locked: new Set(meta.locked),
    ownerPaid: meta.ownerPaid,
    isAuthenticated,
    readOnly,
  };
  // A report from before the check has no Agent readiness tab.
  const hasAgents = Boolean(checksOf(report).agent_readiness_analysis);
  const tabs = REPORT_TABS.map(({ id }) => id).filter(
    (id) => id !== 'agent-readiness' || hasAgents,
  );
  const state = useReportTab(tabs);
  const contents = tabContents(view, state, {
    screenshotUrl: report.screenshotUrl || props.statusScreenshotUrl || screenshotUrl,
    scan: actions.scan,
  });

  return (
    <HelpPanelProvider reportData={helpData}>
      <PageWidth>
        {!insideDashboard && !readOnly && (
          <div className="-mt-2 mb-2 print:hidden">
            <RecentScansMenu jobId={jobId} isAuthenticated={isAuthenticated} />
          </div>
        )}
        <ReportHead view={view} pdf={actions.pdf} />
        <ReportTabs
          state={state}
          contents={Object.fromEntries(tabs.map((id) => [id, contents[id]]))}
        />
        {!isAuthenticated && usage && <ReportSignupBanner usage={usage} />}
      </PageWidth>
    </HelpPanelProvider>
  );
}

function tabContents(
  view: ReportView,
  state: ReportTabState,
  { screenshotUrl, scan }: { screenshotUrl: string | null; scan: ReportActions['scan'] },
): Record<ReportTab, ReactNode> {
  const { report, scores, jobId } = view;
  return {
    summary: (
      <SummaryTab
        view={view}
        screenshotUrl={screenshotUrl}
        scan={scan}
        isOpen={state.tab === 'summary'}
        goTo={state.goTo}
      />
    ),
    fixes: <FixesTab view={view} />,
    content: <ContentTab report={report} contentScore={scores.contentScore} />,
    crawlability: <CrawlabilityTab report={report} />,
    'agent-readiness': <ReportAgentReadiness report={report} />,
    'ai-view': <AiViewTab report={report} />,
    history: (
      <Suspense fallback={<p role="status">Loading the history...</p>}>
        <ScoreHistoryChart url={report.url} currentReportId={jobId} />
      </Suspense>
    ),
  };
}

function ContentTab({
  report,
  contentScore,
}: {
  report: AnalysisReport;
  contentScore: ReportView['scores']['contentScore'];
}) {
  const results = report.aiPromptResults as Parameters<typeof AIPromptResults>[0]['results'] | null;
  return (
    <PartCards>
      <ContentSection
        report={report}
        contentScoreData={contentScore}
        contentVerdict={checksOf(report).content_insights?.pageSummary?.verdict ?? null}
      />
      {results && <AIPromptResults results={results} />}
    </PartCards>
  );
}

function CrawlabilityTab({ report }: { report: AnalysisReport }) {
  const checks = checksOf(report);
  if (!checks.crawlability_analysis) return <NoData>This report has no crawlability data.</NoData>;
  return (
    <PartCards>
      <JsGapDetails
        gap={checks.jsVisibilityGap}
        isJavascriptRendered={!!checks.isJavascriptRendered}
      />
      <ReportCrawlability report={report} />
    </PartCards>
  );
}

/** The scan that just ended counts, so the number of scans left has changed. */
function useFreshUsage(): void {
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ['/api/usage'] });
  }, []);
}

/**
 * Names the browser tab after the report, so that print to PDF gets a useful
 * file name: browsers take it from the title of the document.
 */
function useDocumentTitle({ url, createdAt }: AnalysisReport): void {
  useEffect(() => {
    let host = url;
    try {
      host = toDisplayHostname(new URL(url).hostname);
    } catch {
      // The address of a very old report can be a host name only.
    }
    const date = (createdAt ? new Date(createdAt) : new Date()).toISOString().slice(0, 10);
    const previousTitle = document.title;
    document.title = `GenReady Report - ${host} - ${date}`;
    return () => {
      document.title = previousTitle;
    };
  }, [url, createdAt]);
}
