import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// Every authentication path resolves the account (req.account) and refuses a
// member whose seat is paused and a client user outside the client portal.
// The membership read is the real Drizzle query, on the in-memory fake.

// auth.ts reads the secret when it loads, so set it before the imports.
const { JWT_SECRET } = vi.hoisted(() => {
  const secret = 'test-secret-that-is-at-least-32-characters-long';
  vi.stubEnv('JWT_SECRET', secret);
  return { JWT_SECRET: secret };
});

const { storageMock, users, mockValidateApiKey, mockValidateAccessToken } = vi.hoisted(() => ({
  storageMock: {
    getSession: vi.fn(),
    getUser: vi.fn(),
    deleteSession: vi.fn(),
    createSession: vi.fn(),
  },
  users: new Map<string, Record<string, unknown>>(),
  mockValidateApiKey: vi.fn(),
  mockValidateAccessToken: vi.fn(),
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('./helpers/fakeDrizzle')).fakeDb.db }));
vi.mock('../storage', () => ({ storage: storageMock }));
vi.mock('../services/signupAttribution', () => ({
  recordSignup: vi.fn(),
  signupRequest: () => ({}),
}));
vi.mock('../middleware/authLimiter', () => ({
  authLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../repositories/userClaims', () => ({
  setPasswordAndClaim: vi.fn(),
  claimWithGoogle: vi.fn(),
}));
vi.mock('../services/apiKeyService', () => ({ validateApiKey: mockValidateApiKey }));
vi.mock('../services/oauth/tokens', () => ({
  validateAccessToken: mockValidateAccessToken,
  touchToken: vi.fn(),
}));
// 'unknown' (loopback) skips the IP lockout, which reads its own table.
vi.mock('../middleware/securityMiddleware', () => ({ getClientIp: () => 'unknown' }));

import { authenticateToken, optionalAuthenticateToken, issueSessionToken } from '../auth';
import { apiKeyAuth } from '../middleware/apiKeyAuth';
import { fakeDb } from './helpers/fakeDrizzle';
import { accountMembers } from '@shared/schemas/agency';

const OWNER = { id: 'o1', email: 'o1@example.com', role: 'user', plan: 'agency25' };
const MEMBER = { id: 'm1', email: 'm1@example.com', role: 'user', plan: 'free' };
const CLIENT = { id: 'c1', email: 'c1@example.com', role: 'user', plan: 'free' };

function tokenFor(userId: string) {
  return jwt.sign({ userId, email: `${userId}@example.com`, role: 'user' }, JWT_SECRET);
}

const seen: { account?: unknown; user?: unknown }[] = [];

function makeApp(mw: unknown) {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.all('*', mw as express.RequestHandler, (req, res) => {
    seen.push({ account: req.account, user: req.user });
    res.json({ ok: true });
  });
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  seen.length = 0;
  fakeDb.reset();
  users.clear();
  for (const u of [OWNER, MEMBER, CLIENT]) users.set(u.id, u);
  storageMock.getSession.mockResolvedValue({ expiresAt: new Date(Date.now() + 60_000) });
  storageMock.getUser.mockImplementation(async (id: string) => users.get(id));
  storageMock.deleteSession.mockResolvedValue(undefined);
  fakeDb.seed(accountMembers, {
    userId: 'm1',
    ownerId: 'o1',
    role: 'member',
    clientId: null,
    suspendedAt: null,
  });
  fakeDb.seed(accountMembers, {
    userId: 'c1',
    ownerId: 'o1',
    role: 'client',
    clientId: 'k1',
    suspendedAt: null,
  });
});

function suspend(userId: string) {
  const row = fakeDb.rows(accountMembers).find((r) => r.userId === userId)!;
  row.suspendedAt = new Date();
}

