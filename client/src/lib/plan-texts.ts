/** Short texts about the plans, for the public pages. Small on purpose: the home page loads it. */
import { getPlanLabel, plansWithFeature, TRIAL_DAYS } from '@shared/plans';

/** "Pro and Agency": the sizes of a plan have the same label, so the list drops repeats. */
export function soldPlanNames(): string {
  const labels = new Set(plansWithFeature('analytics.aiBots').map(getPlanLabel));
  return new Intl.ListFormat('en-US', { type: 'conjunction' }).format(labels);
}

/** Text under every paid button. The day of the first charge follows the trial length. */
export const TRIAL_BUTTON = `Start ${TRIAL_DAYS}-day free trial`;
export const TRIAL_TERMS = `Card needed. The first charge is on day ${TRIAL_DAYS + 1}. Cancel before and you pay nothing.`;
