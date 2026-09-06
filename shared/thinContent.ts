/**
 * Thin content: is there enough extractable text on this page for an AI
 * system to have something to cite?
 *
 * The threshold is page-type-aware because the honest answer differs by
 * page. An article with 200 words is thin; a homepage with 200 words is
 * doing its job. Getting this wrong in either direction is expensive - a
 * flat 500-word bar would fail nearly every homepage on the web, and a flat
 * 150-word bar would pass articles no engine would ever quote.
 *
 * This lives in shared/ because two surfaces answer the same question and
 * must not disagree about it: the worker, which emits the "Thin Content"
 * issue that the domain analysis aggregates, and the single-URL report,
 * which shows the same call as a content submetric. A page listed as thin on
 * the domain page has to read as thin when you open it.
 */

/** Page types we have no specific expectation for. */
export const DEFAULT_THIN_CONTENT_THRESHOLD = 300;

/** Minimum extractable words before a page of this type reads as thin. */
export function getThinContentThreshold(pageType: string): number {
  const pt = (pageType || '').toLowerCase();

  if (pt.includes('article') || pt.includes('blog') || pt.includes('news')) return 500;
  if (
    pt.includes('documentation') ||
    pt.includes('docs') ||
    pt.includes('guide') ||
    pt.includes('tutorial') ||
    pt.includes('howto') ||
    pt.includes('how-to')
  )
    return 300;
  if (pt.includes('homepage') || pt === 'home' || pt.includes('landing')) return 150;
  if (pt.includes('product')) return 200;

  return DEFAULT_THIN_CONTENT_THRESHOLD;
}

export type ThinContentImpact = 'high' | 'medium' | 'low';

/**
 * How badly a page misses its threshold, by the size of the shortfall rather
 * than the raw count: 80 words short of 150 is the same problem as 80 words
 * short of 500, and neither is the emergency that being 300 short is.
 */
export function thinContentImpact(gap: number): ThinContentImpact {
  if (gap >= 250) return 'high';
  if (gap >= 100) return 'medium';
  return 'low';
}
