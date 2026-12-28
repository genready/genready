/**
 * Named and cited percentages per week, with the lowest and the highest day as
 * a band, a dashed line on each day a fix was verified, and a dotted line on
 * each day the prompts changed. The x axis is time, so a line stands on its
 * own day and not on the Monday of its week.
 */
import { useState, type ReactNode } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAiVisibility } from '@/hooks/use-ai-visibility';
import { COPY, formatPct, formatRange } from '@/lib/ai-visibility';
import {
  chartEvents,
  chartRows,
  chartSummary,
  isoDayOf,
  percentTop,
  timeDomain,
  timeOf,
  type ChartEvent,
  type ChartRow,
} from '@/lib/ai-visibility-chart';
import { formatDay, formatMonth, plural } from '@/lib/search-console';
import type { AiVisibilityOverview, OverviewRange } from '@shared/aiVisibilityTypes';
import { bodyText, divider, LoadError, quietText, seriesColors, strongText } from './ui';

const RANGES: { value: OverviewRange; label: string }[] = [
  { value: '12w', label: '12 weeks' },
  { value: '6m', label: '6 months' },
  { value: 'all', label: 'All' },
];
const NAMED = 'var(--aiv-named)';
const CITED = 'var(--aiv-cited)';
const EVENT_LINES = {
  fix: { className: 'aiv-fix', stroke: 'var(--aiv-fix)', dash: '5 4' },
  prompts: { className: 'aiv-prompts', stroke: 'var(--aiv-change)', dash: '1 4' },
} as const;
const TICK = { fontSize: 12, fill: 'var(--muted-foreground)' };
/** Above this, a dot on each week hides the line. */
const MAX_DOTS = 30;

function ChartTip({ active, payload }: { active?: boolean; payload?: { payload: ChartRow }[] }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row?.week) return null;
  const { week } = row;
  const range = formatRange(week);
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg dark:border-slate-600 dark:bg-slate-900">
      <div className={`mb-1 text-xs ${quietText}`}>Week of {formatDay(week.weekStart)}</div>
      {[
        { label: range ? `Named (${range})` : 'Named', pct: week.mentionedPct, color: NAMED },
        { label: 'Cited', pct: week.citedPct, color: CITED },
      ].map(({ label, pct, color }) => (
        <div key={color} className="flex items-center gap-2">
          <span className="h-0.5 w-3 rounded" style={{ backgroundColor: color }} aria-hidden />
          <span className={bodyText}>{label}</span>
          <span className={`ml-auto pl-3 font-semibold tabular-nums ${strongText}`}>
            {formatPct(pct)}
          </span>
        </div>
      ))}
      <div className={`text-xs ${quietText}`}>{plural(week.answers, 'answer', 'answers')}</div>
      {row.events.map((e) => (
        <div key={e.text} className={`text-xs ${bodyText}`}>
          {e.text}
        </div>
      ))}
    </div>
  );
}

