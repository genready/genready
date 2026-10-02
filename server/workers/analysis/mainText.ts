/**
 * A page's main text: everything a reader came for, without the page's chrome.
 *
 * The AI text extractor keeps what it judges to be the main content, and on
 * some layouts (card grids, listicle entries) it drops most of it. This is the
 * yardstick it is measured against, and what the content score falls back to
 * when the extractor keeps too little (see shared/extractableContent.ts).
 */
import * as cheerio from 'cheerio';

export interface MainText {
  /** HTML of the kept region, for markdown conversion. */
  html: string;
  text: string;
  wordCount: number;
}

/** Page chrome: navigation, sidebars, forms, dialogs, consent banners, and anything hidden. */
const CHROME_SELECTOR = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'iframe',
  'form',
  'dialog',
  'nav',
  'aside',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
  '[role="search"]',
  '[role="dialog"]',
  '[aria-modal="true"]',
  '[aria-hidden="true"]',
  '[hidden]',
  '[id*="cookie" i]',
  '[class*="cookie" i]',
  '[id*="consent" i]',
  '[class*="consent" i]',
  '[id*="gdpr" i]',
  '[class*="gdpr" i]',
].join(',');

/** A <main> with fewer words than this is a wrapper around little, so the body is read instead. */
const MIN_MAIN_WORDS = 50;

const countWords = (text: string) => text.split(/\s+/).filter((w) => w.length > 0).length;

/** Text with every tag as a word break, entities decoded, whitespace collapsed. */
function textOf(html: string): string {
  const spaced = html.replace(/<[^>]+>/g, ' ');
  return cheerio.load(spaced, null, false).root().text().replace(/\s+/g, ' ').trim();
}

export function extractMainText(html: string): MainText {
  const $ = cheerio.load(html);
  $(CHROME_SELECTOR).remove();
  // The page's own header and footer go; an article's header, with its title, stays.
  $('header, footer')
    .filter((_, el) => $(el).parents('article, main, section').length === 0)
    .remove();

  const main = $('main, [role="main"]').first();
  const region =
    main.length > 0 && countWords(textOf(main.html() ?? '')) >= MIN_MAIN_WORDS ? main : $('body');
  const regionHtml = (region.length > 0 ? region.html() : $.root().html()) ?? '';
  const text = textOf(regionHtml);
  return { html: regionHtml.trim(), text, wordCount: countWords(text) };
}
