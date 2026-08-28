import { useMemo } from 'react';
import { useIssuesTrend } from '../hooks/use-domains';
import { describeTrendDelta } from '../lib/trend-delta';

interface Props {
  domainId: string;
  watermark?: string | null;
}

function formatDate(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function DomainIssuesTrend({ domainId, watermark }: Props) {
  const { data, isLoading } = useIssuesTrend(domainId, watermark);
  const series = data?.series ?? [];

  const allMetrics = useMemo(() => {
    const set = new Set<string>();
    for (const point of series) {
      for (const metric of Object.keys(point.byMetric)) set.add(metric);
    }
    return Array.from(set).sort();
  }, [series]);

  if (isLoading) {
    return <div className="text-sm text-slate-500 py-4">Loading trends...</div>;
  }

  if (series.length < 2) {
    return (
      <div className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden bg-white p-5 sm:p-6 text-sm text-slate-500">
        Run site analysis at least twice to see issue trends over time.
      </div>
    );
  }

  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden bg-white p-5 sm:p-6">
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
        <h3 className="font-semibold text-slate-800">Issue trends</h3>
        <span className="text-xs text-slate-500">Last {series.length} runs</span>
      </div>
      <div className="overflow-x-auto">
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
                    ? { value: series[i - 1].totalIssues, extrapolated: series[i - 1].extrapolated }
                    : undefined;
                const current = { value: point.totalIssues, extrapolated: point.extrapolated };
                const delta = describeTrendDelta(prev, current);
                return (
                  <td key={point.siteAnalysisId} className="px-3 py-2 text-right">
                    <span className="text-slate-800">{point.totalIssues}</span>
                    {i > 0 && (
                      <span
                        className={`ml-1 text-xs ${delta.color}`}
                        title={delta.suppressed ? 'Different scan modes - not compared' : undefined}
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
                            delta.suppressed ? 'Different scan modes - not compared' : undefined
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
    </div>
  );
}
