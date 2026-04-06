import { useState, useEffect, useCallback, useRef } from "react";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronRight, Check, X, Sparkles, Shield, FileText, Code, ClipboardCheck, Plug, Cpu, Settings } from "lucide-react";
import { Link } from "wouter";
import { setPageSEO } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";
import { PLANS, PUBLIC_PLAN_NAMES } from "@shared/plans";
import { useEmbeddedCheckout } from "@/hooks/use-embedded-checkout";

/* ─── Plan data (sourced from shared config) ─── */

interface Plan {
  name: string;
  description: string;
  monthlyPrice: number;
  reports: string;
  apiCredits: string;
  overageReport: string;
  overageApi: string;
  support: string;
  history: string;
  popular?: boolean;
  popularLabel?: string;
  cta: string;
  ctaLink?: string;
}

const PLAN_META: Record<string, { popular?: boolean; popularLabel?: string; cta: string; ctaLink?: string }> = {
  free: { cta: "Start scanning free", ctaLink: "/" },
  starter: { cta: "Get 100 reports/mo" },
  pro: { cta: "Start your Pro plan", popular: true, popularLabel: "Most chosen by SEO teams" },
  business: { cta: "Scale with Business" },
};

const plans: Plan[] = PUBLIC_PLAN_NAMES.map((key) => {
  const cfg = PLANS[key];
  const meta = PLAN_META[key] || { cta: "Subscribe" };
  return {
    name: cfg.label,
    description: cfg.description,
    monthlyPrice: cfg.monthlyPrice ?? 0,
    reports: cfg.display.reports,
    apiCredits: cfg.display.apiCredits,
    overageReport: cfg.display.overageReport,
    overageApi: cfg.display.overageApi,
    support: cfg.display.support,
    history: cfg.display.history,
    ...meta,
  };
});

/* ─── Comparison table data ─── */

type CellValue = string | boolean;

interface FeatureRow {
  label: string;
  values: [CellValue, CellValue, CellValue, CellValue];
}

interface FeatureGroup {
  category: string;
  rows: FeatureRow[];
}

const comparisonData: FeatureGroup[] = [
  {
    category: "Analysis",
    rows: [
      { label: "Reports / month", values: ["5", "100", "250", "1,000"] },
      { label: "API credits / month", values: ["5", "100", "250", "1,000"] },
    ],
  },
  {
    category: "Crawlability Checks",
    rows: [
      { label: "AI crawler permissions", values: [true, true, true, true] },
      { label: "AI agent instructions file", values: [true, true, true, true] },
      { label: "Bot blocking detection", values: [true, true, true, true] },
      { label: "Sitemap validation", values: [true, true, true, true] },
      { label: "Structured data markup", values: [true, true, true, true] },
      { label: "Internal link structure", values: [true, true, true, true] },
      { label: "HTTPS & response speed", values: [true, true, true, true] },
      { label: "Paywall detection", values: [true, true, true, true] },
      { label: "AI content restrictions", values: [true, true, true, true] },
      { label: "Image alt text coverage", values: [true, true, true, true] },
      { label: "Page size & complexity", values: [true, true, true, true] },
    ],
  },
  {
    category: "Content Intelligence",
    rows: [
      { label: "Fact-to-fluff ratio", values: [true, true, true, true] },
      { label: "Verifiable claims density", values: [true, true, true, true] },
      { label: "Filler word detection", values: [true, true, true, true] },
      { label: "External source citations", values: [true, true, true, true] },
      { label: "Topic consistency scoring", values: [true, true, true, true] },
      { label: "Heading hierarchy check", values: [true, true, true, true] },
      { label: "Tables & lists usage", values: [true, true, true, true] },
      { label: "Schema markup validation", values: [true, true, true, true] },
      { label: "Content date signals", values: [true, true, true, true] },
      { label: "Originality & repetition check", values: [true, true, true, true] },
      { label: "Tone & audience fit", values: [true, true, true, true] },
      { label: "Content visibility analysis", values: [true, true, true, true] },
    ],
  },
  {
    category: "Integrations",
    rows: [
      { label: "REST API", values: ["5", "100 calls", "250 calls", "1,000 calls"] },
      { label: "MCP integration", values: [true, true, true, true] },
      { label: "Webhooks", values: [false, false, false, true] },
    ],
  },
  {
    category: "Support",
    rows: [
      { label: "Documentation", values: [true, true, true, true] },
      { label: "Email support", values: [false, true, true, true] },
      { label: "Priority support", values: [false, false, true, true] },
    ],
  },
  {
    category: "History & Reporting",
    rows: [
      { label: "Score history retention", values: ["30 days", "90 days", "1 year", "Unlimited"] },
    ],
  },
];

