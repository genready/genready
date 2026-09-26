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
 * changing: scripts and styles carry build hashes and nonces, comments carry
 * timestamps, and counters move on their own. What is left is the thing a
 * reader, or an AI crawler, would actually notice a change in.
 */
export function computeContentHash(html: string): string {
  const stripped = html
    // Remove script and style blocks entirely (they contain build hashes, nonces, etc.)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    // Remove HTML comments
    .replace(/<!--[\s\S]*?-->/g, '')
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
    .replace(/data-[\w-]+="[\d.,:T\-Z+]+"/gi, 'data-x="0"')
    // Collapse whitespace so minor formatting differences don't affect the hash
    .replace(/\s+/g, ' ')
    .trim();

  return crypto.createHash('sha256').update(stripped).digest('hex');
}
