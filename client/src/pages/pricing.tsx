import { useState, useEffect } from "react";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronRight, Check, X, Sparkles } from "lucide-react";
import { Link } from "wouter";
import { setPageSEO } from "@/lib/seo";

/* ─── Plan data ─── */

interface Plan {
  name: string;
  monthlyPrice: number; // 0 = free
  reports: string;
  apiCredits: string;
  overageReport: string;
  overageApi: string;
  support: string;
  history: string;
  exportPdf: boolean;
  teamMembers: string;
  scheduledMonitoring: string;
  popular?: boolean;
  cta: string;
  ctaLink?: string;
}

const plans: Plan[] = [
  {
    name: "Free",
    monthlyPrice: 0,
    reports: "10",
    apiCredits: "5 trial",
    overageReport: "Not available",
    overageApi: "Not available",
    support: "Community",
    history: "30 days",
    exportPdf: false,
    teamMembers: "1",
    scheduledMonitoring: "❌",
    cta: "Get Started",
    ctaLink: "/auth/register",
  },
  {
    name: "Starter",
    monthlyPrice: 19.99,
    reports: "100",
    apiCredits: "20",
    overageReport: "$0.05",
    overageApi: "$0.08",
    support: "Email",
    history: "90 days",
    exportPdf: true,
    teamMembers: "1",
    scheduledMonitoring: "❌",
    cta: "Subscribe",
  },
  {
    name: "Pro",
    monthlyPrice: 49.99,
    reports: "500",
    apiCredits: "200",
    overageReport: "$0.03",
    overageApi: "$0.05",
    support: "Priority email",
    history: "1 year",
    exportPdf: true,
    teamMembers: "3",
    scheduledMonitoring: "Weekly",
    popular: true,
    cta: "Subscribe",
  },
  {
    name: "Business",
    monthlyPrice: 99.99,
    reports: "2,000",
    apiCredits: "2,000",
    overageReport: "$0.025",
    overageApi: "$0.03",
    support: "Priority email",
    history: "Unlimited",
    exportPdf: true,
    teamMembers: "10",
    scheduledMonitoring: "Daily",
    cta: "Subscribe",
  },
];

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
      { label: "Reports / month", values: ["10", "100", "500", "2,000"] },
      { label: "API credits / month", values: ["5 trial", "20", "200", "2,000"] },
      { label: "Overage per report", values: ["Not available", "$0.05", "$0.03", "$0.025"] },
      { label: "Overage per API call", values: ["Not available", "$0.08", "$0.05", "$0.03"] },
      { label: "Concurrent scans", values: ["1", "1", "3", "5"] },
    ],
  },
  {
    category: "Report Features",
    rows: [
      { label: "Full detailed results", values: [true, true, true, true] },
      { label: "Export PDF", values: [false, true, true, true] },
      { label: "Export CSV", values: [false, true, true, true] },
      { label: "Score history", values: ["30 days", "90 days", "1 year", "Unlimited"] },
      { label: "AI content intelligence", values: [true, true, true, true] },
      { label: "AI prompt testing", values: [false, false, true, true] },
      { label: "Semantic analysis", values: [false, false, true, true] },
    ],
  },
  {
    category: "Support",
    rows: [
      { label: "Community forum", values: [true, true, true, true] },
      { label: "Email support", values: [false, true, true, true] },
      { label: "Priority email support", values: [false, false, true, true] },
      { label: "Response time", values: ["—", "48h", "24h", "12h"] },
    ],
  },
  {
    category: "Team & Collaboration",
    rows: [
      { label: "Team members", values: ["1", "1", "3", "10"] },
      { label: "Team dashboard", values: [false, false, true, true] },
      { label: "Shared reports", values: [false, false, true, true] },
    ],
  },
  {
    category: "Data & Monitoring",
    rows: [
      { label: "Report history retention", values: ["90 days", "180 days", "1 year", "Unlimited"] },
      { label: "Scheduled re-scans", values: [false, false, "Weekly", "Daily"] },
      { label: "Webhook notifications", values: [false, false, false, true] },
      { label: "Data export", values: [false, true, true, true] },
    ],
  },
];

/* ─── FAQ data ─── */

