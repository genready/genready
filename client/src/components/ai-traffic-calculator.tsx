import { useState, useMemo } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { motion } from 'framer-motion';

// ── Data constants ──────────────────────────────────────────────────────────

const INDUSTRIES = [
  { label: 'Health & Wellness', rate: 0.88 },
  { label: 'Education & Training', rate: 0.83 },
  { label: 'Technology / SaaS', rate: 0.82 },
  { label: 'Insurance', rate: 0.63 },
  { label: 'Marketing & SEO', rate: 0.55 },
  { label: 'E-commerce / Retail', rate: 0.45 },
  { label: 'Other', rate: 0.40 },
  { label: 'Travel & Hospitality', rate: 0.35 },
  { label: 'Real Estate', rate: 0.30 },
  { label: 'Food & Restaurant', rate: 0.25 },
  { label: 'Finance', rate: 0.21 },
  { label: 'Local Services', rate: 0.15 },
] as const;

const SLIDER_STEPS = [1000, 2000, 5000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000];
const DEFAULT_SLIDER_INDEX = 3; // 10K
const DEFAULT_INDUSTRY_INDEX = 2; // Technology / SaaS

const CTR_DROP = 0.61; // Organic CTR drop when AI answers appear (Seer Interactive)
const CITATION_BOOST = 0.35; // Extra clicks for cited vs non-cited sites (BrightEdge)
const MONTHLY_RATE_GROWTH = 0.015; // 1.5pp per month
const RATE_CAP = 0.95;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ── Helpers ─────────────────────────────────────────────────────────────────

function calcMissedTraffic(traffic: number, rate: number): number {
  return traffic * rate * CTR_DROP * CITATION_BOOST;
}

function roundEstimate(n: number): number {
  if (n >= 10_000) return Math.round(n / 1000) * 1000;
  if (n >= 1000) return Math.round(n / 100) * 100;
  return Math.round(n / 10) * 10;
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

function generateChartData(traffic: number, baseRate: number) {
  return MONTHS.map((month, i) => {
    const rate = Math.min(RATE_CAP, baseRate + i * MONTHLY_RATE_GROWTH);
    const missed = calcMissedTraffic(traffic, rate);
    return { month, traffic, missed: Math.round(missed) };
  });
}

// ── Component ───────────────────────────────────────────────────────────────

const isPrerendered =
  typeof document !== 'undefined' && !!document.querySelector('meta[name="x-prerendered"]');

export function AiTrafficCalculator() {
  const [sliderIndex, setSliderIndex] = useState(DEFAULT_SLIDER_INDEX);
  const [industryIndex, setIndustryIndex] = useState(DEFAULT_INDUSTRY_INDEX);

  const traffic = SLIDER_STEPS[sliderIndex];
  const industry = INDUSTRIES[industryIndex];
  const missedNow = roundEstimate(calcMissedTraffic(traffic, industry.rate));
  const chartData = useMemo(() => generateChartData(traffic, industry.rate), [traffic, industry.rate]);

  const handleScanClick = () => {
    const heroForm = document.getElementById('hero-scan-form');
    if (heroForm) {
      heroForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => {
        const input = heroForm.querySelector<HTMLInputElement>('input[type="text"], input[type="url"]');
        input?.focus();
      }, 600);
    }
  };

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
          <div className="flex flex-col md:flex-row gap-8 md:gap-12">
            {/* Chart -- left on desktop, below on mobile */}
            <div className="order-2 md:order-1 md:w-[60%]">
              <ResponsiveContainer width="100%" height={280}>
                <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 12, fill: '#94a3b8' }}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#94a3b8' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) =>
                      v >= 1000 ? `${Math.round(v / 1000)}K` : String(v)
                    }
                  />
                  <Tooltip
                    formatter={(value: number, name: string) => [
                      formatNumber(value),
                      name === 'traffic' ? 'Your search traffic' : 'Missed AI traffic',
                    ]}
                    labelFormatter={(label: string) => `${label} 2026`}
                    contentStyle={{
                      fontSize: 12,
                      borderRadius: 8,
                      border: '1px solid #e2e8f0',
                      boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="traffic"
                    stackId="1"
                    stroke="#3b82f6"
                    fill="#dbeafe"
                    strokeWidth={2}
                    animationDuration={300}
                    name="traffic"
                  />
                  <Area
                    type="monotone"
                    dataKey="missed"
                    stackId="1"
                    stroke="#f59e0b"
                    fill="#fef3c7"
                    strokeWidth={2}
                    animationDuration={300}
                    name="missed"
                  />
                </AreaChart>
              </ResponsiveContainer>
              {/* Inline legend */}
              <div className="flex items-center justify-center gap-6 mt-2">
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <span className="w-3 h-3 rounded-sm bg-blue-200 border border-blue-400" />
                  Your search traffic
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <span className="w-3 h-3 rounded-sm bg-amber-100 border border-amber-400" />
                  Missed AI traffic
                </div>
              </div>
            </div>

            {/* Controls -- right on desktop, top on mobile */}
            <div className="order-1 md:order-2 md:w-[40%] flex flex-col">
              <h2 className="text-xl md:text-2xl font-bold text-slate-900 mb-6">
                How much AI search traffic are you missing?
              </h2>

              {/* Industry dropdown */}
              <label className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-1.5">
                Your industry
              </label>
              <select
                value={industryIndex}
                onChange={(e) => setIndustryIndex(Number(e.target.value))}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 mb-5"
              >
                {INDUSTRIES.map((ind, i) => (
                  <option key={ind.label} value={i}>
                    {ind.label}
                  </option>
                ))}
              </select>

              {/* Traffic slider */}
              <label className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-1.5">
                Monthly search visits
              </label>
              <input
                type="range"
                min={0}
                max={SLIDER_STEPS.length - 1}
                step={1}
                value={sliderIndex}
                onChange={(e) => setSliderIndex(Number(e.target.value))}
                className="w-full accent-blue-600 mb-1"
              />
              <div className="flex justify-between text-[11px] text-slate-400 mb-6">
                <span>1K</span>
                <span className="font-medium text-slate-600">{formatNumber(traffic)}</span>
                <span>500K</span>
              </div>

              {/* Headline number */}
              <div className="mb-4">
                <p className="text-3xl md:text-4xl font-bold text-amber-600">
                  ~{formatNumber(missedNow)}
                </p>
                <p className="text-sm text-slate-500 mt-0.5">visits/month you could be getting</p>
              </div>

              {/* Math explanation */}
              <p className="text-xs text-slate-500 leading-relaxed mb-1">
                {Math.round(industry.rate * 100)}% of {industry.label.toLowerCase()} queries trigger
                AI answers. Optimized sites recover 35% more clicks.
              </p>
              <p className="text-xs text-slate-400 leading-relaxed mb-5">
                AI search visitors convert at 3-5x the rate of traditional search.
              </p>

              {/* CTA */}
              <button
                onClick={handleScanClick}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 px-5 rounded-lg transition-colors text-sm"
              >
                Scan your site free
              </button>

              {/* Source citation */}
              <p className="text-[10px] text-slate-400 mt-3 leading-relaxed">
                Based on{' '}
                <a
                  href="https://www.brightedge.com/resources/weekly-ai-search-insights/ai-overviews-healthcare-insights-for-finance"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-slate-500"
                >
                  BrightEdge
                </a>{' '}
                and{' '}
                <a
                  href="https://www.seerinteractive.com/insights/aio-impact-on-google-ctr-september-2025-update"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-slate-500"
                >
                  Seer Interactive
                </a>{' '}
                research
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
