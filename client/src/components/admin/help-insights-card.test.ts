import { describe, it, expect } from 'vitest';
import { summarizeHelpSearches, type HelpSearchRow } from './help-insights-card';

const row = (query: string, searches: number, zeroResults: number, clicks: number) =>
  ({ query, searches, zeroResults, clicks, lastSearchedAt: '2026-09-28' }) as HelpSearchRow;

describe('summarizeHelpSearches', () => {
  const rows = [
    row('pricing api', 4, 4, 0), // never found anything
    row('robots', 9, 0, 6), // found and clicked
    row('schema', 5, 0, 0), // found, never clicked
    row('crawl budget', 2, 0, 0), // found, never clicked
    row('sitemap', 3, 1, 2), // sometimes found nothing, clicked when it did
  ];

  it('lists every query that found nothing at least once', () => {
    expect(summarizeHelpSearches(rows).noResults.map((r) => r.query)).toEqual([
      'pricing api',
      'sitemap',
    ]);
  });

  it('lists queries that found articles but got no click, busiest first', () => {
    expect(summarizeHelpSearches(rows).notClicked.map((r) => r.query)).toEqual([
      'schema',
      'crawl budget',
    ]);
  });

  it('keeps a query that only ever found nothing out of the not-clicked list', () => {
    const notClicked = summarizeHelpSearches(rows).notClicked.map((r) => r.query);
    expect(notClicked).not.toContain('pricing api');
  });

  it('lists clicked queries, busiest first', () => {
    expect(summarizeHelpSearches(rows).answered.map((r) => r.query)).toEqual(['robots', 'sitemap']);
  });

  it('handles no data', () => {
    expect(summarizeHelpSearches([])).toEqual({ noResults: [], notClicked: [], answered: [] });
  });
});
