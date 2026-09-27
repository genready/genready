import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Set env vars in hoisted block (runs before vi.mock and imports) ──
vi.hoisted(() => {
  process.env.POLAR_ACCESS_TOKEN = 'test-token';
  process.env.POLAR_FREE_PRODUCT_ID = 'prod_free_123';
  process.env.POLAR_PRO_PRODUCT_ID = 'prod_pro_123';
  process.env.POLAR_AGENCY_PRODUCT_ID = 'prod_agency_123';
  process.env.POLAR_WEBHOOK_SECRET = 'whsec_test_secret';
  process.env.APP_BASE_URL = 'https://test.genready.ai';
});

// ── Hoist mock fns so they're available in vi.mock factories ──

const {
  mockCheckoutsCreate,
  mockGetStateExternal,
  mockGetExternal,
  mockSessionsCreate,
  mockValidateEvent,
  MockWebhookVerificationError,
  mockUpdateUser,
  mockAuthenticateToken,
  mockAlertPolarIssue,
} = vi.hoisted(() => {
  const mockAuthFn = vi.fn((_req: any, _res: any, next: any) => next());
  return {
    mockCheckoutsCreate: vi
      .fn()
      .mockResolvedValue({ url: 'https://polar.sh/checkout/test-session' }),
    mockGetStateExternal: vi.fn().mockResolvedValue({ id: 'cust_1' }),
    mockGetExternal: vi.fn().mockResolvedValue({ id: 'cust_1' }),
    mockSessionsCreate: vi
      .fn()
      .mockResolvedValue({ customerPortalUrl: 'https://polar.sh/portal/test' }),
    mockValidateEvent: vi.fn(),
    MockWebhookVerificationError: class WebhookVerificationError extends Error {
      constructor(msg?: string) {
        super(msg || 'Verification failed');
        this.name = 'WebhookVerificationError';
      }
    },
    mockUpdateUser: vi.fn().mockResolvedValue({}),
    mockAuthenticateToken: mockAuthFn,
    mockAlertPolarIssue: vi.fn().mockResolvedValue(undefined),
  };
});

// ── Mock Polar SDK ────────────────────────────────────────────

vi.mock('@polar-sh/sdk', () => {
  class MockPolar {
    checkouts = { create: mockCheckoutsCreate };
    customers = { getStateExternal: mockGetStateExternal, getExternal: mockGetExternal };
    customerSessions = { create: mockSessionsCreate };
  }
  return { Polar: MockPolar };
});

vi.mock('@polar-sh/sdk/webhooks', () => ({
  validateEvent: mockValidateEvent,
  WebhookVerificationError: MockWebhookVerificationError,
}));

// ── Mock storage ──────────────────────────────────────────────

vi.mock('../storage', () => ({
  storage: {
    updateUser: mockUpdateUser,
    getUser: vi.fn(),
  },
}));

// ── Mock auth middleware ──────────────────────────────────────

vi.mock('../auth', () => ({
  authenticateToken: mockAuthenticateToken,
}));

// ── Mock operator alerting ────────────────────────────────────

vi.mock('../services/polarAlerts', () => ({
  alertPolarIssue: mockAlertPolarIssue,
}));

// ── Imports (after mocks) ─────────────────────────────────────

import {
  getProductIdForPlan,
  getPlanForProductId,
  createCheckoutSession,
  getCustomerByExternalId,
  createCustomerPortalSession,
  resolvePlanFromSubscriptions,
} from '../services/polarService';
import express from 'express';
import request from 'supertest';

// ── Build a minimal express app with polar routes ─────────────

async function buildApp() {
  const app = express();
  // JSON body parser for non-webhook routes
  app.use((req, res, next) => {
    if (req.path === '/api/polar/webhooks') {
      return next();
    }
    express.json()(req, res, next);
  });

  const { default: polarRouter } = await import('../routes/polar');
  app.use('/api/polar', polarRouter);
  return app;
}

// ══════════════════════════════════════════════════════════════
// polarService.ts unit tests
// ══════════════════════════════════════════════════════════════