describe('authenticateToken', () => {
  it('refuses a suspended member with 403 SEAT_SUSPENDED and does not call next', async () => {
    suspend('m1');
    const res = await request(makeApp(authenticateToken))
      .get('/api/domains')
      .set('Cookie', `auth-token=${tokenFor('m1')}`);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: 'SEAT_SUSPENDED',
      message: 'Your seat in this team is paused. Ask the account owner for a seat.',
    });
    expect(seen).toHaveLength(0);
  });

  it('lets a suspended member read GET /api/auth/user', async () => {
    suspend('m1');
    const res = await request(makeApp(authenticateToken))
      .get('/api/auth/user')
      .set('Cookie', `auth-token=${tokenFor('m1')}`);
    expect(res.status).toBe(200);
    expect(seen[0].account).toMatchObject({ role: 'member', ownerId: 'o1', off: true });
  });

  it('calls next for an owner with req.account.role owner', async () => {
    const res = await request(makeApp(authenticateToken))
      .get('/api/domains')
      .set('Cookie', `auth-token=${tokenFor('o1')}`);

    expect(res.status).toBe(200);
    expect(seen[0].account).toMatchObject({
      actorId: 'o1',
      ownerId: 'o1',
      role: 'owner',
      plan: 'agency25',
      off: false,
    });
  });

  it('resolves an active member to the owner', async () => {
    await request(makeApp(authenticateToken))
      .get('/api/domains')
      .set('Cookie', `auth-token=${tokenFor('m1')}`);
    expect(seen[0].account).toMatchObject({ actorId: 'm1', ownerId: 'o1', role: 'member' });
  });

  it('answers 401 and does not call next when the membership read fails', async () => {
    vi.spyOn(fakeDb.db, 'select').mockImplementationOnce(() => {
      throw new Error('db down');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(makeApp(authenticateToken))
      .get('/api/domains')
      .set('Cookie', `auth-token=${tokenFor('m1')}`);
    expect(res.status).toBe(401);
    expect(seen).toHaveLength(0);
  });

  describe('a missing account_members table', () => {
    const missing = () =>
      Object.assign(new Error('relation "account_members" does not exist'), { code: '42P01' });
    afterEach(() => vi.mocked(Date.now).mockRestore?.());
    const failRead = (err: Error) =>
      vi.spyOn(fakeDb.db, 'select').mockImplementationOnce(() => {
        throw err;
      });

    it('resolves the user as owner when the read fails with 42P01', async () => {
      failRead(missing());
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(Date, 'now').mockReturnValue(1_000_000_000_000);
      const res = await request(makeApp(authenticateToken))
        .get('/api/domains')
        .set('Cookie', `auth-token=${tokenFor('m1')}`);
      expect(res.status).toBe(200);
      expect(seen[0].account).toMatchObject({ actorId: 'm1', ownerId: 'm1', role: 'owner' });
      expect(logged).toHaveBeenCalledWith(
        '[account] account_members table is missing: every user resolves as owner',
      );
    });

    it('finds the code on err.cause, where Drizzle wraps a driver error', async () => {
      failRead(Object.assign(new Error('Failed query'), { cause: missing() }));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(Date, 'now').mockReturnValue(1_100_000_000_000);
      const res = await request(makeApp(authenticateToken))
        .get('/api/domains')
        .set('Cookie', `auth-token=${tokenFor('m1')}`);
      expect(res.status).toBe(200);
      expect(seen[0].account).toMatchObject({ role: 'owner', ownerId: 'm1' });
    });

    it('logs at most once in 60 seconds', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const now = vi.spyOn(Date, 'now');
      const times = [1_200_000_000_000, 1_200_000_030_000, 1_200_000_061_000];
      for (const t of times) {
        now.mockReturnValue(t);
        failRead(missing());
        await request(makeApp(authenticateToken))
          .get('/api/domains')
          .set('Cookie', `auth-token=${tokenFor('m1')}`);
      }
      const lines = logged.mock.calls.filter((c) => String(c[0]).includes('account_members'));
      expect(lines).toHaveLength(2);
    });

    it('still refuses on any other error code', async () => {
      failRead(Object.assign(new Error('connection terminated'), { code: '57P01' }));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await request(makeApp(authenticateToken))
        .get('/api/domains')
        .set('Cookie', `auth-token=${tokenFor('m1')}`);
      expect(res.status).toBe(401);
      expect(seen).toHaveLength(0);
    });

    it('resolves an API key as owner when the read fails with 42P01', async () => {
      mockValidateApiKey.mockResolvedValue({
        id: 'key-1',
        userId: 'm1',
        scopes: ['report:read'],
      });
      failRead(missing());
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(Date, 'now').mockReturnValue(1_300_000_000_000);
      const res = await request(makeApp(apiKeyAuth))
        .get('/api/v1/domains')
        .set('Authorization', 'Bearer gr_live_abc');
      expect(res.status).toBe(200);
      expect(seen[0].account).toMatchObject({ role: 'owner', ownerId: 'm1' });
    });
  });

  it('starts the membership read before the user read has answered', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    storageMock.getUser.mockImplementation(async (id: string) => {
      await gate;
      return users.get(id);
    });
    const select = vi.spyOn(fakeDb.db, 'select');
    const pending = request(makeApp(authenticateToken))
      .get('/api/domains')
      .set('Cookie', `auth-token=${tokenFor('m1')}`)
      .then((r) => r);
    await vi.waitFor(() => expect(storageMock.getUser).toHaveBeenCalled());
    await vi.waitFor(() => expect(select).toHaveBeenCalled());
    release();
    const res = await pending;
    expect(res.status).toBe(200);
    expect(seen[0].account).toMatchObject({ role: 'member', ownerId: 'o1' });
  });

  it('raises no unhandled rejection when the user read fails first and the membership read fails later', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      storageMock.getUser.mockRejectedValue(new Error('user read down'));
      vi.spyOn(fakeDb.db, 'select').mockImplementationOnce(() => {
        throw new Error('db down');
      });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await request(makeApp(authenticateToken))
        .get('/api/domains')
        .set('Cookie', `auth-token=${tokenFor('m1')}`);
      expect(res.status).toBe(401);
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  // The database check constraints block both rows. The read must still
  // refuse them on its own, never read them as an owner or as "no client".
  it.each([
    ['a row with an unknown role', 'c1', { role: 'admin' }],
    ['a client row without a client id', 'c1', { clientId: null }],
  ])('answers 401 and does not call next for %s', async (_name, userId, change) => {
    const row = fakeDb.rows(accountMembers).find((r) => r.userId === userId)!;
    Object.assign(row, change);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(makeApp(authenticateToken))
      .get('/api/ee/client')
      .set('Cookie', `auth-token=${tokenFor(userId)}`);
    expect(res.status).toBe(401);
    expect(seen).toHaveLength(0);
  });

  it('answers 401 User not found when the owner row is gone', async () => {
    users.delete('o1');
    const res = await request(makeApp(authenticateToken))
      .get('/api/domains')
      .set('Cookie', `auth-token=${tokenFor('m1')}`);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ message: 'User not found' });
    expect(seen).toHaveLength(0);
  });
});

