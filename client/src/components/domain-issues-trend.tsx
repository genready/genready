import { useMemo } from 'react';
import { useIssuesTrend } from '../hooks/use-domains';

interface Props {
  domainId: string;
  watermark?: string | null;
}

function formatDate(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function deltaLabel(prev: number | undefined, current: number): string {
  if (prev === undefined) return '';
  const diff = current - prev;
  if (diff === 0) return '';
  return diff > 0 ? `+${diff}` : `${diff}`;
}

function deltaColor(prev: number | undefined, current: number): string {
  if (prev === undefined || current === prev) return 'text-gray-400';
  return current < prev ? 'text-emerald-600' : 'text-red-600';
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
    return <div className="text-sm text-gray-500 py-4">Loading trends...</div>;
  }

  if (series.length < 2) {
    return (
      <div className="border border-gray-200 rounded-xl p-4 text-sm text-gray-500">
        Run site analysis at least twice to see issue trends over time.
      </div>
    );
  }

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
        <h3 className="font-semibold text-gray-800">Issue trends</h3>
        <span className="text-xs text-gray-500">Last {series.length} runs</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr className="text-left">
              <th className="px-4 py-2 font-medium text-gray-600">Metric</th>
              {series.map((point) => (
                <th
                  key={point.siteAnalysisId}
                  className="px-3 py-2 text-right font-medium text-gray-600 whitespace-nowrap"
                >
                  {formatDate(point.completedAt)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-gray-100 font-medium">
              <td className="px-4 py-2 text-gray-800">Total issues</td>
              {series.map((point, i) => {
                const prev = i > 0 ? series[i - 1].totalIssues : undefined;
                return (
                  <td key={point.siteAnalysisId} className="px-3 py-2 text-right">
                    <span className="text-gray-800">{point.totalIssues}</span>
                    {i > 0 && (
                      <span className={`ml-1 text-xs ${deltaColor(prev, point.totalIssues)}`}>
                        {deltaLabel(prev, point.totalIssues)}
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
            {allMetrics.map((metric) => (
              <tr key={metric} className="border-t border-gray-100">
                <td className="px-4 py-2 text-gray-700">{metric}</td>
                {series.map((point, i) => {
                  const value = point.byMetric[metric] ?? 0;
                  const prev = i > 0 ? (series[i - 1].byMetric[metric] ?? 0) : undefined;
                  return (
                    <td key={point.siteAnalysisId} className="px-3 py-2 text-right">
                      <span className="text-gray-700">{value}</span>
                      {i > 0 && (
                        <span className={`ml-1 text-xs ${deltaColor(prev, value)}`}>
                          {deltaLabel(prev, value)}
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
