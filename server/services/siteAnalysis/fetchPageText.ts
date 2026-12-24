/**
 * Fetch a page for site discovery within one deadline that covers both the
 * headers and the body.
 *
 * fetchWithTimeout's timer stops once the headers arrive, and a plain
 * `response.text()` then waits as long as the remote server likes. Discovery
 * waits for every sample page before it finishes, so one page that dripped its
 * body for a minute held a whole run on "Scanning sitemap..." (hdrobots.com,
 * 2026-10-07). Every page read during discovery goes through here instead.
 */
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { readBoundedBody } from '../../utils/boundedBody';

/** Enough for any real HTML page or feed; discovery only classifies them. */
export const PAGE_TEXT_MAX_BYTES = 5 * 1024 * 1024;

type FetchImpl = (url: string, init: RequestInit, timeoutMs: number) => Promise<Response>;

interface FetchPageTextOptions {
  /** Checked before the body is read; a rejected type returns null. */
  accept?: (contentType: string) => boolean;
  maxBytes?: number;
  /** For tests. */
  fetchImpl?: FetchImpl;
}

/**
 * Returns the body, the content type and the address that answered after any
 * redirects, or null for a non-OK status or a
 * content type `accept` rejects. Throws when `timeoutMs` passes first.
 */
export async function fetchPageText(
  url: string,
  timeoutMs: number,
  options: FetchPageTextOptions = {},
): Promise<{ text: string; contentType: string; url: string } | null> {
  const { accept, maxBytes = PAGE_TEXT_MAX_BYTES, fetchImpl = fetchWithTimeout } = options;
  const deadline = Date.now() + timeoutMs;
  const response = await fetchImpl(url, {}, timeoutMs);
  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok || (accept && !accept(contentType))) {
    void response.body?.cancel().catch(() => undefined);
    return null;
  }
  const { body } = await readBoundedBody(response, maxBytes, deadline);
  return { text: body, contentType, url: response.url || url };
}
