import { Fragment, useState, useEffect, useRef } from 'react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Check, X, Sparkles, Shield, FileText } from 'lucide-react';
import { Link } from 'wouter';
import { setPageSEO } from '@/lib/seo';
import { trackEvent } from '@/lib/analytics';
import { PLANS, PUBLIC_PLAN_NAMES, RESCANS_PER_SITE_PER_DAY } from '@shared/plans';
import { useEmbeddedCheckout } from '@/hooks/use-embedded-checkout';
import { useBillingPortal } from '@/hooks/use-billing-portal';
import { detectDisplayCurrency, formatMoney, type DisplayCurrency } from '@/lib/currency';
import { JsonLd } from '@/components/json-ld';
import { ApiError } from '@/lib/queryClient';

/**
 * Annual checkout isn't wired to Polar yet (no annual product IDs). Flip to
 * true once POLAR_*_ANNUAL product wiring lands - all annual UI below is
 * ready (billing toggle, annual per-month prices, billed-annually totals,
 * and the annual-pricing FAQ answer).
 */
const ANNUAL_BILLING_ENABLED: boolean = false;

/* ─── Plan data (sourced from shared config) ─── */

interface Plan {
  key: string;
  name: string;
  description: string;
  monthlyPrice: number;
  annualMonthlyPrice: number;
  bullets: string[];
  popular?: boolean;
  popularLabel?: string;
  cta: string;
  ctaLink?: string;
}

const PLAN_META: Record<
  string,
  { popular?: boolean; popularLabel?: string; cta: string; ctaLink?: string }
> = {
  free: { cta: 'Start scanning free', ctaLink: '/' },
  pro: { cta: 'Start your Pro plan', popular: true, popularLabel: 'Best value' },
  agency: { cta: 'Scale with Agency' },
};

/**
 * Annual monthly-equivalent price per plan. Not derived from monthlyPrice -
 * these are fixed price points (~30% off monthly) for the planned Polar
 * annual products. Display-only until ANNUAL_BILLING_ENABLED flips on.
 */
const ANNUAL_MONTHLY_PRICE: Record<string, number> = {
  free: 0,
  pro: 20,
  agency: 69,
};

const PLAN_BULLETS: Record<string, string[]> = {
  free: [
    `Single page scans with full scores, up to ${PLANS.free.scansPerDayPerUser} a day (fair use)`,
    'JavaScript rendering gap - what AI crawlers never receive, as a percentage',
    'Agent Readiness checks',
    `${PLANS.free.monitoredDomains} site you can add and verify`,
    `${PLANS.free.fullReportGrantsPerMonth} fix checklists a month`,
    `${PLANS.free.apiCallsPerMonth} API/MCP calls a month (scores only)`,
    `${PLANS.free.historyDays}-day score history`,
  ],
  pro: [
    'Everything in Free',
    `${PLANS.pro.monitoredDomains} sites for full-site analysis`,
    'Fix checklist, ready to paste into your coding agent or pull via API/MCP',
    'Ready-to-commit robots.txt, llms.txt and JSON-LD for your site',
    `Run a Site Health Report on each site once a week, up to ${PLANS.pro.siteAnalysisPageCap.toLocaleString('en-US')} pages a run`,
    'Score changes between scans, so you can prove a fix landed',
    'Downloadable PDF reports with score history',
    `${PLANS.pro.apiCallsPerMonth} full API/MCP calls a month`,
    'Full score history',
    'Priority queue: your scans start sooner when we are busy',
  ],
  agency: [
    'Everything in Pro',
    `${PLANS.agency.monitoredDomains} sites for full-site analysis`,
    `Run a Site Health Report on each site once a week, up to ${PLANS.agency.siteAnalysisPageCap.toLocaleString('en-US')} pages a run`,
    `${PLANS.agency.scheduledScans} scheduled page scans`,
    `${PLANS.agency.apiCallsPerMonth?.toLocaleString('en-US')} API/MCP calls a month`,
    'White-label PDF reports - your branding, not ours',
    'Priority support',
  ],
};

