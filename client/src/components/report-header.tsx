import type { ReactNode } from 'react';
import { getReadinessDescription } from '@shared/scoring';
import { isCheckError, type SiteChecks } from '@shared/siteChecks';
import { unscannedPagesText } from '@shared/scanResult';
import { ScoreRingCluster } from '@/components/score-ring-cluster';
import { ReportScreenshotPanel } from '@/components/report-screenshot-panel';
import { ShareLinkButton } from '@/components/share-link-button';
import { useLazyScreenshot } from '@/hooks/use-lazy-screenshot';
import { LearnMore } from '@/components/ui/learn-more-button';

interface ReportHeaderProps {
  hostname: string;
  scores: { overall?: number; content?: number; crawlability?: number };
  /** Pages of the run without a result. The scores do not count them. */
  failedPages?: number;
  siteChecks: SiteChecks | null;
  /**
   * Analysis report id for the crawled homepage, when the run scored one.
   * Null when the curated set excluded the homepage - the screenshot panel
   * then explains why it has nothing to show rather than shimmering forever.
   */
  homepageReportId: string | null;
  /** Screenshot already stored on that report, if the run captured one. */
  homepageScreenshotUrl?: string | null;
  /** Icon actions rendered before Share in the screenshot panel (e.g. PDF export). */
  extraActions?: ReactNode;
}

function agentDetected(siteChecks: SiteChecks | null): { count: number; total: number } | null {
  if (!siteChecks || isCheckError(siteChecks.agentStandards)) return null;
  return {
    count: siteChecks.agentStandards.detectedCount,
    total: siteChecks.agentStandards.totalCount,
  };
}

export function ReportHeader(props: ReportHeaderProps) {
  const overall = props.scores.overall ?? 0;
  const content = props.scores.content ?? 0;
  const crawlability = props.scores.crawlability ?? 0;
  const agents = agentDetected(props.siteChecks);
  const readiness = getReadinessDescription(overall);
  const unscanned = unscannedPagesText(props.failedPages);

  const screenshotUrl = useLazyScreenshot({
    reportId: props.homepageReportId,
    existingUrl: props.homepageScreenshotUrl ?? null,
    enabled: !!props.homepageReportId,
  });

  return (
    <section
      aria-labelledby="report-heading"
      className="mb-10 rounded-2xl border-0 bg-white shadow-lg shadow-slate-200/50 overflow-hidden"
      data-testid="site-health-hero"
    >
      <div className="p-8 md:p-10">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
          <div className="flex flex-col" data-testid="hero-scores">
            <ScoreRingCluster
              overall={overall}
              overallHeading={
                <span className="inline-flex items-center gap-1.5">
                  <span id="report-heading">
                    Site Health Score: <span className={readiness.color}>{readiness.text}</span>
                  </span>
                  <LearnMore
                    metricKey="Site Health Score"
                    variant="icon"
                    label="How the Site Health Score is calculated"
                  />
                </span>
              }
              items={[
                { key: 'content', label: 'Content', value: content },
                { key: 'crawlability', label: 'Crawlability', value: crawlability },
              ]}
              badge={agents ? { label: 'Agents', count: agents.count, total: agents.total } : null}
            />
            {unscanned && <p className="mt-6 text-sm text-slate-600">{unscanned}</p>}
          </div>

          <ReportScreenshotPanel
            screenshotUrl={screenshotUrl}
            url={props.hostname}
            heading="Homepage Screenshot"
            actions={
              <>
                {props.extraActions}
                <ShareLinkButton title="Share site health report" />
              </>
            }
            emptyHint={props.homepageReportId ? undefined : 'This run did not include the homepage'}
          />
        </div>
      </div>
    </section>
  );
}
