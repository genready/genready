export const DEFAULT_CHECKLIST_TEASER =
  'Get a copy-paste checklist of every fix, ready to hand to your AI coding assistant.';

interface GrantUsage {
  fullReportGrants?: { usedThisMonth: number; cap: number };
  /** Last day of the billing period, YYYY-MM-DD. */
  periodEnd?: string;
}

/**
 * The text on a locked fix checklist. When the reason is that this month's
 * free checklists are used up, say so and say when more come: otherwise a
 * locked checklist on the 4th domain looks like a bug.
 */
export function lockedChecklistTeaser(usage: GrantUsage | undefined): string {
  const grants = usage?.fullReportGrants;
  if (!grants || grants.cap <= 0 || grants.usedThisMonth < grants.cap || !usage?.periodEnd) {
    return DEFAULT_CHECKLIST_TEASER;
  }
  const next = new Date(`${usage.periodEnd}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const on = next.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `You have used your ${grants.cap} free fix checklists for this month, so this one is locked. You get ${grants.cap} more on ${on}. Subscribe for a fix checklist on every scan.`;
}
