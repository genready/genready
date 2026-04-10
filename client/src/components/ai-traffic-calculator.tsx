import { useState, useMemo } from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Customized,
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
  { label: 'Other', rate: 0.4 },
  { label: 'Travel & Hospitality', rate: 0.35 },
  { label: 'Real Estate', rate: 0.3 },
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

// ── Inline area labels (rendered via Recharts Customized) ───────────────────

function AreaLabels(props: any) {
  const { formattedGraphicalItems } = props;
  if (!formattedGraphicalItems || formattedGraphicalItems.length < 2) return null;

  const trafficArea = formattedGraphicalItems[0];
  const missedArea = formattedGraphicalItems[1];

  const trafficPoints = trafficArea?.props?.points;
  const missedPoints = missedArea?.props?.points;

  if (!trafficPoints?.length || !missedPoints?.length) return null;

  // Place "Your search traffic" label in the middle of the blue area
  const midIdx = Math.floor(trafficPoints.length / 2);
  const trafficMidPoint = trafficPoints[midIdx];
  // Y position: halfway between bottom of chart and top of traffic area
  const trafficLabelY = trafficMidPoint
    ? trafficMidPoint.y + (trafficPoints[0]?.y !== undefined ? 30 : 0)
    : 0;

  // Place "Missed AI traffic" label in the middle of the amber area
  const missedMidPoint = missedPoints[midIdx];
  const trafficAtMid = trafficPoints[midIdx];
  // Y position: halfway between traffic top and missed top
  const missedLabelY =
    missedMidPoint && trafficAtMid ? missedMidPoint.y + (trafficAtMid.y - missedMidPoint.y) / 2 : 0;

  return (
    <g>
      {trafficMidPoint && trafficLabelY > 0 && (
        <text
          x={trafficMidPoint.x}
          y={trafficLabelY}
          textAnchor="middle"
          fill="#3b82f6"
          fontSize={12}
          fontWeight={600}
          opacity={0.7}
        >
          Your search traffic
        </text>
      )}
      {missedMidPoint && missedLabelY > 0 && (
        <text
          x={missedMidPoint.x}
          y={missedLabelY}
          textAnchor="middle"
          fill="#b45309"
          fontSize={12}
          fontWeight={600}
          opacity={0.8}
        >
          Missed AI traffic
        </text>
      )}
    </g>
  );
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
  const chartData = useMemo(
    () => generateChartData(traffic, industry.rate),
    [traffic, industry.rate],
  );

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
          {/* Header + headline number */}
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
            <h2 className="text-xl md:text-2xl font-bold text-slate-900">
              How much AI search traffic are you missing?
            </h2>
            <div className="text-right sm:text-right shrink-0">
              <p className="text-3xl md:text-4xl font-bold text-amber-600">
                ~{formatNumber(missedNow)}
              </p>
              <p className="text-sm text-slate-500">visits/month you could be getting</p>
            </div>
          </div>

          {/* Controls row */}
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-4 sm:gap-6 items-start mb-8">
            {/* Industry dropdown */}
            <div className="sm:w-56">
              <label className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-1.5 block">
                Your industry
              </label>
              <select
                value={industryIndex}
                onChange={(e) => setIndustryIndex(Number(e.target.value))}
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              >
                {INDUSTRIES.map((ind, i) => (
                  <option key={ind.label} value={i}>
                    {ind.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Traffic slider */}
            <div>
              <label className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-1.5 block">
                Monthly search visits
              </label>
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
                {/* Value label positioned under the thumb */}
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
              <div className="flex justify-between text-xs font-medium text-slate-500 mt-5">
                <span>1K</span>
                <span>500K</span>
              </div>
            </div>
          </div>

          {/* Full-width chart */}
          <div className="w-full">
            <ResponsiveContainer width="100%" height={380}>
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
                  fill="#93c5fd"
                  strokeWidth={2}
                  animationDuration={300}
                  name="traffic"
                />
                <Area
                  type="monotone"
                  dataKey="missed"
                  stackId="1"
                  stroke="#d97706"
                  fill="#fbbf24"
                  fillOpacity={0.5}
                  strokeWidth={2}
                  animationDuration={300}
                  name="missed"
                />
                <Customized component={AreaLabels} />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Bottom row: math + CTA + sources */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mt-6">
            <div className="space-y-1">
              <p className="text-xs text-slate-500 leading-relaxed">
                {Math.round(industry.rate * 100)}% of {industry.label.toLowerCase()} queries trigger
                AI answers. Optimized sites recover 35% more clicks.
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                AI search visitors convert at 3-5x the rate of traditional search.
              </p>
              <p className="text-[10px] text-slate-400 leading-relaxed">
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
