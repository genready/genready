import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Customized,
} from 'recharts';
import { LoadError } from '@/components/load-error';
import { Card, CardContent } from '@/components/ui/card';
import { useReportPath } from '@/contexts/dashboard-context';
import { getSessionId } from '@/lib/session';
import type { AnalysisReport } from '@shared/schemas/reports';

interface ScoreHistoryChartProps {
  url: string;
  currentReportId: string;
  /** PDF/print rendering: no animations or loading spinner, own page break. */
  printMode?: boolean;
}

interface HistoryDataPoint {
  date: string;
  fullDate: string;
  id: string;
  overall: number;
  content: number;
  crawlability: number;
}

const SCORE_LINES = [
  { key: 'overall', label: 'Overall', color: '#0f172a' },
  { key: 'content', label: 'Content', color: '#3b82f6' },
  { key: 'crawlability', label: 'Crawlability', color: '#f59e0b' },
];

function formatDate(dateStr: string | null | undefined): { short: string; full: string } {
  if (!dateStr) return { short: 'Unknown', full: 'Unknown' };
  const d = new Date(dateStr);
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

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string }>;
  label?: string;
  dataPoints?: HistoryDataPoint[];
}

function CustomTooltip({ active, payload, label, dataPoints }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = dataPoints?.find((d) => d.date === label);
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-lg p-3 text-sm">
      <p className="font-semibold text-slate-700 mb-2">{point?.fullDate || label}</p>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center gap-2 text-slate-600">
          <span
            className="w-2.5 h-2.5 rounded-full flex-shrink-0"
            style={{ backgroundColor: entry.color }}
          />
          <span className="w-24">{entry.name}</span>
          <span className="font-semibold text-slate-800">{entry.value}</span>
        </div>
      ))}
      <p className="text-xs text-slate-400 mt-2">Click a dot to view that report</p>
    </div>
  );
}

const LABEL_MIN_GAP = 15; // px between label baselines

interface EndLineLabelsProps {
  yAxisMap?: Record<string, any>;
  xAxisMap?: Record<string, any>;
  visibleLines: typeof SCORE_LINES;
  dataPoints: HistoryDataPoint[];
}

