/**
 * browserFetchGuard.ts
 * The network path for every request the headless browser makes while it
 * renders a scanned page (see browserRenderer.ts).
 *
 * Chromium must not fetch anything itself. With route.continue(), Chromium
 * follows a 3xx internally and never shows the next hop to the route
 * handler, so a public page could redirect the renderer to loopback or a
 * private host (security audit run-1). Instead, each request is fetched here:
 *
 * - through fetchSingleHop, which checks the host and pins the connection to
 *   the IP it checked (no DNS rebinding between check and connect), and never
 *   follows a redirect;
 * - with each body capped (MAX_RESOURCE_BYTES) and all bodies of one render
 *   capped (MAX_RENDER_BYTES), so a hostile site cannot fill this process;
 * - a sub-resource 3xx goes back to Chromium as it is, and Chromium sends the
 *   next hop as a new request through this guard again;
 * - a navigation 3xx is NOT re-routed by Chromium (it would fetch the next hop
 *   itself), so the navigation's chain is followed here, hop by hop, and only
 *   the final response goes back. Limitation: the document then keeps the
 *   pre-redirect URL. The start URL avoids that, because resolveStart runs
 *   its chain before page.goto and the page opens at the final URL.
 *
 * With allowNavigation, each address that the page itself goes to is checked
 * before its request: the start, a redirect, a script, a meta refresh. A no, or
 * a check that fails, blocks it, and the page opens no other window. Frames and
 * files of the page are not checked.
 */
import type { Request, Route } from 'playwright-chromium';
import { fetchSingleHop, UnsafeRedirectError } from '../utils/fetchWithTimeout';
import { readBoundedBytes } from '../utils/boundedBody';
import { resolveSafeIps } from '../utils/ipSafety';

/** Larger single responses are not passed to the browser (a page asset rarely exceeds 5 MB). */
export const MAX_RESOURCE_BYTES = 15 * 1024 * 1024;
/** Total body bytes one render may pass to the browser. */
export const MAX_RENDER_BYTES = 60 * 1024 * 1024;
/** Chromium stops at 20. */
export const MAX_REDIRECT_HOPS = 10;
/** Upstream fetches one render may have open at the same time. */
export const MAX_PARALLEL_FETCHES = 6;

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Set by fetch itself, hop-by-hop, or meaningless once the browser is not the client. */
const REQUEST_HEADERS_DROPPED = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'expect',
  'content-length',
  // fetch asks for the encodings it can decode and decodes the body itself.
  'accept-encoding',
]);
/** The body handed to the browser is already decoded and complete. */
const RESPONSE_HEADERS_DROPPED = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'set-cookie',
]);

interface HopInit {
  method: string;
  headers: Record<string, string>;
  body?: Buffer;
}

export interface FetchedHop {
  url: string;
  status: number;
  headers: Record<string, string>;
  setCookies: string[];
  body: Buffer;
  /** The next URL when this hop is a redirect. */
  location?: string;
}

export type HopResult =
  { ok: true; hop: FetchedHop } | { ok: false; blocked: boolean; reason: string };

const withoutHash = (url: string): string => url.split('#')[0];

function cookieNameValue(setCookie: string): [string, string] | null {
  const pair = setCookie.split(';')[0];
  const eq = pair.indexOf('=');
  if (eq <= 0) return null;
  return [pair.slice(0, eq).trim(), pair.slice(eq + 1).trim()];
}

