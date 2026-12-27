import { useMemo, useState } from 'react';
import { useParams, useLocation, Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  useDomain,
  useStartSiteAnalysis,
  useSiteAnalysis,
  useSiteAnalysisIssues,
} from '../hooks/use-domains';
import { useAuth } from '@/hooks/use-auth';
import { getDomainLimits, getSiteAnalysisPageCap, hasFeature } from '@shared/plans';
import { RankedPagesTable } from '../components/ranked-pages-table';
import { DomainIssuesSection } from '../components/domain-issues-section';
import { AiVisibilitySection } from '../components/ai-visibility/ai-visibility-section';
import { GoogleSearchSection } from '../components/search-console/google-search-section';
import { AiBotsSection } from '../components/ai-bots/ai-bots-section';
import { DomainFixFilesCard } from '../components/domain-fix-files-card';
import { DomainIssuesTrend } from '../components/domain-issues-trend';
import { SiteAnalysisDeltaCard } from '../components/site-analysis-delta-card';
import { SiteAnalysisRunnerPanel } from '../components/site-analysis-runner-panel';
import { DomainVerificationModal } from '../components/domain-verification-modal';
import { PausedSiteNotice } from '../components/paused-sites-banner';
import { DomainIdentityBar } from '../components/domain-identity-bar';
import { asksForClient, DomainPdfDownloadDialog } from '../components/domain-pdf-download-dialog';
import { DomainSiteMenu } from '../components/domain-site-menu';
import { ReportHeader } from '../components/report-header';
import { DomainScoreHistoryChart } from '../components/domain-score-history-chart';
import { AiAccessMap } from '../components/ai-access-map';
import { LlmsCoverageCard } from '../components/llms-coverage-card';
import { AgentStandardsCard } from '../components/agent-standards-card';
import { SchemaConsistencyCard } from '../components/schema-consistency-card';
import { SectionGrades } from '../components/section-grades';
import { HelpPanelProvider } from '@/components/ui/help-panel';
import { buildDomainHelpReportData } from '@/lib/help-report-data-domain';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { useDashboardContext } from '@/contexts/dashboard-context';
import { useToast } from '@/hooks/use-toast';
import { describeSiteRunError } from '@/lib/site-run-errors';
import { ToastAction } from '@/components/ui/toast';
import { trackEvent } from '@/lib/analytics';
import { ApiError } from '@/lib/queryClient';
import { siteRunActionLabel } from '@/lib/site-run-action';
import type { SiteChecks } from '@shared/siteChecks';
import { ShieldCheck, Download, Loader2 } from 'lucide-react';
import { CloudOnly } from '@/components/cloud-only';

