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
import { PLANS, PUBLIC_PLAN_NAMES } from '@shared/plans';
import { useEmbeddedCheckout } from '@/hooks/use-embedded-checkout';
import { useBillingPortal } from '@/hooks/use-billing-portal';
import { detectDisplayCurrency, formatMoney, type DisplayCurrency } from '@/lib/currency';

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
    'Unlimited scans with full scores',
    'JavaScript rendering gap - what AI crawlers never receive, as a percentage',
    'Every sub-metric visible, not just the summary',
    'Agent Readiness checks - webMCP, NLWeb, MCP, A2A, UCP & x402 detection on every scan',
    `1 full report per domain (${PLANS.free.fullReportGrantsPerMonth}/mo)`,
    `${PLANS.free.apiCallsPerMonth} API/MCP calls a month (scores only)`,
    `${PLANS.free.historyDays}-day score history`,
  ],
  pro: [
    'Everything in Free',
    'Full recommendations and a fix checklist on every report',
    `${PLANS.pro.monitoredDomains} monitored domains`,
    `Weekly Site Health Report, up to ${PLANS.pro.siteAnalysisPageCap} pages a run`,
    'Run-over-run deltas so you can prove a fix landed',
    'Downloadable PDF reports with score history',
    `${PLANS.pro.apiCallsPerMonth} full API/MCP calls a month`,
    'Full score history',
  ],
  agency: [
    'Everything in Pro',
    `${PLANS.agency.monitoredDomains} monitored domains`,
    `Site Health Reports up to ${PLANS.agency.siteAnalysisPageCap.toLocaleString()} pages a run`,
    `${PLANS.agency.seats} seats for your team`,
    `${PLANS.agency.apiCallsPerMonth?.toLocaleString()} API/MCP calls a month`,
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

const comparisonData: FeatureGroup[] = [
  {
    category: 'Scans & Reports',
    rows: [
      { label: 'Scans with full scores', values: ['Unlimited', 'Unlimited', 'Unlimited'] },
      {
        label: 'Full reports with recommendations',
        values: ['1 per domain (3/mo)', 'Unlimited', 'Unlimited'],
      },
      { label: 'Score history', values: ['30 days', 'Unlimited', 'Unlimited'] },
    ],
  },
  {
    category: 'Crawlability Checks',
    rows: [
      { label: 'JavaScript rendering gap (%)', values: [true, true, true] },
      { label: 'Framework detection', values: [true, true, true] },
      { label: 'AI crawler permissions', values: [true, true, true] },
      { label: 'AI agent instructions file', values: [true, true, true] },
      { label: 'Bot blocking detection', values: [true, true, true] },
      { label: 'Sitemap validation', values: [true, true, true] },
      { label: 'Structured data markup', values: [true, true, true] },
      { label: 'Internal link structure', values: [true, true, true] },
      { label: 'HTTPS & response speed', values: [true, true, true] },
      { label: 'Paywall detection', values: [true, true, true] },
      { label: 'AI content restrictions', values: [true, true, true] },
      { label: 'Image alt text coverage', values: [true, true, true] },
      { label: 'Page size & complexity', values: [true, true, true] },
    ],
  },
  {
    category: 'Content Intelligence',
    rows: [
      { label: 'Fact-to-fluff ratio', values: [true, true, true] },
      { label: 'Verifiable claims density', values: [true, true, true] },
      { label: 'Filler word detection', values: [true, true, true] },
      { label: 'External source citations', values: [true, true, true] },
      { label: 'Topic consistency scoring', values: [true, true, true] },
      { label: 'Heading hierarchy check', values: [true, true, true] },
      { label: 'Tables & lists usage', values: [true, true, true] },
      { label: 'Schema markup validation', values: [true, true, true] },
      { label: 'Content date signals', values: [true, true, true] },
      { label: 'Content repetition check', values: [true, true, true] },
      { label: 'Tone & audience fit', values: [true, true, true] },
      { label: 'Content visibility analysis', values: [true, true, true] },
    ],
  },
  {
    category: 'Agent Readiness',
    rows: [
      { label: 'MCP server card discovery', values: [true, true, true] },
      { label: 'A2A agent card discovery', values: [true, true, true] },
      { label: 'webMCP tool detection', values: [true, true, true] },
      { label: 'NLWeb endpoint detection', values: [true, true, true] },
      { label: 'Markdown content negotiation', values: [true, true, true] },
      { label: 'Agent skills index', values: [true, true, true] },
      { label: 'UCP agentic commerce manifest', values: [true, true, true] },
      { label: 'x402 micropayment support', values: [true, true, true] },
    ],
  },
  {
    category: 'Whole-Site Analysis',
    rows: [
      {
        label: 'Pages per site analysis run',
        values: [
          PLANS.free.siteAnalysisPageCap.toLocaleString(),
          PLANS.pro.siteAnalysisPageCap.toLocaleString(),
          PLANS.agency.siteAnalysisPageCap.toLocaleString(),
        ],
      },
      { label: 'AI access map across 8 crawlers', values: [true, true, true] },
      { label: 'llms.txt coverage check', values: [true, true, true] },
      { label: 'Schema consistency by page template', values: [true, true, true] },
      { label: 'Per-section grades', values: [true, true, true] },
      { label: 'Run-over-run deltas', values: [false, true, true] },
    ],
  },
  {
    category: 'Monitoring & Recommendations',
    rows: [
      { label: 'Fix recommendations & checklist', values: [false, true, true] },
      {
        label: 'Monitored domains',
        values: ['-', String(PLANS.pro.monitoredDomains), String(PLANS.agency.monitoredDomains)],
      },
      { label: 'Weekly site analysis + scheduled scans', values: [false, true, true] },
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
    rows: [
      { label: 'Documentation', values: [true, true, true] },
      { label: 'Community support', values: [true, true, true] },
      { label: 'Priority support', values: [false, true, true] },
    ],
  },
];

/* ─── FAQ data ─── */

const faqs = [
  {
    q: "What's the difference between a free scan and a full report?",
    a: "Every scan, on any plan, gives you your complete AI-readiness score and every sub-metric behind it, for free, with no limit. A full report adds the prioritized fix checklist: what's wrong, why it matters, and how to fix it. Free includes three full-report unlocks a month, one per domain. Pro and Agency include a full report on every scan.",
  },
  {
    q: 'What is Agent Readiness and which plan includes it?',
    a: "Every plan, including Free. Agent Readiness checks whether AI agents - not just AI search - can discover, query, and transact with your site. We probe eight emerging standards: MCP Server Cards, A2A Agent Cards, webMCP, NLWeb, Markdown content negotiation, Agent Skills, UCP for agentic commerce, and x402 micropayments. It's scored as a pure bonus: detected standards add up to four points to your total score, and missing them never subtracts anything.",
  },
  {
    q: 'Is the JavaScript rendering check on the free plan?',
    a: 'Yes, on every scan including anonymous ones. We load your page twice, once as the raw HTML a crawler receives and once in a headless browser that runs your JavaScript, then report the difference as a percentage and name the framework behind it. Free shows you the number. The paid plans add the prioritized fix checklist that tells you which pages to fix first.',
  },
  {
    q: 'What is the Site Health Report?',
    a: `A whole-domain analysis rather than a single URL. We discover your pages from the sitemap, your feeds and a bounded crawl, classify each one by type, cluster the site into sections, and grade each section separately. It adds checks a single page cannot answer: which of eight AI crawlers your robots.txt admits, whether llms.txt covers the pages worth quoting, and which page templates lost their structured data. Free runs up to ${PLANS.free.siteAnalysisPageCap} pages, Pro ${PLANS.pro.siteAnalysisPageCap}, Agency ${PLANS.agency.siteAnalysisPageCap.toLocaleString()}.`,
  },
  {
    q: 'How do the API and MCP calls work?',
    a: 'Each API or MCP call that runs an analysis counts against your monthly allowance: 25 on Free, 500 on Pro, 3,000 on Agency. Free plan calls return scores only. Pro and Agency calls return the full report, including recommendations.',
  },
  {
    q: 'What happens if I hit my monthly limit?',
    a: "Scanning never runs out. Score-only scans are unlimited on every plan, including Free. If you use up your API/MCP calls or your free full-report unlocks, you'll wait for the next billing cycle or upgrade. Upgrades take effect immediately.",
  },
  {
    q: 'Can I upgrade or downgrade at any time?',
    a: 'Yes, with no hoops to jump through. Upgrades take effect immediately, so you get instant access to higher limits. Downgrades apply at your next billing cycle, so you keep what you paid for.',
  },
  {
    q: 'Do unused API calls or report unlocks roll over?',
    a: 'No. API/MCP calls and full-report unlocks reset every billing cycle. Rollover sounds nice, but it makes the pricing harder to reason about, so we skip it.',
  },
  {
    q: 'How does billing work?',
    a: ANNUAL_BILLING_ENABLED
      ? 'Pro and Agency bill monthly or annually. Pay annually and Pro drops to $20/mo, Agency to $69/mo - roughly 30% less than paying monthly. Your billing cycle starts the day you subscribe.'
      : 'Pro and Agency bill monthly. Your billing cycle starts the day you subscribe, and you can change plans whenever you want.',
  },
  {
    q: 'What payment methods do you accept?',
    a: 'All major credit and debit cards. Payments are processed securely through Polar (polar.sh), our merchant of record. They handle VAT and sales tax automatically based on your location.',
  },
  {
    q: 'Is there a free trial?',
    a: 'Better than a trial: Free is free forever. Unlimited scans, full scores, no credit card, no expiration date. Upgrade when you want the fix checklist, monitoring, or higher API limits.',
  },
  {
    q: 'Can I cancel anytime?',
    a: "Anytime. No contracts, no cancellation fees. Cancel from your account settings and you keep access through the end of your paid period. We'd rather earn your business every month than lock you in.",
  },
  {
    q: 'What do the PDF reports look like?',
    a: "Pro and Agency plans can download a branded PDF of any report: your score, the crawlability and content breakdowns, the fix checklist, and score history if you've scanned the site before. Agency PDFs are white-label - your company name replaces GenReady branding throughout, so you can hand them straight to a client.",
  },
  {
    q: 'Why should I pay for AI readiness analysis?',
    a: "AI search is eating a growing share of queries, and most sites aren't ready for it. You could manually check your robots.txt, your structured data, your content density, your JS rendering, your heading hierarchy, or you could scan for free and see all of it in 30 seconds. Scanning costs nothing, so there's no reason to skip it. Paying comes in once you want the fix checklist and monitoring instead of doing it by hand.",
  },
];

/* ─── JSON-LD ─── */

const PAID_OFFER_TIERS = [
  {
    name: 'Free',
    price: '0',
    description: 'Unlimited scans with full scores, 1 full report per domain (3/mo)',
  },
  {
    name: 'Pro',
    price: String(PLANS.pro.monthlyPrice),
    description:
      'Full recommendations on every report, 3 monitored domains, weekly scans, downloadable PDF reports',
  },
  {
    name: 'Agency',
    price: String(PLANS.agency.monthlyPrice),
    description:
      '10 monitored domains, 1,000-page site analyses, white-label PDF reports, priority support',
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
  return (
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />
  );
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

    try {
      await openCheckout(planName);
    } catch (err: any) {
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
      openCheckout(plan).catch((err: any) => {
        console.error('Auto-checkout error:', err);
        alert(err.message || 'Something went wrong. Please try again.');
      });
    }
  }, [user, openCheckout]);

  useEffect(() => {
    trackEvent('pricing_viewed', { path: window.location.pathname });
    setPageSEO({
      title: 'Pricing - GenReady | AI Readiness Analysis for Your Website',
      description:
        'Scan any page for free and see your AI-readiness score in 30 seconds. Unlimited scans on every plan. Upgrade for fix recommendations, monitoring, and higher API limits.',
      path: '/pricing',
    });
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <PricingJsonLd />

      {/* ── Page header / Hero ── */}
      <div className="bg-gradient-to-b from-white via-slate-50/50 to-slate-50 border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-16 text-center">
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-slate-900 mb-4 tracking-tight">
            Fix your pages before AI search leaves you behind
          </h1>
          <p className="text-lg text-slate-500 max-w-2xl mx-auto">
            Scanning and scores are free and unlimited, forever. Paid plans add the fix checklist
            and weekly monitoring, for the one app you shipped or the ten client sites you run.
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
                <span className="ml-1.5 text-xs font-semibold text-emerald-600">Save 30%</span>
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
                      <Link
                        href={
                          user
                            ? plan.ctaLink
                            : `/auth/register?returnTo=${encodeURIComponent(plan.ctaLink)}`
                        }
                      >
                        <Button
                          className={`w-full h-11 text-sm font-medium transition-all ${
                            plan.popular
                              ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-200/50 hover:shadow-lg hover:shadow-blue-200/50'
                              : 'hover:bg-slate-50'
                          }`}
                          variant={plan.popular ? 'default' : 'outline'}
                        >
                          {plan.cta}
                        </Button>
                      </Link>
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
          <p className="text-center text-xs text-slate-400 mt-2">
            Billed in euro or US dollars depending on your location. The amount is the same either
            way - you are never charged a converted price.
          </p>
        </section>

        {/* ── Detailed Comparison Table ── */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
          <h2 className="text-2xl font-bold text-slate-900 mb-2 text-center">
            Every check we run on your page
          </h2>
          <p className="text-slate-500 text-center mb-8">
            This is what separates sites that get cited by AI from sites that get ignored.
          </p>

          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50">
                  <tr className="border-b border-slate-200">
                    <th className="text-left font-semibold text-slate-700 py-3 px-4 sm:px-5">
                      Feature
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
                className="bg-white border border-slate-200 rounded-xl px-5 data-[state=open]:shadow-sm transition-shadow"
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
              <Link href="/support">
                <Button
                  variant="outline"
                  className="bg-white text-slate-900 hover:bg-slate-100 border-0 shadow-lg shadow-black/20 h-11 px-6"
                >
                  Talk to us about enterprise
                </Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
