import { useEffect, useId, useMemo, useRef } from 'react';
import { AiPageDescription } from '@/components/ai-page-description';
import { SnapshotOfferCard } from '@/components/ai-visibility/snapshot-offer';
import { JsGapWarning } from '@/components/js-visibility-gap';
import { ReportScreenshotPanel } from '@/components/report-screenshot-panel';
import { ScoreRingCluster } from '@/components/score-ring-cluster';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { SeverityBadge } from '@/components/ui/severity-badge';
import { UrgencyPanel } from '@/components/urgency-panel';
import { UrlInputForm } from '@/components/url-input-form';
import { useAuth } from '@/hooks/use-auth';
import { useSnapshotOffer } from '@/hooks/use-snapshot-offer';
import type { LazyScreenshot } from '@/hooks/use-lazy-screenshot';
import { trackEvent } from '@/lib/analytics';
import type { ReportTab } from '@/lib/report-tabs';
import { cn } from '@/lib/utils';
import type { SnapshotOfferState } from '@shared/aiVisibilityTypes';
import { generateFixChecklist, type ChecklistItem } from '@shared/fixChecklist';
import { urgencyTriggers, type UrgencyTrigger } from '@shared/urgencyTriggers';
import { checksOf, type ReportView } from './report-data';
import { PartCards } from './report-tabs';
import type { ReportActions } from './use-report-actions';

const TOP_FIXES = 3;
/** In these states the AI snapshot has the main button, so the scan field has a quiet one. */
const STATES_WITH_BUTTON: readonly SnapshotOfferState[] = ['sign_up', 'available', 'done'];

interface SummaryTabProps {
  view: ReportView;
  screenshot: LazyScreenshot;
  scan: ReportActions['scan'];
  /** The tab is open, so a person can see it. */
  isOpen: boolean;
  goTo: (tab: ReportTab) => void;
}

export function SummaryTab({ view, screenshot, scan, isOpen, goTo }: SummaryTabProps) {
  const { report, scores, readOnly } = view;
  const checks = checksOf(report);
  const fixes = useMemo(
    () =>
      generateFixChecklist(
        report,
        scores.contentScore,
        checksOf(report).crawlability_analysis ?? null,
      ),
    [report, scores.contentScore],
  );
  const urgency = useUrgency(view, fixes, isOpen);
  const hasProblems = urgency.length > 0;
  const { data: offer } = useSnapshotOffer(view.jobId);
  const offerHasButton = !!offer && STATES_WITH_BUTTON.includes(offer.state);
  return (
    <PartCards>
      <JsGapWarning
        gap={checks.jsVisibilityGap}
        isJavascriptRendered={!!checks.isJavascriptRendered}
        onOpenDetails={() => goTo('crawlability')}
      />
      <ScoreCard view={view} screenshot={screenshot} goTo={goTo} />
      <SnapshotOfferCard
        reportId={view.jobId}
        offer={offer}
        isMain={!hasProblems}
        isOpen={isOpen}
      />
      {hasProblems && (
        <UrgencyPanel
          triggers={urgency}
          onSeeFixes={() => {
            trackEvent('urgency_panel_clicked', { reportId: view.jobId });
            goTo('fixes');
          }}
        />
      )}
      <TopFixes fixes={fixes} onSeeAll={() => goTo('fixes')} />
      {!readOnly && (
        <ScanCard url={report.url} scan={scan} isMain={!hasProblems && !offerHasButton} />
      )}
    </PartCards>
  );
}

/** Why a reader without an account should fix this page. Only for a report without a paid owner. */
function useUrgency(view: ReportView, fixes: ChecklistItem[], isOpen: boolean): UrgencyTrigger[] {
  const { jobId, report, ownerPaid } = view;
  // Until the account is known, a signed-in reader looks like a visitor.
  const { isLoading, isAuthenticated } = useAuth();
  const isForReader = !isLoading && !isAuthenticated && ownerPaid === false;
  const triggers = useMemo(() => {
    if (!isForReader) return [];
    const checks = checksOf(report);
    return urgencyTriggers({
      crawlability: checks.crawlability_analysis ?? null,
      jsMissingPercent: checks.jsVisibilityGap?.missingPercent,
      checklist: fixes,
    });
  }, [isForReader, report, fixes]);

  const keys = triggers.map(({ key }) => key).join(',');
  const counted = useRef(false);
  useEffect(() => {
    if (!isOpen || !keys || counted.current) return;
    counted.current = true;
    trackEvent('urgency_panel_shown', { reportId: jobId, triggers: keys });
  }, [isOpen, keys, jobId]);
  return triggers;
}

