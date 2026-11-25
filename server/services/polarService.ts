/**
 * Polar.sh integration service.
 *
 * Handles checkout session creation, customer state lookups,
 * and customer portal sessions for subscription management.
 */

import { Polar } from '@polar-sh/sdk';
import type { PlanName } from '@shared/plans';

// ── Polar client ──────────────────────────────────────────────

const polar = new Polar({
  accessToken: process.env.POLAR_ACCESS_TOKEN ?? '',
  server: 'production',
});

// ── Plan ↔ Product mapping ────────────────────────────────────

/** Map plan names → Polar product IDs (env vars). */
const PLAN_TO_PRODUCT: Record<string, string | undefined> = {
  free: process.env.POLAR_FREE_PRODUCT_ID,
  pro: process.env.POLAR_PRO_PRODUCT_ID,
  agency: process.env.POLAR_AGENCY_PRODUCT_ID,
};

/** Map Polar product IDs → GenReady plan names (env vars). */
export const POLAR_PRODUCT_TO_PLAN: Record<string, PlanName> = {
  ...(process.env.POLAR_FREE_PRODUCT_ID
    ? { [process.env.POLAR_FREE_PRODUCT_ID]: 'free' as PlanName }
    : {}),
  ...(process.env.POLAR_PRO_PRODUCT_ID
    ? { [process.env.POLAR_PRO_PRODUCT_ID]: 'pro' as PlanName }
    : {}),
  ...(process.env.POLAR_AGENCY_PRODUCT_ID
    ? { [process.env.POLAR_AGENCY_PRODUCT_ID]: 'agency' as PlanName }
    : {}),
};

// Startup warning: paid product IDs must be configured in production so
// checkout + webhook plan resolution work. Creating the products themselves is
// a Polar dashboard task (see PR deploy notes).
if (process.env.NODE_ENV === 'production') {
  for (const [envVar, value] of [
    ['POLAR_PRO_PRODUCT_ID', process.env.POLAR_PRO_PRODUCT_ID],
    ['POLAR_AGENCY_PRODUCT_ID', process.env.POLAR_AGENCY_PRODUCT_ID],
  ] as const) {
    if (!value) {
      console.warn(
        `[Polar] ${envVar} is not set — checkout and webhook plan mapping for that plan will fail until it is configured.`,
      );
    }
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

/** Plans ordered least to most capable, for picking a winner. */
const PLAN_RANK: Record<string, number> = { free: 0, pro: 1, agency: 2 };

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
export function resolvePlanFromSubscriptions(
  subscriptions: readonly ActiveSubscriptionLike[],
): PlanName {
  let best: PlanName = 'free';

  for (const subscription of subscriptions) {
    const { status } = subscription;
    // past_due keeps the plan: a charge failed and Polar is still retrying.
    // Access stops when the status becomes unpaid or the subscription ends.
    if (status && status !== 'active' && status !== 'trialing' && status !== 'past_due') continue;

    const plan = getPlanForProductId(subscription.productId);
    if (!plan) continue;

    if ((PLAN_RANK[plan] ?? 0) > (PLAN_RANK[best] ?? 0)) best = plan;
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
