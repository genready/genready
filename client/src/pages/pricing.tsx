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
import {
  PLANS,
  PUBLIC_PLAN_NAMES,
  RESCANS_PER_SITE_PER_DAY,
  hasFeature,
  isPaidPlan,
} from '@shared/plans';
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
  pro1: { cta: `Start ${PLANS.pro1.label}` },
  pro3: { cta: `Start ${PLANS.pro3.label}` },
  pro5: { cta: `Start ${PLANS.pro5.label}` },
  agency10: { cta: `Start ${PLANS.agency10.label}`, popular: true, popularLabel: 'For agencies' },
  agency25: { cta: `Start ${PLANS.agency25.label}` },
  agency50: { cta: `Start ${PLANS.agency50.label}` },
};

// Cards compare sites and features only. Page caps, scan counts and API
// numbers are in the limits table (#fair-use), so a buyer reads one kind of
// number per card.
function proBullets(sites: number): string[] {
  return [
    'Everything in Free',
    `${sites} ${sites === 1 ? 'site' : 'sites'}, each checked every week`,
    'Ready-to-commit robots.txt, llms.txt and JSON-LD',
    'Each weekly check shows which fixes worked and which still hold',
    'Search Console history and fix before/after',
    'PDF reports with score history',
    'Works with your AI agent (MCP and API)',
    'Priority queue: your scans start sooner when we are busy',
  ];
}

function agencyBullets(sites: number): string[] {
  return [
    'Everything in Pro',
    `${sites} client sites, each checked every week`,
    'White-label PDF reports with your brand',
    'Larger site checks and more scheduled page scans than Pro',
  ];
}

const PLAN_BULLETS: Record<string, string[]> = {
  free: [
    'Single page scans with full scores',
    'Google AI totals (28 days)',
    'JavaScript rendering gap: what AI crawlers never receive',
    'Agent Readiness checks',
    `${PLANS.free.monitoredDomains} site you can add and verify`,
    'Fix checklist on every scan',
    'Works with your AI agent (scores only)',
  ],
  pro1: proBullets(PLANS.pro1.monitoredDomains),
  pro3: proBullets(PLANS.pro3.monitoredDomains),
  pro5: proBullets(PLANS.pro5.monitoredDomains),
  agency10: agencyBullets(PLANS.agency10.monitoredDomains),
  agency25: agencyBullets(PLANS.agency25.monitoredDomains),
  agency50: agencyBullets(PLANS.agency50.monitoredDomains),
};

const plans: Plan[] = PUBLIC_PLAN_NAMES.map((key) => {
  const cfg = PLANS[key];
  const meta = PLAN_META[key] || { cta: 'Subscribe' };
  return {
    key,
    name: cfg.label,
    description: cfg.description,
    monthlyPrice: cfg.monthlyPrice ?? 0,
    annualMonthlyPrice:
      cfg.annualPrice != null ? Math.round(cfg.annualPrice / 12) : (cfg.monthlyPrice ?? 0),
    bullets: PLAN_BULLETS[key] ?? [],
    ...meta,
  };
});

// Dev-time guard: catch plan-map drift when plans are added/renamed in
// shared/plans.ts without updating the local maps above.
if (import.meta.env.DEV) {
  for (const key of PUBLIC_PLAN_NAMES) {
    if (!(key in PLAN_BULLETS) || !(key in PLAN_META)) {
      console.warn(
        `[pricing] Plan "${key}" is missing from PLAN_BULLETS or PLAN_META - its card will render incomplete.`,
      );
    }
  }
}

/* ─── Comparison table data ─── */

type CellValue = string | boolean;

interface FeatureRow {
  label: string;
  /** One value per public plan, in PUBLIC_PLAN_NAMES order. */
  values: CellValue[];
}

/** A row read from the plan table, one cell per public plan. */
const perPlan = (cell: (plan: (typeof PLANS)[(typeof PUBLIC_PLAN_NAMES)[number]]) => CellValue) =>
  PUBLIC_PLAN_NAMES.map((key) => cell(PLANS[key]));

