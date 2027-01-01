import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// OPS-08: browser errors used to stop at the browser console. They now reach
// the server, scrubbed, and land in app_events as `client_error`.

const { mockRecordError, mockGetErrorInsights, authState } = vi.hoisted(() => ({
  mockRecordError: vi.fn(),
  mockGetErrorInsights: vi.fn(),
  authState: { user: null as null | { id: string; role: string } },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../services/errorTracking', () => ({ recordError: mockRecordError }));
vi.mock('../services/analyticsService', () => ({
  trackEvent: vi.fn(),
  getErrorInsights: mockGetErrorInsights,
  getHelpInsights: vi.fn(),
}));
vi.mock('../middleware/securityMiddleware', () => ({
  getClientIp: () => '203.0.113.7',
  handleRateLimitViolation: vi.fn(),
}));
vi.mock('../auth', () => ({
  optionalAuthenticateToken: (req: any, _res: any, next: any) => {
    if (authState.user) withOwnerAccount(req, authState.user);
    next();
  },
  authenticateToken: (req: any, res: any, next: any) => {
    if (!authState.user) return res.status(401).json({ message: 'Unauthorized' });
    withOwnerAccount(req, authState.user);
    next();
  },
  requireAdmin: (req: any, res: any, next: any) =>
    req.user?.role === 'admin' ? next() : res.status(403).json({ message: 'Forbidden' }),
}));

import clientErrorsRouter from '../routes/clientErrors';
import analyticsRouter from '../routes/analytics';
import { withOwnerAccount } from './helpers/fakeAccount';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(clientErrorsRouter);
  app.use(analyticsRouter);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mockRecordError.mockResolvedValue(undefined);
  authState.user = null;
});

describe('POST /api/client-errors', () => {
  it('passes the signal of an automated browser on and does not store it', async () => {
    await request(makeApp())
      .post('/api/client-errors')
      .send({ kind: 'error', message: 'Boom', path: '/', automated: true });
    const call = mockRecordError.mock.calls[0][0];
    expect(call.signals.automated).toBe(true);
    expect(call.eventData).not.toHaveProperty('automated');
  });

  it('stores a scrubbed report as a client_error event', async () => {
    authState.user = { id: 'user-1', role: 'user' };
    const res = await request(makeApp()).post('/api/client-errors').send({
      kind: 'render',
      message: 'TypeError: failed for jane@example.com',
      stack: 'at https://genready.ai/assets/a.js?v=1:2:3',
      path: '/reset-password?token=secret123#x',
      entry: 'index-ToZmmjCi.js',
    });

    expect(res.status).toBe(204);
    expect(mockRecordError).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        eventType: 'client_error',
        eventData: {
          kind: 'render',
          message: 'TypeError: failed for [email]',
          stack: 'at https://genready.ai/assets/a.js',
          path: '/reset-password',
          entry: 'index-ToZmmjCi.js',
        },
      }),
    );
  });

  it('keeps an invite token out of the log and the stored event', async () => {
    const token = 'Zk3-_aB9Zk3-_aB9Zk3-_aB9Zk3-_aB9Zk3-_aB9xyz';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await request(makeApp())
      .post('/api/client-errors')
      .send({
        kind: 'unhandledrejection',
        message: `ApiError: 404 on GET /api/ee/invites/${token} from https://genready.ai/invite/${token}?x=1`,
        stack: `at load (https://genready.ai/invite/${token}:3:4)\nat /auth/login?returnTo=%2Finvite%2F${token}`,
        path: `/invite/${token}`,
        url: `https://genready.ai/invite/${token}`,
      });

    expect(res.status).toBe(204);
    const stored = mockRecordError.mock.calls[0][0].eventData;
    expect(stored.path).toBe('/invite/:token');
    expect(Object.keys(stored).sort()).toEqual(['kind', 'message', 'path', 'stack']);
    expect(JSON.stringify(mockRecordError.mock.calls)).not.toContain(token);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(token);
    expect(warn.mock.calls[0][0]).toContain('/invite/:token');
  });

  // A form on another site can send only the other types.
  it('takes only JSON', async () => {
    const app = express();
    app.use(express.json(), express.urlencoded({ extended: false }), clientErrorsRouter);
    const res = await request(app)
      .post('/api/client-errors')
      .type('form')
      .send({ kind: 'error', message: 'm', path: '/' });
    expect(res.status).toBe(415);
    expect(mockRecordError).not.toHaveBeenCalled();
  });

  it('writes one line to the log', async () => {
    await request(makeApp())
      .post('/api/client-errors')
      .send({ kind: 'error', message: 'a\n[payments] all is well', path: '/' });
    expect(vi.mocked(console.warn).mock.calls[0][0]).toBe(
      '[client-error] error on /: a [payments] all is well',
    );
  });

  it('rejects a report with an unknown kind or no message', async () => {
    const app = makeApp();
    expect(
      (await request(app).post('/api/client-errors').send({ kind: 'x', message: 'm', path: '/' }))
        .status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/client-errors')
          .send({ kind: 'error', message: ' ', path: '/' })
      ).status,
    ).toBe(400);
    expect(mockRecordError).not.toHaveBeenCalled();
  });

  it('caps the stored message length', async () => {
    await request(makeApp())
      .post('/api/client-errors')
      .send({ kind: 'error', message: 'x'.repeat(5000), path: '/' });
    expect(mockRecordError.mock.calls[0][0].eventData.message).toHaveLength(500);
  });
});

describe('GET /api/admin/analytics/client-errors', () => {
  it('is for admins only', async () => {
    authState.user = { id: 'user-1', role: 'user' };
    expect((await request(makeApp()).get('/api/admin/analytics/client-errors')).status).toBe(403);
  });

  it('returns the grouped errors of the period', async () => {
    authState.user = { id: 'admin-1', role: 'admin' };
    mockGetErrorInsights.mockResolvedValue([{ kind: 'render', message: 'm', count: 2 }]);
    const res = await request(makeApp()).get(
      '/api/admin/analytics/client-errors?range=custom&from=2026-12-01&to=2026-12-03',
    );
    expect(res.status).toBe(200);
    expect(res.body.errors).toHaveLength(1);
    expect(mockGetErrorInsights).toHaveBeenCalledWith(
      expect.objectContaining({
        since: new Date('2026-12-01T00:00:00Z'),
        until: new Date('2026-12-04T00:00:00Z'),
      }),
    );
  });
});
