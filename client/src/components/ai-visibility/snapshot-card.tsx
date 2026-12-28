/**
 * The free snapshot: 5 prompts on 4 engines, once per account. A paid account
 * never renders this. `not_eligible` does not say why, so the text names both reasons.
 */
import type { ReactNode } from 'react';
import { ENGINE_LABELS, COPY, snapshotLine } from '@/lib/ai-visibility';
import { isUnavailable, useAiSnapshot } from '@/hooks/use-ai-visibility';
import type { SnapshotView } from '@shared/aiVisibilityTypes';
import { bodyText, divider, LoadError, Message, quietText, Shell, strongText } from './ui';
import { UpgradePrompt } from './upgrade-prompt';

function SnapshotResult({ view }: { view: SnapshotView }) {
  return (
    <div className="px-5 py-5 sm:px-6 sm:py-6">
      <p className={`text-xl font-semibold ${strongText}`}>
        {snapshotLine(view.mentioned, view.answers)}
      </p>
      <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
        <dl className="text-sm">
          {view.engines.map((e) => (
            <div
              key={e.engine}
              className={`flex items-baseline justify-between gap-4 border-b py-2 ${divider}`}
            >
              <dt className={bodyText}>{ENGINE_LABELS[e.engine]}</dt>
              <dd className={`font-medium tabular-nums ${strongText}`}>
                {e.answers > 0 ? `${e.mentioned} of ${e.answers}` : 'No answers'}
              </dd>
            </div>
          ))}
        </dl>
        {view.prompts.length > 0 && (
          <div className="text-sm">
            <h3 className={quietText}>The prompts we asked</h3>
            <ul className={`mt-1 space-y-1.5 ${bodyText}`}>
              {view.prompts.map((prompt) => (
                <li key={prompt} className="break-words">
                  {prompt}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

export function SnapshotCard({ domainId }: { domainId: string }) {
  const { data, error, refetch } = useAiSnapshot(domainId, true);
  if (isUnavailable(error)) return null;
  if (!data) {
    return (
      <Shell>
        <Message>
          {error ? <LoadError onRetry={() => void refetch()} /> : <p>{COPY.loading}</p>}
        </Message>
      </Shell>
    );
  }
  if (data.status === 'queued' || data.status === 'running') {
    return (
      <Shell>
        <Message>
          <p className={`font-medium ${strongText}`}>{COPY.snapshotQueued}</p>
          <p className="mt-1">{COPY.snapshotQueuedText}</p>
        </Message>
      </Shell>
    );
  }
  // A failed snapshot has nothing to say.
  let result: ReactNode = null;
  if (data.status === 'done') result = <SnapshotResult view={data} />;
  else if (data.status === 'not_eligible') {
    result = (
      <Message>
        <p className={`font-medium ${strongText}`}>{COPY.noSnapshot}</p>
        <p className="mt-1">{COPY.noSnapshotText}</p>
      </Message>
    );
  }
  return (
    <Shell>
      {result}
      <div className={result ? `border-t ${divider}` : undefined}>
        <UpgradePrompt domainId={domainId} />
      </div>
    </Shell>
  );
}
