/**
 * Polar.sh routes — checkout, webhooks, and customer portal.
 */

import { Router, type Request, type Response } from 'express';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { storage } from '../storage';
import {
  createCheckoutSession,
  getProductIdForPlan,
  getPlanForProductId,
  getCustomerByExternalId,
  createCustomerPortalSession,
  getCustomerState,
  resolvePlanFromSubscriptions,
} from '../services/polarService';
import { validateEvent, WebhookVerificationError } from '@polar-sh/sdk/webhooks';
import { alertPolarIssue } from '../services/polarAlerts';
import express from 'express';

const router = Router();

/**
 * A paid subscription or order for a user ID we no longer have. Account
 * deletion refuses while a subscription renews, but a checkout left open in
 * another tab can still complete afterwards. Nobody gets access for that
 * payment, so the operator must cancel and refund it in Polar.
 */
async function alertMissingAccount(externalId: string, what: string): Promise<void> {
  console.warn(`[Polar] ${what} for unknown user ${externalId}; nothing was granted`);
  await alertPolarIssue(
    'payment_for_missing_account',
    'Polar charged a customer whose GenReady account no longer exists.',
    `Event: ${what}. Polar customer external ID: ${externalId}.`,
  );
}

// ── POST /checkout — create a Polar checkout session ─────────

router.post(
  '/checkout',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      // Only the paid plans are purchasable. Free is what you get by not
      // paying - minting a checkout for the zero-cost product just creates a
      // confusing empty order and a Polar subscription nobody needs.
      const { planName } = req.body as { planName?: string };
      if (!planName || !['pro', 'agency'].includes(planName)) {
        return res.status(400).json({ error: 'Invalid plan name. Must be pro or agency.' });
      }

      const productId = getProductIdForPlan(planName);
      const { checkoutUrl } = await createCheckoutSession(productId, user.email, user.id);

      return res.json({ checkoutUrl });
    } catch (err: any) {
      console.error('[Polar] Checkout error:', err.message);
      void alertPolarIssue(
        'checkout_failed',
        'A signed-in customer could not start checkout.',
        err?.message,
      );
      return res.status(500).json({ error: 'Failed to create checkout session' });
    }
  },
);

// ── POST /webhooks — receive Polar webhook events ────────────
// This endpoint needs raw body for signature verification.
// We apply express.raw() specifically for this route.

