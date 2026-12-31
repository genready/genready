/**
 * Polar.sh routes — checkout, webhooks, and customer portal.
 */

import { Router, type Request, type Response } from 'express';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { requireOwner } from '../ee/account';
import { isSelfHosted } from '../selfHost/mode';
import { storage } from '../storage';
import { apiError, API_ERROR_CODES } from '../utils/apiResponse';
import {
  ManySubscriptionsError,
  changeSubscription,
  clearPendingChange,
  createCheckoutSession,
  getLiveSubscription,
  getPlanForProductId,
  getProductId,
  getProductInfo,
  getCustomerByExternalId,
  createCustomerPortalSession,
  getCustomerState,
  latestTrialEnd,
  refreshSubscriptions,
  resolvePlanFromSubscriptions,
  unmappedLiveProducts,
} from '../services/polarService';
import { validateEvent, WebhookVerificationError } from '@polar-sh/sdk/webhooks';
import { alertPolarIssue } from '../services/polarAlerts';
import express from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import {
  applySiteLimit,
  liveSiteCount,
  listLiveSiteIds,
  listLiveSites,
  saveSitePick,
} from '../services/siteLimit';
import { applySeatLimit } from '../ee/seats';
import { cancelReason, recordAccountHistory, type HistoryInput } from '../services/accountHistory';
import { trackEvent } from '../services/analyticsService';
import { visitorOf } from '../services/visitor';
import { withKeyLock } from '../utils/keyedLock';
import { linkCloudflareSoon } from '../services/aiBots/linkSoon';
import { chooseKeptSites } from '../services/chooseKeptSites';
import { resolveEffectivePlan } from '../services/usageService';
import {
  PAID_PLAN_NAMES,
  PLAN_RANK,
  PLANS,
  effectiveSiteLimit,
  hasFeature,
  isUpgrade,
  type BillingInterval,
  type PlanName,
  type SoldPaidPlan,
} from '@shared/plans';
import { checkPick, pickBodySchema } from './sitePick';
import { polarRefusalDetail } from './polarErrors';

const checkoutBodySchema = z.object({
  // PAID_PLAN_NAMES is a readonly array; z.enum needs a non-empty tuple.
  planName: z.enum(PAID_PLAN_NAMES as unknown as [SoldPaidPlan, ...SoldPaidPlan[]]),
  interval: z.enum(['month', 'year']).default('month'),
});

const changeBodySchema = z.object({
  plan: z.enum(PAID_PLAN_NAMES as unknown as [SoldPaidPlan, ...SoldPaidPlan[]]),
  interval: z.enum(['month', 'year']),
  keepDomainIds: pickBodySchema.shape.keepDomainIds.optional(),
});

/** 10 plan changes (and undos) per account per hour. Keyed on the user, so it runs after auth. */
const CHANGE_WINDOW_MS = 60 * 60 * 1000;
const changeLimiter = rateLimit({
  windowMs: CHANGE_WINDOW_MS,
  limit: 10,
  keyGenerator: (req) => req.account?.actorId ?? ipKeyGenerator(req.ip ?? ''),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (_req, res) =>
    res.status(429).json({
      code: 'RATE_LIMITED',
      error: 'You can change your plan 10 times an hour. Try again later.',
    }),
});

const router = Router();

// A self-hosted copy has no billing: no route here exists, also not the webhook.
router.use((_req, res, next) => {
  if (!isSelfHosted()) return next();
  return apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'There is no API endpoint at this path.');
});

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

/**
 * The plan the customer holds in Polar now. A 404 is definitive: Polar has no
 * customer, so no subscription. Any other error might be transient, and a
 * guess could revoke a paying customer's access, so it is thrown.
 */
