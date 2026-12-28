/**
 * browserRenderer.ts
 * Singleton Playwright browser pool for rendering JavaScript-heavy pages.
 *
 * Controlled by env:
 *   PLAYWRIGHT_ENABLED=true          enable headless rendering (default: false)
 *   PLAYWRIGHT_MAX_PAGES=3           max concurrent page slots (default: MAX_CONCURRENT_JOBS)
 *   PLAYWRIGHT_PAGE_LIMIT=100        restart browser after N pages (default: 100)
 *   PLAYWRIGHT_TIMEOUT_MS=30000      page.goto() timeout ms (default: 30000)
 *   PLAYWRIGHT_RENDER_TIMEOUT_MS=45000  overall render timeout ms (default: 45000)
 *   PLAYWRIGHT_ACQUIRE_TIMEOUT_MS=30000 page slot wait timeout ms (default: 30000)
 *
 * SSRF note: unlike fetchWithTimeout.ts, Playwright/Chromium does its own DNS
 * resolution and redirect-following — it never goes through fetchWithTimeout,
 * so it needs its own guard. We validate the initial URL up front (fail fast,
 * no browser context spun up for an obviously-unsafe target) AND intercept
 * every request Chromium makes for this page via context.route() and fetch it
 * in browserFetchGuard.ts instead (checked, DNS-pinned, size-capped, every
 * redirect hop checked). A route.continue() is not enough: Chromium then
 * follows a 3xx internally and never shows the next hop to the route handler.
 * WebSockets and service workers bypass context.route(), so WebSockets get a
 * host check and service workers are blocked.
 */
import type { Browser, BrowserContext, Page } from 'playwright-chromium';
import { resolveSafeIps } from '../utils/ipSafety';
import { CONSENT_AND_DIALOG_SELECTORS } from '../utils/pageText';
import { createBrowserFetchGuard, type AllowNavigation } from './browserFetchGuard';
import { createRenderSlots } from './renderSlots';
import { GENREADY_BOT_USER_AGENT } from '../utils/crawlerIdentity';
import { MAX_CONCURRENT_JOBS } from '../workers/analysis/config';
import { PAGE_TEXT_MAX_BYTES } from './siteAnalysis/fetchPageText';

/**
 * tsx (npm run dev) compiles with esbuild's keepNames, which wraps named
 * functions in `__name(fn, "name")`. Functions passed to page.evaluate run in
 * the page, where that helper doesn't exist, so every render failed in dev.
 * The production bundle doesn't use keepNames; this no-op stand-in makes dev match.
 */
export async function defineKeepNamesHelper(context: BrowserContext): Promise<void> {
  await context.addInitScript({ content: 'globalThis.__name ??= (target) => target;' });
}

/** Consent banners and dialogs (see utils/pageText): left out of the visible text. */
const CONSENT_AND_DIALOG_SELECTOR = CONSENT_AND_DIALOG_SELECTORS.join(',');

/** Runs inside the page: innerText with `selector` hidden by a stylesheet that is removed again. */
function innerTextWithout(selector: string): string {
  const style = document.createElement('style');
  style.textContent = `${selector} { display: none !important; }`;
  (document.head ?? document.documentElement).appendChild(style);
  try {
    return document.body?.innerText ?? '';
  } finally {
    style.remove();
  }
}

/**
 * What a visitor sees on the rendered page, leaving out consent banners and
 * dialogs. Empty when the page can no longer be read (a client-side navigation
 * or a crash), so an otherwise finished render is kept.
 */
export async function readPageVisibleText(page: Page): Promise<string> {
  try {
    return await page.evaluate(innerTextWithout, CONSENT_AND_DIALOG_SELECTOR);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[browserRenderer] Could not read the page's visible text: ${message.slice(0, 200)}`,
    );
    return '';
  }
}

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const BOT_USER_AGENT = GENREADY_BOT_USER_AGENT;

async function isRequestUrlSafe(url: string): Promise<{ safe: boolean; reason?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { safe: false, reason: `Invalid URL: ${url}` };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { safe: false, reason: `Protocol '${parsed.protocol}' is not allowed` };
  }

  const check = await resolveSafeIps(parsed.hostname);
  return { safe: check.safe, reason: check.reason };
}

