/**
 * The free snapshot: 5 prompts on 4 engines, once per account. A paid account
 * never renders this. `not_eligible` does not say why, so the text names both reasons.
 */
import type { ReactNode } from 'react';
import { COPY } from '@/lib/ai-visibility';
import { isUnavailable, useAiSnapshot } from '@/hooks/use-ai-visibility';
import { SnapshotResult } from './snapshot-result';
import { divider, LoadError, Message, Shell, strongText } from './ui';
import { UpgradePrompt } from './upgrade-prompt';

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