async function planInPolar(
  userId: string,
): Promise<{ plan: PlanName; unmapped: string[]; trialEnd: Date | null }> {
  try {
    const state = await getCustomerState(userId);
    const subscriptions = await refreshSubscriptions(state.activeSubscriptions ?? []);
    return {
      plan: resolvePlanFromSubscriptions(subscriptions),
      unmapped: unmappedLiveProducts(subscriptions),
      trialEnd: latestTrialEnd(subscriptions),
    };
  } catch (err: any) {
    if (err?.statusCode === 404 || err?.status === 404) {
      return { plan: 'free', unmapped: [], trialEnd: null };
    }
    throw err;
  }
}

/** In the background: an answer to Polar or to the browser never waits for it or fails with it. */
function keepHistory(row: HistoryInput): void {
  recordAccountHistory(row).catch(() => {});
}

type StoredPlan = { plan?: string | null; trialEndsAt?: Date | null };

/**
 * Stores what Polar says. Polar sends several webhooks for one purchase within
 * milliseconds and the browser asks /sync too, so this runs under a lock and
 * reads the stored plan again: one change is one write and one event.
 */
async function storePlan(
  userId: string,
  before: StoredPlan,
  polar: { plan: PlanName; trialEnd: Date | null },
): Promise<{ planChanged: boolean }> {
  const stored: StoredPlan = (await storage.getUser(userId)) ?? before;
  const planChanged = polar.plan !== stored.plan;
  const trialChanged =
    polar.trialEnd !== null && polar.trialEnd.getTime() !== stored.trialEndsAt?.getTime();
  const patch: { plan?: PlanName; trialEndsAt?: Date } = {
    ...(planChanged ? { plan: polar.plan } : {}),
    ...(trialChanged && polar.trialEnd ? { trialEndsAt: polar.trialEnd } : {}),
  };
  if (planChanged || trialChanged) await storage.updateUser(userId, patch);
  const fromPlan = stored.plan ?? 'free';
  if (fromPlan !== polar.plan) {
    const trial = polar.trialEnd !== null && polar.trialEnd > new Date();
    keepHistory({ userId, kind: 'plan_changed', fromPlan, toPlan: polar.plan, trial });
  }
  if (fromPlan === 'free' && polar.plan !== 'free') {
    trackEvent({ userId, eventType: 'plan_started', eventData: { plan: polar.plan } }).catch(
      (err) => console.warn(`[Polar] plan_started was not stored: ${(err as Error)?.message}`),
    );
  }
  return { planChanged };
}

/**
 * Store what changed for a real user, then fit their sites to the plan.
 * The trial end is written only when Polar reports one and it differs from the
 * stored value: it keeps the end of the first trial and is never cleared.
 * applySiteLimit runs even when nothing changed (it is idempotent and catches a
 * trial that ended). The seat limit follows it: a plan that is not Agency
 * pauses the team, a smaller size pauses the newest members. A failure
 * propagates, so the webhook answers 500.
 */
async function storeAndApplyLimit(
  userId: string,
  stored: StoredPlan,
  polar: { plan: PlanName; trialEnd: Date | null },
): Promise<{ planChanged: boolean }> {
  const { planChanged } = await withKeyLock(`plan:${userId}`, () =>
    storePlan(userId, stored, polar),
  );
  // Before the limits: when one fails, the retry of Polar finds the plan unchanged. In the
  // background, and it never throws. A site that the limit resumes gets its own load.
  if (hasFeature(polar.plan, 'analytics.aiBots') && !hasFeature(stored.plan, 'analytics.aiBots')) {
    linkCloudflareSoon(userId);
  }
  await applySiteLimit(userId);
  await applySeatLimit(userId);
  return { planChanged };
}

/**
 * A live subscription to a product with no plan is a paying customer whose
 * product ID is not configured (env value missing). Never lower their plan
 * for it: alert the operator and keep it. Returns true when the plan is kept.
 */
