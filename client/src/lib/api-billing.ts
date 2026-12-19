import { apiRequest } from './queryClient';
import { PLANS, type BillingInterval, type PlanName, type SoldPaidPlan } from '@shared/plans';

/** A plan change that waits for the end of the paid period. */
export interface PendingChange {
  plan: PlanName;
  interval: BillingInterval;
  appliesAt: string | null;
}

/** The paid subscription as GET /api/polar/subscription reports it. */
export interface SubscriptionView {
  plan: PlanName;
  interval: BillingInterval;
  status: string;
  trialEnd: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pendingChange: PendingChange | null;
}

export type BillingIssue = 'POLAR_FAILED' | 'MANY_SUBSCRIPTIONS';

export interface SubscriptionResponse {
  subscription: SubscriptionView | null;
  siteLimit: number | null;
  sites: { active: number; paused: number };
  billingIssue?: BillingIssue;
}

export interface ChangePlanInput {
  plan: SoldPaidPlan;
  interval: BillingInterval;
  keepDomainIds?: string[];
}

export interface ChangePlanResult {
  plan: SoldPaidPlan;
  interval: BillingInterval;
  effective: 'now' | 'period_end';
  appliesAt: string | null;
}

export interface PickSitesResult {
  paused: string[];
  resumed: string[];
}

export const SUBSCRIPTION_KEY = ['/api/polar/subscription'] as const;

export const billingApi = {
  subscription: async (): Promise<SubscriptionResponse> => {
    const res = await apiRequest('/api/polar/subscription', 'GET');
    return (await res.json()) as SubscriptionResponse;
  },
  change: async (input: ChangePlanInput): Promise<ChangePlanResult> => {
    const res = await apiRequest('/api/polar/change', 'POST', input);
    return (await res.json()) as ChangePlanResult;
  },
  /** Keep these sites active. The rest pause. */
  pickSites: async (keepDomainIds: string[]): Promise<PickSitesResult> => {
    const res = await apiRequest('/api/sites/pick', 'POST', { keepDomainIds });
    return (await res.json()) as PickSitesResult;
  },
  undo: async (): Promise<{ pendingChange: null }> => {
    const res = await apiRequest('/api/polar/change/undo', 'POST');
    return (await res.json()) as { pendingChange: null };
  },
};

/** "19 January 2027". UTC, so the day does not move with the viewer's zone. */
export function formatBillingDate(iso: string | null | undefined): string {
  if (!iso) return 'the end of the period';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'the end of the period';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "Pro, 5 sites, monthly" */
export function planSummary(plan: PlanName, interval: BillingInterval): string {
  const config = PLANS[plan];
  const sites = config.monitoredDomains;
  const size = sites === null ? '' : `, ${sites} ${sites === 1 ? 'site' : 'sites'}`;
  return `${config.label}${size}, ${interval === 'year' ? 'annual' : 'monthly'}`;
}
