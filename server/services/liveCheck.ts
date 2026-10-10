/**
 * Does the live site serve what the plugin applied? The answer also says
 * whether a CDN copy is the reason it does not.
 *
 * The comparison is exact: the sha256 of the bytes the site sent, with no
 * trimming, line-ending or encoding changes. The plugin hashes the exact
 * content it applied, so any normalisation here would hide a real difference.
 */
import { createHash } from 'node:crypto';
import { fetchSingleHop } from '../utils/fetchWithTimeout';
import { VERIFIER_USER_AGENT } from '../utils/verifierUserAgent';

const MAX_BYTES = 512_000;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
export const MAX_PATH_LENGTH = 2048;

export interface LiveCheckResult {
  status: number | null;
  match: boolean;
  cache: { age: number | null; cfCacheStatus: string | null };
}

/** The result for a site we could not reach, or refused to reach. */
export const NOT_LIVE: LiveCheckResult = Object.freeze({
  status: null,
  match: false,
  cache: Object.freeze({ age: null, cfCacheStatus: null }),
}) as LiveCheckResult;

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

/** A path on the site itself (with an optional query), or null if it is anything else. */
export function safeSitePath(path: string): string | null {
  if (path.length > MAX_PATH_LENGTH || CONTROL_CHARS.test(path)) return null;
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  try {
    const u = new URL(path, 'http://internal.invalid');
    if (u.origin !== 'http://internal.invalid') return null;
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

/** Reads at most `maxBytes` of the body as raw bytes; `truncated` when there was more. */
async function readBytes(
  response: Response,
  maxBytes: number,
  deadline: number,
): Promise<{ bytes: Buffer; truncated: boolean }> {
  if (!response.body) return { bytes: Buffer.alloc(0), truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Body read timeout');
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Body read timeout')), remaining);
      });
      const { done, value } = await Promise.race([reader.read(), timeout]).finally(() =>
        clearTimeout(timer),
      );
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return { bytes: Buffer.concat(chunks), truncated: true };
      }
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  }
  return { bytes: Buffer.concat(chunks), truncated: false };
}

const stripWww = (host: string) => host.toLowerCase().replace(/^www\./, '');

/** A redirect target we accept: https, default port, no credentials, same site or its www/apex twin. */
function isSameSiteHop(next: URL, siteHost: string): boolean {
  return (
    next.protocol === 'https:' &&
    (next.port === '' || next.port === '443') &&
    next.username === '' &&
    next.password === '' &&
    stripWww(next.hostname) === stripWww(siteHost)
  );
}

/**
 * Fetches `path` on `origin` and compares it with `expectedSha256`.
 * Throws if the request cannot be made; the caller decides what that means.
 */
export async function liveCheck(
  origin: string,
  path: string,
  expectedSha256: string,
): Promise<LiveCheckResult> {
  const site = new URL(origin);
  const safe = safeSitePath(path);
  if (!safe) throw new Error('Unsafe path');
  const target = new URL(safe, site.origin);
  // Defence in depth: whatever the path was, the host is the site's host.
  if (target.origin !== site.origin) throw new Error('Path leaves the site');

  // No cache-busting query: a stale CDN copy is exactly what we look for.
  // One deadline covers every hop and the body read.
  const deadline = Date.now() + TIMEOUT_MS;
  let url = target;
  let response: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Live check timeout');
    response = await fetchSingleHop(
      url.toString(),
      { headers: { 'User-Agent': VERIFIER_USER_AGENT, Accept: '*/*' } },
      remaining,
      hop === 0 ? 'initial' : 'redirect',
    );
    if (response.status < 300 || response.status >= 400) break;
    const location = response.headers.get('location');
    void response.body?.cancel().catch(() => undefined);
    if (!location || hop === MAX_REDIRECTS) throw new Error('Redirect refused');
    const next = new URL(location, url);
    if (!isSameSiteHop(next, site.hostname)) throw new Error('Redirect leaves the site');
    url = next;
  }
  if (!response) throw new Error('No response');
  const ageHeader = response.headers.get('age');
  const cache = {
    age: ageHeader !== null && /^\d+$/.test(ageHeader) ? Number(ageHeader) : null,
    cfCacheStatus: response.headers.get('cf-cache-status'),
  };
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    return { status: response.status, match: false, cache };
  }
  const { bytes, truncated } = await readBytes(response, MAX_BYTES, deadline);
  const digest = createHash('sha256').update(bytes).digest('hex');
  return { status: response.status, match: !truncated && digest === expectedSha256, cache };
}
