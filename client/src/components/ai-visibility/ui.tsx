/** The frame, the messages and the shared classes of the AI visibility section. */
import type { ReactNode } from 'react';
import { COPY, safeHttpUrl, urlLabel } from '@/lib/ai-visibility';

const buttonBase =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-50';

export const primaryButton = `${buttonBase} bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800`;
export const secondaryButton = `${buttonBase} border border-slate-300 text-slate-700 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700`;

export const strongText = 'text-slate-900 dark:text-slate-50';
export const bodyText = 'text-slate-600 dark:text-slate-300';
export const quietText = 'text-slate-500 dark:text-slate-400';
export const divider = 'border-slate-100 dark:border-slate-700';
export const errorText = 'text-sm text-red-700 dark:text-red-300';

/** Named and cited have the same colors in the engine rows and in the chart. */
export const seriesColors =
  '[--aiv-named:#1a73e8] [--aiv-cited:#00796b] [--aiv-fix:#e8710a] [--aiv-change:#64748b] dark:[--aiv-named:#4f8ff0] dark:[--aiv-cited:#14a08d] dark:[--aiv-change:#94a3b8]';

export const HEADING_ID = 'ai-visibility-heading';

export function Shell({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby={HEADING_ID}>
      <h2 id={HEADING_ID} tabIndex={-1} className="mb-3 text-lg font-semibold focus:outline-none">
        {COPY.title}
      </h2>
      <div className="overflow-hidden rounded-2xl bg-white shadow-lg shadow-slate-200/50 dark:bg-card dark:shadow-none">
        {children}
      </div>
    </section>
  );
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

export const linkClass =
  'rounded break-words text-blue-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400';

/**
 * A URL from our data or from an AI engine. A link only for http and https,
 * else plain text. The text is the host and the path, never the raw href.
 */
export function SafeLink({
  url,
  label,
  children,
}: {
  url: string;
  /** A bare address to show in place of the default label. It may break anywhere. */
  label?: string;
  children?: ReactNode;
}) {
  const href = safeHttpUrl(url);
  // A title breaks at words. A bare address has no spaces, so it may break anywhere.
  const wrap = children === undefined ? ' [overflow-wrap:anywhere]' : '';
  if (!href) return <span className={`break-words${wrap}`}>{children ?? label ?? url}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={`${linkClass}${wrap}`}
    >
      {children ?? label ?? urlLabel(href)}
    </a>
  );
}
