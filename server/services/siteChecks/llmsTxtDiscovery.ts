/**
 * Detection for the link relations llms.txt v2 added for discoverability
 * (https://llmstxt.org/, August 2026).
 *
 * Given a page, an agent should be able to find two things without guessing:
 *   - `rel="describedby"` — the llms.txt file covering that page, which may
 *     sit at a subpath rather than the site root
 *   - `rel="alternate" type="text/markdown"` — the page's markdown version
 *
 * Both may be declared as HTML `<link>` elements or as an HTTP `Link:` response
 * header. The header form also covers non-HTML resources and can be added at
 * the CDN without touching any page, so both are checked here.
 *
 * Distinct from the `Accept: text/markdown` content negotiation checked in
 * `agentReadinessAnalysis.ts`: that asks a server to return markdown, this
 * advertises where the markdown already lives.
 *
 * Pure: strings in, resolved URLs out. Never throws on malformed input.
 */

export interface LlmsTxtDiscoveryInput {
  /** Page HTML, when available. */
  html: string | null;
  /** Raw `Link:` response header, when present. */
  linkHeader: string | null;
  /** Absolute URL the relative hrefs resolve against. */
  baseUrl: string;
}

export interface LlmsTxtDiscoveryResult {
  /** Absolute URL of the llms.txt covering this page, if declared. */
  describedByUrl: string | null;
  /** Absolute URL of this page's markdown version, if declared. */
  markdownAlternateUrl: string | null;
}

const LINK_ELEMENT = /<link\b[^<>]*>/gi;
const MARKDOWN_TYPE = 'text/markdown';

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  if (!match) return null;
  return match[2] ?? match[3] ?? match[4] ?? null;
}

/** `rel` is a space-separated token list, matched case-insensitively. */
function hasRel(rel: string | null, token: string): boolean {
  if (!rel) return false;
  return rel.toLowerCase().split(/\s+/).includes(token.toLowerCase());
}

function resolve(href: string | null, baseUrl: string): string | null {
  if (!href) return null;
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return null;
  }
}

function fromHtml(html: string, baseUrl: string): LlmsTxtDiscoveryResult {
  let describedByUrl: string | null = null;
  let markdownAlternateUrl: string | null = null;

  for (const match of Array.from(html.matchAll(LINK_ELEMENT))) {
    const tag = match[0];
    const rel = attr(tag, 'rel');

    if (!describedByUrl && hasRel(rel, 'describedby')) {
      describedByUrl = resolve(attr(tag, 'href'), baseUrl);
    }
    if (
      !markdownAlternateUrl &&
      hasRel(rel, 'alternate') &&
      attr(tag, 'type')?.toLowerCase().trim() === MARKDOWN_TYPE
    ) {
      markdownAlternateUrl = resolve(attr(tag, 'href'), baseUrl);
    }
  }

  return { describedByUrl, markdownAlternateUrl };
}

/**
 * Split a `Link:` header into entries. Commas separate entries, but a comma
 * can also appear inside the `<...>` target, so split only outside the angles.
 */
function splitLinkHeader(header: string): string[] {
  const entries: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of header) {
    if (ch === '<') depth++;
    else if (ch === '>') depth--;
    if (ch === ',' && depth === 0) {
      entries.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim() !== '') entries.push(current);
  return entries;
}

function fromLinkHeader(header: string, baseUrl: string): LlmsTxtDiscoveryResult {
  let describedByUrl: string | null = null;
  let markdownAlternateUrl: string | null = null;

  for (const entry of splitLinkHeader(header)) {
    const target = /<([^<>]*)>/.exec(entry); // [^<>]: linear on '<<<<'
    if (!target) continue;

    const params = entry.slice(entry.indexOf('>') + 1);
    const rel = /\brel\s*=\s*"?([^";]+)"?/i.exec(params)?.[1]?.trim() ?? null;
    const type = /\btype\s*=\s*"?([^";]+)"?/i.exec(params)?.[1]?.trim().toLowerCase() ?? null;

    if (!describedByUrl && hasRel(rel, 'describedby')) {
      describedByUrl = resolve(target[1], baseUrl);
    }
    if (!markdownAlternateUrl && hasRel(rel, 'alternate') && type === MARKDOWN_TYPE) {
      markdownAlternateUrl = resolve(target[1], baseUrl);
    }
  }

  return { describedByUrl, markdownAlternateUrl };
}

/** Find the v2 discovery link relations declared for a page. */
export function detectLlmsTxtDiscovery(input: LlmsTxtDiscoveryInput): LlmsTxtDiscoveryResult {
  const html = input.html ? fromHtml(input.html, input.baseUrl) : null;
  const header = input.linkHeader ? fromLinkHeader(input.linkHeader, input.baseUrl) : null;

  // A page's own markup is the more specific declaration, so it wins.
  return {
    describedByUrl: html?.describedByUrl ?? header?.describedByUrl ?? null,
    markdownAlternateUrl: html?.markdownAlternateUrl ?? header?.markdownAlternateUrl ?? null,
  };
}
