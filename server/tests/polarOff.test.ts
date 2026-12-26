import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

// A self-hosted copy has no billing, so it must not call Polar. The real Polar
// SDK runs here. fetch is replaced: it records the addresses and fails.

const { getUser, deleteUser, signedIn } = vi.hoisted(() => {
  process.env.POLAR_ACCESS_TOKEN = 'polar-test-token';
  process.env.POLAR_WEBHOOK_SECRET = 'whsec_test';
  return {
    getUser: vi.fn(),
    deleteUser: vi.fn(),
    signedIn: { id: 'user-1', role: 'user' },
  };
});

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../auth', async () => {
  const { withOwnerAccount } = await import('./helpers/fakeAccount');
  return {
    authenticateToken: (req: any, _res: any, next: any) => {
      withOwnerAccount(req, { ...signedIn });
      next();
    },
    requireAdmin: (req: any, res: any, next: any) =>
      req.user.role === 'admin' ? next() : res.status(403).end(),
    CLEAR_AUTH_COOKIE_OPTIONS: { path: '/' },
  };
});
vi.mock('../storage', () => ({ storage: { getUser, deleteUser } }));
vi.mock('../ee/membership', () => ({
  listMemberships: vi.fn().mockResolvedValue([]),
  afterOwnerDeleted: vi.fn(),
}));
vi.mock('../services/aiBots/connections', () => ({ revokeAllApprovals: vi.fn() }));
vi.mock('../services/aiBots/linkSoon', () => ({ linkCloudflareSoon: vi.fn() }));
vi.mock('../utils/pdfCache', () => ({ removeCachedPdfsForUser: async () => {} }));
vi.mock('../services/polarAlerts', () => ({ alertPolarIssue: vi.fn() }));
vi.mock('../services/siteLimit', () => ({
  applySiteLimit: vi.fn(),
  liveSiteCount: vi.fn().mockResolvedValue({ active: 0, paused: 0 }),
  listLiveSiteIds: vi.fn().mockResolvedValue([]),
  listLiveSites: vi.fn().mockResolvedValue([]),
  saveSitePick: vi.fn(),
}));
vi.mock('../ee/seats', () => ({ applySeatLimit: vi.fn() }));

import accountRouter from '../routes/account';
import adminUsersRouter from '../routes/adminUsers';
import polarRouter from '../routes/polar';
import * as polarService from '../services/polarService';

const requests: string[] = [];

const app = express();
app.use(express.json());
app.use(accountRouter);
app.use(adminUsersRouter);
app.use('/api/polar', polarRouter);

const deleteOwn = () =>
  request(app).delete('/api/account').send({ confirmEmail: 'person@example.com' });
const deleteAsAdmin = () =>
  request(app).delete('/api/admin/users/user-1').send({ confirmEmail: 'person@example.com' });

beforeEach(() => {
  requests.length = 0;
  Object.assign(signedIn, { id: 'user-1', role: 'user' });
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request | string | URL) => {
      requests.push(input instanceof Request ? input.url : String(input));
      throw new TypeError('fetch failed');
    }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  getUser.mockResolvedValue({
    id: 'user-1',
    email: 'person@example.com',
    role: 'user',
    plan: 'free',
    password: null,
  });
  deleteUser.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const BILLING_ROUTES: ['get' | 'post', string][] = [
  ['get', '/subscription'],
  ['post', '/change'],
  ['post', '/change/undo'],
  ['post', '/checkout'],
  ['post', '/webhooks'],
  ['post', '/sync'],
  ['get', '/portal'],
];

/** Each function of the service that asks Polar something. */
const CALLS: [string, () => Promise<unknown>][] = [
  ['getCustomerState', () => polarService.getCustomerState('user-1')],
  ['getCustomerByExternalId', () => polarService.getCustomerByExternalId('user-1')],
  ['deleteCustomerByExternalId', () => polarService.deleteCustomerByExternalId('user-1')],
  ['revokeSubscription', () => polarService.revokeSubscription('sub-1')],
  ['createCustomerPortalSession', () => polarService.createCustomerPortalSession('cust-1')],
  ['getLiveSubscription', () => polarService.getLiveSubscription('user-1')],
  ['changeSubscription', () => polarService.changeSubscription('sub-1', 'prod-1', 'invoice')],
  ['clearPendingChange', () => polarService.clearPendingChange('sub-1')],
  ['refreshSubscriptions', () => polarService.refreshSubscriptions([{ id: 's', productId: 'p' }])],
  [
    'createCheckoutSession',
    () => polarService.createCheckoutSession('prod-1', 'person@example.com', 'user-1', false),
  ],
];

describe('in the cloud', () => {
  it.each([
    ['own account', deleteOwn, 'user'],
    ['a user, as an admin', deleteAsAdmin, 'admin'],
  ])('delete %s asks Polar first and stops when it does not answer', async (_n, remove, role) => {
    signedIn.role = role;
    const res = await remove();
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('BILLING_CHECK_FAILED');
    expect(requests).toEqual([expect.stringContaining('api.polar.sh')]);
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it.each(CALLS)('%s calls Polar', async (_name, call) => {
    await call().catch(() => undefined);
    expect(requests).toEqual([expect.stringContaining('api.polar.sh')]);
  });

  it('the billing data answers with a billing problem, not 404', async () => {
    const res = await request(app).get('/api/polar/subscription');
    expect(res.status).toBe(200);
    expect(res.body.billingIssue).toBe('POLAR_FAILED');
    expect(requests).toHaveLength(1);
  });
});

describe('in a self-hosted copy', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '1'));

  it.each([
    ['own account', deleteOwn, 'user'],
    ['a user, as an admin', deleteAsAdmin, 'admin'],
  ])('delete %s works without a request to Polar', async (_name, remove, role) => {
    signedIn.role = role;
    expect((await remove()).status).toBe(200);
    expect(deleteUser).toHaveBeenCalledWith('user-1');
    expect(requests).toEqual([]);
  });

  it.each(CALLS)('%s sends nothing', async (_name, call) => {
    await call().catch(() => undefined);
    expect(requests).toEqual([]);
  });

  it.each(BILLING_ROUTES)('%s /api/polar%s answers 404', async (method, path) => {
    const res = await request(app)[method](`/api/polar${path}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(requests).toEqual([]);
  });

  it('the start sends nothing', async () => {
    vi.resetModules();
    await import('../routes/polar');
    await import('../services/accountDeletion');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests).toEqual([]);
  });
});
