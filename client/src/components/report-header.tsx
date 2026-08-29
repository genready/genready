import { verdictLine } from '@shared/siteGrades';
import { getReadinessDescription } from '@shared/scoring';
import { isCheckError, type SiteChecks } from '@shared/siteChecks';
import { ScoreRingCluster } from '@/components/score-ring-cluster';
import { ReportScreenshotPanel } from '@/components/report-screenshot-panel';
import { ShareLinkButton } from '@/components/share-link-button';
import { useLazyScreenshot } from '@/hooks/use-lazy-screenshot';

interface ReportHeaderProps {
  hostname: string;
  scores: { overall?: number; content?: number; crawlability?: number };
  siteChecks: SiteChecks | null;
  /** Overall score delta vs previous run, null when no previous run. */
  deltaOverall: number | null;
  /**
   * Analysis report id for the crawled homepage, when the run scored one.
   * Null when the curated set excluded the homepage - the screenshot panel
   * then explains why it has nothing to show rather than shimmering forever.
   */
  homepageReportId: string | null;
  /** Screenshot already stored on that report, if the run captured one. */
  homepageScreenshotUrl?: string | null;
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
  const verdict = verdictLine({
    content,
    crawlability,
    agentDetectedCount: agents ? agents.count : null,
  });
  const readiness = getReadinessDescription(overall);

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
                <span id="report-heading">
                  Site Health Score: <span className={readiness.color}>{readiness.text}</span>
                </span>
              }
              items={[
                { key: 'content', label: 'Content', value: content },
                { key: 'crawlability', label: 'Crawlability', value: crawlability },
              ]}
              badge={agents ? { label: 'Agents', count: agents.count, total: agents.total } : null}
            />
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <p className="text-slate-700">{verdict}</p>
              {props.deltaOverall !== null && (
                <span
                  className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium ${
                    props.deltaOverall >= 0
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  {props.deltaOverall >= 0 ? '▲' : '▼'} {Math.abs(props.deltaOverall).toFixed(1)}{' '}
                  since last run
                </span>
              )}
            </div>
          </div>

          <ReportScreenshotPanel
            screenshotUrl={screenshotUrl}
            url={props.hostname}
            heading="Homepage Screenshot"
            actions={<ShareLinkButton title="Share site health report" />}
            emptyHint={props.homepageReportId ? undefined : 'This run did not include the homepage'}
          />
        </div>
      </div>
    </section>
  );
}
