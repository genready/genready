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
  mockFindRunById,
  mockLoadRunPageUrls,
  apiUser,
  credential,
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
  mockFindRunById: vi.fn(),
  mockLoadRunPageUrls: vi.fn(async () => ['https://example.com/a']),
  apiUser: { id: 'user-1', role: 'user', plan: 'pro' },
  /** `domainId` set means a one-site credential. */
  credential: {
    domainId: null as string | null,
    kind: undefined as 'api_key' | 'oauth' | undefined,
    /** Set: the key belongs to a member (free plan) of this owner (`apiUser.plan`). */
    teamOwnerId: null as string | null,
  },
}));

// The route pulls in services that open a database handle at import time.
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReport: mockGetAnalysisReport } }));
vi.mock('../utils/apiResponseTransformer', () => ({ transformReportForApi: mockTransform }));
vi.mock('../services/findings/verifyService', () => ({ verifyFindings: mockVerifyFindings }));
vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<typeof import('../services/domainService')>(
    '../services/domainService',
  );
  return { normalizeHostname: actual.normalizeHostname, getDomain: mockGetDomain };
});
vi.mock('../services/findings/store', () => ({
  applyVerification: mockApplyVerification,
  setFindingStatus: mockSetFindingStatus,
}));
vi.mock('../services/siteFixPlanLoader', () => ({
  findLatestCompleteRun: mockFindLatestCompleteRun,
  findRunById: mockFindRunById,
  loadFixPlanForRun: mockLoadFixPlanForRun,
  loadRunPageUrls: mockLoadRunPageUrls,
}));
vi.mock('../services/usageService', () => ({
  countVerifyChecksToday: mockCountVerifyChecksToday,
  resolveEffectivePlan: (plan: string) => plan,
}));
vi.mock('../middleware/apiKeyAuth', () => ({
  requireScope: () => (req: any, _res: any, next: any) => {
    if (credential.teamOwnerId) {
      withMemberAccount(
        req,
        { id: 'member-1', role: 'user', plan: 'free' },
        { ...apiUser, id: credential.teamOwnerId },
      );
    } else {
      withOwnerAccount(req, apiUser);
    }
    req.apiKey = {
      id: 'key-1',
      scopes: ['report:read', 'domain:read'],
      userId: 'user-1',
      domainId: credential.domainId,
      kind: credential.kind,
    };
    next();
  },
}));

import findingsRouter from '../routes/apiV1Findings';
import { withMemberAccount, withOwnerAccount } from './helpers/fakeAccount';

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
    credential.domainId = null;
    credential.teamOwnerId = null;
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

  it('verifies a report of the owner for a key of a team member, on the owner plan and daily cap', async () => {
    credential.teamOwnerId = 'owner-1';
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'owner-1',
      url: 'https://example.com',
    });

    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(200);
    expect(mockCountVerifyChecksToday).toHaveBeenCalledWith('owner-1');
    expect(mockGetAnalysisReport).toHaveBeenCalledWith(
      REPORT_ID,
      expect.objectContaining({ userId: 'owner-1' }),
    );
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

  it.each([
    ['verified', 'verified', { verified: ['fp'], stillFailing: [] }],
    ['verified', 'still_failing', { verified: [], stillFailing: ['fp'] }],
    ['unverifiable', 'verified', { verified: [], stillFailing: [] }],
  ])(
    'stores one status for the two results of a site block: %s and %s',
    async (first, second, stored) => {
      mockGetDomain.mockResolvedValue({ id: DOMAIN_ID, userId: 'user-1', hostname: 'example.com' });
      mockFindLatestCompleteRun.mockResolvedValue({ id: 'run-1', domainId: DOMAIN_ID });
      const action = {
        source: 'issue',
        metric: 'AI Access Rules',
        severity: 'high',
        verifyUrls: [],
        problem: 'ChatGPT-User is blocked.',
        fix: 'Allow it.',
      };
      mockLoadFixPlanForRun.mockResolvedValue({
        actions: [
          { ...action, id: 'check-ai-access' },
          { ...action, id: 'issue-ai-access-rules' },
        ],
      });
      let fingerprint = '';
      mockVerifyFindings.mockImplementation(async (items: any[]) => {
        fingerprint = items[0].fingerprint;
        return items.map((f, i) => ({ findingId: f.id, status: [first, second][i] }));
      });

      const res = await request(makeApp()).post('/findings/verify').send({ domainId: DOMAIN_ID });

      expect(res.status).toBe(200);
      expect(mockVerifyFindings.mock.calls[0][1].sitePages).toEqual(['https://example.com/a']);
      const real = (list: string[]) => list.map(() => fingerprint);
      expect(mockApplyVerification).toHaveBeenCalledWith({
        userId: 'user-1',
        verified: real(stored.verified),
        stillFailing: real(stored.stillFailing),
      });
    },
  );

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
    credential.domainId = null;
    credential.kind = undefined;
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

  it('stores the key id for an API key but none for an OAuth token', async () => {
    await request(makeApp()).patch(`/findings/${FINDING_ID}`).send({ status: 'fixed_pending' });
    expect(mockSetFindingStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiKeyId: 'key-1' }),
    );

    // An OAuth token's id is not a row in api_keys; storing it breaks the foreign key.
    credential.kind = 'oauth';
    const res = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'fixed_pending' });

    expect(res.status).toBe(200);
    expect(mockSetFindingStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ apiKeyId: undefined }),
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

