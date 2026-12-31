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

/**
 * The pages to draw, in the order of `pages`. Without a search: the first ones and every
 * selected one. `hidden` is the number of matches that have no row.
 */
export function rowsOf(
  pages: readonly string[],
  query: string,
  selected: readonly string[],
): { rows: string[]; hidden: number } {
  const text = query.trim().toLowerCase();
  if (text === '') {
    const rows = pages.filter((url, i) => i < MAX_ROWS || selected.includes(url));
    return { rows, hidden: pages.length - rows.length };
  }
  const matches = pages.filter((url) =>
    [url, decoded(url)].some((address) => address.toLowerCase().includes(text)),
  );
  const rows = matches.slice(0, MAX_ROWS);
  return { rows, hidden: matches.length - rows.length };
}
