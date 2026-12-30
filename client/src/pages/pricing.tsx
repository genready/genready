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
import { Check, X } from 'lucide-react';
import { Link, useLocation } from 'wouter';
import { setPageSEO } from '@/lib/seo';
import { trackEvent } from '@/lib/analytics';
import { PLANS, isPaidPlan, type BillingInterval, type SoldPaidPlan } from '@shared/plans';
import { useEmbeddedCheckout } from '@/hooks/use-embedded-checkout';
import { detectDisplayCurrency, type DisplayCurrency } from '@/lib/currency';
import { checkoutIntentFromSearch, pricingLoginPath } from '@/lib/pricing-links';
import { JsonLd } from '@/components/json-ld';
import { ApiError } from '@/lib/queryClient';
import { BILLING_PATH, ChoiceSwitch, FreeCard, PaidCard } from '@/components/pricing/plan-cards';
import {
  DEFAULT_SIZE,
  LARGEST_PAID_SITES,
  OFFER_TIERS,
  SMALLEST_PAID_SITES,
  TABLE_COLUMNS,
  comparisonData,
  faqs,
  type CellValue,
  type PaidFamily,
} from '@/components/pricing/pricing-content';

/* ─── JSON-LD ─── */

function PricingJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'GenReady AI Readiness Analyzer',
    description:
      "Analyze your website's readiness for AI search engines. Scan free, see your full score and every sub-metric, and upgrade for site scans, fix files and higher API limits across ChatGPT, Perplexity, and Google AI Overviews.",
    url: 'https://genready.ai/pricing',
    brand: { '@type': 'Brand', name: 'GenReady' },
    // Polar sells each plan at the same number in both currencies, so both are
    // real offers. Advertising only USD misdescribed the price for every
    // customer Polar bills in euro.
    offers: OFFER_TIERS.flatMap((tier) =>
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

function CellDisplay({ value }: { value: CellValue }) {
  if (typeof value === 'boolean') {
    return value ? (
      <Check className="w-5 h-5 text-emerald-500 mx-auto" />
    ) : (
      <X className="w-5 h-5 text-slate-300 mx-auto" />
    );
  }
  if (Array.isArray(value)) {
    return (
      <ul className="max-sm:space-y-1.5">
        {value.map(({ value: amount, sites }) => (
          // A narrow column breaks only between the amount and the sites.
          <li key={sites}>
            {amount} <span className="whitespace-nowrap">for {sites}</span>
          </li>
        ))}
      </ul>
    );
  }
  return <span>{value}</span>;
}

const INTERVAL_CHOICES = [
  { value: 'month', label: 'Monthly' },
  { value: 'year', label: 'Annual, 2 months free' },
] as const;

/* ─── Main Component ─── */

export default function Pricing() {
  const [billing, setBilling] = useState<BillingInterval>('month');
  const [sizes, setSizes] = useState<Record<PaidFamily, SoldPaidPlan>>(DEFAULT_SIZE);
  const { user } = useAuth();
  const autoTriggeredRef = useRef(false);
  const { openCheckout, loading: loadingPlan } = useEmbeddedCheckout();
  const [, navigate] = useLocation();

  // Polar charges the same number in EUR or USD depending on where the customer
  // is, so a hardcoded "$" was the wrong price for every European visitor.
  // Resolved once on mount - it depends on browser locale, so it must not run
  // during SSR/prerender where the answer would be baked in for everyone.
  const [currency, setCurrency] = useState<DisplayCurrency>('USD');
  useEffect(() => {
    setCurrency(detectDisplayCurrency());
  }, []);

  // A link such as /pricing?plan=pro5&interval=year (the way back from sign-in)
  // opens the page on that size and interval. Read after mount, so the server
  // HTML, which is the same for everyone, still matches the first client render.
  useEffect(() => {
    const intent = checkoutIntentFromSearch(window.location.search);
    if (!intent) return;
    setBilling(intent.interval);
    const plan = intent.plan;
    if (plan) setSizes((current) => ({ ...current, [PLANS[plan].family]: plan }));
  }, []);

  // Polar has no notion of "upgrade" at checkout: running checkout again for a
  // customer who already subscribes creates a SECOND parallel subscription and
  // bills them twice. A subscriber changes plan on the billing page, which
  // prorates and replaces the existing subscription. `user` is empty on the
  // server and on the first client render, so the server HTML is the signed-out
  // page and the "Change plan" link appears only once the client knows the user.
  const currentPlan = user?.plan ?? null;
  const subscriberPlan = isPaidPlan(currentPlan) ? currentPlan : null;
  // Same rule: an account that used its trial sees plain buttons, after mount only.
  const trialUsed = !!user?.trialUsed;

  const handleStart = async (planName: SoldPaidPlan) => {
    // If not authenticated, redirect to auth with plan and interval
    if (!user) {
      window.location.href = pricingLoginPath(planName, billing);
      return;
    }
    if (subscriberPlan) return;
    await startCheckout(planName, billing);
  };

  // The server refuses a second subscription (409): send the customer to the
  // billing page, where Change plan replaces the plan and asks for the sites to keep.
  const startCheckout = async (planName: string, planInterval: BillingInterval) => {
    try {
      await openCheckout(planName, planInterval);
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409) return navigate(BILLING_PATH);
      console.error('Checkout error:', err);
      alert(err.message || 'Something went wrong. Please try again.');
    }
  };

  // Auto-trigger checkout when redirected back from auth with a plan param
  useEffect(() => {
    if (autoTriggeredRef.current) return;
    const params = new URLSearchParams(window.location.search);

    // Don't auto-trigger if this is a checkout success callback
    if (params.get('checkout') === 'success') return;

    // Never auto-checkout an existing subscriber: a stale /pricing?plan=pro5
    // link would silently buy them a second subscription.
    if (subscriberPlan) return;

    const intent = checkoutIntentFromSearch(window.location.search);
    if (intent?.plan && user) {
      autoTriggeredRef.current = true;
      // Clean up the URL before triggering checkout
      window.history.replaceState({}, '', '/pricing');
      void startCheckout(intent.plan, intent.interval);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per sign-in, guarded by autoTriggeredRef
  }, [user]);

  useEffect(() => {
    trackEvent('pricing_viewed', { path: window.location.pathname });
    setPageSEO({
      title: 'Pricing - GenReady | AI Readiness Analysis for Your Website',
      description: `Scan any page for free and see your AI-readiness score. Free includes ${PLANS.free.scansPerDayPerUser} scans a day; paid plans have no scan limit. Upgrade for site scans, fix files and higher API limits.`,
      path: '/pricing',
    });
  }, []);

  const comparison = comparisonData(currency);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <PricingJsonLd />
      <FaqJsonLd />

      <main className="flex-1 w-full">
        {/* ── Page header / Hero ── */}
        <div className="bg-gradient-to-b from-white via-slate-50/50 to-slate-50 border-b border-slate-200">
          <div className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 text-center">
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-slate-900 mb-4 tracking-tight">
              Fix your pages before AI search leaves you behind
            </h1>
            <p className="text-lg text-slate-500 max-w-2xl mx-auto">
              Scanning and scores are free, forever: up to {PLANS.free.scansPerDayPerUser} scans a
              day on Free, with no limit on paid plans. Paid plans cover {SMALLEST_PAID_SITES} to{' '}
              {LARGEST_PAID_SITES} sites, and each site gets one site scan per week and
              ready-to-commit fix files. Add GenReady to your AI agent. It runs the analysis and the
              fixes.
            </p>
          </div>
        </div>

        {/* ── One billing switch for the page ── */}
        <div className="text-center pt-10 pb-10">
          <ChoiceSwitch
            label="Billing period"
            choices={INTERVAL_CHOICES}
            value={billing}
            onChange={setBilling}
          />
        </div>

        {/* ── Pricing Cards ── */}
        <section className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 pb-12">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
            <FreeCard signedIn={!!user} />
            {(['pro', 'agency'] as const).map((family) => (
              <PaidCard
                key={family}
                family={family}
                selected={sizes[family]}
                onSelect={(plan) => setSizes((current) => ({ ...current, [family]: plan }))}
                annual={billing === 'year'}
                currency={currency}
                subscriberPlan={subscriberPlan}
                trialUsed={trialUsed}
                loadingPlan={loadingPlan}
                onStart={handleStart}
              />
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
          <p className="mx-auto mt-2 max-w-2xl text-center text-xs text-slate-500">
            Billed in euro or US dollars depending on your location. The amount is the same either
            way - you are never charged a converted price.
          </p>
        </section>

        {/* ── Detailed Comparison Table ── */}
        <section
          id="fair-use"
          className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-12 scroll-mt-20"
        >
          <h2 className="text-2xl font-bold text-slate-900 mb-2 text-center">
            Plan limits and how the plans differ
          </h2>
          <p className="mx-auto mb-8 max-w-2xl text-center text-slate-500">
            Every plan runs the same crawlability, content, and agent-readiness checks - free
            included. These are the fair-use limits of each plan.
          </p>

          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div
              className="overflow-x-auto"
              tabIndex={0}
              role="region"
              aria-label="Plan comparison"
            >
              <table className="w-full text-[13px] sm:text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50">
                  <tr className="border-b border-slate-200">
                    <th className="text-left font-semibold text-slate-700 py-3 px-2 sm:px-5">
                      <span className="sr-only">Feature</span>
                    </th>
                    {TABLE_COLUMNS.map(({ name, sizes }) => (
                      <th
                        key={name}
                        className="text-center align-top text-base font-semibold text-slate-900 py-3 px-1 sm:px-4"
                      >
                        {name}{' '}
                        {sizes && (
                          <span className="block text-[13px] font-normal text-slate-600 sm:text-sm">
                            {sizes}
                          </span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparison.map((group) => (
                    <Fragment key={group.category}>
                      <tr>
                        <td
                          colSpan={TABLE_COLUMNS.length + 1}
                          className="bg-slate-50/80 px-2 sm:px-5 py-2.5 font-semibold text-slate-800 text-xs uppercase tracking-wider border-t border-slate-200"
                        >
                          {group.category}
                        </td>
                      </tr>
                      {group.rows.map((row) => (
                        <tr
                          key={row.label}
                          className="border-t border-slate-100 hover:bg-slate-50/50 transition-colors"
                        >
                          <td className="py-2 px-2 sm:px-5 text-slate-700">{row.label}</td>
                          {row.values.map((val, i) => (
                            <td key={i} className="py-2 px-1 sm:px-4 text-center text-slate-700">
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
        <section className="max-w-read mx-auto px-4 sm:px-6 lg:px-8 py-12">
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
        <section className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 rounded-xl px-8 py-12 text-center relative overflow-hidden">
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
