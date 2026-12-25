/**
 * The plan of a user, in the cloud and in a self-hosted copy. The mode is known
 * on the server only: shared/plans.ts also runs in the browser, and the browser
 * gets the plan key from the server. No database import here, so the
 * authentication code (server/ee/account.ts) can use it.
 */
import type { PlanName } from '@shared/plans';
import { isSelfHosted } from './mode';

/** Every user of a self-hosted copy has this plan. */
const SELFHOST: PlanName = 'selfhost';

/** Nobody in the cloud has the plan selfhost. A row that names it has no paid plan. */
function cloudPlan(userPlan: string | null | undefined): string {
  return !userPlan || userPlan === SELFHOST ? 'free' : userPlan;
}

/**
 * The plan that decides features and limits. In the cloud an admin has the
 * internal plan. In a self-hosted copy an admin has the same plan as everyone:
 * internal has every agency feature.
 */
export function resolveEffectivePlan(userPlan?: string | null, userRole?: string): PlanName {
  if (isSelfHosted()) return SELFHOST;
  if (userRole === 'admin') return 'internal';
  return cloudPlan(userPlan) as PlanName;
}

/**
 * The plan column of a user row, for the code that does not give an admin the
 * internal plan. In a self-hosted copy the column has no meaning.
 */
export function storedPlan(userPlan: string | null | undefined): string {
  return isSelfHosted() ? SELFHOST : cloudPlan(userPlan);
}
