import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { randomBytes } from 'crypto';

// This suite proves CSRF is enforced at the app level (server/index.ts's
// `app.use(csrfMiddleware)`) rather than per-route, and that removing the
// five per-route `csrfMiddleware` arguments from server/auth.ts did not
// leave those routes open.
//
// It deliberately never imports server/index.ts: that module's top-level
// `(async () => { ... server.listen(...) ... })()` boots the real app,
// which collides with the PM2 process already on :5000 (see the identical
// concern documented in server/tests/adminDomains.routes.test.ts).
// server/middleware/csrf.ts has no such side effect, which is exactly why
// the CSRF setup was extracted there.

import { csrfMiddleware, csrfProtection } from '../middleware/csrf';
import { CSRF_ERROR_CODE, CSRF_ERROR_MESSAGE } from '@shared/csrf';

const { mockGetUserByUsername } = vi.hoisted(() => ({
  mockGetUserByUsername: vi.fn(),
}));

// auth.ts's only remaining import from '../index' (after removing
// csrfMiddleware from it) is authLimiter - mocked here so importing
// '../auth' below does not transitively import server/index.ts and boot it.
// auth.ts records signups; the service would load the real database module.
vi.mock('../services/signupAttribution', () => ({
  recordSignup: vi.fn(),
  signupRequest: () => ({}),
}));
vi.mock('../index', () => ({
  authLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

// '../storage' pulls in '../db', which throws without DATABASE_URL. The
// login route calls storage.getUserByUsername after CSRF passes, so a stub
// is enough - and asserting it was never called is what proves the CSRF
// middleware, not a coincidental auth failure, produced the 403 below.
vi.mock('../storage', () => ({
  storage: { getUserByUsername: mockGetUserByUsername },
}));
vi.mock('../repositories/userClaims', () => ({
  setPasswordAndClaim: vi.fn(),
  claimWithGoogle: vi.fn(),
}));

/**
 * Mirrors the two pieces of server/index.ts's real middleware chain that
 * csrfMiddleware depends on: cookie parsing, and the "every client gets a
 * sessionId cookie" middleware that csrfProtection's getSessionIdentifier
 * relies on. Also mirrors index.ts's error-handling middleware, since a
 * CSRF rejection surfaces via `next(err)` and needs something to turn that
 * into the { message } JSON body the real app sends.
 */
function withCsrfStack(app: express.Express) {
  app.use(cookieParser());
  app.use(express.json());
  app.use((req: any, res: Response, next: NextFunction) => {
    if (!req.cookies.sessionId) {
      const sessionId = randomBytes(32).toString('hex');
      res.cookie('sessionId', sessionId, { httpOnly: true, path: '/' });
      req.cookies.sessionId = sessionId;
    }
    next();
  });
  app.get('/api/csrf-token', (req: Request, res: Response) => {
    const token = csrfProtection.generateCsrfToken(req, res);
    res.json({ csrfToken: token });
  });
  app.use(csrfMiddleware);
}

function withErrorHandler(app: express.Express) {
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    res.status(status).json({ message: err.message || 'Internal Server Error' });
  });
}

describe('CSRF enforcement on a generic mutating route', () => {
  function makeApp() {
    const app = express();
    withCsrfStack(app);
    app.post('/api/test/mutate', (_req, res) => res.json({ ok: true }));
    app.get('/api/test/mutate', (_req, res) => res.json({ ok: true, method: 'GET' }));
    withErrorHandler(app);
    return app;
  }

  it('rejects a mutating request with no CSRF token', async () => {
    const res = await request(makeApp()).post('/api/test/mutate').send({});
    expect(res.status).toBe(403);
    // Assert the BODY, not just the status: the client's retry keys off this
    // code, so a silent change here is what would disable it.
    expect(res.body.code).toBe(CSRF_ERROR_CODE);
    expect(res.body.message).toBe(CSRF_ERROR_MESSAGE);
  });

  it('succeeds with a valid CSRF token bound to the same session', async () => {
    const app = makeApp();
    const agent = request.agent(app);

    const tokenRes = await agent.get('/api/csrf-token');
    expect(tokenRes.status).toBe(200);
    const { csrfToken } = tokenRes.body;
    expect(typeof csrfToken).toBe('string');

    const mutateRes = await agent.post('/api/test/mutate').set('X-CSRF-Token', csrfToken).send({});
    expect(mutateRes.status).toBe(200);
    expect(mutateRes.body).toEqual({ ok: true });
  });

  it('leaves a GET on the same path unaffected without a token', async () => {
    const res = await request(makeApp()).get('/api/test/mutate');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, method: 'GET' });
  });
});

describe('CSRF enforcement on /api/auth/login (proves the global mount covers it)', () => {
  beforeEach(() => {
    mockGetUserByUsername.mockClear();
  });

  async function makeAuthApp() {
    const { setupAuth } = await import('../auth');
    const app = express();
    withCsrfStack(app);
    setupAuth(app);
    withErrorHandler(app);
    return app;
  }

  it('rejects a tokenless POST /api/auth/login before it reaches the handler', async () => {
    const app = await makeAuthApp();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'someone', password: 'whatever' });

    expect(res.status).toBe(403);
    // Assert the BODY, not just the status: the client's retry keys off this
    // code, so a silent change here is what would disable it.
    expect(res.body.code).toBe(CSRF_ERROR_CODE);
    expect(res.body.message).toBe(CSRF_ERROR_MESSAGE);
    expect(mockGetUserByUsername).not.toHaveBeenCalled();
  });
});