function EndLineLabels({ yAxisMap, xAxisMap, visibleLines, dataPoints }: EndLineLabelsProps) {
  if (!yAxisMap || !xAxisMap || !dataPoints.length) return null;

  const yAxis = Object.values(yAxisMap)[0] as any;
  const xAxis = Object.values(xAxisMap)[0] as any;
  if (!yAxis?.scale || !xAxis) return null;

  const lastPoint = dataPoints[dataPoints.length - 1];
  const rightX = xAxis.x + xAxis.width + 10;

  // Compute natural Y for each visible line using the real Recharts scale
  const entries = visibleLines
    .map(({ key, label, color }) => {
      const value = (lastPoint[key as keyof HistoryDataPoint] as number) ?? 0;
      const naturalY = yAxis.scale(value);
      return { key, label, color, naturalY, adjustedY: naturalY };
    })
    .sort((a, b) => a.naturalY - b.naturalY); // top → bottom (lower Y = higher on screen)

  // Push overlapping labels downward
  for (let i = 1; i < entries.length; i++) {
    const gap = entries[i].adjustedY - entries[i - 1].adjustedY;
    if (gap < LABEL_MIN_GAP) {
      entries[i].adjustedY = entries[i - 1].adjustedY + LABEL_MIN_GAP;
    }
  }

  return (
    <g>
      {entries.map(({ key, label, color, naturalY, adjustedY }) => {
        const hasOffset = Math.abs(adjustedY - naturalY) > 1;
        return (
          <g key={key}>
            {/* Subtle leader line when label is nudged away from the data point */}
            {hasOffset && (
              <line
                x1={rightX - 4}
                y1={naturalY}
                x2={rightX - 4}
                y2={adjustedY}
                stroke={color}
                strokeWidth={1}
                strokeOpacity={0.35}
                strokeDasharray="2 2"
              />
            )}
            <text
              x={rightX}
              y={adjustedY + 4}
              fill={color}
              fontSize={11}
              fontWeight={600}
              style={{ pointerEvents: 'none', userSelect: 'none' }}
            >
              {label}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export function ScoreHistoryChart({
  url,
  currentReportId,
  printMode = false,
}: ScoreHistoryChartProps) {
  const [, setLocation] = useLocation();
  const reportPath = useReportPath();
  const [hiddenLines, setHiddenLines] = useState<Set<string>>(new Set());

  const {
    data: reports,
    isLoading,
    refetch,
  } = useQuery<AnalysisReport[]>({
    queryKey: ['/api/history', url],
    queryFn: async () => {
      const res = await fetch(`/api/history?url=${encodeURIComponent(url)}`, {
        credentials: 'include',
        headers: { 'X-Session-Id': getSessionId() },
      });
      if (!res.ok) throw new Error('Failed to fetch history');
      return res.json();
    },
    staleTime: 30_000,
  });

  if (isLoading) {
    // Never print a spinner - in print mode the section simply appears once
    // the data lands (the PDF renderer waits for network idle).
    if (printMode) return null;
    return (
      <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden">
        <CardContent className="p-8 md:p-10 flex items-center justify-center h-40">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500" />
        </CardContent>
      </Card>
    );
  }

  if (!reports) {
    if (printMode) return null;
    return (
      <LoadError onRetry={() => void refetch()}>
        We could not load the score history of this page.
      </LoadError>
    );
  }

  // Only the scans of this reader, and a free plan has no old ones: say nothing about other people.
  if (reports.length < 2) {
    if (printMode) return null;
    return (
      <Card className="border-0 shadow-lg shadow-slate-200/50">
        <CardContent className="p-8 md:p-10">
          <p className="font-semibold text-slate-900">No history yet</p>
          <p className="mt-1 text-sm text-slate-600">
            {reports.length === 0
              ? 'You have no page scans of this address in your history.'
              : 'You have one page scan of this address. The chart starts with the second one.'}
          </p>
        </CardContent>
      </Card>
    );
  }

  const dataPoints: HistoryDataPoint[] = reports.map((r) => {
    const scores = (r.finalScores as any) || {};
    const { short, full } = formatDate(r.createdAt as unknown as string);
    return {
      date: short,
      fullDate: full,
      id: r.id,
      overall: Math.round(scores.overall ?? scores.overall_score ?? 0),
      content: Math.round(scores.content_score ?? 0),
      crawlability: Math.round(scores.crawlability_score ?? 0),
    };
  });

  const handleNavigate = (id: string) => {
    if (id !== currentReportId) {
      setLocation(reportPath(id));
    }
  };

  const toggleLine = (key: string) => {
    setHiddenLines((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const hostLabel = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  })();

  return (
    <Card
      className={`mb-10 border-0 rounded-xl overflow-hidden ${
        printMode ? 'shadow-none border border-slate-200' : 'shadow-lg shadow-slate-200/50'
      }`}
      style={printMode ? { pageBreakBefore: 'always', breakBefore: 'page' } : undefined}
    >
      <CardContent className="p-8 md:p-10">
        <div className="mb-6">
          <h3 className="text-xl font-semibold text-slate-900">Score History</h3>
          <p className="text-sm text-slate-500 mt-0.5">
            {hostLabel}, {reports.length} page scans
          </p>
        </div>

        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={dataPoints} margin={{ top: 8, right: 88, left: -8, bottom: 0 }}>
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
            <Tooltip content={<CustomTooltip dataPoints={dataPoints} />} />
            {SCORE_LINES.filter(({ key }) => !hiddenLines.has(key)).map(({ key, label, color }) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                name={label}
                stroke={color}
                strokeWidth={2}
                animationDuration={200}
                isAnimationActive={!printMode}
                dot={(props: any) => {
                  const { cx, cy, payload, index } = props;
                  if (cx == null || cy == null || !payload)
                    return <g key={`dot-${key}-${index}`} />;
                  const isCurrent = payload.id === currentReportId;
                  const r = isCurrent ? 7 : 4;
                  return (
                    <circle
                      key={`dot-${key}-${index}`}
                      cx={cx}
                      cy={cy}
                      r={r}
                      fill={isCurrent ? '#fff' : color}
                      stroke={color}
                      strokeWidth={isCurrent ? 3 : 1.5}
                      style={{ cursor: 'pointer' }}
                      onClick={() => handleNavigate(payload.id)}
                    />
                  );
                }}
                activeDot={false}
              />
            ))}
            <Customized
              component={(props: any) => (
                <EndLineLabels
                  yAxisMap={props.yAxisMap}
                  xAxisMap={props.xAxisMap}
                  visibleLines={SCORE_LINES.filter(({ key }) => !hiddenLines.has(key))}
                  dataPoints={dataPoints}
                />
              )}
            />
          </LineChart>
        </ResponsiveContainer>

        <div className="flex flex-wrap gap-2 mt-5">
          {SCORE_LINES.map(({ key, label, color }) => {
            const isHidden = hiddenLines.has(key);
            return (
              <button
                key={key}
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