const plans: Plan[] = PUBLIC_PLAN_NAMES.map((key) => {
  const cfg = PLANS[key];
  const meta = PLAN_META[key] || { cta: 'Subscribe' };
  return {
    key,
    name: cfg.label,
    description: cfg.description,
    monthlyPrice: cfg.monthlyPrice ?? 0,
    annualMonthlyPrice: ANNUAL_MONTHLY_PRICE[key] ?? cfg.monthlyPrice ?? 0,
    bullets: PLAN_BULLETS[key] ?? [],
    ...meta,
  };
});

// Dev-time guard: catch plan-map drift when plans are added/renamed in
// shared/plans.ts without updating the local maps above.
if (import.meta.env.DEV) {
  for (const key of PUBLIC_PLAN_NAMES) {
    if (!(key in PLAN_BULLETS) || !(key in ANNUAL_MONTHLY_PRICE) || !(key in PLAN_META)) {
      console.warn(
        `[pricing] Plan "${key}" is missing from PLAN_BULLETS, ANNUAL_MONTHLY_PRICE, or PLAN_META - its card will render incomplete.`,
      );
    }
  }
}

/* ─── Comparison table data ─── */

type CellValue = string | boolean;

interface FeatureRow {
  label: string;
  values: [CellValue, CellValue, CellValue];
}

interface FeatureGroup {
  category: string;
  rows: FeatureRow[];
}

// Only rows that differ between plans belong here. Every plan runs the same
// crawlability, content-intelligence, and agent-readiness checks (see the
// callout above the table) - listing 40+ identical checkmark rows added
// noise without helping anyone decide.
const comparisonData: FeatureGroup[] = [
  {
    // Single-URL scope, explicitly named to contrast with the domain-wide
    // "Whole-Site Analysis" group below.
    category: 'Single-Page Scans',
    rows: [
      // States outright that scoring never runs out, so the capped row
      // right below reads as "the add-on is limited," not "reports stop."
      { label: 'Scans with full scores', values: ['Unlimited', 'Unlimited', 'Unlimited'] },
      {
        label: "What AI crawlers can't see (JS rendering gap)",
        values: [true, true, true],
      },
      {
        label: 'Fix-checklist recommendations',
        values: ['3/mo', 'Unlimited', 'Unlimited'],
      },
      { label: 'Score history', values: ['30 days', 'Unlimited', 'Unlimited'] },
      // Paid scans start before free scans when every scanner is busy
      // (the 'queue.priority' entitlement, read by the scan worker).
      { label: 'Priority queue at busy times', values: [false, true, true] },
    ],
  },
  {
    // Free is hard-blocked from whole-site analysis (siteAnalysesPerMonth: 0,
    // enforced in usageService.canStartSiteAnalysis) - showing a page cap
    // there implied access that doesn't exist. Domain slots and scheduling
    // live here too, since both gate this same domain-wide feature.
    category: 'Whole-Site Analysis',
    rows: [
      {
        // "Monitored domains" gates POST /api/domains (server/routes/domains.ts)
        // - how many sites you can add at all, the prerequisite for everything
        // else in this group.
        label: 'Sites you can add',
        values: [
          String(PLANS.free.monitoredDomains),
          String(PLANS.pro.monitoredDomains),
          String(PLANS.agency.monitoredDomains),
        ],
      },
      {
        label: 'Pages per site analysis run',
        values: [
          'Not included',
          PLANS.pro.siteAnalysisPageCap.toLocaleString('en-US'),
          PLANS.agency.siteAnalysisPageCap.toLocaleString('en-US'),
        ],
      },
      {
        // Runs start when the user starts them (dashboard, API or MCP). Nothing
        // reruns a site on its own, so the row says how often you may run one.
        label: 'Site analysis runs you start',
        values: ['Not included', '1 per site a week', '1 per site a week'],
      },
      {
        label: 'Scheduled page scans',
        values: ['None', String(PLANS.pro.scheduledScans), String(PLANS.agency.scheduledScans)],
      },
      { label: 'Score changes between scans', values: [false, true, true] },
    ],
  },
  {
    category: 'Agent protocol checks',
    rows: [
      { label: 'MCP', values: [true, true, true] },
      { label: 'A2A', values: [true, true, true] },
      { label: 'webMCP', values: [true, true, true] },
      { label: 'NLWeb', values: [true, true, true] },
      { label: 'Markdown negotiation', values: [true, true, true] },
      { label: 'Agent skills', values: [true, true, true] },
      { label: 'UCP', values: [true, true, true] },
      { label: 'x402', values: [true, true, true] },
    ],
  },
  {
    // "Fix recommendations & checklist" (boolean) used to live here,
    // duplicating the numeric "Fix-checklist recommendations" row above -
    // dropped rather than saying the same thing twice.
    category: 'PDF Reports',
    rows: [
      { label: 'PDF export with score history', values: [false, true, true] },
      { label: 'White-label PDF branding', values: [false, false, true] },
    ],
  },
  {
    category: 'API & Integrations',
    rows: [
      { label: 'API/MCP calls per month', values: ['25', '500', '3,000'] },
      { label: 'Full recommendations via API', values: [false, true, true] },
    ],
  },
  {
    category: 'Support',
    rows: [{ label: 'Priority support', values: [false, true, true] }],
  },
];

