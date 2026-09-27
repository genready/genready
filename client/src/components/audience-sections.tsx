/**
 * The two audience blocks on the homepage: people shipping apps built with
 * AI coding tools, and people running sites for clients. Each one names the
 * capability that matters to that audience and links to its landing page.
 *
 * Kept out of home.tsx, which is already long enough.
 */
import { Link } from 'wouter';
import { motion } from 'framer-motion';
import { CheckCircle } from 'lucide-react';
import { CircularProgress } from '@/components/ui/circular-progress';
import { PLANS } from '@shared/plans';
import { RenderingGapProofStrip } from '@/components/rendering-gap-proof-strip';

const isPrerendered =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="x-prerendered"]');

const reveal = {
  initial: isPrerendered ? false : ({ opacity: 0, y: 24 } as const),
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-80px' },
  transition: { duration: 0.5 },
};

/** Frameworks detectFramework() names by fingerprint, in the order it tries them. */
const DETECTED_FRAMEWORKS = [
  'Next.js',
  'React',
  'Vue / Nuxt',
  'Angular',
  'SvelteKit',
  'Remix',
  'Astro',
];

export function BuiltWithAiSection() {
  return (
    <section className="relative overflow-hidden bg-white py-20 md:py-28">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_rgba(251,191,36,0.10),_transparent_55%)]" />
      <div className="relative mx-auto grid max-w-6xl gap-12 px-4 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:gap-16 lg:px-8">
        <motion.div {...reveal}>
          <span className="mb-5 inline-flex items-center gap-2 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-amber-800">
            Built it with Lovable, v0 or Cursor?
          </span>
          <h2 className="mb-5 text-3xl md:text-4xl font-bold tracking-tight text-slate-900">
            Your app looks fine. The crawlers got an empty page.
          </h2>
          <p className="mb-5 text-lg leading-relaxed text-slate-600">
            AI coding tools ship React by default, and a React app with no server rendering serves
            crawlers one empty{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[0.9em] font-mono text-slate-700">
              &lt;div&gt;
            </code>{' '}
            and a bundle. GPTBot, ClaudeBot and PerplexityBot do not run that bundle, so whatever is
            on screen for a human is not what reaches them.
          </p>
          <p className="mb-8 text-lg leading-relaxed text-slate-600">
            We load your page twice, once as raw HTML and once in a real headless browser, and
            report the difference as a number. Then we name the framework behind it so the fix is
            specific rather than general advice.
          </p>

          <div className="mb-8 flex flex-wrap gap-2">
            {DETECTED_FRAMEWORKS.map((f) => (
              <span
                key={f}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[13px] text-slate-600"
              >
                {f}
              </span>
            ))}
          </div>

          <Link
            href="/js-rendering"
            className="inline-flex items-center gap-2 font-semibold text-amber-700 transition-colors hover:text-amber-800"
          >
            How the rendering check works
            <span aria-hidden="true">&rarr;</span>
          </Link>
        </motion.div>

        {/* Static vs rendered comparison */}
        <motion.div {...reveal} transition={{ duration: 0.5, delay: 0.12 }}>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg shadow-slate-200/60">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-3">
              <span className="text-sm font-semibold text-slate-900">JavaScript Rendering Gap</span>
              <span className="rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-700">
                Critical
              </span>
            </div>

            <div className="grid grid-cols-2 divide-x divide-slate-100">
              <div className="px-5 py-5">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  What GPTBot got
                </p>
                <div className="h-[50px] space-y-1.5" aria-hidden="true">
                  <div className="h-2 w-4/5 rounded bg-slate-200" />
                  <div className="h-2 w-1/3 rounded bg-slate-200" />
                </div>
                <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900">41</p>
                <p className="text-xs text-slate-500">words</p>
              </div>

              <div className="bg-slate-50/60 px-5 py-5">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  What a browser got
                </p>
                <div className="h-[50px] space-y-1.5" aria-hidden="true">
                  <div className="h-2 w-full rounded bg-emerald-300" />
                  <div className="h-2 w-11/12 rounded bg-emerald-300" />
                  <div className="h-2 w-full rounded bg-emerald-300" />
                  <div className="h-2 w-3/4 rounded bg-emerald-300" />
                </div>
                <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900">
                  1,284
                </p>
                <p className="text-xs text-slate-500">words</p>
              </div>
            </div>

            <div className="border-t border-slate-100 px-5 py-4">
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-sm text-slate-600">Invisible to AI crawlers</span>
                <span className="font-mono text-lg font-bold tabular-nums text-red-600">97%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-full w-[97%] rounded-full bg-gradient-to-r from-amber-400 to-red-500" />
              </div>
              <p className="mt-3 text-[13px] leading-relaxed text-slate-500">
                Detected: <span className="font-medium text-slate-700">Next.js</span>. Render this
                route on the server or pre-build it so the HTML arrives complete.
              </p>
            </div>
          </div>
          <p className="mt-3 text-center text-xs text-slate-400">
            Illustrative reading from a client-rendered page
          </p>
        </motion.div>
      </div>

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <RenderingGapProofStrip />
      </div>
    </section>
  );
}

