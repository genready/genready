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
 *   4  Firewall check: it sends crawler names from our server, so a refusal
 *      is a warning (7 of 15 points) and no longer a block with a cap of 10.
 *      A rate limit or a timeout is tried twice and then left unverified.
 *      The names tried are OAI-SearchBot, ChatGPT-User and PerplexityBot,
 *      with the user agent strings their vendors document.
 *   5  A site that refuses GenReadyBot and serves a browser name gets a
 *      report with a cap of 10, read with the browser name. It used to be a
 *      failed scan with no report. Since 2026-12-28 we ask with the browser
 *      name only for a site that the user added. For any other site a refusal
 *      ends the scan without a score again. That is no new version: every page
 *      that gets a score gets the same score as before.
 *   6  A page without images gets the full 3 alt text points. It used to
 *      count as 0% coverage and get 0. The internal link count no longer
 *      counts protocol-relative links to other hosts (//cdn.example.org).
 *   7  HTTPS is read from the address after redirects, not from the typed one:
 *      an http address that redirects to https gets the 18 points and no cap
 *      of 30, and an https address that redirects to http fails. Links to the
 *      host that a redirect ends on count as internal links. An llms.txt that
 *      bot protection, a rate limit or a server error refuses gets the 2 points
 *      of an unverified file, not the 0 of an absent one. A page that no text
 *      extractor could read has no deduction for extractable content.
 *   8  A robots.txt that bot protection refuses gets the 9 points of an
 *      unverified file, not the 18 of an open one.
 *   9  The noai tag sets no cap of 30 any more and gets 4 of the 8 points for
 *      the meta tags, like noimageai: we know of no AI search engine that reads
 *      it. noindex keeps the 0 points and the cap. In the same change the bonus
 *      for agent standards, which is not a part of this score, counts MCP
 *      cards, Agent Skills and webMCP at the addresses and names of today.
 *  10  An image with an empty alt text counts as handled, because that is right
 *      for a decorative image. So do an image with aria-hidden, a role of
 *      presentation or none, or a label (aria-label, aria-labelledby). An image
 *      with an empty alt text that is the only content of a link or button does
 *      not, unless something else names that link or button. This moves the
 *      alt text points (3 at most) and no cap.
 */
export const CRAWLABILITY_SCORING_VERSION = 10;

/** The version a stored report was scored under. Reports without one predate it: version 1. */
export function crawlabilityScoringVersionOf(report: unknown): number {
  const version = (report as { scoringVersion?: unknown } | null | undefined)?.scoringVersion;
  return typeof version === 'number' && Number.isInteger(version) && version >= 1 ? version : 1;
}

/**
 * Points out of 8 for the meta tags. The score, the API and the report page
 * share it. Before version 9, noai cost as much as noindex.
 */
export function aiDirectivesScore(
  tags: { noai?: boolean; noimageai?: boolean; noindex?: boolean },
  version: number = CRAWLABILITY_SCORING_VERSION,
): 0 | 4 | 8 {
  if (tags.noindex || (tags.noai && version < 9)) return 0;
  return tags.noai || tags.noimageai ? 4 : 8;
}
