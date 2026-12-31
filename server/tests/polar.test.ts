import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Set env vars in hoisted block (runs before vi.mock and imports) ──
vi.hoisted(() => {
  process.env.POLAR_ACCESS_TOKEN = 'test-token';
  process.env.POLAR_FREE_PRODUCT_ID = 'prod_free_123';
  process.env.POLAR_PRO_PRODUCT_ID = 'prod_pro_123';
  process.env.POLAR_AGENCY_PRODUCT_ID = 'prod_agency_123';
  for (const key of ['PRO1', 'PRO3', 'PRO5', 'AGENCY10', 'AGENCY25', 'AGENCY50']) {
    process.env[`POLAR_${key}_MONTH_PRODUCT_ID`] = `prod_${key.toLowerCase()}_month`;
    process.env[`POLAR_${key}_YEAR_PRODUCT_ID`] = `prod_${key.toLowerCase()}_year`;
  }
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
  mockSubsGet,
  mockSubsUpdate,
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
    mockSubsGet: vi.fn(),
    mockSubsUpdate: vi.fn(),
  };
});

// ── Mock Polar SDK ────────────────────────────────────────────

vi.mock('@polar-sh/sdk', () => {
  class MockPolar {
    checkouts = { create: mockCheckoutsCreate };
    customers = { getStateExternal: mockGetStateExternal, getExternal: mockGetExternal };
    customerSessions = { create: mockSessionsCreate };
    subscriptions = { get: mockSubsGet, update: mockSubsUpdate };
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

// ── Mock site limit (needs a database) ────────────────────────

const {
  mockApplySiteLimit,
  mockSaveSitePick,
  mockLiveSiteCount,
  mockListLiveSiteIds,
  mockListLiveSites,
} = vi.hoisted(() => ({
  mockListLiveSites: vi.fn().mockResolvedValue([]),
  mockApplySiteLimit: vi.fn().mockResolvedValue({ paused: [], resumed: [] }),
  mockSaveSitePick: vi.fn().mockResolvedValue(undefined),
  mockLiveSiteCount: vi.fn().mockResolvedValue({ active: 0, paused: 0 }),
  mockListLiveSiteIds: vi.fn().mockResolvedValue([]),
}));
vi.mock('../services/siteLimit', () => ({
  applySiteLimit: mockApplySiteLimit,
  saveSitePick: mockSaveSitePick,
  liveSiteCount: mockLiveSiteCount,
  listLiveSiteIds: mockListLiveSiteIds,
  listLiveSites: mockListLiveSites,
}));

// ── Mock seat limit (needs a database) ────────────────────────

const { mockApplySeatLimit } = vi.hoisted(() => ({
  mockApplySeatLimit: vi.fn().mockResolvedValue({ suspend: [], resume: [], cancelInvites: [] }),
}));
vi.mock('../ee/seats', () => ({ applySeatLimit: mockApplySeatLimit }));

const { mockTrackEvent } = vi.hoisted(() => ({
  mockTrackEvent: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../services/analyticsService', () => ({ trackEvent: mockTrackEvent }));

const { mockHistory } = vi.hoisted(() => ({
  mockHistory: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../services/accountHistory', async (original) => ({
  ...(await original<typeof import('../services/accountHistory')>()),
  recordAccountHistory: mockHistory,
}));

const { mockLinkCloudflareSoon } = vi.hoisted(() => ({ mockLinkCloudflareSoon: vi.fn() }));
vi.mock('../services/aiBots/linkSoon', () => ({ linkCloudflareSoon: mockLinkCloudflareSoon }));

vi.mock('../services/usageService', () => ({
  resolveEffectivePlan: (plan?: string | null, role?: string) =>
    role === 'admin' ? 'internal' : plan || 'free',
}));

// ── Imports (after mocks) ─────────────────────────────────────

import {
  mapProductIds,
  getPlanForProductId,
  getProductId,
  getProductInfo,
  createCheckoutSession,
  getCustomerByExternalId,
  createCustomerPortalSession,
  resolvePlanFromSubscriptions,
  missingPaidProductEnvVars,
} from '../services/polarService';
import { storage } from '../storage';
import { withOwnerAccount, withMemberAccount } from './helpers/fakeAccount';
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
  describe('mapProductIds', () => {
    it('keeps the first mapping and warns with both env var names when an id repeats', () => {
      const warn = vi.fn();
      const maps = mapProductIds(
        { POLAR_PRO1_MONTH_PRODUCT_ID: 'prod_same', POLAR_PRO3_MONTH_PRODUCT_ID: 'prod_same' },
        warn,
      );
      expect(maps.info.get('prod_same')).toEqual({ plan: 'pro1', interval: 'month' });
      expect(maps.planToProduct.get('pro3:month')).toBe('prod_same');
      expect(warn).toHaveBeenCalledTimes(1);
      const message = String(warn.mock.calls[0][0]);
      expect(message).toContain('POLAR_PRO1_MONTH_PRODUCT_ID');
      expect(message).toContain('POLAR_PRO3_MONTH_PRODUCT_ID');
      expect(maps.duplicates).toEqual([
        {
          id: 'prod_same',
          first: 'POLAR_PRO1_MONTH_PRODUCT_ID',
          second: 'POLAR_PRO3_MONTH_PRODUCT_ID',
        },
      ]);
    });

    it('does not warn when every id is distinct', () => {
      const warn = vi.fn();
      mapProductIds({ POLAR_PRO1_MONTH_PRODUCT_ID: 'a', POLAR_PRO3_MONTH_PRODUCT_ID: 'b' }, warn);
      expect(warn).not.toHaveBeenCalled();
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

    it('returns agency50 for the agency50 product ID', () => {
      expect(getPlanForProductId('prod_agency50_year')).toBe('agency50');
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

    // A failed charge while Polar retries keeps the plan, on every path.
    it('keeps the plan of a past_due subscription', () => {
      expect(
        resolvePlanFromSubscriptions([{ productId: 'prod_pro_123', status: 'past_due' }]),
      ).toBe('pro');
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

    // A portal upgrade from Studio to Agency can leave both active for a moment.
    it('picks Agency over Studio when both are active', () => {
      expect(
        resolvePlanFromSubscriptions([
          { productId: 'prod_agency_123', status: 'active' },
          { productId: 'prod_agency50_month', status: 'active' },
        ]),
      ).toBe('agency50');
    });

    it('ignores products that map to no plan', () => {
      expect(
        resolvePlanFromSubscriptions([{ productId: 'prod_unknown_999', status: 'active' }]),
      ).toBe('free');
    });
  });

  describe('getProductId', () => {
    it('returns the month and year product of a size', () => {
      expect(getProductId('pro3', 'month')).toBe('prod_pro3_month');
      expect(getProductId('pro3', 'year')).toBe('prod_pro3_year');
    });

    it('serves legacy pro and agency in month only', () => {
      expect(getProductId('pro', 'month')).toBe('prod_pro_123');
      expect(() => getProductId('pro', 'year')).toThrow('No Polar product ID configured');
    });

    it('throws for a plan with no product', () => {
      expect(() => getProductId('enterprise' as never, 'month')).toThrow(
        'No Polar product ID configured',
      );
    });
  });

  describe('getProductInfo', () => {
    it('returns plan and interval of a product', () => {
      expect(getProductInfo('prod_agency25_month')).toEqual({
        plan: 'agency25',
        interval: 'month',
      });
      expect(getProductInfo('prod_pro5_year')).toEqual({ plan: 'pro5', interval: 'year' });
    });

    it('maps the legacy product ids to month', () => {
      expect(getProductInfo('prod_pro_123')).toEqual({ plan: 'pro', interval: 'month' });
      expect(getProductInfo('prod_agency_123')).toEqual({ plan: 'agency', interval: 'month' });
    });

    it('returns undefined for an unknown product', () => {
      expect(getProductInfo('prod_unknown_999')).toBeUndefined();
    });
  });

  describe('getPlanForProductId (intervals)', () => {
    it('maps both intervals of a size to the same plan', () => {
      expect(getPlanForProductId('prod_pro1_month')).toBe('pro1');
      expect(getPlanForProductId('prod_pro1_year')).toBe('pro1');
    });
  });

  describe('resolvePlanFromSubscriptions (sizes)', () => {
    it('picks agency10 over pro5', () => {
      expect(
        resolvePlanFromSubscriptions([
          { productId: 'prod_pro5_year', status: 'active' },
          { productId: 'prod_agency10_month', status: 'active' },
        ]),
      ).toBe('agency10');
    });
  });

  describe('missingPaidProductEnvVars', () => {
    it('names the 12 sold variables when none is set', () => {
      const missing = missingPaidProductEnvVars({});
      expect(missing).toHaveLength(12);
      expect(missing).toContain('POLAR_AGENCY50_MONTH_PRODUCT_ID');
      expect(missing).toContain('POLAR_PRO1_YEAR_PRODUCT_ID');
      expect(missing).not.toContain('POLAR_PRO_PRODUCT_ID');
    });

    it('lists only the variables that are not set', () => {
      const env: Record<string, string> = {};
      for (const key of ['PRO1', 'PRO3', 'PRO5', 'AGENCY10', 'AGENCY25', 'AGENCY50']) {
        env[`POLAR_${key}_MONTH_PRODUCT_ID`] = 'x';
        env[`POLAR_${key}_YEAR_PRODUCT_ID`] = 'y';
      }
      delete env.POLAR_AGENCY50_YEAR_PRODUCT_ID;
      expect(missingPaidProductEnvVars(env)).toEqual(['POLAR_AGENCY50_YEAR_PRODUCT_ID']);
    });
  });

  describe('createCheckoutSession', () => {
    it('returns a checkout URL', async () => {
      const result = await createCheckoutSession('prod_pro_123', 'user@test.com', 'user-1', true);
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
    // Reset auth to default (no user: the real middleware answers 401)
    mockAuthenticateToken.mockImplementation((_req: any, res: any) =>
      res.status(401).json({ error: 'Not authenticated' }),
    );
    mockGetExternal.mockResolvedValue({ id: 'cust_1' });
    mockSessionsCreate.mockResolvedValue({ customerPortalUrl: 'https://polar.sh/portal/test' });
    mockCheckoutsCreate.mockResolvedValue({ url: 'https://polar.sh/checkout/test-session' });
    mockUpdateUser.mockResolvedValue({});
    mockApplySiteLimit.mockResolvedValue({ paused: [], resumed: [] });
    mockApplySeatLimit.mockReset();
    mockApplySeatLimit.mockResolvedValue({ suspend: [], resume: [], cancelInvites: [] });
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
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'enterprise' });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Invalid plan name');
    });

    it('creates a checkout for every paid plan, Agency included', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      mockGetStateExternal.mockResolvedValue({ activeSubscriptions: [] });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'agency50' });

      expect(res.status).toBe(200);
      expect(res.body.checkoutUrl).toBe('https://polar.sh/checkout/test-session');
      expect(mockCheckoutsCreate).toHaveBeenCalledWith(
        expect.objectContaining({ products: ['prod_agency50_month'] }),
      );
    });

    it('rejects checkout for the legacy keys, which are no longer sold', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      app = await buildApp();

      for (const planName of ['pro', 'agency']) {
        const res = await request(app).post('/api/polar/checkout').send({ planName });
        expect(res.status).toBe(400);
      }
      expect(mockCheckoutsCreate).not.toHaveBeenCalled();
    });

    it('rejects checkout for the internal plan', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'internal' });

      expect(res.status).toBe(400);
      expect(mockCheckoutsCreate).not.toHaveBeenCalled();
    });

    it('returns 400 for retired plan names (starter/business)', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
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
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'free' });

      expect(res.status).toBe(400);
      expect(mockCheckoutsCreate).not.toHaveBeenCalled();
    });

    it('alerts the operator when checkout creation fails', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      mockCheckoutsCreate.mockRejectedValue(new Error('Polar API unavailable'));
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro1' });

      expect(res.status).toBe(500);
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'checkout_failed',
        expect.any(String),
        'Polar API unavailable',
      );
    });

    // A second checkout opens a second subscription and bills twice. Polar is
    // asked as well as the stored plan, because the webhook can land after the
    // customer is back on /pricing in another tab.
    it('refuses a customer who already pays, by stored plan or in Polar', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'pro' });
        next();
      });
      app = await buildApp();
      const byPlan = await request(app).post('/api/polar/checkout').send({ planName: 'agency10' });
      expect(byPlan.status).toBe(409);
      expect(byPlan.body.code).toBe('ALREADY_SUBSCRIBED');
      expect(byPlan.body.error).toBe(
        'You already have a subscription. Change plan on the billing page.',
      );

      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      mockGetStateExternal.mockResolvedValueOnce({
        activeSubscriptions: [{ productId: 'prod_pro_123', status: 'active' }],
      });
      app = await buildApp();
      const byPolar = await request(app).post('/api/polar/checkout').send({ planName: 'pro1' });
      expect(byPolar.status).toBe(409);

      expect(mockCheckoutsCreate).not.toHaveBeenCalled();
    });

    it('lets a free customer with the zero-cost subscription check out', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      mockGetStateExternal.mockResolvedValueOnce({
        activeSubscriptions: [{ productId: 'prod_free_123', status: 'active' }],
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro1' });

      expect(res.status).toBe(200);
    });

    const authFree = (trialEndsAt: Date | null) =>
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, {
          id: 'user-1',
          email: 'test@example.com',
          plan: 'free',
          trialEndsAt,
        });
        next();
      });

    it('offers a 7-day trial on the first checkout only', async () => {
      authFree(null);
      mockGetStateExternal.mockResolvedValue({ activeSubscriptions: [] });
      app = await buildApp();
      const first = await request(app).post('/api/polar/checkout').send({ planName: 'pro1' });
      expect(first.status).toBe(200);
      expect(mockCheckoutsCreate).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowTrial: true, trialInterval: 'day', trialIntervalCount: 7 }),
      );

      authFree(new Date('2026-01-08T00:00:00Z'));
      app = await buildApp();
      const second = await request(app).post('/api/polar/checkout').send({ planName: 'pro1' });
      expect(second.status).toBe(200);
      const args = mockCheckoutsCreate.mock.calls.at(-1)![0];
      expect(args.allowTrial).toBe(false);
      expect(args).not.toHaveProperty('trialInterval');
      expect(args).not.toHaveProperty('trialIntervalCount');
    });

    it('checks out the annual product', async () => {
      authFree(null);
      mockGetStateExternal.mockResolvedValue({ activeSubscriptions: [] });
      app = await buildApp();

      const res = await request(app)
        .post('/api/polar/checkout')
        .send({ planName: 'pro3', interval: 'year' });

      expect(res.status).toBe(200);
      expect(mockCheckoutsCreate).toHaveBeenCalledWith(
        expect.objectContaining({ products: ['prod_pro3_year'] }),
      );
    });

    describe('checkout_started', () => {
      const started = () =>
        mockTrackEvent.mock.calls
          .map(([event]) => event)
          .filter((event) => event.eventType === 'checkout_started');

      beforeEach(() => {
        mockTrackEvent.mockClear();
        mockGetStateExternal.mockResolvedValue({ activeSubscriptions: [] });
      });

      it.each([
        [null, true],
        [new Date('2026-01-08T00:00:00Z'), false],
      ])('names the plan, the interval and the trial (trial ended: %s)', async (ended, trial) => {
        authFree(ended);
        app = await buildApp();
        await request(app)
          .post('/api/polar/checkout')
          .set('User-Agent', 'Firefox')
          .send({ planName: 'pro1', interval: 'year' });

        expect(started()).toEqual([
          expect.objectContaining({
            userId: 'user-1',
            eventData: { plan: 'pro1', interval: 'year', trial },
            userAgent: 'Firefox',
          }),
        ]);
      });

      it('is not recorded for a customer who already pays', async () => {
        mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
          withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'pro' });
          next();
        });
        app = await buildApp();
        const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro1' });

        expect(res.status).toBe(409);
        expect(started()).toEqual([]);
      });

      it('never fails the checkout', async () => {
        mockTrackEvent.mockRejectedValueOnce(new Error('db down'));
        authFree(null);
        app = await buildApp();
        const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro1' });

        expect(res.body.checkoutUrl).toBe('https://polar.sh/checkout/test-session');
      });
    });

    it('refuses an unsold plan', async () => {
      authFree(null);
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro' });

      expect(res.status).toBe(400);
      expect(mockCheckoutsCreate).not.toHaveBeenCalled();
    });

    it('refuses an unknown billing interval', async () => {
      authFree(null);
      app = await buildApp();

      const res = await request(app)
        .post('/api/polar/checkout')
        .send({ planName: 'pro1', interval: 'week' });

      expect(res.status).toBe(400);
      expect(mockCheckoutsCreate).not.toHaveBeenCalled();
    });

    it('returns checkoutUrl for valid plan', async () => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan: 'free' });
        next();
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/checkout').send({ planName: 'pro1' });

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

    // Every plan-changing event now asks Polar what the customer holds and
    // stores that. Applying each event's own payload in arrival order let a
    // late retry undo an upgrade, and let a refund of an old order downgrade
    // a customer who still pays.
    const holds = (...subs: Array<{ productId: string; status: string }>) =>
      mockGetStateExternal.mockResolvedValue({ activeSubscriptions: subs });
    const storedPlan = (plan: string | null) =>
      vi
        .mocked(storage.getUser)
        .mockResolvedValue(plan === null ? undefined : ({ id: 'user-1', plan } as any));
    const send = async (type: string, data: Record<string, unknown>) => {
      mockValidateEvent.mockReturnValue({ type, data });
      return request(app)
        .post('/api/polar/webhooks')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ type }));
    };
    const customer = { customer: { externalId: 'user-1' } };

    it('still returns 500 when a handler fails, so Polar retries', async () => {
      storedPlan('free');
      holds({ productId: 'prod_pro_123', status: 'active' });
      mockUpdateUser.mockRejectedValue(new Error('database unavailable'));

      const res = await send('subscription.created', customer);

      expect(res.status).toBe(500);
    });

    it('returns 500 and writes nothing when Polar is unreachable, so Polar retries', async () => {
      storedPlan('pro');
      mockGetStateExternal.mockRejectedValue(new Error('Polar API timeout'));

      const res = await send('subscription.revoked', customer);

      expect(res.status).toBe(500);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    // Polar's customer state lags a product change by some seconds. Seen in
    // production on 2026-12-20: an upgrade from Pro 1 to Pro 3 stayed Pro 1,
    // because the webhook and the upgrade route both read the old state.
    it('stores the product of the subscription itself, not the lagging customer state', async () => {
      storedPlan('pro1');
      holds({ id: 'sub_1', productId: 'prod_pro1_month', status: 'trialing' } as any);
      mockSubsGet.mockResolvedValue({
        id: 'sub_1',
        productId: 'prod_pro3_month',
        status: 'active',
        trialEnd: null,
      });

      const res = await send('subscription.updated', customer);

      expect(res.status).toBe(200);
      expect(mockSubsGet).toHaveBeenCalledWith({ id: 'sub_1' });
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro3' });
    });

    it('falls back to the customer state when the subscription read fails', async () => {
      storedPlan('free');
      holds({ id: 'sub_1', productId: 'prod_pro1_month', status: 'active' } as any);
      mockSubsGet.mockRejectedValue(new Error('Polar API timeout'));

      const res = await send('subscription.created', customer);

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro1' });
    });

    describe('the event plan_started', () => {
      const becomes = async (from: string, productId: string | null) => {
        storedPlan(from);
        holds(...(productId ? [{ productId, status: 'active' }] : []));
        const res = await send('subscription.updated', customer);
        expect(res.status).toBe(200);
      };

      beforeEach(() => {
        mockTrackEvent.mockReset().mockResolvedValue(undefined);
      });

      it('is recorded when a free account gets a paid plan', async () => {
        await becomes('free', 'prod_pro1_month');
        expect(mockTrackEvent.mock.calls).toEqual([
          [{ userId: 'user-1', eventType: 'plan_started', eventData: { plan: 'pro1' } }],
        ]);
      });

      it.each([
        ['pro1', 'prod_pro3_month'],
        ['pro1', null],
        ['pro1', 'prod_pro1_month'],
      ])('is not recorded from %s to %s', async (from, productId) => {
        await becomes(from, productId);
        expect(mockTrackEvent).not.toHaveBeenCalled();
      });

      it('does not fail the webhook when it cannot be stored', async () => {
        mockTrackEvent.mockRejectedValue(new Error('down'));
        await becomes('free', 'prod_pro1_month');
        expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro1' });
      });

      // Polar sends subscription.created, subscription.active and order.paid
      // within milliseconds, and the browser asks /sync after the checkout.
      it('is recorded once when webhooks come at the same time', async () => {
        let plan = 'free';
        vi.mocked(storage.getUser).mockImplementation(async () => ({ id: 'user-1', plan }) as any);
        mockUpdateUser.mockImplementation(async (_id: string, patch: { plan: string }) => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          plan = patch.plan;
        });
        holds({ productId: 'prod_pro1_month', status: 'active' });

        const answers = await Promise.all(
          ['subscription.created', 'subscription.active', 'order.paid'].map((type) =>
            send(type, customer),
          ),
        );

        expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
        expect(mockTrackEvent).toHaveBeenCalledTimes(1);
        expect(mockUpdateUser).toHaveBeenCalledTimes(1);
        expect(mockHistory.mock.calls.filter(([row]) => row.kind === 'plan_changed')).toHaveLength(
          1,
        );
      });
    });

    describe('the account history', () => {
      const DAY = 24 * 60 * 60 * 1000;
      beforeEach(() => {
        mockTrackEvent.mockReset().mockResolvedValue(undefined);
        mockHistory.mockReset().mockResolvedValue(undefined);
        mockSubsGet.mockReset().mockRejectedValue(new Error('not found'));
      });
      const rows = () => mockHistory.mock.calls.map(([row]) => row);

      it('keeps the start of a trial once', async () => {
        const trialEnd = new Date(Date.now() + 7 * DAY);
        storedPlan('free');
        holds({ id: 'sub_1', productId: 'prod_pro1_month', status: 'trialing' } as any);
        mockSubsGet.mockResolvedValue({
          id: 'sub_1',
          productId: 'prod_pro1_month',
          status: 'trialing',
          trialEnd,
        });
        await send('subscription.created', customer);
        const started = {
          userId: 'user-1',
          kind: 'plan_changed',
          fromPlan: 'free',
          toPlan: 'pro1',
          trial: true,
        };
        expect(rows()).toEqual([started]);

        storedPlan('pro1');
        await send('subscription.updated', customer);
        expect(rows()).toEqual([started]);
      });

      it('keeps the end of a plan', async () => {
        storedPlan('pro1');
        holds();
        await send('subscription.revoked', customer);
        expect(rows()).toEqual([
          {
            userId: 'user-1',
            kind: 'plan_changed',
            fromPlan: 'pro1',
            toPlan: 'free',
            trial: false,
          },
        ]);
      });

      it('keeps nothing for an account without a plan that stays free', async () => {
        vi.mocked(storage.getUser).mockResolvedValue({ id: 'user-1', plan: null } as any);
        holds();
        await send('subscription.updated', customer);
        expect(rows()).toEqual([]);
      });

      it('keeps the reason of a cancellation, never the comment', async () => {
        storedPlan('pro1');
        const res = await send('subscription.canceled', {
          ...customer,
          customerCancellationReason: 'too_expensive',
          customerCancellationComment: 'my words',
        });
        expect(res.status).toBe(200);
        expect(rows()).toEqual([
          { userId: 'user-1', kind: 'cancel_scheduled', detail: 'too_expensive' },
        ]);
        expect(JSON.stringify(mockHistory.mock.calls)).not.toContain('my words');
      });

      it('leaves out the end of the free subscription, which is no cancellation of a customer', async () => {
        storedPlan('pro1');
        await send('subscription.canceled', { ...customer, productId: 'prod_free_123' });
        await send('subscription.canceled', {});
        expect(rows()).toEqual([]);
      });

      it('keeps the end of a cancellation, and reads the plan as before', async () => {
        storedPlan('free');
        holds({ productId: 'prod_pro1_month', status: 'active' });
        await send('subscription.uncanceled', customer);
        expect(rows()).toEqual([
          { userId: 'user-1', kind: 'cancel_undone' },
          expect.objectContaining({ kind: 'plan_changed', toPlan: 'pro1' }),
        ]);
        expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro1' });
      });

      it('keeps a payment, not an order of 0', async () => {
        storedPlan('pro1');
        holds({ productId: 'prod_pro1_month', status: 'active' });
        await send('order.paid', { ...customer, totalAmount: 0 });
        expect(rows()).toEqual([]);
        await send('order.paid', { ...customer, totalAmount: 2900 });
        expect(rows()).toEqual([{ userId: 'user-1', kind: 'first_payment' }]);
      });

      it.each(['subscription.canceled', 'subscription.uncanceled', 'order.paid'])(
        'never fails the webhook %s',
        async (type) => {
          mockHistory.mockRejectedValue(new Error('down'));
          storedPlan('free');
          holds({ productId: 'prod_pro1_month', status: 'active' });
          const res = await send(type, { ...customer, totalAmount: 2900 });
          expect(res.status).toBe(200);
          if (type !== 'subscription.canceled')
            expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro1' });
        },
      );
    });

    describe('trials and site limits', () => {
      const trialEnd = new Date('2026-12-26T10:00:00Z');

      it('stores the trial end from the live subscription', async () => {
        storedPlan('free');
        holds({ productId: 'prod_pro1_month', status: 'trialing', trialEnd } as any);

        const res = await send('subscription.created', customer);

        expect(res.status).toBe(200);
        expect(mockUpdateUser).toHaveBeenCalledWith('user-1', {
          plan: 'pro1',
          trialEndsAt: trialEnd,
        });
      });

      it('does not clear the stored trial end when the subscription has none', async () => {
        vi.mocked(storage.getUser).mockResolvedValue({
          id: 'user-1',
          plan: 'pro1',
          trialEndsAt: trialEnd,
        } as any);
        holds({ productId: 'prod_pro1_month', status: 'active', trialEnd: null } as any);

        await send('subscription.updated', customer);

        expect(mockUpdateUser).not.toHaveBeenCalled();
        expect(mockApplySiteLimit).toHaveBeenCalledWith('user-1');
      });

      it('writes the trial end only when it differs from the stored one', async () => {
        vi.mocked(storage.getUser).mockResolvedValue({
          id: 'user-1',
          plan: 'pro1',
          trialEndsAt: new Date(trialEnd.getTime()),
        } as any);
        holds({ productId: 'prod_pro1_month', status: 'trialing', trialEnd } as any);

        await send('subscription.updated', customer);

        expect(mockUpdateUser).not.toHaveBeenCalled();
      });

      it('applies the site limit after every plan change', async () => {
        storedPlan('pro5');
        holds({ productId: 'prod_pro3_month', status: 'active' });
        const order: string[] = [];
        mockUpdateUser.mockImplementation(async () => void order.push('update'));
        mockApplySiteLimit.mockImplementation(async () => {
          order.push('limit');
          return { paused: [], resumed: [] };
        });

        const res = await send('subscription.updated', customer);

        expect(res.status).toBe(200);
        expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro3' });
        expect(mockApplySiteLimit).toHaveBeenCalledTimes(1);
        expect(mockApplySiteLimit).toHaveBeenCalledWith('user-1');
        expect(order).toEqual(['update', 'limit']);
      });

      it('applies the seat limit right after the site limit on a plan change', async () => {
        storedPlan('agency25');
        holds({ productId: 'prod_agency10_month', status: 'active' });
        const order: string[] = [];
        mockUpdateUser.mockImplementation(async () => void order.push('update'));
        mockApplySiteLimit.mockImplementation(async () => {
          order.push('sites');
          return { paused: [], resumed: [] };
        });
        mockApplySeatLimit.mockImplementation(async () => {
          order.push('seats');
          return { suspend: [], resume: [], cancelInvites: [] };
        });

        const res = await send('subscription.updated', customer);

        expect(res.status).toBe(200);
        expect(mockApplySeatLimit).toHaveBeenCalledTimes(1);
        expect(mockApplySeatLimit).toHaveBeenCalledWith('user-1');
        expect(order).toEqual(['update', 'sites', 'seats']);
      });

      it('applies the seat limit when the plan is unchanged', async () => {
        storedPlan('pro');
        holds({ productId: 'prod_pro_123', status: 'active' });

        await send('subscription.updated', customer);

        expect(mockApplySeatLimit).toHaveBeenCalledTimes(1);
      });

      it('returns 500 when the seat limit fails, so Polar retries', async () => {
        storedPlan('pro');
        holds({ productId: 'prod_pro_123', status: 'active' });
        mockApplySeatLimit.mockRejectedValue(new Error('lock timeout'));

        const res = await send('subscription.updated', customer);

        expect(res.status).toBe(500);
      });

      it('does not apply the seat limit when the site limit fails', async () => {
        storedPlan('pro');
        holds({ productId: 'prod_pro_123', status: 'active' });
        mockApplySiteLimit.mockRejectedValue(new Error('lock timeout'));

        await send('subscription.updated', customer);

        expect(mockApplySeatLimit).not.toHaveBeenCalled();
      });

      it.each([
        ['an upgrade', 'free', 'prod_pro3_month', 'active'],
        ['a trial start', 'free', 'prod_pro1_month', 'trialing'],
        ['a legacy plan', 'free', 'prod_pro_123', 'active'],
      ])('loads the AI bot visits after %s, once the plan is stored', async (_n, plan, id, st) => {
        storedPlan(plan);
        holds({ productId: id, status: st });
        const order: string[] = [];
        mockUpdateUser.mockImplementation(async () => void order.push('update'));
        mockLinkCloudflareSoon.mockImplementation(() => void order.push('load'));

        const res = await send('subscription.active', customer);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ received: true });
        expect(mockLinkCloudflareSoon.mock.calls).toEqual([['user-1']]);
        expect(order).toEqual(['update', 'load']);
      });

      it.each([
        ['the plan is unchanged', 'pro3', 'prod_pro3_month', 'active'],
        ['the old plan had the feature too', 'pro3', 'prod_agency10_month', 'active'],
        ['the plan is lost', 'pro3', 'prod_pro3_month', 'unpaid'],
      ])('loads no AI bot visits when %s', async (_n, plan, id, st) => {
        storedPlan(plan);
        holds({ productId: id, status: st });

        const res = await send('subscription.updated', customer);

        expect(res.status).toBe(200);
        expect(mockLinkCloudflareSoon).not.toHaveBeenCalled();
      });

      it('starts the load also when the site limit fails: the retry finds the same plan', async () => {
        storedPlan('free');
        holds({ productId: 'prod_pro3_month', status: 'active' });
        mockApplySiteLimit.mockRejectedValue(new Error('lock timeout'));

        const res = await send('subscription.active', customer);

        expect(res.status).toBe(500);
        expect(mockLinkCloudflareSoon).toHaveBeenCalledTimes(1);
      });

      it('applies the site limit when the plan is unchanged', async () => {
        storedPlan('pro');
        holds({ productId: 'prod_pro_123', status: 'active' });

        await send('subscription.updated', customer);

        expect(mockUpdateUser).not.toHaveBeenCalled();
        expect(mockApplySiteLimit).toHaveBeenCalledTimes(1);
      });

      it('keeps the plan and does not apply a lower limit for an unmapped product', async () => {
        storedPlan('agency');
        holds({ productId: 'prod_not_configured', status: 'active' });

        await send('subscription.updated', customer);

        expect(mockUpdateUser).not.toHaveBeenCalled();
        expect(mockApplySiteLimit).not.toHaveBeenCalled();
      });

      it('does not apply the site limit for an internal account or a missing user', async () => {
        storedPlan('internal');
        holds();
        await send('subscription.revoked', customer);
        storedPlan(null);
        await send('subscription.revoked', customer);

        expect(mockApplySiteLimit).not.toHaveBeenCalled();
      });

      it('returns 500 when the site limit fails, so Polar retries', async () => {
        storedPlan('pro');
        holds({ productId: 'prod_pro_123', status: 'active' });
        mockApplySiteLimit.mockRejectedValue(new Error('lock timeout'));

        const res = await send('subscription.updated', customer);

        expect(res.status).toBe(500);
      });
    });

    it('sets the plan Polar holds on subscription.created', async () => {
      storedPlan('free');
      holds({ productId: 'prod_pro_123', status: 'active' });

      const res = await send('subscription.created', {
        ...customer,
        product: { id: 'prod_pro_123' },
        status: 'active',
      });

      expect(res.status).toBe(200);
      expect(res.body.received).toBe(true);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro' });
    });

    // Polar retries failed deliveries, so an old "pro" update can arrive after
    // the upgrade to agency. The payload is stale; Polar's state is not.
    it('ignores a stale payload that arrives after an upgrade', async () => {
      storedPlan('agency');
      holds({ productId: 'prod_agency_123', status: 'active' });

      const res = await send('subscription.updated', {
        ...customer,
        product: { id: 'prod_pro_123' },
        status: 'active',
      });

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    // In Polar, "canceled" means the cancellation was scheduled - the customer
    // keeps what they paid for until the period ends - and "revoked" is when
    // access actually stops. Downgrading on canceled would cut a paying
    // customer off mid-period, contradicting the pricing FAQ ("you keep access
    // through the end of your paid period").
    it('does not downgrade on subscription.canceled (access runs to period end)', async () => {
      storedPlan('pro');

      const res = await send('subscription.canceled', customer);

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    // past_due means a charge failed and Polar is still retrying. Revoking
    // access on the first failed charge punishes a customer for an expired card
    // while the dunning window is still open.
    it('does not downgrade while a subscription is past_due', async () => {
      storedPlan('pro');
      holds({ productId: 'prod_pro_123', status: 'past_due' });

      const res = await send('subscription.updated', { ...customer, status: 'past_due' });

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it('downgrades once dunning is exhausted (unpaid)', async () => {
      storedPlan('pro');
      holds({ productId: 'prod_pro_123', status: 'unpaid' });

      const res = await send('subscription.updated', { ...customer, status: 'unpaid' });

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'free' });
    });

    // A product created in Polar before its env value is set (or after an
    // .env edit dropped it) maps to no plan. A live subscription to it is a
    // paying customer: keep their plan and tell the operator.
    it('keeps the plan and alerts when a live subscription has an unknown product', async () => {
      storedPlan('agency');
      holds({ productId: 'prod_not_configured', status: 'active' });

      const res = await send('subscription.updated', {
        ...customer,
        product: { id: 'prod_not_configured' },
        status: 'active',
      });

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'unmapped_product',
        expect.any(String),
        expect.stringContaining('prod_not_configured'),
      );
    });

    it('still raises the plan when an unknown product sits beside a known one', async () => {
      storedPlan('free');
      holds(
        { productId: 'prod_not_configured', status: 'active' },
        { productId: 'prod_pro_123', status: 'active' },
      );

      await send('subscription.created', { ...customer, product: { id: 'prod_pro_123' } });

      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'pro' });
    });

    it('downgrades to free on subscription.revoked', async () => {
      storedPlan('pro');
      holds();

      const res = await send('subscription.revoked', customer);

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'free' });
    });

    it('activates the plan on order.paid', async () => {
      storedPlan('free');
      holds({ productId: 'prod_agency_123', status: 'active' });

      const res = await send('order.paid', { ...customer, product: { id: 'prod_agency_123' } });

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'agency' });
    });

    // A goodwill refund of last month's charge emptied that order
    // (refundableAmount 0), and the old handler set the customer to free
    // although their subscription still ran.
    it('keeps the plan when a refunded order leaves the subscription active', async () => {
      storedPlan('pro');
      holds({ productId: 'prod_pro_123', status: 'active' });

      const res = await send('order.refunded', { ...customer, refundableAmount: 0 });

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it('downgrades after a refund once the subscription is revoked in Polar', async () => {
      storedPlan('pro');
      holds();

      const res = await send('order.refunded', { ...customer, refundableAmount: 0 });

      expect(res.status).toBe(200);
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { plan: 'free' });
    });

    // Staff accounts are granted by hand and have no Polar subscription.
    it('never touches an internal account', async () => {
      storedPlan('internal');
      holds();

      const res = await send('subscription.revoked', customer);

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
    });

    it('alerts the operator when a paid plan belongs to a deleted account', async () => {
      storedPlan(null);
      holds({ productId: 'prod_pro_123', status: 'active' });

      const res = await send('subscription.active', {
        customer: { externalId: 'deleted-user' },
      });

      expect(res.status).toBe(200);
      expect(mockUpdateUser).not.toHaveBeenCalled();
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'payment_for_missing_account',
        expect.any(String),
        expect.stringContaining('deleted-user'),
      );
    });

    it('acknowledges an event without a customer id', async () => {
      const res = await send('subscription.updated', { customer: {} });

      expect(res.status).toBe(200);
      expect(mockGetStateExternal).not.toHaveBeenCalled();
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
  });

  // ── POST /sync ────────────────────────────────────────────
  //
  // The safety net for a missed webhook: ask Polar what the customer actually
  // holds and make the local record match.

  describe('POST /api/polar/sync', () => {
    const authAs = (plan: string) => {
      mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com', plan });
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
      expect(mockLinkCloudflareSoon.mock.calls).toEqual([['user-1']]);
    });

    // The webhook can store the plan between the sign-in check and this request.
    it('answers the new plan when a webhook was faster', async () => {
      authAs('free');
      vi.mocked(storage.getUser).mockResolvedValueOnce({ id: 'user-1', plan: 'pro' } as any);
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [{ productId: 'prod_pro_123', status: 'active' }],
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.body).toEqual({ plan: 'pro', changed: true });
      expect(mockUpdateUser).not.toHaveBeenCalled();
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

    it('applies the site limit after a plan change and when the plan is unchanged', async () => {
      authAs('free');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [{ productId: 'prod_pro_123', status: 'active' }],
      });
      app = await buildApp();
      const changed = await request(app).post('/api/polar/sync');
      expect(changed.body.changed).toBe(true);
      expect(mockApplySiteLimit).toHaveBeenCalledTimes(1);
      expect(mockApplySiteLimit).toHaveBeenCalledWith('user-1');

      authAs('pro');
      app = await buildApp();
      const same = await request(app).post('/api/polar/sync');
      expect(same.body.changed).toBe(false);
      expect(mockApplySiteLimit).toHaveBeenCalledTimes(2);
    });

    it('stores the trial end from the live subscription', async () => {
      const trialEnd = new Date('2026-12-26T10:00:00Z');
      authAs('pro1');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [{ productId: 'prod_pro1_month', status: 'trialing', trialEnd }],
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.body).toEqual({ plan: 'pro1', changed: false });
      expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { trialEndsAt: trialEnd });
    });

    it('does not apply the site limit when the plan is kept for an unmapped product', async () => {
      authAs('agency');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [{ productId: 'prod_not_configured', status: 'active' }],
      });
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.body).toEqual({ plan: 'agency', changed: false });
      expect(mockApplySiteLimit).not.toHaveBeenCalled();
    });

    it('answers 500 when the site limit fails', async () => {
      authAs('pro');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [{ productId: 'prod_pro_123', status: 'active' }],
      });
      mockApplySiteLimit.mockRejectedValue(new Error('lock timeout'));
      app = await buildApp();

      const res = await request(app).post('/api/polar/sync');

      expect(res.status).toBe(500);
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
      expect(mockApplySiteLimit).not.toHaveBeenCalled();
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
        withOwnerAccount(req, { id: 'user-no-sub', email: 'nosub@test.com' });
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
        withOwnerAccount(req, { id: 'user-1', email: 'test@example.com' });
        next();
      });
      app = await buildApp();

      const res = await request(app).get('/api/polar/portal');

      expect(res.status).toBe(200);
      expect(res.body.portalUrl).toBe('https://polar.sh/portal/test');
    });
  });
});

