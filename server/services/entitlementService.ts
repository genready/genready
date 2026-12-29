import { getEntitlements, type FeatureKey } from '@shared/plans';

/**
 * What a viewer of the web report gets: the features of the plan, and always the
 * fix checklist, also without an account. A visitor who sees the fixes knows
 * what the tool is worth. We ask for an account when the free scans of the day
 * are used up. Fix files, PDF and the API stay paid.
 */
export function webReportEntitlements(plan: string | null | undefined): ReadonlySet<FeatureKey> {
  return new Set<FeatureKey>([...getEntitlements(plan), 'report.fixChecklist']);
}