const paidOnly = (value: CellValue) => perPlan((p) => (p.monthlyPrice ? value : false));
const fmt = (n: number) => n.toLocaleString('en-US');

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
    category: 'Single-Page Scans',
    rows: [
      {
        label: 'Scans with full scores',
        values: perPlan((p) =>
          p.scansPerDayPerUser ? `${p.scansPerDayPerUser} a day` : 'Unlimited',
        ),
      },
      { label: "What AI crawlers can't see (JS rendering gap)", values: perPlan(() => true) },
      {
        label: 'Fix checklist',
        values: perPlan(() => 'Every scan'),
      },
      {
        label: 'Score history',
        values: perPlan((p) => (p.historyDays ? `${p.historyDays} days` : 'Unlimited')),
      },
      { label: 'Priority queue at busy times', values: paidOnly(true) },
    ],
  },
  {
    // Free is hard-blocked from whole-site analysis (siteAnalysesPerMonth: 0).
    category: 'Whole-Site Analysis',
    rows: [
      { label: 'Sites you can add', values: perPlan((p) => String(p.monitoredDomains)) },
      {
        label: 'Pages per site check',
        values: perPlan((p) =>
          p.siteAnalysesPerMonth ? fmt(p.siteAnalysisPageCap) : 'Not included',
        ),
      },
      {
        // From the dashboard or from an agent: both use the same weekly check.
        label: 'Site checks (dashboard or agent)',
        values: perPlan((p) => (p.siteAnalysesPerMonth ? '1 per site a week' : 'Not included')),
      },
      {
        label: 'Pages you can scan on a schedule',
        values: perPlan((p) => (p.scheduledScans ? fmt(p.scheduledScans) : 'None')),
      },
      { label: 'Score changes between checks', values: paidOnly(true) },
    ],
  },
  {
    category: 'Agent protocol checks',
    rows: [
      'MCP',
      'A2A',
      'webMCP',
      'NLWeb',
      'Markdown negotiation',
      'Agent skills',
      'UCP',
      'x402',
    ].map((label) => ({ label, values: perPlan(() => true) })),
  },
  {
    category: 'Google Search Console',
    rows: [
      {
        label: 'Google numbers on the domain dashboard',
        values: PUBLIC_PLAN_NAMES.map((key) =>
          hasFeature(key, 'searchConsole.history')
            ? 'Search Console history and fix before/after'
            : 'Google AI totals (28 days)',
        ),
      },
    ],
  },
  {
    category: 'PDF Reports',
    rows: [
      { label: 'PDF export with score history', values: paidOnly(true) },
      {
        label: 'White-label PDF branding',
        values: PUBLIC_PLAN_NAMES.map((key) => hasFeature(key, 'report.whiteLabel')),
      },
    ],
  },
  {
    category: 'Your AI agent (MCP and API)',
    rows: [
      {
        label: 'Single-page scans by your agent, a month',
        values: perPlan((p) => fmt(p.apiCallsPerMonth ?? 0)),
      },
      { label: 'Full recommendations for your agent', values: paidOnly(true) },
    ],
  },
  {
    category: 'Support',
    rows: [{ label: 'Priority support', values: paidOnly(true) }],
  },
];

/* ─── FAQ data ─── */

