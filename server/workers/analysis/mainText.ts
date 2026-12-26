/**
 * A page's main text: everything a reader came for, without the page's chrome.
 *
 * The AI text extractor keeps what it judges to be the main content, and on
 * some layouts (card grids, listicle entries) it drops most of it. This is the
 * yardstick it is measured against, and what the content score falls back to
 * when the extractor keeps too little (see shared/extractableContent.ts).
 */
import { loadHtml } from '../../utils/htmlDepth';
import { CONSENT_AND_DIALOG_SELECTORS, decodeHtmlEntities } from '../../utils/pageText';
import { TAG } from './htmlStrip';

export interface MainText {
  /** HTML of the kept region, for markdown conversion. */
  html: string;
  text: string;
  wordCount: number;
}

/** Page chrome: navigation, sidebars, forms, consent banners and dialogs, and anything hidden. */
const CHROME_SELECTOR = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'iframe',
  'form',
  'nav',
  'aside',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
  '[role="search"]',
  '[aria-hidden="true"]',
  '[hidden]',
  ...CONSENT_AND_DIALOG_SELECTORS,
].join(',');

/** A <main> with fewer words than this is a wrapper around little, so the body is read instead. */
const MIN_MAIN_WORDS = 50;

const countWords = (text: string) => text.split(/\s+/).filter((w) => w.length > 0).length;

/** Text with every tag as a word break, entities decoded, whitespace collapsed. */
const textOf = (html: string) =>
  decodeHtmlEntities(html.replace(TAG, ' ')).replace(/\s+/g, ' ').trim();

export function extractMainText(html: string): MainText {
  const $ = loadHtml(html);
  $(CHROME_SELECTOR).remove();
  // Headers and footers are chrome, except an article's own: its title, byline and notes.
  const ofArticle = new Set($('article').find('header, footer').toArray());
  $('header, footer')
    .filter((_, el) => !ofArticle.has(el))
    .remove();

  const mainHtml = $('main, [role="main"]').first().html();
  if (mainHtml) {
    const mainText = textOf(mainHtml);
    const wordCount = countWords(mainText);
    if (wordCount >= MIN_MAIN_WORDS) return { html: mainHtml.trim(), text: mainText, wordCount };
  }

  const bodyHtml = ($('body').html() ?? $.root().html() ?? '').trim();
  const text = textOf(bodyHtml);
  return { html: bodyHtml, text, wordCount: countWords(text) };
}