router.post(
  '/webhooks',
  express.raw({ type: 'application/json' }),
  async (req: Request, res: Response) => {
    const webhookSecret = process.env.POLAR_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('[Polar] POLAR_WEBHOOK_SECRET not configured');
      return res.status(500).json({ error: 'Webhook secret not configured' });
    }

    // Verification and handling are deliberately separate: they fail for
    // different reasons and Polar must get a different answer for each.
    let event: ReturnType<typeof validateEvent>;
    try {
      // req.body is a Buffer when express.raw() is used
      event = validateEvent(req.body, req.headers as Record<string, string>, webhookSecret);
    } catch (err: any) {
      if (err instanceof WebhookVerificationError) {
        console.error('[Polar] Webhook signature verification failed');
        void alertPolarIssue(
          'webhook_signature_invalid',
          'A webhook was rejected because its signature did not verify. If Polar is sending these, the configured secret is stale and no subscription events are being applied.',
          err?.message,
        );
        return res.status(403).json({ error: 'Invalid webhook signature' });
      }
      // Anything else out of validateEvent means the signature DID verify -
      // only parseEvent rejected the body (an event type newer than our pinned
      // SDK, or a schema change on Polar's side). That's an authentic delivery
      // we have no handler for, so acknowledge it. Returning 500 here is what
      // gets an endpoint auto-disabled after enough consecutive failures, which
      // silently stops real subscription events from ever arriving.
      console.warn(
        `[Polar] Unparseable webhook payload (signature valid), acknowledging: ${err.message}`,
      );
      // Acknowledging keeps the endpoint enabled, but it also means this event
      // was silently skipped. If it was a subscription event, someone may have
      // paid without being upgraded - so this is exactly the case to alert on.
      void alertPolarIssue(
        'webhook_unparseable',
        'A correctly signed webhook was acknowledged without being applied because its payload did not match the installed SDK schema.',
        err?.message,
      );
      return res.status(202).json({ received: true, parsed: false });
    }

    try {
      const eventType = event.type;
      console.log(`[Polar] Webhook received: ${eventType}`);

      switch (eventType) {
        case 'subscription.created':
        case 'subscription.active':
        case 'subscription.updated': {
          const subscription = event.data;
          const externalId = subscription.customer?.externalId;
          if (!externalId) {
            console.warn('[Polar] Subscription event missing customer externalId');
            return res.status(200).json({ received: true });
          }

          // Find the plan from the product ID
          const productId = subscription.product?.id;
          if (!productId) {
            console.warn('[Polar] Subscription event missing product ID');
            return res.status(200).json({ received: true });
          }

          const planName = getPlanForProductId(productId);
          if (!planName) {
            console.warn(`[Polar] Unknown product ID: ${productId}`);
            return res.status(200).json({ received: true });
          }

          // Only activate if subscription is active.
          //
          // past_due is deliberately NOT a downgrade: it means a payment failed
          // and Polar is still retrying. Cutting access off on the first failed
          // charge punishes customers for an expired card mid-dunning. If the
          // retries are exhausted the status becomes unpaid (or the
          // subscription is revoked), and that is when access should stop.
          const status = subscription.status;
          if (status === 'active' || status === 'trialing') {
            const updated = await storage.updateUser(externalId, { plan: planName });
            if (!updated) {
              await alertMissingAccount(externalId, `${eventType} (${status}, ${planName})`);
              break;
            }
            console.log(`[Polar] Updated user ${externalId} to plan: ${planName}`);
          } else if (status === 'canceled' || status === 'unpaid') {
            await storage.updateUser(externalId, { plan: 'free' });
            console.log(`[Polar] Downgraded user ${externalId} to free (status: ${status})`);
          }
          break;
        }

        case 'subscription.canceled': {
          // Polar's "canceled" means the cancellation was SCHEDULED, not that
          // access ended - the customer keeps the period they already paid for,
          // which is what the pricing FAQ promises. Downgrading here would cut
          // them off mid-period. The downgrade belongs on subscription.revoked.
          const externalId = event.data.customer?.externalId;
          console.log(
            `[Polar] Cancellation scheduled for user ${externalId ?? 'unknown'}; access continues until period end`,
          );
          break;
        }

        case 'subscription.revoked': {
          // Access has actually ended - the paid period elapsed after a
          // cancellation, or the subscription was revoked outright.
          const externalId = event.data.customer?.externalId;
          if (externalId) {
            await storage.updateUser(externalId, { plan: 'free' });
            console.log(`[Polar] Subscription revoked for user ${externalId}, set to free`);
          }
          break;
        }

        case 'order.refunded': {
          // A refund of the whole order means the customer got their money
          // back, so the access it paid for should stop. Partial refunds
          // (a goodwill credit, a proration) leave the subscription intact
          // and must not revoke anything - those end via subscription.revoked
          // if the operator actually cancels in Polar.
          //
          // refundableAmount is what could still be given back, net of tax and
          // already accounting for previous refunds and any applied customer
          // balance. Zero means the order is exhausted. That is a truer test
          // than refundedAmount >= totalAmount, which compares a net figure
          // against a tax-inclusive one and so reads a genuinely complete
          // refund as partial whenever tax or account credit is involved.
          //
          // If the field is ever absent this evaluates false and the plan is
          // left alone. That is the safe direction to fail: wrongly keeping a
          // refunded customer on a paid plan costs money already returned,
          // while wrongly downgrading takes access from someone still paying.
          const order = event.data;
          const externalId = order.customer?.externalId;
          const fullyRefunded = order.refundableAmount === 0;

          if (!externalId) {
            console.warn('[Polar] Refund event missing customer externalId');
          } else if (fullyRefunded) {
            await storage.updateUser(externalId, { plan: 'free' });
            console.log(`[Polar] Order fully refunded for user ${externalId}, set to free`);
          } else {
            console.log(`[Polar] Partial refund for user ${externalId}; leaving plan unchanged`);
          }
          break;
        }

        case 'order.paid': {
          // Backup: also activate plan on successful order
          const order = event.data;
          const externalId = order.customer?.externalId;
          const productId = order.product?.id;
          if (externalId && productId) {
            const planName = getPlanForProductId(productId);
            if (planName) {
              const updated = await storage.updateUser(externalId, { plan: planName });
              if (!updated) {
                await alertMissingAccount(externalId, `order.paid (${planName})`);
                break;
              }
              console.log(`[Polar] Order paid: activated ${planName} for user ${externalId}`);
            }
          }
          break;
        }

        default:
          // Unhandled event type — acknowledge receipt
          console.log(`[Polar] Unhandled event type: ${eventType}`);
      }

      return res.status(200).json({ received: true });
    } catch (err: any) {
      // A handler failed (DB unavailable, etc). 500 is correct here: the event
      // was one we care about and did not apply, so we want Polar to retry it.
      console.error('[Polar] Webhook processing error:', err.message);
      void alertPolarIssue(
        'webhook_handler_failed',
        'A Polar webhook was understood but could not be applied.',
        err?.message,
      );
      return res.status(500).json({ error: 'Webhook processing failed' });
    }
  },
);