export default function DomainDashboardPage() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { data: domainData, isLoading, isError, error } = useDomain(id);
  const { mutate: startAnalysis, isPending: starting } = useStartSiteAnalysis(id ?? '');
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [pdfDialogOpen, setPdfDialogOpen] = useState(false);
  const { user, isAdmin } = useAuth();
  const { toast } = useToast();
  const planCap = getSiteAnalysisPageCap(user?.plan);
  const siteAnalysisIncluded = isAdmin || getDomainLimits(user?.plan).siteAnalysesPerMonth !== 0;
  const canExportPdf = isAdmin || hasFeature(user?.plan ?? null, 'report.pdfExport');

  const cachedLatest = domainData?.latestSiteAnalysis ?? null;
  const { data: latestDetail } = useSiteAnalysis(cachedLatest?.id);

  // Prefer the live-polled detail over the cached useDomain copy so status
  // transitions (discovering -> awaiting_curation -> analyzing -> complete)
  // surface immediately without a manual refresh.
  const latest = latestDetail?.siteAnalysis ?? cachedLatest;
  const latestIsRunning = latest && latest.status !== 'complete' && latest.status !== 'failed';
  const latestIsTerminal = latest && (latest.status === 'complete' || latest.status === 'failed');
  const isComplete = !!(latestIsTerminal && latest?.status === 'complete');

  const siteChecks = latest?.siteChecks ?? null;

  // Same query key and watermark DomainIssuesSection used when it owned this
  // query, so TanStack Query dedupes rather than firing a second request.
  const { data: issuesData, isLoading: issuesLoading } = useSiteAnalysisIssues(
    latest?.status === 'complete' ? latest.id : undefined,
    latest?.completedAt ?? latest?.id ?? null,
  );
  const issues = issuesData?.issues;
  const helpReportData = useMemo(() => buildDomainHelpReportData(issues ?? []), [issues]);

  // The hero screenshot is the crawled homepage's. Bulk site-analysis runs
  // skip screenshot capture, so the hero triggers the lazy capture endpoint
  // for this report id; a curated run that excluded the homepage leaves this
  // null and the panel says so instead of shimmering forever.
  const homepageReportId = useMemo(() => {
    const pages = latestDetail?.pages ?? [];
    const homepage =
      pages.find((p) => p.pageType === 'homepage' && p.report?.status === 'complete') ??
      pages.find((p) => {
        if (p.report?.status !== 'complete') return false;
        try {
          return new URL(p.url).pathname === '/';
        } catch {
          return false;
        }
      });
    return homepage?.report?.id ?? homepage?.analysisReportId ?? null;
  }, [latestDetail?.pages]);

  // Rendered standalone at /domains/:id and nested under /dashboard, which
  // brings its own chrome - same split the single-URL report makes.
  const { insideDashboard } = useDashboardContext();

  // A deleted site, or someone else's, answers 404. Without this branch the
  // page sat on "Loading..." forever.
  // A refetch that fails for a moment keeps the page, and an open dialog with it.
  const signedOut = error instanceof ApiError && error.status === 401;
  const gone = error instanceof ApiError && error.status === 404;
  if (isError && (!domainData || signedOut || gone)) {
    return <DomainNotFound signedOut={signedOut} returnTo={`/domains/${id}`} />;
  }
  if (isLoading || !domainData) {
    return <div className="max-w-5xl mx-auto p-6 text-slate-500">Loading...</div>;
  }

  const { domain } = domainData;
  // A link viewer of a public report (server: siteReportAccess) only reads.
  const readOnly = domainData.isOwner === false;
  // A paused site (over the plan limit) runs no paid work: its run buttons stay off.
  const paused = !readOnly && !!domain.pausedAt;
  const isUnverified = !readOnly && domain.verificationStatus !== 'verified';

  function handleStartAnalysis() {
    startAnalysis(undefined, {
      onSuccess: () => {
        // Refresh the domain so useDomain picks up the new latestSiteAnalysis
        // and the SiteAnalysisRunnerPanel takes over inline. No navigation.
        queryClient.invalidateQueries({ queryKey: ['domain', id] });
      },
      onError: (err) => {
        toast({ title: 'Analysis not started', description: describeSiteRunError(err) });
      },
    });
  }

  const runLabel = siteRunActionLabel(latest?.status, starting);

  // Owner only: the routes of these sections answer 404 for a link viewer.
  // Above the issues section when the report shows, else after the setup or
  // run state, so free accounts without a site analysis see it too. Rendered at
  // one place in the tree: a second place would mount the sections again when
  // the run ends, and an open dialog would lose its edits.
  const searchSections =
    id && !readOnly ? (
      <>
        <div className="mt-8 empty:hidden">
          <AiVisibilitySection
            domainId={id}
            hostname={domain.hostname}
            verified={domain.verificationStatus === 'verified'}
          />
        </div>
        <div className="mt-8">
          <GoogleSearchSection domainId={id} hostname={domain.hostname} />
        </div>
        <div className="mt-8 empty:hidden">
          <AiBotsSection
            domainId={id}
            hostname={domain.hostname}
            hasIssues={isComplete && (issues?.length ?? 0) > 0}
            onVerify={() => setVerifyOpen(true)}
          />
        </div>
      </>
    ) : null;

  // Mirrors handleDownloadPdf in client/src/pages/report.tsx: fetch with
  // credentials, read the filename off Content-Disposition, hand the blob
  // to the browser via a revoked object URL, and toast on failure.
  // An Agency account first sees the dialog that asks who the report is for;
  // free users get the upgrade toast; everyone else gets the file at once.
  const handlePdfButton = () => {
    if (!latest?.id) return;
    if (!canExportPdf) {
      toast({
        title: 'PDF export is a Pro feature',
        description: 'Upgrade to a paid plan to download branded PDF reports.',
        action: (
          <ToastAction altText="See plans" onClick={() => setLocation('/pricing')}>
            See plans
          </ToastAction>
        ),
      });
      return;
    }
    if (asksForClient(user, domain)) setPdfDialogOpen(true);
    else void handleDownloadPdf();
  };

  const handleDownloadPdf = async () => {
    if (!latest?.id) return;
    setIsDownloadingPdf(true);
    try {
      const res = await fetch(`/api/site-analyses/${latest.id}/pdf`, { credentials: 'include' });
      if (!res.ok) throw new Error(`PDF generation failed (${res.status})`);
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const filename = disposition.match(/filename="?([^";]+)"?/)?.[1] ?? 'report.pdf';
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      trackEvent('pdf_downloaded', { siteAnalysisId: latest.id });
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

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {!insideDashboard && <Header />}
      <main className="flex-1 w-full max-w-5xl mx-auto p-6">
        {!readOnly && (
          <div className="mb-4">
            <Link href="/domains" className="text-sm text-slate-500 hover:text-slate-700">
              &larr; Sites
            </Link>
          </div>
        )}

        <DomainIdentityBar
          hostname={domain.hostname}
          verificationStatus={domain.verificationStatus}
          completedAt={latest?.status === 'complete' ? (latest.completedAt ?? null) : null}
          onVerify={readOnly ? undefined : () => setVerifyOpen(true)}
          onRerun={handleStartAnalysis}
          rerunLabel={readOnly ? null : runLabel}
          rerunDisabled={starting || !!latestIsRunning || paused}
          menu={
            readOnly ? undefined : (
              <DomainSiteMenu domainId={domain.id} hostname={domain.hostname} />
            )
          }
        />

        {paused && <PausedSiteNotice />}

        {isUnverified && (
          <div className="mb-6 border border-amber-200 bg-amber-50 rounded-2xl px-5 py-4 flex flex-wrap items-start gap-x-4 gap-y-3">
            <ShieldCheck className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            {/* min-w lets the button drop below the text on a phone instead of
                squeezing the text into a one-word column. */}
            <div className="flex-1 min-w-[12rem]">
              <div className="text-sm font-semibold text-amber-900">Unverified domain</div>
              <div className="text-sm text-amber-800 mt-0.5">
                Verify that you own this site with a DNS record, a meta tag or a file. Then page
                scans of this site join its history here, and no other account can claim it.
              </div>
            </div>
            <button
              className="text-sm font-medium text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg px-3 py-1.5 whitespace-nowrap"
              onClick={() => setVerifyOpen(true)}
            >
              Verify now
            </button>
          </div>
        )}

        {/* No analysis yet - show a single prominent CTA. */}
        {!latest && !readOnly && !siteAnalysisIncluded && (
          <CloudOnly>
            <div className="border border-dashed border-slate-300 rounded-2xl p-8 text-center bg-white">
              <div className="text-slate-700 font-medium mb-1">
                Site analysis is included with paid plans
              </div>
              <div className="text-sm text-slate-500 mb-4">
                Your site is added. Free accounts can verify it. Upgrade to crawl the whole site and
                get a score for each section.
              </div>
              <Link
                href="~/pricing"
                className="inline-block px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                See plans
              </Link>
            </div>
          </CloudOnly>
        )}
        {!latest && !readOnly && siteAnalysisIncluded && (
          <div className="border border-dashed border-slate-300 rounded-2xl p-8 text-center bg-white">
            <div className="text-slate-700 font-medium mb-1">Start your first site analysis</div>
            <div className="text-sm text-slate-500 mb-4">
              We'll crawl your sitemap (or fall back to a link crawler), then let you choose which
              sections to score.
            </div>
            <button
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
              disabled={starting || paused}
              onClick={handleStartAnalysis}
            >
              {starting ? 'Starting…' : 'Run site analysis'}
            </button>
          </div>
        )}

        {/* Latest run is mid-flight (discovering, awaiting_curation, queued,
          analyzing) - the runner panel handles all intermediate states
          inline so the user never bounces to a different page. */}
        {latestIsRunning && !readOnly && latest?.id && (
          <SiteAnalysisRunnerPanel siteAnalysisId={latest.id} hideWhenComplete planCap={planCap} />
        )}

        {/* Latest run is terminal and complete - render the Site Health Report:
          ReportHeader (score ring cluster + delta badge + rerun action),
          then agent readiness/discovery cards, the schema consistency card,
          per-page section grades, the run-over-run delta card, the issues
          section and trend, and the worst-scoring pages table. */}
        <HelpPanelProvider reportData={helpReportData}>
          {isComplete && latest && (
            <ReportHeader
              hostname={domain.hostname}
              scores={latest.aggregateScores ?? {}}
              failedPages={latest.failedPages}
              siteChecks={siteChecks}
              homepageReportId={homepageReportId}
              extraActions={
                !readOnly && (
                  <button
                    type="button"
                    onClick={handlePdfButton}
                    disabled={isDownloadingPdf}
                    className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-50 transition-colors"
                    title="Download PDF"
                    aria-label="Download PDF"
                    data-testid="button-download-site-pdf"
                  >
                    {isDownloadingPdf ? (
                      <Loader2 className="w-[22px] h-[22px] animate-spin" aria-hidden />
                    ) : (
                      <Download className="w-[22px] h-[22px]" strokeWidth={2} aria-hidden />
                    )}
                  </button>
                )
              }
            />
          )}

          {latestIsTerminal && latest?.status === 'failed' && (
            <div className="py-6 px-5 border border-red-200 bg-red-50 rounded-2xl">
              <div className="text-red-700 font-medium">Last analysis failed</div>
              <div className="text-red-600 text-sm mt-1">{latest.errorMessage}</div>
              {!readOnly && (
                <button
                  className="mt-3 px-3 py-1.5 text-sm font-medium bg-white hover:bg-red-100 border border-red-300 rounded-lg"
                  onClick={handleStartAnalysis}
                  disabled={starting || paused}
                >
                  {starting ? 'Retrying…' : 'Retry'}
                </button>
              )}
            </div>
          )}

          {searchSections}

          {isComplete && latest && (
            <>
              {id && (
                <div className="mt-8">
                  <DomainIssuesSection
                    issues={issues}
                    isLoading={issuesLoading}
                    domainId={id}
                    readOnly={readOnly}
                  />
                </div>
              )}

              {id && !readOnly && (
                <div className="mt-8">
                  <DomainFixFilesCard domainId={id} />
                </div>
              )}

              <div className="mt-8">
                <h2 className="text-lg font-semibold mb-3">Agent readiness &amp; discovery</h2>
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <AiAccessMap check={siteChecks?.aiAccess} />
                  <LlmsCoverageCard check={siteChecks?.llmsTxt} />
                  <AgentStandardsCard check={siteChecks?.agentStandards} />
                </div>
              </div>

              <div className="mt-8">
                <SchemaConsistencyCard check={siteChecks?.schemaConsistency} />
              </div>

              {latestDetail?.pages && latestDetail.pages.length > 0 && (
                <div className="mt-8">
                  <h2 className="text-lg font-semibold mb-3">Worst-scoring pages</h2>
                  <RankedPagesTable pages={latestDetail.pages} />
                </div>
              )}

              {latestDetail?.pages && latestDetail.pages.length > 0 && (
                <div className="mt-8">
                  <SectionGrades
                    pages={latestDetail.pages.map((p) => {
                      const scores = (p.report?.finalScores ?? null) as { overall?: number } | null;
                      return {
                        url: p.url,
                        overall: typeof scores?.overall === 'number' ? scores.overall : null,
                        pageType: p.pageType,
                      };
                    })}
                  />
                </div>
              )}

              <div className="mt-8">
                <SiteAnalysisDeltaCard
                  siteAnalysisId={latest.id}
                  watermark={latest.completedAt ?? latest.id}
                />
              </div>

              {id && (
                <div className="mt-8">
                  <DomainScoreHistoryChart
                    domainId={id}
                    hostname={domain.hostname}
                    watermark={latest.completedAt ?? latest.id}
                  />
                </div>
              )}

              {id && (
                <div className="mt-8">
                  <DomainIssuesTrend
                    domainId={id}
                    watermark={latest?.completedAt ?? latest?.id ?? null}
                  />
                </div>
              )}

              <DomainPdfDownloadDialog
                open={pdfDialogOpen}
                onOpenChange={setPdfDialogOpen}
                domainId={domain.id}
                clientName={domain.clientName}
                client={domain.client}
                onDownload={handleDownloadPdf}
              />
            </>
          )}
        </HelpPanelProvider>

        {verifyOpen && (
          <DomainVerificationModal
            domain={domain}
            open={verifyOpen}
            onClose={() => setVerifyOpen(false)}
          />
        )}
      </main>
      {!insideDashboard && <Footer />}
    </div>
  );
}

