import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { withOwnerAccount } from './helpers/fakeAccount';

/**
 * GET /api/report/:jobId gates the fix checklist on sign-in, not on a monthly
 * per-domain grant. Fix files and PDF stay paid. GET /api/usage no longer
 * reports grants.
 */

const { viewer, mockGetReport, mockGetUser } = vi.hoisted(() => ({
  viewer: { user: null as null | { id: string; role: string; plan: string } },
  mockGetReport: vi.fn(),
  mockGetUser: vi.fn(),
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    getAnalysisReport: mockGetReport,
    getUser: mockGetUser,
    updateAnalysisReport: vi.fn(),
    getAnonymousScanCount: vi.fn(async () => 0),
  },
}));
vi.mock('../services/usageService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/usageService')>()),
  resolveEffectivePlan: (plan?: string | null) => plan || 'free',
  getFullUsage: vi.fn(async () => ({
    apiCredits: { used: 0, limit: 0, remaining: 0, isUnlimited: false },
  })),
  getMonthPeriod: vi.fn(async () => ({ periodStart: '2026-12-01', periodEnd: '2026-12-31' })),
  countTodayNonCachedReports: vi.fn(async () => 4),
}));
vi.mock('../workers/analysisWorker', () => ({
  startAnalysisWorker: vi.fn(),
  captureScreenshot: vi.fn(),
}));
vi.mock('../workers/analysis/contentHashService', () => ({
  findScreenshotForContent: vi.fn(),
}));
vi.mock('../workers/analysis/queuePlace', () => ({ getQueuePlace: vi.fn() }));
vi.mock('../services/ai', () => ({ aiService: {} }));
vi.mock('../services/pdfRender', () => ({ renderPdf: vi.fn() }));
vi.mock('../auth', () => ({
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  optionalAuthenticateToken: (req: any, _res: any, next: any) => {
    if (viewer.user) withOwnerAccount(req, viewer.user);
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

const REPORT_ID = '33333333-3333-4333-8333-333333333333';

const baseReport = {
  id: REPORT_ID,
  url: 'https://example.com/',
  status: 'complete',
  finalScores: { overall: 72 },
  deterministicData: {},
  llmData: { recommendations: ['do x'] },
};

async function app() {
  const { default: router } = await import('../routes/reports');
  const server = express();
  server.use(express.json());
  server.use(router);
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  viewer.user = null;
  mockGetReport.mockResolvedValue({ ...baseReport, userId: 'owner-1', sessionId: null });
  mockGetUser.mockResolvedValue({ id: 'owner-1', role: 'user', plan: 'free' });
});

afterEach(() => vi.unstubAllEnvs());

describe('GET /api/report/:jobId viewer gate', () => {
  it('opens the fix checklist for a signed-in Free viewer, keeps fix files and PDF locked', async () => {
    viewer.user = { id: 'user-1', role: 'user', plan: 'free' };
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.status).toBe(200);
    expect(res.body.meta.locked).not.toContain('fixChecklist');
    expect(res.body.meta.locked).toContain('fixFiles');
    expect(res.body.meta.locked).toContain('pdfExport');
  });

  it('locks the fix checklist for an anonymous viewer', async () => {
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.status).toBe(200);
    expect(res.body.meta.locked).toContain('fixChecklist');
  });

  it('opens only the fix checklist for an anonymous viewer of a self-hosted copy', async () => {
    const cloud = (await request(await app()).get(`/api/report/${REPORT_ID}`)).body;
    vi.stubEnv('SELF_HOSTED', '1');
    const copy = (await request(await app()).get(`/api/report/${REPORT_ID}`)).body;
    expect(copy.meta.locked).toEqual(['fixFiles', 'pdfExport']);
    // The rest of the answer is the same as in the cloud.
    expect({ ...copy, meta: null }).toEqual({ ...cloud, meta: null });
    expect(JSON.stringify(copy)).not.toContain('owner-1');
  });

  it('opens the fix checklist for the owner of a report that came from a session transfer', async () => {
    viewer.user = { id: 'user-1', role: 'user', plan: 'free' };
    mockGetReport.mockResolvedValue({
      ...baseReport,
      userId: 'user-1',
      sessionId: 'anon-session-1',
    });
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.status).toBe(200);
    expect(res.body.meta.locked).not.toContain('fixChecklist');
  });

  it('has no fullReportGrant key in meta', async () => {
    viewer.user = { id: 'user-1', role: 'user', plan: 'free' };
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.body.meta).not.toHaveProperty('fullReportGrant');
    expect(Object.keys(res.body.meta)).toEqual(['locked', 'ownerPaid']);
  });
});

describe('GET /api/report/:jobId meta.ownerPaid', () => {
  it('is true when the owner is on a paid plan, for an anonymous viewer', async () => {
    mockGetUser.mockResolvedValue({ id: 'owner-1', role: 'user', plan: 'agency' });
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.status).toBe(200);
    expect(res.body.meta.ownerPaid).toBe(true);
    expect(mockGetUser).toHaveBeenCalledWith('owner-1');
    expect(JSON.stringify(res.body)).not.toContain('owner-1');
  });

  it('is false when the owner is on the free plan', async () => {
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.body.meta.ownerPaid).toBe(false);
  });

  it('is false for an anonymous report and skips the owner lookup', async () => {
    mockGetReport.mockResolvedValue({ ...baseReport, userId: null, sessionId: 'sess-1' });
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.body.meta.ownerPaid).toBe(false);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('is false when the owner no longer exists', async () => {
    mockGetUser.mockResolvedValue(undefined);
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.body.meta.ownerPaid).toBe(false);
  });

  it('fails closed: returns the report with ownerPaid true when the owner lookup throws', async () => {
    mockGetUser.mockRejectedValue(new Error('db down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(await app()).get(`/api/report/${REPORT_ID}`);
    expect(res.status).toBe(200);
    expect(res.body.meta.ownerPaid).toBe(true);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('GET /api/usage', () => {
  it('returns the daily count without the retired fullReportGrants field for a Free user', async () => {
    viewer.user = { id: 'user-1', role: 'user', plan: 'free' };
    const res = await request(await app()).get('/api/usage');
    expect(res.status).toBe(200);
    expect(res.body.scansToday).toBe(4);
    expect(res.body).not.toHaveProperty('fullReportGrants');
  });

  it('omits the retired fullReportGrants field for an anonymous viewer', async () => {
    const res = await request(await app()).get('/api/usage');
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('fullReportGrants');
  });
});
