import { Agent } from 'undici';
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
    pipelining: 0,
    keepAliveTimeout: 1_000,
    keepAliveMaxTimeout: 1_000,
  });
}

/**
 * Fetch with timeout using AbortController.
 * Modern fetch API doesn't support timeout option directly,
 * so we use AbortController to implement timeouts properly.
 * Also validates AND pins every hop (initial request + each redirect) to
 * prevent SSRF, including DNS-rebinding attacks.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 10000,
  maxRedirects: number = 5,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = url;
    let redirectCount = 0;

    while (redirectCount <= maxRedirects) {
      const dispatcher = await pinTarget(currentUrl, redirectCount === 0 ? 'initial' : 'redirect');

      const response = await fetch(currentUrl, {
        ...options,
        signal: controller.signal,
        redirect: 'manual',
        // `dispatcher` is a Node/undici fetch extension, not part of the DOM lib types.
        ...({ dispatcher } as Record<string, unknown>),
      });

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

        continue;
      }

      clearTimeout(timeoutId);
      return response;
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