async function keepPlanForUnmapped(
  userId: string,
  storedPlan: string | null | undefined,
  plan: PlanName,
  unmapped: string[],
  what: string,
): Promise<boolean> {
  const stored = (storedPlan ?? 'free') as PlanName;
  if (unmapped.length === 0 || PLAN_RANK[plan] >= (PLAN_RANK[stored] ?? 0)) return false;
  await alertPolarIssue(
    'unmapped_product',
    'A paying customer holds a Polar product that maps to no GenReady plan. Their plan was kept.',
    `Event: ${what}. User: ${userId}. Products: ${unmapped.join(', ')}. Set the POLAR_*_PRODUCT_ID env value and restart.`,
  );
  return true;
}

/**
 * Make the stored plan match Polar. Staff accounts ('internal') are granted
 * by hand, have no subscription behind them, and are never changed.
 */
async function reconcilePlan(userId: string, what: string): Promise<void> {
  const user = await storage.getUser(userId);
  if (user?.plan === 'internal') return;

  const { plan, unmapped, trialEnd } = await planInPolar(userId);
  if (user && (await keepPlanForUnmapped(userId, user.plan, plan, unmapped, what))) return;
  if (!user) {
    if (plan !== 'free') await alertMissingAccount(userId, `${what} (${plan})`);
    return;
  }

  const { planChanged } = await storeAndApplyLimit(userId, user, { plan, trialEnd });
  if (planChanged) console.log(`[Polar] ${what}: user ${userId} ${user.plan} -> ${plan}`);
}

// ── Read, change and undo a subscription ─────────────────────
//
// Plan changes happen inside GenReady. The CSRF middleware is global
// (server/index.ts) and these paths are not in its skip list.

const NO_SUBSCRIPTION = {
  code: 'NO_SUBSCRIPTION',
  error: 'You have no paid subscription to change.',
} as const;

const polarFailed = (res: Response, err?: unknown) => {
  const detail = polarRefusalDetail(err);
  if (detail !== null) {
    return res.status(502).json({
      code: 'POLAR_REFUSED',
      error: `The billing service refused the change: ${detail}`,
    });
  }
  return res.status(502).json({
    code: 'POLAR_FAILED',
    error: 'We could not reach the billing service. Nothing changed. Try again in a minute.',
  });
};

/** The live paid subscription, or the answer that was sent instead (null). */
async function liveSubscriptionOrAnswer(
  userId: string,
  res: Response,
  alertOnMany: boolean,
): Promise<Awaited<ReturnType<typeof getLiveSubscription>> | null> {
  try {
    const subscription = await getLiveSubscription(userId);
    if (!subscription) res.status(409).json(NO_SUBSCRIPTION);
    return subscription;
  } catch (err: any) {
    if (err instanceof ManySubscriptionsError) {
      if (alertOnMany) {
        void alertPolarIssue(
          'many_subscriptions',
          'A customer holds more than one live paid subscription. A plan change was refused.',
          `User: ${userId}. Subscriptions: ${err.subscriptionIds.join(', ')}.`,
        );
      }
      res.status(409).json({
        code: 'MANY_SUBSCRIPTIONS',
        error: 'You have more than one subscription. Contact support to fix it.',
      });
      return null;
    }
    console.error('[Polar] Subscription lookup error:', err?.message);
    polarFailed(res, err);
    return null;
  }
}

const iso = (d: Date | string | null | undefined): string | null =>
  d ? new Date(d).toISOString() : null;

/**
 * The live sites that pause when the pending plan starts: the ones the site
 * picker would not keep under that plan's limit. Empty when all fit.
 */
async function sitesThatPause(
  user: NonNullable<AuthenticatedRequest['user']>,
  plan: PlanName,
  appliesAt: Date | string | null | undefined,
): Promise<{ id: string; hostname: string }[]> {
  const when = appliesAt ? new Date(appliesAt) : new Date();
  const limit = effectiveSiteLimit(plan, user.trialEndsAt ?? null, when);
  const sites = await listLiveSites(user.id);
  const kept = chooseKeptSites(sites, user.sitePick ?? null, limit);
  return sites.filter((s) => !kept.has(s.id)).map((s) => ({ id: s.id, hostname: s.hostname }));
}

