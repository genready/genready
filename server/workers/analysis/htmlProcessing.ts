import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { capWhitespaceRuns, capWhitespaceRunsIn } from '../../utils/boundedText';
import { loadHtml } from '../../utils/htmlDepth';
import { copyPage, pageCut, readPage } from '../../utils/pageTree';
import { giveTurn } from '../../utils/eventLoopTurns';
import { markupCost, widestNode } from '../../utils/linearDom';
import TurndownService from 'turndown';
import { readWideElementsInGroups, WIDE_CHILDREN } from '../../utils/wideTurndown';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { extractContent } from '../../services/extractorService';
import { workerLogger } from '../../utils/logger';
import { BASIC_FALLBACK } from '@shared/extractableContent';
import { findPageDates } from './pageDates';
import { extractFallbackText } from './mainText';

/** Most child elements of one element that the Readability fallback reads. Real pages have far fewer. */
const MAX_READABILITY_CHILDREN = 5000;

/**
 * Most work for Turndown and for Readability, as markupCost counts it: both read
 * the text of a page again at each level. 50,000 elements at 15 levels are 375
 * million. Readability does about ten times as much for each element, and it cannot
 * stop for other work: 5,000 elements at 15 levels are its limit.
 */
const MAX_MARKDOWN_COST = 400_000_000;
const MAX_READABILITY_COST = 40_000_000;

/** The attributes that the Turndown rules read. */
const MARKDOWN_ATTRIBUTES = new Set(['href', 'title', 'src', 'alt', 'class', 'start']);
const MAX_MARKDOWN_ATTRIBUTES = 200;

// ── Issue #15: Reuse a single TurndownService instance (config is static) ─
const sharedTurndownService = readWideElementsInGroups(
  new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
    linkReferenceStyle: 'full',
    bulletListMarker: '-',
  }),
);

// Custom rule to replace images with just their alt text
sharedTurndownService.addRule('images', {
  filter: 'img',
  replacement: function (content, node) {
    const element = node as HTMLElement;
    const alt = element.getAttribute('alt') || '';
    return alt ? `[Image: ${alt}]` : '';
  },
});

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
    await giveTurn();
    const $ = loadHtml(html);

    // Just ensure any remaining non-content elements are removed
    // These should be rare since Readability is thorough
    $('script, style, noscript').remove();
    $('meta, link[rel="stylesheet"]').remove();

    // Remove any hidden elements that might have survived
    $('[style*="display:none"], [style*="display: none"]').remove();
    $('.hidden, .sr-only, .visually-hidden').remove();

    // Remove boilerplate elements that extraction sometimes misses:
    // cookie banners, consent dialogs, footer legalese, navigation
    $('footer, nav, .cookie-banner, .cookie-consent, .cookie-notice, .consent-banner').remove();
    $("[class*='cookie'], [class*='consent'], [class*='privacy-banner'], [class*='gdpr']").remove();
    $("[id*='cookie'], [id*='consent'], [id*='privacy-banner'], [id*='gdpr']").remove();
    $("[role='contentinfo'], [role='navigation'], [role='banner']").remove();
    $('.footer, .site-footer, .page-footer').remove();

    await giveTurn();
    if (markupCost($.root()[0]) > MAX_MARKDOWN_COST)
      throw new Error('page too deep and too large for Markdown');
    capWhitespaceRunsIn($.root()[0]);

    // Turndown's own parser is slow on an element with very many attributes, so
    // such an element keeps only the ones that the Markdown can show.
    $('*').each((_, elem) => {
      const { attribs } = elem as Element;
      if (Object.keys(attribs).length <= MAX_MARKDOWN_ATTRIBUTES) return;
      for (const name of Object.keys(attribs))
        if (!MARKDOWN_ATTRIBUTES.has(name)) delete attribs[name];
    });

    // When working with Readability's output, we can directly use the HTML
    // Readability has already extracted the main content for us
    let contentToConvert = $.html();

    // If for some reason the HTML is empty, use the original
    if (!contentToConvert || contentToConvert.trim().length === 0) {
      contentToConvert = html;
    }

    // The page itself can be the wide element. Turndown reads head and body as
    // one list, and a <div> around it changes nothing in the result.
    if ($('head').contents().length + $('body').contents().length >= WIDE_CHILDREN)
      contentToConvert = `<div>${contentToConvert}</div>`;

    await giveTurn();
    // Convert to markdown
    let markdown = sharedTurndownService.turndown(contentToConvert);

    // Post-process to remove any remaining CSS/JS artifacts
    markdown = markdown
      .replace(/```css[\s\S]*?```/g, '') // Remove CSS code blocks
      .replace(/```javascript[\s\S]*?```/g, '') // Remove JavaScript code blocks
      .replace(/```js[\s\S]*?```/g, '') // Remove JS code blocks
      .replace(/```scss[\s\S]*?```/g, '') // Remove SCSS code blocks
      .replace(/```less[\s\S]*?```/g, '') // Remove LESS code blocks
      .replace(/```tsx?[\s\S]*?```/g, '') // Remove TypeScript/TSX code blocks
      .replace(/```jsx[\s\S]*?```/g, '') // Remove JSX code blocks
      .replace(/\n\s*\n\s*\n/g, '\n\n') // Clean up excessive whitespace
      .trim();

    // Remove common cookie/privacy boilerplate text patterns
    const boilerplatePatterns = [
      /We (?:use|value) (?:cookies|your privacy)[\s\S]{0,1500}?(?:marketing purposes|identify you|Accept|Reject|cookie policy)\./gi,
      /(?:The technical storage or access)[\s\S]{0,800}?(?:marketing purposes|identify you|anonymous statistical purposes)\./gi,
      /(?:By clicking .?Accept.?)[\s\S]{0,500}?(?:cookies?|privacy policy)\./gi,
      /(?:This (?:website|site) uses cookies)[\s\S]{0,800}?(?:Learn more|Accept|Reject|Got it)\b/gi,
      /(?:Manage (?:consent|cookies?|preferences))[\s\S]{0,200}$/gi,
    ];
    for (const pattern of boilerplatePatterns) {
      markdown = markdown.replace(pattern, '');
    }

    markdown = markdown.replace(/\n\s*\n\s*\n/g, '\n\n').trim();

    return markdown;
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
 * Enhanced text cleaning for readability analysis
 */
