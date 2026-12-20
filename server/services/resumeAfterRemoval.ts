import { applySiteLimit } from './siteLimit';

/**
 * A removed site frees a place under the plan limit, so a paused site of the
 * same account can resume. Never fails the removal: the next plan event or
 * site change applies the limit again.
 */
export async function resumeSitesAfterRemoval(userId: string): Promise<void> {
  try {
    await applySiteLimit(userId);
  } catch (err) {
    console.error(`[site-limit] could not resume sites after a removal for user ${userId}:`, err);
  }
}
