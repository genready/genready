import { getEntitlements, type FeatureKey } from '@shared/plans';

/**
 * What a viewer of the web report gets: the features of the plan, and always the
 * fix checklist, also without an account. A visitor who sees the fixes knows
 * what the tool is worth. We ask for an account when the free scans of the day
 * are used up. Fix files and PDF stay paid.
 */
export function webReportEntitlements(plan: string | null | undefined): ReadonlySet<FeatureKey> {
  return new Set<FeatureKey>([...getEntitlements(plan), 'report.fixChecklist']);
}

/**
 * What a key or an agent gets from a page report: the same fix checklist as on
 * the website (decision of 2026-12-29). The text that we extract from the page,
 * the check of a fix on the live site and the fix files stay paid.
 */
export function apiReportEntitlements(plan: string | null | undefined): ReadonlySet<FeatureKey> {
  return new Set<FeatureKey>([...getEntitlements(plan), 'report.fixChecklist']);
}