const faqs = [
  {
    q: "What counts as one analysis report?",
    a: "Each URL you submit for analysis counts as one report. If you scan the same URL again (for example, after making improvements), that counts as a new report. The analysis includes your AI readiness score, content analysis, crawlability check, and all associated recommendations.",
  },
  {
    q: "What are API credits and how do they work?",
    a: "API credits let you run analyses programmatically via our REST API or MCP integration. Each API call that triggers a full analysis consumes one credit. API credits are separate from the web-based report limit — you get both allocations each month.",
  },
  {
    q: "What happens when I exceed my monthly limit?",
    a: "On the Free plan, you won't be able to run new analyses until your limit resets the following month. On paid plans, you can continue running analyses at the overage rates listed above. You'll always be able to view your existing reports and scores — we never lock you out of data you've already generated.",
  },
  {
    q: "Can I upgrade or downgrade at any time?",
    a: "Yes. You can change your plan at any time from your account settings. When upgrading, you'll get immediate access to the higher tier's limits. When downgrading, the change takes effect at the start of your next billing cycle.",
  },
  {
    q: "Do unused credits roll over to the next month?",
    a: "No, unused reports and API credits reset at the start of each billing cycle. We've found this keeps pricing simple and predictable for everyone.",
  },
  {
    q: "How does billing work?",
    a: "Paid plans are billed monthly or annually (with 2 months free on annual billing). Your billing cycle starts the day you subscribe, and you'll be charged on that same date each month or year.",
  },
  {
    q: "What payment methods do you accept?",
    a: "Payments are handled securely by Paddle, our merchant of record. You can pay with all major credit and debit cards (Visa, Mastercard, American Express), PayPal, Apple Pay, Google Pay, and wire transfer for annual Business plans. Paddle also handles VAT/sales tax automatically based on your location.",
  },
  {
    q: "Is there a free trial for paid plans?",
    a: "We don't offer time-limited trials, but our Free plan gives you 10 reports per month at no cost — forever. It's the best way to experience GenReady before committing to a paid plan.",
  },
  {
    q: "Can I cancel anytime?",
    a: "Absolutely. There are no contracts or cancellation fees. You can cancel from your account settings at any time, and you'll retain access to your paid plan features until the end of your current billing period.",
  },
  {
    q: "Do you offer discounts for annual billing?",
    a: "Yes! Annual billing saves you 2 months — you pay for 10 months and get 12. The discount is applied automatically when you select the annual billing toggle on this page.",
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
        description: "10 reports/month, community support",
        url: "https://genready.ai/pricing",
      },
      {
        "@type": "Offer",
        name: "Starter",
        price: "19.99",
        priceCurrency: "USD",
        description: "100 reports/month, email support",
        url: "https://genready.ai/pricing",
      },
      {
        "@type": "Offer",
        name: "Pro",
        price: "49.99",
        priceCurrency: "USD",
        description: "500 reports/month, priority support, team features",
        url: "https://genready.ai/pricing",
      },
      {
        "@type": "Offer",
        name: "Business",
        price: "99.99",
        priceCurrency: "USD",
        description: "2,000 reports/month, priority support, advanced monitoring",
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

  useEffect(() => {
    setPageSEO({
      title: "Pricing — GenReady | Simple, Transparent Plans",
      description:
        "Start free with 10 reports/month. Upgrade for more analyses, API access, team features, and priority support. Annual billing saves you 2 months.",
      path: "/pricing",
    });
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <PricingJsonLd />

      {/* ── Page header / Hero ── */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 text-center">
          <div className="flex items-center justify-center gap-2 text-sm text-slate-500 mb-6">
            <Link href="/" className="hover:text-slate-700 transition-colors">
              Home
            </Link>
            <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
            <span className="text-slate-800 font-medium">Pricing</span>
          </div>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-slate-900 mb-3">
            Simple, transparent pricing
          </h1>
          <p className="text-lg text-slate-600 max-w-xl mx-auto mb-8">
            Start free. Upgrade when you need more.
          </p>

          {/* Billing toggle */}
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
      </div>

      <main className="flex-1 w-full">
        {/* ── Pricing Cards ── */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {plans.map((plan) => (
              <div
                key={plan.name}
                className={`relative bg-white rounded-2xl shadow-sm border-2 p-6 flex flex-col ${
                  plan.popular
                    ? "border-blue-600 shadow-blue-100"
                    : "border-slate-200"
                }`}
              >
                {plan.popular && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2">
                    <span className="inline-flex items-center gap-1 bg-blue-600 text-white text-xs font-semibold px-3 py-1 rounded-full">
                      <Sparkles className="w-3 h-3" />
                      Most Popular
                    </span>
                  </div>
                )}

                <h3 className="text-lg font-semibold text-slate-900 mb-1">
                  {plan.name}
                </h3>

                <div className="mb-5">
                  <span className="text-3xl font-bold text-slate-900">
                    {formatPrice(plan.monthlyPrice, annual)}
                  </span>
                  {plan.monthlyPrice > 0 && (
                    <span className="text-slate-500 text-sm ml-1">
                      /mo
                    </span>
                  )}
                  {plan.monthlyPrice > 0 && annual && (
                    <p className="text-xs text-slate-500 mt-1">
                      {formatAnnualTotal(plan.monthlyPrice)}/year billed annually
                    </p>
                  )}
                </div>

                <ul className="space-y-3 text-sm text-slate-700 flex-1 mb-6">
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    <span>
                      <strong>{plan.reports}</strong> reports/mo
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    <span>
                      <strong>{plan.apiCredits}</strong> API credits/mo
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    {plan.exportPdf ? (
                      <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    ) : (
                      <X className="w-4 h-4 text-slate-300 mt-0.5 flex-shrink-0" />
                    )}
                    <span>Export PDF/CSV</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    <span>
                      <strong>{plan.teamMembers}</strong> team member{plan.teamMembers !== "1" ? "s" : ""}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    <span>{plan.support} support</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                    <span>{plan.history} history</span>
                  </li>
                  {plan.scheduledMonitoring !== "❌" && (
                    <li className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
                      <span>{plan.scheduledMonitoring} monitoring</span>
                    </li>
                  )}
                </ul>

                {plan.ctaLink ? (
                  <Link href={plan.ctaLink}>
                    <Button
                      className={`w-full ${
                        plan.popular
                          ? "bg-blue-600 hover:bg-blue-700 text-white"
                          : ""
                      }`}
                      variant={plan.popular ? "default" : "outline"}
                    >
                      {plan.cta}
                    </Button>
                  </Link>
                ) : (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="w-full">
                        <Button
                          className={`w-full ${
                            plan.popular
                              ? "bg-blue-600 hover:bg-blue-700 text-white"
                              : ""
                          }`}
                          variant={plan.popular ? "default" : "outline"}
                          disabled
                        >
                          {plan.cta}
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>Coming soon</p>
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* ── Detailed Comparison Table ── */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
          <h2 className="text-2xl font-bold text-slate-900 mb-8 text-center">
            Detailed feature comparison
          </h2>

          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50">
                  <tr className="border-b border-slate-200">
                    <th className="text-left font-semibold text-slate-700 py-4 px-4 sm:px-6 min-w-[200px]">
                      Feature
                    </th>
                    {plans.map((p) => (
                      <th
                        key={p.name}
                        className={`text-center font-semibold py-4 px-3 sm:px-4 min-w-[100px] ${
                          p.popular ? "text-blue-600" : "text-slate-700"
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
                          className="bg-slate-50/80 px-4 sm:px-6 py-3 font-semibold text-slate-800 text-xs uppercase tracking-wider border-t border-slate-200"
                        >
                          {group.category}
                        </td>
                      </tr>
                      {group.rows.map((row) => (
                        <tr
                          key={row.label}
                          className="border-t border-slate-100 hover:bg-slate-50/50 transition-colors"
                        >
                          <td className="py-3 px-4 sm:px-6 text-slate-700">
                            {row.label}
                          </td>
                          {row.values.map((val, i) => (
                            <td
                              key={i}
                              className="py-3 px-3 sm:px-4 text-center text-slate-700"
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
          <div className="bg-slate-900 rounded-2xl px-8 py-10 text-center">
            <h2 className="text-2xl font-bold text-white mb-3">
              Need more?
            </h2>
            <p className="text-slate-300 mb-6 max-w-md mx-auto">
              Contact us for custom volume pricing tailored to your organization's needs.
            </p>
            <Link href="/support">
              <Button variant="outline" className="bg-white text-slate-900 hover:bg-slate-100 border-0">
                Contact Us
              </Button>
            </Link>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