router.get(
  '/subscription',
  authenticateToken as any,
  requireOwner,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: 'Not authenticated' });

    try {
      const siteLimit = effectiveSiteLimit(
        resolveEffectivePlan(user.plan, user.role ?? undefined),
        user.trialEndsAt ?? null,
        new Date(),
      );
      const sites = await liveSiteCount(user.id);

      // A billing problem never hides the site counts: the paused-sites
      // banner needs them. The page shows the problem from `billingIssue`.
      let subscription: Awaited<ReturnType<typeof getLiveSubscription>>;
      try {
        subscription = await getLiveSubscription(user.id);
      } catch (err: any) {
        if (err instanceof ManySubscriptionsError) {
          void alertPolarIssue(
            'many_subscriptions',
            'A customer holds more than one live paid subscription.',
            `User: ${user.id}. Subscriptions: ${err.subscriptionIds.join(', ')}.`,
          );
          return res.json({
            subscription: null,
            siteLimit,
            sites,
            billingIssue: 'MANY_SUBSCRIPTIONS',
          });
        }
        console.error('[Polar] Subscription read error:', err?.message);
        return res.json({ subscription: null, siteLimit, sites, billingIssue: 'POLAR_FAILED' });
      }
      if (!subscription) return res.json({ subscription: null, siteLimit, sites });

      const current = getProductInfo(subscription.productId);
      if (!current) return res.json({ subscription: null, siteLimit, sites });
      const pendingInfo = subscription.pendingUpdate?.productId
        ? getProductInfo(subscription.pendingUpdate.productId)
        : undefined;
      const pausing = pendingInfo
        ? await sitesThatPause(user, pendingInfo.plan, subscription.pendingUpdate?.appliesAt)
        : [];
      return res.json({
        subscription: {
          plan: current.plan,
          interval: current.interval,
          status: subscription.status,
          trialEnd: iso(subscription.trialEnd),
          currentPeriodEnd: iso(subscription.currentPeriodEnd),
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          pendingChange:
            pendingInfo && subscription.pendingUpdate
              ? {
                  plan: pendingInfo.plan,
                  interval: pendingInfo.interval,
                  appliesAt: iso(subscription.pendingUpdate.appliesAt),
                  pausing,
                }
              : null,
        },
        siteLimit,
        sites,
      });
    } catch (err: any) {
      console.error('[Polar] Subscription error:', err?.message);
      return res.status(500).json({ error: 'Failed to read the subscription' });
    }
  },
);

router.post(
  '/change',
  authenticateToken as any,
  requireOwner,
  changeLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: 'Not authenticated' });

    const body = changeBodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      return res.status(400).json({
        code: 'BAD_REQUEST',
        error: `Send plan (one of ${PAID_PLAN_NAMES.join(', ')}) and interval (month or year).`,
      });
    }
    const { plan, interval, keepDomainIds } = body.data;

    try {
      const subscription = await liveSubscriptionOrAnswer(user.id, res, true);
      if (!subscription) return;

      const current = getProductInfo(subscription.productId);
      const targetProductId = getProductId(plan, interval);
      if (!current || targetProductId === subscription.productId) {
        return res
          .status(409)
          .json(
            current ? { code: 'SAME_PLAN', error: 'You already have this plan.' } : NO_SUBSCRIPTION,
          );
      }

      const target = { plan: plan as PlanName, interval: interval as BillingInterval };
      if (isUpgrade(current, target)) {
        return await upgrade(user.id, subscription, targetProductId, target, res);
      }
      return await downgrade(user.id, subscription, targetProductId, target, keepDomainIds, res);
    } catch (err: any) {
      if (err instanceof PolarUpdateError) {
        console.error('[Polar] Change error:', err.message);
        void alertPolarIssue('change_failed', 'A plan change failed.', err.message);
        return polarFailed(res, err.cause);
      }
      // A database or setup failure. Polar was not asked, so nothing changed.
      console.error('[Polar] Change error (not Polar):', err?.message);
      return res.status(500).json({ error: 'Failed to change the plan' });
    }
  },
);

