/**
 * A page's main text: everything a reader came for, without the page's chrome.
 *
 * The AI text extractor keeps what it judges to be the main content, and on
 * some layouts (card grids, listicle entries) it drops most of it. This is the
 * yardstick it is measured against, and what the content score falls back to
 * when the extractor keeps too little (see shared/extractableContent.ts).
 */
import type { CheerioAPI } from 'cheerio';
import { loadHtml } from '../../utils/htmlDepth';
import { CONSENT_AND_DIALOG_SELECTORS, decodeHtmlEntities } from '../../utils/pageText';
import { TAG } from './htmlStrip';

export interface MainText {
  /** HTML of the kept region, for markdown conversion. */
  html: string;
  text: string;
  wordCount: number;
}

/** Elements that never hold the text of a page, whatever its layout. */
const NEVER_CONTENT_SELECTOR = 'script, style, noscript, template, svg, iframe, nav, aside';

/** Page chrome: navigation, sidebars, forms, consent banners and dialogs, and anything hidden. */
const CHROME_SELECTOR = [
  NEVER_CONTENT_SELECTOR,
  'form',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
  '[role="search"]',
  '[aria-hidden="true"]',
  '[hidden]',
  ...CONSENT_AND_DIALOG_SELECTORS,
].join(',');

/** A <main>, or a main text, with fewer words than this is too little: more of the page is read. */
const MIN_MAIN_WORDS = 50;

const countWords = (text: string) => text.split(/\s+/).filter((w) => w.length > 0).length;

/** Text with every tag as a word break, entities decoded, whitespace collapsed. */
const textOf = (html: string) =>
  decodeHtmlEntities(html.replace(TAG, ' ')).replace(/\s+/g, ' ').trim();

/** The page without the elements of `selector`, and without its headers and footers. */
function loadWithout(html: string, selector: string): CheerioAPI {
  const $ = loadHtml(html);
  $(selector).remove();
  // Headers and footers are chrome, except an article's own: its title, byline and notes.
  const ofArticle = new Set($('article').find('header, footer').toArray());
  $('header, footer')
    .filter((_, el) => !ofArticle.has(el))
    .remove();
  return $;
}

function bodyText($: CheerioAPI): MainText {
  const html = ($('body').html() ?? $.root().html() ?? '').trim();
  const text = textOf(html);
  return { html, text, wordCount: countWords(text) };
}

export function extractMainText(html: string): MainText {
  const $ = loadWithout(html, CHROME_SELECTOR);

  const mainHtml = $('main, [role="main"]').first().html();
  if (mainHtml) {
    const mainText = textOf(mainHtml);
    const wordCount = countWords(mainText);
    if (wordCount >= MIN_MAIN_WORDS) return { html: mainHtml.trim(), text: mainText, wordCount };
  }

  return bodyText($);
}

/**
 * The text of a page that no text extractor could read. A page can have all its
 * text in one form (ASP.NET), or in a body with a cookie class. Main text leaves
 * those out, so a page with almost no main text is read again with them.
 */
export function extractFallbackText(html: string): MainText {
  const main = extractMainText(html);
  if (main.wordCount >= MIN_MAIN_WORDS) return main;
  const body = bodyText(loadWithout(html, NEVER_CONTENT_SELECTOR));
  return body.wordCount > main.wordCount ? body : main;
}
