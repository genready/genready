import { useParams, useLocation, Link } from 'wouter';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getAnalysisReport, analyzeUrl } from '@/lib/api';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ProgressTracker } from '@/components/progress-tracker';
import { AnalysisResults } from '@/components/analysis-results';
import { AIPromptResults } from '@/components/ai-prompt-results';
import { ContentSection } from '@/components/content-section';
import { ContentViewTabs } from '@/components/content-view-tabs';
import { DeterministicOptimizationPrompt } from '@/components/deterministic-optimization-prompt';
import { AnalysisSidebar } from '@/components/analysis-sidebar';
import { AiBotAccess } from '@/components/js-visibility-gap';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { CircularProgress } from '@/components/ui/circular-progress';
import { Download, Gift, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { useAuth } from '@/hooks/use-auth';
import { useUsage } from '@/hooks/use-usage';
import { useReportScores } from '@/hooks/use-report-scores';
import { LockedSection } from '@/components/locked-section';
import type { ReportSectionId } from '@shared/reportSections';
import { hasFeature } from '@shared/plans';
import { PrintCoverPage } from '@/components/print-cover-page';
import { PrintFixChecklistPage } from '@/components/print-fix-checklist-page';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { classifyScanError } from '@/lib/scan-error';
import { useIsMobile } from '@/hooks/use-mobile';
import { useDebugTiming } from '@/hooks/use-debug-timing';
import { ScoreHistoryChart } from '@/components/score-history-chart';
import { ScheduleSection } from '@/components/schedule-section';
import { FixChecklist } from '@/components/fix-checklist';
import { HelpPanelProvider } from '@/components/ui/help-panel';
import { buildHelpReportData } from '@/lib/help-report-data';
import { trackEvent } from '@/lib/analytics';
import { useDashboardContext } from '@/contexts/dashboard-context';

const SCREENSHOT_HEIGHT = 400;

export default function Report() {
  // Server render: no query string to read yet, so print mode / white-label
  // params resolve to their defaults until the browser hydrates.
  const printParams = new URLSearchParams(
    typeof window === 'undefined' ? '' : window.location.search,
  );
  const isPrintMode = printParams.get('print') === 'true';
  // White-label export (Agency): the server-side PDF renderer appends
  // wl=1&brand=<name>; entitlement is enforced server-side at the PDF route.
  const whiteLabelBrand =
    isPrintMode && printParams.get('wl') === '1' ? (printParams.get('brand') ?? '') : null;
  const whiteLabelLogo =
    isPrintMode && printParams.get('wl') === '1' ? (printParams.get('logo') ?? null) : null;

  const { jobId } = useParams();
  const [urlInput, setUrlInput] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiPromptPositions, setAiPromptPositions] = useState<Record<string, string>>({});
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [aiViewCopied, setAiViewCopied] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [showSignupPrompt, setShowSignupPrompt] = useState(false);
  const [showUpgradePrompt, setShowUpgradePrompt] = useState(false);
  const [upgradePromptData, setUpgradePromptData] = useState<{
    resetAt?: string | null;
    plan?: string;
  }>({});
  const [grantBannerDismissed, setGrantBannerDismissed] = useState(false);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { isAuthenticated, isAdmin, user } = useAuth();
  const { data: usage } = useUsage();
  const { insideDashboard } = useDashboardContext();
  const isMobile = useIsMobile();

  useEffect(() => {
    if (jobId) trackEvent('report_viewed', { reportId: jobId });
  }, [jobId]);

  useEffect(() => {
    setMobileSidebarOpen(false);
    setSidebarCollapsed(false);
  }, [isMobile]);

  // Lightweight status polling - only fetches status + finalScores (tiny payload)
  const { data: statusData } = useQuery({
    queryKey: ['/api/report/status', jobId],
    queryFn: async () => {
      const res = await fetch(`/api/report/${jobId}/status`, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to fetch status');
      return res.json();
    },
    enabled: !!jobId,
    refetchInterval: (data) => {
      return data && ((data as any).status === 'complete' || (data as any).status === 'failed')
        ? false
        : 3000;
    },
  });

  // Full report - only fetched once status is terminal (complete/failed)
  const isTerminal = statusData?.status === 'complete' || statusData?.status === 'failed';

  // Screenshot SSE - when report is complete but screenshot hasn't arrived yet
  const [sseScreenshotUrl, setSseScreenshotUrl] = useState<string | null>(null);
  const [lazyCaptureRequested, setLazyCaptureRequested] = useState(false);

  // Reset SSE screenshot when jobId changes (prevents stale screenshot from previous report)
  useEffect(() => {
    setSseScreenshotUrl(null);
    setLazyCaptureRequested(false);
  }, [jobId]);

  // Lazy screenshot trigger: site-analysis bulk runs skip screenshots to save
  // credits. When a completed report loads without a screenshot, POST to the
  // lazy capture endpoint - the server captures once and emits a screenshot
  // event over SSE that the existing listener picks up.
  useEffect(() => {
    if (
      !jobId ||
      lazyCaptureRequested ||
      !isTerminal ||
      statusData?.status !== 'complete' ||
      statusData?.screenshotUrl ||
      sseScreenshotUrl
    ) {
      return;
    }
    setLazyCaptureRequested(true);
    (async () => {
      try {
        const res = await apiRequest(`/api/report/${jobId}/screenshot`, 'POST', {});
        const data = (await res.json()) as { screenshotUrl: string | null };
        if (data.screenshotUrl) setSseScreenshotUrl(data.screenshotUrl);
      } catch {
        // Non-critical - the SSE event can still deliver the URL, and
        // subsequent visits will re-trigger if it's still missing.
      }
    })();
  }, [
    jobId,
    lazyCaptureRequested,
    isTerminal,
    statusData?.status,
    statusData?.screenshotUrl,
    sseScreenshotUrl,
  ]);

  useEffect(() => {
    // Only connect if report is complete and screenshot is missing
    if (
      !isTerminal ||
      statusData?.status !== 'complete' ||
      statusData?.screenshotUrl ||
      sseScreenshotUrl
    ) {
      return;
    }

    const eventSource = new EventSource(`/api/report/${jobId}/events`);

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'screenshot' && data.screenshotUrl) {
          setSseScreenshotUrl(data.screenshotUrl);
          eventSource.close();
        }
      } catch {}
    };

    eventSource.onerror = () => {
      eventSource.close();
    };

    return () => {
      eventSource.close();
    };
  }, [isTerminal, statusData?.status, statusData?.screenshotUrl, sseScreenshotUrl, jobId]);

  // Resolved screenshot URL: from SSE, status data, or full report
  const resolvedScreenshotUrl = sseScreenshotUrl || statusData?.screenshotUrl || null;
  const {
    data: report,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['/api/report', jobId],
    queryFn: () => getAnalysisReport(jobId!),
    enabled: !!jobId && isTerminal,
    // Don't refetch - we only need the full report once
    refetchInterval: false,
  });

  const scores = useReportScores(report);

  // Name the tab after the report so browser print-to-PDF gets a useful
  // filename (browsers derive it from document.title) instead of the
  // generic marketing title.
  useEffect(() => {
    if (!report?.url) return;
    let domain = report.url;
    try {
      domain = new URL(report.url).hostname;
    } catch {}
    const date = report.createdAt
      ? new Date(report.createdAt).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const previousTitle = document.title;
    document.title = `GenReady Report - ${domain} - ${date}`;
    return () => {
      document.title = previousTitle;
    };
  }, [report?.url, report?.createdAt]);

  useDebugTiming(
    report?.deterministicData as {
      _stageTiming?: Record<string, number>;
      _analysisStartTime?: number;
      _analysisEndTime?: number;
    } | null,
    report?.status,
    jobId,
  );

  useEffect(() => {
    if (report?.aiPromptPositions) {
      setAiPromptPositions(report.aiPromptPositions as Record<string, string>);
    }
  }, [report?.aiPromptPositions]);

  const updatePositions = useMutation({
    mutationFn: async (positions: Record<string, string>) => {
      return apiRequest(`/api/report/${jobId}/positions`, 'PATCH', positions);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/report', jobId] });
      toast({
        title: 'Positions Updated',
        description: 'AI prompt positions have been saved.',
      });
    },
    onError: () => {
      toast({
        title: 'Update Failed',
        description: 'Failed to save positions. Please try again.',
        variant: 'destructive',
      });
    },
  });

  const handlePositionChange = (promptName: string, position: string) => {
    const newPositions = { ...aiPromptPositions, [promptName]: position };
    setAiPromptPositions(newPositions);
    updatePositions.mutate(newPositions);
  };

  const canExportPdf = isAdmin || hasFeature(user?.plan ?? null, 'report.pdfExport');

  const handleDownloadPdf = async () => {
    if (!jobId) return;
    if (!canExportPdf) {
      toast({
        title: 'PDF export is a Pro feature',
        description: 'Upgrade to Pro or Agency to download branded PDF reports.',
        action: (
          <ToastAction altText="See plans" onClick={() => setLocation('/pricing')}>
            See plans
          </ToastAction>
        ),
      });
      return;
    }
    setIsDownloadingPdf(true);
    try {
      const res = await fetch(`/api/report/${jobId}/pdf`, { credentials: 'include' });
      if (!res.ok) throw new Error(`PDF generation failed (${res.status})`);
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const filename = disposition.match(/filename="?([^";]+)"?/)?.[1] ?? 'genready-report.pdf';
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      trackEvent('pdf_downloaded', { reportId: jobId });
    } catch {
      toast({
        title: 'PDF export failed',
        description: 'Please try again in a moment.',
        variant: 'destructive',
      });
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleAnalyze = async () => {
    const url = urlInput || (report as any)?.url;
    if (!url?.trim()) {
      toast({
        title: 'Invalid URL',
        description: 'Please enter a valid URL to analyze.',
        variant: 'destructive',
      });
      return;
    }

    let processedUrl = url.trim();
    if (!processedUrl.startsWith('http://') && !processedUrl.startsWith('https://')) {
      processedUrl = 'https://' + processedUrl;
    }

    try {
      new URL(processedUrl);
    } catch {
      toast({
        title: 'Invalid URL',
        description: 'Please enter a valid URL.',
        variant: 'destructive',
      });
      return;
    }

    setIsAnalyzing(true);
    setAnalyzeError(null);

    try {
      let domain = '';
      try {
        domain = new URL(processedUrl).hostname;
      } catch {}
      trackEvent('scan_started', { url: processedUrl, domain });
      const response = await analyzeUrl(processedUrl);
      queryClient.invalidateQueries({ queryKey: ['/api/my-reports'] });
      setLocation(`/report/${response.jobId}`);
    } catch (error: unknown) {
      const action = classifyScanError(error);
      if (action.kind === 'signup') {
        setShowSignupPrompt(true);
      } else if (action.kind === 'upgrade') {
        setUpgradePromptData({ resetAt: action.resetAt, plan: action.plan });
        setShowUpgradePrompt(true);
      } else {
        setAnalyzeError(action.message);
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  useEffect(() => {
    if ((report as any)?.status === 'complete') {
      refetch();
      // Refresh the usage counter so the "n free scans left" indicator
      // reflects the scan that just completed.
      queryClient.invalidateQueries({ queryKey: ['/api/usage'] });
    }
  }, [(report as any)?.status, refetch]);

  // Show loading while we don't have even status data, or while waiting for full report after completion
  const currentStatus = (report as any)?.status || statusData?.status;
  if (!currentStatus || (isTerminal && !report)) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        {!insideDashboard && <Header />}
        <div className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
            <p className="text-slate-600">Loading analysis report...</p>
          </div>
        </div>
      </div>
    );
  }

  // While analysis is still running, show the full progress tracker
  if (!isTerminal) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        {!insideDashboard && <Header />}
        <div className="flex-1 flex items-center justify-center px-4 py-12">
          <ProgressTracker report={statusData as any} />
        </div>
      </div>
    );
  }

  // After the early returns above, report is guaranteed to be defined
  // (isTerminal is true and the !report guard already returned loading state)
  if (!report) return null;

  const isComplete = (report as any).status === 'complete';
  const isFailed = (report as any).status === 'failed';

  const renderAIPromptResults = (position: string) => {
    if (!report?.aiPromptResults) return null;

    const promptsForPosition = Object.entries(report.aiPromptResults as Record<string, any>).filter(
      ([name]) => (aiPromptPositions[name] || 'after-scores') === position,
    );

    if (promptsForPosition.length === 0) return null;

    const filteredResults = Object.fromEntries(promptsForPosition);

    return (
      <div className="mb-8">
        <AIPromptResults results={filteredResults} />
      </div>
    );
  };

  const getScoreColor = (value: number) => {
    const rounded = Math.round(value);
    if (rounded >= 85) return 'emerald';
    if (rounded >= 50) return 'amber';
    return 'red';
  };

  const helpReportData = report ? buildHelpReportData(report) : undefined;

  const reportMeta = (report as any)?.meta as
    { locked?: ReportSectionId[]; fullReportGrant?: boolean } | undefined;
  const locked = new Set<ReportSectionId>(reportMeta?.locked ?? []);
  const showGrantBanner = Boolean(reportMeta?.fullReportGrant) && !grantBannerDismissed;
  const grantBannerHostname = (() => {
    try {
      return new URL(report.url).hostname;
    } catch {
      return report.url;
    }
  })();
  const fullReportGrantCap = usage?.fullReportGrants?.cap ?? 3; // fallback matches PLANS.free.fullReportGrantsPerMonth

  return (
    <HelpPanelProvider reportData={helpReportData}>
      <SignupPromptDialog open={showSignupPrompt} onOpenChange={setShowSignupPrompt} />
      <UpgradePromptDialog
        open={showUpgradePrompt}
        onOpenChange={setShowUpgradePrompt}
        reason="daily_exhausted"
        resetAt={upgradePromptData.resetAt}
        plan={upgradePromptData.plan}
      />
      {isPrintMode && (
        <style>{`
        /* Print mode styles (applied via .print-mode class for Playwright, and @media print for browser print) */
        .print-mode, @media print {
          body { background: white !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
        .print-mode {
          background: white !important;
          max-width: 100% !important;
        }
        .print-mode * {
          box-shadow: none !important;
        }
        .print-mode main {
          max-width: 100% !important;
          padding-left: 0 !important;
          padding-right: 0 !important;
        }
        /* Page break control */
        .print-mode .print-section-break {
          page-break-before: always;
          break-before: page;
        }
        /* Only explicitly-marked small blocks avoid page breaks. A blanket
           rule on every Card pushed tall cards to fresh pages wholesale,
           leaving large gaps and blank sheets. */
        .print-mode .print-avoid-break {
          page-break-inside: avoid;
          break-inside: avoid;
        }
        /* Keep headings with their content */
        .print-mode h1, .print-mode h2, .print-mode h3, .print-mode h4 {
          page-break-after: avoid;
          break-after: avoid;
        }
        /* Remove gradients and use flat backgrounds */
        .print-mode [class*="gradient"] {
          background: #f8fafc !important;
        }
        /* Ensure links are visible */
        .print-mode a[href] {
          text-decoration: underline;
        }
        /* @media print fallback for browser print dialog */
        @media print {
          .print-hide { display: none !important; }
          .print-section-break { page-break-before: always; break-before: page; }
          .print-avoid-break { page-break-inside: avoid; break-inside: avoid; }
          h1, h2, h3, h4 { page-break-after: avoid; break-after: avoid; }
          body { background: white !important; }
        }
      `}</style>
      )}
      <div
        className={`flex min-h-screen ${isPrintMode ? 'print-mode bg-white' : 'bg-slate-50'}`}
        {...(isPrintMode && isComplete && report ? { 'data-print-ready': 'true' } : {})}
      >
        {isComplete && !isPrintMode && !insideDashboard && (
          <div className="contents print-hide">
            <AnalysisSidebar
              isCollapsed={sidebarCollapsed}
              onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
              isMobile={isMobile}
              isOpen={mobileSidebarOpen}
              onClose={() => setMobileSidebarOpen(false)}
            />
          </div>
        )}
        <div className="flex flex-col flex-1 min-w-0">
          {!isPrintMode && !insideDashboard && (
            <Header
              hideLogo={!isMobile || !isComplete}
              showMobileMenuButton={isMobile && isComplete}
              onMobileMenuClick={() => setMobileSidebarOpen(true)}
            />
          )}
          <main
            className={`flex-1 ${isPrintMode ? 'px-0 py-2 w-full' : 'max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 w-full overflow-x-hidden'}`}
          >
            {isPrintMode && isComplete && report && jobId && (
              <>
                <PrintCoverPage
                  url={report.url}
                  jobId={jobId}
                  score={scores.totalAIReadinessScore}
                  createdAt={report.createdAt}
                  whiteLabelBrand={whiteLabelBrand}
                  whiteLabelLogo={whiteLabelLogo}
                />
                {locked.has('fixChecklist') ? (
                  <div
                    style={{
                      margin: '24px 0',
                      padding: '16px 24px',
                      border: '1px solid #e2e8f0',
                      borderRadius: '12px',
                      color: '#475569',
                      fontSize: '14px',
                    }}
                  >
                    The prioritized fix checklist is available on paid plans - see
                    genready.ai/pricing.
                  </div>
                ) : (
                  <PrintFixChecklistPage
                    report={report}
                    contentScoreData={scores.contentScore}
                    crawlabilityReport={
                      (report.deterministicData as any)?.crawlability_analysis ?? null
                    }
                  />
                )}
              </>
            )}
            {!isPrintMode && (report as any).domainId && (
              <div className="text-sm text-gray-500 mb-3">
                <Link href="/domains" className="hover:text-gray-700">
                  &larr; Back to domains
                </Link>
              </div>
            )}
            {isFailed ? (
              <div className="max-w-2xl mx-auto">
                <div className="bg-red-50 border border-red-200 rounded-lg p-8">
                  <div className="text-red-600 mb-4">
                    <svg className="w-12 h-12 mx-auto" fill="currentColor" viewBox="0 0 20 20">
                      <path
                        fillRule="evenodd"
                        d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <h2 className="text-xl font-semibold text-red-900 mb-2 text-center">
                    Analysis Could Not Be Completed
                  </h2>
                  <div className="text-red-700 mb-6" data-testid="text-error-message">
                    {(() => {
                      const errorMessage =
                        (report as any).errorMessage ||
                        'We encountered an error while analyzing your website. Please try again.';
                      const parts = errorMessage.split('\n\n');
                      const mainMessage = parts[0];
                      const hasDetails = parts.length > 1;

                      return (
                        <div className="space-y-4">
                          <p className="text-center font-medium">{mainMessage}</p>
                          {hasDetails && (
                            <div className="bg-white/50 rounded-lg p-4 text-left">
                              {parts.slice(1).map((part: string, index: number) => {
                                if (part.startsWith('**') && part.includes('**')) {
                                  const titleMatch = part.match(/\*\*(.+?)\*\*/);
                                  const title = titleMatch ? titleMatch[1] : '';
                                  const content = part.replace(/\*\*(.+?)\*\*\n?/, '');
                                  const items = content
                                    .split('\n')
                                    .filter((line: string) => line.startsWith('•'));

                                  return (
                                    <div key={index}>
                                      {title && (
                                        <p className="font-semibold text-red-800 mb-2">{title}</p>
                                      )}
                                      <ul className="space-y-2">
                                        {items.map((item: string, itemIndex: number) => (
                                          <li
                                            key={itemIndex}
                                            className="flex items-start gap-2 text-sm text-red-700"
                                          >
                                            <span className="text-red-400 mt-0.5">•</span>
                                            <span>{item.replace('• ', '')}</span>
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  );
                                }
                                return <p key={index}>{part}</p>;
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="bg-white/50 rounded-lg p-4 mb-6">
                    <p className="text-sm text-slate-600 mb-2">Attempted URL:</p>
                    <code className="text-sm text-slate-800 break-all">{report.url}</code>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-3 justify-center">
                    <Button asChild variant="outline" data-testid="button-try-different">
                      <a href="/">Try a Different URL</a>
                    </Button>
                    <Button
                      onClick={handleAnalyze}
                      disabled={isAnalyzing}
                      data-testid="button-retry"
                    >
                      {isAnalyzing ? 'Retrying...' : 'Retry This URL'}
                    </Button>
                  </div>
                </div>
              </div>
            ) : isComplete ? (
              <>
                {showGrantBanner && !isPrintMode && (
                  <div
                    className="mb-6 flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/70 p-4 sm:items-center"
                    data-testid="banner-full-report-grant"
                  >
                    <Gift className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 sm:mt-0" aria-hidden />
                    <p className="flex-1 text-sm text-blue-900">
                      You've unlocked the fix checklist for{' '}
                      <span className="font-semibold">{grantBannerHostname}</span> - you get{' '}
                      {fullReportGrantCap} free per month.{' '}
                      <Link href="/pricing" className="font-medium underline hover:no-underline">
                        Subscribe
                      </Link>{' '}
                      for unlimited fix checklists and automatic monitoring.
                    </p>
                    <button
                      type="button"
                      onClick={() => setGrantBannerDismissed(true)}
                      className="shrink-0 rounded-md p-1 text-blue-400 hover:bg-blue-100 hover:text-blue-600"
                      aria-label="Dismiss"
                      data-testid="button-dismiss-grant-banner"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}

                {renderAIPromptResults('top')}

                {isPrintMode ? (
                  <div className="mb-8 pb-4 border-b border-slate-200">
                    <h2 className="text-2xl font-bold text-slate-900 mb-1">AI Readiness Report</h2>
                    <p className="text-sm text-slate-500">
                      {report.url} -{' '}
                      {report.createdAt
                        ? new Date(report.createdAt).toLocaleDateString('en-US', {
                            year: 'numeric',
                            month: 'long',
                            day: 'numeric',
                          })
                        : 'Unknown date'}
                    </p>
                  </div>
                ) : (
                  <div className="print-hide bg-white rounded-2xl border border-slate-100 shadow-sm shadow-slate-100/50 p-6 md:p-8 mb-10">
                    <div className="mb-5">
                      <h3 className="text-sm font-medium text-slate-500">
                        Report from{' '}
                        {report.createdAt
                          ? new Date(report.createdAt).toLocaleDateString('en-US', {
                              year: 'numeric',
                              month: 'short',
                              day: 'numeric',
                            })
                          : 'Unknown'}
                        {' at '}
                        {report.createdAt
                          ? new Date(report.createdAt).toLocaleTimeString('en-US', {
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: true,
                            })
                          : 'Unknown'}
                      </h3>
                    </div>

                    <div className="relative">
                      <Input
                        value={urlInput !== null ? urlInput : report.url}
                        onChange={(e) => {
                          setUrlInput(e.target.value);
                          setAnalyzeError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !isAnalyzing) handleAnalyze();
                        }}
                        placeholder="Enter website URL..."
                        className="h-11 sm:h-16 pl-4 sm:pl-6 pr-24 sm:pr-36 text-sm sm:text-lg bg-white rounded-full border-2 border-slate-200 focus:border-blue-500 shadow-sm transition-all duration-200 focus-visible:ring-0 focus:ring-offset-0 focus:shadow-md"
                        disabled={isAnalyzing}
                        data-testid="input-url"
                      />
                      <div className="absolute inset-y-0 right-0 flex items-center pr-1.5 sm:pr-2">
                        <Button
                          onClick={handleAnalyze}
                          variant="primary"
                          disabled={isAnalyzing}
                          className="text-xs sm:text-sm px-3 sm:px-4 h-8 sm:h-10"
                          data-testid="button-analyze"
                        >
                          {isAnalyzing ? (
                            <>
                              <div className="animate-spin rounded-full h-3 w-3 sm:h-4 sm:w-4 border-b-2 border-white mr-1 sm:mr-2"></div>
                              <span className="hidden sm:inline">Analyzing...</span>
                              <span className="sm:hidden">...</span>
                            </>
                          ) : (
                            <span>Analyze</span>
                          )}
                        </Button>
                      </div>
                    </div>
                    {analyzeError && (
                      <p className="text-sm text-red-600 mt-2 pl-4">{analyzeError}</p>
                    )}
                  </div>
                )}

                <AiBotAccess
                  gap={(report?.deterministicData as any)?.jsVisibilityGap ?? null}
                  isJavascriptRendered={!!(report?.deterministicData as any)?.isJavascriptRendered}
                  detectedFramework={(report?.deterministicData as any)?.detectedFramework ?? null}
                />

                <Card
                  className={`mb-10 border-0 rounded-2xl overflow-hidden print-avoid-break ${isPrintMode ? 'shadow-none border border-slate-200' : 'shadow-lg shadow-slate-200/50'}`}
                >
                  <CardContent className={isPrintMode ? 'p-6' : 'p-8 md:p-10'}>
                    {/* Print renders at ~680px layout width, below the lg:
                        breakpoint - without the explicit 2-col override the
                        score + screenshot stack taller than a page and
                        print-avoid-break shoves the whole card, leaving a
                        blank page behind. */}
                    <div
                      className={
                        isPrintMode
                          ? 'grid grid-cols-2 gap-6'
                          : 'grid grid-cols-1 lg:grid-cols-2 gap-10'
                      }
                    >
                      <div className="flex flex-col">
                        <h3 className="text-xl font-semibold text-slate-900 mb-6">
                          AI Readiness Score:{' '}
                          <span className={scores.readinessDescription.color}>
                            {scores.readinessDescription.text}
                          </span>
                        </h3>
                        <div className="text-center">
                          <div className="flex justify-center mb-6">
                            <CircularProgress
                              value={scores.totalAIReadinessScore}
                              label={scores.totalAIReadinessScore.toString()}
                              color={getScoreColor(scores.totalAIReadinessScore)}
                              size="xl"
                              showLabel={false}
                            />
                          </div>
                          <div className="flex justify-center mt-6 mb-6">
                            <div className="flex items-center gap-6 text-xs">
                              <div className="flex items-center gap-2">
                                <div className="w-3 h-3 rounded-full bg-red-500"></div>
                                <span className="text-slate-500">0-49</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="w-3 h-3 rounded-full bg-amber-500"></div>
                                <span className="text-slate-500">50-84</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                                <span className="text-slate-500">85-100</span>
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="mt-8 pt-8 border-t border-slate-100">
                          <div className="flex justify-between items-center gap-6">
                            <div
                              className="flex-1 text-center p-4 rounded-xl bg-slate-50/50 hover:bg-slate-50 transition-colors cursor-pointer group"
                              onClick={() =>
                                document
                                  .getElementById('content-section')
                                  ?.scrollIntoView({ behavior: 'smooth' })
                              }
                              data-testid="button-scroll-content"
                            >
                              <CircularProgress
                                value={Math.round(scores.contentScore.overall * 10)}
                                label=""
                                color={getScoreColor(Math.round(scores.contentScore.overall * 10))}
                                size="sm"
                                showLabel={false}
                              />
                              <p className="mt-3 text-sm font-medium text-slate-700 group-hover:text-primary transition-colors">
                                Content
                              </p>
                            </div>

                            <div
                              className="flex-1 text-center p-4 rounded-xl bg-slate-50/50 hover:bg-slate-50 transition-colors cursor-pointer group"
                              onClick={() =>
                                document
                                  .getElementById('crawlability')
                                  ?.scrollIntoView({ behavior: 'smooth' })
                              }
                              data-testid="button-scroll-crawlability"
                            >
                              <CircularProgress
                                value={scores.crawlabilityScore}
                                label=""
                                color={getScoreColor(scores.crawlabilityScore)}
                                size="sm"
                                showLabel={false}
                              />
                              <p className="mt-3 text-sm font-medium text-slate-700 group-hover:text-primary transition-colors">
                                Crawlability
                              </p>
                            </div>

                            {(report.deterministicData as any)?.agent_readiness_analysis && (
                              <div
                                className="flex-1 text-center p-4 rounded-xl bg-slate-50/50 hover:bg-slate-50 transition-colors cursor-pointer group"
                                onClick={() =>
                                  document
                                    .getElementById('agent-readiness')
                                    ?.scrollIntoView({ behavior: 'smooth' })
                                }
                                data-testid="button-scroll-agent-readiness"
                              >
                                <div className="w-12 h-12 mx-auto rounded-full bg-violet-100 flex items-center justify-center">
                                  <span className="text-sm font-bold text-violet-700">
                                    {
                                      (report.deterministicData as any).agent_readiness_analysis
                                        .detectedCount
                                    }
                                    /8
                                  </span>
                                </div>
                                <p className="mt-3 text-sm font-medium text-slate-700 group-hover:text-primary transition-colors">
                                  Agents
                                  {(report.deterministicData as any).agent_readiness_analysis
                                    .bonusPoints > 0 &&
                                    ` +${(report.deterministicData as any).agent_readiness_analysis.bonusPoints}`}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col">
                        <div className="flex items-center justify-between mb-6">
                          <h3 className="text-xl font-semibold text-slate-900">
                            Website Screenshot
                          </h3>
                          {!isPrintMode && (
                            <div className="flex items-center gap-1">
                              <div className="relative flex flex-col items-center">
                                <button
                                  onClick={() => {
                                    navigator.clipboard.writeText(window.location.href);
                                    setLinkCopied(true);
                                    setTimeout(() => setLinkCopied(false), 2000);
                                  }}
                                  className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                                  title="Share report"
                                >
                                  <svg
                                    className="w-[22px] h-[22px]"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth={2}
                                    viewBox="0 0 24 24"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
                                    />
                                  </svg>
                                </button>
                                {linkCopied && (
                                  <span className="absolute top-full mt-1 text-sm font-medium text-emerald-600 whitespace-nowrap animate-fade-in">
                                    Link copied
                                  </span>
                                )}
                              </div>
                              <button
                                onClick={handleDownloadPdf}
                                disabled={isDownloadingPdf}
                                className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors disabled:opacity-50"
                                title="Download PDF report"
                                data-testid="button-download-pdf"
                              >
                                {isDownloadingPdf ? (
                                  <div className="animate-spin rounded-full h-[22px] w-[22px] border-b-2 border-slate-500" />
                                ) : (
                                  <Download className="w-[22px] h-[22px]" strokeWidth={2} />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                        <div
                          className="border border-slate-100 rounded-2xl overflow-hidden bg-gradient-to-br from-slate-50 to-slate-100"
                          style={{ height: `${SCREENSHOT_HEIGHT}px` }}
                        >
                          {report.screenshotUrl || resolvedScreenshotUrl ? (
                            <div className="h-full flex items-center justify-center p-5">
                              <img
                                src={report.screenshotUrl || resolvedScreenshotUrl || ''}
                                alt={`Screenshot of ${report.url}`}
                                className="max-w-full max-h-full object-contain rounded-xl border border-slate-200 shadow-lg"
                                data-testid="img-screenshot"
                              />
                            </div>
                          ) : (
                            <div className="h-full flex items-center justify-center p-5">
                              <div className="w-full max-w-[600px] h-full max-h-[350px] rounded-xl border border-slate-200 bg-slate-100 overflow-hidden relative">
                                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/60 to-transparent animate-shimmer" />
                                <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                                  <svg
                                    className="w-12 h-12 mb-3 opacity-50"
                                    fill="none"
                                    stroke="currentColor"
                                    viewBox="0 0 24 24"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      strokeWidth={1.5}
                                      d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                                    />
                                  </svg>
                                  <p className="text-sm font-medium">Loading screenshot...</p>
                                  <p className="text-xs text-slate-300 mt-1">
                                    Capturing website preview
                                  </p>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {renderAIPromptResults('after-scores')}

                {renderAIPromptResults('after-ai-view')}

                <div className={isPrintMode ? 'print-section-break' : ''}>
                  <ContentSection
                    report={report}
                    contentScoreData={scores.contentScore}
                    contentVerdict={
                      (report.deterministicData as any)?.content_insights?.pageSummary?.verdict ??
                      null
                    }
                  />
                </div>

                {renderAIPromptResults('before-analysis')}

                {(report.readabilityMarkdown || report.extractedText || report.cleanedHtml) && (
                  <Card
                    className={`mb-10 mt-10 border-0 rounded-2xl overflow-hidden print-section-break ${isPrintMode ? 'shadow-none border border-slate-200' : 'shadow-lg shadow-slate-200/50'}`}
                  >
                    <CardContent className="p-8 md:p-10">
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
                          How AI sees your site
                        </h3>
                        {!isPrintMode && (
                          <button
                            onClick={async () => {
                              const md = report.readabilityMarkdown || '';
                              const text = md
                                .replace(/^#{1,6}\s+/gm, '')
                                .replace(/\*\*(.+?)\*\*/g, '$1')
                                .replace(/\*(.+?)\*/g, '$1')
                                .replace(/\[(.+?)\]\(.+?\)/g, '$1')
                                .replace(/^>\s+/gm, '')
                                .replace(/^[\*\-]\s+/gm, '')
                                .replace(/^\d+\.\s+/gm, '')
                                .replace(/`(.+?)`/g, '$1')
                                .replace(/```[\s\S]*?```/g, '')
                                .trim();
                              try {
                                await navigator.clipboard.writeText(text);
                                setAiViewCopied(true);
                                setTimeout(() => setAiViewCopied(false), 2000);
                              } catch {}
                            }}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg border-2 border-slate-300 hover:border-slate-400 bg-white hover:bg-slate-50 transition-colors text-slate-700 hover:text-slate-900 shadow-sm"
                          >
                            {aiViewCopied ? (
                              <span className="text-emerald-600">Copied!</span>
                            ) : (
                              <span>Copy</span>
                            )}
                          </button>
                        )}
                      </div>
                      <p className="text-sm text-slate-500 mb-6">
                        This is how AI crawlers likely filter and index your page. By stripping away
                        visual styling and complex layouts, we can see exactly what content is
                        visible to large language models.
                      </p>

                      {report.readabilityMarkdown ? (
                        <ContentViewTabs
                          readabilityMarkdown={report.readabilityMarkdown}
                          readabilityStaticMarkdown={(report as any).readabilityStaticMarkdown}
                          cleanedHtml={report.cleanedHtml}
                          serverWordCount={
                            (report.deterministicData as any)?.helpful_content_signals?.word_count
                          }
                          staticWordCount={
                            (report.deterministicData as any)?.jsVisibilityGap?.staticWordCount
                          }
                          hasJsGap={
                            ((report.deterministicData as any)?.jsVisibilityGap?.missingPercent ??
                              0) >= 10
                          }
                          rawStaticWordCount={(report.deterministicData as any)?.rawStaticWordCount}
                          extractedWordCount={(report.deterministicData as any)?.extractedWordCount}
                        />
                      ) : (
                        <div className="bg-slate-50 rounded-xl p-6 text-center text-slate-500">
                          Markdown content not available
                        </div>
                      )}

                      {(report.aiPromptResults as any)?.page_description?.result && (
                        <div className="bg-slate-50 rounded-lg border border-slate-100 p-3 mt-4">
                          <p className="text-xs font-medium text-slate-500 mb-1">
                            How AI understands your page
                          </p>
                          <p className="text-sm text-slate-700 leading-relaxed">
                            {(report.aiPromptResults as any).page_description.result}
                          </p>
                        </div>
                      )}

                      <DeterministicOptimizationPrompt
                        readabilityMarkdown={report.readabilityMarkdown}
                        sentences={null}
                        pageType={
                          (report.deterministicData as any)?.enhanced_schema_analysis
                            ?.likelyPageType ?? 'Unknown'
                        }
                        highPct={0}
                        mediumPct={0}
                        lowPct={0}
                        issues={[]}
                        userPlan={(user as any)?.plan ?? null}
                        isAdmin={isAdmin}
                      />
                    </CardContent>
                  </Card>
                )}

                <div className={isPrintMode ? 'print-section-break' : ''}>
                  <AnalysisResults report={report} />
                </div>

                {renderAIPromptResults('after-analysis')}

                {renderAIPromptResults('bottom')}

                {/* Screen only: the PDF renders the print-optimized
                    "Recommended Fixes" page (PrintFixChecklistPage) instead,
                    so rendering FixChecklist here too would duplicate it. */}
                {!isPrintMode &&
                  (locked.has('fixChecklist') ? (
                    <div className="mt-10">
                      <LockedSection
                        sectionId="fixChecklist"
                        title="Fix checklist"
                        teaser="Get a copy-paste checklist of every fix, ready to hand to your AI coding assistant."
                        isAuthenticated={Boolean(isAuthenticated)}
                      />
                    </div>
                  ) : (
                    <div className="mt-10">
                      <FixChecklist
                        report={report}
                        contentScoreData={scores.contentScore}
                        crawlabilityReport={
                          (report.deterministicData as any)?.crawlability_analysis ?? null
                        }
                      />
                    </div>
                  ))}

                {report.url && jobId && (
                  <div className={isPrintMode ? '' : 'mt-12'}>
                    {/* In print mode the chart renders only when the domain has
                        2+ scans (the component returns null otherwise) and
                        handles its own page break. */}
                    <ScoreHistoryChart
                      url={report.url}
                      currentReportId={jobId}
                      printMode={isPrintMode}
                    />
                    {!isPrintMode &&
                      (isAuthenticated && hasFeature(user?.plan, 'monitoring.recurring') ? (
                        <ScheduleSection url={report.url} />
                      ) : (
                        <div className="mt-10">
                          <LockedSection
                            testId="locked-section-monitoring"
                            title="Monitor this site automatically"
                            teaser="Get weekly re-scans, score history over time, and alerts when your AI readiness drifts."
                            isAuthenticated={Boolean(isAuthenticated)}
                          />
                        </div>
                      ))}
                  </div>
                )}

                {/* Signup prompt banner for anonymous users */}
                {!isAuthenticated && !isPrintMode && (
                  <div className="print-hide mt-10 mb-4">
                    <Card className="border border-blue-100 bg-gradient-to-r from-blue-50/80 to-slate-50 rounded-2xl shadow-sm">
                      <CardContent className="flex flex-col sm:flex-row items-center justify-between gap-4 p-6 sm:p-8">
                        <div className="text-center sm:text-left">
                          <h3 className="text-lg font-semibold text-slate-900 mb-1">
                            Want to keep going?
                          </h3>
                          <p className="text-sm text-slate-500">
                            Create a free account and get 4 more scans.
                          </p>
                        </div>
                        <Button
                          variant="primary"
                          className="shrink-0 px-6"
                          onClick={() => {
                            const returnUrl = encodeURIComponent(
                              window.location.pathname + window.location.search,
                            );
                            window.location.href = `/auth/register?returnTo=${returnUrl}`;
                          }}
                        >
                          Create free account
                        </Button>
                      </CardContent>
                    </Card>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="text-center mb-8">
                  <h2 className="text-2xl font-bold text-slate-900 mb-2">Analyzing {report.url}</h2>
                  <p className="text-slate-600">
                    Job ID: <span className="font-mono text-sm">{jobId}</span>
                  </p>
                </div>

                <ProgressTracker report={report} />
              </>
            )}
          </main>
        </div>
      </div>
    </HelpPanelProvider>
  );
}
