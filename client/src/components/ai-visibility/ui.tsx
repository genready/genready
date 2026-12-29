/** The frame, the messages and the shared classes of the AI visibility section. */
import type { ReactNode } from 'react';
import { SectionCard } from '@/components/ui/card';
import { COPY } from '@/lib/ai-visibility';
import { bodyText, divider, secondaryButton, strongText } from './styles';

export { SafeLink } from './safe-link';
export * from './styles';

/** The h1 of the page (pages/site/site-frame.tsx). */
export const HEADING_ID = 'ai-visibility-heading';

export function Shell({ children }: { children: ReactNode }) {
  return <SectionCard headingId={HEADING_ID}>{children}</SectionCard>;
}

/** One part of the card. The parts after the first have a line above them. */
export function Part({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className={`border-t px-5 py-5 first:border-t-0 sm:px-6 ${divider}`}>
      {title && <h3 className={`mb-3 font-semibold ${strongText}`}>{title}</h3>}
      {children}
    </div>
  );
}

export function Message({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-6">
      <div className={`min-w-0 max-w-prose text-sm ${bodyText}`}>{children}</div>
      {action}
    </div>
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
