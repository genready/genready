/**
 * Issue trends, rewritten for people who do not read matrices.
 *
 * The old version led with a metric-by-run table: every metric, every run,
 * deltas as small annotations in each cell. It answered "what is the exact
 * number for X on run 3" - a question almost nobody asks - and buried the two
 * that people actually have: is this getting better, and what changed.
 *
 * So the order is now verdict, then shape, then the movers, and the full
 * table last behind a disclosure for anyone who wants the raw grid.
 *
 * The extrapolated/measured regime guard is preserved throughout. A
 * section-scoped run reports a point estimate; a targeted or legacy run
 * reports an exact count. Differencing one against the other is meaningless,
 * so those comparisons are suppressed and said out loud in plain words rather
 * than rendered as a confident number.
 */
import { useMemo, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown, ChevronRight, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { useIssuesTrend } from '../hooks/use-domains';
import { describeTrendDelta } from '../lib/trend-delta';

interface Props {
  domainId: string;
  watermark?: string | null;
  /** A reader of a shared report: nothing without a trend, and no words for the owner. */
  readOnly?: boolean;
}

function formatDate(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface Mover {
  metric: string;
  from: number;
  to: number;
  diff: number;
}

/** Metrics that moved between the last two runs, worst regression first. */
function computeMovers(
  prev: { byMetric: Record<string, number>; extrapolated: boolean } | undefined,
  current: { byMetric: Record<string, number>; extrapolated: boolean },
): { comparable: boolean; fixed: Mover[]; worsened: Mover[] } {
  if (!prev || prev.extrapolated !== current.extrapolated) {
    return { comparable: false, fixed: [], worsened: [] };
  }
  const metrics = new Set([...Object.keys(prev.byMetric), ...Object.keys(current.byMetric)]);
  const fixed: Mover[] = [];
  const worsened: Mover[] = [];
  for (const metric of Array.from(metrics)) {
    const from = prev.byMetric[metric] ?? 0;
    const to = current.byMetric[metric] ?? 0;
    const diff = to - from;
    if (diff < 0) fixed.push({ metric, from, to, diff });
    else if (diff > 0) worsened.push({ metric, from, to, diff });
  }
  fixed.sort((a, b) => a.diff - b.diff);
  worsened.sort((a, b) => b.diff - a.diff);
  return { comparable: true, fixed, worsened };
}

function MoverRow({ mover, tone }: { mover: Mover; tone: 'good' | 'bad' }) {
  const good = tone === 'good';
  return (
    <li className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-sm text-slate-700 min-w-0 truncate">{mover.metric}</span>
      <span
        className={`text-sm font-medium whitespace-nowrap ${
          good ? 'text-emerald-700' : 'text-red-700'
        }`}
      >
        {good ? `${Math.abs(mover.diff)} fixed` : `${mover.diff} new`}
        <span className="text-slate-600 font-normal">
          {' '}
          ({mover.from} to {mover.to})
        </span>
      </span>
    </li>
  );
}

export function DomainIssuesTrend({ domainId, watermark, readOnly }: Props) {
  const { data, isLoading } = useIssuesTrend(domainId, watermark);
  const [showTable, setShowTable] = useState(false);
  const series = useMemo(() => data?.series ?? [], [data]);

  const allMetrics = useMemo(() => {
    const set = new Set<string>();
    for (const point of series) {
      for (const metric of Object.keys(point.byMetric)) set.add(metric);
    }
    return Array.from(set).sort();
  }, [series]);

  const latest = series[series.length - 1];
  const previous = series[series.length - 2];
  const movers = useMemo(
    () =>
      latest ? computeMovers(previous, latest) : { comparable: false, fixed: [], worsened: [] },
    [previous, latest],
  );

  if (readOnly && series.length < 2) return null;

  if (isLoading) {
    return <div className="text-sm text-slate-500 py-4">Loading trends...</div>;
  }

  if (series.length < 2) {
    return (
      <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white p-5 sm:p-6 text-sm text-slate-500">
        Scan the site at least twice to see whether issues are going up or down.
      </div>
    );
  }

  const totalDiff =
    movers.comparable && previous ? latest.totalIssues - previous.totalIssues : null;
  const chartData = series.map((point) => ({
    date: formatDate(point.completedAt),
    issues: point.totalIssues,
  }));

  // The headline states direction in words before any number appears, because
  // "down 12" is only meaningful once you know down is good here.
  const before = readOnly ? 'the run before' : 'your last run';
  let headline: { text: string; tone: 'good' | 'bad' | 'flat' };
  if (totalDiff === null) {
    headline = {
      text: 'This run scanned a different set of pages, so it cannot be compared with the one before it.',
      tone: 'flat',
    };
  } else if (totalDiff < 0) {
    headline = { text: `${Math.abs(totalDiff)} fewer issues than ${before}`, tone: 'good' };
  } else if (totalDiff > 0) {
    headline = { text: `${totalDiff} more issues than ${before}`, tone: 'bad' };
  } else {
    headline = { text: `No change in the number of issues since ${before}`, tone: 'flat' };
  }

  const HeadlineIcon =
    headline.tone === 'good' ? TrendingDown : headline.tone === 'bad' ? TrendingUp : Minus;
  const headlineColor =
    headline.tone === 'good'
      ? 'text-emerald-700'
      : headline.tone === 'bad'
        ? 'text-red-700'
        : 'text-slate-500';
  const strokeColor = headline.tone === 'bad' ? '#dc2626' : '#059669';

  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white">
      <div className="px-5 sm:px-6 pt-5 sm:pt-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="font-semibold text-slate-900">Issue trends</h3>
            <div className={`mt-1 flex items-center gap-1.5 text-sm font-medium ${headlineColor}`}>
              <HeadlineIcon className="h-4 w-4 shrink-0" aria-hidden />
              <span>{headline.text}</span>
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-2xl font-semibold text-slate-900">{latest.totalIssues}</div>
            <div className="text-xs text-slate-500">issues now</div>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Fewer is better. Each point is one site scan, oldest on the left.
        </p>
      </div>

      <div className="px-2 pt-4">
        <ResponsiveContainer width="100%" height={140}>
          <AreaChart data={chartData} margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
            <defs>
              <linearGradient id="issueTrendFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeColor} stopOpacity={0.18} />
                <stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis
              dataKey="date"
              tick={{ fontSize: 12, fill: '#94a3b8' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis hide domain={[0, 'dataMax + 2']} />
            <Tooltip
              cursor={{ stroke: '#cbd5e1' }}
              contentStyle={{
                borderRadius: '0.75rem',
                border: '1px solid #e2e8f0',
                fontSize: '0.875rem',
              }}
              formatter={(value: number) => [`${value} issues`, '']}
              labelFormatter={(label: string) => `Run of ${label}`}
            />
            <Area
              type="monotone"
              dataKey="issues"
              stroke={strokeColor}
              strokeWidth={2}
              fill="url(#issueTrendFill)"
              dot={{ r: 3, fill: strokeColor }}
              activeDot={{ r: 5 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className="px-5 sm:px-6 py-5">
        {movers.comparable ? (
          movers.fixed.length === 0 && movers.worsened.length === 0 ? (
            <p className="text-sm text-slate-500">
              Nothing changed between the last two runs. The same checks are passing and failing.
            </p>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-emerald-700 mb-1">
                  Fixed since last run
                </h4>
                {movers.fixed.length > 0 ? (
                  <ul className="divide-y divide-slate-100">
                    {movers.fixed.slice(0, 5).map((m) => (
                      <MoverRow key={m.metric} mover={m} tone="good" />
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-600 py-1.5">Nothing fixed yet.</p>
                )}
              </div>
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-red-700 mb-1">
                  New since last run
                </h4>
                {movers.worsened.length > 0 ? (
                  <ul className="divide-y divide-slate-100">
                    {movers.worsened.slice(0, 5).map((m) => (
                      <MoverRow key={m.metric} mover={m} tone="bad" />
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-600 py-1.5">Nothing new broke.</p>
                )}
              </div>
            </div>
          )
        ) : (
          <p className="text-sm text-slate-500">
            The last two runs measured issues in different ways, one by sampling sections and one by
            counting every page, so a run-to-run comparison would be misleading.
            {!readOnly && ' Run the same kind of scan twice to compare them.'}
          </p>
        )}

        <button
          type="button"
          onClick={() => setShowTable((v) => !v)}
          className="mt-4 inline-flex max-md:min-h-11 items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900"
          aria-expanded={showTable}
        >
          {showTable ? (
            <ChevronDown className="h-4 w-4" aria-hidden />
          ) : (
            <ChevronRight className="h-4 w-4" aria-hidden />
          )}
          {showTable ? 'Hide every metric' : 'Show every metric, run by run'}
        </button>
      </div>

      {showTable && (
        <div className="overflow-x-auto border-t border-slate-100">
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr className="text-left">
                <th className="px-4 py-2 font-medium text-slate-600">Metric</th>
                {series.map((point) => (
                  <th
                    key={point.siteAnalysisId}
                    className="px-3 py-2 text-right font-medium text-slate-600 whitespace-nowrap"
                  >
                    {formatDate(point.completedAt)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-slate-100 font-medium">
                <td className="px-4 py-2 text-slate-800">Total issues</td>
                {series.map((point, i) => {
                  const prev =
                    i > 0
                      ? {
                          value: series[i - 1].totalIssues,
                          extrapolated: series[i - 1].extrapolated,
                        }
                      : undefined;
                  const current = { value: point.totalIssues, extrapolated: point.extrapolated };
                  const delta = describeTrendDelta(prev, current);
                  return (
                    <td key={point.siteAnalysisId} className="px-3 py-2 text-right">
                      <span className="text-slate-800">{point.totalIssues}</span>
                      {i > 0 && (
                        <span
                          className={`ml-1 text-xs ${delta.color}`}
                          title={
                            delta.suppressed
                              ? 'These two runs measured different page sets, so they are not compared'
                              : undefined
                          }
                        >
                          {delta.label}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
              {allMetrics.map((metric) => (
                <tr key={metric} className="border-t border-slate-100">
                  <td className="px-4 py-2 text-slate-700">{metric}</td>
                  {series.map((point, i) => {
                    const value = point.byMetric[metric] ?? 0;
                    const prev =
                      i > 0
                        ? {
                            value: series[i - 1].byMetric[metric] ?? 0,
                            extrapolated: series[i - 1].extrapolated,
                          }
                        : undefined;
                    const current = { value, extrapolated: point.extrapolated };
                    const delta = describeTrendDelta(prev, current);
                    return (
                      <td key={point.siteAnalysisId} className="px-3 py-2 text-right">
                        <span className="text-slate-700">{value}</span>
                        {i > 0 && (
                          <span
                            className={`ml-1 text-xs ${delta.color}`}
                            title={
                              delta.suppressed
                                ? 'These two runs measured different page sets, so they are not compared'
                                : undefined
                            }
                          >
                            {delta.label}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