/* ─── What's included data ─── */

const crawlabilityGroups = [
  {
    heading: "AI Bot Access",
    accent: "sky",
    items: [
      "AI crawler permissions",
      "AI agent instructions file",
      "Bot blocking detection",
    ],
  },
  {
    heading: "Site Discovery",
    accent: "teal",
    items: [
      "Sitemap validation",
      "Structured data markup",
      "Internal link structure",
    ],
  },
  {
    heading: "Performance & Security",
    accent: "orange",
    items: [
      "HTTPS & response speed",
      "Paywall detection",
      "AI content restrictions",
    ],
  },
  {
    heading: "Accessibility",
    accent: "indigo",
    items: [
      "Image alt text coverage",
      "Page size & complexity",
    ],
  },
];

const contentIntelligenceGroups = [
  {
    heading: "Information Quality",
    accent: "blue",
    items: [
      "Fact-to-fluff ratio",
      "Verifiable claims density",
      "Filler word detection",
    ],
  },
  {
    heading: "Trust & Sources",
    accent: "emerald",
    items: [
      "External source citations",
      "Topic consistency scoring",
    ],
  },
  {
    heading: "Page Structure",
    accent: "violet",
    items: [
      "Heading hierarchy check",
      "Tables & lists usage",
      "Schema markup validation",
    ],
  },
  {
    heading: "Freshness & Originality",
    accent: "amber",
    items: [
      "Content date signals",
      "Originality & repetition check",
    ],
  },
  {
    heading: "AI-Powered Insights",
    accent: "rose",
    items: [
      "Tone & audience fit",
      "Content visibility analysis",
    ],
  },
];

const accentStyles: Record<string, { border: string; dot: string; heading: string }> = {
  blue:    { border: "border-l-blue-400",    dot: "bg-blue-400",    heading: "text-blue-700" },
  emerald: { border: "border-l-emerald-400", dot: "bg-emerald-400", heading: "text-emerald-700" },
  violet:  { border: "border-l-violet-400",  dot: "bg-violet-400",  heading: "text-violet-700" },
  amber:   { border: "border-l-amber-400",   dot: "bg-amber-400",   heading: "text-amber-700" },
  rose:    { border: "border-l-rose-400",     dot: "bg-rose-400",    heading: "text-rose-700" },
  sky:     { border: "border-l-sky-400",     dot: "bg-sky-400",     heading: "text-sky-700" },
  teal:    { border: "border-l-teal-400",    dot: "bg-teal-400",    heading: "text-teal-700" },
  orange:  { border: "border-l-orange-400",  dot: "bg-orange-400",  heading: "text-orange-700" },
  indigo:  { border: "border-l-indigo-400",  dot: "bg-indigo-400",  heading: "text-indigo-700" },
};

/* ─── FAQ data ─── */