// ══════════════════════════════════════════════════════════════
// Read, change and undo a subscription (phase 3c)
// ══════════════════════════════════════════════════════════════

describe('subscription routes', () => {
  let app: express.Express;
  let userSeq = 0;
  let userId = 'sub-user-0';
  const APPLIES_AT = new Date('2027-01-10T00:00:00.000Z');
  const siteIds = (n: number) => Array.from({ length: n }, (_, i) => `site-${i + 1}`);

  /** The signed-in account. A new ID per test keeps the hourly limit apart. */
  function authAs(plan: string, extra: Record<string, unknown> = {}) {
    userId = `sub-user-${++userSeq}`;
    const user = { id: userId, email: 'sub@example.com', plan, role: 'user', ...extra };
    mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, user);
      next();
    });
    vi.mocked(storage.getUser).mockResolvedValue(user as any);
  }

  /** Polar holds one live subscription to this product. */
  function holds(productId: string, extra: Record<string, unknown> = {}) {
    const sub = {
      id: 'sub_1',
      productId,
      status: 'active',
      trialEnd: null,
      currentPeriodEnd: APPLIES_AT,
      cancelAtPeriodEnd: false,
      pendingUpdate: null,
      ...extra,
    };
    mockGetStateExternal.mockResolvedValue({
      activeSubscriptions: [{ id: 'sub_1', productId, status: 'active', trialEnd: null }],
    });
    mockSubsGet.mockResolvedValue(sub);
    mockSubsUpdate.mockImplementation(async (arg: any) => ({
      ...sub,
      productId: arg.subscriptionUpdate.productId ?? sub.productId,
      pendingUpdate: arg.subscriptionUpdate.productId
        ? { productId: arg.subscriptionUpdate.productId, appliesAt: APPLIES_AT }
        : null,
    }));
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    mockApplySiteLimit.mockResolvedValue({ paused: [], resumed: [] });
    mockSaveSitePick.mockResolvedValue(undefined);
    mockLiveSiteCount.mockResolvedValue({ active: 0, paused: 0 });
    mockListLiveSiteIds.mockResolvedValue([]);
    mockListLiveSites.mockResolvedValue([]);
    mockAlertPolarIssue.mockResolvedValue(undefined);
    app = await buildApp();
  });

  describe('POST /api/polar/change', () => {
    it('downgrade stores the pick and schedules the change at period end', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month', keepDomainIds: siteIds(3) });

      expect(res.status).toBe(200);
      expect(mockSaveSitePick).toHaveBeenCalledWith(userId, siteIds(3));
      expect(mockSubsUpdate).toHaveBeenCalledWith({
        id: 'sub_1',
        subscriptionUpdate: { productId: 'prod_pro3_month', prorationBehavior: 'next_period' },
      });
      expect(res.body).toEqual({
        plan: 'pro3',
        interval: 'month',
        effective: 'period_end',
        appliesAt: APPLIES_AT.toISOString(),
      });
      expect(mockApplySiteLimit).not.toHaveBeenCalled();
    });

    // Seen in production on 2026-12-20: a product change ends Polar's trial
    // unless the update carries the trial end. Kris: the trial keeps its
    // first end date, and the first charge comes after it.
    it('upgrade during a trial keeps the trial end of the first plan', async () => {
      const trialEnd = new Date('2026-12-27T14:40:33.000Z');
      authAs('pro1', { trialEndsAt: trialEnd });
      holds('prod_pro1_month', { status: 'trialing', trialEnd });

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(200);
      expect(mockSubsUpdate).toHaveBeenCalledWith({
        id: 'sub_1',
        subscriptionUpdate: {
          productId: 'prod_pro3_month',
          prorationBehavior: 'invoice',
          trialEnd,
        },
      });
    });

    it('upgrade of a paid subscription sends no trial end', async () => {
      authAs('pro1');
      holds('prod_pro1_month');

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(200);
      expect(mockSubsUpdate).toHaveBeenCalledWith({
        id: 'sub_1',
        subscriptionUpdate: { productId: 'prod_pro3_month', prorationBehavior: 'invoice' },
      });
    });

    it('downgrade without a pick is refused when sites do not fit', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_PICK');
      expect(mockSubsUpdate).not.toHaveBeenCalled();
      expect(mockSaveSitePick).not.toHaveBeenCalled();
    });

    it('refuses a pick with the wrong number of sites', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month', keepDomainIds: siteIds(2) });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_PICK');
      expect(mockSubsUpdate).not.toHaveBeenCalled();
    });

    it('refuses a pick with a site of another account', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));

      const res = await request(app)
        .post('/api/polar/change')
        .send({
          plan: 'pro3',
          interval: 'month',
          keepDomainIds: ['site-1', 'site-2', 'other-account-site'],
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_PICK');
      expect(mockSaveSitePick).not.toHaveBeenCalled();
      expect(mockSubsUpdate).not.toHaveBeenCalled();
    });

    it('refuses a pick with a duplicate site', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month', keepDomainIds: ['site-1', 'site-1', 'site-2'] });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_PICK');
    });

    it('needs no pick when the sites already fit the smaller plan', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(2));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(200);
      expect(res.body.effective).toBe('period_end');
      expect(mockSaveSitePick).not.toHaveBeenCalled();
      expect(mockSubsUpdate).toHaveBeenCalledWith({
        id: 'sub_1',
        subscriptionUpdate: { productId: 'prod_pro3_month', prorationBehavior: 'next_period' },
      });
    });

    it('upgrade changes the plan at once', async () => {
      authAs('pro3');
      holds('prod_pro3_month');

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'agency10', interval: 'month' });

      expect(res.status).toBe(200);
      expect(mockSubsUpdate).toHaveBeenCalledWith({
        id: 'sub_1',
        subscriptionUpdate: { productId: 'prod_agency10_month', prorationBehavior: 'invoice' },
      });
      expect(mockApplySiteLimit).toHaveBeenCalledWith(userId);
      expect(mockApplySeatLimit).toHaveBeenCalledWith(userId);
      expect(res.body).toEqual({
        plan: 'agency10',
        interval: 'month',
        effective: 'now',
        appliesAt: null,
      });
      expect(mockSaveSitePick).not.toHaveBeenCalled();
    });

    it('an upgrade stays a success when storing the plan fails', async () => {
      authAs('pro3');
      holds('prod_pro3_month');
      mockApplySiteLimit.mockRejectedValueOnce(new Error('db down'));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'agency10', interval: 'month' });

      expect(res.status).toBe(200);
      expect(res.body.effective).toBe('now');
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'sync_failed',
        expect.any(String),
        'db down',
      );
    });

    it('month to year is an upgrade', async () => {
      authAs('pro3');
      holds('prod_pro3_month');

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'year' });

      expect(res.status).toBe(200);
      expect(res.body.effective).toBe('now');
      expect(mockSubsUpdate).toHaveBeenCalledWith({
        id: 'sub_1',
        subscriptionUpdate: { productId: 'prod_pro3_year', prorationBehavior: 'invoice' },
      });
    });

    it('year to month is a downgrade at period end', async () => {
      authAs('pro3');
      holds('prod_pro3_year');
      mockListLiveSiteIds.mockResolvedValue(siteIds(3));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(200);
      expect(res.body.effective).toBe('period_end');
    });

    it('a Polar failure pauses nothing', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));
      mockSubsUpdate.mockRejectedValue(new Error('Polar is down'));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month', keepDomainIds: siteIds(3) });

      expect(res.status).toBe(502);
      expect(res.body.code).toBe('POLAR_FAILED');
      expect(mockApplySiteLimit).not.toHaveBeenCalled();
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'change_failed',
        expect.any(String),
        expect.stringContaining('Polar is down'),
      );
    });

    it('an upgrade with a pending downgrade clears the pending change first', async () => {
      authAs('pro5');
      holds('prod_pro5_month', {
        pendingUpdate: { productId: 'prod_pro3_month', appliesAt: APPLIES_AT },
      });

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'agency10', interval: 'month' });

      expect(res.status).toBe(200);
      expect(mockSubsUpdate).toHaveBeenCalledTimes(2);
      expect(mockSubsUpdate.mock.calls[0][0]).toEqual({
        id: 'sub_1',
        subscriptionUpdate: { pendingUpdate: null },
      });
      expect(mockSubsUpdate.mock.calls[1][0]).toEqual({
        id: 'sub_1',
        subscriptionUpdate: { productId: 'prod_agency10_month', prorationBehavior: 'invoice' },
      });
    });

    it('an upgrade with no pending change does not clear anything', async () => {
      authAs('pro3');
      holds('prod_pro3_month');

      await request(app).post('/api/polar/change').send({ plan: 'agency10', interval: 'month' });

      expect(mockSubsUpdate).toHaveBeenCalledTimes(1);
      expect(mockSubsUpdate.mock.calls[0][0].subscriptionUpdate).not.toHaveProperty(
        'pendingUpdate',
      );
    });

    it("answers POLAR_REFUSED with Polar's message when Polar answers 4xx", async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));
      mockSubsUpdate.mockRejectedValue(
        Object.assign(new Error('API error occurred'), {
          statusCode: 422,
          body: JSON.stringify({ detail: 'Subscription is already canceled.' }),
        }),
      );

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month', keepDomainIds: siteIds(3) });

      expect(res.status).toBe(502);
      expect(res.body.code).toBe('POLAR_REFUSED');
      expect(res.body.error).toBe(
        'The billing service refused the change: Subscription is already canceled.',
      );
    });

    it('does not leak ids from a Polar message', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));
      mockSubsUpdate.mockRejectedValue(
        Object.assign(new Error('x'), {
          statusCode: 400,
          body: JSON.stringify({
            detail: 'Product 3f2b8c1e-1111-4222-8333-444455556666 is archived.',
          }),
        }),
      );

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month', keepDomainIds: siteIds(3) });

      expect(res.body.code).toBe('POLAR_REFUSED');
      expect(res.body.error).not.toMatch(/3f2b8c1e/);
    });

    it('still says it could not reach Polar for a 5xx', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));
      mockSubsUpdate.mockRejectedValue(
        Object.assign(new Error('bad gateway'), { statusCode: 502 }),
      );

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month', keepDomainIds: siteIds(3) });

      expect(res.body.code).toBe('POLAR_FAILED');
    });

    it('answers POLAR_REFUSED when the subscription lookup gets a 4xx', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockSubsGet.mockRejectedValue(
        Object.assign(new Error('x'), {
          statusCode: 403,
          body: JSON.stringify({ detail: 'Token cannot read subscriptions.' }),
        }),
      );

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.body.code).toBe('POLAR_REFUSED');
      expect(res.body.error).toContain('Token cannot read subscriptions.');
    });

    it('a database failure is a 500, not a Polar failure', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockResolvedValue(siteIds(5));
      mockSaveSitePick.mockRejectedValue(new Error('db down'));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month', keepDomainIds: siteIds(3) });

      expect(res.status).toBe(500);
      expect(res.body.code).toBeUndefined();
      expect(res.body.error).toEqual(expect.any(String));
      expect(mockSubsUpdate).not.toHaveBeenCalled();
      expect(mockAlertPolarIssue).not.toHaveBeenCalledWith(
        'change_failed',
        expect.anything(),
        expect.anything(),
      );
    });

    it('a failed site lookup is a 500, not a Polar failure', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockListLiveSiteIds.mockRejectedValue(new Error('db down'));

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(500);
      expect(mockSubsUpdate).not.toHaveBeenCalled();
      expect(mockAlertPolarIssue).not.toHaveBeenCalledWith(
        'change_failed',
        expect.anything(),
        expect.anything(),
      );
    });

    it('refuses without a live paid subscription', async () => {
      authAs('free');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [{ id: 'sub_f', productId: 'prod_free_123', status: 'active' }],
      });

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('NO_SUBSCRIPTION');
      expect(mockSubsUpdate).not.toHaveBeenCalled();
    });

    it('refuses the plan the account already has', async () => {
      authAs('pro3');
      holds('prod_pro3_month');

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SAME_PLAN');
      expect(mockSubsUpdate).not.toHaveBeenCalled();
    });

    it('refuses and alerts when the account has two live paid subscriptions', async () => {
      authAs('pro3');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [
          { id: 'sub_1', productId: 'prod_pro3_month', status: 'active' },
          { id: 'sub_2', productId: 'prod_pro5_month', status: 'trialing' },
        ],
      });

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'agency10', interval: 'month' });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('MANY_SUBSCRIPTIONS');
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'many_subscriptions',
        expect.any(String),
        expect.stringContaining(userId),
      );
      expect(mockSubsUpdate).not.toHaveBeenCalled();
    });

    it('rejects a body with an unknown plan', async () => {
      authAs('pro3');

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'free', interval: 'month' });

      expect(res.status).toBe(400);
      expect(mockGetStateExternal).not.toHaveBeenCalled();
    });

    it('answers 401 without a user', async () => {
      mockAuthenticateToken.mockImplementation((_req: any, res: any) =>
        res.status(401).json({ error: 'Not authenticated' }),
      );

      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(401);
    });

    it('allows 10 changes an hour for an account, then answers 429', async () => {
      authAs('pro3');
      holds('prod_pro3_month');

      for (let i = 0; i < 10; i++) {
        const ok = await request(app)
          .post('/api/polar/change')
          .send({ plan: 'pro3', interval: 'month' });
        expect(ok.status).toBe(409);
      }
      const res = await request(app)
        .post('/api/polar/change')
        .send({ plan: 'pro3', interval: 'month' });

      expect(res.status).toBe(429);
      expect(res.body.code).toBe('RATE_LIMITED');
    });
  });

  describe('POST /api/polar/change/undo', () => {
    it('undo clears the pending change', async () => {
      authAs('pro5');
      holds('prod_pro5_month');

      const res = await request(app).post('/api/polar/change/undo');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ pendingChange: null });
      expect(mockSubsUpdate).toHaveBeenCalledWith({
        id: 'sub_1',
        subscriptionUpdate: { pendingUpdate: null },
      });
    });

    it('refuses without a live paid subscription', async () => {
      authAs('free');
      mockGetStateExternal.mockResolvedValue({ activeSubscriptions: [] });

      const res = await request(app).post('/api/polar/change/undo');

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('NO_SUBSCRIPTION');
    });

    it('answers 502 when Polar fails', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockSubsUpdate.mockRejectedValue(new Error('Polar is down'));

      const res = await request(app).post('/api/polar/change/undo');

      expect(res.status).toBe(502);
      expect(res.body.code).toBe('POLAR_FAILED');
    });
  });

  describe('GET /api/polar/subscription', () => {
    it('returns null, the site limit and the site counts without a subscription', async () => {
      authAs('free');
      mockGetStateExternal.mockResolvedValue({ activeSubscriptions: [] });
      mockLiveSiteCount.mockResolvedValue({ active: 1, paused: 2 });

      const res = await request(app).get('/api/polar/subscription');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        subscription: null,
        siteLimit: 1,
        sites: { active: 1, paused: 2 },
      });
    });

    it('treats a missing Polar customer as no subscription', async () => {
      authAs('free');
      mockGetStateExternal.mockRejectedValue(Object.assign(new Error('nf'), { statusCode: 404 }));

      const res = await request(app).get('/api/polar/subscription');

      expect(res.status).toBe(200);
      expect(res.body.subscription).toBeNull();
    });

    it('reads the pending change', async () => {
      authAs('pro5');
      holds('prod_pro5_month', {
        pendingUpdate: { productId: 'prod_pro3_month', appliesAt: APPLIES_AT },
        cancelAtPeriodEnd: false,
      });
      mockLiveSiteCount.mockResolvedValue({ active: 5, paused: 0 });

      const res = await request(app).get('/api/polar/subscription');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        subscription: {
          plan: 'pro5',
          interval: 'month',
          status: 'active',
          trialEnd: null,
          currentPeriodEnd: APPLIES_AT.toISOString(),
          cancelAtPeriodEnd: false,
          pendingChange: {
            plan: 'pro3',
            interval: 'month',
            appliesAt: APPLIES_AT.toISOString(),
            pausing: [],
          },
        },
        siteLimit: 5,
        sites: { active: 5, paused: 0 },
      });
    });

    it('lists the sites that pause when the pending plan is smaller', async () => {
      authAs('pro5', { sitePick: ['s1', 's5'] });
      holds('prod_pro5_month', {
        pendingUpdate: { productId: 'prod_pro1_month', appliesAt: APPLIES_AT },
      });
      const day = (n: number) => new Date(Date.UTC(2026, 0, n));
      mockListLiveSites.mockResolvedValue([
        { id: 's1', hostname: 'a.com', createdAt: day(1), pausedAt: null },
        { id: 's2', hostname: 'b.com', createdAt: day(2), pausedAt: null },
        { id: 's5', hostname: 'e.com', createdAt: day(5), pausedAt: null },
      ]);

      const res = await request(app).get('/api/polar/subscription');

      expect(res.body.subscription.pendingChange.pausing).toEqual([
        { id: 's2', hostname: 'b.com' },
        { id: 's5', hostname: 'e.com' },
      ]);
    });

    it('lists no paused sites when every site fits the pending plan', async () => {
      authAs('pro5');
      holds('prod_pro5_month', {
        pendingUpdate: { productId: 'prod_pro3_month', appliesAt: APPLIES_AT },
      });
      mockListLiveSites.mockResolvedValue([
        { id: 's1', hostname: 'a.com', createdAt: new Date(0), pausedAt: null },
      ]);

      const res = await request(app).get('/api/polar/subscription');

      expect(res.body.subscription.pendingChange.pausing).toEqual([]);
    });

    it('has no pending change when none is scheduled', async () => {
      authAs('pro5');
      holds('prod_pro5_year');

      const res = await request(app).get('/api/polar/subscription');

      expect(res.body.subscription.interval).toBe('year');
      expect(res.body.subscription.pendingChange).toBeNull();
    });

    it('keeps the site counts and flags a billing issue when Polar fails', async () => {
      authAs('pro5');
      mockGetStateExternal.mockRejectedValue(new Error('Polar is down'));
      mockLiveSiteCount.mockResolvedValue({ active: 4, paused: 1 });

      const res = await request(app).get('/api/polar/subscription');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        subscription: null,
        siteLimit: 5,
        sites: { active: 4, paused: 1 },
        billingIssue: 'POLAR_FAILED',
      });
    });

    it('keeps the site counts and flags a billing issue for two live subscriptions', async () => {
      authAs('pro3');
      mockGetStateExternal.mockResolvedValue({
        activeSubscriptions: [
          { id: 'sub_1', productId: 'prod_pro3_month', status: 'active' },
          { id: 'sub_2', productId: 'prod_pro5_month', status: 'trialing' },
        ],
      });
      mockLiveSiteCount.mockResolvedValue({ active: 3, paused: 0 });

      const res = await request(app).get('/api/polar/subscription');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        subscription: null,
        siteLimit: 3,
        sites: { active: 3, paused: 0 },
        billingIssue: 'MANY_SUBSCRIPTIONS',
      });
      expect(mockAlertPolarIssue).toHaveBeenCalledWith(
        'many_subscriptions',
        expect.any(String),
        expect.stringContaining(userId),
      );
    });

    it('has no billingIssue on a normal read', async () => {
      authAs('pro5');
      holds('prod_pro5_month');

      const res = await request(app).get('/api/polar/subscription');

      expect(res.body).not.toHaveProperty('billingIssue');
    });

    it('answers 500 when the site counts cannot be read', async () => {
      authAs('pro5');
      holds('prod_pro5_month');
      mockLiveSiteCount.mockRejectedValue(new Error('db down'));

      const res = await request(app).get('/api/polar/subscription');

      expect(res.status).toBe(500);
    });
  });
});