describe('optionalAuthenticateToken', () => {
  it('refuses a client user on POST /api/analyze with 403 CLIENT_ACCOUNT', async () => {
    const res = await request(makeApp(optionalAuthenticateToken))
      .post('/api/analyze')
      .set('Cookie', `auth-token=${tokenFor('c1')}`)
      .send({ url: 'https://example.com' });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: 'CLIENT_ACCOUNT',
      message: 'This login opens the client portal only.',
    });
    expect(seen).toHaveLength(0);
  });

  // A shared report needs no account, so a login with no access reads it like a visitor.
  it.each(['/api/domains/d1', '/api/domains/d1/score-history', '/api/report/r1'])(
    'reads GET %s for a client user as a person without an account',
    async (path) => {
      const res = await request(makeApp(optionalAuthenticateToken))
        .get(path)
        .set('Cookie', `auth-token=${tokenFor('c1')}`);
      expect(res.status).toBe(200);
      expect(seen[0].user).toBeUndefined();
      expect(seen[0].account).toBeUndefined();
    },
  );

  it.each([
    ['get', '/api/my-reports'],
    ['post', '/api/report/r1/screenshot'],
    ['delete', '/api/report/r1'],
  ] as const)('still refuses a client user on %s %s', async (method, path) => {
    const res = await request(makeApp(optionalAuthenticateToken))
      [method](path)
      .set('Cookie', `auth-token=${tokenFor('c1')}`);
    expect(res.status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it('never opens a route that needs an account to a client user', async () => {
    const res = await request(makeApp(authenticateToken))
      .get('/api/domains/d1')
      .set('Cookie', `auth-token=${tokenFor('c1')}`);
    expect(res.status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it('continues as anonymous without req.user when the membership read fails', async () => {
    vi.spyOn(fakeDb.db, 'select').mockImplementationOnce(() => {
      throw new Error('db down');
    });
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    const res = await request(makeApp(optionalAuthenticateToken))
      .post('/api/analyze')
      .set('Cookie', `auth-token=${tokenFor('c1')}`);
    expect(res.status).toBe(200);
    expect(seen[0].user).toBeUndefined();
    expect(seen[0].account).toBeUndefined();
  });

  it('sets the account of an owner', async () => {
    await request(makeApp(optionalAuthenticateToken))
      .post('/api/analyze')
      .set('Cookie', `auth-token=${tokenFor('o1')}`);
    expect(seen[0].account).toMatchObject({ role: 'owner', ownerId: 'o1' });
  });
});

describe('apiKeyAuth', () => {
  function keyFor(userId: string) {
    mockValidateApiKey.mockResolvedValue({
      id: 'key-1',
      userId,
      scopes: ['domain:read'],
      name: 'k',
      domainId: null,
    });
  }

  it("answers the API envelope with CLIENT_ACCOUNT for a client user's key", async () => {
    keyFor('c1');
    const res = await request(makeApp(apiKeyAuth))
      .get('/api/v1/domains')
      .set('Authorization', 'Bearer gr_live_abc');

    expect(res.status).toBe(403);
    expect(res.body.meta.requestId).toEqual(expect.any(String));
    expect(res.body.error).toMatchObject({
      code: 'CLIENT_ACCOUNT',
      message: 'This login opens the client portal only.',
    });
    expect(seen).toHaveLength(0);
  });

  it("resolves a member's key to the owner", async () => {
    keyFor('m1');
    const res = await request(makeApp(apiKeyAuth))
      .get('/api/v1/domains')
      .set('Authorization', 'Bearer gr_live_abc');
    expect(res.status).toBe(200);
    expect(seen[0].account).toMatchObject({ actorId: 'm1', ownerId: 'o1', role: 'member' });
  });

  it('answers 500 and does not call next when the membership read fails', async () => {
    keyFor('o1');
    vi.spyOn(fakeDb.db, 'select').mockImplementationOnce(() => {
      throw new Error('db down');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(makeApp(apiKeyAuth))
      .get('/api/v1/domains')
      .set('Authorization', 'Bearer gr_live_abc');
    expect(res.status).toBe(500);
    expect(seen).toHaveLength(0);
  });

  describe('OAuth token', () => {
    function oauthFor(userId: string) {
      mockValidateAccessToken.mockResolvedValue({
        ok: true,
        scopes: ['report:read'],
        token: { id: 't1', userId, clientId: 'https://app.example/client', domainId: null },
      });
    }

    it('answers CLIENT_ACCOUNT for a client user', async () => {
      oauthFor('c1');
      const res = await request(makeApp(apiKeyAuth))
        .get('/api/v1/domains')
        .set('Authorization', 'Bearer opaque-token');
      expect(res.status).toBe(403);
      expect(res.body.error).toMatchObject({ code: 'CLIENT_ACCOUNT' });
      expect(seen).toHaveLength(0);
    });

    it('sets the account of an owner', async () => {
      oauthFor('o1');
      const res = await request(makeApp(apiKeyAuth))
        .get('/api/v1/domains')
        .set('Authorization', 'Bearer opaque-token');
      expect(res.status).toBe(200);
      expect(seen[0].account).toMatchObject({ role: 'owner', ownerId: 'o1' });
    });

    it('answers 500 and does not call next when the membership read fails', async () => {
      oauthFor('o1');
      vi.spyOn(fakeDb.db, 'select').mockImplementationOnce(() => {
        throw new Error('db down');
      });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await request(makeApp(apiKeyAuth))
        .get('/api/v1/domains')
        .set('Authorization', 'Bearer opaque-token');
      expect(res.status).toBe(500);
      expect(seen).toHaveLength(0);
    });
  });
});

describe('issueSessionToken', () => {
  it('signs a 7-day JWT with the user claims and stores the session', async () => {
    const before = Date.now();
    const { token, expiresAt } = await issueSessionToken({
      id: 'o1',
      email: 'o1@example.com',
      role: 'user',
    });

    const claims = jwt.verify(token, JWT_SECRET) as jwt.JwtPayload;
    expect(claims).toMatchObject({ userId: 'o1', email: 'o1@example.com', role: 'user' });
    expect(claims.exp! - claims.iat!).toBe(7 * 24 * 3600);
    const days = (expiresAt.getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    expect(storageMock.createSession).toHaveBeenCalledWith({ userId: 'o1', token, expiresAt });
  });
});