describe('one-site credentials', () => {
  const OTHER_DOMAIN_ID = '33333333-3333-3333-3333-333333333333';
  const RUN_ID = '44444444-4444-4444-4444-444444444444';
  const FINDING_ID = 'crawl.robots.ai_blocked~a1b2c3d4e5f60718';

  beforeEach(() => {
    vi.clearAllMocks();
    apiUser.plan = 'pro';
    credential.domainId = DOMAIN_ID;
    mockGetDomain.mockImplementation(async (id: string) => ({
      id,
      userId: 'user-1',
      hostname: id === DOMAIN_ID ? 'example.com' : 'other.com',
      archivedAt: null,
    }));
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: 'https://example.com/page',
    });
    mockTransform.mockReturnValue({ findings });
    mockCountVerifyChecksToday.mockResolvedValue(0);
    mockVerifyFindings.mockResolvedValue([]);
    mockFindLatestCompleteRun.mockImplementation(async (domainId: string) => ({
      id: RUN_ID,
      domainId,
      userId: 'user-1',
    }));
    mockFindRunById.mockImplementation(async (id: string) => ({
      id,
      domainId: id === RUN_ID ? DOMAIN_ID : OTHER_DOMAIN_ID,
      userId: 'user-1',
    }));
    mockLoadFixPlanForRun.mockResolvedValue({ generatedAt: 'now', actions: [] });
  });

  it('hides a report on another host', async () => {
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: 'https://other.com/page',
    });

    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(404);
    expect(mockVerifyFindings).not.toHaveBeenCalled();
  });

  it('verifies a report on the bound host', async () => {
    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(200);
    expect(mockVerifyFindings).toHaveBeenCalled();
  });

  it("hides a sibling domain's findings", async () => {
    const res = await request(makeApp())
      .post('/findings/verify')
      .send({ domainId: OTHER_DOMAIN_ID });

    expect(res.status).toBe(404);
    expect(mockVerifyFindings).not.toHaveBeenCalled();
  });

  it("hides a sibling domain's site analysis", async () => {
    const res = await request(makeApp())
      .post('/findings/verify')
      .send({ siteAnalysisId: '55555555-5555-5555-5555-555555555555' });

    expect(res.status).toBe(404);
    expect(mockLoadFixPlanForRun).not.toHaveBeenCalled();
    expect(mockVerifyFindings).not.toHaveBeenCalled();
  });

  it('verifies the bound domain and its site analysis', async () => {
    const byDomain = await request(makeApp())
      .post('/findings/verify')
      .send({ domainId: DOMAIN_ID });
    const byRun = await request(makeApp())
      .post('/findings/verify')
      .send({ siteAnalysisId: RUN_ID });

    expect(byDomain.status).toBe(200);
    expect(byRun.status).toBe(200);
  });

  it('verifies nothing once the bound domain is archived', async () => {
    mockGetDomain.mockResolvedValue(null);

    const res = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(res.status).toBe(404);
    expect(mockVerifyFindings).not.toHaveBeenCalled();
  });

  /**
   * setFindingStatus is mocked here, so this stands in for the real one: it
   * applies the predicate the route passes against a stored finding.
   */
  function storedFinding(ownerKey: string) {
    mockSetFindingStatus.mockImplementation(async (input: any) => {
      if (input.allow && !input.allow({ ownerKey })) return null;
      return {
        ruleId: 'crawl.robots.ai_blocked',
        fingerprint: 'fp1:a1b2c3d4e5f60718aaaa',
        status: input.status,
        reason: null,
        ignoredUntil: null,
        updatedAt: new Date('2026-09-23T10:00:00.000Z'),
      };
    });
  }

  it("will not change a sibling domain's finding", async () => {
    storedFinding(`domain:${OTHER_DOMAIN_ID}`);

    const res = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'fixed_pending' });

    expect(res.status).toBe(404);
  });

  it("will not change another origin's finding", async () => {
    storedFinding('origin:https://other.com');

    const res = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'fixed_pending' });

    expect(res.status).toBe(404);
  });

  it("changes the bound domain's finding", async () => {
    storedFinding(`domain:${DOMAIN_ID}`);
    const byDomain = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'fixed_pending' });

    storedFinding('origin:https://example.com');
    const byOrigin = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'fixed_pending' });

    expect(byDomain.status).toBe(200);
    expect(byOrigin.status).toBe(200);
  });

  it('leaves an ordinary key unrestricted', async () => {
    credential.domainId = null;
    storedFinding('origin:https://other.com');

    const res = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'fixed_pending' });

    expect(res.status).toBe(200);
  });
});

