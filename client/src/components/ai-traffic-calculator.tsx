import { useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';

// ── Data constants ──────────────────────────────────────────────────────────

const INDUSTRIES = [
  { label: 'Health & Wellness', rate: 0.88 },
  { label: 'Education & Training', rate: 0.83 },
  { label: 'Technology / SaaS', rate: 0.82 },
  { label: 'Insurance', rate: 0.63 },
  { label: 'Marketing & SEO', rate: 0.55 },
  { label: 'E-commerce / Retail', rate: 0.45 },
  { label: 'Other', rate: 0.4 },
  { label: 'Travel & Hospitality', rate: 0.35 },
  { label: 'Real Estate', rate: 0.3 },
  { label: 'Food & Restaurant', rate: 0.25 },
  { label: 'Finance', rate: 0.21 },
  { label: 'Local Services', rate: 0.15 },
] as const;

const DEFAULT_INDUSTRY_INDEX = 6; // "Other" (40%) as default for cold visitors

const SLIDER_STEPS = [1000, 2000, 5000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000];
const DEFAULT_SLIDER_INDEX = 3; // 10K

const CTR_DROP = 0.61;
const CITATION_BOOST = 0.35;

const TRAFFIC_PRESETS = [
  { label: 'Small site', range: '1-5K', index: 2 },
  { label: 'Growing', range: '5-25K', index: 4 },
  { label: 'Established', range: '25-100K', index: 6 },
  { label: 'High traffic', range: '100K+', index: 8 },
];

// ── Helpers ─────────────────────────────────────────────────────────────────

function roundEstimate(n: number): number {
  if (n >= 10_000) return Math.round(n / 1000) * 1000;
  if (n >= 1000) return Math.round(n / 100) * 100;
  return Math.round(n / 10) * 10;
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

// ── Component ───────────────────────────────────────────────────────────────

const isPrerendered =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="x-prerendered"]');

export function AiTrafficCalculator() {
  const [sliderIndex, setSliderIndex] = useState(DEFAULT_SLIDER_INDEX);
  const [industryIndex, setIndustryIndex] = useState(DEFAULT_INDUSTRY_INDEX);
  const [showIndustry, setShowIndustry] = useState(false);

  const traffic = SLIDER_STEPS[sliderIndex];
  const industry = INDUSTRIES[industryIndex];
  const aiRate = industry.rate;

  // Funnel steps
  const aiQueries = Math.round(traffic * aiRate);
  const lostClicks = Math.round(aiQueries * CTR_DROP);
  const recoverable = roundEstimate(Math.round(lostClicks * CITATION_BOOST));

  const handleScanClick = () => {
    const heroForm = document.getElementById('hero-scan-form');
    if (heroForm) {
      heroForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => {
        const input = heroForm.querySelector<HTMLInputElement>(
          'input[type="text"], input[type="url"]',
        );
        input?.focus();
      }, 600);
    }
  };

  const maxVal = traffic;
  const barPct = (val: number) => Math.max(4, (val / maxVal) * 100);

  return (
    <section className="py-20 md:py-28 bg-white">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          className="border border-slate-200 rounded-2xl p-6 md:p-10"
          initial={isPrerendered ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
        >
          {/* Header */}
          <h2 className="text-xl md:text-2xl font-bold text-slate-900 mb-2">
            How much AI search traffic are you missing?
          </h2>
          <p className="text-sm text-slate-600 mb-6">
            How many visitors find your site through Google each month?
          </p>

          {/* Slider - single primary input */}
          <div className="mb-2">
            <div className="relative">
              <input
                type="range"
                min={0}
                max={SLIDER_STEPS.length - 1}
                step={1}
                value={sliderIndex}
                onChange={(e) => setSliderIndex(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
              <div
                className="absolute text-xs font-semibold text-blue-700 -translate-x-1/2 pointer-events-none"
                style={{
                  left: `calc(${(sliderIndex / (SLIDER_STEPS.length - 1)) * 100}%)`,
                  top: '24px',
                }}
              >
                {formatNumber(traffic)}
              </div>
            </div>
            <div className="flex justify-between text-xs font-medium text-slate-600 mt-5">
              <span>1K</span>
              <span>500K</span>
            </div>
          </div>

          {/* Preset quick-pick buttons */}
          <div className="flex flex-wrap gap-2 mb-8">
            {TRAFFIC_PRESETS.map((preset) => (
              <button
                key={preset.label}
                onClick={() => setSliderIndex(preset.index)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  sliderIndex === preset.index
                    ? 'bg-blue-50 border-blue-300 text-blue-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-800'
                }`}
              >
                {preset.label} ({preset.range})
              </button>
            ))}
          </div>

          {/* Vertical funnel */}
          <div className="space-y-3">
            {/* Step 1: Your monthly traffic */}
            <div>
              <div className="flex items-baseline justify-between mb-1">
                <span className="text-sm font-medium text-slate-700">
                  Your monthly search traffic
                </span>
                <span className="text-sm font-bold text-slate-900">{formatNumber(traffic)}</span>
              </div>
              <div className="h-8 rounded-lg bg-blue-100 overflow-hidden">
                <div
                  className="h-full bg-blue-400 rounded-lg transition-all duration-300"
                  style={{ width: `${barPct(traffic)}%` }}
                />
              </div>
            </div>

            {/* Arrow */}
            <div className="flex items-center gap-2 pl-4 text-xs text-slate-600">
              <svg
                className="w-4 h-4 shrink-0 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M19 14l-7 7m0 0l-7-7m7 7V3"
                />
              </svg>
              <span>
                {Math.round(aiRate * 100)}% of {industry.label.toLowerCase()} queries now get AI
                answers
              </span>
              <a
                href="https://www.brightedge.com/resources/weekly-ai-search-insights/ai-overviews-healthcare-insights-for-finance"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-500 hover:text-slate-700 underline shrink-0"
              >
                BrightEdge
              </a>
            </div>

            {/* Step 2: Queries with AI answers */}
            <div>
              <div className="flex items-baseline justify-between mb-1">
                <span className="text-sm font-medium text-slate-700">
                  Queries where AI answers appear
                </span>
                <span className="text-sm font-bold text-slate-900">{formatNumber(aiQueries)}</span>
              </div>
              <div className="h-8 rounded-lg bg-amber-100 overflow-hidden">
                <div
                  className="h-full bg-amber-400 rounded-lg transition-all duration-300"
                  style={{ width: `${barPct(aiQueries)}%` }}
                />
              </div>
            </div>

            {/* Arrow */}
            <div className="flex items-center gap-2 pl-4 text-xs text-slate-600">
              <svg
                className="w-4 h-4 shrink-0 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M19 14l-7 7m0 0l-7-7m7 7V3"
                />
              </svg>
              <span>Organic clicks drop 61% when AI answers appear</span>
              <a
                href="https://www.seerinteractive.com/insights/aio-impact-on-google-ctr-september-2025-update"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-500 hover:text-slate-700 underline shrink-0"
              >
                Seer Interactive
              </a>
            </div>

            {/* Step 3: Clicks lost to AI */}
            <div>
              <div className="flex items-baseline justify-between mb-1">
                <span className="text-sm font-medium text-slate-700">
                  Clicks displaced by AI answers
                </span>
                <span className="text-sm font-bold text-slate-900">{formatNumber(lostClicks)}</span>
              </div>
              <div className="h-8 rounded-lg bg-orange-100 overflow-hidden">
                <div
                  className="h-full bg-orange-400 rounded-lg transition-all duration-300"
                  style={{ width: `${barPct(lostClicks)}%` }}
                />
              </div>
            </div>

            {/* Arrow */}
            <div className="flex items-center gap-2 pl-4 text-xs text-slate-600">
              <svg
                className="w-4 h-4 shrink-0 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M19 14l-7 7m0 0l-7-7m7 7V3"
                />
              </svg>
              <span>Optimized sites recover 35% more clicks via AI citations</span>
              <a
                href="https://www.brightedge.com/blog/structured-data-ai-search-era"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-500 hover:text-slate-700 underline shrink-0"
              >
                BrightEdge
              </a>
            </div>

            {/* Step 4: Recoverable traffic (the punchline) */}
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4">
              <div className="flex items-baseline justify-between mb-1">
                <span className="text-sm font-semibold text-amber-900">
                  Traffic you could recover
                </span>
                <span className="text-2xl md:text-3xl font-bold text-amber-700">
                  ~{formatNumber(recoverable)}
                  <span className="text-sm font-medium text-amber-600">/mo</span>
                </span>
              </div>
              <div className="h-8 rounded-lg bg-amber-200 overflow-hidden">
                <div
                  className="h-full bg-amber-500 rounded-lg transition-all duration-300"
                  style={{ width: `${barPct(recoverable)}%` }}
                />
              </div>
              <p className="text-xs text-amber-700 mt-2">
                AI search visitors convert at 3-5x the rate of traditional search
              </p>
            </div>
          </div>

          {/* Optional industry selector (expandable) */}
          <button
            onClick={() => setShowIndustry(!showIndustry)}
            className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-700 mt-5 transition-colors"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${showIndustry ? 'rotate-180' : ''}`}
            />
            Customize by industry
            {industryIndex !== DEFAULT_INDUSTRY_INDEX && (
              <span className="text-blue-600">({industry.label})</span>
            )}
          </button>
          {showIndustry && (
            <div className="mt-2">
              <select
                value={industryIndex}
                onChange={(e) => setIndustryIndex(Number(e.target.value))}
                className="w-full sm:w-64 border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                {INDUSTRIES.map((ind, i) => (
                  <option key={ind.label} value={i}>
                    {ind.label} ({Math.round(ind.rate * 100)}% AI answer rate)
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* CTA + sources */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mt-8">
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Based on{' '}
              <a
                href="https://www.brightedge.com/resources/weekly-ai-search-insights/ai-overviews-healthcare-insights-for-finance"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-slate-700"
              >
                BrightEdge
              </a>{' '}
              and{' '}
              <a
                href="https://www.seerinteractive.com/insights/aio-impact-on-google-ctr-september-2025-update"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-slate-700"
              >
                Seer Interactive
              </a>{' '}
              research
            </p>
            <button
              onClick={handleScanClick}
              className="shrink-0 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 px-6 rounded-lg transition-colors text-sm"
            >
              Scan your site free
            </button>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
