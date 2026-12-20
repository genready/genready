import { useEffect } from 'react';
import { Link } from 'wouter';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { UrlInputForm } from '@/components/url-input-form';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { useScanLauncher } from '@/hooks/use-scan-launcher';
import { setPageSEO } from '@/lib/seo';
import { trackEvent } from '@/lib/analytics';
import { AGENCY_TRIAL_SITE_CAP, PLANS, TRIAL_DAYS } from '@shared/plans';
import { m } from 'framer-motion';
import { JsonLd } from '@/components/json-ld';

// The smallest and the largest sold size of each family. The pricing page lists all sizes.
const AGENCY = PLANS.agency10;
const AGENCY50 = PLANS.agency50;
const PRO = PLANS.pro1;
const PRO5 = PLANS.pro5;

/* ─── Data ─── */

/**
 * Site-level checks that only exist on a domain run, not a single URL.
 * Source: server/services/siteChecks/ and server/services/siteAnalysisService.ts.
 */
const SITE_CHECKS = [
  {
    title: 'AI access map',
    body: 'One grid showing which of eight AI crawlers your robots.txt actually admits, per bot: GPTBot, ChatGPT-User, OAI-SearchBot, ClaudeBot, anthropic-ai, PerplexityBot, Google-Extended and CCBot. WAF blocks show up here too, which is where most surprises come from.',
  },
  {
    title: 'llms.txt coverage',
    body: 'Whether the file exists, whether it parses, and whether the pages you would want quoted are actually listed in it. Missing homepages and product pages get named.',
  },
  {
    title: 'Schema consistency',
    body: 'Structured data drifts template by template. We group pages by type and flag the templates where the markup is missing on some pages and present on others.',
  },
  {
    title: 'Section grades',
    body: 'We cluster the site into its real sections - blog, docs, product, marketing - and grade each one separately, so a strong blog stops hiding a weak product area.',
  },
  {
    title: 'Rendering gap across templates',
    body: 'A JavaScript rendering problem is almost never one page. Site analysis shows you which templates carry it and how many pages sit behind each one.',
  },
  {
    title: 'Run-over-run deltas',
    body: 'Each run is diffed against the last: score movement, pages that got better or worse, and issue counts per metric. That diff is the client email.',
  },
] as const;

const WORKFLOW = [
  {
    n: '01',
    t: 'Add the client domain',
    d: 'Verify it once. We discover the URL set from the sitemap, the feeds, and a bounded crawl, then classify each page by type.',
  },
  {
    n: '02',
    t: 'Rerun it every week',
    d: `Start a site analysis from the domain dashboard, or trigger it through the API or MCP to fit your own schedule. Each domain can run once a week, up to ${AGENCY.siteAnalysisPageCap.toLocaleString('en-US')} pages per run on Agency.`,
  },
  {
    n: '03',
    t: 'Hand over the PDF',
    d: 'Export the Site Health Report white-labelled, with your name on it instead of ours. Score, breakdowns, prioritized fix checklist, and the run-over-run delta.',
  },
  {
    n: '04',
    t: 'Prove the fix landed',
    d: 'Re-scan after the work ships. The delta between runs is the before-and-after you would otherwise assemble by hand.',
  },
] as const;

const FAQS = [
  {
    q: 'How is this different from running scans one page at a time?',
    a: 'A single-URL scan tells you about that URL. A domain run discovers the site, classifies every page by type, clusters it into sections, and answers questions that only exist at site level: does robots.txt admit each AI crawler, does llms.txt cover the pages worth quoting, which template is missing its schema, which section is dragging the average down.',
  },
  {
    q: 'What does white-label actually change?',
    a: `Your company name replaces GenReady throughout the exported PDF, so the document goes straight to the client without an intermediate rebuild step. It is on the ${AGENCY.label} plans.`,
  },
  {
    q: 'Can I drive this from my own reporting stack?',
    a: `Yes. The REST API returns the same analysis the dashboard shows, and there is an MCP server if you would rather have an agent run it. The agent gets the same weekly site checks as the dashboard, at no extra cost. The limits of each plan are on the pricing page.`,
  },
  {
    q: 'What if I only manage a couple of sites?',
    a: `Then Pro is the right plan. It covers ${PRO.monitoredDomains} to ${PRO5.monitoredDomains} sites, each checked every week, with full recommendations and PDF export. ${AGENCY.label} is for ${AGENCY.monitoredDomains} to ${AGENCY50.monitoredDomains} client sites with your own branding on the output.`,
  },
  {
    q: 'Can I try it before I pay?',
    a: `Yes. Every paid plan starts with a ${TRIAL_DAYS}-day free trial. A card is needed. The first charge is on day ${TRIAL_DAYS + 1}, and if you cancel before then you pay nothing. A trial on ${AGENCY.label} covers up to ${AGENCY_TRIAL_SITE_CAP} sites, whatever size you pick.`,
  },
  {
    q: 'Do scans count against a quota?',
    a: `Not on paid plans: scans in the app have no limit. Free has a fair-use limit of ${PLANS.free.scansPerDayPerUser} scans a day. Each site gets one full site check a week, from the dashboard or from your AI agent, and it costs the same either way. Single-page scans by your agent have a monthly allowance. The plan limits table on the pricing page shows every number. What you pay for is the weekly site check that shows each fix still holds, and the ready-to-commit fix files.`,
  },
];

