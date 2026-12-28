import type { CheerioAPI } from 'cheerio';
import { copyPage, pageCut, readPage } from '../../utils/pageTree';
import { giveTurn } from '../../utils/eventLoopTurns';
import { markupCost, widestNode } from '../../utils/linearDom';
import { extractContent } from '../../services/extractorService';
import { workerLogger } from '../../utils/logger';
import { BASIC_FALLBACK } from '@shared/extractableContent';
import { isLargeMarkup, isLargePage } from '../largePages';
import { findPageDates } from './pageDates';
import { extractFallbackText } from './mainText';
import { cleanTextContent, readArticle, toMarkdown, withoutCss } from './pageSteps';
import { inPageProcess } from './pageProcess';

export { cleanTextContent };

/** Most child elements of one element that the Readability fallback reads. Real pages have far fewer. */
const MAX_READABILITY_CHILDREN = 5000;

/**
 * Most work for Readability, as markupCost counts it. It reads the text of a page
 * again at each level, and does about ten times the work of Turndown for each
 * element: 5,000 elements at 15 levels are its limit.
 */
const MAX_READABILITY_COST = 40_000_000;

/** Scripts and styles never contain quotes or stats, and nobody sees a hidden element. */
const NO_QUOTES_SELECTOR = [
  'script, style, noscript, iframe, svg, canvas',
  '[style*="display:none"], [style*="display: none"], [hidden]',
].join(', ');

/**
 * Sanitize raw HTML for quote/stat extraction.
 * Removes scripts, styles, and navigation but preserves content structure.
 * Returns a CheerioAPI instance for downstream reuse (avoids re-parsing).
 */
export function sanitizeRawHtmlForExtractionAsCheerio(html: string): CheerioAPI {
  return copyPage(html, NO_QUOTES_SELECTOR);
}

/**
 * Legacy wrapper — returns sanitized HTML string.
 */
export async function sanitizeRawHtmlForExtraction(html: string): Promise<string> {
  if (!html) return '';
  return sanitizeRawHtmlForExtractionAsCheerio(html).html();
}

/**
 * Convert HTML to markdown using Turndown
 * Optimized to work with Mozilla Readability's clean HTML output
 * Since Readability already removes navigation, ads, and non-content elements,
 * we can focus on preserving the content structure and semantics
 */
export async function convertHtmlToMarkdown(html: string): Promise<string> {
  if (!html || html.trim().length === 0) {
    return '';
  }

  try {
    return await (isLargeMarkup(html) ? inPageProcess('toMarkdown', html) : toMarkdown(html));
  } catch (error) {
    workerLogger.warn({ err: error }, 'HTML to markdown conversion failed');
    // Return a simple text fallback
    return html
      .replace(/<[^<>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}

/**
 * Remove all CSS classes, IDs, and style attributes from HTML.
 * Accepts either an HTML string or a pre-parsed CheerioAPI instance.
 */
export async function removeCSSFromHTML(input: string | CheerioAPI): Promise<string> {
  if (!input) return '';
  if (typeof input === 'string' && input.trim().length === 0) return '';

  try {
    return await (typeof input === 'string' && isLargeMarkup(input)
      ? inPageProcess('withoutCss', input)
      : withoutCss(input));
  } catch (error) {
    workerLogger.warn({ err: error }, 'Error removing CSS from HTML');
    // Return original HTML if processing fails
    return typeof input === 'string' ? input : '';
  }
}

/** The main text of the page, and the dates that the page itself declares. */
async function basicFallback(html: string) {
  await giveTurn();
  const declared = findPageDates(html);
  await giveTurn();
  const main = extractFallbackText(html);
  return {
    text: cleanTextContent(main.text),
    cleanedHtml: main.html || null,
    author: null,
    publishedDate: declared.published,
    lastUpdatedDate: declared.modified,
    _extractionMethod: BASIC_FALLBACK,
  };
}

/**
 * Extract readable content using Mozilla Readability
 * This is the single source of truth for all content extraction in the application
 * Same technology that powers Firefox Reader Mode - the most reliable extraction method
 * Returns both text and HTML content along with metadata
 */
/**
 * Extract readable content from HTML.
 *
 * PRIMARY:   trafilatura Python sidecar — most accurate simulation of
 *            how Camp A AI crawlers (GPTBot, ClaudeBot, PerplexityBot) work.
 * FALLBACK:  Mozilla Readability — silent emergency only, fires when the
 *            Python sidecar is down. Logs a warning but never crashes analysis.
 */
export async function extractReadableContent(
  html: string,
  url: string,
): Promise<{
  text: string;
  cleanedHtml: string | null;
  author: string | null;
  publishedDate: string | null;
  lastUpdatedDate: string | null;
  _extractionMethod?: string;
}> {
  if (!html || html.trim().length === 0) {
    workerLogger.warn('[extraction] Empty HTML provided');
    return {
      text: '',
      cleanedHtml: null,
      author: null,
      publishedDate: null,
      lastUpdatedDate: null,
    };
  }

  // ── PRIMARY: trafilatura sidecar ─────────────────────────────────────────
  const trafilaturaResult = await extractContent(html, url);

  if (trafilaturaResult.success) {
    const r = trafilaturaResult.result;

    // Build structured HTML with metadata prepended as semantic elements.
    // trafilatura now returns properly formatted HTML (h1/h2/ul/p/table),
    // which flows through Turndown to produce the same structured markdown
    // output that Readability used to generate.
    let structuredHtml = '';
    if (r.title) structuredHtml += `<h1>${r.title}</h1>\n`;
    if (r.author) structuredHtml += `<p class="byline">By: ${r.author}</p>\n`;
    if (r.publishedDate)
      structuredHtml += `<p class="published-date">Published: ${r.publishedDate}</p>\n`;
    structuredHtml += r.html || '';

    // Derive plain text from structured HTML for word counting + AI analysis
    const plainText = structuredHtml
      .replace(/<[^<>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // trafilatura gives one date and never an update date; the page's own
    // JSON-LD and meta tags fill the gaps (see pageDates.ts).
    await giveTurn();
    const declared = findPageDates(html);
    return {
      text: cleanTextContent(plainText),
      cleanedHtml: structuredHtml || null,
      author: r.author,
      publishedDate: r.publishedDate ?? declared.published,
      lastUpdatedDate: r.lastUpdatedDate ?? declared.modified,
      _extractionMethod: r.extractionMethod,
    };
  }

  // ── EMERGENCY FALLBACK: Mozilla Readability ───────────────────────────────
  // Only reaches here when the trafilatura sidecar is down / circuit open.
  workerLogger.warn(
    `[extraction] Trafilatura unavailable — using Readability fallback. Reason: ${trafilaturaResult.error}`,
  );

  try {
    // JSDOM has no limits: a page the bounded parser cuts gets its main text only.
    // So does a very wide one: JSDOM and Readability are quadratic in the width.
    const parsed = readPage(html).root()[0];
    if (
      pageCut(html) ||
      widestNode(parsed) > MAX_READABILITY_CHILDREN ||
      markupCost(parsed) > MAX_READABILITY_COST
    )
      throw new Error('page too deep, too wide or too large for Readability');
    const article = await (isLargePage(html)
      ? inPageProcess('readArticle', html, url)
      : readArticle(html, url));
    if (article) return article;

    // Last resort: the main text of the page
    return await basicFallback(html);
  } catch (err) {
    workerLogger.warn({ err }, 'Readability fallback also failed');
    return await basicFallback(html);
  }
}