export interface BrowserRenderResult {
  html: string;
  wordCount: number;
  /** What a visitor sees (see readPageVisibleText). Empty when rendering failed. */
  visibleText: string;
  timedOut: boolean;
  error?: string;
  /** HTTP status of the navigation response, when one completed. */
  status?: number;
  /** Time spent waiting for a page slot, in ms. */
  waitMs?: number;
  /** Time from getting the slot to the end of the render, in ms. 0 when no slot was held. */
  renderMs?: number;
}

let browserInstance: any = null;
let pageCount = 0;
let browserStarting: Promise<any> | null = null;

/**
 * One page slot for each scan that can run at once, so a scan never waits
 * for another scan's render. Site scans use the same slots, so a render can
 * still wait. A third slot costs about 300 MB of Chromium memory: in a test
 * with 9 pages and 3 parallel renders, the peak was 1,070 MB with 2 slots and
 * 1,373 MB with 3.
 */
const MAX_PAGES = parseInt(process.env.PLAYWRIGHT_MAX_PAGES || String(MAX_CONCURRENT_JOBS), 10);
const PAGE_LIMIT = parseInt(process.env.PLAYWRIGHT_PAGE_LIMIT || '100', 10);
const GOTO_TIMEOUT_MS = parseInt(process.env.PLAYWRIGHT_TIMEOUT_MS || '30000', 10);
/**
 * After the page has loaded, how long to wait for the network to go quiet.
 * Chat widgets, live analytics and polling never go quiet, so this wait is
 * short and its expiry is not an error: the page is read as it is.
 */
const NETWORK_IDLE_WAIT_MS = parseInt(process.env.PLAYWRIGHT_NETWORK_IDLE_WAIT_MS || '5000', 10);
const RENDER_TIMEOUT_MS = parseInt(process.env.PLAYWRIGHT_RENDER_TIMEOUT_MS || '45000', 10);
/**
 * How long a render waits for a page slot. A scan only fails after 10 minutes,
 * so a longer wait costs time, not the scan. In production the longest render
 * in 7 days took 31 s.
 */
const ACQUIRE_TIMEOUT_MS = parseInt(process.env.PLAYWRIGHT_ACQUIRE_TIMEOUT_MS || '30000', 10);

export function isBrowserEnabled(): boolean {
  return process.env.PLAYWRIGHT_ENABLED === 'true';
}

