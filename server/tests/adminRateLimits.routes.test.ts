import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

// db requires DATABASE_URL at load time, so it is mocked before the router is
// imported. The where() argument is rendered with PgDialect so the tests can
// check the real SQL conditions, not only the mock calls.

const { mockAuthFn } = vi.hoisted(() => ({
  mockAuthFn: vi.fn((req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'admin-1', role: 'admin' });
    next();
  }),
}));

/** Mimics a drizzle query builder: chainable, and awaitable to `result`. */
function chain(result: unknown, error?: Error) {
  const settle = () => (error ? Promise.reject(error) : Promise.resolve(result));
  const obj: any = {
    from: vi.fn(() => obj),
    where: vi.fn(() => obj),
    orderBy: vi.fn(() => obj),
    limit: vi.fn(() => obj),
    returning: vi.fn(() => obj),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      settle().then(resolve, reject),
  };
  return obj;
}

const mockSelect = vi.fn();
const mockDelete = vi.fn();

vi.mock('../db', () => ({
  db: {
    get select() {
      return mockSelect;
    },
    get delete() {
      return mockDelete;
    },
  },
}));

// Mocked rather than imported: the real '../auth' boots the live app (see
// adminDomains.routes.test.ts). requireAdmin mirrors server/auth.ts.
vi.mock('../auth', () => ({
  authenticateToken: mockAuthFn,
  requireAdmin: (req: any, res: any, next: any) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    if (req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Admin access required' });
    }
    next();
  },
}));

import adminRateLimitsRouter from '../routes/adminRateLimits';
import { withOwnerAccount } from './helpers/fakeAccount';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(adminRateLimitsRouter);
  return app;
}

function renderWhere(builder: any): { sql: string; params: unknown[] } {
  return new PgDialect().sqlToQuery(builder.where.mock.calls[0][0] as SQL);
}

const RESET_AT = new Date('2026-10-26T12:00:00Z');

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'admin-1', role: 'admin' });
    next();
  });
});

describe('auth gating', () => {
  it('rejects an unauthenticated request with 401', async () => {
    mockAuthFn.mockImplementation((_req: any, res: any) => {
      res.status(401).json({ message: 'No authentication token provided' });
    });
    const res = await request(makeApp()).get('/api/admin/rate-limits');
    expect(res.status).toBe(401);
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('rejects a non-admin user with 403 on list and reset', async () => {
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', role: 'user' });
      next();
    });
    const list = await request(makeApp()).get('/api/admin/rate-limits');
    const reset = await request(makeApp())
      .post('/api/admin/rate-limits/reset')
      .send({ key: 'wpscan-host:example.com' });
    expect(list.status).toBe(403);
    expect(reset.status).toBe(403);
    expect(mockDelete).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/rate-limits', () => {
  it('lists active counters with plain names, used-up counters first', async () => {
    const builder = chain([
      { key: 'wpscan-ip:203.0.113.7', hits: 4, resetAt: RESET_AT },
      { key: 'wpscan-host:example.com', hits: 3, resetAt: RESET_AT },
    ]);
    mockSelect.mockReturnValueOnce(builder);

    const res = await request(makeApp()).get('/api/admin/rate-limits');

    expect(res.status).toBe(200);
    expect(res.body.truncated).toBe(false);
    expect(res.body.limits.map((l: any) => l.key)).toEqual([
      'wpscan-host:example.com',
      'wpscan-ip:203.0.113.7',
    ]);
    expect(res.body.limits[0]).toMatchObject({
      label: 'WordPress free scans per site',
      subject: 'example.com',
      hits: 3,
      max: 3,
      usedUp: true,
      resetAt: RESET_AT.toISOString(),
    });
    expect(res.body.limits[1]).toMatchObject({ max: 30, usedUp: false });
  });

  it('excludes expired rows and the wpproof rows', async () => {
    const builder = chain([]);
    mockSelect.mockReturnValueOnce(builder);

    await request(makeApp()).get('/api/admin/rate-limits');

    const where = renderWhere(builder);
    expect(where.sql).toContain('"reset_at" > now()');
    expect(where.sql).toContain('"key" not like $1');
    expect(where.params).toEqual(['wpproof:%']);
    expect(builder.limit).toHaveBeenCalledWith(200);
  });

  it('searches any part of the key and escapes LIKE wildcards', async () => {
    const builder = chain([]);
    mockSelect.mockReturnValueOnce(builder);

    await request(makeApp()).get('/api/admin/rate-limits').query({ q: ' 50%_off\\ ' });

    const where = renderWhere(builder);
    expect(where.sql).toContain('"key" ilike $2');
    expect(where.params[1]).toBe('%50\\%\\_off\\\\%');
  });

  it('marks the list as truncated at 200 rows', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({
      key: `wpscan-read:198.51.100.${i}`,
      hits: 1,
      resetAt: RESET_AT,
    }));
    mockSelect.mockReturnValueOnce(chain(rows));

    const res = await request(makeApp()).get('/api/admin/rate-limits');

    expect(res.body.truncated).toBe(true);
  });

  it('rejects a search longer than 255 characters', async () => {
    const res = await request(makeApp())
      .get('/api/admin/rate-limits')
      .query({ q: 'a'.repeat(256) });
    expect(res.status).toBe(400);
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('answers 500 when the database fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockSelect.mockReturnValueOnce(chain(null, new Error('db down')));

    const res = await request(makeApp()).get('/api/admin/rate-limits');

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('Failed to list rate limits');
    spy.mockRestore();
  });
});

describe('POST /api/admin/rate-limits/reset', () => {
  it('deletes the one row and logs the admin and the key', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const builder = chain([{ key: 'wpscan-host:example.com' }]);
    mockDelete.mockReturnValueOnce(builder);

    const res = await request(makeApp())
      .post('/api/admin/rate-limits/reset')
      .send({ key: 'wpscan-host:example.com' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Counter reset.', key: 'wpscan-host:example.com' });
    const where = renderWhere(builder);
    expect(where.sql).toBe('"api_rate_limits"."key" = $1');
    expect(where.params).toEqual(['wpscan-host:example.com']);
    expect(info).toHaveBeenCalledWith(
      '[admin] rate limit reset by admin-1: wpscan-host:example.com',
    );
    info.mockRestore();
  });

  it('refuses a wpproof key without touching the database', async () => {
    const res = await request(makeApp())
      .post('/api/admin/rate-limits/reset')
      .send({ key: 'wpproof:abc' });

    expect(res.status).toBe(400);
    expect(res.body.reason).toBe('protected');
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('answers 404 when the row does not exist', async () => {
    mockDelete.mockReturnValueOnce(chain([]));

    const res = await request(makeApp())
      .post('/api/admin/rate-limits/reset')
      .send({ key: 'wpscan-host:gone.example' });

    expect(res.status).toBe(404);
    expect(res.body.reason).toBe('not_found');
  });

  it.each([{}, { key: '' }, { key: 42 }, { key: 'k'.repeat(513) }])(
    'rejects the body %j with 400',
    async (body) => {
      const res = await request(makeApp()).post('/api/admin/rate-limits/reset').send(body);
      expect(res.status).toBe(400);
      expect(mockDelete).not.toHaveBeenCalled();
    },
  );

  it('answers 500 when the database fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockDelete.mockReturnValueOnce(chain(null, new Error('db down')));

    const res = await request(makeApp())
      .post('/api/admin/rate-limits/reset')
      .send({ key: 'wpscan-host:example.com' });

    expect(res.status).toBe(500);
    spy.mockRestore();
  });
});