describe('polarService', () => {
  describe('getProductIdForPlan', () => {
    it('returns correct product ID for free plan', () => {
      expect(getProductIdForPlan('free')).toBe('prod_free_123');
    });

    it('returns correct product ID for pro plan', () => {
      expect(getProductIdForPlan('pro')).toBe('prod_pro_123');
    });

    it('returns correct product ID for agency plan', () => {
      expect(getProductIdForPlan('agency')).toBe('prod_agency_123');
    });

    it('throws for unknown plan name', () => {
      expect(() => getProductIdForPlan('enterprise')).toThrow(
        'No Polar product ID configured for plan "enterprise"',
      );
    });

    it('throws for retired plans (starter/business)', () => {
      expect(() => getProductIdForPlan('starter')).toThrow(
        'No Polar product ID configured for plan "starter"',
      );
      expect(() => getProductIdForPlan('business')).toThrow(
        'No Polar product ID configured for plan "business"',
      );
    });
  });

  describe('getPlanForProductId', () => {
    it('returns free for the free product ID', () => {
      expect(getPlanForProductId('prod_free_123')).toBe('free');
    });

    it('returns pro for the pro product ID', () => {
      expect(getPlanForProductId('prod_pro_123')).toBe('pro');
    });

    it('returns agency for the agency product ID', () => {
      expect(getPlanForProductId('prod_agency_123')).toBe('agency');
    });

    it('returns undefined for unknown product ID', () => {
      expect(getPlanForProductId('prod_unknown_999')).toBeUndefined();
    });
  });

  describe('resolvePlanFromSubscriptions', () => {
    it('returns free when there are no active subscriptions', () => {
      expect(resolvePlanFromSubscriptions([])).toBe('free');
    });

    it('resolves the plan from an active subscription', () => {
      expect(resolvePlanFromSubscriptions([{ productId: 'prod_pro_123', status: 'active' }])).toBe(
        'pro',
      );
    });

    it('counts a trialing subscription as active', () => {
      expect(
        resolvePlanFromSubscriptions([{ productId: 'prod_agency_123', status: 'trialing' }]),
      ).toBe('agency');
    });

    it('ignores subscriptions that are neither active nor trialing', () => {
      expect(
        resolvePlanFromSubscriptions([{ productId: 'prod_pro_123', status: 'canceled' }]),
      ).toBe('free');
    });

    // A double-subscribe accident must never cost someone access they pay for.
    it('picks the most capable plan when several are active', () => {
      expect(
        resolvePlanFromSubscriptions([
          { productId: 'prod_pro_123', status: 'active' },
          { productId: 'prod_agency_123', status: 'active' },
        ]),
      ).toBe('agency');
    });

    it('ignores products that map to no plan', () => {
      expect(
        resolvePlanFromSubscriptions([{ productId: 'prod_unknown_999', status: 'active' }]),
      ).toBe('free');
    });
  });

  describe('createCheckoutSession', () => {
    it('returns a checkout URL', async () => {
      const result = await createCheckoutSession('prod_pro_123', 'user@test.com', 'user-1');
      expect(result.checkoutUrl).toBe('https://polar.sh/checkout/test-session');
    });
  });

  describe('getCustomerByExternalId', () => {
    it('returns customer data', async () => {
      const customer = await getCustomerByExternalId('user-1');
      expect(customer).toEqual({ id: 'cust_1' });
    });
  });

  describe('createCustomerPortalSession', () => {
    it('returns a portal URL', async () => {
      const result = await createCustomerPortalSession('cust_1');
      expect(result.portalUrl).toBe('https://polar.sh/portal/test');
    });
  });
});

// ══════════════════════════════════════════════════════════════
// polar.ts route tests
// ══════════════════════════════════════════════════════════════

