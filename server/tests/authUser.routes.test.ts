import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// GET /api/auth/user is the client's "who am I" probe, run on every page.
// Signed-out visitors are the normal case, so it answers 200 with a null body
// rather than 401: browsers log every 4xx as a console error, and the client
// (useAuth, on401: 'returnNull') treats both the same way anyway.

const JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
vi.stubEnv('JWT_SECRET', JWT_SECRET);

const { storageMock, membership } = vi.hoisted(() => ({
  storageMock: {
    getSession: vi.fn(),
    getUser: vi.fn(),
    deleteSession: vi.fn(),
  },
  // The rows that the account_members read finds. Empty: every user owns their account.
  // failOn: the number of the select that throws (1 = the membership read, 2 = the client read).
  membership: { rows: [] as unknown[], calls: 0, failOn: null as number | null },
}));

// Importing the real '../index' would boot the app (see csrf.routes.test.ts).
// auth.ts records signups; the service would load the real database module.
vi.mock('../services/signupAttribution', () => ({
  recordSignup: vi.fn(),
  signupRequest: () => ({}),
}));
vi.mock('../middleware/authLimiter', () => ({
  authLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../storage', () => ({ storage: storageMock }));
// optionalAuthenticateToken reads account_members: no row, the user is an owner.
vi.mock('../db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            membership.calls += 1;
            if (membership.calls === membership.failOn) throw new Error('clients read failed');
            return membership.rows;
          },
        }),
      }),
    }),
  },
  pool: {},
}));
vi.mock('../repositories/userClaims', () => ({
  setPasswordAndClaim: vi.fn(),
  claimWithGoogle: vi.fn(),
}));

const USER = {
  id: '00000000-0000-0000-0000-000000000001',
  username: 'kris',
  password: 'bcrypt-hash',
  email: 'kris@example.com',
  name: 'Kris',
  role: 'user',
};

async function makeApp() {
  const { setupAuth } = await import('../auth');
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  setupAuth(app);
  return app;
}

function tokenFor(userId: string) {
  return jwt.sign({ userId, email: USER.email, role: USER.role }, JWT_SECRET);
}

beforeEach(() => {
  vi.clearAllMocks();
  storageMock.getSession.mockResolvedValue({ expiresAt: new Date(Date.now() + 60_000) });
  storageMock.getUser.mockResolvedValue(USER);
  storageMock.deleteSession.mockResolvedValue(undefined);
  membership.rows = [];
  membership.calls = 0;
  membership.failOn = null;
});

describe('GET /api/auth/user', () => {
  it('answers a signed-out visitor with 200 and null', async () => {
    const app = await makeApp();
    const res = await request(app).get('/api/auth/user');

    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
    expect(storageMock.getSession).not.toHaveBeenCalled();
  });

  it('answers an expired session with 200 and null, and clears the cookie', async () => {
    storageMock.getSession.mockResolvedValue({ expiresAt: new Date(Date.now() - 1000) });
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
    expect(storageMock.deleteSession).toHaveBeenCalled();
    expect(res.headers['set-cookie']?.[0]).toMatch(/^auth-token=;/);
  });

  it('answers a forged token with 200 and null', async () => {
    const app = await makeApp();
    const forged = jwt.sign({ userId: USER.id }, 'some-other-secret-32-characters-long!!');
    const res = await request(app).get('/api/auth/user').set('Cookie', `auth-token=${forged}`);

    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
    expect(storageMock.getUser).not.toHaveBeenCalled();
  });

  it('returns the signed-in user without the password hash', async () => {
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: USER.id, email: USER.email, hasPassword: true });
    expect(res.body).not.toHaveProperty('password');
  });

  it('returns trialUsed true when the account has had a trial, false when not', async () => {
    const app = await makeApp();
    const cookie = `auth-token=${tokenFor(USER.id)}`;

    storageMock.getUser.mockResolvedValue({ ...USER, trialEndsAt: new Date('2026-12-01') });
    const used = await request(app).get('/api/auth/user').set('Cookie', cookie);
    expect(used.body.trialUsed).toBe(true);

    storageMock.getUser.mockResolvedValue({ ...USER, trialEndsAt: null });
    const unused = await request(app).get('/api/auth/user').set('Cookie', cookie);
    expect(unused.body.trialUsed).toBe(false);
  });

  it('returns marketingConsent true when consent is stored, without the time or text', async () => {
    storageMock.getUser.mockResolvedValue({
      ...USER,
      marketingConsentAt: new Date(),
      marketingConsentText: 'Email me product news and offers from GenReady.',
    });
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.body.marketingConsent).toBe(true);
    expect(res.body).not.toHaveProperty('marketingConsentAt');
    expect(res.body).not.toHaveProperty('marketingConsentText');
  });

  it('returns marketingConsent false when no consent is stored', async () => {
    storageMock.getUser.mockResolvedValue({ ...USER, marketingConsentAt: null });
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.body.marketingConsent).toBe(false);
  });
});

