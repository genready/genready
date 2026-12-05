import { stripBlocks, stripComments } from './htmlStrip';
import crypto from 'crypto';

/**
 * Is this the same page as last time?
 *
 * Pure and dependency-free on purpose. It lives apart from
 * contentHashService.ts, which opens a database handle at import, so callers
 * that only need the hash - the fix verifier, for one - can have it without
 * pulling in the database.
 *
 * Strips the parts of a page that change on every request without the content
 * changing: scripts (other than JSON-LD) and styles carry build hashes and
 * nonces, comments carry timestamps, and counters move on their own. What is
 * left is the thing a reader, or an AI crawler, would actually notice a change
 * in.
 */
const JSON_LD_TYPE = /\btype\s*=\s*["']?application\/ld\+json/i;

/** The JSON-LD itself, without the formatting a CMS may change between builds. */
function canonicalJsonLd(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body));
  } catch {
    return body.replace(/\s+/g, '');
  }
}

export function computeContentHash(html: string): string {
  // Remove script blocks (they carry build hashes, nonces, etc.), except
  // JSON-LD. Structured data is scored, and adding it is the fix we
  // recommend: dropping it served the re-scan from cache, still "missing".
  // Only the JSON body is kept, so attributes like a nonce stay ignored.
  // Then styles and comments. All three are linear scans (audit run-3).
  const stripped = stripComments(
    stripBlocks(
      stripBlocks(html, 'script', (attrs, body) =>
        JSON_LD_TYPE.test(attrs) ? `<ld>${canonicalJsonLd(body)}</ld>` : '',
      ),
      'style',
    ),
  )
    // Remove nonce, csrf, session, token attributes
    .replace(/\s(?:nonce|csrf|data-csrf|data-token|data-session[-\w]*)="[^"]*"/gi, '')
    .replace(/\s(?:nonce|csrf|data-csrf|data-token|data-session[-\w]*)='[^']*'/gi, '')
    // Remove all inline style attributes (dynamic injection frameworks vary these)
    .replace(/\sstyle="[^"]*"/gi, '')
    .replace(/\sstyle='[^']*'/gi, '')
    // Normalize dynamic numeric values (counters, stats, prices, etc.)
    // Replace standalone numbers/metrics that vary per request
    .replace(/>\s*[\d,.]+[KkMmBbTt]?\s*</g, '>0<')
    .replace(/>\s*\$[\d,.]+\s*</g, '>$0<')
    .replace(/>\s*[\d,.]+%\s*</g, '>0%<')
    // Normalize data attributes with numeric or timestamp values
    // Start only at a name's start: from every 'data-' inside 'data-a-data-a-...'
    // the name ran to the end of the page (audit run-3 batch 2: 98 s on 1 MB).
    .replace(/(?<![\w-])data-[\w-]+="[\d.,:T\-Z+]+"/gi, 'data-x="0"')
    // Collapse whitespace so minor formatting differences don't affect the hash
    .replace(/\s+/g, ' ')
    .trim();

  return crypto.createHash('sha256').update(stripped).digest('hex');
}
