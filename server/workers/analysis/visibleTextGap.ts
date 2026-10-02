/**
 * Visible-text gap: how much of what a visitor sees is missing from the raw HTML.
 *
 * `calculateJsVisibilityGap` compares the article extractor's word counts for
 * the raw and the rendered page. The extractor is built for articles and skips
 * layouts like card grids on both sides, so a grid that only exists after
 * JavaScript runs reads as a 0% gap. This check does not go through the
 * extractor: it takes the text a visitor actually sees on the rendered page and
 * asks, line by line, whether that text exists anywhere in the raw HTML a
 * crawler without JavaScript receives.
 *
 * It compares content rather than counts, so lines repeated after rendering
 * (cloned carousel slides) and the few lines of a cookie banner barely move it.
 */
import { decodeHtmlEntities } from '../../utils/pageText';

export interface VisibleTextGap {
  /** Share of visible words that sit in lines missing from the raw HTML, 0-100. */
  missingPercent: number;
  missingWords: number;
  visibleWords: number;
}

/** A line is missing when at least this share of its meaningful words is absent from the raw HTML. */
const LINE_MISSING_SHARE = 0.6;

/**
 * Words shorter than this ("the", "and", "of") turn up in almost any page's
 * navigation, so they don't decide whether a line is present. A line made only
 * of short words is judged on all of them.
 */
const MEANINGFUL_WORD_LENGTH = 4;

/** Inline elements, which a word can continue across: "Gen<span>Ready</span>" reads as "GenReady". */
const INLINE_TAG =
  /<\/?(?:a|abbr|b|bdi|bdo|cite|code|data|del|dfn|em|font|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)\b[^>]*>/gi;
const ANY_TAG = /<[^>]+>/g;
/** Stands in for an inline tag: a word break in one reading of the text, removed in the other. */
const INLINE_TAG_MARK = String.fromCharCode(0xe000); // private-use: never a letter or digit
const INLINE_TAG_MARKS = new RegExp(INLINE_TAG_MARK, 'g');
const WORD = /[\p{L}\p{N}]+/gu;

function words(text: string): string[] {
  return (text.normalize('NFKC').toLowerCase().match(WORD) ?? []).filter((w) => w.length > 1);
}

/**
 * Every word a crawler that doesn't run JavaScript can read in the raw HTML,
 * leaving out script and style contents. The text is read twice and the words
 * merged: once with every tag as a word break, so "<li>Starter</li><li>Agency</li>"
 * stays two words in minified HTML, and once with inline tags removed, so a
 * word that markup splits is also found whole, the way innerText reads it.
 * Inline tags become a marker first, so entities are decoded only once.
 */
function staticWords(staticHtml: string): Set<string> {
  const text = decodeHtmlEntities(
    staticHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(INLINE_TAG, INLINE_TAG_MARK)
      .replace(ANY_TAG, ' '),
  );
  return new Set([...words(text), ...words(text.replace(INLINE_TAG_MARKS, ''))]);
}

function isLineMissing(lineWords: string[], present: Set<string>): boolean {
  const meaningful = lineWords.filter((w) => w.length >= MEANINGFUL_WORD_LENGTH);
  const judged = meaningful.length > 0 ? meaningful : lineWords;
  const absent = judged.filter((w) => !present.has(w)).length;
  return absent / judged.length >= LINE_MISSING_SHARE;
}

export function calculateVisibleTextGap({
  visibleText,
  staticHtml,
}: {
  visibleText: string;
  staticHtml: string;
}): VisibleTextGap | null {
  const lines = visibleText
    .split('\n')
    .map(words)
    .filter((line) => line.length > 0);
  const visibleWords = lines.reduce((sum, line) => sum + line.length, 0);
  if (visibleWords === 0) return null;

  const present = staticWords(staticHtml);
  const missingWords = lines
    .filter((line) => isLineMissing(line, present))
    .reduce((sum, line) => sum + line.length, 0);

  return {
    missingPercent: Math.round((missingWords / visibleWords) * 100),
    missingWords,
    visibleWords,
  };
}
