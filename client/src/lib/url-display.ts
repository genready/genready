import { toUnicode } from 'punycode/punycode.es6.js';

/**
 * Human-readable form of a URL or hostname for display only - never for
 * fetching, caching, or identity comparisons. `xn--bcher-kva.de` is what
 * actually gets resolved and is the correct value everywhere else in the
 * app; these just decode it back to `bücher.de` for the parts of the UI a
 * person reads. Non-IDN input passes through unchanged.
 */
export function toDisplayHostname(hostname: string): string {
  try {
    return toUnicode(hostname);
  } catch {
    return hostname;
  }
}

export function toDisplayUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }

  const displayHostname = toDisplayHostname(parsed.hostname);
  const host = parsed.port ? `${displayHostname}:${parsed.port}` : displayHostname;
  return `${parsed.protocol}//${host}${parsed.pathname}${parsed.search}${parsed.hash}`;
}