/** Race a promise against a timeout. Rejects with a TimeoutError on expiry. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout: ${label} exceeded ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** A new browser. The caller closes it. The setup check of a self-hosted copy uses it too. */
export async function launchChromium(): Promise<Browser> {
  const { chromium } = await import('playwright-chromium');
  return chromium.launch({
    headless: true,
    // Playwright's own signal handlers close the browser and exit the
    // process with code 130 at once. The app decides when to exit: it
    // waits for running scans first (gracefulShutdown in server/index.ts).
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
}

export async function getBrowser(): Promise<any> {
  if (browserInstance) {
    // Health check: verify the browser process is still alive
    try {
      // Playwright exposes isConnected() on browser instances
      if (typeof browserInstance.isConnected === 'function' && !browserInstance.isConnected()) {
        console.warn('[browserRenderer] Browser disconnected — restarting');
        browserInstance = null;
      }
    } catch {
      console.warn('[browserRenderer] Browser health check failed — restarting');
      browserInstance = null;
    }
  }

  if (browserInstance) return browserInstance;

  // Prevent multiple concurrent browser launches (race condition during restart)
  if (browserStarting) return browserStarting;

  browserStarting = (async () => {
    try {
      browserInstance = await launchChromium();
      pageCount = 0;
      console.log('[browserRenderer] Chromium launched');
      return browserInstance;
    } finally {
      browserStarting = null;
    }
  })();

  return browserStarting;
}

async function forceBrowserKill(): Promise<void> {
  const old = browserInstance;
  browserInstance = null;
  pageCount = 0;
  if (old) {
    try {
      await withTimeout(old.close(), 5000, 'browser.close');
    } catch {}
  }
  // Kill any orphaned Chromium processes spawned by Playwright
  try {
    const { execSync } = await import('child_process');
    execSync('pkill -f "chrome-headless-shell.*playwright" 2>/dev/null || true', { timeout: 3000 });
  } catch {}
}

/** Closes a render's context. False when the close failed or timed out (hung browser). */
async function closeContext(context: any, ms: number, label: string): Promise<boolean> {
  if (!context) return true;
  try {
    await withTimeout(context.close(), ms, label);
    return true;
  } catch {
    return false;
  }
}

async function restartBrowser(): Promise<void> {
  await forceBrowserKill();
  await getBrowser();
}

const pageSlots = createRenderSlots({ max: MAX_PAGES, acquireTimeoutMs: ACQUIRE_TIMEOUT_MS });

function acquirePage(): Promise<() => void> {
  return pageSlots.acquire();
}

function extractWordCount(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
}

interface RenderOptions {
  /** GenReadyBot when not set. */
  userAgent?: string;
  /** Asked for each address that the page itself goes to. Without it, every public address is fine. */
  allowNavigation?: AllowNavigation;
}

/**
 * Render a page in the headless browser. The result says how long the render
 * waited for a page slot and how long the render itself took.
 */
export async function renderWithBrowser(
  url: string,
  options: RenderOptions = {},
): Promise<BrowserRenderResult> {
  const startedAt = Date.now();
  const clock: RenderClock = {};
  const result = await renderInSlot(url, options, clock);
  const endedAt = Date.now();
  return {
    ...result,
    waitMs: (clock.slotAt ?? endedAt) - startedAt,
    renderMs: clock.slotAt === undefined ? 0 : endedAt - clock.slotAt,
  };
}

/** When the render got its page slot. Unset when it never got one. */
interface RenderClock {
  slotAt?: number;
}

async function renderInSlot(
  url: string,
  options: RenderOptions,
  clock: RenderClock,
): Promise<BrowserRenderResult> {
  // GenReadyBot, unless a site of the user refused that name and the page is read with a browser name.
  const userAgent = options.userAgent ?? BOT_USER_AGENT;
  if (!isBrowserEnabled()) {
    return {
      html: '',
      wordCount: 0,
      visibleText: '',
      timedOut: false,
      error: 'PLAYWRIGHT_DISABLED',
    };
  }

  // Fail fast on an obviously-unsafe target before spending a page slot or
  // spinning up a browser context. The per-request route guard below is the
  // real enforcement (with followRedirects for navigations); this is cheap triage.
  const initialCheck = await isRequestUrlSafe(url);
  if (!initialCheck.safe) {
    console.warn(`[browserRenderer] Refusing to render unsafe URL ${url}: ${initialCheck.reason}`);
    return {
      html: '',
      wordCount: 0,
      visibleText: '',
      timedOut: false,
      error: `Unsafe URL: ${initialCheck.reason}`,
    };
  }

  let releasePage: (() => void) | null = null;
  let context: any = null;

  try {
    releasePage = await acquirePage();
    clock.slotAt = Date.now();
  } catch (err: any) {
    console.warn(`[browserRenderer] Could not acquire page slot for ${url}:`, err?.message);
    return {
      html: '',
      wordCount: 0,
      visibleText: '',
      timedOut: true,
      error: err?.message?.slice(0, 200),
    };
  }

  // Wrap the entire render operation in an overall timeout
  let browser: any = null;
  const renderPromise = (async (): Promise<BrowserRenderResult> => {
    try {
      browser = await getBrowser();
      context = await browser.newContext({
        userAgent,
        viewport: { width: 1280, height: 800 },
        // Service worker requests would not pass through the route guard.
        serviceWorkers: 'block',
      });
      await defineKeepNamesHelper(context);

      // SSRF guard: Chromium fetches nothing itself. Every request goes
      // through browserFetchGuard, which checks and pins each hop, follows
      // navigation redirects hop by hop, and caps body sizes.
      const guard = createBrowserFetchGuard({
        renderUrl: url,
        timeoutMs: GOTO_TIMEOUT_MS,
        userAgent,
        allowNavigation: options.allowNavigation,
      });
      await context.route('**/*', (route: any) => guard.handleRoute(route));

      // context.route() never sees WebSocket connections. Apply the host check.
      await context.routeWebSocket('**/*', async (ws: any) => {
        if (await guard.isHostSafe(ws.url().replace(/^ws/, 'http'))) {
          ws.connectToServer();
        } else {
          ws.close();
        }
      });

      const page = await context.newPage();

      // Resolve the start URL's redirects first, so the page opens at the
      // final URL. Relative assets and same-origin requests then resolve the
      // way they do for a visitor. A failure here (blocked hop, unreachable
      // site, malformed Location) is a result, not a browser crash.
      const start = await guard.resolveStart(url);
      if (!start.ok) {
        try {
          await withTimeout(context.close(), 5000, 'context.close');
        } catch {}
        context = null;
        return {
          html: '',
          wordCount: 0,
          visibleText: '',
          timedOut: false,
          error: start.reason.slice(0, 200),
        };
      }

      // Two waits: the full timeout for the page to load, then a short one for
      // late requests to settle. A page that never goes quiet keeps what it
      // loaded instead of failing the whole render.
      const gotoResponse = await page.goto(start.url, {
        waitUntil: 'load',
        timeout: GOTO_TIMEOUT_MS,
      });
      try {
        await page.waitForLoadState('networkidle', { timeout: NETWORK_IDLE_WAIT_MS });
      } catch (e: any) {
        if (!String(e?.message ?? '').includes('Timeout')) throw e;
        console.log(
          `[browserRenderer] Network still busy after ${NETWORK_IDLE_WAIT_MS}ms for ${url} — reading the page as loaded`,
        );
      }

      // --- Scroll + DOM stabilization (max 10s) ---
      const scrollStart = Date.now();
      const SCROLL_STABILIZE_TIMEOUT = 10_000;
      const MAX_SCROLL_STEPS = 20; // guard against infinite-scroll pages

      try {
        await Promise.race([
          (async () => {
            // 1. Scroll to bottom incrementally to trigger lazy loading
            const viewportHeight = await page.evaluate(() => window.innerHeight);
            const totalHeight = await page.evaluate(() => document.body?.scrollHeight ?? 0);
            let scrolled = 0;
            let step = 0;

            while (scrolled < totalHeight) {
              scrolled += viewportHeight;
              await page.evaluate((y: number) => window.scrollTo(0, y), scrolled);
              step++;
              await page.waitForTimeout(250);

              // Re-check height — page may have grown (infinite scroll)
              const newHeight = await page.evaluate(() => document.body?.scrollHeight ?? 0);
              if (
                newHeight > totalHeight &&
                Date.now() - scrollStart < SCROLL_STABILIZE_TIMEOUT - 2000
              ) {
                // Page grew but we still have time budget — keep going
              }
              if (scrolled >= newHeight) break;
              if (step >= MAX_SCROLL_STEPS) break; // cap scroll depth on infinite-scroll pages
              if (Date.now() - scrollStart > SCROLL_STABILIZE_TIMEOUT - 2000) break; // leave 2s for stabilization
            }

            console.log(
              `[browserRenderer] Scrolled ${step} steps (${scrolled}px) for ${url} in ${Date.now() - scrollStart}ms`,
            );

            // 2. Wait for visible content to stabilize (innerText length stops changing)
            // This is more reliable than MutationObserver for detecting when all
            // JS-rendered content has actually appeared in the DOM.
            const stabilizeStart = Date.now();
            await page.evaluate(() => {
              return new Promise<void>((resolve) => {
                let lastLength = document.body?.innerText.length ?? 0;
                let stableCount = 0;
                const STABLE_THRESHOLD = 3; // 3 consecutive checks with no change
                const CHECK_INTERVAL = 200; // ms between checks
                const MAX_WAIT = 5000; // hard cap
                const start = Date.now();
                const check = () => {
                  if (Date.now() - start > MAX_WAIT) {
                    resolve();
                    return;
                  }
                  const currentLength = document.body?.innerText.length ?? 0;
                  if (currentLength === lastLength) {
                    stableCount++;
                    if (stableCount >= STABLE_THRESHOLD) {
                      resolve();
                      return;
                    }
                  } else {
                    stableCount = 0;
                    lastLength = currentLength;
                  }
                  setTimeout(check, CHECK_INTERVAL);
                };
                setTimeout(check, CHECK_INTERVAL);
              });
            });
            console.log(
              `[browserRenderer] Content stabilized in ${Date.now() - stabilizeStart}ms for ${url}`,
            );

            // 3. Scroll back to top
            await page.evaluate(() => window.scrollTo(0, 0));
          })(),
          // Hard cap for the entire scroll+stabilize phase
          new Promise<void>((_, reject) =>
            setTimeout(
              () => reject(new Error('scroll-stabilize-timeout')),
              SCROLL_STABILIZE_TIMEOUT,
            ),
          ),
        ]);
      } catch (e: any) {
        if (e?.message === 'scroll-stabilize-timeout') {
          console.warn(
            `[browserRenderer] Scroll+stabilize hit ${SCROLL_STABILIZE_TIMEOUT}ms cap for ${url}`,
          );
          // Scroll back to top even on timeout
          try {
            await page.evaluate(() => window.scrollTo(0, 0));
          } catch {}
        } else {
          throw e; // re-throw unexpected errors
        }
      }

      console.log(
        `[browserRenderer] Total scroll+stabilize: ${Date.now() - scrollStart}ms for ${url}`,
      );
      // --- End scroll + DOM stabilization ---

      // The rendered DOM gets the same bound as a fetched page (audit run-3):
      // a script can build a DOM far larger than the 5 MiB static cap, and
      // every text pass after this runs on the shared event loop.
      const content = await page.content();
      const tooLarge = Buffer.byteLength(content) > PAGE_TEXT_MAX_BYTES;
      const html = tooLarge ? '' : content;
      const visibleText = tooLarge ? '' : await readPageVisibleText(page);
      const wordCount = extractWordCount(visibleText);

      // Close context with a timeout to avoid hanging on dead browsers
      try {
        await withTimeout(context.close(), 5000, 'context.close');
      } catch {}
      context = null;
      pageCount++;

      if (pageCount >= PAGE_LIMIT) {
        console.log(`[browserRenderer] Page limit (${PAGE_LIMIT}) reached — restarting browser`);
        await restartBrowser();
      }

      return {
        html,
        wordCount,
        visibleText,
        timedOut: false,
        status: gotoResponse?.status(),
        // Not a throw: the result keeps the HTTP status of the page.
        ...(tooLarge ? { error: 'RENDERED_HTML_TOO_LARGE' } : {}),
      };
    } catch (err: any) {
      const msg = err?.message || '';
      const isTimeout = msg.includes('Timeout') || msg.includes('timeout');
      console.warn(`[browserRenderer] Render failed for ${url}:`, msg.slice(0, 150));

      // Clean up context with timeout — never block on a dead browser
      const contextClosed = await closeContext(context, 3000, 'context.close-cleanup');
      context = null;

      // A page error (a page script, a missing body) closes only this
      // render's context. The shared browser serves other users' renders and
      // PDF exports, so restart it only when it is gone or hung, and only if
      // no other render has restarted it already.
      if (browser && browserInstance === browser && (!contextClosed || !browser.isConnected())) {
        console.warn('[browserRenderer] Browser appears crashed — force-killing and restarting');
        await forceBrowserKill();
      }

      return {
        html: '',
        wordCount: 0,
        visibleText: '',
        timedOut: isTimeout,
        error: msg.slice(0, 200),
      };
    }
  })();

  try {
    return await withTimeout(renderPromise, RENDER_TIMEOUT_MS, `overall render of ${url}`);
  } catch (err: any) {
    // Overall timeout fired — the browser is likely hung. Force-kill everything.
    console.error(`[browserRenderer] OVERALL TIMEOUT (${RENDER_TIMEOUT_MS}ms) hit for ${url}`);
    // Kill only a browser that is hung: no context yet (launch or newContext
    // hung), a context that will not close, or a lost connection. And never
    // one that another render has already replaced.
    const hung =
      !browser ||
      (browserInstance === browser &&
        (!context ||
          !(await closeContext(context, 2000, 'context.close-emergency')) ||
          !browser.isConnected()));
    if (hung) await forceBrowserKill();
    return {
      html: '',
      wordCount: 0,
      visibleText: '',
      timedOut: true,
      error: `Overall render timeout (${RENDER_TIMEOUT_MS}ms)`,
    };
  } finally {
    if (releasePage) releasePage();
  }
}

export function getBrowserRendererStatus() {
  return {
    enabled: isBrowserEnabled(),
    browserRunning: !!browserInstance,
    maxPages: MAX_PAGES,
    slotWaitLimitMs: ACQUIRE_TIMEOUT_MS,
    inflightPages: pageSlots.inflight,
    waitingPages: pageSlots.waiting,
    pageCount,
  };
}

/**
 * Close the browser. The app calls this at the end of its shutdown, after the
 * running scans are done: closing it on the signal itself failed every scan
 * that was still in a render.
 */
export async function closeBrowser(): Promise<void> {
  const old = browserInstance;
  browserInstance = null;
  pageCount = 0;
  if (!old) return;
  try {
    await withTimeout(old.close(), 5000, 'browser.close');
  } catch {
    // A browser that will not close goes with the process.
  }
}
