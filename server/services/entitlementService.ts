import { getEntitlements, type FeatureKey } from '@shared/plans';
import { isUnlockedForUser } from './unlockService';

/** What a first-full-report grant unlocks. The one-off report is open to all;
 *  the grant buys the fix checklist only. Fix files, PDF and the API stay paid. */
export const UNLOCK_GRANT_FEATURES: readonly FeatureKey[] = ['report.fixChecklist'];

export function combineEntitlements(
  plan: string | null | undefined,
  unlocked: boolean,
): ReadonlySet<FeatureKey> {
  const base = getEntitlements(plan);
  if (!unlocked) return base;
  const combined = new Set<FeatureKey>(base);
  for (const feature of UNLOCK_GRANT_FEATURES) {
    combined.add(feature);
  }
  return combined;
}

export interface ViewerContext {
  plan: string | null | undefined;
  userId?: string;
  reportUrl?: string;
}

export async function resolveViewerEntitlements(
  input: ViewerContext,
): Promise<ReadonlySet<FeatureKey>> {
  let unlocked = false;
  if (input.userId && input.reportUrl) {
    unlocked = await isUnlockedForUser(input.userId, input.reportUrl);
  }
  return combineEntitlements(input.plan, unlocked);
}
