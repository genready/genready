import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { PgDialect } from 'drizzle-orm/pg-core';

// adminDomains imports db and drizzle-orm helpers; db requires DATABASE_URL at
// load time, so it must be mocked before the router is imported. Each query
// in the route is a distinct chain (join, where, orderBy, ...), so tests
// queue up per-call results with mockReturnValueOnce rather than one shared
// shape - see `chain()` below.

const { mockAuthFn, mockDeleteCachedIssueCounts, mockDeleteCachedFixPlan } = vi.hoisted(() => ({
  mockAuthFn: vi.fn((req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'admin-1', role: 'admin' });
    next();
  }),
  mockDeleteCachedIssueCounts: vi.fn(),
  mockDeleteCachedFixPlan: vi.fn(),
}));

/** Mimics a drizzle query builder: chainable, and awaitable to `result`. */
function chain(result: unknown) {
  const obj: any = {
    from: vi.fn(() => obj),
    where: vi.fn(() => obj),
    orderBy: vi.fn(() => obj),
    innerJoin: vi.fn(() => obj),
    limit: vi.fn(() => obj),
    set: vi.fn(() => obj),
    returning: vi.fn(() => obj),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return obj;
}

const mockSelect = vi.fn();
const mockDelete = vi.fn();
const mockUpdate = vi.fn();

vi.mock('../db', () => ({
  db: {
    get select() {
      return mockSelect;
    },
    get delete() {
      return mockDelete;
    },
    get update() {
      return mockUpdate;
    },
  },
}));

// Both middlewares are mocked rather than pulling in the real '../auth'
// module, so the test controls who is signed in. requireAdmin below mirrors the real implementation's role check exactly (server/auth.ts)
// so the 401/403 behavior under test still matches production.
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

vi.mock('../services/issueCountsCache', () => ({
  deleteCachedIssueCounts: mockDeleteCachedIssueCounts,
}));

const { mockResume } = vi.hoisted(() => ({ mockResume: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../services/resumeAfterRemoval', () => ({ resumeSitesAfterRemoval: mockResume }));

vi.mock('../services/fixPlanService', () => ({
  deleteCachedFixPlan: mockDeleteCachedFixPlan,
}));

import adminDomainsRouter from '../routes/adminDomains';
import { withOwnerAccount } from './helpers/fakeAccount';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(adminDomainsRouter);
  return app;
}

const DOMAIN_ID = '11111111-1111-4111-8111-111111111111';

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

    const res = await request(makeApp()).get('/api/admin/domains');
    expect(res.status).toBe(401);
  });

  it('rejects a non-admin authenticated user with 403', async () => {
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', role: 'user' });
      next();
    });

    const res = await request(makeApp()).get('/api/admin/domains');
    expect(res.status).toBe(403);
  });
});

describe('GET /api/admin/domains', () => {
  it('lists domains with owner, verification, and latest-analysis context', async () => {
    mockSelect
      .mockReturnValueOnce(
        chain([
          {
            id: DOMAIN_ID,
            hostname: 'hdrobots.com',
            verificationStatus: 'verified',
            createdAt: new Date('2026-01-01T00:00:00Z'),
            archivedAt: null,
            ownerEmail: 'owner@example.com',
          },
        ]),
      )
      .mockReturnValueOnce(
        chain([
          {
            domainId: DOMAIN_ID,
            status: 'paused',
            createdAt: new Date('2026-04-10T00:00:00Z'),
          },
          {
            domainId: DOMAIN_ID,
            status: 'complete',
            createdAt: new Date('2026-04-01T00:00:00Z'),
          },
        ]),
      );

    const res = await request(makeApp()).get('/api/admin/domains');

    expect(res.status).toBe(200);
    expect(res.body.domains).toEqual([
      {
        id: DOMAIN_ID,
        hostname: 'hdrobots.com',
        verificationStatus: 'verified',
        ownerEmail: 'owner@example.com',
        archivedAt: null,
        analysisCount: 2,
        latestAnalysisStatus: 'paused',
        latestAnalysisCreatedAt: '2026-04-10T00:00:00.000Z',
      },
    ]);
  });
});

