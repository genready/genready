import type { JSX } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import type { Bucket } from '@shared/analyticsPeriod';
import { dayText } from '@/lib/analytics-period';
import { NUMBER_CELL } from './count-cell';

export interface Series {
  id: string;
  label: string;
  color: string;
}
type Row = { date: string } & Record<string, number | string>;

interface ColumnChartProps {
  /** What the columns count. */
  title: string;
  rows: Row[];
  series: readonly Series[];
  bucket: Bucket;
  /** False when the card has its own table of the same numbers. */
  hasTable?: boolean;
}

const dateText = (date: string, bucket: Bucket): string => {
  if (bucket === 'month') return dayText(date).replace(/^\d+ /, '');
  return bucket === 'week' ? `Week from ${dayText(date)}` : dayText(date);
};
/** Below a column: short, and without the year. */
const tickText = (date: string, bucket: Bucket): string =>
  bucket === 'month' ? dateText(date, bucket) : dayText(date).replace(/ \d+$/, '');

const Swatch = ({ color }: { color: string }) => (
  <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-sm" style={{ background: color }} />
);

function Details({
  active,
  label,
  payload = [],
  series,
  bucket,
}: TooltipProps<number, string> & Pick<ColumnChartProps, 'series' | 'bucket'>) {
  if (!active) return null;
  const valueOf = (id: string) => payload.find(({ dataKey }) => dataKey === id)?.value ?? 0;
  return (
    <div className="rounded-md border bg-white p-2 text-sm shadow-md">
      <p className="mb-1 text-slate-500">{dateText(String(label), bucket)}</p>
      {series
        .filter(({ id }) => series.length === 1 || valueOf(id) > 0)
        .map(({ id, label: name, color }) => (
          <p key={id} className="flex items-center gap-2">
            <Swatch color={color} />
            <strong className="tabular-nums">{valueOf(id)}</strong> {name}
          </p>
        ))}
      {series.every(({ id }) => valueOf(id) === 0) && series.length > 1 && <p>None</p>}
    </div>
  );
}

function Numbers({ rows, series, bucket }: Omit<ColumnChartProps, 'title' | 'hasTable'>) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-600">All numbers</summary>
      <div className="mt-2 max-h-80 overflow-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="pr-4 text-left">Date</th>
              {series.map(({ id, label }) => (
                <th key={id} className="pl-4 text-right">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((row) => (
              <tr key={row.date} className="border-t">
                <td className="whitespace-nowrap py-1 pr-4">{dateText(row.date, bucket)}</td>
                {series.map(({ id }) => (
                  <td key={id} className={NUMBER_CELL}>
                    {row[id]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** One column for each day, week or month. More than one series are parts of a column. */
export function ColumnChart({
  title,
  rows,
  series,
  bucket,
  hasTable = true,
}: ColumnChartProps): JSX.Element {
  return (
    <div className="space-y-3">
      {series.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {series.map(({ id, label, color }) => (
            <li key={id} className="flex items-center gap-2">
              <Swatch color={color} />
              {label}
            </li>
          ))}
        </ul>
      )}
      <div className="h-56" role="img" aria-label={`${title}. The table below has all numbers.`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="#e2e8f0" />
            <XAxis
              dataKey="date"
              tickFormatter={(date: string) => tickText(date, bucket)}
              tickLine={false}
              stroke="#64748b"
              fontSize={12}
              minTickGap={16}
            />
            <YAxis
              allowDecimals={false}
              width={32}
              axisLine={false}
              tickLine={false}
              stroke="#64748b"
              fontSize={12}
            />
            <Tooltip
              cursor={{ fill: '#f1f5f9' }}
              content={<Details series={series} bucket={bucket} />}
            />
            {series.map(({ id, color }) => (
              <Bar
                key={id}
                dataKey={id}
                stackId="all"
                fill={color}
                stroke={series.length > 1 ? '#fff' : undefined}
                maxBarSize={24}
                radius={series.length > 1 ? 0 : [4, 4, 0, 0]}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {hasTable && <Numbers rows={rows} series={series} bucket={bucket} />}
    </div>
  );
}
