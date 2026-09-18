import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const {
  mockGetAnalysisReport,
  mockTransform,
  mockVerifyFindings,
  mockGetDomain,
  mockFindLatestCompleteRun,
  mockLoadFixPlanForRun,
  mockCountVerifyChecksToday,
  apiUser,
} = vi.hoisted(() => ({
  mockGetAnalysisReport: vi.fn(),
  mockTransform: vi.fn(),
  mockVerifyFindings: vi.fn(),
  mockGetDomain: vi.fn(),
  mockFindLatestCompleteRun: vi.fn(),
  mockLoadFixPlanForRun: vi.fn(),
  mockCountVerifyChecksToday: vi.fn(),
  apiUser: { id: 'user-1', role: 'user', plan: 'pro' },
}));

// The route pulls in services that open a database handle at import time.
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReport: mockGetAnalysisReport } }));
vi.mock('../utils/apiResponseTransformer', () => ({ transformReportForApi: mockTransform }));
vi.mock('../services/findings/verifyService', () => ({ verifyFindings: mockVerifyFindings }));
vi.mock('../services/domainService', () => ({ getDomain: mockGetDomain }));
vi.mock('../services/siteFixPlanLoader', () => ({
  findLatestCompleteRun: mockFindLatestCompleteRun,
  findRunById: vi.fn(),
  loadFixPlanForRun: mockLoadFixPlanForRun,
}));
vi.mock('../services/usageService', () => ({
  countVerifyChecksToday: mockCountVerifyChecksToday,
  resolveEffectivePlan: (plan: string) => plan,
}));
vi.mock('../middleware/apiKeyAuth', () => ({
  requireScope: () => (req: any, _res: any, next: any) => {
    req.user = apiUser;
    req.apiKey = { id: 'key-1', scopes: ['report:read', 'domain:read'] };
    next();
  },
}));

import findingsRouter from '../routes/apiV1Findings';

const REPORT_ID = '11111111-1111-1111-1111-111111111111';
const DOMAIN_ID = '22222222-2222-2222-2222-222222222222';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(findingsRouter);
  return app;
}

const findings = [
  {
    id: 'crawl.robots.ai_blocked~a1',
    ruleId: 'crawl.robots.ai_blocked',
    verify: { mode: 'assert' },
  },
  { id: 'content.cohesion.low~b2', ruleId: 'content.cohesion.low', verify: { mode: 'rescore' } },
];

describe('POST /findings/verify', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiUser.plan = 'pro';
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: 'https://example.com',
    });
    mockTransform.mockReturnValue({ findings });
    mockCountVerifyChecksToday.mockResolvedValue(0);
    mockVerifyFindings.mockResolvedValue([
      {
        findingId: findings[0].id,
        ruleId: findings[0].ruleId,
        status: 'verified',
        checks: [],
        verifiedAt: 'now',
      },
      {
        findingId: findings[1].id,
        ruleId: findings[1].ruleId,
        status: 'unverifiable',
        checks: [],
        verifiedAt: 'now',
        reason: 'needs a fresh scan',
      },
    ]);
  });

  it('verifies a report and summarizes the outcome', async () => {
    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(200);
    expect(res.body.data.summary).toEqual({ verified: 1, stillFailing: 0, unverifiable: 1 });
    expect(res.body.data.results).toHaveLength(2);
    expect(mockVerifyFindings).toHaveBeenCalledWith(findings, expect.anything());
  });

  it('verifies only the findings asked for', async () => {
    const res = await request(makeApp())
      .post('/findings/verify')
      .send({ reportId: REPORT_ID, findingIds: [findings[0].id] });

    expect(res.status).toBe(200);
    expect(mockVerifyFindings).toHaveBeenCalledWith([findings[0]], expect.anything());
  });

  it('rejects a body naming no source, or more than one', async () => {
    const app = makeApp();
    expect((await request(app).post('/findings/verify').send({})).status).toBe(400);
    expect(
      (
        await request(app)
          .post('/findings/verify')
          .send({ reportId: REPORT_ID, domainId: DOMAIN_ID })
      ).status,
    ).toBe(400);
  });

  it('answers 404 for a report the key does not own', async () => {
    mockGetAnalysisReport.mockResolvedValue({ id: REPORT_ID, userId: 'someone-else' });

    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(404);
    expect(mockVerifyFindings).not.toHaveBeenCalled();
  });

  it('asks free plans to upgrade instead of verifying', async () => {
    apiUser.plan = 'free';

    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(402);
    expect(res.body.error.message).toMatch(/pro|upgrade/i);
    expect(mockVerifyFindings).not.toHaveBeenCalled();
  });

  it('stops a key that has used its daily verifications', async () => {
    mockCountVerifyChecksToday.mockResolvedValue(10_000);

    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(429);
    expect(mockVerifyFindings).not.toHaveBeenCalled();
  });

  it('verifies a site fix plan through its domain', async () => {
    mockGetDomain.mockResolvedValue({ id: DOMAIN_ID, userId: 'user-1', hostname: 'example.com' });
    mockFindLatestCompleteRun.mockResolvedValue({
      id: 'run-1',
      domainId: DOMAIN_ID,
      userId: 'user-1',
    });
    mockLoadFixPlanForRun.mockResolvedValue({ generatedAt: 'now', actions: [] });
    mockVerifyFindings.mockResolvedValue([]);

    const res = await request(makeApp()).post('/findings/verify').send({ domainId: DOMAIN_ID });

    expect(res.status).toBe(200);
    expect(mockLoadFixPlanForRun).toHaveBeenCalled();
    expect(res.body.data.summary).toEqual({ verified: 0, stillFailing: 0, unverifiable: 0 });
  });

  it('says so when the report has no findings to check', async () => {
    mockTransform.mockReturnValue({ findings: [] });
    mockVerifyFindings.mockResolvedValue([]);

    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(200);
    expect(res.body.data.results).toEqual([]);
  });
});
