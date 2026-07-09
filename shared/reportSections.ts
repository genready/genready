import type { FeatureKey } from './plans';

/**
 * Every user-visible section of an analysis report. The serializer strips
 * the data behind locked sections server-side; the client renders teaser
 * placeholders from the `locked` manifest.
 */
export type ReportSectionId =
  | 'overallScore'
  | 'categoryScores'
  | 'subMetricScores'
  | 'checkStatuses'
  | 'recommendations' // prioritized issues + action items ("why" detail)
  | 'fixChecklist' // fix-checklist view
  | 'contentDetail' // extracted content, markdown views, AI prompt detail
  | 'pdfExport';

/**
 * THE PAYWALL LINE. Edit this map (or plan `features` arrays) to move it.
 * 'open' sections are visible to everyone including anonymous users.
 * The full one-off report (recommendations, contentDetail) is now open.
 * Only the fix checklist and pdf export remain paid artifacts.
 */
export const SECTION_FEATURES: Record<ReportSectionId, FeatureKey | 'open'> = {
  overallScore: 'open',
  categoryScores: 'open',
  subMetricScores: 'open',
  checkStatuses: 'open',
  recommendations: 'open',
  fixChecklist: 'report.fixArtifacts',
  contentDetail: 'open',
  pdfExport: 'report.pdfExport',
};

export const ALL_SECTION_IDS = Object.keys(SECTION_FEATURES) as ReportSectionId[];

export function getLockedSections(entitlements: ReadonlySet<FeatureKey>): ReportSectionId[] {
  return ALL_SECTION_IDS.filter((id) => {
    const requirement = SECTION_FEATURES[id];
    return requirement !== 'open' && !entitlements.has(requirement);
  });
}
