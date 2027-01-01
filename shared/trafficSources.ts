/** The kinds of places that a visitor comes from, in the order of the admin page. */
export const SOURCE_KINDS = [
  { id: 'search', label: 'Search engines' },
  { id: 'ai', label: 'AI assistants' },
  { id: 'social', label: 'Social media' },
  { id: 'site', label: 'Other sites' },
  { id: 'campaign', label: 'Campaign links' },
  { id: 'direct', label: 'Direct or unknown' },
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number]['id'];

export const isSourceKind = (value: unknown): value is SourceKind =>
  SOURCE_KINDS.some(({ id }) => id === value);

interface VisitCounts {
  visitors: number;
  scans: number;
  signups: number;
}

export interface SourceRow extends VisitCounts {
  kind: SourceKind;
  name: string;
}

export interface CountryRow extends VisitCounts {
  /** Two letters (ISO 3166), or null when it is unknown. */
  country: string | null;
}

/** The answer of GET /api/admin/analytics/sources. */
export interface Sources {
  sources: SourceRow[];
  countries: CountryRow[];
}