/* ─── FAQ data ─── */

const faqs = [
  {
    q: "What's the difference between a free scan and a full report?",
    a: "Every scan, on any plan, gives you your complete AI-readiness score and every sub-metric behind it, for free, with no limit. A full report adds the prioritized fix checklist: what's wrong, why it matters, and how to fix it. Free includes 3 fix checklists a month. Pro and Agency include one on every scan.",
  },
  {
    q: 'What are fix files?',
    a: "Files you can commit as they are: a robots.txt that lets AI crawlers in and leaves your other rules alone, JSON-LD for the page you scanned, and an llms.txt built from your site analysis. We only fill in what we measured. Anything we couldn't check, like an author's name, is marked for you to fill in. Every scan shows what the files would change; downloading them is part of Pro and Agency.",
  },
  {
    q: 'What is Agent Readiness and which plan includes it?',
    a: 'Every plan, including Free. It checks whether AI agents - not just AI search - can discover, query, and transact with your site, across eight emerging standards (MCP, A2A, webMCP, NLWeb, Markdown negotiation, Agent Skills, UCP, x402).',
  },
  {
    q: 'Is the JavaScript rendering check on the free plan?',
    a: 'Yes, on every scan including anonymous ones. We load your page as the raw HTML a crawler receives and again in a headless browser that runs your JavaScript, then report the gap as a percentage and name the framework. Free shows you the number; paid plans add the fix checklist for which pages to prioritize.',
  },
  {
    q: 'What is the Site Health Report?',
    a: `A whole-site analysis instead of a single URL. We discover your pages, cluster the site into sections, and grade each one separately - including checks a single page can't answer, like which of eight AI crawlers your robots.txt admits and where structured data is missing by page template. It's a Pro and Agency feature, not included on Free. You start a run from the site's dashboard or through the API, once a week per site: up to ${PLANS.pro.siteAnalysisPageCap.toLocaleString('en-US')} pages a run on Pro, ${PLANS.agency.siteAnalysisPageCap.toLocaleString('en-US')} on Agency. Each run is compared with the previous one, so you can see what changed. After a fix, re-scan just the pages behind an issue: up to ${RESCANS_PER_SITE_PER_DAY} times a day per site, without using the weekly run.`,
  },
  {
    q: 'How do API/MCP calls work, and what happens if I hit my limit?',
    a: `Each analysis call counts against your monthly allowance: ${PLANS.free.apiCallsPerMonth} on Free, ${PLANS.pro.apiCallsPerMonth} on Pro, ${PLANS.agency.apiCallsPerMonth.toLocaleString('en-US')} on Agency. Free calls return scores only; Pro and Agency return the full report. Only API/MCP calls and full-report unlocks have monthly caps, and those caps do not roll over between billing cycles. Scanning in the app has no cap on Pro and Agency, and a fair-use limit of ${PLANS.free.scansPerDayPerUser} scans a day on Free. If you use up a monthly cap, wait for the next cycle or upgrade for instant access.`,
  },
  {
    q: 'Can I change plans or cancel anytime?',
    a: 'Yes. Upgrades take effect immediately. Downgrades and cancellations apply at your next billing cycle, so you keep what you paid for - no contracts, no cancellation fees.',
  },
  {
    q: 'How does billing work?',
    a: ANNUAL_BILLING_ENABLED
      ? 'Pro and Agency bill monthly or annually. Pay annually and Pro drops to $20/mo, Agency to $69/mo - roughly 30% less than paying monthly. Your billing cycle starts the day you subscribe. We accept all major credit and debit cards, processed securely through Polar (polar.sh).'
      : 'Pro and Agency bill monthly, starting the day you subscribe. We accept all major credit and debit cards, processed securely through Polar (polar.sh).',
  },
  {
    q: 'Is there a free trial?',
    a: `Better than a trial: Free is free forever. Up to ${PLANS.free.scansPerDayPerUser} scans a day, full scores, no credit card. Upgrade when you want the fix checklist, full-site monitoring, or higher API limits.`,
  },
  {
    q: 'What do the PDF reports look like?',
    a: 'Pro and Agency can download a PDF of any report: score, crawlability and content breakdowns, fix checklist, and score history. Agency PDFs are white-label - your branding replaces ours, so you can hand them straight to a client.',
  },
  {
    q: 'Why should I pay for AI readiness analysis?',
    a: "AI search is eating a growing share of queries, and most sites aren't ready for it. Scanning is free and takes 5 to 10 seconds, so there's no reason to skip it. Paying comes in when you want a fix checklist your coding agent can act on directly, or an API/MCP connection that keeps your site improving on autopilot.",
  },
];

