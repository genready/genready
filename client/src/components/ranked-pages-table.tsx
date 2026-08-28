import { Link } from 'wouter';
import type { SiteAnalysisPageRow } from '../lib/api-domains';

interface Props {
  pages: SiteAnalysisPageRow[];
}

export function RankedPagesTable({ pages }: Props) {
  const ranked = [...pages].sort((a, b) => {
    const aScore = a.report?.finalScores?.overall ?? 101;
    const bScore = b.report?.finalScores?.overall ?? 101;
    return aScore - bScore;
  });

  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden bg-white p-5 sm:p-6">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left border-b border-slate-200">
              <th className="py-2 pr-4 font-medium text-slate-600">URL</th>
              <th className="py-2 pr-4 font-medium text-slate-600">Score</th>
              <th className="py-2 font-medium text-slate-600">Status</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((p) => {
              let pathname: string;
              try {
                pathname = new URL(p.url).pathname;
              } catch {
                pathname = p.url;
              }

              return (
                <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="py-2 pr-4 truncate max-w-md">
                    {p.report ? (
                      <Link
                        href={`/report/${p.report.id}`}
                        className="text-blue-700 hover:underline"
                      >
                        {pathname}
                      </Link>
                    ) : (
                      <span className="text-slate-500">{pathname}</span>
                    )}
                  </td>
                  <td className="py-2 pr-4 font-medium">
                    {p.report?.finalScores?.overall != null
                      ? Math.round(p.report.finalScores.overall)
                      : '-'}
                  </td>
                  <td className="py-2">
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full ${
                        p.status === 'complete'
                          ? 'bg-green-100 text-green-700'
                          : p.status === 'failed'
                            ? 'bg-red-100 text-red-700'
                            : p.status === 'running'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