describe('GET /api/auth/user: the account block', () => {
  const OWNER = {
    id: '00000000-0000-0000-0000-0000000000aa',
    username: 'agency',
    password: 'owner-hash',
    email: 'owner@example.com',
    name: 'Owner Person',
    role: 'user',
    plan: 'agency25',
    googleId: 'owner-google-id',
    marketingConsentAt: new Date('2026-12-01'),
    marketingConsentText: 'owner consent text',
    trialEndsAt: new Date('2026-11-01'),
    brandName: 'Acme Studio',
    brandLogo: 'https://example.com/logo.png',
    brandColor: '#112233',
  };

  it('shows an owner their own plan with the role owner', async () => {
    storageMock.getUser.mockResolvedValue({ ...USER, plan: 'pro1' });
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.body.plan).toBe('pro1');
    expect(res.body.account).toEqual({
      role: 'owner',
      plan: 'pro1',
      off: false,
      agencyName: null,
      clientId: null,
      clientName: null,
    });
  });

  it('names the agency of an owner on an agency plan', async () => {
    storageMock.getUser.mockResolvedValue({ ...OWNER });
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(OWNER.id)}`);

    expect(res.body.account).toMatchObject({
      role: 'owner',
      plan: 'agency25',
      agencyName: 'Acme Studio',
    });
  });

  it('gives a member the plan, trial and brand of the owner and the email of the member', async () => {
    membership.rows = [{ ownerId: OWNER.id, role: 'member', clientId: null, suspendedAt: null }];
    storageMock.getUser.mockImplementation(async (id: string) =>
      id === OWNER.id ? OWNER : { ...USER, plan: 'free' },
    );
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: USER.id,
      email: USER.email,
      plan: 'agency25',
      trialUsed: true,
      brandName: 'Acme Studio',
      brandLogo: 'https://example.com/logo.png',
      brandColor: '#112233',
    });
    expect(new Date(res.body.trialEndsAt).toISOString()).toBe(OWNER.trialEndsAt.toISOString());
    expect(res.body.account).toEqual({
      role: 'member',
      plan: 'agency25',
      off: false,
      agencyName: 'Acme Studio',
      clientId: null,
      clientName: null,
    });
  });

  it('gives a member the effective plan of the owner: an admin owner on plan free is internal', async () => {
    membership.rows = [{ ownerId: OWNER.id, role: 'member', clientId: null, suspendedAt: null }];
    const adminOwner = { ...OWNER, role: 'admin', plan: 'free' };
    storageMock.getUser.mockImplementation(async (id: string) =>
      id === OWNER.id ? adminOwner : { ...USER, plan: 'free' },
    );
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.body.plan).toBe('internal');
    expect(res.body.account.plan).toBe('internal');
  });

  it('keeps the raw plan column for an owner (an admin on plan free sees free)', async () => {
    storageMock.getUser.mockResolvedValue({ ...OWNER, role: 'admin', plan: 'free' });
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(OWNER.id)}`);

    expect(res.body.plan).toBe('free');
    expect(res.body.account.plan).toBe('internal');
  });

  it('carries no other private field of the owner to a member', async () => {
    membership.rows = [{ ownerId: OWNER.id, role: 'member', clientId: null, suspendedAt: null }];
    storageMock.getUser.mockImplementation(async (id: string) =>
      id === OWNER.id ? OWNER : { ...USER },
    );
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    const body = JSON.stringify(res.body);
    expect(body).not.toContain(OWNER.email);
    expect(body).not.toContain('owner-google-id');
    expect(body).not.toContain('owner consent text');
    expect(body).not.toContain('owner-hash');
    expect(res.body.hasPassword).toBe(true);
    expect(res.body.marketingConsent).toBe(false);
  });

  it('gives a client user no plan, no trial and no billing field of the owner, and keeps the brand', async () => {
    const clientId = '00000000-0000-0000-0000-0000000000cc';
    membership.rows = [{ ownerId: OWNER.id, role: 'client', clientId, suspendedAt: null }];
    storageMock.getUser.mockImplementation(async (id: string) =>
      id === OWNER.id ? OWNER : { ...USER, plan: 'free', trialEndsAt: null },
    );
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: USER.id, email: USER.email, trialUsed: false });
    expect(res.body).not.toHaveProperty('plan');
    expect(res.body).not.toHaveProperty('trialEndsAt');
    expect(res.body.brandName).toBe('Acme Studio');
    expect(res.body.account).toMatchObject({ role: 'client', plan: null, clientId });
    expect(JSON.stringify(res.body)).not.toContain('agency25');
  });

  it('keeps the plan and the trial for an owner and for a member', async () => {
    storageMock.getUser.mockResolvedValue({ ...OWNER });
    const app = await makeApp();
    const owner = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(OWNER.id)}`);
    expect(owner.body).toMatchObject({ plan: 'agency25', trialUsed: true });
    expect(owner.body.account.plan).toBe('agency25');

    membership.rows = [{ ownerId: OWNER.id, role: 'member', clientId: null, suspendedAt: null }];
    storageMock.getUser.mockImplementation(async (id: string) =>
      id === OWNER.id ? OWNER : { ...USER, plan: 'free', trialEndsAt: null },
    );
    const member = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);
    expect(member.body).toMatchObject({ plan: 'agency25', trialUsed: true });
    expect(member.body.account.plan).toBe('agency25');
  });

  it('shows a paused seat as off', async () => {
    membership.rows = [
      { ownerId: OWNER.id, role: 'member', clientId: null, suspendedAt: new Date() },
    ];
    storageMock.getUser.mockImplementation(async (id: string) => (id === OWNER.id ? OWNER : USER));
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.status).toBe(200);
    expect(res.body.account.off).toBe(true);
    expect(res.body.account.role).toBe('member');
  });

  it('answers 500 with no owner data when the client read fails', async () => {
    membership.rows = [
      {
        ownerId: OWNER.id,
        role: 'client',
        clientId: '00000000-0000-0000-0000-0000000000cc',
        suspendedAt: null,
      },
    ];
    membership.failOn = 2;
    storageMock.getUser.mockImplementation(async (id: string) => (id === OWNER.id ? OWNER : USER));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = await makeApp();
    const res = await request(app)
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Could not load the account' });
    const sent = JSON.stringify(res.body);
    expect(sent).not.toContain(OWNER.email);
    expect(sent).not.toContain('Acme Studio');
    expect(sent).not.toContain(USER.email);
    // The log carries no user email.
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('@example.com');
    errorSpy.mockRestore();
  });
});

describe('GET /api/auth/user: the plan in both modes', () => {
  afterEach(() => vi.stubEnv('SELF_HOSTED', undefined));

  const plans = async (user: Record<string, unknown>) => {
    storageMock.getUser.mockResolvedValue({ ...USER, ...user });
    const res = await request(await makeApp())
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor(USER.id)}`);
    return { plan: res.body.plan, account: res.body.account, trialUsed: res.body.trialUsed };
  };

  it('in the cloud keeps the plan column, and an admin account is internal', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    expect(await plans({ plan: 'free', role: 'admin' })).toMatchObject({
      plan: 'free',
      account: { plan: 'internal', agencyName: 'Kris' },
    });
    expect(await plans({ plan: 'agency10' })).toMatchObject({
      plan: 'agency10',
      account: { plan: 'agency10' },
    });
  });

  it.each([
    { plan: 'free', role: 'user' },
    { plan: 'agency10', role: 'user', trialEndsAt: new Date('2099-01-01') },
    { plan: 'free', role: 'admin' },
  ])('in a self-hosted copy sends selfhost for %j', async (user) => {
    vi.stubEnv('SELF_HOSTED', '1');
    expect(await plans(user)).toEqual({
      plan: 'selfhost',
      trialUsed: false,
      account: {
        role: 'owner',
        plan: 'selfhost',
        off: false,
        agencyName: null,
        clientId: null,
        clientName: null,
      },
    });
  });
});
