/**
 * The daily Google numbers of a domain (paid plans): AI clicks, web clicks
 * and AI impressions (right axis), with one dashed line on each day a fix
 * was verified. Clicking such a day, on the chart or in the list under it,
 * opens the before and after of that day's fixes.
 *
 * The server sends only the markers inside the series, so every marker has
 * a day on the x axis.
 */
import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { isPlanRequired, useSearchConsoleDaily } from '@/hooks/use-search-console';
import {
  COPY,
  formatCount,
  formatDay,
  formatMonth,
  plural,
  propertyNote,
} from '@/lib/search-console';
import type { FixMarker, SeriesRange, SeriesRow } from '@shared/searchConsoleTypes';
import { FixImpactDialog } from './fix-impact-dialog';
import { SearchConsoleUpgradeCard } from './search-console-upgrade-card';

const RANGES: { value: SeriesRange; label: string; span: string }[] = [
  { value: '28d', label: '28 days', span: 'Last 28 days' },
  { value: '3m', label: '3 months', span: 'Last 3 months' },
  { value: '16m', label: '16 months', span: 'Last 16 months' },
];

// The Search Console colors: clicks blue, impressions purple, CTR teal and
// position orange. Web clicks take the teal and the fix markers the orange,
// so that each line has a color of its own. The blue and the teal are the
// darker Google shades, so the white text on a metric card has a 4.5:1
// contrast.
const IMPRESSIONS_COLOR = '#5e35b1';
const LINES = [
  { key: 'aiClicks', label: 'AI clicks', color: '#1a73e8', axis: 'left' },
  { key: 'webClicks', label: 'Web clicks', color: '#00796b', axis: 'left' },
  { key: 'aiImpressions', label: 'AI impressions', color: IMPRESSIONS_COLOR, axis: 'right' },
] as const;
type LineKey = (typeof LINES)[number]['key'];
const ALL_LINES: ReadonlySet<LineKey> = new Set(LINES.map((l) => l.key));

const DRAW_ORDER = [...LINES].reverse();
const LEGEND_INDEX = new Map<string, number>(LINES.map((l, i) => [l.key, i]));

const MARKER_COLOR = '#e8710a';
const TICK = { fontSize: 12, fill: '#94a3b8' };
// The right axis has the color of its line, so the scale is easy to match.
const RIGHT_TICK = { ...TICK, fill: IMPRESSIONS_COLOR };

// A null AI day is unknown: it is left out of the sums, not counted as 0.
function sumOf(series: SeriesRow[], key: LineKey): number {
  return series.reduce((s, r) => s + (r[key] ?? 0), 0);
}

function summaryLabel(span: string, series: SeriesRow[], markers: FixMarker[]): string {
  const sum = (k: LineKey) => sumOf(series, k);
  const noAi = series.filter((r) => r.aiImpressions === null).length;
  const gap = noAi ? ` No AI data for ${plural(noAi, 'day', 'days')}.` : '';
  const fixes = markers.length
    ? ` Fixes verified on ${plural(markers.length, 'day', 'days')}.`
    : '';
  return (
    `${span}: ${formatCount(sum('aiImpressions'))} Google AI impressions, ` +
    `${formatCount(sum('aiClicks'))} AI clicks, ${formatCount(sum('webClicks'))} web clicks.${gap}${fixes}`
  );
}

interface TipProps {
  active?: boolean;
  label?: string;
  payload?: { dataKey: string; value: number | null; color: string; name: string }[];
  markers: Map<string, FixMarker>;
}

function ChartTip({ active, label, payload, markers }: TipProps) {
  if (!active || !payload?.length || !label) return null;
  const marker = markers.get(label);
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg">
      <div className="mb-1 text-xs font-medium text-slate-500">{formatDay(label)}</div>
      {[...payload]
        .sort((a, b) => (LEGEND_INDEX.get(a.dataKey) ?? 0) - (LEGEND_INDEX.get(b.dataKey) ?? 0))
        .map((p) => (
          <div key={p.dataKey} className="flex items-center gap-2">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: p.color }}
              aria-hidden
            />
            <span className="text-slate-600">{p.name}</span>
            <span className="ml-auto pl-3 font-semibold tabular-nums text-slate-900">
              {p.value === null || p.value === undefined ? 'No data' : formatCount(p.value)}
            </span>
          </div>
        ))}
      {marker && (
        <div className="mt-1 border-t border-slate-100 pt-1 text-xs font-medium text-orange-700">
          {plural(marker.fixes.length, 'fix', 'fixes')} verified. Click to compare.
        </div>
      )}
    </div>
  );
}