export function cleanTextContent(text: string): string {
  if (!text) return '';

  return (
    capWhitespaceRuns(text)
      // Decode HTML entities
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&[a-zA-Z0-9#]+;/g, ' ')

      // Remove URLs (they add noise to readability metrics)
      .replace(/https?:\/\/[^\s]+/g, ' ')
      .replace(/www\.[^\s]+/g, ' ')

      // Remove technical artifacts but preserve readable punctuation
      .replace(/[{}[\]<>]/g, ' ')
      .replace(/\|/g, ' ')
      .replace(/_{2,}/g, ' ')
      .replace(/-{3,}/g, ' ')
      .replace(/={3,}/g, ' ')

      // Remove excessive punctuation but preserve sentence structure
      .replace(/\.{3,}/g, '...')
      .replace(/!{2,}/g, '!')
      .replace(/\?{2,}/g, '?')

      // Clean up whitespace while preserving paragraph breaks
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n/g, '\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

/**
 * Remove all CSS classes, IDs, and style attributes from HTML.
 * Accepts either an HTML string or a pre-parsed CheerioAPI instance.
 */
export async function removeCSSFromHTML(input: string | CheerioAPI): Promise<string> {
  if (!input) return '';
  if (typeof input === 'string' && input.trim().length === 0) return '';

  try {
    const $: CheerioAPI = typeof input === 'string' ? loadHtml(input, { xmlMode: false }) : input;

    await giveTurn();
    // Remove style and link elements first (most efficient)
    $('style, link[rel="stylesheet"]').remove();

    // Process all elements in a single traversal for maximum efficiency
    $('*').each((_: number, elem: any) => {
      const attributes = elem.attribs;
      if (!attributes) return;

      // Get all attribute names once
      const attrNames = Object.keys(attributes);
      if (attrNames.length === 0) return;

      // Build array of attributes to remove in a single pass.
      //
      // Rules:
      //  - Always KEEP: id (anchor links, page type detection), aria-*, role,
      //    href, src, alt, title, type, name, content, rel, itemprop, itemtype,
      //    and semantic data-* attributes (component names, framework markers, etc.)
      //  - Always REMOVE: class, style (CSS noise)
      //  - Selectively REMOVE: tracking/analytics/UI-behaviour/volatile data-*
      //    attributes that carry no structural meaning for analysis.
      const trackingOrVolatileData =
        /^data-(analytics|gtm|ga-|ga_|track|tracking|event-|click|impression|view-|layer|push|toggle|dismiss|bs-|popper|tippy|tooltip|lazy|v-[a-f0-9]{4,}|react-[a-f0-9]{4,}|w-id|framer|mce-|intercom|segment|hubspot|drift|hotjar|heap|mixpanel|amplitude|fb-|facebook|pinterest|twitter-clid|session-|token-|csrf)/i;

      const attrsToRemove: string[] = [];

      for (const attr of attrNames) {
        if (attr === 'class' || attr === 'style') {
          // Always strip CSS-only attributes
          attrsToRemove.push(attr);
        } else if (attr.startsWith('data-')) {
          // Strip known tracking / UI-behaviour / volatile data attributes.
          // Keep everything else: data-reactroot, data-component, data-page-type,
          // data-testid, data-controller, data-author, data-category, etc.
          if (trackingOrVolatileData.test(attr)) {
            attrsToRemove.push(attr);
          }
        }
        // id, aria-*, role, href, src, alt, and all other semantic attrs are kept
      }

      // Remove all identified attributes at once
      if (attrsToRemove.length > 0) {
        const $elem = $(elem);
        attrsToRemove.forEach((attr) => $elem.removeAttr(attr));
      }
    });

    // Get the cleaned HTML
    return $.html();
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
    const dom = new JSDOM(capWhitespaceRuns(html).toWellFormed(), { url });
    const document = dom.window.document;
    await giveTurn();

    const reader = new Readability(document, {
      debug: false,
      maxElemsToParse: 0,
      nbTopCandidates: 20,
      charThreshold: 100,
      classesToPreserve: ['caption', 'credit', 'author', 'byline', 'date', 'time'],
    });

    const article = reader.parse();

    if (article && article.textContent) {
      const author = article.byline || null;
      let publishedDate: string | null = article.publishedTime || null;
      let lastUpdatedDate: string | null = null;

      if (!publishedDate) {
        for (const sel of [
          'meta[property="article:published_time"]',
          'meta[name="publish_date"]',
          'meta[name="publication_date"]',
          'time[datetime]',
          'meta[itemprop="datePublished"]',
        ]) {
          const el = document.querySelector(sel);
          if (el) {
            publishedDate = el.getAttribute('content') || el.getAttribute('datetime') || null;
            if (publishedDate) break;
          }
        }
      }
      for (const sel of [
        'meta[property="article:modified_time"]',
        'meta[name="last-modified"]',
        'meta[itemprop="dateModified"]',
        'meta[property="og:updated_time"]',
      ]) {
        const el = document.querySelector(sel);
        if (el) {
          lastUpdatedDate = el.getAttribute('content') || el.getAttribute('datetime') || null;
          if (lastUpdatedDate) break;
        }
      }

      let textWithMeta = '';
      if (article.title) textWithMeta += `# ${article.title}\n\n`;
      if (article.byline) textWithMeta += `By: ${article.byline}\n\n`;
      if (publishedDate) textWithMeta += `Published: ${publishedDate}\n\n`;
      textWithMeta += article.textContent;

      let htmlWithMeta = '';
      if (article.content) {
        if (article.title) htmlWithMeta += `<h1>${article.title}</h1>\n`;
        if (article.byline) htmlWithMeta += `<p class="byline">By: ${article.byline}</p>\n`;
        htmlWithMeta += article.content;
      }

      return {
        text: cleanTextContent(textWithMeta),
        cleanedHtml: htmlWithMeta || null,
        author,
        publishedDate,
        lastUpdatedDate,
        _extractionMethod: 'readability-emergency',
      };
    }

    // Last resort: the main text of the page
    return await basicFallback(html);
  } catch (err) {
    workerLogger.warn({ err }, 'Readability fallback also failed');
    return await basicFallback(html);
  }
}
