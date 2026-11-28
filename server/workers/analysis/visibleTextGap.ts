/**
 * Visible-text gap: how much of what a visitor sees is missing from the raw HTML.
 *
 * This is the JavaScript gap the report shows (see calculateJsVisibilityGap).
 * It does not go through the article extractor, which guesses where the main
 * content is and guesses differently on the raw and the rendered page. It takes
 * the text a visitor actually sees on the rendered page and asks, line by line,
 * whether that text exists in the raw HTML a crawler without JavaScript
 * receives, with its words in the same order.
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
 * A line of two or more words is missing when more than this share of its
 * adjacent word pairs is absent from the raw HTML. Single words are too common
 * to decide on a long page: every word of a JavaScript-only product card can
 * turn up somewhere else in the text. Word order cannot. On 24 live pages this
 * moved server-rendered pages by 0-3 points (saatva.com, 2026-11-28).
 */
const LINE_MISSING_PAIR_SHARE = 0.5;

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
const pairsOf = (lineWords: string[]) => lineWords.slice(1).map((w, i) => `${lineWords[i]} ${w}`);

interface StaticText {
  words: Set<string>;
  /** Adjacent word pairs, "frame no", in the order the raw HTML has them. */
  pairs: Set<string>;
}

function staticText(staticHtml: string): StaticText {
  const text = decodeHtmlEntities(
    staticHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(INLINE_TAG, INLINE_TAG_MARK)
      .replace(ANY_TAG, ' '),
  );
  const tagsAsBreaks = words(text);
  const inlineTagsRemoved = words(text.replace(INLINE_TAG_MARKS, ''));
  return {
    words: new Set([...tagsAsBreaks, ...inlineTagsRemoved]),
    pairs: new Set([...pairsOf(tagsAsBreaks), ...pairsOf(inlineTagsRemoved)]),
  };
}

function isLineMissing(lineWords: string[], present: StaticText): boolean {
  if (lineWords.length >= 2) {
    const pairs = pairsOf(lineWords);
    const absent = pairs.filter((pair) => !present.pairs.has(pair)).length;
    return absent / pairs.length > LINE_MISSING_PAIR_SHARE;
  }
  const meaningful = lineWords.filter((w) => w.length >= MEANINGFUL_WORD_LENGTH);
  const judged = meaningful.length > 0 ? meaningful : lineWords;
  const absent = judged.filter((w) => !present.words.has(w)).length;
  return absent / judged.length >= LINE_MISSING_SHARE;
}

/** One line of the rendered page's visible text. */
export interface VisibleTextLine {
  text: string;
  /** Words as the gap counts them (letters or digits, two or more characters). */
  words: number;
  /** True when the line is missing from the raw HTML a crawler without JavaScript gets. */
  missing: boolean;
}

export interface VisibleTextMeasurement {
  gap: VisibleTextGap;
  lines: VisibleTextLine[];
}

/** The visible-text gap and the lines it was measured on, for the report's crawler views. */
export function measureVisibleText({
  visibleText,
  staticHtml,
}: {
  visibleText: string;
  staticHtml: string;
}): VisibleTextMeasurement | null {
  const read = visibleText
    .split('\n')
    .map((line) => ({ text: line.trim(), lineWords: words(line) }))
    .filter((line) => line.lineWords.length > 0);
  const visibleWords = read.reduce((sum, line) => sum + line.lineWords.length, 0);
  if (visibleWords === 0) return null;

  const present = staticText(staticHtml);
  const lines = read.map(({ text, lineWords }) => ({
    text,
    words: lineWords.length,
    missing: isLineMissing(lineWords, present),
  }));
  const missingWords = lines
    .filter((line) => line.missing)
    .reduce((sum, line) => sum + line.words, 0);

  return {
    gap: {
      missingPercent: Math.round((missingWords / visibleWords) * 100),
      missingWords,
      visibleWords,
    },
    lines,
  };
}

export function calculateVisibleTextGap(input: {
  visibleText: string;
  staticHtml: string;
}): VisibleTextGap | null {
  return measureVisibleText(input)?.gap ?? null;
}
