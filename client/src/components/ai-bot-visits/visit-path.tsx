/**
 * The idea of the public page in one look: a bot passes robots.txt, the firewall refuses it, and
 * the page never opens. The two usual tools look at the first and the last step only.
 */
import type { ReactNode } from 'react';
import { Ban, Check, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { EXAMPLE } from './example-data';

interface StepProps {
  place: string;
  node: ReactNode;
  /** The line to the next step. The last step has none. */
  line?: ReactNode;
  verdict: ReactNode;
  children: ReactNode;
  stacked: boolean;
}

// The line runs down on a phone, and to the right from 768 px if the path has the full width.
const lineClass = (stacked: boolean) =>
  cn(
    'absolute left-[15px] top-8 bottom-0 border-l-2',
    !stacked && 'md:left-8 md:right-0 md:bottom-auto md:top-[15px] md:border-l-0 md:border-t-2',
  );
const nodeBase = 'absolute left-0 top-0 flex h-8 w-8 items-center justify-center rounded-full';

function Step({ place, node, line, verdict, children, stacked }: StepProps) {
  return (
    <li
      className={cn(
        'relative pb-8 pl-12 last:pb-0',
        !stacked && 'md:pb-0 md:pl-0 md:pr-6 md:pt-12 md:last:pr-0',
      )}
    >
      {line}
      {node}
      <p className="text-sm font-medium text-slate-600">{place}</p>
      {verdict}
      <p className="mt-1 max-w-[34ch] text-[15px] leading-relaxed text-slate-600">{children}</p>
    </li>
  );
}

/** `stacked` keeps the steps one under the other, for a card that has half of the page. */
export function VisitPath({ stacked = false }: { stacked?: boolean }) {
  const lineBase = lineClass(stacked);
  return (
    <>
      <p id="visit-path-title" className="mb-6 text-lg font-semibold text-slate-900">
        Example: <span className="font-mono text-[0.95em]">{EXAMPLE.warning.bot}</span> asks for a
        page
      </p>
      <ol
        aria-labelledby="visit-path-title"
        className={stacked ? undefined : 'md:grid md:grid-cols-[1fr_1.2fr_1fr]'}
      >
        <Step
          stacked={stacked}
          place="robots.txt"
          line={
            <span
              aria-hidden
              className={`${lineBase} border-emerald-500 motion-safe:animate-draw-line`}
            />
          }
          node={
            <span aria-hidden className={`${nodeBase} bg-emerald-600 text-white`}>
              <Check className="h-4 w-4" strokeWidth={3} />
            </span>
          }
          verdict={<p className="text-2xl font-bold text-emerald-800">Allowed</p>}
        >
          A robots.txt check looks here. It finds no problem.
        </Step>
        <Step
          stacked={stacked}
          place="Your firewall"
          line={<span aria-hidden className={`${lineBase} border-dashed border-slate-300`} />}
          node={
            <span
              aria-hidden
              className={`${nodeBase} bg-amber-400 text-amber-950 ring-8 ring-amber-100`}
            >
              <Ban className="h-5 w-5" strokeWidth={2.5} />
            </span>
          }
          verdict={
            <p className="text-3xl font-bold tracking-tight text-amber-900 md:text-4xl">Refused</p>
          }
        >
          The bot gets error 403: access forbidden. GenReady looks here.
        </Step>
        <Step
          stacked={stacked}
          place="Your page"
          node={
            <span
              aria-hidden
              className={`${nodeBase} border-2 border-dashed border-slate-300 bg-white text-slate-500`}
            >
              <Minus className="h-4 w-4" />
            </span>
          }
          verdict={<p className="text-2xl font-bold text-slate-600">Never opened</p>}
        >
          Analytics scripts run here. They have no visit to count.
        </Step>
      </ol>
    </>
  );
}