function ForAgenciesJsonLd() {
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
            name: 'For Agencies',
            item: 'https://genready.ai/for-agencies',
          },
        ],
      },
    ],
  };
  return <JsonLd data={data} />;
}

export default function ForAgencies() {
  const scan = useScanLauncher('for-agencies-page');

  useEffect(() => {
    trackEvent('page_view', {
      referrer: document.referrer || null,
      path: window.location.pathname,
    });
    setPageSEO({
      title: 'AI Readiness for Agencies | Multi-Domain Site Reports & White-Label PDFs',
      description:
        'Check every client domain for AI search readiness. Site Health Reports you can rerun every week, run-over-run deltas, white-label PDF exports, and a REST API for your own reporting stack.',
      path: '/for-agencies',
    });
  }, []);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50">
      <ForAgenciesJsonLd />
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
        <section className="relative overflow-hidden bg-gradient-to-br from-slate-50 via-violet-50/40 to-slate-50 py-16 md:py-24">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_var(--tw-gradient-stops))] from-violet-100/50 via-transparent to-transparent" />
          <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <m.div initial={false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
              <span className="inline-flex items-center gap-2 rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-violet-800 mb-5">
                For agencies and studios
              </span>
              <h1 className="text-4xl md:text-5xl lg:text-[3.4rem] font-bold text-slate-900 mb-5 tracking-tight leading-[1.08]">
                Sell AI readiness without building the reporting
              </h1>
              <p className="text-lg md:text-xl text-slate-600 max-w-2xl leading-relaxed">
                Clients are starting to ask why ChatGPT does not mention them. Answer it with a
                measured report instead of an opinion, on every domain you run, as often as weekly,
                with your name on the PDF.
              </p>
            </m.div>

            <m.div
              className="mt-10 flex flex-wrap gap-3"
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.15 }}
            >
              <Link
                href="/pricing"
                className="inline-flex items-center justify-center rounded-xl bg-slate-900 px-6 py-3 font-semibold text-white shadow-sm transition-colors hover:bg-slate-800"
              >
                See the {AGENCY.label} plan &middot; from ${AGENCY.monthlyPrice}/mo
              </Link>
              <Link
                href="/docs/api"
                className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-6 py-3 font-semibold text-slate-700 shadow-sm transition-colors hover:border-slate-400 hover:bg-slate-50"
              >
                Read the API docs
              </Link>
            </m.div>

            <m.dl
              className="mt-12 grid grid-cols-3 gap-x-6 gap-y-6"
              initial={false}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.3 }}
            >
              {[
                {
                  v: AGENCY.monitoredDomains,
                  l: `client sites on the smallest ${AGENCY.label} plan`,
                },
                {
                  v: AGENCY50.monitoredDomains,
                  l: `client sites on the largest ${AGENCY50.label} plan`,
                },
                { v: 'Weekly', l: 'check of every site' },
              ].map((s) => (
                <div key={s.l} className="border-l-2 border-violet-300 pl-4">
                  <dt className="text-2xl md:text-3xl font-bold text-slate-900 tabular-nums">
                    {s.v}
                  </dt>
                  <dd className="text-sm text-slate-500 mt-0.5">{s.l}</dd>
                </div>
              ))}
            </m.dl>
          </div>
        </section>

        {/* Site-level checks */}
        <section className="py-16 md:py-24 bg-white border-y border-slate-200">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-3">
              What a domain run finds that a page scan cannot
            </h2>
            <p className="text-slate-600 mb-10 max-w-2xl leading-relaxed">
              The Site Health Report crawls the domain, classifies every page by type, and runs a
              second tier of checks that only make sense across a whole site.
            </p>

            <div className="grid gap-4 md:grid-cols-2">
              {SITE_CHECKS.map((c, i) => (
                <div
                  key={c.title}
                  className={`rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-shadow hover:shadow-md ${
                    i === 0 ? 'md:col-span-2 md:bg-slate-50/80' : ''
                  }`}
                >
                  <h3 className="text-lg font-bold text-slate-900 mb-2">{c.title}</h3>
                  <p className="text-[15px] text-slate-500 leading-relaxed">{c.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Workflow */}
        <section className="py-16 md:py-24 bg-slate-50">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-10">
              How it fits a retainer
            </h2>
            <ol className="space-y-4">
              {WORKFLOW.map((step) => (
                <li
                  key={step.n}
                  className="flex gap-5 rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm"
                >
                  <span className="pt-0.5 font-mono text-sm font-bold text-violet-600">
                    {step.n}
                  </span>
                  <div>
                    <h3 className="font-bold text-slate-900 mb-1">{step.t}</h3>
                    <p className="text-[15px] text-slate-500 leading-relaxed">{step.d}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Pro and Agency */}
        <section className="py-16 md:py-24 bg-white">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-3">
              Pro or {AGENCY.label}
            </h2>
            <p className="text-slate-600 mb-10 max-w-2xl leading-relaxed">
              Choose by the number of sites you run and whose name goes on the report.
            </p>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
                <h3 className="text-xl font-bold text-slate-900">
                  Pro{' '}
                  <span className="text-slate-500 font-medium">from ${PRO.monthlyPrice}/mo</span>
                </h3>
                <p className="mt-1 text-sm text-slate-500">{PRO.description}</p>
                <ul className="mt-5 space-y-2.5 text-[15px] text-slate-600">
                  <li>
                    {PRO.monitoredDomains} to {PRO5.monitoredDomains} sites, each checked every week
                  </li>
                  <li>Ready-to-commit fix files</li>
                  <li>PDF export with score history</li>
                  <li>Works with your AI agent (MCP and API)</li>
                </ul>
              </div>

              <div className="relative rounded-2xl border-2 border-violet-300 bg-gradient-to-br from-violet-50/60 to-white p-7 shadow-md">
                <span className="absolute -top-3 left-7 rounded-full bg-violet-600 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-white">
                  For client work
                </span>
                <h3 className="text-xl font-bold text-slate-900">
                  {AGENCY.label}{' '}
                  <span className="text-slate-500 font-medium">from ${AGENCY.monthlyPrice}/mo</span>
                </h3>
                <p className="mt-1 text-sm text-slate-500">{AGENCY.description}</p>
                <ul className="mt-5 space-y-2.5 text-[15px] text-slate-700">
                  <li className="font-medium">
                    {AGENCY.monitoredDomains} to {AGENCY50.monitoredDomains} client sites, each
                    checked every week
                  </li>
                  <li className="font-medium">White-label PDF report with your brand</li>
                  <li className="font-medium">Priority support</li>
                </ul>
                <Link
                  href="/pricing"
                  className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-violet-600 px-5 py-3 font-semibold text-white shadow-sm transition-colors hover:bg-violet-700"
                >
                  See {AGENCY.label} sizes and prices
                </Link>
                <p className="mt-3 text-center text-xs text-slate-500">
                  {TRIAL_DAYS}-day free trial. Card needed. The first charge is on day{' '}
                  {TRIAL_DAYS + 1}. Cancel before and you pay nothing.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="py-16 md:py-24 bg-slate-50">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="text-2xl md:text-3xl font-bold text-slate-900 mb-10">
              Questions people ask
            </h2>
            <dl className="space-y-6">
              {FAQS.map((f) => (
                <div
                  key={f.q}
                  className="rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm"
                >
                  <dt className="font-bold text-slate-900 mb-2">{f.q}</dt>
                  <dd className="text-[15px] text-slate-600 leading-relaxed">{f.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 py-16 md:py-20">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(139,92,246,0.18),_transparent_60%)]" />
          <div className="relative mx-auto max-w-2xl px-4 sm:px-6 text-center">
            <h2 className="mb-3 text-2xl md:text-3xl font-bold text-white">
              Run it on a client site first
            </h2>
            <p className="mb-8 text-slate-300">
              Scanning is free. Bring the result to your next call.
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