describe('POST /api/admin/domains/:id/reset-analyses', () => {
  it('removes the analyses and reports accurate counts', async () => {
    mockSelect
      .mockReturnValueOnce(chain([{ id: DOMAIN_ID, hostname: 'hdrobots.com' }])) // domain lookup
      .mockReturnValueOnce(
        chain([
          { id: 'run-1', status: 'paused' },
          { id: 'run-2', status: 'complete' },
          { id: 'run-3', status: 'failed' },
        ]),
      ) // analyses for domain
      .mockReturnValueOnce(chain([{ count: 2015 }])); // page count
    mockDelete.mockReturnValueOnce(chain(undefined));

    const res = await request(makeApp()).post(`/api/admin/domains/${DOMAIN_ID}/reset-analyses`);

    expect(res.status).toBe(200);
    expect(res.body.analysesDeleted).toBe(3);
    expect(res.body.pagesDeleted).toBe(2015);
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(mockDeleteCachedIssueCounts).toHaveBeenCalledTimes(3);
    expect(mockDeleteCachedFixPlan).toHaveBeenCalledTimes(3);
  });

  it.each(['discovering', 'analyzing'])(
    'refuses the reset while an analysis is "%s"',
    async (status) => {
      mockSelect
        .mockReturnValueOnce(chain([{ id: DOMAIN_ID, hostname: 'hdrobots.com' }]))
        .mockReturnValueOnce(chain([{ id: 'run-1', status }]));

      const res = await request(makeApp()).post(`/api/admin/domains/${DOMAIN_ID}/reset-analyses`);

      expect(res.status).toBe(409);
      expect(res.body.reason).toBe('analysis_in_progress');
      expect(mockDelete).not.toHaveBeenCalled();
    },
  );

  it('succeeds and reports zero for a domain with no analyses', async () => {
    mockSelect
      .mockReturnValueOnce(chain([{ id: DOMAIN_ID, hostname: 'hdrobots.com' }]))
      .mockReturnValueOnce(chain([]));

    const res = await request(makeApp()).post(`/api/admin/domains/${DOMAIN_ID}/reset-analyses`);

    expect(res.status).toBe(200);
    expect(res.body.analysesDeleted).toBe(0);
    expect(res.body.pagesDeleted).toBe(0);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown domain', async () => {
    mockSelect.mockReturnValueOnce(chain([]));

    const res = await request(makeApp()).post(`/api/admin/domains/${DOMAIN_ID}/reset-analyses`);

    expect(res.status).toBe(404);
  });
});

describe('POST /api/admin/domains/:id/archive', () => {
  it('rejects a non-admin user with 403 and changes nothing', async () => {
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', role: 'user' });
      next();
    });

    const res = await request(makeApp()).post(`/api/admin/domains/${DOMAIN_ID}/archive`);

    expect(res.status).toBe(403);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('archives a live row of any account and logs the admin', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const builder = chain([{ hostname: 'hdrobots.com', userId: 'owner-9' }]);
    mockUpdate.mockReturnValueOnce(builder);

    const res = await request(makeApp()).post(`/api/admin/domains/${DOMAIN_ID}/archive`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: 'Removed hdrobots.com from its account.',
      alreadyRemoved: false,
    });
    expect(builder.set).toHaveBeenCalledWith({ archivedAt: expect.any(Date) });
    const where = new PgDialect().sqlToQuery(builder.where.mock.calls[0][0]);
    expect(where.sql).toBe('("domains"."id" = $1 and "domains"."archived_at" is null)');
    expect(where.params).toEqual([DOMAIN_ID]);
    expect(info).toHaveBeenCalledWith(
      `[admin] domain ${DOMAIN_ID} (hdrobots.com) removed from user owner-9 by admin-1`,
    );
    expect(mockResume).toHaveBeenCalledWith('owner-9');
    info.mockRestore();
  });

  it('answers 200 with alreadyRemoved for an archived row', async () => {
    mockUpdate.mockReturnValueOnce(chain([]));
    mockSelect.mockReturnValueOnce(chain([{ archivedAt: new Date('2026-10-01T00:00:00Z') }]));

    const res = await request(makeApp()).post(`/api/admin/domains/${DOMAIN_ID}/archive`);

    expect(res.status).toBe(200);
    expect(res.body.alreadyRemoved).toBe(true);
  });

  it('answers 404 for an unknown domain', async () => {
    mockUpdate.mockReturnValueOnce(chain([]));
    mockSelect.mockReturnValueOnce(chain([]));

    const res = await request(makeApp()).post(`/api/admin/domains/${DOMAIN_ID}/archive`);

    expect(res.status).toBe(404);
  });
});
