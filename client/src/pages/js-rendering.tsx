import { useEffect } from 'react';
import { Link } from 'wouter';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { UrlInputForm } from '@/components/url-input-form';
import { SourceLink } from '@/components/source-link';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { useScanLauncher } from '@/hooks/use-scan-launcher';
import { RenderingGapProofStrip } from '@/components/rendering-gap-proof-strip';
import { setPageSEO } from '@/lib/seo';
import { trackEvent } from '@/lib/analytics';
import { m } from 'framer-motion';
import { JsonLd } from '@/components/json-ld';
import { PLANS } from '@shared/plans';

/* ─── Data ─── */

interface CrawlerRow {
  bot: string;
  feeds: string;
  rendersJs: boolean;
  note?: string;
}

/** Sources: the Vercel and MERJ tests, and the pages of Google and Bing. */
const CRAWLERS: CrawlerRow[] = [
  { bot: 'GPTBot', feeds: 'Training of OpenAI models', rendersJs: false },
  { bot: 'OAI-SearchBot', feeds: 'ChatGPT Search', rendersJs: false },
  { bot: 'ClaudeBot', feeds: 'Training of Claude models', rendersJs: false },
  { bot: 'PerplexityBot', feeds: 'Perplexity', rendersJs: false },
  { bot: 'Googlebot', feeds: 'Google AI Overviews, Gemini', rendersJs: true },
  { bot: 'Bingbot', feeds: 'Microsoft Copilot', rendersJs: true, note: 'Yes, with limits' },
];

/**
 * Frameworks the detector names by fingerprint.
 * Source: server/workers/analysis/jsVisibilityGap.ts, detectFramework().
 */
const FRAMEWORK_FIXES = [
  {
    name: 'Next.js',
    accent: 'slate',
    verdict: 'Usually fine, until it is not',
    detail:
      'App Router server components ship real HTML. The gap opens when a page is marked "use client" end to end, or when the content arrives from a useEffect fetch after hydration.',
    fix: 'Move the data fetch into a server component, or export dynamic = "force-static" for pages that do not need per-request data.',
  },
  {
    name: 'Vite + React',
    accent: 'sky',
    verdict: 'The common problem case',
    detail:
      'A plain Vite SPA serves one <div id="root"></div> and a bundle. A bot that skips JavaScript gets an empty page, whatever a person sees on the screen.',
    fix: 'Build the HTML of the pages you want cited on the server or in advance, for example with Vike, or move the marketing pages to a static build.',
  },
  {
    name: 'Vue / Nuxt',
    accent: 'emerald',
    verdict: 'Depends on the mode',
    detail:
      'Nuxt in universal mode renders on the server and is fine. Nuxt with ssr: false, or a bare Vue SPA, hands crawlers the same empty shell a Vite app does.',
    fix: 'Keep ssr: true, or add nuxt generate for content routes that rarely change.',
  },
  {
    name: 'Astro',
    accent: 'blue',
    verdict: 'Safe by default',
    detail:
      'Astro ships HTML and hydrates islands on top. A gap here almost always means one island was given client:only instead of client:load.',
    fix: 'Swap client:only for client:load or client:visible so the server still renders the initial markup.',
  },
  {
    name: 'SvelteKit',
    accent: 'orange',
    verdict: 'Safe by default',
    detail:
      'Server rendering is on unless someone turned it off. Check for export const ssr = false in a +page.ts, which is the usual culprit.',
    fix: 'Remove the ssr: false export, or use prerender = true for static content routes.',
  },
  {
    name: 'Angular',
    accent: 'rose',
    verdict: 'Needs opting in',
    detail:
      'A default Angular build is client-rendered. The page exists only after the bundle runs, so the HTML a crawler receives carries your title and almost nothing else.',
    fix: 'Add Angular SSR (@angular/ssr) or prerender routes at build time.',
  },
] as const;

