/**
 * Label for a sidebar report row. Reports for one site mostly differ only in
 * their path, so the row leads with the path and follows it with the domain.
 * Nothing is shortened here: the row fades long text out at its edge and a
 * tooltip carries the full URL.
 */

export interface ReportRowLabel {
  /** Null for a homepage, where the domain alone identifies the page. */
  path: string | null;
  domain: string;
}

export function reportRowLabel(url: string): ReportRowLabel {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { path: null, domain: url };
  }
  const domain = parsed.hostname.replace(/^www\./, '');
  let path = parsed.pathname + parsed.search;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return { path: !path || path === '/' ? null : path, domain };
}
