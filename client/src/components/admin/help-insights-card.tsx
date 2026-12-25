import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { MousePointerClick, SearchX, ThumbsDown } from 'lucide-react';
import { cloudPage } from '@shared/selfHostPages';

export interface HelpSearchRow {
  query: string;
  searches: number;
  zeroResults: number;
  /** Result clicks for this query. */
  clicks: number;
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

export interface HelpSearchSummary {
  /** Found nothing at least once: an article nobody has written. */
  noResults: HelpSearchRow[];
  /** Found articles, yet nobody opened one: an answer that is missing or badly titled. */
  notClicked: HelpSearchRow[];
  /** Found articles and led to clicks, busiest first. */
  answered: HelpSearchRow[];
}

/** Split the search rows into the three lists the card shows. */
export function summarizeHelpSearches(rows: readonly HelpSearchRow[]): HelpSearchSummary {
  const bySearches = (a: HelpSearchRow, b: HelpSearchRow) => b.searches - a.searches;
  const foundSomething = (row: HelpSearchRow) => row.searches > row.zeroResults;
  return {
    noResults: rows.filter((row) => row.zeroResults > 0).slice(0, 25),
    notClicked: rows
      .filter((row) => foundSomething(row) && row.clicks === 0)
      .sort(bySearches)
      .slice(0, 15),
    answered: rows
      .filter((row) => foundSomething(row) && row.clicks > 0)
      .sort(bySearches)
      .slice(0, 10),
  };
}

/**
 * What help center readers look for and do not find, from the help_search,
 * help_search_click and help_feedback events.
 */
export function HelpInsightsCard() {
  const { data, isLoading, isError } = useQuery<HelpInsights>({
    queryKey: ['/api/admin/analytics/help'],
  });

  const { noResults, notClicked, answered } = summarizeHelpSearches(data?.searches ?? []);
  const needsWork = (data?.feedback ?? []).filter((row) => row.notHelpful > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Help center insights</CardTitle>
        <CardDescription>
          Searches, result clicks and article votes from the last {data?.days ?? 30} days
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-2">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load help insights.</p>}
        {data && (
          <>
            <div className="space-y-6">
              <section aria-labelledby="help-unanswered">
                <h3
                  id="help-unanswered"
                  className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-2"
                >
                  <SearchX className="w-4 h-4 text-amber-600" aria-hidden="true" />
                  Searches with no results
                </h3>
                {noResults.length === 0 ? (
                  <p className="text-sm text-slate-500">None. Every search found something.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {noResults.map((row) => (
                      <li key={row.query} className="flex items-center justify-between py-1.5">
                        <span className="text-slate-800 truncate pr-3">{row.query}</span>
                        <Badge variant="secondary">{row.zeroResults}×</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="help-not-clicked">
                <h3
                  id="help-not-clicked"
                  className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-1"
                >
                  <MousePointerClick className="w-4 h-4 text-violet-600" aria-hidden="true" />
                  Found articles, but nobody clicked
                </h3>
                <p className="text-xs text-slate-500 mb-2">
                  The results did not look like the answer. Retitle an article or write the missing
                  one.
                </p>
                {notClicked.length === 0 ? (
                  <p className="text-sm text-slate-500">None yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {notClicked.map((row) => (
                      <li key={row.query} className="flex items-center justify-between py-1.5">
                        <span className="text-slate-800 truncate pr-3">{row.query}</span>
                        <Badge variant="secondary">{row.searches}×</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {answered.length > 0 && (
                <section aria-labelledby="help-answered">
                  <h4
                    id="help-answered"
                    className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1"
                  >
                    Top searches that led to a click
                  </h4>
                  <p className="text-sm text-slate-600">
                    {answered
                      .map((row) => `${row.query} (${row.clicks} of ${row.searches})`)
                      .join(', ')}
                  </p>
                </section>
              )}
            </div>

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
                        href={cloudPage(`/help/${row.slug}`)}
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