// ── POST /sync — reconcile the caller's plan with Polar ──────
//
// Plan changes normally arrive by webhook. When a webhook is missed - the
// endpoint was disabled, the secret was stale, the server was down - nothing
// ever corrected it, and the customer stayed on the wrong plan indefinitely.
// This is the safety net: it asks Polar what the customer actually holds and
// makes the local record match.

router.post('/sync', authenticateToken as any, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user;
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  // Staff accounts are granted by hand and have no Polar subscription
  // backing them. Reconciling would strip their access on the first call.
  if (user.plan === 'internal') {
    return res.json({ plan: user.plan, changed: false });
  }

  try {
    let expectedPlan;
    try {
      const state = await getCustomerState(user.id);
      expectedPlan = resolvePlanFromSubscriptions(state.activeSubscriptions ?? []);
    } catch (err: any) {
      if (err?.statusCode === 404 || err?.status === 404) {
        // Definitive: Polar holds no customer for this user, so they hold no
        // subscription. Any other error might be transient, and guessing on a
        // transient error could revoke a paying customer's access - so those
        // rethrow instead.
        expectedPlan = 'free' as const;
      } else {
        throw err;
      }
    }

    if (expectedPlan === user.plan) {
      return res.json({ plan: user.plan, changed: false });
    }

    await storage.updateUser(user.id, { plan: expectedPlan });
    console.log(`[Polar] Reconciled user ${user.id}: ${user.plan} -> ${expectedPlan}`);
    return res.json({ plan: expectedPlan, changed: true });
  } catch (err: any) {
    console.error('[Polar] Sync error:', err.message);
    void alertPolarIssue(
      'sync_failed',
      "Could not reconcile a user's plan against Polar.",
      err?.message,
    );
    return res.status(500).json({ error: 'Failed to sync subscription' });
  }
});

// ── GET /portal — create a customer portal session ───────────

router.get(
  '/portal',
  authenticateToken as any,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      // Look up the Polar customer by GenReady user ID
      const customer = await getCustomerByExternalId(user.id);
      if (!customer) {
        return res
          .status(404)
          .json({ error: 'No subscription found. Please subscribe to a plan first.' });
      }

      const { portalUrl } = await createCustomerPortalSession(customer.id);
      return res.json({ portalUrl });
    } catch (err: any) {
      console.error('[Polar] Portal error:', err.message);
      // If customer not found in Polar, return a friendly error. That is an
      // expected state for a user who never subscribed, not a fault worth
      // waking anyone up for, so it is not alerted on.
      if (err.statusCode === 404 || err.status === 404) {
        return res
          .status(404)
          .json({ error: 'No subscription found. Please subscribe to a plan first.' });
      }
      void alertPolarIssue(
        'portal_failed',
        'A subscriber could not open the billing portal.',
        err?.message,
      );
      return res.status(500).json({ error: 'Failed to create portal session' });
    }
  },
);

export default router;
