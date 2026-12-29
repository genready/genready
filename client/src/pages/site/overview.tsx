/** Overview: the report of the site, one sentence about each part, and the change over time. */
import { useMemo, type ReactNode } from 'react';
import { Link } from 'wouter';
import { getSiteAnalysisPageCap } from '@shared/plans';
import { CloudOnly } from '@/components/cloud-only';
import { DomainScoreHistoryChart } from '@/components/domain-score-history-chart';
import { ReportHeader } from '@/components/report-header';
import { SiteAnalysisDeltaCard } from '@/components/site-analysis-delta-card';
import { SiteAnalysisRunnerPanel } from '@/components/site-analysis-runner-panel';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { HelpPanelProvider } from '@/components/ui/help-panel';
import { useAuth } from '@/hooks/use-auth';
import type { SiteAnalysisPageRow } from '@/lib/api-domains';
import type { SitePart } from '@/lib/app-paths';
import { dayName, describeRunRefusal } from '@/lib/site-run-errors';
import { PartSummaries } from './part-summaries';
import { includesSiteScans } from './site-plan';
import type { ReadySite } from './use-site';

/**
 * The hero screenshot is the crawled homepage's. Site scans skip the screenshot,
 * so the hero asks for one of this report; a scan without the homepage has none,
 * and the panel says so.
 */
function homepageReportId(pages: SiteAnalysisPageRow[]): string | null {
  const complete = pages.filter((page) => page.report?.status === 'complete');
  const isRoot = ({ url }: SiteAnalysisPageRow) => {
    try {
      return new URL(url).pathname === '/';
    } catch {
      return false;
    }
  };
  const homepage = complete.find((page) => page.pageType === 'homepage') ?? complete.find(isRoot);
  return homepage?.report?.id ?? homepage?.analysisReportId ?? null;
}

/** The report of a complete scan, or the last one while the newest scan is not complete. */
export function SiteReportHeader({ site }: { site: ReadySite }) {
  const { domain, report, pages, pagesFailed } = site;
  const homepage = useMemo(() => homepageReportId(pages ?? []), [pages]);
  if (!report) return null;
  return (
    <ReportHeader
      hostname={domain.hostname}
      scores={report.aggregateScores ?? {}}
      failedPages={report.failedPages}
      siteChecks={report.siteChecks ?? null}
      homepageReportId={homepage}
      homepageHint={pagesFailed ? 'Could not load the pages of this scan' : undefined}
    />
  );
}

/** The change since the scan before, and the score of each scan. */
export function SiteScoreHistory({ site, readOnly }: { site: ReadySite; readOnly?: boolean }) {
  const { domain, report } = site;
  if (!report) return null;
  const watermark = report.completedAt ?? report.id;
  return (
    <div className="mt-8 space-y-8 empty:hidden">
      <SiteAnalysisDeltaCard siteAnalysisId={report.id} watermark={watermark} readOnly={readOnly} />
      <DomainScoreHistoryChart
        domainId={domain.id}
        hostname={domain.hostname}
        watermark={watermark}
        readOnly={readOnly}
      />
    </div>
  );
}

function StartCard({ title, text, action }: { title: string; text: string; action: ReactNode }) {
  return (
    <Card className="flex flex-col items-center border-dashed border-slate-300 p-8 text-center">
      <h2 className="font-semibold text-slate-900">{title}</h2>
      <p className="mb-4 mt-1 max-w-prose text-sm text-slate-600">{text}</p>
      {action}
    </Card>
  );
}

function FirstScan({ site }: { site: ReadySite }) {
  const { user, isAdmin } = useAuth();
  if (!includesSiteScans(user, isAdmin)) {
    return (
      <CloudOnly>
        <StartCard
          title="Site scans are included with paid plans"
          text="Your site is added. Free accounts can verify it. Upgrade to scan the whole site and get a score for each section."
          action={
            <Button asChild>
              <Link href="/pricing">See plans</Link>
            </Button>
          }
        />
      </CloudOnly>
    );
  }
  return (
    <StartCard
      title="Start your first site scan"
      text="We read your sitemap, or follow the links of your site. Then you choose which sections to score."
      action={
        <Button type="button" disabled={site.starting || site.paused} onClick={site.startScan}>
          {site.starting ? 'Starting…' : 'Scan the site'}
        </Button>
      }
    />
  );
}

/** Under a scan that has no report yet, or never gets one. */
function reportBelow({ report }: ReadySite): string | null {
  return report?.completedAt
    ? `The report below is from ${dayName(new Date(report.completedAt))}.`
    : null;
}

export function FailedScan({ site }: { site: ReadySite }) {
  const { latest, report, runRefusal, starting, paused } = site;
  return (
    <div className={`rounded-xl border border-red-200 bg-red-50 p-5 ${report ? 'mb-6' : ''}`}>
      <h2 className="font-semibold text-red-800">Last site scan failed</h2>
      {/* The stored text is for the owner: it asks to act, or is a raw exception. */}
      <p className="mt-1 text-sm text-red-700">
        {site.isOwner ? latest?.errorMessage : 'The newest site scan did not finish.'}
      </p>
      {report && <p className="mt-2 text-sm text-slate-700">{reportBelow(site)}</p>}
      {runRefusal && (
        <p className="mt-2 text-sm text-slate-700">{describeRunRefusal(runRefusal)}</p>
      )}
      {site.isOwner && site.canRetry && (
        <Button
          type="button"
          variant="outline"
          className="mt-3 bg-white"
          onClick={site.startScan}
          disabled={starting || paused}
        >
          {starting ? 'Retrying…' : 'Retry'}
        </Button>
      )}
    </div>
  );
}

interface OverviewProps {
  site: ReadySite;
  hiddenParts: ReadonlySet<SitePart>;
}

export function Overview({ site, hiddenParts }: OverviewProps) {
  const { user } = useAuth();
  const { latest, report, running, failed } = site;
  return (
    <HelpPanelProvider>
      {!latest && <FirstScan site={site} />}
      {/* The panel shows each state of the scan here, also the choice of the
          sections, so the person never goes to a different page. */}
      {running && latest && (
        <SiteAnalysisRunnerPanel
          siteAnalysisId={latest.id}
          hideWhenComplete
          planCap={getSiteAnalysisPageCap(user?.plan)}
        />
      )}
      {running && report && (
        <p className="mb-4 mt-8 text-sm text-slate-700">
          {reportBelow(site)} It changes when the new scan is complete.
        </p>
      )}
      {failed && <FailedScan site={site} />}
      <SiteReportHeader site={site} />
      <PartSummaries site={site} hiddenParts={hiddenParts} />
      <SiteScoreHistory site={site} />
    </HelpPanelProvider>
  );
}
