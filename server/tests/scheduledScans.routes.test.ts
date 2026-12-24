import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ── Hoisted mock functions (available in vi.mock factories) ────────────────────

const {
  mockAuthFn,
  mockSelectImpl,
  mockInsert,
  mockUpdate,
  mockDelete,
  mockValidateURL,
  mockComputeInitialNextRunAt,
  mockComputeNextRunAt,
} = vi.hoisted(() => {
  return {
    mockAuthFn: vi.fn((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', plan: 'pro' });
      next();
    }),
    mockSelectImpl: vi.fn(),
    mockInsert: vi.fn(),
    mockUpdate: vi.fn(),
    mockDelete: vi.fn(),
    mockValidateURL: vi.fn(),
    mockComputeInitialNextRunAt: vi.fn(),
    mockComputeNextRunAt: vi.fn(),
  };
});

// ── Mocks ──────────────────────────────────────────────────────────────────────

vi.mock('../auth', () => ({
  authenticateToken: mockAuthFn,
}));

vi.mock('../db', () => ({
  db: {
    get select() {
      return mockSelectImpl;
    },
    insert: mockInsert,
    update: mockUpdate,
    delete: mockDelete,
  },
}));

vi.mock('../utils/urlSecurity', () => ({
  validateURL: mockValidateURL,
}));

vi.mock('../services/scheduledScanUtils', () => ({
  computeInitialNextRunAt: mockComputeInitialNextRunAt,
  computeNextRunAt: mockComputeNextRunAt,
}));

// ── Imports (after mocks) ──────────────────────────────────────────────────────

import express from 'express';
import { PLANS } from '@shared/plans';

const PRO_SLOTS = PLANS.pro.scheduledScans;
import request from 'supertest';
import { withOwnerAccount } from './helpers/fakeAccount';

// ── App factory ────────────────────────────────────────────────────────────────

async function buildApp() {
  const app = express();
  app.use(express.json());
  const { default: scheduledScansRouter } = await import('../routes/scheduledScans');
  app.use(scheduledScansRouter);
  return app;
}

// ── Fixtures ───────────────────────────────────────────────────────────────────

const fakeScan = {
  id: 'scan-uuid-1',
  userId: 'user-1',
  url: 'https://example.com/page',
  cadence: 'weekly',
  enabled: true,
  emailNotify: true,
  nextRunAt: new Date('2026-07-07T00:00:00Z'),
  lastRunAt: null,
  lastReportId: null,
  createdAt: new Date('2026-06-30T00:00:00Z'),
  updatedAt: new Date('2026-06-30T00:00:00Z'),
};

const fakeReport = {
  id: 'report-uuid-1',
  status: 'complete',
  finalScores: { overall: 82 },
  createdAt: new Date('2026-06-30T00:00:00Z'),
};

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('GET /api/scheduled-scans', () => {
  let app: express.Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', plan: 'pro' });
      next();
    });
    app = await buildApp();
  });

  it('returns empty scheduledScans list when no scans exist', async () => {
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockResolvedValue([]),
        }),
      }),
    });

    const res = await request(app).get('/api/scheduled-scans');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ scheduledScans: [] });
  });

  it('returns list of scans for authenticated user', async () => {
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockResolvedValue([fakeScan]),
        }),
      }),
    });

    const res = await request(app).get('/api/scheduled-scans');

    expect(res.status).toBe(200);
    expect(res.body.scheduledScans).toHaveLength(1);
    expect(res.body.scheduledScans[0].id).toBe(fakeScan.id);
    expect(res.body.scheduledScans[0].url).toBe(fakeScan.url);
  });
});