const faqs = [
  {
    q: "What counts as one analysis report?",
    a: "Each URL you scan counts as one report. Re-scanning the same URL after making changes counts as a new report - and that is the whole point. You fix what we flag, scan again, and watch your score climb. Every report includes crawlability checks, content intelligence scoring, and prioritized fix recommendations.",
  },
  {
    q: "What are API credits and how do they work?",
    a: "API credits let you run the same full analysis programmatically - through our REST API or MCP integration. One API call that triggers a full analysis uses one credit. Your API credits are separate from your dashboard report limit, so you get both allocations every month.",
  },
  {
    q: "What happens if I hit my monthly limit?",
    a: "You won't lose access to any reports you've already generated. You just can't run new scans until your next billing cycle starts. If you're consistently hitting your limit, that's a good sign - it means you're actively improving. Upgrading takes 30 seconds and kicks in immediately.",
  },
  {
    q: "Can I upgrade or downgrade at any time?",
    a: "Yes, with no hoops to jump through. Upgrades take effect immediately so you get instant access to higher limits. Downgrades apply at your next billing cycle so you keep the value you paid for.",
  },
  {
    q: "Do unused credits roll over?",
    a: "No. Reports and API credits reset each billing cycle. We considered rollover, but it adds complexity that makes pricing harder to understand. Simple and predictable beats complicated and confusing.",
  },
  {
    q: "How does billing work?",
    a: "Paid plans bill monthly or annually. Annual billing saves you 2 full months - pay for 10, use 12. Your cycle starts the day you subscribe.",
  },
  {
    q: "What payment methods do you accept?",
    a: "All major credit and debit cards. Payments are processed securely through Polar (polar.sh), our merchant of record. They handle VAT and sales tax automatically based on your location.",
  },
  {
    q: "Is there a free trial?",
    a: "Better than a trial - the Free plan gives you 5 reports a month forever. No credit card, no time limit. Use it as long as you want. When you need more volume, you'll already know exactly what you're paying for.",
  },
  {
    q: "Can I cancel anytime?",
    a: "Anytime. No contracts, no cancellation fees. Cancel from your account settings and you keep access through the end of your paid period. We'd rather earn your business every month than lock you in.",
  },
  {
    q: "Why should I pay for AI readiness analysis?",
    a: "Because AI search is replacing traditional search for a growing share of queries, and most websites aren't ready. You could manually check your robots.txt, test your structured data, audit your content density, verify your JS rendering, review your heading hierarchy - or you could let GenReady do all 20+ checks in 30 seconds and tell you exactly what to fix. The question isn't whether this is worth $9/month. The question is what your invisible pages are costing you right now.",
  },
];

/* ─── JSON-LD ─── */

function PricingJsonLd() {
  const data = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: "GenReady AI Readiness Analyzer",
    description:
      "Analyze your website's readiness for AI search engines. Check AI visibility, get actionable recommendations, and improve your content for ChatGPT, Perplexity, and Google AI Overviews.",
    url: "https://genready.ai/pricing",
    brand: { "@type": "Brand", name: "GenReady" },
    offers: [
      {
        "@type": "Offer",
        name: "Free",
        price: "0",
        priceCurrency: "USD",
        description: "5 reports/month, 5 API credits/month, community support",
        url: "https://genready.ai/pricing",
      },
      {
        "@type": "Offer",
        name: "Starter",
        price: "9",
        priceCurrency: "USD",
        description: "100 reports/month, 100 API credits/month, email support",
        url: "https://genready.ai/pricing",
      },
      {
        "@type": "Offer",
        name: "Pro",
        price: "19",
        priceCurrency: "USD",
        description: "250 reports/month, priority support",
        url: "https://genready.ai/pricing",
      },
      {
        "@type": "Offer",
        name: "Business",
        price: "49",
        priceCurrency: "USD",
        description: "1,000 reports/month, priority support, webhooks",
        url: "https://genready.ai/pricing",
      },
    ],
  };
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}

/* ─── Helpers ─── */

function formatPrice(monthly: number, annual: boolean): string {
  if (monthly === 0) return "Free";
  const price = annual ? (monthly * 10) / 12 : monthly;
  return `$${price.toFixed(2)}`;
}

function formatAnnualTotal(monthly: number): string {
  return `$${(monthly * 10).toFixed(2)}`;
}