describe('one-site refusals look like a missing id', () => {
  const OTHER_DOMAIN_ID = '33333333-3333-3333-3333-333333333333';
  const FINDING_ID = 'crawl.robots.ai_blocked~a1b2c3d4e5f60718';
  const sameAnswer = (res: { status: number; body: any }) => ({
    status: res.status,
    body: { ...res.body, meta: undefined },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    apiUser.plan = 'pro';
    mockCountVerifyChecksToday.mockResolvedValue(0);
  });

  it('POST /findings/verify for a report', async () => {
    credential.domainId = null;
    mockGetAnalysisReport.mockResolvedValue(undefined);
    const gone = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    credential.domainId = DOMAIN_ID;
    mockGetDomain.mockResolvedValue({
      id: DOMAIN_ID,
      userId: 'user-1',
      hostname: 'example.com',
      archivedAt: null,
    });
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: 'https://other.com/',
    });
    const other = await request(makeApp()).post('/findings/verify').send({ reportId: REPORT_ID });

    expect(other.status).toBe(404);
    expect(sameAnswer(other)).toEqual(sameAnswer(gone));
  });

  it('POST /findings/verify for a domain', async () => {
    credential.domainId = null;
    mockGetDomain.mockResolvedValue(null);
    const gone = await request(makeApp())
      .post('/findings/verify')
      .send({ domainId: OTHER_DOMAIN_ID });

    credential.domainId = DOMAIN_ID;
    mockGetDomain.mockResolvedValue({
      id: DOMAIN_ID,
      userId: 'user-1',
      hostname: 'example.com',
      archivedAt: null,
    });
    const other = await request(makeApp())
      .post('/findings/verify')
      .send({ domainId: OTHER_DOMAIN_ID });

    expect(other.status).toBe(404);
    expect(sameAnswer(other)).toEqual(sameAnswer(gone));
  });

  it('PATCH /findings/:id', async () => {
    credential.domainId = null;
    mockSetFindingStatus.mockResolvedValue(null);
    const gone = await request(makeApp()).patch(`/findings/${FINDING_ID}`).send({ status: 'open' });

    credential.domainId = DOMAIN_ID;
    mockGetDomain.mockResolvedValue({
      id: DOMAIN_ID,
      userId: 'user-1',
      hostname: 'example.com',
      archivedAt: null,
    });
    mockSetFindingStatus.mockImplementation(async (input: any) =>
      input.allow({ ownerKey: 'origin:https://other.com' }) ? { status: 'open' } : null,
    );
    const other = await request(makeApp())
      .patch(`/findings/${FINDING_ID}`)
      .send({ status: 'open' });

    expect(other.status).toBe(404);
    expect(sameAnswer(other)).toEqual(sameAnswer(gone));
  });
});