describe('POST /api/scheduled-scans', () => {
  let app: express.Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', plan: 'pro' });
      next();
    });
    mockValidateURL.mockResolvedValue({ isValid: true, sanitizedUrl: 'https://example.com/page' });
    mockComputeInitialNextRunAt.mockReturnValue(new Date('2026-07-07T00:00:00Z'));
    app = await buildApp();
  });

  it('returns 403 with scheduled_scans_not_available for free plan', async () => {
    mockAuthFn.mockImplementationOnce((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', plan: 'free' });
      next();
    });

    const res = await request(app)
      .post('/api/scheduled-scans')
      .send({ url: 'https://example.com/page', cadence: 'weekly' });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('scheduled_scans_not_available');
    expect(res.body.plan).toBe('free');
  });

  it('returns 400 with invalid_input when required fields are missing', async () => {
    const res = await request(app)
      .post('/api/scheduled-scans')
      .send({ url: 'https://example.com/page' }); // missing cadence

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_input');
  });

  it('returns 400 with invalid_input when cadence is invalid', async () => {
    const res = await request(app)
      .post('/api/scheduled-scans')
      .send({ url: 'https://example.com/page', cadence: 'hourly' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_input');
  });

  it('returns 400 with invalid_url when validateURL returns isValid=false', async () => {
    mockValidateURL.mockResolvedValue({ isValid: false, error: 'unsafe' });

    const res = await request(app)
      .post('/api/scheduled-scans')
      .send({ url: 'https://example.com/page', cadence: 'weekly' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_url');
  });

  it('returns 402 with scheduled_scan_limit_reached when count >= plan limit', async () => {
    // count = the pro plan's slot count means the limit is reached
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: PRO_SLOTS }]),
      }),
    });

    const res = await request(app)
      .post('/api/scheduled-scans')
      .send({ url: 'https://example.com/page', cadence: 'weekly' });

    expect(res.status).toBe(402);
    expect(res.body.error).toBe('scheduled_scan_limit_reached');
    expect(res.body.used).toBe(PRO_SLOTS);
    expect(res.body.limit).toBe(PRO_SLOTS);
  });

  it('returns 201 with scheduledScan on success when count < limit', async () => {
    // count = 0 is under the pro plan limit
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: 0 }]),
      }),
    });
    mockInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([fakeScan]),
      }),
    });

    const res = await request(app)
      .post('/api/scheduled-scans')
      .send({ url: 'https://example.com/page', cadence: 'weekly' });

    expect(res.status).toBe(201);
    expect(res.body.scheduledScan).toBeDefined();
    expect(res.body.scheduledScan.id).toBe(fakeScan.id);
  });

  // Security audit run-3 (low): the count and the insert had nothing between
  // them, so parallel creates all read the same count and passed the limit.
  it('lets only the free slots of parallel creates through', async () => {
    let rows = PRO_SLOTS - 2;
    const tick = () => new Promise((r) => setTimeout(r, 5));
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockImplementation(async () => {
          await tick();
          return [{ count: rows }];
        }),
      }),
    });
    mockInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockImplementation(async () => {
          await tick();
          rows += 1;
          return [fakeScan];
        }),
      }),
    });

    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(app)
          .post('/api/scheduled-scans')
          .send({ url: 'https://example.com/page', cadence: 'weekly' }),
      ),
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(rows).toBe(PRO_SLOTS);
  });

  it('returns 201 and skips count check when plan has null (unlimited) scheduled scans', async () => {
    // 'internal' plan has scheduledScans: null → unlimited
    mockAuthFn.mockImplementationOnce((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', plan: 'internal' });
      next();
    });
    mockInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([fakeScan]),
      }),
    });

    const res = await request(app)
      .post('/api/scheduled-scans')
      .send({ url: 'https://example.com/page', cadence: 'weekly' });

    expect(res.status).toBe(201);
    // select (count check) must NOT have been called
    expect(mockSelectImpl).not.toHaveBeenCalled();
    expect(res.body.scheduledScan.id).toBe(fakeScan.id);
  });

  describe('in a self-hosted copy', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('has no slot limit, also for a user with the stored plan free', async () => {
      vi.stubEnv('SELF_HOSTED', '1');
      mockAuthFn.mockImplementationOnce((req: any, _res: any, next: any) => {
        withOwnerAccount(req, { id: 'user-1', plan: 'free' });
        next();
      });
      mockInsert.mockReturnValue({
        values: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([fakeScan]) }),
      });

      const res = await request(app)
        .post('/api/scheduled-scans')
        .send({ url: 'https://example.com/page', cadence: 'weekly' });

      expect(res.status).toBe(201);
      expect(mockSelectImpl).not.toHaveBeenCalled();
    });
  });
});

