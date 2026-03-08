/**
 * browserRenderer.ts
 * Singleton Playwright browser pool for rendering JavaScript-heavy pages.
 *
 * Controlled by env:
 *   PLAYWRIGHT_ENABLED=true          enable headless rendering (default: false)
 *   PLAYWRIGHT_MAX_PAGES=2           max concurrent page slots (default: 2)
 *   PLAYWRIGHT_PAGE_LIMIT=100        restart browser after N pages (default: 100)
 *   PLAYWRIGHT_TIMEOUT_MS=45000      page load timeout ms (default: 45000)
 */

export interface BrowserRenderResult {
  html: string;
  wordCount: number;
  timedOut: boolean;
  error?: string;
}

let browserInstance: any = null;
let pageCount = 0;
let inflightPages = 0;
let pageQueue: Array<() => void> = [];

const MAX_PAGES = parseInt(process.env.PLAYWRIGHT_MAX_PAGES || '2', 10);
const PAGE_LIMIT = parseInt(process.env.PLAYWRIGHT_PAGE_LIMIT || '100', 10);
const TIMEOUT_MS = parseInt(process.env.PLAYWRIGHT_TIMEOUT_MS || '45000', 10);

function isEnabled(): boolean {
  return process.env.PLAYWRIGHT_ENABLED === 'true';
}

async function getBrowser(): Promise<any> {
  if (browserInstance) return browserInstance;
  const { chromium } = await import('playwright-chromium');
  browserInstance = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-zygote',
      '--single-process',
    ],
  });
  pageCount = 0;
  console.log('[browserRenderer] Chromium launched');
  return browserInstance;
}

async function restartBrowser(): Promise<void> {
  if (browserInstance) {
    try { await browserInstance.close(); } catch {}
    browserInstance = null;
  }
  await getBrowser();
}

async function acquirePage(): Promise<() => void> {
  return new Promise((resolve) => {
    const tryAcquire = () => {
      if (inflightPages < MAX_PAGES) {
        inflightPages++;
        resolve(() => {
          inflightPages--;
          if (pageQueue.length > 0) {
            const next = pageQueue.shift()!;
            next();
          }
        });
      } else {
        pageQueue.push(tryAcquire);
      }
    };
    tryAcquire();
  });
}

function extractWordCount(text: string): number {
  return text.trim().split(/\s+/).filter(w => w.length > 0).length;
}

function extractStaticSnippet(html: string, maxChars = 200): string {
  // Strip tags, collapse whitespace, grab first meaningful text
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, maxChars) || '(empty)';
}

export async function renderWithBrowser(url: string): Promise<BrowserRenderResult> {
  if (!isEnabled()) {
    return { html: '', wordCount: 0, timedOut: false, error: 'PLAYWRIGHT_DISABLED' };
  }

  const releasePage = await acquirePage();
  let page: any = null;

  try {
    const browser = await getBrowser();
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (compatible; GenReadyBot/1.0; +https://genready.ai/bot)',
      viewport: { width: 1280, height: 800 },
    });

    page = await context.newPage();

    await page.goto(url, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });

    // Extra settle time for lazy-loaded components
    await page.waitForTimeout(800);

    const html = await page.content();
    const textContent = await page.evaluate(() => document.body?.innerText || '');
    const wordCount = extractWordCount(textContent);

    await context.close();
    pageCount++;

    if (pageCount >= PAGE_LIMIT) {
      console.log(`[browserRenderer] Page limit (${PAGE_LIMIT}) reached — restarting browser`);
      await restartBrowser();
    }

    return { html, wordCount, timedOut: false };
  } catch (err: any) {
    const isTimeout = err?.message?.includes('Timeout') || err?.message?.includes('timeout');
    console.warn(`[browserRenderer] Render failed for ${url}:`, err?.message?.slice(0, 120));

    try { if (page) await page.close(); } catch {}

    // Attempt browser restart on crash
    if (!isTimeout) {
      try { await restartBrowser(); } catch {}
    }

    return {
      html: '',
      wordCount: 0,
      timedOut: isTimeout,
      error: err?.message?.slice(0, 200),
    };
  } finally {
    releasePage();
  }
}

export function getBrowserRendererStatus() {
  return {
    enabled: isEnabled(),
    browserRunning: !!browserInstance,
    inflightPages,
    pageCount,
  };
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  if (browserInstance) {
    try { await browserInstance.close(); } catch {}
  }
});
