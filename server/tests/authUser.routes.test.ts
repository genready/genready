import { describe, it, expect, vi, beforeEach } from 'vitest';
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

const { storageMock } = vi.hoisted(() => ({
  storageMock: {
    getSession: vi.fn(),
    getUser: vi.fn(),
    deleteSession: vi.fn(),
  },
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
vi.mock('../db', async () => ({
  db: (await import('./helpers/fakeAccount')).noMembershipDb,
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