// ══════════════════════════════════════════════════════════════
// Billing belongs to the account owner (phase 3e)
// ══════════════════════════════════════════════════════════════

describe('polar routes, team member', () => {
  const MEMBER = { id: 'member-1', email: 'member@example.com', plan: 'free', role: 'user' };
  const OWNER = { id: 'owner-1', email: 'owner@example.com', plan: 'agency', role: 'user' };

  async function memberApp() {
    mockAuthenticateToken.mockImplementation((req: any, _res: any, next: any) => {
      withMemberAccount(req, MEMBER, OWNER);
      next();
    });
    return buildApp();
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['post', '/api/polar/change', { planName: 'pro1', interval: 'month' }],
    ['get', '/api/polar/subscription', undefined],
    ['post', '/api/polar/sync', undefined],
    ['post', '/api/polar/change/undo', undefined],
    ['post', '/api/polar/checkout', { planName: 'pro' }],
    ['get', '/api/polar/portal', undefined],
  ] as const)('answers a member on %s %s with 403 OWNER_ONLY', async (method, path, body) => {
    const app = await memberApp();
    const res = await (request(app) as any)[method](path).send(body);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWNER_ONLY');
    expect(mockCheckoutsCreate).not.toHaveBeenCalled();
    expect(mockSubsUpdate).not.toHaveBeenCalled();
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('keeps requireOwner off the webhook route and on every other route', async () => {
    const { default: polarRouter } = await import('../routes/polar');
    const routes = (polarRouter as any).stack
      .filter((layer: any) => layer.route)
      .map((layer: any) => ({
        path: layer.route.path as string,
        handlers: layer.route.stack.map((s: any) => s.handle.name as string),
      }));

    const webhook = routes.find((r: any) => r.path === '/webhooks');
    expect(webhook.handlers).not.toContain('requireOwner');
    for (const route of routes.filter((r: any) => r.path !== '/webhooks')) {
      expect(route.handlers, route.path).toContain('requireOwner');
    }
  });

  it('does not answer a webhook with OWNER_ONLY', async () => {
    const app = await memberApp();
    mockValidateEvent.mockImplementation(() => {
      throw new MockWebhookVerificationError();
    });
    const res = await request(app)
      .post('/api/polar/webhooks')
      .set('content-type', 'application/json')
      .send('{}');

    expect(res.body.code).not.toBe('OWNER_ONLY');
  });
});
