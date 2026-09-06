// Path labels for the issue card's example-page grid.
//
// The grid trades width for height: three columns of ~300px instead of one
// column of ~800px, which is what turns a 25-item list from ~900px of page
// into ~250px. That trade only works if a path stays identifiable inside a
// narrow chip, and plain end-truncation does not deliver that - a site whose
// posts all live under /blog/2026/03/ renders twenty-five chips reading
// "/blog/2026/03/…", which is a list of identical labels.
//
// So the middle goes and the ends stay. The first segment says which part of
// the site it is, the last segment is the slug that tells two pages apart,
// and everything between them is the part nobody reads. Callers pair these
// labels with a `title` carrying the untruncated path, because two different
// pages can still collapse to the same label.

const ELLIPSIS = '…';

/**
 * Reduce a page URL to the part worth showing: its pathname. Query strings
 * and fragments are dropped - they never distinguish one analyzed page from
 * another here, and they are the longest, least readable part of a URL. A
 * value that will not parse as a URL is returned untouched rather than
 * mangled, so a malformed row still shows something a human can recognise.
 */
export function toDisplayPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * Character-level middle truncation, tilted slightly towards the head.
 *
 * Which end identifies a page depends on the site and there is no winning
 * both: /docs/api/authentication and /docs/api/authorization are told apart
 * at the tail, while a blog whose slugs all end in a date or an id is told
 * apart at the head. Keeping a little more of the head is the better bet
 * because the head is where the topic words are, and it degrades more
 * gracefully - a reader who cannot tell two chips apart still knows roughly
 * what each is about, and the full path is on the tooltip either way.
 */
function middleTruncate(value: string, max: number): string {
  if (value.length <= max) return value;
  const budget = Math.max(max - ELLIPSIS.length, 0);
  const head = Math.ceil(budget * 0.55);
  const tail = budget - head;
  return `${value.slice(0, head)}${ELLIPSIS}${tail > 0 ? value.slice(value.length - tail) : ''}`;
}

/**
 * Label for one example-page chip, at most `max` characters.
 *
 * Tries the cheapest thing that stays honest, in order: the whole path if it
 * fits, then first-and-last segment with the middle elided, then a
 * character-level middle truncation for a path whose own last segment is
 * longer than the budget.
 */
export function formatExamplePath(url: string, max = 36): string {
  const path = toDisplayPath(url);
  if (path.length <= max) return path;

  const segments = path.split('/').filter(Boolean);
  if (segments.length > 2) {
    const first = segments[0];
    const last = segments[segments.length - 1];

    const collapsed = `/${first}/${ELLIPSIS}/${last}`;
    if (collapsed.length <= max) return collapsed;

    // The last segment is itself the overflow - a long slug under a deep
    // path. Dropping back to a flat truncation here would throw away the
    // section prefix, which is the one part that groups the list into
    // something readable, so keep the collapsed shape and spend what is left
    // of the budget on the slug.
    const prefix = `/${first}/${ELLIPSIS}/`;
    const budget = max - prefix.length;
    if (budget >= 8) return prefix + middleTruncate(last, budget);
  }

  return middleTruncate(path, max);
}
