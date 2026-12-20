import type { SubscriptionView } from '@/lib/api-billing';

/** n live sites, oldest first. The second one is paused. */
export function makeSites(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `d${i + 1}`,
    hostname: `site${i + 1}.example.com`,
    createdAt: new Date(Date.UTC(2026, i, 1)).toISOString(),
    pausedAt: i === 1 ? '2026-12-01T00:00:00.000Z' : null,
  }));
}

export function makeSubscription(over: Partial<SubscriptionView> = {}): SubscriptionView {
  return {
    plan: 'pro5',
    interval: 'month',
    status: 'active',
    trialEnd: null,
    currentPeriodEnd: '2027-01-19T00:00:00.000Z',
    cancelAtPeriodEnd: false,
    pendingChange: null,
    ...over,
  };
}
