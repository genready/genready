/** A bot that the site refuses too often: what happens, how to fix it, or that it is on purpose. */
import { AlertTriangle } from 'lucide-react';
import type { AiBotWarning } from '@shared/aiBotTypes';
import { COPY, HELP_URL, warningText } from '@/lib/ai-bots';
import { amberButton } from '../ai-visibility/styles';
import { cloudPage } from '@shared/selfHostPages';

interface RefusedWarningProps {
  warning: AiBotWarning;
  /** The last day of old numbers, or null. */
  oldEnd: string | null;
  /** A block is being saved. The button stays focusable, so the focus is not lost. */
  busy: boolean;
  onBlockOnPurpose: () => void;
}

/** The icon and the words of a warning. The public page /ai-bot-visits shows them without buttons. */
export function WarningText({
  warning,
  oldEnd = null,
}: {
  warning: AiBotWarning;
  oldEnd?: string | null;
}) {
  const { title, body } = warningText(warning, oldEnd);
  return (
    <>
      <AlertTriangle
        className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400"
        aria-hidden
      />
      <div className="min-w-0">
        <h3 className="break-words font-semibold text-amber-950 dark:text-amber-50">
          <span className="sr-only">{COPY.warningLabel} </span>
          {title}
        </h3>
        <p className="mt-0.5 max-w-prose text-sm text-amber-900 dark:text-amber-100">{body}</p>
      </div>
    </>
  );
}

const quietButton =
  'rounded-lg px-1 py-1.5 max-md:min-h-11 text-sm font-medium text-amber-900 underline decoration-amber-400 underline-offset-4 transition-colors hover:decoration-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 dark:text-amber-100 dark:decoration-amber-600 dark:hover:decoration-amber-100';

export function RefusedWarning({ warning, oldEnd, busy, onBlockOnPurpose }: RefusedWarningProps) {
  const { title } = warningText(warning, oldEnd);
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-amber-200 last:border-b-0 bg-amber-50 px-5 py-4 dark:border-amber-800 dark:bg-amber-950/40 sm:px-6">
      <div role="status" className="flex min-w-[14rem] flex-1 gap-3">
        <WarningText warning={warning} oldEnd={oldEnd} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <a
          href={cloudPage(`${HELP_URL}#${warning.by}`)}
          data-button
          aria-label={`${COPY.howToFix}: ${title.charAt(0).toLowerCase()}${title.slice(1)}`}
          className={`${amberButton} bg-white dark:bg-transparent`}
        >
          {COPY.howToFix}
        </a>
        <button
          type="button"
          onClick={() => !busy && onBlockOnPurpose()}
          aria-disabled={busy}
          aria-label={`${COPY.blockOnPurpose}: ${warning.bot}`}
          className={quietButton}
        >
          {COPY.blockOnPurpose}
        </button>
      </div>
    </li>
  );
}
