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

/**
 * Minimum extractable words, per page type.
 *
 * The page-type detector emits more than thirty types (see
 * server/services/pageTypeDetection.ts) and the site analysis classifies with
 * its own lower-cased vocabulary. Both are keyed here, because anything not
 * listed inherits the article-shaped default - which is how a 60-word contact
 * page came to be reported as thin content, and, since the issue is
 * aggregated site-wide, how a catalogue site got the finding on every listing
 * page it has.
 *
 * The number answers one question per type: how much prose does a page of
 * this kind need before an AI engine has something worth quoting? A listing
 * page carries its value in links, a contact page in a handful of facts, an
 * article in its argument.
 */
const THRESHOLD_BY_PAGE_TYPE: Record<string, number> = {
  // Long-form prose: the argument is the content.
  article: 500,
  blogposting: 500,
  newsarticle: 500,
  techarticle: 500,
  scholarlyarticle: 500,
  report: 500,
  blog: 500,
  news: 500,

  // Instructional: the steps carry the value, so they run shorter than an essay.
  howto: 300,
  recipe: 300,
  course: 300,
  documentation: 300,
  docs: 300,
  guide: 300,
  tutorial: 300,
  'how-to': 300,

  // Commercial detail pages.
  product: 200,
  review: 200,
  realestatelisting: 150,
  vehicle: 150,
  offer: 150,

  // Entity pages: a few well-stated facts is the whole job.
  organization: 150,
  localbusiness: 150,
  person: 150,
  profilepage: 80,
  service: 150,
  aboutpage: 150,
  softwareapplication: 150,
  mobileapplication: 150,
  webapplication: 150,

  // Listings and postings.
  jobposting: 150,
  event: 150,
  faqpage: 150,

  // Navigational: the links are the content, not the prose around them.
  collectionpage: 100,
  categorypage: 100,
  searchresultspage: 100,

  // Media: the media is the content.
  videoobject: 100,
  podcast: 100,
  movie: 100,
  musicalbum: 100,
  book: 150,

  // Utility pages nobody reads for prose.
  contactpage: 60,
  checkoutpage: 60,

  // Front doors.
  homepage: 150,
  home: 150,
  landingpage: 150,
  landing: 150,
};

/** Minimum extractable words before a page of this type reads as thin. */
export function getThinContentThreshold(pageType: string): number {
  const pt = (pageType || '').toLowerCase().trim();
  if (!pt) return DEFAULT_THIN_CONTENT_THRESHOLD;

  const exact = THRESHOLD_BY_PAGE_TYPE[pt];
  if (exact !== undefined) return exact;

  // Substring fallbacks, for classifier labels that carry a qualifier -
  // "blog post", "product detail", "docs page".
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
  if (pt.includes('homepage') || pt.includes('landing')) return 150;
  if (pt.includes('contact')) return 60;
  if (pt.includes('category') || pt.includes('collection') || pt.includes('search')) return 100;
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
