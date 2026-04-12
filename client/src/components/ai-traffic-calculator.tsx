import { useState } from 'react';
import { motion } from 'framer-motion';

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

const DEFAULT_INDUSTRY_INDEX = 2; // Technology / SaaS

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

  const currentTraffic = SLIDER_STEPS[sliderIndex];
  const industry = INDUSTRIES[industryIndex];
  const aiRate = industry.rate;

  // Current traffic is what survived after AI displacement.
  // Original = current / (1 - aiRate * ctrDrop)
  // Displaced = original - current
  // Recoverable = displaced * citationBoost
  const survivalRate = 1 - aiRate * CTR_DROP;
  const originalTraffic = currentTraffic / survivalRate;
  const displacedByAI = originalTraffic - currentTraffic;
  const recoverable = roundEstimate(Math.round(displacedByAI * CITATION_BOOST));
  const optimizedTotal = currentTraffic + recoverable;

  // Bar widths: optimizedTotal is 100%, currentTraffic is proportional
  const currentPct = (currentTraffic / optimizedTotal) * 100;

  return (
    <section className="py-20 md:py-28 bg-white">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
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

          {/* Slider */}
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
                aria-label="Monthly Google visitors"
              />
              <div
                className="absolute text-xs font-semibold text-blue-700 pointer-events-none whitespace-nowrap"
                style={{
                  left: `calc(${(sliderIndex / (SLIDER_STEPS.length - 1)) * 100}%)`,
                  top: '24px',
                  transform: `translateX(${sliderIndex <= 1 ? '0%' : sliderIndex >= SLIDER_STEPS.length - 2 ? '-100%' : '-50%'})`,
                }}
              >
                {formatNumber(currentTraffic)} monthly visits
              </div>
            </div>
            <div className="flex justify-between text-xs font-medium text-slate-600 mt-5">
              <span className={sliderIndex <= 1 ? 'opacity-0' : ''}>1K</span>
              <span className={sliderIndex >= SLIDER_STEPS.length - 2 ? 'opacity-0' : ''}>
                500K
              </span>
            </div>
          </div>

          {/* Preset quick-pick buttons */}
          <div className="flex flex-wrap gap-2 mb-10">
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

          {/* Two-bar comparison */}
          <div className="space-y-6">
            {/* Bar 1: Today */}
            <div>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-sm font-medium text-slate-700">Today</span>
                <span className="text-lg font-bold text-slate-900">
                  {formatNumber(currentTraffic)} visits/mo
                </span>
              </div>
              <div className="h-10 rounded-lg bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-blue-400 rounded-lg transition-all duration-300"
                  style={{ width: `${currentPct}%` }}
                />
              </div>
            </div>

            {/* Explanation line */}
            <p className="text-sm text-slate-600 px-1">
              {Math.round(aiRate * 100)}% of {industry.label.toLowerCase()} queries show AI answers.
              Optimized sites recover 35% of displaced clicks.
            </p>

            {/* Bar 2: With AI optimization */}
            <div>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-sm font-medium text-emerald-700">With AI optimization</span>
                <span className="text-lg font-bold text-slate-900">
                  {formatNumber(optimizedTotal)} visits/mo
                </span>
              </div>
              <div className="h-10 rounded-lg bg-slate-100 overflow-hidden flex">
                <div
                  className="h-full bg-blue-400 transition-all duration-300 shrink-0"
                  style={{ width: `${currentPct}%` }}
                />
                <div
                  className="h-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${100 - currentPct}%` }}
                />
              </div>
            </div>

            {/* Gain callout */}
            <div className="flex items-center gap-3 rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3">
              <span className="text-2xl md:text-3xl font-bold text-emerald-700">
                +{formatNumber(recoverable)}
              </span>
              <div>
                <p className="text-sm font-medium text-emerald-800">extra visits per month</p>
                <p className="text-xs text-emerald-700">
                  AI search visitors convert at 3-5x the rate of traditional search
                </p>
              </div>
            </div>
          </div>

          {/* Industry selector (left) + Sources (right) */}
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mt-8">
            <div>
              <label
                htmlFor="industry-select"
                className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-1.5 block"
              >
                Your industry
              </label>
              <select
                id="industry-select"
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
            <p className="text-[11px] text-slate-500 leading-relaxed sm:text-right">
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
          </div>
        </motion.div>
      </div>
    </section>
  );
}
