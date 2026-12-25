/**
 * Polar.sh integration service.
 *
 * Handles checkout session creation, customer state lookups,
 * and customer portal sessions for subscription management.
 */

import { Polar } from '@polar-sh/sdk';
import type { Subscription } from '@polar-sh/sdk/models/components/subscription.js';
import {
  PAID_PLAN_NAMES,
  isPaidPlan,
  PLAN_RANK,
  TRIAL_DAYS,
  type BillingInterval,
  type CustomerPlanName,
  type PlanName,
  type SoldPaidPlan,
} from '@shared/plans';
import { isSelfHosted } from '../selfHost/mode';

// ── Polar client ──────────────────────────────────────────────

const client = new Polar({
  accessToken: process.env.POLAR_ACCESS_TOKEN ?? '',
  server: 'production',
});

/**
 * A self-hosted copy has no billing. The status is the one Polar gives for a
 * customer it does not know, so the callers read it as "this person has no
 * subscription" and the deletion of an account goes on.
 */
class PolarOffError extends Error {
  readonly statusCode = 404;
  constructor() {
    super('Polar is off in a self-hosted copy');
    this.name = 'PolarOffError';
  }
}

/** The only way to the Polar client: in a self-hosted copy nothing goes out. */
function polar(): Polar {
  if (isSelfHosted()) throw new PolarOffError();
  return client;
}

// ── Plan ↔ Product mapping ────────────────────────────────────

/** The env var that holds each sold plan's Polar product ID, by billing interval. */
export const PRODUCT_ENV_VARS: Record<SoldPaidPlan, Record<BillingInterval, string>> = {
  pro1: { month: 'POLAR_PRO1_MONTH_PRODUCT_ID', year: 'POLAR_PRO1_YEAR_PRODUCT_ID' },
  pro3: { month: 'POLAR_PRO3_MONTH_PRODUCT_ID', year: 'POLAR_PRO3_YEAR_PRODUCT_ID' },
  pro5: { month: 'POLAR_PRO5_MONTH_PRODUCT_ID', year: 'POLAR_PRO5_YEAR_PRODUCT_ID' },
  agency10: { month: 'POLAR_AGENCY10_MONTH_PRODUCT_ID', year: 'POLAR_AGENCY10_YEAR_PRODUCT_ID' },
  agency25: { month: 'POLAR_AGENCY25_MONTH_PRODUCT_ID', year: 'POLAR_AGENCY25_YEAR_PRODUCT_ID' },
  agency50: { month: 'POLAR_AGENCY50_MONTH_PRODUCT_ID', year: 'POLAR_AGENCY50_YEAR_PRODUCT_ID' },
};

interface ProductEntry {
  plan: CustomerPlanName;
  interval: BillingInterval;
  envVar: string;
}

/** Every product: the 12 sold ones, the free one, and the unsold legacy monthly ones. */
const PRODUCT_ENTRIES: readonly ProductEntry[] = [
  { plan: 'free', interval: 'month', envVar: 'POLAR_FREE_PRODUCT_ID' },
  ...PAID_PLAN_NAMES.flatMap((plan) =>
    (['month', 'year'] as const).map((interval) => ({
      plan,
      interval,
      envVar: PRODUCT_ENV_VARS[plan][interval],
    })),
  ),
  // Legacy keys: live subscriptions still map to them.
  { plan: 'pro', interval: 'month', envVar: 'POLAR_PRO_PRODUCT_ID' },
  { plan: 'agency', interval: 'month', envVar: 'POLAR_AGENCY_PRODUCT_ID' },
];

export interface ProductMaps {
  /** Product ID by `plan:interval`. */
  planToProduct: Map<string, string>;
  /** Plan and interval by Polar product ID. The first env var that names an ID wins. */
  info: Map<string, { plan: PlanName; interval: BillingInterval }>;
  /** IDs that two env vars share. The second mapping is ignored. */
  duplicates: { id: string; first: string; second: string }[];
}

/**
 * Read the product IDs from `env`. When one ID sits in two env vars, the first
 * mapping stays and `warn` names both env vars (the ID is not secret, but the
 * variable names are enough to fix it).
 */
export function mapProductIds(
  env: Record<string, string | undefined>,
  warn: (message: string) => void = console.warn,
): ProductMaps {
  const planToProduct = new Map<string, string>();
  const info = new Map<string, { plan: PlanName; interval: BillingInterval }>();
  const owner = new Map<string, string>();
  const duplicates: ProductMaps['duplicates'] = [];
  for (const { plan, interval, envVar } of PRODUCT_ENTRIES) {
    const id = env[envVar];
    if (!id) continue;
    planToProduct.set(`${plan}:${interval}`, id);
    const first = owner.get(id);
    if (first) {
      duplicates.push({ id, first, second: envVar });
      warn(
        `[Polar] ${first} and ${envVar} hold the same product ID. The mapping of ${first} is kept and ${envVar} is ignored for webhook plan lookup. Fix one of them.`,
      );
      continue;
    }
    owner.set(id, envVar);
    info.set(id, { plan, interval });
  }
  return { planToProduct, info, duplicates };
}

