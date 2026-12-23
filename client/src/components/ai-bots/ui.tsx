/** The frame and the shared parts of the AI bot section. */
import type { ReactNode } from 'react';
import { COPY } from '@/lib/ai-bots';
import { bodyText, quietText, secondaryButton } from '../ai-visibility/ui';

export const HEADING_ID = 'ai-bots-heading';

export function Shell({ aside, children }: { aside?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={HEADING_ID}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id={HEADING_ID} tabIndex={-1} className="text-lg font-semibold focus:outline-none">
          {COPY.title}
        </h2>
        {aside && <p className={`text-sm ${quietText}`}>{aside}</p>}
      </div>
      <div className="overflow-hidden rounded-2xl bg-white shadow-lg shadow-slate-200/50 dark:bg-card dark:shadow-none">
        {children}
      </div>
    </section>
  );
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3" role="alert">
      <p className={`text-sm ${bodyText}`}>{COPY.loadError}</p>
      <button type="button" onClick={onRetry} className={secondaryButton}>
        {COPY.retry}
      </button>
    </div>
  );
}