/** The Polar update call failed. Anything else that throws in /change is not Polar's fault. */
class PolarUpdateError extends Error {
  constructor(
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
  }
}

async function updateInPolar(
  subscriptionId: string,
  productId: string,
  behavior: 'invoice' | 'next_period',
  trialEnd?: Date,
) {
  try {
    return await changeSubscription(subscriptionId, productId, behavior, trialEnd);
  } catch (err: any) {
    throw new PolarUpdateError(err?.message ?? 'Polar update failed', err);
  }
}

async function clearInPolar(subscriptionId: string) {
  try {
    return await clearPendingChange(subscriptionId);
  } catch (err: any) {
    throw new PolarUpdateError(err?.message ?? 'Polar update failed', err);
  }
}

/** Charge now and switch now. */
async function upgrade(
  userId: string,
  subscription: NonNullable<Awaited<ReturnType<typeof getLiveSubscription>>>,
  productId: string,
  target: { plan: PlanName; interval: BillingInterval },
  res: Response,
) {
  // A downgrade that waits for the period end would still run after this
  // upgrade and undo it. Drop it first.
  if (subscription.pendingUpdate) await clearInPolar(subscription.id);
  // A trial keeps its first end date (Kris, 2026-12-20): the new plan starts
  // now and the first charge comes when the trial ends.
  const trialEnd =
    subscription.status === 'trialing' && subscription.trialEnd
      ? new Date(subscription.trialEnd)
      : undefined;
  await updateInPolar(subscription.id, productId, 'invoice', trialEnd);
  // Polar has charged and changed the plan. If storing it fails here, the
  // answer stays a success: the subscription.updated webhook stores it later.
  try {
    await reconcilePlan(userId, 'change');
  } catch (err: any) {
    console.error('[Polar] Reconcile after upgrade failed:', err?.message);
    void alertPolarIssue('sync_failed', 'Plan stored late after an upgrade.', err?.message);
  }
  return res.json({ ...target, effective: 'now', appliesAt: null });
}

/** Keep the paid period, switch at its end. The pick is stored first. */
async function downgrade(
  userId: string,
  subscription: NonNullable<Awaited<ReturnType<typeof getLiveSubscription>>>,
  productId: string,
  target: { plan: PlanName; interval: BillingInterval },
  keepDomainIds: string[] | undefined,
  res: Response,
) {
  const limit = PLANS[target.plan].monitoredDomains;
  const liveIds = await listLiveSiteIds(userId);
  const mustPick = limit !== null && liveIds.length > limit;
  if (mustPick || keepDomainIds) {
    const problem = keepDomainIds
      ? checkPick(keepDomainIds, liveIds, limit, mustPick)
      : `Pick the ${limit} sites to keep before you change to this plan.`;
    if (problem) return res.status(400).json({ code: 'BAD_PICK', error: problem });
  }
  if (keepDomainIds) await saveSitePick(userId, keepDomainIds);

  const updated = await updateInPolar(subscription.id, productId, 'next_period');
  const appliesAt = iso(updated.pendingUpdate?.appliesAt ?? subscription.currentPeriodEnd);
  return res.json({ ...target, effective: 'period_end', appliesAt });
}

router.post(
  '/change/undo',
  authenticateToken as any,
  requireOwner,
  changeLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: 'Not authenticated' });

    try {
      const subscription = await liveSubscriptionOrAnswer(user.id, res, false);
      if (!subscription) return;
      await clearPendingChange(subscription.id);
      return res.json({ pendingChange: null });
    } catch (err: any) {
      console.error('[Polar] Undo error:', err?.message);
      void alertPolarIssue('change_failed', 'Undoing a plan change failed.', err?.message);
      return polarFailed(res, err);
    }
  },
);

// ── POST /checkout — create a Polar checkout session ─────────

