/**
 * The version of the crawlability scoring rules: the points, the caps, and
 * what each check counts as a pass. Every report stores the version it was
 * scored under, so a score that moves between two scans can be told apart: the
 * site changed, or the rules did.
 *
 * Raise it in the same change that alters a score, and say what changed.
 *
 *   1  The rules up to 2026-11-14. Reports from before the version was stored.
 *   2  robots.txt: only search and assistant bots lower the score. A block of
 *      training crawlers alone keeps the full points and sets no cap. Three
 *      bots added (Perplexity-User, Claude-SearchBot, Claude-User). A
 *      robots.txt that answers a server error scores as unverified, not as
 *      an absent file.
 *   3  JavaScript gap: a render that shows under half of the raw HTML's words
 *      (an error screen or a challenge in place of the page) is read as a
 *      failed render. The gap is then unknown: no deduction and no cap.
 */
export const CRAWLABILITY_SCORING_VERSION = 3;

/** The version a stored report was scored under. Reports without one predate it: version 1. */
export function crawlabilityScoringVersionOf(report: unknown): number {
  const version = (report as { scoringVersion?: unknown } | null | undefined)?.scoringVersion;
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 ? version : 1;
}