const CLIENT_WORK_POINTS = [
  {
    lead: 'The whole domain, not one page',
    tail: 'every URL classified by type, each section graded on its own',
  },
  {
    lead: 'Checks a single page cannot answer',
    tail: 'AI crawler access, llms.txt coverage, schema gaps by template',
  },
  {
    lead: 'Rerun weekly, with a diff',
    tail: 'run it once a week per site and each run is compared to the last, so you can show what moved',
  },
  {
    lead: 'Your name on the PDF',
    tail: `white-label export, ${PLANS.agency.monitoredDomains} domains, up to ${PLANS.agency.siteAnalysisPageCap.toLocaleString()} pages a run`,
  },
];

/** Illustrative section grades for the report card. */
const SECTION_GRADES = [
  { name: 'Blog', score: 88, delta: 4 },
  { name: 'Docs', score: 71, delta: 9 },
  { name: 'Product', score: 43, delta: -3 },
];

function scoreTone(score: number): string {
  if (score >= 85) return 'bg-emerald-400';
  if (score >= 50) return 'bg-amber-400';
  return 'bg-red-400';
}

export function ClientWorkSection() {
  return (
    <section className="relative overflow-hidden bg-gradient-to-br from-slate-50 via-violet-50/30 to-slate-50 py-20 md:py-28">
      <div className="relative mx-auto grid max-w-6xl gap-12 px-4 sm:px-6 lg:grid-cols-2 lg:items-center lg:gap-16 lg:px-8">
        {/* Visual sits left here, mirroring the section above. */}
        <motion.div className="order-2 lg:order-1" {...reveal}>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg shadow-slate-200/60">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-3">
              <span className="text-sm font-semibold text-slate-900">Site Health Report</span>
              <span className="rounded-md bg-violet-100 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-violet-700">
                Latest run
              </span>
            </div>

            <div className="flex items-center gap-5 px-5 py-5">
              <CircularProgress value={72} label="" size="sm" showLabel={false} />
              <div>
                <p className="text-sm text-slate-500">248 pages across 4 sections</p>
                <p className="mt-0.5 text-sm font-semibold text-emerald-600">+6 since last run</p>
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-100 px-5 py-5">
              {SECTION_GRADES.map((g) => (
                <div key={g.name}>
                  <div className="mb-1.5 flex items-baseline justify-between">
                    <span className="text-[13px] font-medium text-slate-700">{g.name}</span>
                    <span className="font-mono text-[13px] tabular-nums text-slate-500">
                      {g.score}
                      <span
                        className={g.delta >= 0 ? 'ml-1.5 text-emerald-600' : 'ml-1.5 text-red-500'}
                      >
                        {g.delta >= 0 ? `+${g.delta}` : g.delta}
                      </span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${scoreTone(g.score)}`}
                      style={{ width: `${g.score}%` }}
                    />
                  </div>
                </div>
              ))}
              <p className="pt-1 text-center text-xs text-slate-400">and 1 more section</p>
            </div>
          </div>
          <p className="mt-3 text-center text-xs text-slate-400">
            Illustrative report for a monitored domain
          </p>
        </motion.div>

        <motion.div
          className="order-1 lg:order-2"
          {...reveal}
          transition={{ duration: 0.5, delay: 0.1 }}
        >
          <span className="mb-5 inline-flex items-center gap-2 rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-violet-800">
            Running sites for clients?
          </span>
          <h2 className="mb-5 text-3xl md:text-4xl font-bold tracking-tight text-slate-900">
            Answer &ldquo;why doesn&rsquo;t ChatGPT mention us&rdquo; with a number
          </h2>
          <p className="mb-7 text-lg leading-relaxed text-slate-600">
            One URL settles an argument about one page. The Site Health Report covers the whole
            domain and gives you something to hand over.
          </p>

          <ul className="space-y-3.5 text-slate-600">
            {CLIENT_WORK_POINTS.map((point) => (
              <li key={point.lead} className="flex items-start gap-3">
                <CheckCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-500" />
                <span>
                  <strong className="text-slate-800">{point.lead}</strong> - {point.tail}
                </span>
              </li>
            ))}
          </ul>

          <Link
            href="/for-agencies"
            className="mt-8 inline-flex items-center gap-2 font-semibold text-violet-700 transition-colors hover:text-violet-800"
          >
            See how agencies use it
            <span aria-hidden="true">&rarr;</span>
          </Link>
        </motion.div>
      </div>
    </section>
  );
}
