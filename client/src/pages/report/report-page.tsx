/**
 * `/report/:jobId` and `/dashboard/report/:jobId`: the report of one page, in
 * tabs. The account of a report reads it in the app, everyone else at the public
 * address. Both addresses decide from the `isOwner` of the status, so they never
 * send a person back and forth. While it is missing, nobody is sent.
 */
import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'wouter';
import { Header } from '@/components/header';
import { ProgressTracker } from '@/components/progress-tracker';
import { RedirectKeepQuery } from '@/components/redirect-keep-query';
import { ReportSkeletonBody } from '@/components/report-skeleton';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { useDashboardContext } from '@/contexts/dashboard-context';
import { useAuth } from '@/hooks/use-auth';
import { useLastKnown } from '@/hooks/use-last-known';
import { trackEvent } from '@/lib/analytics';
import { fetchReportStatus, getAnalysisReport, type ReportStatus } from '@/lib/api';
import { appReportPath, publicReportPath } from '@/lib/app-paths';
import { isReportFinished, reportStatusPollInterval } from '@/lib/report-prefetch';
import { selfHost } from '@/lib/self-host';
import { CompleteReport } from './complete-report';
import { ReportFailed } from './report-failed';
import { ReportNotLoaded } from './report-not-loaded';
import { useReportActions, type ReportActions } from './use-report-actions';

export default function ReportPage() {
  const { jobId = '' } = useParams<{ jobId: string }>();
  const { insideDashboard } = useDashboardContext();
  // The header stays in every state of the page. It asks for the account when it
  // mounts, and the page waits for that answer: one that comes and goes would
  // ask again and again while the request fails.
  return insideDashboard ? (
    <Content key={jobId} jobId={jobId} />
  ) : (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header />
      <main className="flex-1">
        <Content key={jobId} jobId={jobId} />
      </main>
    </div>
  );
}

/** The state of one report. A new report starts with new state: the open tab, the scan field. */
function Content({ jobId }: { jobId: string }) {
  const { insideDashboard } = useDashboardContext();
  const { isAuthenticated, isLoading } = useAuth();
  const signedIn = useLastKnown(isLoading ? undefined : isAuthenticated);
  const status = useQuery({
    queryKey: ['/api/report/status', jobId],
    // Same fetcher entry-client.tsx prefetches with (lib/report-prefetch.ts).
    queryFn: () => fetchReportStatus(jobId),
    // After a failed first request the reader tries again, not the page.
    refetchInterval: ({ state }) => (state.data ? reportStatusPollInterval(state.data) : false),
  });
  const { data } = status;

  // The report can arrive before its status (lib/report-prefetch.ts asks for both
  // at once), so wait for the status: the page and its address depend on it.
  if (!data) {
    if (!status.error) return <ReportSkeletonBody inApp={insideDashboard} />;
    return <ReportNotLoaded error={status.error} onRetry={() => void status.refetch()} />;
  }
  if (insideDashboard && data.isOwner === false) {
    return <RedirectKeepQuery to={publicReportPath(jobId)} />;
  }
  if (!insideDashboard && data.isOwner) {
    if (signedIn === undefined) return <ReportSkeletonBody inApp={false} />;
    if (signedIn) return <RedirectKeepQuery to={appReportPath(jobId)} />;
  }
  return <KnownReport jobId={jobId} status={data} isAuthenticated={isAuthenticated} />;
}

interface KnownReportProps {
  jobId: string;
  status: ReportStatus;
  isAuthenticated: boolean;
}

function KnownReport({ jobId, status, isAuthenticated }: KnownReportProps) {
  const { insideDashboard } = useDashboardContext();
  const actions = useReportActions(jobId);
  const readOnly = selfHost() !== null && !isAuthenticated;
  useEffect(() => trackEvent('report_viewed', { reportId: jobId }), [jobId]);
  // Only once: a finished report does not change. The sidebar reads it too, also of a failed scan.
  const report = useQuery({
    queryKey: ['/api/report', jobId],
    queryFn: () => getAnalysisReport(jobId),
    enabled: isReportFinished(status),
  });

  let content: ReactNode;
  if (!isReportFinished(status)) {
    content = (
      <div className="flex items-center justify-center px-4 py-12">
        <ProgressTracker report={status} signedIn={isAuthenticated} />
      </div>
    );
  } else if (status.status === 'failed' || status.status === 'cancelled') {
    content = <ReportFailed status={status} readOnly={readOnly} scan={actions.scan} />;
  } else if (report.data) {
    content = (
      <CompleteReport
        jobId={jobId}
        report={report.data}
        statusScreenshotUrl={status.screenshotUrl ?? null}
        isAuthenticated={isAuthenticated}
        readOnly={readOnly}
        actions={actions}
      />
    );
  } else if (report.error) {
    content = <ReportNotLoaded error={report.error} onRetry={() => void report.refetch()} />;
  } else {
    content = <ReportSkeletonBody inApp={insideDashboard} />;
  }

  return (
    <>
      <ScanDialogs scan={actions.scan} />
      {content}
    </>
  );
}

/** Beside the content, so that a late answer cannot close an open dialog. */
function ScanDialogs({ scan }: { scan: ReportActions['scan'] }) {
  const { plan, reason, resetAt } = scan.upgradePromptData;
  return (
    <>
      <SignupPromptDialog open={scan.showSignupPrompt} onOpenChange={scan.setShowSignupPrompt} />
      <UpgradePromptDialog
        open={scan.showUpgradePrompt}
        onOpenChange={scan.setShowUpgradePrompt}
        plan={plan}
        reason={reason}
        resetAt={resetAt}
      />
    </>
  );
}
