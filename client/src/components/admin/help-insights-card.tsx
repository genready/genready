import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { SearchX, ThumbsDown } from 'lucide-react';

interface HelpSearchRow {
  query: string;
  searches: number;
  zeroResults: number;
  lastSearchedAt: string;
}

interface HelpFeedbackRow {
  slug: string;
  helpful: number;
  notHelpful: number;
}

interface HelpInsights {
  days: number;
  searches: HelpSearchRow[];
  feedback: HelpFeedbackRow[];
}

/**
 * What help center readers look for and do not find, from the help_search and
 * help_feedback events. Zero-result searches are the list of articles to write
 * next; articles voted "not helpful" are the ones to rewrite.
 */
export function HelpInsightsCard() {
  const { data, isLoading, isError } = useQuery<HelpInsights>({
    queryKey: ['/api/admin/analytics/help'],
  });

  const unanswered = (data?.searches ?? []).filter((row) => row.zeroResults > 0);
  const answered = (data?.searches ?? []).filter((row) => row.zeroResults === 0).slice(0, 10);
  const needsWork = (data?.feedback ?? []).filter((row) => row.notHelpful > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Help center insights</CardTitle>
        <CardDescription>
          Searches and article votes from the last {data?.days ?? 30} days
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-2">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load help insights.</p>}
        {data && (
          <>
            <section aria-labelledby="help-unanswered">
              <h3
                id="help-unanswered"
                className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-2"
              >
                <SearchX className="w-4 h-4 text-amber-600" aria-hidden="true" />
                Searches with no results
              </h3>
              {unanswered.length === 0 ? (
                <p className="text-sm text-slate-500">None. Every search found something.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {unanswered.map((row) => (
                    <li key={row.query} className="flex items-center justify-between py-1.5">
                      <span className="text-slate-800 truncate pr-3">{row.query}</span>
                      <Badge variant="secondary">{row.zeroResults}×</Badge>
                    </li>
                  ))}
                </ul>
              )}
              {answered.length > 0 && (
                <>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mt-4 mb-1">
                    Top searches that found articles
                  </h4>
                  <p className="text-sm text-slate-600">
                    {answered.map((row) => `${row.query} (${row.searches})`).join(', ')}
                  </p>
                </>
              )}
            </section>

            <section aria-labelledby="help-feedback">
              <h3
                id="help-feedback"
                className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-2"
              >
                <ThumbsDown className="w-4 h-4 text-red-500" aria-hidden="true" />
                Articles voted not helpful
              </h3>
              {needsWork.length === 0 ? (
                <p className="text-sm text-slate-500">No negative votes yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {needsWork.map((row) => (
                    <li key={row.slug} className="flex items-center justify-between py-1.5">
                      <a
                        href={`/help/${row.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:underline truncate pr-3"
                      >
                        {row.slug}
                      </a>
                      <span className="text-xs text-slate-500 whitespace-nowrap">
                        {row.notHelpful} no · {row.helpful} yes
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  );
}
