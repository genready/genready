/**
 * Prove: 2 rows. Signal 1: does the place name you. Signal 2: do the AI answers
 * name you, before and after. An unreadable page is grey, never an error colour:
 * it says nothing about the work.
 */
import { forwardRef, type ReactNode } from 'react';
import { CheckCircle2, Circle, Clock, HelpCircle } from 'lucide-react';
import type { ProveView, Share } from '@shared/aiGapTypes';
import { COPY, formatPct } from '@/lib/ai-visibility';
import { bodyText, divider, quietText, SafeLink, strongText } from './ui';

type Signal1 = ProveView['signal1']['state'];

const GOOD = 'text-emerald-700 dark:text-emerald-300';
const WAITING = 'text-amber-800 dark:text-amber-300';
const NEUTRAL = 'text-slate-600 dark:text-slate-300';

const SIGNAL1: Record<Signal1, { text: string; tone: string; icon: typeof Circle }> = {
  waiting: { text: COPY.proveWaiting, tone: NEUTRAL, icon: Clock },
  unreadable: { text: COPY.unreadable, tone: NEUTRAL, icon: HelpCircle },
  live: { text: COPY.proveLive, tone: GOOD, icon: CheckCircle2 },
  named: { text: COPY.proveNamed, tone: GOOD, icon: CheckCircle2 },
  not_named: { text: COPY.proveNotNamed, tone: WAITING, icon: Circle },
  // Placeholder: Task 9 writes the text of a removed post.
  removed: { text: COPY.unreadable, tone: NEUTRAL, icon: HelpCircle },
};

function Row({ signal, title, children }: { signal: 1 | 2; title: string; children: ReactNode }) {
  return (
    <div
      data-signal={signal}
      className={`grid gap-1 border-t py-3 first:border-t-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4 ${divider}`}
    >
      <dt className={`text-sm font-medium ${strongText}`}>{title}</dt>
      <dd className="m-0 text-sm">{children}</dd>
    </div>
  );
}

function Signal1Row({ signal1 }: { signal1: ProveView['signal1'] }) {
  const { text, tone, icon: Icon } = SIGNAL1[signal1.state];
  return (
    <Row signal={1} title={COPY.signal1Title}>
      <span
        data-state={signal1.state}
        className={`inline-flex items-center gap-1.5 font-medium ${tone}`}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden />
        <span>{text}</span>
      </span>
      {signal1.checkedOn && (
        <span className={`ml-2 ${quietText}`}>{COPY.checkedOn(signal1.checkedOn)}</span>
      )}
      {signal1.impressions !== null && (
        <p className={`mt-1 tabular-nums ${bodyText}`}>{COPY.impressions(signal1.impressions)}</p>
      )}
    </Row>
  );
}

function Period({ label, share, better }: { label: string; share: Share; better?: boolean }) {
  return (
    <div className="min-w-0">
      <span className={quietText}>{label}</span>
      <p
        className={`text-lg font-semibold tabular-nums ${
          share.mentionedPct === null ? quietText : better ? GOOD : strongText
        }`}
      >
        {share.mentionedPct === null ? COPY.noAnswers : formatPct(share.mentionedPct)}
      </p>
      {share.mentionedPct !== null && (
        <p className={`text-xs tabular-nums ${quietText}`}>{COPY.ofAnswers(share.answers)}</p>
      )}
      {share.citedPct !== null && (
        <p className={`text-xs tabular-nums ${quietText}`}>
          {COPY.proveCited(Math.round(share.citedPct))}
        </p>
      )}
    </div>
  );
}

function Signal2Row({ signal2 }: { signal2: ProveView['signal2'] }) {
  const { before, after, placeNamesYou } = signal2;
  const better =
    before.mentionedPct !== null &&
    after.mentionedPct !== null &&
    after.mentionedPct > before.mentionedPct;
  return (
    <Row signal={2} title={COPY.signal2Title}>
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        <Period label={COPY.before} share={before} />
        <Period label={COPY.after} share={after} better={better} />
      </div>
      {placeNamesYou !== null && (
        <p className={`mt-2 tabular-nums ${bodyText}`}>{COPY.placeNamesYou(placeNamesYou)}</p>
      )}
    </Row>
  );
}

interface BriefProveProps {
  prove: ProveView;
  /** The link that the user gave when the brief was marked done. */
  resultUrl?: string | null;
}

export const BriefProve = forwardRef<HTMLHeadingElement, BriefProveProps>(function BriefProve(
  { prove, resultUrl },
  headingRef,
) {
  return (
    <section aria-labelledby="aiv-prove-heading">
      <h3
        id="aiv-prove-heading"
        ref={headingRef}
        tabIndex={-1}
        className={`text-sm font-semibold focus:outline-none ${strongText}`}
      >
        {COPY.proveTitle}
      </h3>
      <p className={`mb-2 text-sm ${quietText}`}>{COPY.proveDates(prove.doneOn, prove.endsOn)}</p>
      {resultUrl && (
        <p className={`mb-2 text-sm ${bodyText}`}>
          {COPY.yourLink}: <SafeLink url={resultUrl} />
        </p>
      )}
      <dl className="m-0">
        <Signal1Row signal1={prove.signal1} />
        <Signal2Row signal2={prove.signal2} />
      </dl>
    </section>
  );
});
