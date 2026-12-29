import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Link } from 'wouter';
import { PLANS } from '@shared/plans';
import { Button } from '@/components/ui/button';
import { TRIAL_BUTTON, TRIAL_TERMS } from '@/components/pricing/pricing-content';
import { UrlInputForm } from '@/components/url-input-form';
import type { useScanLauncher } from '@/hooks/use-scan-launcher';
import { soldPlanNames } from '@/lib/ai-bots';
import { EXAMPLE_LABEL } from './example-label';
import { FOCUS_RING, H2, TEXT_LINK, WRAP } from './styles';

const TONES = {
  white: 'border-y border-slate-200 bg-white',
  ground: 'bg-slate-50',
} as const;

/** The opening of a page about a paid feature: the trial first, then a free scan of one page. */
export function ProductHero({ title, lead }: { title: string; lead: string }) {
  return (
    <section aria-labelledby="hero-title" className="bg-white py-14 md:py-20">
      <div className={WRAP}>
        <h1
          id="hero-title"
          className="max-w-[20ch] text-4xl [text-wrap:balance] font-bold leading-[1.08] tracking-tight text-slate-900 md:text-5xl lg:text-[3.6rem]"
        >
          {title}
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-slate-600 md:text-xl">{lead}</p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <Button asChild size="lg" className="text-base">
            <Link href="/pricing">{TRIAL_BUTTON}</Link>
          </Button>
          <a href="#scan" className={TEXT_LINK}>
            Scan one page for free
          </a>
        </div>
        <p className="mt-6 max-w-2xl text-sm text-slate-600">
          {`Part of the ${soldPlanNames()} plans, from $${PLANS.pro1.monthlyPrice} a month. ${TRIAL_TERMS}`}
        </p>
      </div>
    </section>
  );
}

/** Three or more facts with a check mark. */
export function FactList({ items }: { items: readonly string[] }) {
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={item} data-fact className="flex gap-3 leading-relaxed text-slate-700">
          <Check aria-hidden className="mt-1 h-4 w-4 shrink-0 text-emerald-700" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** One part of a public page: the title labels it, and a link can point to the title. */
export function PublicSection({
  id,
  title,
  tone = 'ground',
  children,
}: {
  id: string;
  title: ReactNode;
  tone?: keyof typeof TONES;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={`${TONES[tone]} py-16 md:py-24`}>
      <div className={WRAP}>
        <h2 id={id} className={`scroll-mt-24 ${H2}`}>
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

/** Three steps next to each other. */
export function StepsSection({
  id,
  title,
  steps,
}: {
  id: string;
  title: string;
  steps: readonly { title: string; body: string }[];
}) {
  return (
    <section aria-labelledby={id} className="border-y border-slate-200 bg-white py-16 md:py-20">
      <div className={WRAP}>
        <h2 id={id} className={`scroll-mt-24 ${H2}`}>
          {title}
        </h2>
        <ol className="mt-10 grid gap-8 md:grid-cols-3 md:gap-10">
          {steps.map((step, i) => (
            <li key={step.title} className="flex gap-4 md:block">
              <span aria-hidden className="text-3xl font-bold leading-none text-slate-400">
                {i + 1}
              </span>
              <div className="md:mt-4">
                <h3 className="font-bold text-slate-900">{step.title}</h3>
                <p className="mt-1 text-[15px] leading-relaxed text-slate-600">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** The frame of a part of the real screen with example numbers. */
export function ExampleFrame({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl shadow-slate-300/40">
      {children}
    </div>
  );
}

export function ExampleNote() {
  return <p className="text-sm text-slate-500">{EXAMPLE_LABEL}</p>;
}

/** The frame with the note below it. */
export function ExampleCard({ children }: { children: ReactNode }) {
  return (
    <>
      <ExampleFrame>{children}</ExampleFrame>
      <div className="mt-3">
        <ExampleNote />
      </div>
    </>
  );
}

/** The end of a product page: the trial, or a free scan of one page. */
export function ClosingAction({
  title,
  body,
  scan,
}: {
  title: string;
  body: string;
  scan: ReturnType<typeof useScanLauncher>;
}) {
  return (
    <section aria-labelledby="start" className="bg-slate-900 py-16 md:py-20">
      <div className={`${WRAP} grid gap-14 lg:grid-cols-[2fr_3fr] lg:gap-16`}>
        <div>
          <h2 id="start" className="text-2xl font-bold tracking-tight text-white md:text-3xl">
            {title}
          </h2>
          <p className="mb-6 mt-3 text-slate-300">{body}</p>
          <Link
            href="/pricing"
            data-button
            className={`inline-flex items-center justify-center rounded-xl px-6 py-3 font-semibold shadow-sm transition-colors ${FOCUS_RING} bg-white text-slate-900 hover:bg-slate-200 hover:text-slate-900 focus-visible:ring-white focus-visible:ring-offset-slate-900`}
          >
            {TRIAL_BUTTON}
          </Link>
          <p className="mt-4 text-sm text-slate-300">{TRIAL_TERMS}</p>
        </div>
        <div id="scan" className="min-w-0 scroll-mt-24">
          <h3 className="text-xl font-bold text-white">Or scan one page first</h3>
          <p className="mb-6 mt-3 text-slate-300">
            It is free. The report shows what AI crawlers get from the page.
          </p>
          <UrlInputForm
            onSubmit={scan.handleAnalyze}
            isLoading={scan.isAnalyzing}
            serverError={scan.analyzeError}
            onErrorClear={scan.clearError}
            variant="dark"
          />
        </div>
      </div>
    </section>
  );
}
