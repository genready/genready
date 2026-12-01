/**
 * Did the headless render show the page, or something in its place?
 *
 * The JavaScript gap asks how much of the rendered page is missing from the
 * raw HTML. That only means something when the render is the page. A page
 * whose script crashes in our browser shows an error screen ("Application
 * error: a client-side exception has occurred"), and a challenge or a consent
 * wall replaces the page the same way. Those few words are not in the raw
 * HTML, so they read as a gap near 100% and capped the score at 15 on pages
 * that serve all of their text to crawlers.
 *
 * The tells are size and wording. The broken renders seen so far showed 7 to
 * 16 visible words where the raw HTML had over 900, or a bot check's text.
 * Size alone, measured against the raw HTML, is not enough: a page may replace
 * its text with JavaScript, and then a real render is shorter than the raw
 * HTML.
 */

import { countVisibleWords } from './visibleTextGap';

/** A short render with less than this share of the raw HTML's words did not show the page. */
export const RENDER_MIN_SHARE_OF_STATIC_WORDS = 0.5;

/**
 * Renders with fewer visible words than this are short enough to be an error
 * screen. A longer render is a page, even when it has fewer words than the raw
 * HTML: aibusinesssummit.com (2026-11-29) replaced its 1,447-word raw HTML with
 * a 417-word sales page, and the old rule read that as a failed render.
 */
export const RENDER_SHORT_VISIBLE_WORDS = 50;

/** A render this short that shows one of FAILURE_TEXTS is an error screen or a bot check. */
const FAILURE_TEXT_MAX_VISIBLE_WORDS = 200;

/** What error screens and bot checks say. Distinctive phrases only: a short real page may still say "error". */
const FAILURE_TEXTS = [
  'application error',
  'client-side exception',
  'just a moment',
  'checking your browser',
  'verify you are human',
  'are you a robot',
  'prove you are human',
  'access denied',
  'attention required',
];

/** Prefix of the render error stored on the report when the render did not show the page. */
export const RENDER_INCOMPLETE = 'RENDER_INCOMPLETE';

/** Words in a page's markup, without script and style: the count the worker uses for the raw HTML. */
export function rawWordCount(html: string): number {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word.length > 1).length;
}

/**
 * The render failed when it is short and much shorter than the raw HTML (a
 * crash screen), or short and saying what error screens and bot checks say.
 * When the browser's visible text could not be read, the markup counts decide,
 * as before: both are of markup text (see rawWordCount).
 */
export function renderShowedThePage({
  visibleText,
  rawStaticWordCount,
  rawRenderedWordCount,
}: {
  visibleText: string;
  rawStaticWordCount: number;
  rawRenderedWordCount: number;
}): boolean {
  const visibleWords = countVisibleWords(visibleText);
  if (visibleWords === 0) {
    return rawRenderedWordCount >= rawStaticWordCount * RENDER_MIN_SHARE_OF_STATIC_WORDS;
  }
  const muchShorterThanRaw = visibleWords < rawStaticWordCount * RENDER_MIN_SHARE_OF_STATIC_WORDS;
  if (visibleWords < RENDER_SHORT_VISIBLE_WORDS && muchShorterThanRaw) return false;
  if (visibleWords < FAILURE_TEXT_MAX_VISIBLE_WORDS) {
    const text = visibleText.toLowerCase();
    if (FAILURE_TEXTS.some((phrase) => text.includes(phrase))) return false;
  }
  return true;
}
