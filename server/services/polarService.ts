/**
 * Polar.sh integration service.
 *
 * Handles checkout session creation, customer state lookups,
 * and customer portal sessions for subscription management.
 */

import { Polar } from '@polar-sh/sdk';
import { PAID_PLAN_NAMES, PLAN_RANK, type PlanName } from '@shared/plans';

// ── Polar client ──────────────────────────────────────────────

const polar = new Polar({
  accessToken: process.env.POLAR_ACCESS_TOKEN ?? '',
  server: 'production',
});

// ── Plan ↔ Product mapping ────────────────────────────────────

/** The env var that holds each sold plan's Polar product ID. */
const PRODUCT_ENV_VAR: Record<Exclude<PlanName, 'internal'>, string> = {
  free: 'POLAR_FREE_PRODUCT_ID',
  pro1: 'POLAR_PRO1_PRODUCT_ID',
  pro3: 'POLAR_PRO3_PRODUCT_ID',
  pro5: 'POLAR_PRO5_PRODUCT_ID',
  agency10: 'POLAR_AGENCY10_PRODUCT_ID',
  agency25: 'POLAR_AGENCY25_PRODUCT_ID',
  agency50: 'POLAR_AGENCY50_PRODUCT_ID',
  // Legacy keys: live subscriptions still map to them.
  pro: 'POLAR_PRO_PRODUCT_ID',
  agency: 'POLAR_AGENCY_PRODUCT_ID',
};

const PLANS_WITH_PRODUCTS = Object.keys(PRODUCT_ENV_VAR) as Exclude<PlanName, 'internal'>[];

/** Map plan names → Polar product IDs (env vars). */
const PLAN_TO_PRODUCT: Record<string, string | undefined> = Object.fromEntries(
  PLANS_WITH_PRODUCTS.map((plan) => [plan, process.env[PRODUCT_ENV_VAR[plan]]]),
);

/** Map Polar product IDs → GenReady plan names (env vars). */
export const POLAR_PRODUCT_TO_PLAN: Record<string, PlanName> = Object.fromEntries(
  PLANS_WITH_PRODUCTS.flatMap((plan) => {
    const id = process.env[PRODUCT_ENV_VAR[plan]];
    return id ? [[id, plan]] : [];
  }),
);

/** The env vars of paid plans that have no product ID in `env`. */
export function missingPaidProductEnvVars(env: Record<string, string | undefined>): string[] {
  return PAID_PLAN_NAMES.map((plan) => PRODUCT_ENV_VAR[plan]).filter((name) => !env[name]);
}

// Startup warning: paid product IDs must be configured in production so
// checkout + webhook plan resolution work. Creating the products themselves is
// a Polar dashboard task.
if (process.env.NODE_ENV === 'production') {
  for (const envVar of missingPaidProductEnvVars(process.env)) {
    console.warn(
      `[Polar] ${envVar} is not set: checkout and webhook plan mapping for that plan fail until it is configured.`,
    );
  }
}

/**
 * Resolve the Polar product ID for a given plan name.
 * Throws if the plan isn't mapped or env var is missing.
 */
export function getProductIdForPlan(planName: string): string {
  const productId = PLAN_TO_PRODUCT[planName];
  if (!productId) {
    throw new Error(`No Polar product ID configured for plan "${planName}"`);
  }
  return productId;
}

/**
 * Resolve a GenReady plan name from a Polar product ID.
 * Returns undefined if not mapped.
 */
export function getPlanForProductId(productId: string): PlanName | undefined {
  return POLAR_PRODUCT_TO_PLAN[productId];
}

// ── Plan reconciliation ───────────────────────────────────────

/** The shape we need from a Polar active subscription. */
export interface ActiveSubscriptionLike {
  productId: string;
  status?: string;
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
function isLive({ status }: ActiveSubscriptionLike): boolean {
  return !status || status === 'active' || status === 'trialing' || status === 'past_due';
}

/** Product IDs of live subscriptions that map to no plan (env value missing). */
export function unmappedLiveProducts(subscriptions: readonly ActiveSubscriptionLike[]): string[] {
  return subscriptions
    .filter((s) => isLive(s) && !getPlanForProductId(s.productId))
    .map((s) => s.productId);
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
): Promise<CheckoutResult> {
  const appBaseUrl = process.env.APP_BASE_URL?.replace(/\/$/, '') || 'https://genready.ai';

  const checkout = await polar.checkouts.create({
    products: [productId],
    customerEmail,
    externalCustomerId: userId,
    successUrl: `${appBaseUrl}/profile?checkout=success`,
    embedOrigin: appBaseUrl,
  });

  return { checkoutUrl: checkout.url };
}

// ── Customer state ────────────────────────────────────────────

/**
 * Get a customer's state by GenReady user ID (external_id).
 */
export async function getCustomerState(externalId: string) {
  return polar.customers.getStateExternal({ externalId });
}

// ── Customer portal ───────────────────────────────────────────

/**
 * End a subscription now rather than at period end. Polar stops billing it
 * and fires subscription.revoked. No refund is issued.
 */
export async function revokeSubscription(subscriptionId: string) {
  return polar.subscriptions.revoke({ id: subscriptionId });
}

/**
 * Delete the Polar customer linked to a GenReady user. Polar cancels their
 * subscriptions, revokes benefits and clears the external_id, which it
 * otherwise never lets change. Meant for account deletion only.
 */
export async function deleteCustomerByExternalId(externalId: string) {
  return polar.customers.deleteExternal({ externalId });
}

/**
 * Get Polar customer by external ID.
 */
export async function getCustomerByExternalId(externalId: string) {
  return polar.customers.getExternal({ externalId });
}

/**
 * Create a customer portal session so the user can manage
 * their subscription (upgrade / downgrade / cancel / invoices).
 */
export async function createCustomerPortalSession(customerId: string) {
  const appBaseUrl = process.env.APP_BASE_URL?.replace(/\/$/, '') || 'https://genready.ai';

  const session = await polar.customerSessions.create({
    customerId,
  });

  return { portalUrl: session.customerPortalUrl };
}