const {
  planToProduct: PLAN_TO_PRODUCT,
  info: PRODUCT_INFO,
  duplicates: DUPLICATE_PRODUCTS,
} = mapProductIds(process.env);

// polarAlerts imports ../auth, which can reach this module again. A dynamic
// import at load time keeps that cycle out of module start.
if (DUPLICATE_PRODUCTS.length > 0) {
  void import('./polarAlerts')
    .then(({ alertPolarIssue }) =>
      alertPolarIssue(
        'duplicate_product',
        'Two Polar product env vars hold the same product ID. Webhook plan lookup uses the first one only.',
        DUPLICATE_PRODUCTS.map((d) => `${d.first} and ${d.second}`).join('; '),
      ),
    )
    .catch(() => undefined);
}

/** The sold product env vars that have no value in `env`. */
export function missingPaidProductEnvVars(env: Record<string, string | undefined>): string[] {
  return PAID_PLAN_NAMES.flatMap((plan) => [
    PRODUCT_ENV_VARS[plan].month,
    PRODUCT_ENV_VARS[plan].year,
  ]).filter((name) => !env[name]);
}

// Startup warning: paid product IDs must be configured in production so
// checkout + webhook plan resolution work. Creating the products themselves is
// a Polar dashboard task. A self-hosted copy sells nothing.
if (process.env.NODE_ENV === 'production' && !isSelfHosted()) {
  for (const envVar of missingPaidProductEnvVars(process.env)) {
    console.warn(
      `[Polar] ${envVar} is not set: checkout and webhook plan mapping for that plan fail until it is configured.`,
    );
  }
}

/**
 * Resolve the Polar product ID for a plan and billing interval.
 * Throws if the product is not mapped or its env var is missing.
 */
export function getProductId(plan: PlanName, interval: BillingInterval): string {
  const productId = PLAN_TO_PRODUCT.get(`${plan}:${interval}`);
  if (!productId) {
    throw new Error(`No Polar product ID configured for plan "${plan}" (${interval})`);
  }
  return productId;
}

/** Plan and billing interval of a Polar product ID. Undefined if not mapped. */
export function getProductInfo(
  productId: string,
): { plan: PlanName; interval: BillingInterval } | undefined {
  return PRODUCT_INFO.get(productId);
}

/**
 * Resolve a GenReady plan name from a Polar product ID.
 * Returns undefined if not mapped.
 */
export function getPlanForProductId(productId: string): PlanName | undefined {
  return PRODUCT_INFO.get(productId)?.plan;
}

// ── Plan reconciliation ───────────────────────────────────────

/** The shape we need from a Polar active subscription. */
export interface ActiveSubscriptionLike {
  productId: string;
  status?: string;
  /** End of the trial; null or missing when the subscription has none. */
  trialEnd?: Date | string | null;
}

/**
 * Work out which plan a customer should hold from their active Polar
 * subscriptions.
 *
 * If more than one is active - which is exactly what a double-subscribe
 * accident produces - the most capable plan wins. A billing mistake should
 * never cost the customer access they are paying for.
 */
/**
 * Does this subscription still give access? past_due keeps the plan: a charge
 * failed and Polar is still retrying. Access stops when the status becomes
 * unpaid or the subscription ends.
 */
/**
 * Re-read each subscription that carries an id. Polar's customer state lags a
 * product change by some seconds, the subscription itself does not. A failed
 * read keeps the state's entry: a stale plan is better than no plan.
 */
export async function refreshSubscriptions<T extends ActiveSubscriptionLike & { id?: string }>(
  subscriptions: readonly T[],
): Promise<ActiveSubscriptionLike[]> {
  return Promise.all(
    subscriptions.map(async (s) => {
      if (!s.id) return s;
      try {
        return (await polar().subscriptions.get({ id: s.id })) ?? s;
      } catch {
        return s;
      }
    }),
  );
}

function isLive({ status }: ActiveSubscriptionLike): boolean {
  return !status || status === 'active' || status === 'trialing' || status === 'past_due';
}

/** Product IDs of live subscriptions that map to no plan (env value missing). */
export function unmappedLiveProducts(subscriptions: readonly ActiveSubscriptionLike[]): string[] {
  return subscriptions
    .filter((s) => isLive(s) && !getPlanForProductId(s.productId))
    .map((s) => s.productId);
}

/** The newest trial end among the live subscriptions, or null when none has one. */
export function latestTrialEnd(subscriptions: readonly ActiveSubscriptionLike[]): Date | null {
  let latest: Date | null = null;
  for (const subscription of subscriptions) {
    if (!isLive(subscription) || !subscription.trialEnd) continue;
    const end = new Date(subscription.trialEnd);
    if (Number.isNaN(end.getTime())) continue;
    if (!latest || end.getTime() > latest.getTime()) latest = end;
  }
  return latest;
}

