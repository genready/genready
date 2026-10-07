/**
 * What the site-analysis routes send to the browser.
 *
 * A run row carries the discovered, selected and sampled URL lists (up to
 * 20,000 entries each), and every page links to a full report row with its
 * HTML, extracted text and analysis data. The routes sent all of it, and the
 * page polls them while a run is going: opening a run with a large discovery
 * pushed production past its memory limit (DOM-16, 2026-10-06). The browser
 * reads none of the lists once sections exist, and only three scores of each
 * page report.
 */

type RunRow = {
  status: string;
  sections?: unknown;
  discoveredUrls?: unknown;
  selectedUrls?: unknown;
  sampledUrls?: unknown;
};

/** The run without its URL lists, for anything that shows progress or scores. */
export function runSummary<T extends RunRow>(
  run: T,
): Omit<T, 'discoveredUrls' | 'selectedUrls' | 'sampledUrls'> {
  const { discoveredUrls: _d, selectedUrls: _s, sampledUrls: _p, ...summary } = run;
  return summary;
}

/**
 * The run for its own page. The discovered list goes along only where the
 * page shows it: a run waiting for curation that predates sections, which
 * picks pages from the list itself.
 */
export function runForCurationPage<T extends RunRow>(
  run: T,
): Omit<T, 'discoveredUrls' | 'selectedUrls' | 'sampledUrls'> & { discoveredUrls: unknown } {
  const hasSections = Array.isArray(run.sections) && run.sections.length > 0;
  const needsList = run.status === 'awaiting_curation' && !hasSections;
  return { ...runSummary(run), discoveredUrls: needsList ? (run.discoveredUrls ?? null) : null };
}

export interface PageScores {
  overall?: number;
  content_score?: number;
  crawlability_score?: number;
}

/** The three scores a page row shows, out of a report's finalScores. */
export function pageScores(finalScores: unknown): PageScores | null {
  if (!finalScores || typeof finalScores !== 'object') return null;
  const fs = finalScores as Record<string, unknown>;
  const pick = (key: string) => (typeof fs[key] === 'number' ? (fs[key] as number) : undefined);
  return {
    overall: pick('overall'),
    content_score: pick('content_score'),
    crawlability_score: pick('crawlability_score'),
  };
}
