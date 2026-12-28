/**
 * The long steps of a scan that turn a page into text: JSDOM and Readability,
 * the removal of CSS, and Turndown.
 *
 * They run in the app for a normal page, and in a second process for a very
 * large one (pageProcess.ts). So this file has no logger, no database and no
 * state, and each step takes and gives values that can be sent to a process.
 */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import TurndownService from 'turndown';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { capWhitespaceRuns, capWhitespaceRunsIn } from '../../utils/boundedText';
import { giveTurn } from '../../utils/eventLoopTurns';
import { loadHtml } from '../../utils/htmlDepth';
import { markupCost } from '../../utils/linearDom';
import { readWideElementsInGroups, WIDE_CHILDREN } from '../../utils/wideTurndown';

/**
 * Most work for Turndown, as markupCost counts it: it reads the text of a page
 * again at each level. 50,000 elements at 15 levels are 375 million.
 */
const MAX_MARKDOWN_COST = 400_000_000;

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

/** The Markdown of a page or a part of it. Throws when the page is too large for it. */
export async function toMarkdown(html: string): Promise<string> {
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

/** The HTML without styles, classes and tracking attributes. */
export async function withoutCss(input: string | CheerioAPI): Promise<string> {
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
}

export interface Article {
  text: string;
  cleanedHtml: string | null;
  author: string | null;
  publishedDate: string | null;
  lastUpdatedDate: string | null;
  _extractionMethod: string;
}

/**
 * The article of a page with Mozilla Readability, or null when it finds none.
 * JSDOM has no limits, so the caller checks pageCut first.
 */
export async function readArticle(html: string, url: string): Promise<Article | null> {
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
  return null;
}

export const pageSteps = { toMarkdown, withoutCss, readArticle };
export type PageSteps = typeof pageSteps;