function RangeButtons({
  range,
  onChange,
}: {
  range: OverviewRange;
  onChange: (r: OverviewRange) => void;
}) {
  return (
    <div
      className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-900"
      role="group"
      aria-label="Range of the chart"
    >
      {RANGES.map((r) => (
        <button
          key={r.value}
          type="button"
          aria-pressed={range === r.value}
          onClick={() => onChange(r.value)}
          className="rounded-md px-2.5 py-1 text-xs max-md:min-h-11 font-medium text-slate-600 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 aria-pressed:bg-white aria-pressed:text-slate-900 aria-pressed:shadow-sm dark:text-slate-300 dark:hover:text-white dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-white"
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

function LegendItem({ children, mark }: { children: ReactNode; mark: ReactNode }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      {mark}
      {children}
    </li>
  );
}

function Legend({ events }: { events: readonly ChartEvent[] }) {
  const line = (color: string) => (
    <span className="h-0.5 w-4 rounded" style={{ backgroundColor: color }} aria-hidden />
  );
  const upright = (style: 'dashed' | 'dotted', color: string) => (
    <span
      className="h-3.5 border-l-2"
      style={{ borderColor: color, borderLeftStyle: style }}
      aria-hidden
    />
  );
  return (
    <ul className={`flex flex-wrap gap-x-4 gap-y-1 text-xs ${bodyText}`}>
      <LegendItem mark={line(NAMED)}>Named</LegendItem>
      <LegendItem
        mark={
          <span
            className="h-3 w-4 rounded-sm opacity-25"
            style={{ backgroundColor: NAMED }}
            aria-hidden
          />
        }
      >
        Lowest to highest day
      </LegendItem>
      <LegendItem mark={line(CITED)}>Cited</LegendItem>
      {events.some((e) => e.kind === 'fix') && (
        <LegendItem mark={upright('dashed', EVENT_LINES.fix.stroke)}>Fix verified</LegendItem>
      )}
      {events.some((e) => e.kind === 'prompts') && (
        <LegendItem mark={upright('dotted', EVENT_LINES.prompts.stroke)}>
          Prompts changed
        </LegendItem>
      )}
    </ul>
  );
}

/** The same numbers as text, for a screen reader and for an exact value. */
interface ChartNumbersProps {
  rows: ChartRow[];
  events: readonly ChartEvent[];
  withYear: boolean;
}

function ChartNumbers({ rows, events, withYear }: ChartNumbersProps) {
  const cell = 'whitespace-nowrap py-1.5 pl-1 text-right tabular-nums sm:pl-4';
  return (
    <details className="mt-3 text-sm">
      <summary
        className={`w-fit cursor-pointer rounded max-md:py-3.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${bodyText}`}
      >
        Show the numbers
      </summary>
      <div
        className="mt-2 max-h-72 overflow-auto"
        tabIndex={0}
        role="group"
        aria-label="Numbers of the chart"
      >
        <table className={`w-full max-w-xl ${bodyText}`}>
          <thead>
            <tr className={`text-xs ${quietText}`}>
              <th scope="col" className="whitespace-nowrap py-1 text-left font-medium">
                Week of
              </th>
              <th scope="col" className="py-1 pl-1 text-right font-medium sm:pl-4">
                Named
              </th>
              <th scope="col" className="py-1 pl-1 text-right font-medium sm:pl-4">
                Range
              </th>
              <th scope="col" className="py-1 pl-1 text-right font-medium sm:pl-4">
                Cited
              </th>
              <th scope="col" className="py-1 pl-1 text-right font-medium sm:pl-4">
                Answers
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.flatMap(({ week }) =>
              week
                ? [
                    <tr key={week.weekStart} className={`border-t ${divider}`}>
                      <th scope="row" className="whitespace-nowrap py-1.5 text-left font-normal">
                        {formatDay(week.weekStart, withYear)}
                      </th>
                      <td className={cell}>{formatPct(week.mentionedPct)}</td>
                      <td className={cell}>{formatRange(week) ?? '-'}</td>
                      <td className={cell}>{formatPct(week.citedPct)}</td>
                      <td className={cell}>{week.answers}</td>
                    </tr>,
                  ]
                : [],
            )}
          </tbody>
        </table>
        {events.length > 0 && (
          <ul className="mt-3 space-y-1">
            {events.map((e) => (
              <li key={`${e.kind}-${e.day}`}>{e.text}</li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

const isAlone = (row: ChartRow, i: number, rows: ChartRow[]): boolean =>
  row.band !== null && !rows[i - 1]?.band && !rows[i + 1]?.band;

/** What the chart draws. The prompt changes are optional: the client portal has none. */
type ChartData = Pick<AiVisibilityOverview, 'series' | 'markers'> &
  Partial<Pick<AiVisibilityOverview, 'promptChanges'>>;

function Plot({ data, range }: { data: ChartData; range: OverviewRange }) {
  const events = chartEvents({ markers: data.markers, promptChanges: data.promptChanges ?? [] });
  const rows = chartRows(data.series, events);
  const ticks = rows.map((r) => r.time);
  const top = percentTop(rows);
  const formatTick = (time: number) => {
    const day = isoDayOf(time);
    return range === 'all' && rows.length > 52 ? formatMonth(day) : formatDay(day, false);
  };
  const dot = rows.length <= MAX_DOTS ? { r: 3, strokeWidth: 0 } : false;
  return (
    <>
      <div role="img" aria-label={chartSummary(data.series, events)}>
        <ResponsiveContainer width="100%" height={240}>
          <ComposedChart
            data={rows}
            aria-hidden
            margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
          >
            <CartesianGrid stroke="var(--border)" strokeOpacity={0.6} vertical={false} />
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={timeDomain(rows, events)}
              ticks={ticks}
              tickFormatter={formatTick}
              tick={TICK}
              axisLine={{ stroke: 'var(--border)' }}
              tickLine={false}
              minTickGap={28}
            />
            <YAxis
              domain={[0, top]}
              ticks={[0, 1, 2, 3, 4].map((n) => (top / 4) * n)}
              interval={0}
              tickFormatter={(v: number) => `${v}%`}
              tick={TICK}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <Tooltip content={<ChartTip />} cursor={{ stroke: 'var(--muted-foreground)' }} />
            {/* A week alone has no band to its neighbors: its range is one upright bar. */}
            {rows.filter(isAlone).map(({ time, band }) => (
              <ReferenceLine
                key={time}
                className="aiv-range"
                segment={(band ?? []).map((y) => ({ x: time, y }))}
                stroke={NAMED}
                strokeOpacity={0.25}
                strokeWidth={8}
              />
            ))}
            {rows.length > 1 && (
              <Area
                dataKey="band"
                type="linear"
                stroke="none"
                fill={NAMED}
                fillOpacity={0.16}
                dot={false}
                activeDot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
            )}
            {events.map((e) => {
              const { className, stroke, dash } = EVENT_LINES[e.kind];
              return (
                <ReferenceLine
                  key={`${e.kind}-${e.day}`}
                  className={className}
                  x={timeOf(e.day)}
                  stroke={stroke}
                  strokeWidth={e.kind === 'fix' ? 1.5 : 2}
                  strokeLinecap={e.kind === 'fix' ? 'butt' : 'round'}
                  strokeDasharray={dash}
                />
              );
            })}
            {[
              { key: 'cited', color: CITED },
              { key: 'named', color: NAMED },
            ].map(({ key, color }) => (
              <Line
                key={key}
                dataKey={key}
                type="linear"
                stroke={color}
                strokeWidth={2}
                dot={dot && { ...dot, fill: color }}
                activeDot={{ r: 4 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2">
        <Legend events={events} />
      </div>
      <ChartNumbers rows={rows} events={events} withYear={range === 'all'} />
    </>
  );
}

interface VisibilityChartViewProps {
  data: ChartData | undefined;
  range: OverviewRange;
  onRange: (range: OverviewRange) => void;
  isPlaceholderData: boolean;
  error: unknown;
  onRetry: () => void;
}

/** The chart with its range buttons. It reads no data: the owner view and the client portal feed it. */
export function VisibilityChartView({
  data,
  range,
  onRange,
  isPlaceholderData,
  error,
  onRetry,
}: VisibilityChartViewProps) {
  let body;
  if (!data) {
    body = error ? (
      <LoadError onRetry={onRetry} />
    ) : (
      <p className={`py-10 text-center text-sm ${quietText}`}>{COPY.loading}</p>
    );
  } else if (data.series.length === 0) {
    body = <p className={`py-10 text-center text-sm ${quietText}`}>{COPY.chartEmpty}</p>;
  } else {
    body = (
      <div className={`transition-opacity ${isPlaceholderData ? 'opacity-50' : ''}`}>
        <Plot data={data} range={range} />
      </div>
    );
  }
  return (
    <div className={seriesColors}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className={`font-semibold ${strongText}`}>{COPY.chartTitle}</h3>
        <RangeButtons range={range} onChange={onRange} />
      </div>
      {body}
    </div>
  );
}

export function VisibilityChart({ domainId }: { domainId: string }) {
  const [range, setRange] = useState<OverviewRange>('12w');
  const { data, isPlaceholderData, error, refetch } = useAiVisibility(domainId, range, true);
  return (
    <VisibilityChartView
      data={data}
      range={range}
      onRange={setRange}
      isPlaceholderData={isPlaceholderData}
      error={error}
      onRetry={() => void refetch()}
    />
  );
}