/**
 * Shown when a site can't be loaded. Signed out, the owner is asked to sign in
 * and brought back here, rather than told the site does not exist. Otherwise
 * the site was deleted or belongs to another account.
 */
export function DomainNotFound({
  signedOut = false,
  returnTo = '/domains',
}: {
  signedOut?: boolean;
  returnTo?: string;
}) {
  if (signedOut) {
    return (
      <div className="max-w-5xl mx-auto p-6" data-testid="domain-sign-in">
        <h1 className="text-lg font-semibold text-slate-900">Sign in to see this site</h1>
        <p className="mt-1 text-sm text-slate-600">Site reports are private to your account.</p>
        <a
          href={`/auth/login?returnTo=${encodeURIComponent(returnTo)}`}
          className="mt-4 inline-block rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
        >
          Sign in
        </a>
      </div>
    );
  }
  return (
    <div className="max-w-5xl mx-auto p-6" data-testid="domain-not-found">
      <h1 className="text-lg font-semibold text-slate-900">Site not found</h1>
      <p className="mt-1 text-sm text-slate-600">
        This site may have been deleted, or it belongs to a different account.
      </p>
      <Link href="/domains" className="mt-4 inline-block text-sm text-blue-700 hover:underline">
        &larr; Back to your sites
      </Link>
    </div>
  );
}