function safeHostname(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** Asked for each address that the page itself goes to. */
export type AllowNavigation = (url: string) => Promise<boolean>;

/** What a navigation request opens: the page of the render, a frame in it, or another window. */
function navigationTarget(request: Request): 'page' | 'frame' | 'window' {
  try {
    const frame = request.frame();
    if (frame.parentFrame()) return 'frame';
    const page = frame.page();
    return page.context().pages()[0] === page ? 'page' : 'window';
  } catch {
    // Playwright has no frame yet for the first request of a new window.
    return 'window';
  }
}

export function createBrowserFetchGuard(opts: {
  renderUrl: string;
  timeoutMs: number;
  userAgent: string;
  allowNavigation?: AllowNavigation;
}) {
  const { renderUrl, timeoutMs, userAgent, allowNavigation } = opts;
  let renderBytes = 0;
  // Per hostname for this render, so many same-origin assets cost one check.
  const hostSafety = new Map<string, boolean>();
  const prefetched = new Map<string, FetchedHop>();

  /** Cheap first check with logging; fetchSingleHop checks again and pins. */
  async function isHostSafe(url: string): Promise<boolean> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return false;
    const cached = hostSafety.get(parsed.hostname);
    if (cached !== undefined) return cached;
    const check = await resolveSafeIps(parsed.hostname);
    hostSafety.set(parsed.hostname, check.safe);
    if (!check.safe) {
      console.warn(
        `[browserRenderer] Blocked request to unsafe host during render of ${renderUrl}: ${url} (${check.reason})`,
      );
    }
    return check.safe;
  }

  let openRequests = 0;
  const roomWaiters: Array<() => void> = [];

  /**
   * Room for one response body, taken before the request is sent. A request
   * reserves the full per-resource cap, because the decoded size is not known
   * until the body is read, and gives back what it did not use. Charging only
   * after the read let parallel requests each see the full budget (security
   * audit run-2).
   *
   * Four such reservations fill the render budget, so a fifth request that
   * starts while they are open waits for one to close. It used to go ahead
   * with no room and fail: a page that loads six scripts at once lost two of
   * them, and a Next.js page then showed its error screen. It waits before
   * sending, not with a response in hand: an unread response is a paused
   * parser, and a socket that ends on one trips an assertion inside undici.
   * When no request is open, what is left of the budget is all there is.
   */
  async function reserveRoom(): Promise<number> {
    while (MAX_RENDER_BYTES - renderBytes < MAX_RESOURCE_BYTES && openRequests > 0) {
      await new Promise<void>((resolve) => roomWaiters.push(resolve));
    }
    const room = Math.max(0, Math.min(MAX_RESOURCE_BYTES, MAX_RENDER_BYTES - renderBytes));
    renderBytes += room;
    openRequests++;
    return room;
  }

  function releaseRoom(room: number, used: number): void {
    renderBytes -= room - used;
    openRequests--;
    for (const wake of roomWaiters.splice(0)) wake();
  }

  async function fetchHop(
    url: string,
    init: HopInit,
    hop: 'initial' | 'redirect',
  ): Promise<HopResult> {
    if (!(await isHostSafe(url)))
      return { ok: false, blocked: true, reason: `blocked host: ${url}` };

    const room = await reserveRoom();
    let used = 0;
    try {
      let response: Response;
      try {
        response = await fetchSingleHop(
          url,
          { method: init.method, headers: init.headers, body: init.body },
          timeoutMs,
          hop,
        );
      } catch (error) {
        return {
          ok: false,
          blocked: error instanceof UnsafeRedirectError,
          reason: error instanceof Error ? error.message : 'fetch failed',
        };
      }

      const location = response.headers.get('location') ?? undefined;
      let body = Buffer.alloc(0);
      if (REDIRECT_STATUSES.has(response.status) && location) {
        void response.body?.cancel().catch(() => undefined);
      } else {
        try {
          const read = await readBoundedBytes(response, room, Date.now() + timeoutMs);
          if (read.truncated)
            return { ok: false, blocked: false, reason: `response too large: ${url}` };
          body = read.bytes;
          used = body.byteLength;
        } catch (error) {
          return {
            ok: false,
            blocked: false,
            reason: error instanceof Error ? error.message : 'read failed',
          };
        }
      }

      const headers: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        if (!RESPONSE_HEADERS_DROPPED.has(name)) headers[name] = value;
      });
      return {
        ok: true,
        hop: {
          url,
          status: response.status,
          headers,
          setCookies: response.headers.getSetCookie(),
          body,
          location,
        },
      };
    } finally {
      releaseRoom(room, used);
    }
  }

  /**
   * Follows a redirect chain hop by hop, each hop checked and pinned. Cookies
   * a hop sets go to later hops on the same host, and the ones set by the
   * final host reach the browser with the final response. `allow` is asked
   * before the request of every hop.
   */
  async function followRedirects(
    startUrl: string,
    init: HopInit,
    allow?: AllowNavigation,
  ): Promise<HopResult> {
    const cookiesByHost = new Map<string, Map<string, string>>();
    const setCookiesByHost = new Map<string, string[]>();
    let current = startUrl;
    for (let hopIndex = 0; hopIndex <= MAX_REDIRECT_HOPS; hopIndex++) {
      const host = safeHostname(current);
      if (!host) return { ok: false, blocked: false, reason: `invalid URL: ${current}` };
      if (allow && !(await allow(current).catch(() => false))) {
        return { ok: false, blocked: true, reason: `navigation not allowed: ${current}` };
      }
      const headers = { ...init.headers };
      const carried = cookiesByHost.get(host);
      if (carried?.size) {
        const extra = [...carried].map(([name, value]) => `${name}=${value}`).join('; ');
        headers.cookie = headers.cookie ? `${headers.cookie}; ${extra}` : extra;
      }
      const first = hopIndex === 0;
      const result = await fetchHop(
        current,
        { method: first ? init.method : 'GET', headers, body: first ? init.body : undefined },
        first ? 'initial' : 'redirect',
      );
      if (!result.ok) return result;

      const { hop } = result;
      for (const setCookie of hop.setCookies) {
        const pair = cookieNameValue(setCookie);
        if (!pair) continue;
        if (!cookiesByHost.has(host)) cookiesByHost.set(host, new Map());
        cookiesByHost.get(host)!.set(pair[0], pair[1]);
        setCookiesByHost.set(host, [...(setCookiesByHost.get(host) ?? []), setCookie]);
      }
      if (!hop.location || !REDIRECT_STATUSES.has(hop.status)) {
        return { ok: true, hop: { ...hop, setCookies: setCookiesByHost.get(host) ?? [] } };
      }
      try {
        current = new URL(hop.location, current).href;
      } catch {
        return { ok: false, blocked: false, reason: `malformed redirect Location from ${current}` };
      }
    }
    return { ok: false, blocked: false, reason: `too many redirects from ${startUrl}` };
  }

  function toFulfill(hop: FetchedHop) {
    const headers = { ...hop.headers };
    // Playwright splits a newline-joined set-cookie value into separate headers.
    if (hop.setCookies.length) headers['set-cookie'] = hop.setCookies.join('\n');
    return { status: hop.status, headers, body: hop.body };
  }

  /**
   * Resolves the start URL's redirects before page.goto, so the page opens at
   * the final URL. The final response is kept and served to that navigation.
   */
  async function resolveStart(
    url: string,
  ): Promise<{ ok: true; url: string } | { ok: false; reason: string }> {
    const init: HopInit = {
      method: 'GET',
      headers: {
        'user-agent': userAgent,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
      },
    };
    const result = await followRedirects(url, init, allowNavigation);
    if (!result.ok) return { ok: false, reason: result.reason };
    prefetched.set(withoutHash(result.hop.url), result.hop);
    return { ok: true, url: result.hop.url };
  }

  // At most MAX_PARALLEL_FETCHES upstream fetches per render; the rest wait.
  // A page that fires hundreds of requests at once cannot hold that many
  // sockets and buffers in this process (security audit run-2).
  let activeFetches = 0;
  const waiting: Array<() => void> = [];
  async function withFetchSlot<T>(work: () => Promise<T>): Promise<T> {
    if (activeFetches >= MAX_PARALLEL_FETCHES) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    activeFetches++;
    try {
      return await work();
    } finally {
      activeFetches--;
      waiting.shift()?.();
    }
  }

  async function handleRoute(route: Route): Promise<void> {
    const request = route.request();
    // Video and audio can be huge and add nothing to the page text.
    if (request.resourceType() === 'media') return route.abort('blockedbyclient');
    try {
      const isNavigation = request.isNavigationRequest();
      const key = withoutHash(request.url());
      const ready = isNavigation ? prefetched.get(key) : undefined;
      if (ready) {
        prefetched.delete(key);
        return await route.fulfill(toFulfill(ready));
      }
      const target = isNavigation && allowNavigation ? navigationTarget(request) : 'frame';
      if (target === 'window') return await route.abort('blockedbyclient');

      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(await request.allHeaders())) {
        if (!name.startsWith(':') && !REQUEST_HEADERS_DROPPED.has(name)) headers[name] = value;
      }
      const init: HopInit = {
        method: request.method(),
        headers,
        body: request.postDataBuffer() ?? undefined,
      };
      const result = await withFetchSlot(() =>
        isNavigation
          ? followRedirects(request.url(), init, target === 'page' ? allowNavigation : undefined)
          : fetchHop(request.url(), init, 'initial'),
      );
      if (!result.ok) return await route.abort(result.blocked ? 'blockedbyclient' : 'failed');
      return await route.fulfill(toFulfill(result.hop));
    } catch {
      // The page closed while the request was in flight.
      return route.abort('failed').catch(() => undefined);
    }
  }

  return { isHostSafe, resolveStart, handleRoute };
}
