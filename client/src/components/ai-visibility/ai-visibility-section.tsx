/**
 * "AI visibility" on the domain dashboard, above "Google Search". Paid: the
 * setup, then the weekly numbers of the tracking. Free: the one-time snapshot.
 * A free account never calls the paid routes, and a paid account never calls
 * the snapshot route. Owner-only, like the Search Console section.
 */
import { useState } from 'react';
import { hasFeature } from '@shared/plans';
import type { AiVisibilityOverview } from '@shared/aiVisibilityTypes';
import { useAuth } from '@/hooks/use-auth';
import {
  isPlanRequired,
  isUnavailable,
  useAiProfile,
  useAiVisibility,
  useTrackingProgress,
} from '@/hooks/use-ai-visibility';
import { COPY, nextCheckLine, progressLine } from '@/lib/ai-visibility';
import { GapList } from './gap-list';
import { PromptResultsTable } from './prompt-results-table';
import { PromptReviewDialog } from './prompt-review-dialog';
import { SnapshotCard } from './snapshot-card';
import { TopSourcesList } from './top-sources-list';
import {
  bodyText,
  LoadError,
  Message,
  Part,
  primaryButton,
  quietText,
  secondaryButton,
  Shell,
  strongText,
} from './ui';
import { UpgradePrompt } from './upgrade-prompt';
import { VisibilityChart } from './visibility-chart';
import { VisibilityHeadline } from './visibility-headline';
import { NotConfigured } from '@/components/not-configured';
import { selfHost } from '@/lib/self-host';

interface AiVisibilitySectionProps {
  domainId: string;
  hostname: string;
  verified: boolean;
}

/** When the next answers come, or why none come. */
function statusLine(overview: AiVisibilityOverview, verified: boolean): string | null {
  if (!verified) return COPY.verifyFirst;
  if (overview.state === 'draft') {
    const { startLimit } = overview;
    if (startLimit) return COPY.startLimit(startLimit.limit, startLimit.nextStart);
    return overview.capacity === 'waiting' ? COPY.waitingForCapacity : COPY.startsSoon;
  }
  if (overview.capacity === 'delayed') return COPY.nextCheckDelayed;
  return overview.nextCheck ? nextCheckLine(overview.nextCheck) : null;
}

function NotSetUp({ verified, onSetUp }: { verified: boolean; onSetUp: () => void }) {
  return (
    <Message
      action={
        <button
          type="button"
          onClick={onSetUp}
          disabled={!verified}
          aria-describedby={verified ? undefined : 'aiv-verify-first'}
          className={primaryButton}
        >
          {COPY.setUp}
        </button>
      }
    >
      <p>{COPY.intro}</p>
      {!verified && (
        <p id="aiv-verify-first" className={`mt-2 font-medium ${strongText}`}>
          {COPY.verifyFirst}
        </p>
      )}
    </Message>
  );
}

interface TrackingProps extends AiVisibilitySectionProps {
  overview: AiVisibilityOverview;
  onEdit: () => void;
}

function Prompts({ domainId }: { domainId: string }) {
  const { data, error, refetch } = useAiProfile(domainId, true);
  return (
    <Part>
      <h3 id="aiv-prompts-heading" className={`mb-3 font-semibold ${strongText}`}>
        {COPY.promptsTitle}
      </h3>
      {data ? (
        <PromptResultsTable domainId={domainId} prompts={data.prompts} />
      ) : error ? (
        <LoadError onRetry={() => void refetch()} />
      ) : (
        <p className={`text-sm ${quietText}`}>{COPY.loading}</p>
      )}
    </Part>
  );
}

function Tracking({ domainId, hostname, verified, overview, onEdit }: TrackingProps) {
  const { latestWeek, state, progress } = overview;
  const status = statusLine(overview, verified);
  const firstDay = verified && state === 'active' && overview.capacity === 'ok';
  return (
    <>
      <Part>
        <div className="mb-4 flex items-center justify-between gap-3 last:mb-0">
          <p className={`text-sm ${bodyText}`}>{status}</p>
          <button type="button" onClick={onEdit} className={secondaryButton}>
            {COPY.editPrompts}
          </button>
        </div>
        {progress && (
          <p
            role="status"
            className={
              latestWeek
                ? `mb-4 text-sm tabular-nums ${bodyText}`
                : `text-lg font-semibold tabular-nums ${strongText}`
            }
          >
            {progressLine(progress)}
          </p>
        )}
        {latestWeek && <VisibilityHeadline week={latestWeek} hostname={hostname} />}
        {!latestWeek && !progress && firstDay && (
          <p className={`text-lg font-semibold ${strongText}`}>{COPY.firstAnswersSoon}</p>
        )}
      </Part>
      {latestWeek && (
        <Part>
          <VisibilityChart domainId={domainId} />
        </Part>
      )}
      {state !== 'draft' && <Prompts domainId={domainId} />}
      {latestWeek && (
        <Part title={COPY.sourcesTitle}>
          <TopSourcesList sources={overview.topSources} hostname={hostname} />
        </Part>
      )}
      {(state === 'active' || state === 'paused') && <GapList domainId={domainId} />}
    </>
  );
}

function PaidSection(props: AiVisibilitySectionProps) {
  const { domainId, hostname, verified } = props;
  const { data, error, refetch } = useAiVisibility(domainId, '12w', true);
  useTrackingProgress(domainId, data?.state);
  // Fixed while the dialog is open: the first save changes the state below it.
  const [dialog, setDialog] = useState<'setup' | 'edit' | null>(null);

  if (isUnavailable(error)) {
    if (!selfHost()) return null;
    return (
      <Shell>
        <Message>
          <NotConfigured />
        </Message>
      </Shell>
    );
  }
  if (isPlanRequired(error)) {
    return (
      <Shell>
        <UpgradePrompt domainId={domainId} />
      </Shell>
    );
  }
  if (!data) {
    return (
      <Shell>
        <Message>
          {error ? <LoadError onRetry={() => void refetch()} /> : <p>{COPY.loading}</p>}
        </Message>
      </Shell>
    );
  }
  return (
    <Shell>
      {data.state === 'not_set_up' ? (
        <NotSetUp verified={verified} onSetUp={() => setDialog('setup')} />
      ) : (
        <Tracking {...props} overview={data} onEdit={() => setDialog('edit')} />
      )}
      {dialog && (
        <PromptReviewDialog
          domainId={domainId}
          hostname={hostname}
          mode={dialog}
          searchConsoleAvailable={data.searchConsoleAvailable}
          onClose={() => setDialog(null)}
        />
      )}
    </Shell>
  );
}

export function AiVisibilitySection(props: AiVisibilitySectionProps) {
  const { user, isAdmin, isLoading } = useAuth();
  // Until the plan is known, neither the paid nor the free routes may be called.
  if (isLoading || !user) return null;
  const paid = isAdmin || hasFeature(user.plan ?? null, 'tracking.citations');
  // The key drops an open dialog and its form when the page changes to another domain.
  return paid ? (
    <PaidSection key={props.domainId} {...props} />
  ) : (
    <SnapshotCard key={props.domainId} domainId={props.domainId} />
  );
}