const ACCENTS: Record<string, { bar: string; chip: string; text: string }> = {
  slate: { bar: 'bg-slate-400', chip: 'bg-slate-100', text: 'text-slate-700' },
  sky: { bar: 'bg-sky-400', chip: 'bg-sky-50', text: 'text-sky-700' },
  emerald: { bar: 'bg-emerald-400', chip: 'bg-emerald-50', text: 'text-emerald-700' },
  blue: { bar: 'bg-blue-400', chip: 'bg-blue-50', text: 'text-blue-700' },
  orange: { bar: 'bg-orange-400', chip: 'bg-orange-50', text: 'text-orange-700' },
  rose: { bar: 'bg-rose-400', chip: 'bg-rose-50', text: 'text-rose-700' },
};

const FAQS = [
  {
    q: 'How do you measure the gap?',
    a: 'We load your page twice. Once we take only the raw HTML that your server returns. Once we open it in a real browser that runs your JavaScript. We compare the words that are visible in both versions and report the difference as a percentage. A result of 62% means that about six words in ten exist only after your JavaScript runs.',
  },
  {
    q: 'Which frameworks do you detect?',
    a: 'Next.js, React, Vue and Nuxt, Angular, SvelteKit, Remix, Astro, and generic webpack or chunked bundles. When we can name the framework, the finding names it, so the fix instruction matches the stack you actually shipped.',
  },
  {
    q: 'My site ranks fine on Google. Am I safe?',
    a: 'Not always. Googlebot runs JavaScript, so a site that builds its text in the browser can rank normally in Google. In tests, the bots of OpenAI, Anthropic and Perplexity did not run it. They got only the raw HTML of such a site, and that can be an empty page.',
  },
  {
    q: 'I built my site with Lovable, v0, Bolt or Cursor. Is it AI-ready?',
    a: 'It depends on how the site makes its pages, not on your text. A React app without server rendering sends an empty page and a bundle. In tests, the bots of OpenAI, Anthropic and Perplexity did not run that bundle. A scan reports the gap as a percentage and names the framework, so you know if a fix is worth it before you touch the build.',
  },
  {
    q: 'Does every page need server rendering?',
    a: 'No. Start with the pages carrying content you want quoted: your docs, your landing pages, your posts. A logged-in dashboard has nothing to cite, so leaving it client-rendered costs you nothing.',
  },
  {
    q: 'Can I check this without a tool?',
    a: 'Yes, roughly. Disable JavaScript in your browser and reload the page. The text that is gone is the text that a bot without JavaScript does not get. View-source works too: search the raw HTML for a sentence from the middle of your page, and if it is missing, it was rendered client-side. We do the same comparison, but we count it and tell you which pages are worst.',
  },
];

function JsRenderingJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'FAQPage',
        mainEntity: FAQS.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'GenReady', item: 'https://genready.ai' },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'JavaScript Rendering & AI Crawlers',
            item: 'https://genready.ai/js-rendering',
          },
        ],
      },
    ],
  };
  return <JsonLd data={data} />;
}