function ScoreCard({
  view,
  screenshot,
  goTo,
}: Pick<SummaryTabProps, 'view' | 'screenshot' | 'goTo'>) {
  const { report, scores, readOnly } = view;
  const agents = checksOf(report).agent_readiness_analysis;
  const hasBox = screenshot.url || (!readOnly && screenshot.status !== 'off');
  return (
    <Card className="overflow-hidden border-0 shadow-lg shadow-slate-200/50 print-avoid-break">
      <CardContent className="space-y-8 p-6 md:p-10">
        <div className={cn('grid grid-cols-1 gap-10', hasBox && 'lg:grid-cols-2')}>
          <ScoreRingCluster
            overall={scores.totalAIReadinessScore}
            overallHeading={
              <>
                AI Readiness Score:{' '}
                <span className={scores.readinessDescription.color}>
                  {scores.readinessDescription.text}
                </span>
              </>
            }
            items={[
              {
                key: 'content',
                label: 'Content',
                value: Math.round(scores.contentScore.overall * 10),
                testId: 'button-scroll-content',
                onClick: () => goTo('content'),
              },
              {
                key: 'crawlability',
                label: 'Crawlability',
                value: scores.crawlabilityScore,
                testId: 'button-scroll-crawlability',
                onClick: () => goTo('crawlability'),
              },
            ]}
            badge={
              agents && {
                label: 'Agents',
                count: agents.detectedCount,
                total: 8,
                suffix: agents.bonusPoints > 0 ? ` +${agents.bonusPoints}` : undefined,
                testId: 'button-scroll-agent-readiness',
                onClick: () => goTo('agent-readiness'),
              }
            }
          />
          {hasBox && <ReportScreenshotPanel screenshot={screenshot} url={report.url} />}
        </div>
        <AiPageDescription aiPromptResults={report.aiPromptResults} />
      </CardContent>
    </Card>
  );
}

function TopFixes({ fixes, onSeeAll }: { fixes: ChecklistItem[]; onSeeAll: () => void }) {
  const headingId = useId();
  if (fixes.length === 0) return null;
  return (
    <Card className="border-0 shadow-lg shadow-slate-200/50">
      <CardContent className="p-6 md:p-10">
        <section aria-labelledby={headingId}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h3 id={headingId} className="text-xl font-semibold text-slate-900">
              Fix these first
            </h3>
            <Button variant="outline" size="sm" onClick={onSeeAll} className="print:hidden">
              {fixes.length === 1 ? 'See the fix' : `See all ${fixes.length} fixes`}
            </Button>
          </div>
          <ol className="divide-y divide-slate-100">
            {fixes.slice(0, TOP_FIXES).map(({ severity, category, metric, problem, fix }) => (
              <li
                key={`${category} ${metric} ${problem} ${fix}`}
                data-testid="top-fix"
                className="flex items-start gap-3 py-3"
              >
                <SeverityBadge severity={severity} className="mt-1" />
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">{metric}</p>
                  <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">
                    {problem || fix}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </CardContent>
    </Card>
  );
}

interface ScanCardProps {
  url: string;
  scan: ReportActions['scan'];
  isMain: boolean;
}

function ScanCard({ url, scan, isMain }: ScanCardProps) {
  return (
    <Card className="border-0 shadow-lg shadow-slate-200/50 print:hidden">
      <CardContent className="p-6 md:p-10">
        <h3 className="mb-4 text-xl font-semibold text-slate-900">
          Scan this page again, or another one
        </h3>
        <UrlInputForm
          inApp
          buttonVariant={isMain ? 'default' : 'outline'}
          initialUrl={url}
          onSubmit={(address) => void scan.handleAnalyze(address)}
          isLoading={scan.isAnalyzing}
          serverError={scan.analyzeError}
          onErrorClear={scan.clearError}
        />
      </CardContent>
    </Card>
  );
}