/* ─── JSON-LD ─── */

const PAID_OFFER_TIERS = [
  {
    name: 'Free',
    price: '0',
    description: `Single page scans with full scores, up to ${PLANS.free.scansPerDayPerUser} a day (fair use), ${PLANS.free.fullReportGrantsPerMonth} fix checklists a month`,
  },
  {
    name: 'Pro',
    price: String(PLANS.pro.monthlyPrice),
    // Derived from PLANS so the structured data search engines quote can't
    // drift from the plan config (it once said 1,000-page Agency runs at 5,000).
    description: `Fix checklist and ready-to-commit fix files on every report, ${PLANS.pro.monitoredDomains} sites for full-site analysis, ${PLANS.pro.siteAnalysisPageCap.toLocaleString('en-US')}-page site analyses, ${PLANS.pro.scheduledScans} scheduled page scans, downloadable PDF reports`,
  },
  {
    name: 'Agency',
    price: String(PLANS.agency.monthlyPrice),
    description: `${PLANS.agency.monitoredDomains} sites for full-site analysis, ${PLANS.agency.siteAnalysisPageCap.toLocaleString('en-US')}-page site analyses, ${PLANS.agency.scheduledScans} scheduled page scans, white-label PDF reports, priority support`,
  },
] as const;

function PricingJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'GenReady AI Readiness Analyzer',
    description:
      "Analyze your website's readiness for AI search engines. Scan free, see your full score and every sub-metric, and upgrade for fix recommendations and monitoring across ChatGPT, Perplexity, and Google AI Overviews.",
    url: 'https://genready.ai/pricing',
    brand: { '@type': 'Brand', name: 'GenReady' },
    // Polar sells each plan at the same number in both currencies, so both are
    // real offers. Advertising only USD misdescribed the price for every
    // customer Polar bills in euro.
    offers: PAID_OFFER_TIERS.flatMap((tier) =>
      (['USD', 'EUR'] as const).map((priceCurrency) => ({
        '@type': 'Offer',
        name: tier.name,
        price: tier.price,
        priceCurrency,
        description: tier.description,
        url: 'https://genready.ai/pricing',
      })),
    ),
  };
  return <JsonLd data={data} />;
}

function FaqJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.q,
      acceptedAnswer: { '@type': 'Answer', text: faq.a },
    })),
  };
  return <JsonLd data={data} />;
}

/* ─── Helpers ─── */

function formatPrice(
  monthlyPrice: number,
  annualMonthlyPrice: number,
  annual: boolean,
  currency: DisplayCurrency,
): string {
  if (monthlyPrice === 0) return 'Free';
  const price = annual ? annualMonthlyPrice : monthlyPrice;
  return formatMoney(price, currency);
}

function formatAnnualTotal(annualMonthlyPrice: number, currency: DisplayCurrency): string {
  return formatMoney(annualMonthlyPrice * 12, currency);
}

