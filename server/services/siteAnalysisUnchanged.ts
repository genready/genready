// Pure helpers for detecting whether a URL has changed between two
// site-analysis runs. Extracted from siteAnalysisService.ts so the logic can
// be unit-tested without pulling in the db module.

export interface UnchangedReference {
  url: string;
  lastmod?: string;
  changefreq?: string;
}

// How many days must have passed since the previous run for a given changefreq
// before we stop treating a URL as unchanged. "yearly"/"never" get a 30-day
// grace; "monthly" gets 7 days. Anything more frequent is never assumed
// unchanged without a lastmod match.
const CHANGEFREQ_STALE_DAYS: Record<string, number> = {
  never: 30,
  yearly: 30,
  monthly: 7,
};

export function isUnchangedSince(
  current: { lastmod?: string; changefreq?: string },
  previous: UnchangedReference | undefined,
  previousRunCompletedAt: Date | null,
  now: Date = new Date(),
): boolean {
  if (!previous) return false;

  // Strongest signal: explicit lastmod on both sides, unchanged.
  if (current.lastmod && previous.lastmod) {
    return current.lastmod === previous.lastmod;
  }

  // Fallback: rely on changefreq when lastmod is absent.
  if (!previousRunCompletedAt) return false;
  const changefreq = (current.changefreq ?? previous.changefreq)?.toLowerCase();
  if (!changefreq) return false;
  const graceDays = CHANGEFREQ_STALE_DAYS[changefreq];
  if (graceDays === undefined) return false;

  const ageMs = now.getTime() - previousRunCompletedAt.getTime();
  const graceMs = graceDays * 24 * 60 * 60 * 1000;
  return ageMs < graceMs;
}