const faqs = [
  {
    q: "What's the difference between a free scan and a full report?",
    a: "Every scan gives you your complete AI-readiness score and every sub-metric behind it, for free. A full report adds the prioritized fix checklist: what's wrong, why it matters, and how to fix it. A free account gets one on every scan.",
  },
  {
    q: 'What are fix files?',
    a: "Files you can commit as they are: a robots.txt that lets AI crawlers in and leaves your other rules alone, JSON-LD for the page you scanned, and an llms.txt built from your site analysis. We only fill in what we measured. Anything we couldn't check, like an author's name, is marked for you to fill in. Every scan shows what the files would change; downloading them is part of every paid plan.",
  },
  {
    q: 'What is Agent Readiness and which plan includes it?',
    a: 'Every plan, including Free. It checks whether AI agents - not just AI search - can discover, query, and transact with your site, across eight emerging standards (MCP, A2A, webMCP, NLWeb, Markdown negotiation, Agent Skills, UCP, x402).',
  },
  {
    q: 'Is the JavaScript rendering check on the free plan?',
    a: 'Yes, on every scan including anonymous ones. We load your page as the raw HTML a crawler receives and again in a headless browser that runs your JavaScript, then report the gap as a percentage and name the framework. Anonymous scans show you the number. A free account adds the fix checklist.',
  },
  {
    q: 'What is the Site Health Report?',
    a: `A whole-site analysis instead of a single URL. We discover your pages, cluster the site into sections, and grade each one separately - including checks a single page can't answer, like which of eight AI crawlers your robots.txt admits and where structured data is missing by page template. It's part of every paid plan, not Free. You start a check from the site's dashboard or ask your AI agent to start it, once a week per site. The plan limits table above shows how many pages a check reads on each plan. Each check is compared with the previous one, so you can see what changed. After a fix, re-scan just the pages behind an issue: up to ${RESCANS_PER_SITE_PER_DAY} times a day per site, without using the weekly run.`,
  },
  {
    q: 'How does my AI agent use GenReady, and what are the limits?',
    a: `Connect your agent over MCP or the API. It can do what you do in the dashboard. A weekly site check costs the same from the agent as from the dashboard: nothing extra. Single-page scans by the agent have a monthly allowance, shown in the plan limits table. Reading reports and findings, and verifying fixes, is free. Free returns scores only; paid plans return the full report. Scanning in the app has no cap on paid plans, and a fair-use limit of ${PLANS.free.scansPerDayPerUser} scans a day on Free. Monthly allowances do not roll over.`,
  },
  {
    q: 'Can I change plans or cancel anytime?',
    a: 'Yes. Upgrades take effect immediately. Downgrades and cancellations apply at your next billing cycle, so you keep what you paid for - no contracts, no cancellation fees.',
  },
  {
    q: 'How does billing work?',
    a: ANNUAL_BILLING_ENABLED
      ? 'Paid plans bill monthly or annually. Pay annually for roughly 30% less than paying monthly. Your billing cycle starts the day you subscribe. We accept all major credit and debit cards, processed securely through Polar (polar.sh).'
      : 'Paid plans bill monthly, starting the day you subscribe. We accept all major credit and debit cards, processed securely through Polar (polar.sh).',
  },
  {
    q: 'Is there a free trial?',
    a: `The ${PLANS.agency10.label} plans start with a 14-day free trial. Free is free forever: up to ${PLANS.free.scansPerDayPerUser} scans a day, full scores, no credit card. Upgrade when you want weekly site checks, fix files, or more sites.`,
  },
  {
    q: 'What do the PDF reports look like?',
    a: 'Paid plans can download a PDF of any report: score, crawlability and content breakdowns, fix checklist, and score history. On the agency plans the PDFs are white-label - your branding replaces ours, so you can hand them straight to a client.',
  },
  {
    q: 'Why should I pay for AI readiness analysis?',
    a: 'Scanning is free, so start there. Pay when you want your AI agent to do the work. Add GenReady to your agent and it runs the analysis and the fixes. The weekly check then shows whether each fix still holds.',
  },
];

/* ─── JSON-LD ─── */

// Derived from PLANS so the structured data search engines quote cannot
// drift from the plan config.
const PAID_OFFER_TIERS = PUBLIC_PLAN_NAMES.map((key) => {
  const p = PLANS[key];
  const sites = `${p.monitoredDomains} ${p.monitoredDomains === 1 ? 'site' : 'sites'}`;
  return {
    name: p.label,
    price: String(p.monthlyPrice),
    description: p.monthlyPrice
      ? `${sites}, each checked every week. ${p.description}`
      : `Single page scans with full scores, ${sites}, fix checklist on every scan`,
  };
});

function PricingJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'GenReady AI Readiness Analyzer',
    description:
      "Analyze your website's readiness for AI search engines. Scan free, see your full score and every sub-metric, and upgrade for weekly site checks, fix files and higher API limits across ChatGPT, Perplexity, and Google AI Overviews.",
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
  const isSubscriber = isPaidPlan(currentPlan);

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
      description: `Scan any page for free and see your AI-readiness score. Free includes ${PLANS.free.scansPerDayPerUser} scans a day; paid plans have no scan limit. Upgrade for weekly site checks, fix files and higher API limits.`,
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
            on Free, with no limit on paid plans. Paid plans cover 3 to 50 sites, and each site gets
            a weekly check and ready-to-commit fix files. Add GenReady to your AI agent. It runs the
            analysis and the fixes.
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
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 items-stretch max-w-6xl mx-auto">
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
          <p className="text-center text-sm mt-6">
            <a
              href="#fair-use"
              className="font-medium text-blue-700 underline-offset-4 hover:underline focus-visible:underline"
            >
              See all plan limits
            </a>
          </p>
          <p className="text-center text-xs text-slate-500 mt-2">
            Billed in euro or US dollars depending on your location. The amount is the same either
            way - you are never charged a converted price.
          </p>
        </section>

        {/* ── Detailed Comparison Table ── */}
        <section id="fair-use" className="max-w-6xl mx-auto px-4 sm:px-6 py-12 scroll-mt-20">
          <h2 className="text-2xl font-bold text-slate-900 mb-2 text-center">
            Plan limits and how the plans differ
          </h2>
          <p className="text-slate-500 text-center mb-8">
            Every plan runs the same crawlability, content, and agent-readiness checks - free
            included. These are the fair-use limits of each plan.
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
                Running more than 50 client sites?
              </h2>
              <p className="text-slate-300 mb-6 max-w-md mx-auto">
                We build custom plans for larger agencies and enterprises that need more sites or an
                SLA. Tell us what you need.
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
