/**
 * Ask the server to reconcile the signed-in user's plan against Polar.
 *
 * Plan changes normally arrive by webhook. This is the safety net for when one
 * is missed - a disabled endpoint, a stale secret, a restart at the wrong
 * moment - so a customer who paid is not left on the wrong plan forever.
 *
 * Deliberately silent: it is a background correction, not something the user
 * asked for, so a failure must never surface an error to them. Callers get
 * null and carry on.
 */
import { apiRequest } from './queryClient';

export interface PlanSyncResult {
  plan: string;
  changed: boolean;
}

export async function syncPlanWithPolar(): Promise<PlanSyncResult | null> {
  try {
    const res = await apiRequest('/api/polar/sync', 'POST');
    return (await res.json()) as PlanSyncResult;
  } catch {
    return null;
  }
}