export function resolvePlanFromSubscriptions(
  subscriptions: readonly ActiveSubscriptionLike[],
): PlanName {
  let best: PlanName = 'free';

  for (const subscription of subscriptions) {
    if (!isLive(subscription)) continue;

    const plan = getPlanForProductId(subscription.productId);
    if (!plan) continue;

    if (PLAN_RANK[plan] > PLAN_RANK[best]) best = plan;
  }

  return best;
}

// ── Checkout ──────────────────────────────────────────────────

export interface CheckoutResult {
  checkoutUrl: string;
}

/**
 * Create a Polar checkout session for a given product.
 */
export async function createCheckoutSession(
  productId: string,
  customerEmail: string,
  userId: string,
  withTrial: boolean,
): Promise<CheckoutResult> {
  const appBaseUrl = process.env.APP_BASE_URL?.replace(/\/$/, '') || 'https://genready.ai';

  const checkout = await polar().checkouts.create({
    products: [productId],
    customerEmail,
    externalCustomerId: userId,
    successUrl: `${appBaseUrl}/profile?checkout=success`,
    embedOrigin: appBaseUrl,
    // One trial per account: the caller says whether this account still has one.
    ...(withTrial
      ? { allowTrial: true, trialInterval: 'day' as const, trialIntervalCount: TRIAL_DAYS }
      : { allowTrial: false }),
  });

  return { checkoutUrl: checkout.url };
}

// ── Customer state ────────────────────────────────────────────

/**
 * Get a customer's state by GenReady user ID (external_id).
 */
export async function getCustomerState(externalId: string) {
  return polar().customers.getStateExternal({ externalId });
}

// ── Customer portal ───────────────────────────────────────────

/**
 * End a subscription now rather than at period end. Polar stops billing it
 * and fires subscription.revoked. No refund is issued.
 */
export async function revokeSubscription(subscriptionId: string) {
  return polar().subscriptions.revoke({ id: subscriptionId });
}

/**
 * Delete the Polar customer linked to a GenReady user. Polar cancels their
 * subscriptions, revokes benefits and clears the external_id, which it
 * otherwise never lets change. Meant for account deletion only.
 */
export async function deleteCustomerByExternalId(externalId: string) {
  return polar().customers.deleteExternal({ externalId });
}

/**
 * Get Polar customer by external ID.
 */
export async function getCustomerByExternalId(externalId: string) {
  return polar().customers.getExternal({ externalId });
}

/**
 * Create a customer portal session so the user can manage
 * their subscription (upgrade / downgrade / cancel / invoices).
 */
export async function createCustomerPortalSession(customerId: string) {
  const appBaseUrl = process.env.APP_BASE_URL?.replace(/\/$/, '') || 'https://genready.ai';

  const session = await polar().customerSessions.create({
    customerId,
  });

  return { portalUrl: session.customerPortalUrl };
}

// ── Plan changes inside GenReady ──────────────────────────────

/** More than one live paid subscription: a change cannot tell which one to edit. */
export class ManySubscriptionsError extends Error {
  constructor(readonly subscriptionIds: string[]) {
    super(`Customer holds ${subscriptionIds.length} live paid subscriptions`);
    this.name = 'ManySubscriptionsError';
  }
}

/**
 * The one live paid subscription of a customer, read again from Polar so that
 * `pendingUpdate` is present. null when there is none: no Polar customer
 * (404), only the free product, or only unmapped products. The free product
 * (0 EUR) does not count. Throws ManySubscriptionsError for more than one.
 */
export async function getLiveSubscription(userId: string): Promise<Subscription | null> {
  let subscriptions: readonly (ActiveSubscriptionLike & { id: string })[];
  try {
    subscriptions = (await getCustomerState(userId)).activeSubscriptions ?? [];
  } catch (err: any) {
    if (err?.statusCode === 404 || err?.status === 404) return null;
    throw err;
  }
  const paid = subscriptions.filter((s) => {
    const info = isLive(s) ? getProductInfo(s.productId) : undefined;
    return info !== undefined && isPaidPlan(info.plan);
  });
  if (paid.length === 0) return null;
  if (paid.length > 1) throw new ManySubscriptionsError(paid.map((s) => s.id));
  return polar().subscriptions.get({ id: paid[0].id });
}

/**
 * Move a subscription to another product. 'invoice' charges and changes at
 * once (upgrade). 'next_period' keeps the paid period and changes at its end
 * (downgrade). A product change ends a running trial in Polar unless the
 * update carries `trialEnd`, so pass it to keep the trial.
 */
export async function changeSubscription(
  id: string,
  productId: string,
  behavior: 'invoice' | 'next_period',
  trialEnd?: Date,
): Promise<Subscription> {
  return polar().subscriptions.update({
    id,
    subscriptionUpdate: {
      productId,
      prorationBehavior: behavior,
      ...(trialEnd ? { trialEnd } : {}),
    },
  });
}

/** Drop the change that waits for the end of the period. */
export async function clearPendingChange(id: string): Promise<Subscription> {
  return polar().subscriptions.update({ id, subscriptionUpdate: { pendingUpdate: null } });
}
