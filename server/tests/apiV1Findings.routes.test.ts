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
  mockApplyVerification,
  mockSetFindingStatus,
  apiUser,
} = vi.hoisted(() => ({
  mockGetAnalysisReport: vi.fn(),
  mockTransform: vi.fn(),
  mockVerifyFindings: vi.fn(),
  mockGetDomain: vi.fn(),
  mockFindLatestCompleteRun: vi.fn(),
  mockLoadFixPlanForRun: vi.fn(),
  mockCountVerifyChecksToday: vi.fn(),
  mockApplyVerification: vi.fn(),
  mockSetFindingStatus: vi.fn(),
  apiUser: { id: 'user-1', role: 'user', plan: 'pro' },
}));

// The route pulls in services that open a database handle at import time.
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReport: mockGetAnalysisReport } }));
vi.mock('../utils/apiResponseTransformer', () => ({ transformReportForApi: mockTransform }));
vi.mock('../services/findings/verifyService', () => ({ verifyFindings: mockVerifyFindings }));
vi.mock('../services/domainService', () => ({ getDomain: mockGetDomain }));
vi.mock('../services/findings/store', () => ({
  applyVerification: mockApplyVerification,
  setFindingStatus: mockSetFindingStatus,
}));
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
    fingerprint: 'fp1:aaaa1111',
    verify: { mode: 'assert' },
  },
  {
    id: 'content.cohesion.low~b2',
    ruleId: 'content.cohesion.low',
    fingerprint: 'fp1:bbbb2222',
    verify: { mode: 'rescore' },
  },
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

  it('remembers what it proved, so the next session starts from here', async () => {
    await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    // Only the one that passed. An unverifiable check proves nothing either way.
    expect(mockApplyVerification).toHaveBeenCalledWith({
      userId: 'user-1',
      verified: ['fp1:aaaa1111'],
      stillFailing: [],
    });
  });

  it('demotes a claimed fix that the check says is still failing', async () => {
    mockVerifyFindings.mockResolvedValue([
      {
        findingId: findings[0].id,
        ruleId: findings[0].ruleId,
        status: 'still_failing',
        checks: [],
        verifiedAt: 'now',
      },
    ]);

    await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(mockApplyVerification).toHaveBeenCalledWith({
      userId: 'user-1',
      verified: [],
      stillFailing: ['fp1:aaaa1111'],
    });
  });

  it('still answers the caller when the state cannot be stored', async () => {
    mockApplyVerification.mockRejectedValueOnce(new Error('database is down'));

    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    // The verification happened; failing to write it down must not lose it.
    expect(res.status).toBe(200);
    expect(res.body.data.summary).toEqual({ verified: 1, stillFailing: 0, unverifiable: 1 });
  });
});

describe('PATCH /findings/:id', () => {
  const FINDING_ID = 'crawl.robots.ai_blocked~a1b2c3d4e5f60718';

  beforeEach(() => {
    vi.clearAllMocks();
    mockSetFindingStatus.mockResolvedValue({
      ruleId: 'crawl.robots.ai_blocked',
      fingerprint: 'fp1:a1b2c3d4e5f60718aaaa',
      status: 'fixed_pending',
      reason: null,
      ignoredUntil: null,
      updatedAt: new Date('2026-09-23T10:00:00.000Z'),
    });
  });

  it('records a fix an agent says it has made', async () => {
    const res = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'fixed_pending' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'fixed_pending' });
    expect(mockSetFindingStatus).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', findingId: FINDING_ID, status: 'fixed_pending' }),
    );
  });

  it('refuses to let a caller award itself a verified', async () => {
    const res = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'verified' });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('POST /findings/verify');
    expect(mockSetFindingStatus).not.toHaveBeenCalled();
  });

  it('will not silence a finding without a reason', async () => {
    const res = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'ignored' });

    expect(res.status).toBe(400);
    expect(mockSetFindingStatus).not.toHaveBeenCalled();
  });

  it('silences one when told why', async () => {
    mockSetFindingStatus.mockResolvedValue({
      ruleId: 'crawl.robots.ai_blocked',
      fingerprint: 'fp1:a1b2c3d4e5f60718aaaa',
      status: 'ignored',
      reason: 'Staging only',
      ignoredUntil: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-09-23T10:00:00.000Z'),
    });

    const res = await request(makeApp()).patch(`/findings/${FINDING_ID}`).send({
      status: 'ignored',
      reason: 'Staging only',
      ignoredUntil: '2026-12-01T00:00:00.000Z',
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ignored', reason: 'Staging only' });
  });

  it('rejects an expiry that is not a timestamp', async () => {
    const res = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'ignored', reason: 'Staging only', ignoredUntil: 'next tuesday' });

    expect(res.status).toBe(400);
  });

  it('explains a finding it has never stored', async () => {
    mockSetFindingStatus.mockResolvedValue(null);

    const res = await request(makeApp()).patch(`/findings/${FINDING_ID}`).send({ status: 'open' });

    expect(res.status).toBe(404);
    expect(res.body.error.message).toContain('first time a scan sees it');
  });
});
