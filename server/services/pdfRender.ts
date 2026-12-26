/**
 * The single Playwright renderer behind every PDF export, so header/footer
 * chrome, the ready-flag wait, cookie forwarding, page options and caching
 * exist exactly once.
 */
import { createHash } from 'crypto';
import { getBrowser } from './browserRenderer';
import { loopbackHost } from '../utils/loopbackHost';
import { readCachedPdf, writeCachedPdf, type PdfCacheKey } from '../utils/pdfCache';
import type { ResolvedBranding } from '../utils/pdfBranding';

export interface RenderPdfOptions {
  /** Print route path, e.g. "/print/site-analysis/<id>". No host. */
  printPath: string;
  branding: ResolvedBranding;
  cache: Omit<PdfCacheKey, 'whiteLabel' | 'brandTag'>;
  /** Shown in the running header. */
  documentDomain: string;
  /** Shown in the running footer. */
  documentDate: string;
  /** Forwarded so the print route can read the requester's own data. */
  authToken?: string;
  /**
   * More cookies for the headless page only, e.g. the print token of a client
   * report. They never reach a URL, a log line or the cache key.
   */
  extraCookies?: { name: string; value: string; path?: string }[];
  /** How long the page may take to load. Default 25000. */
  gotoTimeoutMs?: number;
}

/** Short hash of every branding slot, so any branding edit busts the cache. */
export function brandTagFor(branding: ResolvedBranding): string {
  return createHash('sha1').update(JSON.stringify(branding)).digest('hex').slice(0, 8);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CHROME_STYLE =
  "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; " +
  'width: 100%; font-size: 8px; color: #94a3b8; padding: 0 15mm; ' +
  'display: flex; justify-content: space-between; align-items: center;';

/**
 * The cookies of the headless page: the login of the requester (path /) and
 * the extra cookies, each on its own path (default /). A cookie with a narrow
 * path, like the print token, is sent to that part of the site only.
 */
export function cookiesFor(options: Pick<RenderPdfOptions, 'authToken' | 'extraCookies'>) {
  return [
    ...(options.authToken ? [{ name: 'auth-token', value: options.authToken }] : []),
    ...(options.extraCookies ?? []),
  ].map(({ path, ...cookie }) => ({
    ...cookie,
    domain: loopbackHost(),
    path: path ?? '/',
    httpOnly: true,
    sameSite: 'Lax' as const,
  }));
}

function cacheKeyOf(options: Pick<RenderPdfOptions, 'cache' | 'branding'>): PdfCacheKey {
  return {
    ...options.cache,
    whiteLabel: options.branding.variant === 'whitelabel',
    brandTag: brandTagFor(options.branding),
  };
}

/**
 * The cached PDF of these options, or null. The same key as renderPdf, so a
 * caller can answer a cached file without waiting for a render slot.
 */
export function readRenderCache(
  options: Pick<RenderPdfOptions, 'cache' | 'branding'>,
): Promise<Buffer | null> {
  return readCachedPdf(cacheKeyOf(options));
}

export async function renderPdf(
  options: RenderPdfOptions,
): Promise<{ pdf: Buffer; cached: boolean }> {
  const key = cacheKeyOf(options);

  const hit = await readCachedPdf(key);
  if (hit) return { pdf: hit, cached: true };

  const port = parseInt(process.env.PORT || '5000', 10);
  const url = `http://${loopbackHost()}:${port}${options.printPath}`;

  const headerTemplate = `<div style="${CHROME_STYLE}">
    <span style="font-weight: 600; color: #64748b; letter-spacing: 0.5px;">${escapeHtml(
      options.branding.headerLabel,
    )}</span>
    <span>${escapeHtml(options.documentDomain)}</span>
  </div>`;

  const footerTemplate = `<div style="${CHROME_STYLE}">
    <span>${escapeHtml(options.branding.footerLabel)}</span>
    <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
    <span>${escapeHtml(options.documentDate)}</span>
  </div>`;

  let page: any = null;
  try {
    const browser = await getBrowser();
    page = await browser.newPage();

    const cookies = cookiesFor(options);
    if (cookies.length > 0) await page.context().addCookies(cookies);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(url, { waitUntil: 'networkidle', timeout: options.gotoTimeoutMs ?? 25000 });
    // Deliberately NOT wrapped in try/catch with a blind waitForTimeout
    // fallback, which is what the old inline code did: a document that never
    // signals ready must fail loudly rather than cache a half-rendered PDF.
    await page.waitForSelector('[data-print-ready="true"]', { timeout: 15000 });

    const buffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate,
      footerTemplate,
      margin: { top: '25mm', bottom: '25mm', left: '15mm', right: '15mm' },
    });

    const pdf = Buffer.from(buffer);
    await writeCachedPdf(key, pdf);
    return { pdf, cached: false };
  } finally {
    if (page) {
      try {
        await page.close();
      } catch {
        // Page already gone; nothing to release.
      }
    }
  }
}
