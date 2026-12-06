import { getEntitlements, type FeatureKey } from '@shared/plans';

/** What being signed in unlocks on the web report. The one-off report is open
 *  to all; a signed-in viewer also gets the fix checklist. Fix files, PDF and
 *  the API stay paid. */
export const SIGNED_IN_FEATURES: readonly FeatureKey[] = ['report.fixChecklist'];

export function combineEntitlements(
  plan: string | null | undefined,
  signedIn: boolean,
): ReadonlySet<FeatureKey> {
  const base = getEntitlements(plan);
  if (!signedIn) return base;
  const combined = new Set<FeatureKey>(base);
  for (const feature of SIGNED_IN_FEATURES) {
    combined.add(feature);
  }
  return combined;
}
