/** The rules of the page list in the AI visibility setup. No React here. */

/** A site can have thousands of pages. The list draws this many and has a search. */
export const MAX_ROWS = 100;

const withoutWww = (host: string) => host.replace(/^www\./, '');

/** The real letters of an encoded address. A broken "%" sequence stays as it is. */
function decoded(value: string): string {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

/** The path of a page, with its query. A page on another host has the host in front. */
export function pageLabel(url: string, hostname: string): string {
  try {
    const { host, pathname, search, hash } = new URL(url);
    const own = withoutWww(host) === withoutWww(hostname);
    return (own ? '' : host) + decoded(pathname + search + hash);
  } catch {
    return url;
  }
}

/** The whole address with its real letters. */
function longLabel(url: string): string {
  try {
    const { origin, pathname, search, hash } = new URL(url);
    return origin + decoded(pathname + search + hash);
  } catch {
    return url;
  }
}

/**
 * The label of every page. Pages that differ only in http, https or www have the same
 * short label, so they get the whole address.
 */
export function pageLabels(pages: readonly string[], hostname: string): Map<string, string> {
  const short = new Map(pages.map((url) => [url, pageLabel(url, hostname)]));
  return [longLabel, (url: string) => url].reduce(withoutDoubles, short);
}

/** The labels that two pages share are replaced by those of `relabel`. */
function withoutDoubles(
  labels: Map<string, string>,
  relabel: (url: string) => string,
): Map<string, string> {
  const seen = new Set<string>();
  const doubles = new Set<string>();
  for (const label of labels.values()) (seen.has(label) ? doubles : seen).add(label);
  if (doubles.size === 0) return labels;
  return new Map([...labels].map(([url, l]) => [url, doubles.has(l) ? relabel(url) : l]));
}

/**
 * The pages to draw, in the order of `pages`: the first matches of the search and every
 * match in `kept`. An empty search matches all. `hidden` is the number without a row.
 */
export function rowsOf(
  pages: readonly string[],
  query: string,
  kept: readonly string[],
): { rows: string[]; hidden: number } {
  const text = query.trim().toLowerCase();
  const matches = pages.filter((url) =>
    [url, decoded(url)].some((address) => address.toLowerCase().includes(text)),
  );
  const rows = matches.filter((url, i) => i < MAX_ROWS || kept.includes(url));
  return { rows, hidden: matches.length - rows.length };
}