router.post(
  '/checkout',
  authenticateToken as any,
  requireOwner,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      // Only the paid plans are purchasable. Free is what you get by not
      // paying - minting a checkout for the zero-cost product just creates a
      // confusing empty order and a Polar subscription nobody needs.
      const body = checkoutBodySchema.safeParse(req.body ?? {});
      if (!body.success) {
        const badInterval = body.error.issues.some((i) => i.path[0] === 'interval');
        return res.status(400).json({
          error: badInterval
            ? 'Invalid interval. Must be one of: month, year.'
            : `Invalid plan name. Must be one of: ${PAID_PLAN_NAMES.join(', ')}.`,
        });
      }
      const { planName, interval } = body.data;

      // A second checkout opens a second subscription and bills twice; plan
      // changes go through the portal. Polar is asked too, because the
      // webhook that sets user.plan can land after the customer is back here.
      const inPolar = user.plan === 'free' ? await planInPolar(user.id) : null;
      if (user.plan !== 'free' || inPolar?.plan !== 'free' || inPolar.unmapped.length > 0) {
        return res.status(409).json({
          code: 'ALREADY_SUBSCRIBED',
          error: 'You already have a subscription. Change plan on the billing page.',
        });
      }

      // One trial per account: trialEndsAt keeps the end of the first one.
      const withTrial = user.trialEndsAt == null;
      const productId = getProductId(planName, interval);
      const { checkoutUrl } = await createCheckoutSession(
        productId,
        user.email,
        user.id,
        withTrial,
      );
      trackEvent({
        userId: user.id,
        eventType: 'checkout_started',
        eventData: { plan: planName, interval, trial: withTrial },
        ...visitorOf(req),
      }).catch(() => {});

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
        // Each of these events asks Polar what the customer holds now and
        // stores that (reconcilePlan). The event's own payload is not used:
        // Polar retries deliveries, so payloads arrive late and out of order.
        //
        // - past_due keeps the plan (resolvePlanFromSubscriptions): a charge
        //   failed and Polar still retries. Access stops at unpaid or revoked.
        // - A refund changes nothing while the subscription runs. A goodwill
        //   refund of an old order must not cut off a paying customer. To end
        //   access after a refund, revoke the subscription in Polar.
        case 'subscription.created':
        case 'subscription.active':
        case 'subscription.updated':
        case 'subscription.uncanceled':
        case 'subscription.revoked':
        case 'order.paid':
        case 'order.refunded': {
          const externalId = event.data.customer?.externalId;
          if (!externalId) {
            console.warn(`[Polar] ${eventType} missing customer externalId`);
            break;
          }
          if (eventType === 'subscription.uncanceled') {
            keepHistory({ userId: externalId, kind: 'cancel_undone' });
          }
          if (eventType === 'order.paid' && event.data.totalAmount > 0) {
            keepHistory({ userId: externalId, kind: 'first_payment' });
          }
          await reconcilePlan(externalId, eventType);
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
          // The free subscription of 0 ends too, when a person takes a paid plan.
          if (externalId && getPlanForProductId(event.data.productId) !== 'free') {
            // The reason of the list only. The comment of the person is never read.
            const detail = cancelReason(event.data.customerCancellationReason);
            keepHistory({ userId: externalId, kind: 'cancel_scheduled', detail });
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

router.post(
  '/sync',
  authenticateToken as any,
  requireOwner,
  async (req: AuthenticatedRequest, res: Response) => {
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
      const { plan: expectedPlan, unmapped, trialEnd } = await planInPolar(user.id);

      if (
        expectedPlan !== user.plan &&
        (await keepPlanForUnmapped(user.id, user.plan, expectedPlan, unmapped, 'sync'))
      ) {
        return res.json({ plan: user.plan, changed: false });
      }

      await storeAndApplyLimit(user.id, user, { plan: expectedPlan, trialEnd });
      // Compared with the plan that the browser knows: a webhook can be faster.
      if (expectedPlan === user.plan) return res.json({ plan: user.plan, changed: false });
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
  },
);

// ── GET /portal — create a customer portal session ───────────

router.get(
  '/portal',
  authenticateToken as any,
  requireOwner,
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
