// Pure decision logic behind the issue-trend table's per-cell delta,
// exposed as a module so it can be unit-tested without React (mirrors
// issue-impact-format.ts, section-curation-utils.ts, url-filter-utils.ts).
//
// A trend point can be extrapolated (section-scoped run: point estimate
// from a sample) or measured (legacy/targeted run: an exact count). Two
// adjacent points using different regimes are not the same kind of number,
// so differencing them is meaningless - the delta endpoint already refuses
// this comparison (see SiteAnalysisDelta.issues.comparable). This module
// is the trend table's own copy of that same guard: when the regime
// changes between two points, the comparison must be suppressed rather
// than silently differenced.
//
// A suppressed comparison must never look like a genuine zero change. A
// zero change renders blank (the pre-existing convention); a suppressed
// one renders visible text ("not compared") so the two cases are never
// visually interchangeable.

export interface TrendPointLike {
  value: number;
  extrapolated: boolean;
}

export interface TrendDeltaDescription {
  /** Text to render in the delta cell. */
  label: string;
  /** Tailwind color class(es) for the label. */
  color: string;
  /** True when the comparison was suppressed (different scan regimes). */
  suppressed: boolean;
}

/**
 * Decide what a trend table delta cell should render for one metric (or
 * the total row) between two adjacent points. `prev` is undefined for the
 * series' first column, which has nothing to compare against.
 */
export function describeTrendDelta(
  prev: TrendPointLike | undefined,
  current: TrendPointLike,
): TrendDeltaDescription {
  if (prev === undefined) {
    return { label: '', color: 'text-gray-400', suppressed: false };
  }

  if (prev.extrapolated !== current.extrapolated) {
    return { label: 'not compared', color: 'text-gray-400 italic', suppressed: true };
  }

  const diff = current.value - prev.value;
  if (diff === 0) {
    return { label: '', color: 'text-gray-400', suppressed: false };
  }

  return {
    label: diff > 0 ? `+${diff}` : `${diff}`,
    color: diff > 0 ? 'text-red-600' : 'text-emerald-600',
    suppressed: false,
  };
}
