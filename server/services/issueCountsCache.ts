// Per-site-analysis cache for computed issue counts used by the trend endpoint.
// Completed site analyses are immutable, so the count is safe to cache
// indefinitely for the process lifetime. We still bound size with a simple
// FIFO eviction to avoid unbounded growth.

export interface IssueCounts {
  totalIssues: number;
  byMetric: Record<string, number>;
  extrapolated: boolean;
}

const MAX_ENTRIES = 500;
const cache = new Map<string, IssueCounts>();

export function getCachedIssueCounts(siteAnalysisId: string): IssueCounts | null {
  return cache.get(siteAnalysisId) ?? null;
}

export function setCachedIssueCounts(siteAnalysisId: string, counts: IssueCounts): void {
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(siteAnalysisId, counts);
}

export function clearIssueCountsCache(): void {
  cache.clear();
}

// Drop a single run's cached entry. Used when a site_analyses row is deleted
// (e.g. an admin reset) so a reused id can never serve a stale count.
export function deleteCachedIssueCounts(siteAnalysisId: string): void {
  cache.delete(siteAnalysisId);
}
