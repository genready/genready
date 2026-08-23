export type Confidence = 'exact' | 'high' | 'medium' | 'low';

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
