import { SOLD_PAID_PLAN_NAMES, type BillingInterval, type SoldPaidPlan } from '@shared/plans';

/**
 * Where a signed-out visitor goes to sign in after picking a paid plan. The
 * plan rides in `plan`; the interval rides inside `returnTo`, so the sign-in
 * flow (password and Google) brings both back to /pricing without a change to it.
 */
export function pricingLoginPath(plan: string, interval: BillingInterval): string {
  const returnTo = encodeURIComponent(`/pricing?interval=${interval}`);
  return `/auth/login?plan=${encodeURIComponent(plan)}&returnTo=${returnTo}`;
}

export interface CheckoutIntent {
  /** A plan on sale, or null when the link carries only an interval. */
  plan: SoldPaidPlan | null;
  interval: BillingInterval;
}

/** Read /pricing?plan=...&interval=... Only plans on sale count: never free or a legacy key. */
export function checkoutIntentFromSearch(search: string): CheckoutIntent | null {
  const params = new URLSearchParams(search);
  const rawPlan = params.get('plan');
  const rawInterval = params.get('interval');
  const plan = SOLD_PAID_PLAN_NAMES.find((name) => name === rawPlan) ?? null;
  const interval: BillingInterval = rawInterval === 'year' ? 'year' : 'month';
  if (rawPlan && !plan) return null;
  if (!plan && rawInterval !== 'year' && rawInterval !== 'month') return null;
  return { plan, interval };
}
