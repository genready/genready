/**
 * The hand-off of a plan to the customer's own AI: copy the prompt, or download it as a file.
 * GenReady writes no draft. The text comes from shared/planText.ts, and a person posts the result.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { GapKind } from '@shared/aiGaps';
import type { BriefView } from '@shared/aiGapTypes';
import { planPrompt, type PlanSite } from '@shared/planText';
import { COPY } from '@/lib/ai-visibility';
import { trackEvent } from '@/lib/analytics';
import { downloadFixFile } from '@/lib/api-fix-files';
import { errorText, secondaryButton, strongText } from './ui';

export type HandoffAction = 'copy_prompt' | 'download' | 'email';

/** Which hand-off of a plan do people use, and for which kind of plan? */
export function trackHandoff(domainId: string, kind: GapKind, action: HandoffAction): void {
  trackEvent('plan_handoff', { domainId, kind, action });
}

/** "genready-plan-example.com-2027-01-02.md": the host of the customer's site and the day. */
export function planFileName(hostname: string, day: Date): string {
  const host = hostname.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
  return `genready-plan-${host}-${day.toISOString().slice(0, 10)}.md`;
}

type CopyState = 'idle' | 'copied' | 'failed';
const COPIED_MS = 4000;
const HEADING_ID = 'aiv-handoff-heading';

export interface PlanHandoffProps {
  view: BriefView;
  site: PlanSite;
  domainId: string;
}

export function PlanHandoff({ view, site, domainId }: PlanHandoffProps) {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  // The clipboard call stays in the click handler: a browser allows it only there.
  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(planPrompt(view, site));
      setState('copied');
      trackHandoff(domainId, view.kind, 'copy_prompt');
      timer.current = setTimeout(() => setState('idle'), COPIED_MS);
    } catch {
      setState('failed');
    }
  };

  const download = () => {
    downloadFixFile({
      filename: planFileName(site.hostname, new Date()),
      contentType: 'text/markdown;charset=utf-8',
      content: planPrompt(view, site),
    });
    trackHandoff(domainId, view.kind, 'download');
  };

  return (
    <section
      aria-labelledby={HEADING_ID}
      className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900/40"
    >
      <h3 id={HEADING_ID} className={`text-sm font-semibold ${strongText}`}>
        {COPY.handoffHeading}
      </h3>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void copy()} className={secondaryButton}>
          {state === 'copied' ? (
            <Check className="h-4 w-4" aria-hidden />
          ) : (
            <Copy className="h-4 w-4" aria-hidden />
          )}
          {COPY.copyPrompt}
        </button>
        <button type="button" onClick={download} className={secondaryButton}>
          <Download className="h-4 w-4" aria-hidden />
          {COPY.downloadPlan}
        </button>
      </div>
      <p
        role="status"
        className={`text-sm font-medium ${strongText} ${state === 'copied' ? 'mt-2' : ''}`}
      >
        {state === 'copied' ? COPY.promptCopied : ''}
      </p>
      {state === 'failed' && (
        <p role="alert" className={`mt-2 ${errorText}`}>
          {COPY.copyFailed}
        </p>
      )}
    </section>
  );
}