export default function JsRendering() {
  const scan = useScanLauncher('js-rendering-page');

  useEffect(() => {
    trackEvent('page_view', {
      referrer: document.referrer || null,
      path: window.location.pathname,
    });
    setPageSEO({
      title: 'Does ChatGPT See Your React Site? | JavaScript Rendering & AI Crawlers',
      description:
        'In tests, the bots of OpenAI, Anthropic and Perplexity did not run JavaScript. Measure how much of your React, Next.js, Vue or Angular site they can miss, and how to fix it.',
      path: '/js-rendering',
    });
  }, []);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <JsRenderingJsonLd />
      <Header />
      <SignupPromptDialog open={scan.showSignupPrompt} onOpenChange={scan.setShowSignupPrompt} />
      <UpgradePromptDialog
        open={scan.showUpgradePrompt}
        onOpenChange={scan.setShowUpgradePrompt}
        plan={scan.upgradePromptData.plan}
        reason={scan.upgradePromptData.reason}
        resetAt={scan.upgradePromptData.resetAt}
      />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden bg-gradient-to-br from-slate-50 via-amber-50/40 to-slate-50 py-16 md:py-24">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-amber-100/40 via-transparent to-transparent" />
          <div className="relative max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <m.div initial={false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
              <span className="inline-flex items-center gap-2 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-amber-800 mb-5">
                JavaScript rendering check
              </span>
              <h1 className="text-4xl md:text-5xl lg:text-[3.4rem] font-bold text-slate-900 mb-5 tracking-tight leading-[1.08]">
                Does ChatGPT see your React site?
              </h1>
              <p className="text-lg md:text-xl text-slate-600 max-w-2xl leading-relaxed">
                In tests, the bots of OpenAI, Anthropic and Perplexity read only the HTML that your
                server returns. They did not run JavaScript. If your site is a single-page app, they
                can miss a part of your text.
              </p>
            </m.div>

            <m.div
              className="mt-10"
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.15 }}
            >
              <UrlInputForm
                onSubmit={scan.handleAnalyze}
                isLoading={scan.isAnalyzing}
                serverError={scan.analyzeError}
                onErrorClear={scan.clearError}
                autoFocus
              />
              <p className="mt-3 text-sm text-slate-500">
                Free, up to {PLANS.free.scansPerDayPerUser} checks a day, no card. We report the gap
                as a percentage and name the framework behind it.
              </p>
            </m.div>
          </div>
        </section>

        {/* Crawler table */}
        <section className="py-16 md:py-20 bg-white border-y border-slate-200">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-3">
              Which AI crawlers run JavaScript
            </h2>
            <p className="text-slate-600 mb-8 max-w-2xl leading-relaxed">
              The "no" comes from{' '}
              <SourceLink source="vercelCrawlers">tests by Vercel and MERJ</SourceLink> (December
              2024). The crawler pages of OpenAI, Anthropic and Perplexity do not say this, and it
              can change. Text in the raw HTML is safe in every case.
            </p>

            <div
              className="overflow-x-auto rounded-xl border border-slate-200 shadow-sm"
              tabIndex={0}
              role="region"
              aria-label="What each crawler sees"
            >
              <table className="w-full text-left border-collapse min-w-[520px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Crawler
                    </th>
                    <th className="px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Feeds
                    </th>
                    <th className="px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Runs JavaScript
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {CRAWLERS.map((c) => (
                    <tr
                      key={c.bot}
                      className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70 transition-colors"
                    >
                      <td className="px-5 py-3.5 font-mono text-sm font-medium text-slate-900">
                        {c.bot}
                      </td>
                      <td className="px-5 py-3.5 text-sm text-slate-600">{c.feeds}</td>
                      <td className="px-5 py-3.5">
                        {c.rendersJs ? (
                          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            {c.note ?? 'Yes'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-red-700">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                            No, in tests
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* How we measure */}
        <section className="py-16 md:py-24 bg-slate-50">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-3">
              How we measure the gap
            </h2>
            <p className="text-slate-600 mb-10 max-w-2xl leading-relaxed">
              Not a guess from your framework&rsquo;s name. An actual before-and-after on your page.
            </p>

            <ol className="space-y-4">
              {[
                {
                  n: '01',
                  t: 'Fetch it the way a bot does',
                  d: 'We take the raw HTML that your server returns, run no JavaScript, and count the words that are visible in it.',
                },
                {
                  n: '02',
                  t: 'Fetch it again in a real browser',
                  d: 'A browser loads the same address and runs your JavaScript. We count the visible words again.',
                },
                {
                  n: '03',
                  t: 'Diff the two and name the framework',
                  d: 'The difference in words becomes your gap percentage. Fingerprints in the HTML tell us whether it was Next.js, Vue, Angular or something else, and the fix text matches.',
                },
              ].map((step) => (
                <li
                  key={step.n}
                  className="flex gap-5 bg-white rounded-xl border border-slate-200 px-6 py-5 shadow-sm"
                >
                  <span className="font-mono text-sm font-bold text-amber-700 pt-0.5">
                    {step.n}
                  </span>
                  <div>
                    <h3 className="font-bold text-slate-900 mb-1">{step.t}</h3>
                    <p className="max-w-2xl text-slate-500 text-[15px] leading-relaxed">{step.d}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-8 rounded-xl border border-slate-200 bg-white px-6 py-5 shadow-sm">
              <p className="max-w-2xl text-sm text-slate-600 leading-relaxed">
                <span className="font-semibold text-slate-900">How it is scored: </span>
                anything at or above 10% is flagged. Past 30% it counts as a high-severity finding,
                and past 50% it is critical, because then a bot without JavaScript misses more than
                half of the words. These limits are our own choice.
              </p>
            </div>
          </div>
        </section>

        {/* Framework grid */}
        <section className="py-16 md:py-24 bg-white">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-3">
              What to do, by framework
            </h2>
            <p className="text-slate-600 mb-10 max-w-2xl leading-relaxed">
              Shipping fast with an AI coding tool usually means taking whatever rendering mode the
              starter template came with. Here is what that choice costs you, stack by stack.
            </p>

            <div className="grid gap-4 sm:grid-cols-2">
              {FRAMEWORK_FIXES.map((f) => {
                const a = ACCENTS[f.accent];
                return (
                  <div
                    key={f.name}
                    className="group relative rounded-xl border border-slate-200 bg-white p-6 shadow-sm hover:shadow-md transition-shadow overflow-hidden"
                  >
                    <span className={`absolute left-0 top-0 h-full w-[3px] ${a.bar}`} />
                    <div className="flex items-baseline justify-between gap-3 mb-3">
                      <h3 className="text-lg font-bold text-slate-900">{f.name}</h3>
                      <span
                        className={`text-[11px] font-semibold uppercase tracking-wide px-2 py-1 rounded-md ${a.chip} ${a.text}`}
                      >
                        {f.verdict}
                      </span>
                    </div>
                    <p className="text-[15px] text-slate-500 leading-relaxed mb-3">{f.detail}</p>
                    <p className="text-[15px] text-slate-700 leading-relaxed">
                      <span className="font-semibold text-slate-900">Fix: </span>
                      {f.fix}
                    </p>
                  </div>
                );
              })}
            </div>
            <RenderingGapProofStrip />
          </div>
        </section>

        {/* FAQ */}
        <section className="py-16 md:py-24 bg-slate-50">
          <div className="max-w-read mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-10">
              Questions people ask
            </h2>
            <dl className="space-y-6">
              {FAQS.map((f) => (
                <div
                  key={f.q}
                  className="bg-white rounded-xl border border-slate-200 px-6 py-5 shadow-sm"
                >
                  <dt className="font-bold text-slate-900 mb-2">{f.q}</dt>
                  <dd className="text-[15px] text-slate-600 leading-relaxed">{f.a}</dd>
                </div>
              ))}
            </dl>

            <p className="mt-8 text-[15px] text-slate-600">
              The rendering gap is one of the checks in every scan. See{' '}
              <Link href="/pricing" className="text-blue-600 hover:text-blue-700 font-medium">
                what else we look at
              </Link>
              , or read the step-by-step{' '}
              <Link
                href="/help/fixing-javascript-rendering-for-ai-visibility"
                className="text-blue-600 hover:text-blue-700 font-medium"
              >
                rendering fix guide
              </Link>
              .
            </p>
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="py-16 md:py-20 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 relative overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(251,191,36,0.14),_transparent_60%)]" />
          <div className="relative max-w-2xl mx-auto px-4 sm:px-6 text-center">
            <h2 className="text-2xl md:text-3xl font-bold text-white mb-3">
              Find out what a bot without JavaScript gets
            </h2>
            <p className="text-slate-300 mb-8">
              One URL, about thirty seconds, and you will know the number.
            </p>
            <UrlInputForm
              onSubmit={scan.handleAnalyze}
              isLoading={scan.isAnalyzing}
              serverError={scan.analyzeError}
              onErrorClear={scan.clearError}
              variant="dark"
            />
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
