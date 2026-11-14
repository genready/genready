/**
 * The version of the crawlability scoring rules: the points, the caps, and
 * what each check counts as a pass. Every report stores the version it was
 * scored under, so a score that moves between two scans can be told apart: the
 * site changed, or the rules did.
 *
 * Raise it in the same change that alters a score, and say what changed.
 *
 *   1  The rules up to 2026-11-14. Reports from before the version was stored.
 */
export const CRAWLABILITY_SCORING_VERSION = 1;

/** The version a stored report was scored under. Reports without one predate it: version 1. */
export function crawlabilityScoringVersionOf(report: unknown): number {
  const version = (report as { scoringVersion?: unknown } | null | undefined)?.scoringVersion;
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 ? version : 1;
}
