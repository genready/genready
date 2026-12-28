/** The frame and the shared parts of the AI bot section. */
import type { ReactNode } from 'react';
import { SectionCard } from '@/components/ui/card';
import { COPY } from '@/lib/ai-bots';
import { bodyText, secondaryButton } from '../ai-visibility/ui';

/** The h1 of the page (pages/site/site-frame.tsx). */
export const HEADING_ID = 'ai-bots-heading';

export function Shell({ aside, children }: { aside?: string; children: ReactNode }) {
  return (
    <SectionCard headingId={HEADING_ID} aside={aside}>
      {children}
    </SectionCard>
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