function CellDisplay({ value }: { value: CellValue }) {
  if (typeof value === 'boolean') {
    return value ? (
      <Check className="w-5 h-5 text-emerald-500 mx-auto" />
    ) : (
      <X className="w-5 h-5 text-slate-300 mx-auto" />
    );
  }
  return <span>{value}</span>;
}

/* ─── Main Component ─── */

export default function Pricing() {
  const [annual, setAnnual] = useState(false);
  // Annual display is dead-but-ready until annual checkout is wired to Polar.
  const showAnnual = ANNUAL_BILLING_ENABLED && annual;
  const { user } = useAuth();
  const autoTriggeredRef = useRef(false);
  const { openCheckout, loading: loadingPlan } = useEmbeddedCheckout();
  const { openPortal, isLoading: portalLoading } = useBillingPortal();

  // Polar charges the same number in EUR or USD depending on where the customer
  // is, so a hardcoded "$" was the wrong price for every European visitor.
  // Resolved once on mount - it depends on browser locale, so it must not run
  // during SSR/prerender where the answer would be baked in for everyone.
  const [currency, setCurrency] = useState<DisplayCurrency>('USD');
  useEffect(() => {
    setCurrency(detectDisplayCurrency());
  }, []);

  // Polar has no notion of "upgrade" at checkout: running checkout again for a
  // customer who already subscribes creates a SECOND parallel subscription and
  // bills them twice. Plan changes belong in the billing portal, which prorates
  // and replaces the existing subscription.
  const currentPlan = user?.plan ?? null;
  const isSubscriber = currentPlan === 'pro' || currentPlan === 'agency';

  const handleSubscribe = async (planName: string) => {
    // If not authenticated, redirect to auth with plan info
    if (!user) {
      window.location.href = `/auth/login?plan=${planName}&returnTo=/pricing`;
      return;
    }

    if (planName === currentPlan) return;

    if (isSubscriber) {
      await openPortal();
      return;
    }

    await startCheckout(planName);
  };

  // The server refuses a second subscription (409): send the customer to the
  // portal, which changes the plan instead of adding one.
  const startCheckout = async (planName: string) => {
    try {
      await openCheckout(planName);
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409) return openPortal();
      console.error('Checkout error:', err);
      alert(err.message || 'Something went wrong. Please try again.');
    }
  };

  // Auto-trigger checkout when redirected back from auth with a plan param
  useEffect(() => {
    if (autoTriggeredRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const plan = params.get('plan');
    const checkoutSuccess = params.get('checkout');

    // Don't auto-trigger if this is a checkout success callback
    if (checkoutSuccess === 'success') return;

    // Never auto-checkout an existing subscriber: a stale /pricing?plan=pro
    // link would silently buy them a second subscription.
    if (isSubscriber) return;

    if (plan && user && PUBLIC_PLAN_NAMES.includes(plan as any)) {
      autoTriggeredRef.current = true;
      // Clean up the URL before triggering checkout
      window.history.replaceState({}, '', '/pricing');
      void startCheckout(plan);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per sign-in, guarded by autoTriggeredRef
  }, [user]);

  useEffect(() => {
    trackEvent('pricing_viewed', { path: window.location.pathname });
    setPageSEO({
      title: 'Pricing - GenReady | AI Readiness Analysis for Your Website',
      description: `Scan any page for free and see your AI-readiness score in 30 seconds. Free includes ${PLANS.free.scansPerDayPerUser} scans a day; paid plans have no scan limit. Upgrade for fix recommendations, monitoring, and higher API limits.`,
      path: '/pricing',
    });
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <PricingJsonLd />
      <FaqJsonLd />

      {/* ── Page header / Hero ── */}
      <div className="bg-gradient-to-b from-white via-slate-50/50 to-slate-50 border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-16 text-center">
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-slate-900 mb-4 tracking-tight">
            Fix your pages before AI search leaves you behind
          </h1>
          <p className="text-lg text-slate-500 max-w-2xl mx-auto">
            Scanning and scores are free, forever: up to {PLANS.free.scansPerDayPerUser} scans a day
            on Free, with no limit on paid plans. Paid plans add the fix checklist and scheduled
            monitoring, for the one app you shipped or the ten client sites you run.
          </p>
        </div>
      </div>

      <main className="flex-1 w-full">
        {/* ── Billing toggle (hidden until annual checkout is wired) ── */}
        {ANNUAL_BILLING_ENABLED ? (
          <div className="text-center pt-10 pb-10">
            <div className="inline-flex items-center gap-3 bg-slate-100 rounded-full p-1">
              <button
                onClick={() => setAnnual(false)}
                className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                  !annual
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Monthly
              </button>
              <button
                onClick={() => setAnnual(true)}
                className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                  annual
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Annual
                <span className="ml-1.5 text-xs font-semibold text-emerald-700">Save 30%</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="pt-10" />
        )}

        {/* ── Pricing Cards ── */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-12">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch max-w-5xl mx-auto">
            {plans.map((plan) => (
              <div
                key={plan.key}
                className={`relative bg-white rounded-2xl flex flex-col transition-shadow duration-200 ${
                  plan.popular
                    ? 'border-2 border-blue-600 shadow-lg shadow-blue-100/50 scale-[1.02] z-10'
                    : 'border border-slate-200 shadow-sm hover:shadow-md'
                }`}
              >
                {plan.popular && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 z-30">
                    <span className="inline-flex items-center gap-1 bg-blue-600 text-white text-xs font-semibold px-3 py-1 rounded-full shadow-md">
                      <Sparkles className="w-3 h-3" />
                      {plan.popularLabel || 'Most Popular'}
                    </span>
                  </div>
                )}

                {/* Card header with subtle gradient */}
                <div
                  className={`px-6 pt-6 pb-4 rounded-t-2xl ${
                    plan.popular
                      ? 'bg-gradient-to-b from-blue-50/80 to-white'
                      : 'bg-gradient-to-b from-slate-50/80 to-white'
                  }`}
                >
                  <h3
                    className={`text-lg font-semibold mb-1 ${
                      plan.popular ? 'text-blue-900' : 'text-slate-900'
                    }`}
                  >
                    {plan.name}
                  </h3>
                  <p className="text-xs text-slate-500 mb-2 leading-relaxed">{plan.description}</p>

                  <div className="mb-1">
                    <span
                      className={`text-4xl font-bold tracking-tight ${
                        plan.popular ? 'text-blue-900' : 'text-slate-900'
                      }`}
                    >
                      {formatPrice(
                        plan.monthlyPrice,
                        plan.annualMonthlyPrice,
                        showAnnual,
                        currency,
                      )}
                    </span>
                    {plan.monthlyPrice > 0 && (
                      <span className="text-slate-400 text-sm ml-1">per month</span>
                    )}
                  </div>
                  {plan.monthlyPrice > 0 && showAnnual && (
                    <p className="text-xs text-slate-400">
                      {formatAnnualTotal(plan.annualMonthlyPrice, currency)}/year billed annually
                    </p>
                  )}
                  {plan.monthlyPrice === 0 && (
                    <p className="text-xs text-slate-400">No credit card required</p>
                  )}
                </div>

                {/* Divider */}
                <div className="mx-6 border-t border-slate-100" />

                {/* Features */}
                <div className="px-6 pt-4 pb-6 flex-1 flex flex-col">
                  <ul className="space-y-3 text-sm text-slate-600 flex-1 mb-6">
                    {plan.bullets.map((bullet) => (
                      <li key={bullet} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>

                  {plan.cta ? (
                    plan.ctaLink ? (
                      <Button
                        className={`w-full h-11 text-sm font-medium transition-all ${
                          plan.popular
                            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-200/50 hover:shadow-lg hover:shadow-blue-200/50'
                            : 'hover:bg-slate-50'
                        }`}
                        variant={plan.popular ? 'default' : 'outline'}
                        asChild
                      >
                        <Link
                          href={
                            user
                              ? plan.ctaLink
                              : `/auth/register?returnTo=${encodeURIComponent(plan.ctaLink)}`
                          }
                        >
                          {plan.cta}
                        </Link>
                      </Button>
                    ) : (
                      <Button
                        className={`w-full h-11 text-sm font-medium transition-all ${
                          plan.popular
                            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-200/50 hover:shadow-lg hover:shadow-blue-200/50'
                            : 'hover:bg-slate-50'
                        }`}
                        variant={plan.popular ? 'default' : 'outline'}
                        disabled={loadingPlan !== null || portalLoading || plan.key === currentPlan}
                        onClick={() => handleSubscribe(plan.key)}
                      >
                        {plan.key === currentPlan
                          ? 'Current plan'
                          : loadingPlan === plan.key
                            ? 'Loading…'
                            : isSubscriber
                              ? 'Change plan'
                              : plan.cta}
                      </Button>
                    )
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {/* Risk reversal */}
          <p className="text-center text-sm text-slate-500 mt-6">
            Not sure yet? Start with the free plan. Upgrade only when you see the value.
          </p>
          {/* The symbol above is a guess from the browser locale; Polar picks
              the real currency at checkout. Saying so keeps the page honest
              even when the guess is wrong. */}
          <p className="text-center text-xs text-slate-500 mt-2">
            Billed in euro or US dollars depending on your location. The amount is the same either
            way - you are never charged a converted price.
          </p>
        </section>

        {/* ── Detailed Comparison Table ── */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
          <h2 className="text-2xl font-bold text-slate-900 mb-2 text-center">
            How the plans differ
          </h2>
          <p className="text-slate-500 text-center mb-8">
            Every plan runs the same crawlability, content, and agent-readiness checks - free
            included. Here's what upgrading actually changes.
          </p>

          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div
              className="overflow-x-auto"
              tabIndex={0}
              role="region"
              aria-label="Plan comparison"
            >
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50">
                  <tr className="border-b border-slate-200">
                    <th className="text-left font-semibold text-slate-700 py-3 px-4 sm:px-5">
                      <span className="sr-only">Feature</span>
                    </th>
                    {plans.map((p) => (
                      <th
                        key={p.key}
                        className={`text-center font-semibold py-3 px-3 sm:px-4 ${
                          p.popular ? 'text-blue-600 bg-blue-50/40' : 'text-slate-700'
                        }`}
                      >
                        {p.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparisonData.map((group) => (
                    <Fragment key={group.category}>
                      <tr>
                        <td
                          colSpan={plans.length + 1}
                          className="bg-slate-50/80 px-4 sm:px-5 py-2.5 font-semibold text-slate-800 text-xs uppercase tracking-wider border-t border-slate-200"
                        >
                          {group.category}
                        </td>
                      </tr>
                      {group.rows.map((row) => (
                        <tr
                          key={row.label}
                          className="border-t border-slate-100 hover:bg-slate-50/50 transition-colors"
                        >
                          <td className="py-2 px-4 sm:px-5 text-slate-700">{row.label}</td>
                          {row.values.map((val, i) => (
                            <td
                              key={i}
                              className={`py-2 px-3 sm:px-4 text-center text-slate-700 ${
                                plans[i]?.popular ? 'bg-blue-50/40' : ''
                              }`}
                            >
                              <CellDisplay value={val} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* ── FAQ ── */}
        <section className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
          <h2 className="text-2xl font-bold text-slate-900 mb-8 text-center">
            Frequently asked questions
          </h2>

          <Accordion type="single" collapsible className="space-y-2">
            {faqs.map((faq, i) => (
              <AccordionItem
                key={i}
                value={`faq-${i}`}
                className="bg-white border border-slate-200 rounded-xl px-5 open:shadow-sm transition-shadow"
              >
                <AccordionTrigger className="text-left text-slate-900 font-medium py-4 hover:no-underline">
                  {faq.q}
                </AccordionTrigger>
                <AccordionContent className="text-slate-600 leading-relaxed pb-4">
                  {faq.a}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>

        {/* ── Enterprise CTA ── */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
          <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 rounded-2xl px-8 py-12 text-center relative overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(59,130,246,0.15),_transparent_60%)]" />
            <div className="relative">
              <h2 className="text-2xl font-bold text-white mb-3">
                Running 3,000+ pages through AI readiness checks?
              </h2>
              <p className="text-slate-300 mb-6 max-w-md mx-auto">
                We build custom plans for agencies and enterprises that need volume, dedicated
                support, and SLA guarantees. Tell us what you need.
              </p>
              <Button
                variant="outline"
                className="bg-white text-slate-900 hover:bg-slate-100 border-0 shadow-lg shadow-black/20 h-11 px-6"
                asChild
              >
                <Link href="/support">Talk to us about enterprise</Link>
              </Button>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
