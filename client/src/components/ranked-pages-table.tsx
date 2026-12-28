import { useState } from 'react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { useReportPath } from '@/contexts/dashboard-context';
import type { SiteAnalysisPageRow } from '../lib/api-domains';

interface Props {
  pages: SiteAnalysisPageRow[];
}

/**
 * How many rows the table shows before you ask for more.
 *
 * Ten is a screenful, and a screenful is the whole point: the heading over
 * this table promises the worst-scoring pages, and the worst ten are the
 * ones anybody acts on. Rendering all of them meant a 200-page site put 200
 * rows between this section and everything below it - the score history, the
 * delta, the trend - which is a lot of page to scroll past to reach a chart.
 */
const VISIBLE_ROWS = 10;

export function RankedPagesTable({ pages }: Props) {
  const reportPath = useReportPath();
  const [showAll, setShowAll] = useState(false);

  const ranked = [...pages].sort((a, b) => {
    // 101 sorts an unscored page past every scored one. A page that failed
    // to analyze is not a zero - claiming it scored worst than the worst
    // real page would be inventing a result we do not have.
    const aScore = a.report?.finalScores?.overall ?? 101;
    const bScore = b.report?.finalScores?.overall ?? 101;
    return aScore - bScore;
  });

  const isCapped = ranked.length > VISIBLE_ROWS;
  const visible = isCapped && !showAll ? ranked.slice(0, VISIBLE_ROWS) : ranked;

  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white p-5 sm:p-6">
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
            {visible.map((p) => {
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
                        href={reportPath(p.report.id)}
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

      {/* The count is not decoration. A truncated ranking that does not say
          it is truncated reads as the whole site, and "your site has 10 bad
          pages" is a very different statement from "here are the worst 10 of
          200". */}
      {isCapped && (
        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
          <span className="text-sm text-slate-600">
            Showing {visible.length} of {ranked.length} pages, worst first
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowAll((s) => !s)}
            aria-expanded={showAll}
          >
            {showAll ? 'Show fewer' : `Show all ${ranked.length} pages`}
          </Button>
        </div>
      )}
    </div>
  );
}