describe('polar routes', () => {
  let app: express.Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    // Reset auth to default (no user attached)
    mockAuthenticateToken.mockImplementation((_req: any, _res: any, next: any) => next());
    mockGetExternal.mockResolvedValue({ id: 'cust_1' });
    mockSessionsCreate.mockResolvedValue({ customerPortalUrl: 'https://polar.sh/portal/test' });
    mockCheckoutsCreate.mockResolvedValue({ url: 'https://polar.sh/checkout/test-session' });
    mockUpdateUser.mockResolvedValue({});
    app = await buildApp();
  });

  // ── POST /checkout ────────────────────────────────────────

  describe('POST /api/polar/checkout', () => {
    it('returns 401 if not authenticated', async () => {
      const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Not authenticated');
    });

    it('returns 400 for invalid plan name (authenticated)', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        req.user = { id: 'user-1', email: 'test@example.com', plan: 'free' };
        next();
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'enterprise' });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Invalid plan name');
    });

    it('returns 400 for retired plan names (starter/business)', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        req.user = { id: 'user-1', email: 'test@example.com', plan: 'free' };
        next();
      });
      app = await buildApp();

      for (const planName of ['starter', 'business']) {
        const res = await request(app).post('/api/polar/checkout').send({ planName });
        expect(res.status).toBe(400);
        expect(res.body.error).toContain('Invalid plan name');
      }
    });

    // Free is what you get by not paying. Minting a checkout for the zero-cost
    // product creates an empty order and a pointless Polar subscription.
    it('rejects checkout for the free plan', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        req.user = { id: 'user-1', email: 'test@example.com', plan: 'free' };
        next();
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'free' });

      expect(res.status).toBe(400);
      expect(mockCheckoutsCreate).not.toHaveBeenCalled();
    });

    it('alerts the operator when checkout creation fails', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        req.user = { id: 'user-1', email: 'test@example.com', plan: 'free' };
        next();
      });
      mockCheckoutsCreate.mockRejectedValue(new Error('Polar API unavailable'));
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro' });

      expect(res.status).toBe(500);
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'checkout_failed',
        expect.any(String),
        'Polar API unavailable',
      );
    });

    it('returns checkoutUrl for valid plan', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        req.user = { id: 'user-1', email: 'test@example.com', plan: 'free' };
        next();
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro' });

      expect(res.status).toBe(200);
      expect(res.body.checkoutUrl).toBe('https://polar.sh/checkout/test-session');
    });
  });

  // ── POST /webhooks ────────────────────────────────────────

  describe('POST /api/polar/webhooks', () => {
    it('returns 403 for invalid signature', async () => {
      mockValidateEvent.mockImplementation(() => {
        throw new MockWebhookVerificationError('Invalid signature');
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'test' }));

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Invalid webhook signature');
    });

    // Polar auto-disables an endpoint after repeated non-2xx replies. A payload
    // Polar signed correctly but our SDK version can't parse (an event type
    // newer than the pinned SDK, or a schema change) is an authentic delivery we
    // simply don't act on - it must be acknowledged, not 500'd, or Polar
    // eventually disables the endpoint and real subscription events stop
    // arriving. Signature failures are still rejected; only parsing is lenient.
    it('acknowledges a correctly signed payload the SDK cannot parse', async () => {
      mockValidateEvent.mockImplementation(() => {
        // What validateEvent throws once the signature verified but parseEvent
        // rejected the body (SDKValidationError, not WebhookVerificationError).
        const err = new Error('Unknown event type: subscription.future_type');
        err.name = 'SDKValidationError';
        throw err;
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.future_type', data: {} }));

      expect(res.status).toBe(202);
      expect(res.body.received).toBe(true);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it('still returns 500 when a handler fails, so Polar retries', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'subscription.created',
        data: {
          customer: { externalId: 'user-1' },
          product: { id: 'prod_pro_123' },
          status: 'active',
        },
      });
      mockUpdateUser.mockRejectedValue(new Error('database unavailable'));

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.created' }));

      expect(res.status).toBe(500);
    });

    it('updates user plan on subscription.created with active status', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'subscription.created',
        data: {
          customer: { externalId: 'user-1' },
          product: { id: 'prod_pro_123' },
          status: 'active',
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.created' }));

      expect(res.status).toBe(200);
      expect(res.body.received).toBe(true);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro' });
    });

    // In Polar, "canceled" means the cancellation was scheduled - the customer
    // keeps what they paid for until the period ends - and "revoked" is when
    // access actually stops. Downgrading on canceled would cut a paying
    // customer off mid-period, contradicting the pricing FAQ ("you keep access
    // through the end of your paid period").
    it('does not downgrade on subscription.canceled (access runs to period end)', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'subscription.canceled',
        data: {
          customer: { externalId: 'user-2' },
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.canceled' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    // past_due means a charge failed and Polar is still retrying. Revoking
    // access on the first failed charge punishes a customer for an expired card
    // while the dunning window is still open.
    it('does not downgrade while a subscription is past_due', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'subscription.updated',
        data: {
          customer: { externalId: 'user-3' },
          product: { id: 'prod_pro_123' },
          status: 'past_due',
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.updated' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it('downgrades once dunning is exhausted (unpaid)', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'subscription.updated',
        data: {
          customer: { externalId: 'user-3' },
          product: { id: 'prod_pro_123' },
          status: 'unpaid',
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.updated' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-3', { plan: 'free' });
    });

    it('activates the plan on subscription.active', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'subscription.active',
        data: {
          customer: { externalId: 'user-4' },
          product: { id: 'prod_agency_123' },
          status: 'active',
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.active' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-4', { plan: 'agency' });
    });

    it('alerts the operator when a signature is rejected', async () => {
      mockValidateEvent.mockImplementation(() => {
        throw new MockWebhookVerificationError('Invalid signature');
      });

      await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'test' }));

      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'webhook_signature_invalid',
        expect.any(String),
        expect.any(String),
      );
    });

    it('alerts the operator when an event is acknowledged without being applied', async () => {
      mockValidateEvent.mockImplementation(() => {
        const err = new Error('Unknown event type: subscription.future_type');
        err.name = 'SDKValidationError';
        throw err;
      });

      await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.future_type' }));

      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'webhook_unparseable',
        expect.any(String),
        expect.any(String),
      );
    });

    // A full refund means the money went back, so the access it bought stops.
    // refundableAmount is what could still be given back; zero means the order
    // is exhausted.
    it('downgrades when an order is fully refunded', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'order.refunded',
        data: {
          customer: { externalId: 'user-5' },
          product: { id: 'prod_pro_123' },
          totalAmount: 2900,
          refundedAmount: 2900,
          refundableAmount: 0,
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'order.refunded' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-5', { plan: 'free' });
    });

    // Partial refunds are goodwill credits and prorations. Revoking access on
    // one would punish a customer who is still paying.
    it('leaves the plan alone on a partial refund', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'order.refunded',
        data: {
          customer: { externalId: 'user-5' },
          product: { id: 'prod_pro_123' },
          totalAmount: 2900,
          refundedAmount: 500,
          refundableAmount: 2400,
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'order.refunded' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    // The case the old `refundedAmount >= totalAmount` test got wrong. On a
    // taxed order the refunded figure is net while the total includes tax, so
    // a complete refund never reaches the total and read as partial - leaving
    // a fully refunded customer on a paid plan. refundableAmount is net and
    // accounts for prior refunds, so zero means exhausted regardless of tax.
    it('downgrades on a complete refund of a taxed order', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'order.refunded',
        data: {
          customer: { externalId: 'user-6' },
          product: { id: 'prod_pro_123' },
          totalAmount: 3480, // 2900 net + 580 tax
          refundedAmount: 2900, // net refunded - never reaches totalAmount
          refundableAmount: 0, // nothing left to give back
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'order.refunded' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-6', { plan: 'free' });
    });

    // Failing safe: without the field the plan is left alone, because wrongly
    // downgrading takes access from someone who may still be paying.
    it('leaves the plan alone when refundableAmount is absent', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'order.refunded',
        data: {
          customer: { externalId: 'user-6' },
          product: { id: 'prod_pro_123' },
          totalAmount: 2900,
          refundedAmount: 2900,
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'order.refunded' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it('downgrades to free on subscription.revoked', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'subscription.revoked',
        data: {
          customer: { externalId: 'user-2' },
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.revoked' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-2', { plan: 'free' });
    });

    it('alerts the operator when a subscription activates for a deleted account', async () => {
      mockUpdateUser.mockResolvedValueOnce(undefined);
      mockValidateEvent.mockReturnValue({
        type: 'subscription.active',
        data: {
          customer: { externalId: 'deleted-user' },
          product: { id: 'prod_pro_123' },
          status: 'active',
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'subscription.active' }));

      expect(res.status).toBe(200);
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'payment_for_missing_account',
        expect.any(String),
        expect.stringContaining('deleted-user'),
      );
    });

    it('alerts the operator when an order is paid for a deleted account', async () => {
      mockUpdateUser.mockResolvedValueOnce(undefined);
      mockValidateEvent.mockReturnValue({
        type: 'order.paid',
        data: { customer: { externalId: 'deleted-user' }, product: { id: 'prod_agency_123' } },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'order.paid' }));

      expect(res.status).toBe(200);
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'payment_for_missing_account',
        expect.any(String),
        expect.stringContaining('deleted-user'),
      );
    });

    it('activates plan on order.paid', async () => {
      mockValidateEvent.mockReturnValue({
        type: 'order.paid',
        data: {
          customer: { externalId: 'user-3' },
          product: { id: 'prod_agency_123' },
        },
      });

      const res = await request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type: 'order.paid' }));

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-3', { plan: 'agency' });
    });
  });

  // ── POST /sync ────────────────────────────────────────────
  //
  // The safety net for a missed webhook: ask Polar what the customer actually
  // holds and make the local record match.

  describe('POST /api/polar/sync', () => {
    const authAs = (plan: string) => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        req.user = { id: 'user-1', email: 'test@example.com', plan };
        next();
      });
    };

    it('returns 401 if not authenticated', async () => {
      const res = await request(app).post('/api/polar/sync');
      expect(res.status).toBe(401);
    });

    it('upgrades a user whose subscription webhook never arrived', async () => {
      authAs('free');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [{ productId: 'prod_pro_123', status: 'active' }],
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ plan: 'pro', changed: true });
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro' });
    });

    it('writes nothing when the plan already matches', async () => {
      authAs('pro');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [{ productId: 'prod_pro_123', status: 'active' }],
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.body).toEqual({ plan: 'pro', changed: false });
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    // A 404 is definitive - Polar holds no customer, so no subscription.
    it('downgrades when Polar has no customer record', async () => {
      authAs('pro');
      mockGetStateExternal.mockRejectedValue(
        Object.assign(new Error('Not found'), { status: 404 }),
      );
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.body).toEqual({ plan: 'free', changed: true });
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'free' });
    });

    // Anything else might be transient, and guessing could revoke access
    // someone is paying for.
    it('changes nothing when Polar is unreachable', async () => {
      authAs('pro');
      mockGetStateExternal.mockRejectedValue(new Error('Polar API timeout'));
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.status).toBe(500);
      expect(mockUpdateUser).not.toHaveBeenCalled();
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'sync_failed',
        expect.any(String),
        'Polar API timeout',
      );
    });

    // Staff accounts are granted by hand and have no Polar subscription behind
    // them. Reconciling would strip their access on the first call.
    it('never touches an internal account', async () => {
      authAs('internal');
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.body).toEqual({ plan: 'internal', changed: false });
      expect(mockGetStateExternal).not.toHaveBeenCalled();
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });
  });

  // ── GET /portal ───────────────────────────────────────────

  describe('GET /api/polar/portal', () => {
    it('returns 401 if not authenticated', async () => {
      const res = await request(app).get('/api/polar/portal');

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Not authenticated');
    });

    it('returns 404 if no customer found', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        req.user = { id: 'user-no-sub', email: 'nosub@test.com' };
        next();
      });
      mockGetExternal.mockRejectedValueOnce(
        Object.assign(new Error('Not found'), { statusCode: 404 }),
      );
      app = await buildApp();

      const res = await request(app).get('/api/polar/portal');

      expect(res.status).toBe(404);
      expect(res.body.error).toContain('No subscription found');
    });

    it('returns portalUrl for valid customer', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        req.user = { id: 'user-1', email: 'test@example.com' };
        next();
      });
      app = await buildApp();

      const res = await request(app).get('/api/polar/portal');

      expect(res.status).toBe(200);
      expect(res.body.portalUrl).toBe('https://polar.sh/portal/test');
    });
  });
});
