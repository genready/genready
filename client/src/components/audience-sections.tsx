/**
 * The two audience blocks on the homepage: people shipping apps built with
 * AI coding tools, and people running sites for clients. Each one names the
 * capability that matters to that audience and links to its landing page.
 *
 * Kept out of home.tsx, which is already long enough.
 */
import { Link } from 'wouter';
import { motion } from 'framer-motion';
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
    t: 'One report per domain, not per page',
    d: 'Site analysis discovers the URL set, classifies every page by type, and grades each section of the site separately, so a strong blog stops masking a weak product area.',
  },
  {
    t: 'Checks that only exist at site level',
    d: 'Which of eight AI crawlers robots.txt actually admits, whether llms.txt covers the pages worth quoting, and which page templates are missing their structured data.',
  },
  {
    t: 'Proof the work landed',
    d: 'Every weekly run is diffed against the last one: score movement, pages that improved or regressed, issue counts per metric. That diff is the client update.',
  },
  {
    t: 'Your name on the PDF',
    d: `White-label export on the Agency plan replaces our branding with yours, across ${PLANS.agency.monitoredDomains} monitored domains and up to ${PLANS.agency.siteAnalysisPageCap.toLocaleString()} pages a run.`,
  },
];

export function ClientWorkSection() {
  return (
    <section className="relative overflow-hidden bg-gradient-to-br from-slate-50 via-violet-50/30 to-slate-50 py-20 md:py-28">
      <div className="relative mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <motion.div className="mb-12 max-w-2xl" {...reveal}>
          <span className="mb-5 inline-flex items-center gap-2 rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-violet-800">
            Running sites for clients?
          </span>
          <h2 className="mb-5 text-3xl md:text-4xl font-bold tracking-tight text-slate-900">
            Answer &ldquo;why doesn&rsquo;t ChatGPT mention us&rdquo; with a number
          </h2>
          <p className="text-lg leading-relaxed text-slate-600">
            Scanning one URL settles an argument about one page. The Site Health Report covers the
            whole domain, runs itself every week, and produces something you can hand over.
          </p>
        </motion.div>

        <motion.div
          className="grid gap-4 md:grid-cols-2"
          {...reveal}
          transition={{ duration: 0.5, delay: 0.1 }}
        >
          {CLIENT_WORK_POINTS.map((p, i) => (
            <div
              key={p.t}
              className={`rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-shadow hover:shadow-md ${
                i === 0 ? 'md:col-span-2' : ''
              }`}
            >
              <h3 className="mb-2 text-lg font-bold text-slate-900">{p.t}</h3>
              <p className="text-[15px] leading-relaxed text-slate-500">{p.d}</p>
            </div>
          ))}
        </motion.div>

        <motion.div className="mt-8" {...reveal} transition={{ duration: 0.5, delay: 0.2 }}>
          <Link
            href="/for-agencies"
            className="inline-flex items-center gap-2 font-semibold text-violet-700 transition-colors hover:text-violet-800"
          >
            See how agencies use it
            <span aria-hidden="true">&rarr;</span>
          </Link>
        </motion.div>
      </div>
    </section>
  );
}
