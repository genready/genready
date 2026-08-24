import type { SectionSnapshot } from '@shared/sections';

/**
 * A run extrapolates its issue counts (affectedPageCount is an estimate, not
 * a measured fact) when it carries at least one non-partial section. A run
 * with no sections (legacy/flag-off) or only partial sections (a targeted
 * fix-verification re-scan) reports exact scanned counts instead.
 *
 * This distinguishes the two count regimes that `/issues-trend` and the
 * delta endpoint pull runs from without filtering: differencing an
 * extrapolated count against a measured one silently misrepresents the
 * comparison (see SiteAnalysisDelta.issues.comparable, which is gated on
 * this flag matching between the two runs being compared).
 */
export function isExtrapolatedRun(sections: SectionSnapshot[] | null): boolean {
  if (!sections || sections.length === 0) return false;
  return sections.some((s) => !s.partial);
}