function RangeButtons({
  range,
  onChange,
}: {
  range: SeriesRange;
  onChange: (r: SeriesRange) => void;
}) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="group" aria-label="Date range">
      {RANGES.map((r) => (
        <button
          key={r.value}
          type="button"
          aria-pressed={range === r.value}
          onClick={() => onChange(r.value)}
          className="rounded-md px-2.5 py-1 text-xs max-md:min-h-11 font-medium text-slate-600 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 aria-pressed:bg-white aria-pressed:text-slate-900 aria-pressed:shadow-sm"
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

/**
 * One card per line, as in Search Console: the card shows the range total,
 * and a click shows or hides the line. The last shown line stays on.
 */
function MetricCards({
  series,
  shown,
  onToggle,
}: {
  series: SeriesRow[];
  shown: ReadonlySet<LineKey>;
  onToggle: (key: LineKey) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Lines on the chart">
      {LINES.map((l) => {
        const on = shown.has(l.key);
        return (
          <button
            key={l.key}
            type="button"
            data-testid="gsc-metric"
            aria-pressed={on}
            disabled={on && shown.size === 1}
            onClick={() => onToggle(l.key)}
            style={on ? { backgroundColor: l.color, borderColor: l.color } : undefined}
            className={`flex min-w-[8.5rem] flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-default ${
              on ? 'text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <span
                className={`flex h-3.5 w-3.5 items-center justify-center rounded-sm border ${
                  on ? 'border-white/80' : 'border-slate-300'
                }`}
                aria-hidden
              >
                {on && <Check className="h-3 w-3" strokeWidth={3} />}
              </span>
              {l.label}
            </span>
            {/* The space keeps the label and the number apart for a screen reader. */}{' '}
            <span className="text-xl font-semibold tabular-nums">
              {series.length ? formatCount(sumOf(series, l.key)) : '-'}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function AiTrendChart({ domainId }: { domainId: string }) {
  const [range, setRange] = useState<SeriesRange>('28d');
  const [openMarker, setOpenMarker] = useState<FixMarker | null>(null);
  const [shown, setShown] = useState<ReadonlySet<LineKey>>(ALL_LINES);
  const toggle = (key: LineKey) =>
    setShown((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next.size ? next : prev;
    });
  const { data, error, isLoading, isPlaceholderData } = useSearchConsoleDaily(domainId, range);
  const markers = useMemo(() => data?.markers ?? [], [data]);
  const byDate = useMemo(() => new Map(markers.map((m) => [m.date, m])), [markers]);

  if (isPlanRequired(error)) return <SearchConsoleUpgradeCard domainId={domainId} />;

  const span = RANGES.find((r) => r.value === range)?.span ?? '';
  const series = data?.series ?? [];
  let body;
  if (isLoading) {
    body = <p className="py-10 text-center text-sm text-slate-500">Loading the daily numbers...</p>;
  } else if (error || data?.status === 'error') {
    body = <p className="py-10 text-center text-sm text-slate-500">{COPY.loadError}</p>;
  } else if (series.length === 0) {
    body = <p className="py-10 text-center text-sm text-slate-500">{COPY.noData}</p>;
  } else {
    body = (
      <div
        role="img"
        aria-label={summaryLabel(span, series, markers)}
        className={`transition-opacity ${isPlaceholderData ? 'opacity-50' : ''}`}
      >
        <ResponsiveContainer width="100%" height={260}>
          <LineChart
            data={series}
            aria-hidden
            margin={{ top: 8, right: 0, left: -12, bottom: 0 }}
            onClick={(state) => {
              const m = state?.activeLabel ? byDate.get(String(state.activeLabel)) : undefined;
              if (m) setOpenMarker(m);
            }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={(d: string) =>
                range === '16m' ? formatMonth(d) : formatDay(d, false)
              }
              tick={TICK}
              axisLine={{ stroke: '#e2e8f0' }}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              yAxisId="left"
              hide={!shown.has('aiClicks') && !shown.has('webClicks')}
              tick={TICK}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              hide={!shown.has('aiImpressions')}
              tick={RIGHT_TICK}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <Tooltip content={<ChartTip markers={byDate} />} cursor={{ stroke: '#cbd5e1' }} />
            {markers.map((m) => (
              <ReferenceLine
                key={m.date}
                x={m.date}
                yAxisId="left"
                stroke={MARKER_COLOR}
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
            ))}
            {/* Drawn in reverse, so AI clicks, the main line, is on top. */}
            {DRAW_ORDER.filter((l) => shown.has(l.key)).map((l) => (
              <Line
                key={l.key}
                yAxisId={l.axis}
                // Straight segments, as in Search Console: a smooth curve shows
                // values between days that do not exist.
                type="linear"
                dataKey={l.key}
                name={l.label}
                stroke={l.color}
                strokeWidth={l.key === 'aiClicks' ? 2.5 : 2}
                dot={false}
                // A null AI day is a gap in the line, never a drop to 0.
                connectNulls={false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <MetricCards series={isLoading ? [] : series} shown={shown} onToggle={toggle} />
        <RangeButtons range={range} onChange={setRange} />
      </div>
      {body}
      {data?.status === 'ok' &&
        propertyNote(
          { property: data.property, aiScopeWholeProperty: data.aiScopeWholeProperty },
          '',
        ).map((n) => (
          <p key={n} className="mt-2 text-xs text-slate-500">
            {n}
          </p>
        ))}
      {markers.length > 0 && !isLoading && (
        <div className="mt-3">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <span
              className="h-3 border-l-2 border-dashed"
              style={{ borderColor: MARKER_COLOR }}
              aria-hidden
            />
            Fixes verified in this range (dashed lines on the chart)
          </h3>
          <ul className="mt-1.5 flex flex-wrap gap-2">
            {markers.map((m) => (
              <li key={m.date}>
                <button
                  type="button"
                  data-testid="gsc-marker"
                  onClick={() => setOpenMarker(m)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-2.5 py-1 max-md:min-h-11 text-xs font-medium text-orange-900 transition-colors hover:border-orange-300 hover:bg-orange-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {formatDay(m.date)}: {plural(m.fixes.length, 'fix', 'fixes')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <FixImpactDialog
        domainId={domainId}
        marker={openMarker}
        onOpenChange={(open) => !open && setOpenMarker(null)}
      />
    </div>
  );
}
