/**
 * Overall / content / crawlability across a domain's recent completed runs.
 *
 * The domain counterpart to ScoreHistoryChart, which plots the same three
 * series for a single URL's past reports. Same palette, same axis treatment,
 * same toggle chips, so moving between the two reports feels continuous.
 */
import { useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Card, CardContent } from '@/components/ui/card';
import { useDomainScoreHistory } from '../hooks/use-domains';

interface DomainScoreHistoryChartProps {
  domainId: string;
  hostname: string;
  /** Re-fetch marker: the current run's completedAt. */
  watermark?: string | null;
  /** A reader of a shared report: no card while it loads. */
  readOnly?: boolean;
}

const SCORE_LINES = [
  { key: 'overall', label: 'Overall', color: '#0f172a' },
  { key: 'content', label: 'Content', color: '#3b82f6' },
  { key: 'crawlability', label: 'Crawlability', color: '#f59e0b' },
];

interface RunPoint {
  date: string;
  fullDate: string;
  overall: number | null;
  content: number | null;
  crawlability: number | null;
}

function formatDate(iso: string | null): { short: string; full: string } {
  if (!iso) return { short: 'Unknown', full: 'Unknown' };
  const d = new Date(iso);
  return {
    short: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    full: d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

function ChartTooltip({
  active,
  payload,
  dataPoints,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string }>;
  label?: string;
  dataPoints: RunPoint[];
}) {
  if (!active || !payload?.length) return null;
  const point = dataPoints.find((p) => p.date === label);
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-lg">
      <div className="text-xs font-medium text-slate-500 mb-1">{point?.fullDate ?? label}</div>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center gap-2 text-sm">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: entry.color }}
            aria-hidden
          />
          <span className="text-slate-600">{entry.name}</span>
          <span className="ml-auto font-semibold text-slate-900">{entry.value}</span>
        </div>
      ))}
    </div>
  );
}

export function DomainScoreHistoryChart({
  domainId,
  hostname,
  watermark,
  readOnly,
}: DomainScoreHistoryChartProps) {
  const { data, isLoading } = useDomainScoreHistory(domainId, watermark);
  const [hiddenLines, setHiddenLines] = useState<Set<string>>(new Set());

  if (isLoading && !readOnly) {
    return (
      <Card className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden">
        <CardContent className="p-8 md:p-10 flex items-center justify-center h-40">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500" />
        </CardContent>
      </Card>
    );
  }

  const series = data?.series ?? [];
  // One run is a point, not a trend - the delta card already states the
  // current numbers, so a single-point chart would only add noise.
  if (series.length < 2) return null;

  const dataPoints: RunPoint[] = series.map((run) => {
    const { short, full } = formatDate(run.completedAt);
    return {
      date: short,
      fullDate: full,
      overall: run.overall === null ? null : Math.round(run.overall),
      content: run.content === null ? null : Math.round(run.content),
      crawlability: run.crawlability === null ? null : Math.round(run.crawlability),
    };
  });

  const toggleLine = (key: string) => {
    setHiddenLines((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <Card className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden">
      <CardContent className="p-8 md:p-10">
        <div className="mb-6">
          <h3 className="text-xl font-semibold text-slate-900">Score History</h3>
          <p className="text-sm text-slate-500 mt-0.5">
            {hostname} - {series.length} site scans
          </p>
        </div>

        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={dataPoints} margin={{ top: 8, right: 24, left: -8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 14, fill: '#94a3b8' }}
              axisLine={{ stroke: '#e2e8f0' }}
              tickLine={false}
            />
            <YAxis
              domain={[0, 100]}
              tick={{ fontSize: 14, fill: '#94a3b8' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip content={<ChartTooltip dataPoints={dataPoints} />} />
            {SCORE_LINES.filter(({ key }) => !hiddenLines.has(key)).map(({ key, label, color }) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                name={label}
                stroke={color}
                strokeWidth={2}
                animationDuration={200}
                connectNulls
                dot={{ r: 4, fill: color, stroke: color, strokeWidth: 1.5 }}
                activeDot={{ r: 6 }}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>

        <div className="flex flex-wrap gap-2 mt-5">
          {SCORE_LINES.map(({ key, label, color }) => {
            const isHidden = hiddenLines.has(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() => toggleLine(key)}
                aria-pressed={!isHidden}
                className={`flex items-center gap-1.5 px-3 py-1.5 max-md:min-h-11 rounded-full text-xs font-medium border transition-all ${
                  isHidden
                    ? 'border-slate-200 bg-white text-slate-500 line-through'
                    : 'border-slate-300 bg-white text-slate-800'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: isHidden ? '#cbd5e1' : color }}
                />
                {label}
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
