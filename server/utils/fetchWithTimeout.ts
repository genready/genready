import { Agent } from 'undici';
import { GENREADY_BOT_USER_AGENT } from './crawlerIdentity';
import { resolveSafeIps } from './ipSafety';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export class UnsafeRedirectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRedirectError';
  }
}

/**
 * Validate a hop's URL and build a dispatcher pinned to the exact IP we just
 * verified is safe.
 *
 * Why pinning, not just a pre-check: a plain "resolve, check, then call
 * fetch()" leaves a DNS-rebinding gap — fetch() re-resolves the hostname
 * itself to connect, and a malicious/compromised DNS server can answer
 * differently between the two lookups (public IP for our check, private IP
 * for the real connection). Pinning means there's only ever one lookup: we
 * resolve, verify every candidate IP is safe, then force the actual socket
 * to dial that exact IP via a custom `lookup` on the dispatcher. The
 * original hostname is still what's sent as the Host header and used for
 * TLS SNI/certificate verification, so this doesn't break HTTPS.
 */
async function pinTarget(url: string, hop: 'initial' | 'redirect'): Promise<Agent> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeRedirectError(`Invalid URL: ${url}`);
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new UnsafeRedirectError(
      `Protocol '${parsed.protocol}' is not allowed. Only HTTP and HTTPS are permitted.`,
    );
  }

  const check = await resolveSafeIps(parsed.hostname);
  if (!check.safe || !check.ips || check.ips.length === 0) {
    const reason = check.reason || 'could not verify hostname safety';
    throw new UnsafeRedirectError(
      hop === 'initial'
        ? `Unsafe URL: ${reason}`
        : `This website redirects to an unsafe location (${reason}). The website may have a configuration issue or could be attempting to redirect to a private network.`,
    );
  }

  const pinned = check.ips[0];
  return new Agent({
    connect: {
      lookup: (_hostname, _opts, cb) => {
        cb(null, [{ address: pinned.address, family: pinned.family }]);
      },
    },
    // Single-use, short-lived: each hop gets its own pinned dispatcher, so
    // there's no reason to hold a connection pool open past the request.
    connections: 1,
    // 1, not 0. With 0 undici sends `Connection: close`, so the end of a body
    // is the end of the socket, and undici 7 asserts (`!this.paused`) when a
    // socket ends while its parser is paused: whenever the reader is a moment
    // behind the last chunk. The assertion is thrown in a socket event, where
    // nothing can catch it. With keep-alive a body ends by its length, and the
    // idle socket is closed after keepAliveTimeout.
    pipelining: 1,
    keepAliveTimeout: 1_000,
    keepAliveMaxTimeout: 1_000,
  });
}

/**
 * Where the time went.
 *
 * Only `serverResponseMs` describes the site being measured. The rest is our
 * own overhead plus the cost of following the site's redirects, and reporting
 * any of it as the site's response time is how a 36ms page came to be shown
 * to its owner as 204ms.
 */
export interface FetchTiming {
  /**
   * Time from issuing the final request to its response headers arriving.
   * This is the figure worth showing a site owner. It still includes the TLS
   * handshake for that hop, because each hop gets its own pinned, non-pooled
   * connection — so it is a server response time, not time to first byte, and
   * should not be labelled TTFB.
   */
  serverResponseMs: number;
  /** DNS resolution and IP-safety validation, summed across hops. Ours, not theirs. */
  dnsMs: number;
  /** How many redirects were followed before the final response. */
  redirectCount: number;
  /** Everything above, end to end. */
  totalMs: number;
}

/**
 * The caller's options, with GenReadyBot as the User-Agent when the caller set
 * none. Without it undici sends "node": robots.txt, the sitemap, llms.txt and
 * other files of a scan went out under a name a site owner cannot look up, and
 * a robots.txt served per user agent was read for the wrong name.
 */
function withCrawlerName(options: RequestInit): RequestInit {
  const headers = new Headers(options.headers);
  if (headers.has('user-agent')) return options;
  headers.set('user-agent', GENREADY_BOT_USER_AGENT);
  return { ...options, headers };
}

/**
 * Fetch with timeout using AbortController, reporting where the time went.
 *
 * Modern fetch API doesn't support timeout option directly, so we use
 * AbortController to implement timeouts properly. Also validates AND pins
 * every hop (initial request + each redirect) to prevent SSRF, including
 * DNS-rebinding attacks.
 *
 * With `allowRedirect`, a redirect gets a request only after a yes for its
 * address. A no, or a check that fails, throws.
 */
export async function fetchWithTiming(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 10000,
  maxRedirects: number = 5,
  allowRedirect?: (url: string) => Promise<boolean>,
): Promise<{ response: Response; timing: FetchTiming }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  let dnsMs = 0;
  let serverResponseMs = 0;
  const requestOptions = withCrawlerName(options);

  try {
    let currentUrl = url;
    let redirectCount = 0;

    while (redirectCount <= maxRedirects) {
      const pinStart = Date.now();
      const dispatcher = await pinTarget(currentUrl, redirectCount === 0 ? 'initial' : 'redirect');
      dnsMs += Date.now() - pinStart;

      // Measured per hop and overwritten each time, so what survives is the
      // hop that actually served the content.
      const requestStart = Date.now();
      const response = await fetch(currentUrl, {
        ...requestOptions,
        signal: controller.signal,
        redirect: 'manual',
        // `dispatcher` is a Node/undici fetch extension, not part of the DOM lib types.
        ...({ dispatcher } as Record<string, unknown>),
      });
      serverResponseMs = Date.now() - requestStart;

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error('Redirect response missing location header');
        }

        currentUrl = new URL(location, currentUrl).toString();
        redirectCount++;

        if (redirectCount > maxRedirects) {
          throw new Error(`Too many redirects (max: ${maxRedirects})`);
        }
        if (allowRedirect && !(await allowRedirect(currentUrl))) {
          throw new Error(`Redirect not allowed: ${currentUrl}`);
        }

        continue;
      }

      clearTimeout(timeoutId);
      return {
        response,
        timing: { serverResponseMs, dnsMs, redirectCount, totalMs: Date.now() - startedAt },
      };
    }

    throw new Error('Redirect loop detected');
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Request timeout after ${timeoutMs}ms`);
    }
    throw error;
  }
}

/**
 * Fetch with timeout, SSRF validation and per-hop IP pinning.
 *
 * The common case, for callers that only want the response. Use
 * `fetchWithTiming` when the breakdown matters.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 10000,
  maxRedirects: number = 5,
): Promise<Response> {
  const { response } = await fetchWithTiming(url, options, timeoutMs, maxRedirects);
  return response;
}

/**
 * One SSRF-guarded hop: validates and pins the URL like `fetchWithTiming`, but
 * never follows a redirect. A 3xx response is returned as it is, so the caller
 * can decide whether the `Location` is acceptable before making the next hop.
 */
export async function fetchSingleHop(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 10000,
  hop: 'initial' | 'redirect' = 'initial',
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const dispatcher = await pinTarget(url, hop);
    return await fetch(url, {
      ...withCrawlerName(options),
      signal: controller.signal,
      redirect: 'manual',
      ...({ dispatcher } as Record<string, unknown>),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Request timeout after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}
