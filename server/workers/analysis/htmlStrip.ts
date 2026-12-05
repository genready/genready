/**
 * Linear text helpers for scanned page HTML. The page is attacker-controlled
 * and analysis runs on the one shared event loop, so a regex that backtracks
 * (a lazy body with no closing tag, or [^>] with no '>') can freeze the server.
 * These use indexOf scans and regexes that cannot cross a '<'.
 */

/** ASCII-only lower-casing keeps every index aligned with the original string. */
const asciiLower = (s: string): string => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

type Replacement = string | ((attrs: string, body: string) => string);

/** Remove every `open...close` span (lower-case markers), like a lazy regex, in one pass. */
function stripBetween(
  html: string,
  lower: string,
  open: string,
  close: string,
  replacement: Replacement,
): string {
  let out = '';
  let i = 0;
  for (;;) {
    const start = lower.indexOf(open, i);
    if (start === -1) break;
    const end = lower.indexOf(close, start + open.length);
    if (end === -1) break; // no later opener can be closed either
    let text: string;
    if (typeof replacement === 'string') text = replacement;
    else {
      const gt = html.indexOf('>', start);
      const inside = gt !== -1 && gt < end;
      text = replacement(
        inside ? html.slice(start + open.length, gt) : '',
        inside ? html.slice(gt + 1, end) : '',
      );
    }
    out += html.slice(i, start) + text;
    i = end + close.length;
  }
  return out + html.slice(i);
}

/**
 * Remove every `<tag ...>...</tag>` block, matching /<tag[\s\S]*?<\/tag>/gi.
 * An opener with no closing tag after it stays, and so does the rest. A
 * function replacement gets the opening tag's attributes and the block body.
 */
export function stripBlocks(
  html: string,
  tag: 'script' | 'style',
  replacement: Replacement = '',
): string {
  return stripBetween(html, asciiLower(html), `<${tag}`, `</${tag}>`, replacement);
}

/** Remove HTML comments, matching /<!--[\s\S]*?-->/g. */
export function stripComments(html: string): string {
  return stripBetween(html, html, '<!--', '-->', '');
}

/** Every opening `<name ...>` tag. [^<>] keeps the scan linear; test attributes on each tag after. */
export function openTags(html: string, name: string): string[] {
  return html.match(new RegExp(`<${name}\\b[^<>]*>`, 'gi')) ?? [];
}

/** Tags become spaces. [^<>] stops at the next '<', so the scan is linear. */
export const TAG = /<[^<>]+>/g;

/** The words of a page's markup without script and style, one space apart. */
export function markupText(html: string): string {
  return stripBlocks(stripBlocks(html, 'script'), 'style')
    .replace(TAG, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The markup inside the first closed `<tag ...>...</tag>`, or null. Case-insensitive. */
export function firstElementBody(html: string, tag: 'title' | 'h1'): string | null {
  const lower = asciiLower(html);
  const open = lower.indexOf(`<${tag}`);
  if (open === -1) return null;
  const gt = lower.indexOf('>', open);
  if (gt === -1) return null;
  const close = lower.indexOf(`</${tag}>`, gt + 1);
  return close === -1 ? null : html.slice(gt + 1, close);
}