function CellDisplay({ value }: { value: CellValue }) {
  if (typeof value === "boolean") {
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
  const [portalLoading, setPortalLoading] = useState(false);

  const { user } = useAuth();
  const autoTriggeredRef = useRef(false);
  const { openCheckout, loading: loadingPlan } = useEmbeddedCheckout();

  const handleSubscribe = async (planName: string) => {
    // If not authenticated, redirect to auth with plan info
    if (!user) {
      window.location.href = `/auth/login?plan=${planName}&returnTo=/pricing`;
      return;
    }

    try {
      await openCheckout(planName);
    } catch (err: any) {
      console.error('Checkout error:', err);
      alert(err.message || 'Something went wrong. Please try again.');
    }
  };

  const handleManageSubscription = useCallback(async () => {
    setPortalLoading(true);
    try {
      const res = await fetch('/api/polar/portal', {
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          window.location.href = '/auth/login?redirect=/pricing';
          return;
        }
        if (res.status === 404) {
          alert('No active subscription found. Subscribe to a plan first.');
          return;
        }
        throw new Error(data.error || 'Failed to open portal');
      }
      const { portalUrl } = await res.json();
      window.location.href = portalUrl;
    } catch (err: any) {
      console.error('Portal error:', err);
      alert(err.message || 'Something went wrong. Please try again.');
    } finally {
      setPortalLoading(false);
    }
  }, []);

  // Auto-trigger checkout when redirected back from auth with a plan param
  useEffect(() => {
    if (autoTriggeredRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const plan = params.get('plan');
    const checkoutSuccess = params.get('checkout');

    // Don't auto-trigger if this is a checkout success callback
    if (checkoutSuccess === 'success') return;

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
      title: "Pricing - GenReady | AI Readiness Analysis for Your Website",
      description:
        "Scan any page for AI search readiness. 20+ crawlability and content checks in 30 seconds. Free plan available. See what AI engines see.",
      path: "/pricing",
    });
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <PricingJsonLd />

      {/* ── Urgency banner ── */}
      <div className="bg-amber-50 border-b border-amber-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 text-center">
          <p className="text-sm text-amber-900 font-medium">
            AI search is growing fast. Most websites aren't ready.{' '}
            <Link href="/" className="underline hover:text-amber-700">Find out where yours stands</Link>.
          </p>
        </div>
      </div>

      {/* ── Page header / Hero ── */}
      <div className="bg-gradient-to-b from-white via-slate-50/50 to-slate-50 border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-16 text-center">
          <div className="flex items-center justify-center gap-2 text-sm text-slate-500 mb-6">
            <Link href="/" className="hover:text-slate-700 transition-colors">
              Home
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-800 font-medium">Pricing</span>
          </div>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-slate-900 mb-4 tracking-tight">
            Fix your pages before AI search leaves you behind
          </h1>
          <p className="text-lg text-slate-500 max-w-xl mx-auto">
            Scan any page. See exactly what to fix. Increase your AI visibility.
          </p>
        </div>
      </div>

      <main className="flex-1 w-full">
        {/* ── Billing toggle ── */}
        <div className="text-center pt-10 pb-10">
          <div className="inline-flex items-center gap-3 bg-slate-100 rounded-full p-1">
            <button
              onClick={() => setAnnual(false)}
              className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                !annual
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Monthly
            </button>
            <button
              onClick={() => setAnnual(true)}
              className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                annual
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Annual
              <span className="ml-1.5 text-xs font-semibold text-emerald-600">
                2 months free
              </span>
            </button>
          </div>
        </div>

        {/* ── Manage Subscription ── */}
        <div className="text-center pb-6">
          <Button
            variant="ghost"
            size="sm"
            className="text-slate-500 hover:text-slate-700 gap-1.5"
            disabled={portalLoading}
            onClick={handleManageSubscription}
          >
            <Settings className="w-4 h-4" />
            {portalLoading ? "Opening…" : "Manage existing subscription"}
          </Button>
        </div>

        {/* ── Pain-solution bridge ── */}
        <div className="max-w-2xl mx-auto px-4 sm:px-6 pb-10 text-center">
          <p className="text-slate-600 leading-relaxed">
            AI engines skip pages they can't crawl. They ignore content they can't parse. They cite competitors whose pages are optimized.{' '}
            <span className="font-semibold text-slate-900">GenReady shows you what's broken and what to fix first.</span>
          </p>
        </div>

        {/* ── Pricing Cards ── */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-12">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
            {plans.map((plan) => (
              <div
                key={plan.name}
                className={`relative bg-white rounded-2xl flex flex-col transition-shadow duration-200 ${
                  plan.popular
                    ? "border-2 border-blue-600 shadow-lg shadow-blue-100/50 scale-[1.02] z-10"
                    : "border border-slate-200 shadow-sm hover:shadow-md"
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
                <div className={`px-6 pt-6 pb-4 rounded-t-2xl ${
                  plan.popular
                    ? "bg-gradient-to-b from-blue-50/80 to-white"
                    : "bg-gradient-to-b from-slate-50/80 to-white"
                }`}>
                  <h3 className={`text-lg font-semibold mb-1 ${
                    plan.popular ? "text-blue-900" : "text-slate-900"
                  }`}>
                    {plan.name}
                  </h3>
                  <p className="text-xs text-slate-500 mb-2 leading-relaxed">
                    {plan.description}
                  </p>

                  <div className="mb-1">
                    <span className={`text-4xl font-bold tracking-tight ${
                      plan.popular ? "text-blue-900" : "text-slate-900"
                    }`}>
                      {formatPrice(plan.monthlyPrice, annual)}
                    </span>
                    {plan.monthlyPrice > 0 && (
                      <span className="text-slate-400 text-sm ml-1">
                        /mo
                      </span>
                    )}
                  </div>
                  {plan.monthlyPrice > 0 && annual && (
                    <p className="text-xs text-slate-400">
                      {formatAnnualTotal(plan.monthlyPrice)}/year billed annually
                    </p>
                  )}
                  {plan.monthlyPrice === 0 && (
                    <p className="text-xs text-slate-400">
                      No credit card required
                    </p>
                  )}
                </div>

                {/* Divider */}
                <div className="mx-6 border-t border-slate-100" />

                {/* Features */}
                <div className="px-6 pt-4 pb-6 flex-1 flex flex-col">
                  <ul className="space-y-3 text-sm text-slate-600 flex-1 mb-6">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                      <span>
                        <strong className="text-slate-900">{plan.reports}</strong> reports/mo
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                      <span>
                        <strong className="text-slate-900">{plan.apiCredits}</strong> API credits/mo
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                      <span>{plan.support} support</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                      <span>
                        <strong className="text-slate-900">{plan.history}</strong> score history
                      </span>
                    </li>
                  </ul>

                  {plan.cta ? (
                    plan.ctaLink ? (
                      <Link href={plan.ctaLink}>
                        <Button
                          className={`w-full h-11 text-sm font-medium transition-all ${
                            plan.popular
                              ? "bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-200/50 hover:shadow-lg hover:shadow-blue-200/50"
                              : "hover:bg-slate-50"
                          }`}
                          variant={plan.popular ? "default" : "outline"}
                        >
                          {plan.cta}
                        </Button>
                      </Link>
                    ) : (
                    <Button
                      className={`w-full h-11 text-sm font-medium transition-all ${
                        plan.popular
                          ? "bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-200/50 hover:shadow-lg hover:shadow-blue-200/50"
                          : "hover:bg-slate-50"
                      }`}
                      variant={plan.popular ? "default" : "outline"}
                      disabled={loadingPlan !== null}
                      onClick={() => {
                        const planKey = PUBLIC_PLAN_NAMES.find(k => PLANS[k].label === plan.name);
                        if (planKey) handleSubscribe(planKey);
                      }}
                    >
                      {loadingPlan === PUBLIC_PLAN_NAMES.find(k => PLANS[k].label === plan.name)
                        ? "Loading…"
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
        </section>

        {/* ── Key capabilities ── */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 pt-12 pb-6">
          <h2 className="text-2xl font-bold text-slate-900 mb-2 text-center">
            What you get the moment you sign up
          </h2>
          <p className="text-slate-500 text-center mb-8">
            Every plan runs the same full analysis. The only difference is how many pages you can scan.
          </p>
          <div className="space-y-3">
            <div className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-amber-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-amber-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-amber-100 transition-colors">
                  <Code className="w-6 h-6 text-amber-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-lg font-bold text-slate-900 mb-1">Catch what AI crawlers can't read</h3>
                  <p className="text-slate-500 text-[15px] leading-relaxed">
                    React, Next.js, Vue, and SPA frameworks can make your content invisible to AI crawlers like GPTBot and PerplexityBot. GenReady flags the problem and tells you exactly how to fix it - before your pages vanish from AI answers.
                  </p>
                </div>
              </div>
            </div>
            <div className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-blue-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-blue-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-blue-100 transition-colors">
                  <ClipboardCheck className="w-6 h-6 text-blue-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-lg font-bold text-slate-900 mb-1">20+ checks that take hours to run manually</h3>
                  <p className="text-slate-500 text-[15px] leading-relaxed">
                    Information density, source citations, bot access, structured data, heading hierarchy, freshness signals - we check everything that determines whether an AI will cite your page or skip it. Each check comes with a fix.
                  </p>
                </div>
              </div>
            </div>
            <div className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-emerald-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-emerald-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-emerald-100 transition-colors">
                  <Plug className="w-6 h-6 text-emerald-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-lg font-bold text-slate-900 mb-1">Drop it into any pipeline</h3>
                  <p className="text-slate-500 text-[15px] leading-relaxed">
                    Full REST API with the same analysis you get in the dashboard. Wire it into your CI/CD, your monitoring stack, or your client reporting tools. Every plan includes API access.
                  </p>
                </div>
              </div>
            </div>
            <div className="group bg-white rounded-2xl border border-slate-200 border-l-[3px] border-l-violet-400 px-6 py-5 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center gap-5">
                <div className="w-12 h-12 bg-violet-50 rounded-xl flex-shrink-0 flex items-center justify-center group-hover:bg-violet-100 transition-colors">
                  <Cpu className="w-6 h-6 text-violet-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-lg font-bold text-slate-900 mb-1">Give your AI agent the keys</h3>
                  <p className="text-slate-500 text-[15px] leading-relaxed">
                    Use Model Context Protocol to let your AI agent analyze pages, read scores, and act on results without human involvement. This is how AI-native teams operate.
                  </p>
                </div>
              </div>
            </div>
          </div>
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
                    {plans.map((p, i) => (
                      <th
                        key={p.name}
                        className={`text-center font-semibold py-3 px-3 sm:px-4 ${
                          p.popular ? "text-blue-600 bg-blue-50/40" : "text-slate-700"
                        }`}
                      >
                        {p.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparisonData.map((group) => (
                    <>
                      <tr key={`cat-${group.category}`}>
                        <td
                          colSpan={5}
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
                          <td className="py-2 px-4 sm:px-5 text-slate-700">
                            {row.label}
                          </td>
                          {row.values.map((val, i) => (
                            <td
                              key={i}
                              className={`py-2 px-3 sm:px-4 text-center text-slate-700 ${
                                i === 2 ? "bg-blue-50/40" : ""
                              }`}
                            >
                              <CellDisplay value={val} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </>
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
                Running 1,000+ pages through AI readiness checks?
              </h2>
              <p className="text-slate-300 mb-6 max-w-md mx-auto">
                We build custom plans for agencies and enterprises that need volume, dedicated support, and SLA guarantees. Tell us what you need.
              </p>
              <Link href="/support">
                <Button variant="outline" className="bg-white text-slate-900 hover:bg-slate-100 border-0 shadow-lg shadow-black/20 h-11 px-6">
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
