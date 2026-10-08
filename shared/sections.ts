export type Confidence = 'exact' | 'high' | 'medium' | 'low';

/** Relative weight per page type, used to rank sections when there are more
 *  selected sections than a plan's page cap allows, and to weight section
 *  scores into a domain score. Keyed as `Record<string, number>` rather than
 *  the server-side `PageType` union - `SectionSnapshot.pageType` is already a
 *  plain string for exactly this reason, so the client can share this table
 *  without importing anything server-side. Re-exported from
 *  server/services/siteAnalysisService.ts with its narrower `PageType` type
 *  so server callers are unaffected. */
export const PAGE_TYPE_WEIGHTS: Record<string, number> = {
  homepage: 3.0,
  landing: 2.0,
  product: 1.5,
  blog_post: 1.5,
  documentation: 1.2,
  // Category and archive pages: hubs that list what a site covers.
  collection: 1.2,
  informational: 1.0,
  utility: 0.5,
};

/** A section as persisted on a site analysis. `pageType` is a plain string
 *  rather than the server-side PageType union so this file stays importable
 *  from the client. */
export interface SectionSnapshot {
  signature: string;
  skeleton: string;
  label: string;
  pageType: string;
  /** Full discovered size. This is the extrapolation basis. */
  totalPages: number;
  sampleSize: number;
  exampleUrls: string[];
  /** Set by targeted analyses, where totalPages reflects only the URLs handed
   *  in rather than the true site total. Disables extrapolation. */
  partial?: true;
}

export interface Prevalence {
  estimatedCount: number;
  lowerCount: number;
  upperCount: number;
  confidence: Confidence;
  sampled: number;
  flagged: number;
  sectionSize: number;
}
