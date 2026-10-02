/**
 * Extractable content: how much of a page's main text the AI text extractor
 * keeps. The extractor (trafilatura) stands in for how AI training pipelines
 * read the web; on some layouts it drops most of a page (card grids, listicle
 * entries, image prompts). Shared by the worker, the crawlability score, the
 * fix checklist and the report UI, so they all agree on one definition.
 */

/** Below this share of the main text, the page is flagged and its content scored on the main text. */
export const EXTRACTABLE_CONTENT_MIN_PERCENT = 20;

/** Crawlability points taken when the extractor keeps nothing; scales down to 0 at the threshold. */
const MAX_DEDUCTION = 10;

/** Main text shorter than this is too little to judge. */
const MIN_MAIN_TEXT_WORDS = 100;

export interface ExtractableContent {
  /** Share of the main text the extractor keeps, 0-100; null when there is too little text to judge. */
  percent: number | null;
  extractorWords: number;
  mainTextWords: number;
  /** Which text the content score was computed on. */
  scoredOn: 'extractor' | 'main-text';
}

export function extractableContentPercent(
  extractorWords: number,
  mainTextWords: number,
): number | null {
  if (mainTextWords < MIN_MAIN_TEXT_WORDS) return null;
  return Math.min(100, Math.round((extractorWords / mainTextWords) * 100));
}

export function extractableContentDeduction(percent: number | null): number {
  if (percent == null || percent >= EXTRACTABLE_CONTENT_MIN_PERCENT) return 0;
  return (
    (MAX_DEDUCTION * (EXTRACTABLE_CONTENT_MIN_PERCENT - percent)) / EXTRACTABLE_CONTENT_MIN_PERCENT
  );
}