describe('PATCH /api/scheduled-scans/:id', () => {
  let app: express.Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', plan: 'pro' });
      next();
    });
    mockComputeNextRunAt.mockReturnValue(new Date('2026-07-07T00:00:00Z'));
    app = await buildApp();
  });

  it('returns 404 when scan not found for the user', async () => {
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]), // no rows
      }),
    });

    const res = await request(app)
      .patch('/api/scheduled-scans/nonexistent-id')
      .send({ enabled: false });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('not_found');
  });

  it('returns 200 with updated scheduledScan', async () => {
    const updatedScan = { ...fakeScan, enabled: false, updatedAt: new Date() };

    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([fakeScan]),
      }),
    });
    mockUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([updatedScan]),
        }),
      }),
    });

    const res = await request(app)
      .patch('/api/scheduled-scans/scan-uuid-1')
      .send({ enabled: false });

    expect(res.status).toBe(200);
    expect(res.body.scheduledScan).toBeDefined();
    expect(res.body.scheduledScan.id).toBe(fakeScan.id);
  });

  it('calls computeNextRunAt when cadence field is in the update body', async () => {
    const updatedScan = { ...fakeScan, cadence: 'daily', updatedAt: new Date() };

    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([fakeScan]),
      }),
    });
    mockUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([updatedScan]),
        }),
      }),
    });

    const res = await request(app)
      .patch('/api/scheduled-scans/scan-uuid-1')
      .send({ cadence: 'daily' });

    expect(res.status).toBe(200);
    expect(mockComputeNextRunAt).toHaveBeenCalledWith('daily', expect.any(Date));
  });

  it('does NOT call computeNextRunAt when cadence is not in body', async () => {
    const updatedScan = { ...fakeScan, emailNotify: false, updatedAt: new Date() };

    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([fakeScan]),
      }),
    });
    mockUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([updatedScan]),
        }),
      }),
    });

    await request(app).patch('/api/scheduled-scans/scan-uuid-1').send({ emailNotify: false });

    expect(mockComputeNextRunAt).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/scheduled-scans/:id', () => {
  let app: express.Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', plan: 'pro' });
      next();
    });
    app = await buildApp();
  });

  it('returns 404 when scan not found for the user', async () => {
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });

    const res = await request(app).delete('/api/scheduled-scans/nonexistent-id');

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('not_found');
  });

  it('returns 204 with no body on success', async () => {
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ id: fakeScan.id }]),
      }),
    });
    mockDelete.mockReturnValue({
      where: vi.fn().mockResolvedValue(undefined),
    });

    const res = await request(app).delete('/api/scheduled-scans/scan-uuid-1');

    expect(res.status).toBe(204);
    expect(res.text).toBe('');
  });
});

describe('GET /api/scheduled-scans/:id/history', () => {
  let app: express.Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-1', plan: 'pro' });
      next();
    });
    app = await buildApp();
  });

  it('returns 404 when scan not found for the user', async () => {
    mockSelectImpl.mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });

    const res = await request(app).get('/api/scheduled-scans/nonexistent-id/history');

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('not_found');
  });

  it('returns 200 with reports array for the scan URL', async () => {
    // First select: find the scan (gets url)
    // Second select: fetch reports for that url
    mockSelectImpl
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ url: fakeScan.url }]),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            orderBy: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([fakeReport]),
            }),
          }),
        }),
      });

    const res = await request(app).get('/api/scheduled-scans/scan-uuid-1/history');

    expect(res.status).toBe(200);
    expect(res.body.reports).toHaveLength(1);
    expect(res.body.reports[0].id).toBe(fakeReport.id);
    expect(res.body.reports[0].status).toBe(fakeReport.status);
  });

  it('returns 200 with empty reports when no reports exist', async () => {
    mockSelectImpl
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ url: fakeScan.url }]),
        }),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            orderBy: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      });

    const res = await request(app).get('/api/scheduled-scans/scan-uuid-1/history');

    expect(res.status).toBe(200);
    expect(res.body.reports).toEqual([]);
  });
});
