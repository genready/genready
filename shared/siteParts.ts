/** The parts of a site page that have their own address: `/dashboard/domains/:id/:part`. */
export const SITE_PART_NAMES = [
  'visibility',
  'search',
  'bots',
  'issues',
  'pages',
  'agent-readiness',
  'settings',
] as const;

export type SitePartName = (typeof SITE_PART_NAMES)[number];

/** The case does not matter, as in the router of the browser and in Express. */
export function isSitePartName(segment: string): boolean {
  return SITE_PART_NAMES.some((name) => name === segment.toLowerCase());
}
