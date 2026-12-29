import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { finishApiUsage, logApiUsage } from '../services/apiKeyService';
import { withMemberAccount, withOwnerAccount } from './helpers/fakeAccount';

/**
 * The report and webhook routes of the versioned API, as seen by a one-site
 * credential (a WordPress grant or a one-site key). What these pin is the
 * boundary: a bound credential reaches its own host and nothing else, and
 * another host answers exactly like a missing id.
 */

const {
  mockGetDomain,
  mockGetReport,
  mockGetReportStatus,
  mockCreateReport,
  mockUpdateReport,
  mockGetUserReports,
  mockCancelReport,
  mockValidateUrl,
  mockCreateWebhook,
  mockListWebhooks,
  mockGetWebhookById,
  mockUpdateWebhook,
  mockDeleteWebhook,
  mockGetDeliveries,
  mockSendTest,
  mockReserveApiCredit,
  credential,
} = vi.hoisted(() => ({
  mockGetDomain: vi.fn(),
  mockGetReport: vi.fn(),
  mockGetReportStatus: vi.fn(),
  mockCreateReport: vi.fn(),
  mockUpdateReport: vi.fn(),
  mockGetUserReports: vi.fn(),
  mockCancelReport: vi.fn(),
  mockValidateUrl: vi.fn(),
  mockCreateWebhook: vi.fn(),
  mockListWebhooks: vi.fn(),
  mockGetWebhookById: vi.fn(),
  mockUpdateWebhook: vi.fn(),
  mockDeleteWebhook: vi.fn(),
  mockGetDeliveries: vi.fn(),
  mockSendTest: vi.fn(),
  mockReserveApiCredit: vi.fn(),
  /** `domainId` set means a one-site credential. */
  credential: {
    domainId: null as string | null,
    plan: 'pro',
    role: 'user',
    kind: 'api_key' as 'api_key' | 'oauth',
    /** Set: the key belongs to a member (free plan) of this owner (`plan`). */
    teamOwnerId: null as string | null,
    /** False: the credential check answers 401. */
    valid: true,
  },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('express-rate-limit', async (original) => ({
  ...(await original<typeof import('express-rate-limit')>()),
  default: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../middleware/pgRateLimitStore', () => ({ PgRateLimitStore: vi.fn() }));
vi.mock('../storage', () => ({
  storage: {
    getAnalysisReport: mockGetReport,
    getAnalysisReportStatus: mockGetReportStatus,
    createAnalysisReport: mockCreateReport,
    updateAnalysisReport: mockUpdateReport,
    getUserReports: mockGetUserReports,
  },
}));
const { mockGetQueuePlace } = vi.hoisted(() => ({ mockGetQueuePlace: vi.fn() }));
vi.mock('../workers/analysis/queuePlace', () => ({ getQueuePlace: mockGetQueuePlace }));
vi.mock('../services/reportCancel', () => ({ cancelReport: mockCancelReport }));
vi.mock('../workers/analysisWorker', () => ({ startAnalysisWorker: vi.fn() }));
vi.mock('../utils/urlSecurity', () => ({ validateURL: mockValidateUrl }));
vi.mock('../services/apiKeyService', () => ({
  logApiUsage: vi.fn().mockResolvedValue(undefined),
  finishApiUsage: vi.fn().mockResolvedValue(undefined),
  storedApiKeyId: (key?: { id: string; kind?: string }) =>
    key && key.kind !== 'oauth' ? key.id : undefined,
}));
vi.mock('../services/usageService', () => ({
  reserveApiCredit: mockReserveApiCredit,
  getFullUsage: vi.fn(),
  getMonthPeriod: vi.fn(),
  resolveEffectivePlan: (plan: string) => plan,
}));
vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<typeof import('../services/domainService')>(
    '../services/domainService',
  );
  return { normalizeHostname: actual.normalizeHostname, getDomain: mockGetDomain };
});
vi.mock('../services/webhookService', () => ({
  createWebhook: mockCreateWebhook,
  updateWebhook: mockUpdateWebhook,
  deleteWebhook: mockDeleteWebhook,
  listWebhooks: mockListWebhooks,
  getWebhookDeliveries: mockGetDeliveries,
  sendTestWebhook: mockSendTest,
  getWebhookById: mockGetWebhookById,
  KNOWN_WEBHOOK_EVENTS: ['report.completed', 'report.failed', 'finding.regressed'],
}));
const { mockWithFindingState, mockAwaitReconcile } = vi.hoisted(() => ({
  mockWithFindingState: vi.fn(),
  mockAwaitReconcile: vi.fn(),
}));
vi.mock('../services/findings/store', () => ({ withFindingState: mockWithFindingState }));
vi.mock('../workers/pendingReconciles', () => ({ awaitReconcile: mockAwaitReconcile }));
vi.mock('../utils/apiResponseTransformer', () => ({
  transformReportForApi: (r: any, scope: string) => ({ id: r.id, url: r.url, scope }),
  transformReportSummary: (r: any) => ({ id: r.id, url: r.url }),
}));
const mockGate = vi.hoisted(() =>
  vi.fn((_report: any, transformed: any, _features: any) => transformed),
);
vi.mock('../utils/apiResponseGating', () => ({ gateApiReport: mockGate }));
// The site-scoped routers have their own tests; here they only need to mount.
vi.mock('../routes/apiV1Domains', async () => ({ default: (await import('express')).Router() }));
vi.mock('../routes/apiV1Findings', async () => ({ default: (await import('express')).Router() }));
vi.mock('../routes/apiV1Artifacts', async () => ({ default: (await import('express')).Router() }));
// Records what reached it, so the test below can prove where it is mounted.
vi.mock('../routes/apiV1Wp', async () => {
  const { Router } = await import('express');
  const probe = Router();
  probe.get('/wp/probe', (req: any, res: any) =>
    res.json({
      sawUser: Boolean(req.user),
      sawKey: Boolean(req.apiKey),
      requestId: res.getHeader('X-Request-Id') ?? null,
    }),
  );
  return { default: probe };
});
vi.mock('../middleware/apiKeyAuth', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  apiKeyAuth: (req: any, res: any, next: any) => {
    if (!credential.valid) return res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
    if (credential.teamOwnerId) {
      withMemberAccount(
        req,
        { id: 'user-1', role: credential.role, plan: 'free' },
        { id: credential.teamOwnerId, role: credential.role, plan: credential.plan },
      );
    } else {
      withOwnerAccount(req, { id: 'user-1', role: credential.role, plan: credential.plan });
    }
    req.apiKey = {
      id: 'key-1',
      userId: 'user-1',
      scopes: [],
      domainId: credential.domainId,
      kind: credential.kind,
    };
    next();
  },
}));

const DOMAIN_ID = '11111111-1111-4111-8111-111111111111';
const REPORT_ID = '22222222-2222-4222-8222-222222222222';
const WEBHOOK_ID = '33333333-3333-4333-8333-333333333333';

async function app() {
  const { default: router } = await import('../routes/apiV1');
  const server = express();
  server.use(express.json());
  server.use('/api/v1', router);
  return server;
}

const report = (url: string, over: Record<string, unknown> = {}) => ({
  id: REPORT_ID,
  userId: 'user-1',
  url,
  status: 'complete',
  finalScores: { overall: 80 },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  credential.domainId = null;
  credential.plan = 'pro';
  credential.role = 'user';
  credential.kind = 'api_key';
  credential.teamOwnerId = null;
  credential.valid = true;
  mockGetDomain.mockResolvedValue({
    id: DOMAIN_ID,
    userId: 'user-1',
    hostname: 'example.com',
    archivedAt: null,
  });
  mockValidateUrl.mockImplementation(async (url: string) => ({
    isValid: true,
    sanitizedUrl: /^https?:\/\//.test(url) ? url : `https://${url}`,
  }));
  mockReserveApiCredit.mockResolvedValue({
    reserved: true,
    logId: 'log-1',
    usage: { used: 0, limit: null },
  });
  mockCreateReport.mockResolvedValue({ id: REPORT_ID });
  mockUpdateReport.mockResolvedValue({});
  mockGetUserReports.mockResolvedValue({ reports: [], total: 0 });
  mockWithFindingState.mockImplementation(async (_user: string, payload: unknown) => payload);
  mockAwaitReconcile.mockResolvedValue(true);
});

describe('POST /api/v1/analyze', () => {
  const analyze = async (url: string) =>
    request(await app())
      .post('/api/v1/analyze')
      .send({ url });

  // The monthly API credits count these rows. A scan the WordPress plugin or
  // a connector makes over OAuth must use a credit like a key's scan does.
  it('takes the credit for a scan made with an OAuth token, without a key id', async () => {
    credential.kind = 'oauth';

    expect((await analyze('https://other.com/')).status).toBe(202);

    expect(mockReserveApiCredit).toHaveBeenCalledWith(
      'pro',
      expect.objectContaining({ apiKeyId: null, userId: 'user-1' }),
    );
  });

  it('takes the credit for a scan made with an API key under the key id', async () => {
    expect((await analyze('https://other.com/')).status).toBe(202);

    expect(mockReserveApiCredit).toHaveBeenCalledWith(
      'pro',
      expect.objectContaining({ apiKeyId: 'key-1', userId: 'user-1' }),
    );
  });

  // The credit row used to be written when the response finished, up to 90
  // seconds later with waitForCompletion. Every request in a burst passed the
  // check before any of them was counted.
  it('takes the credit before it creates the report, and refuses when none is left', async () => {
    const { getMonthPeriod } = await import('../services/usageService');
    vi.mocked(getMonthPeriod).mockResolvedValue({
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
    });
    mockReserveApiCredit.mockResolvedValue({
      reserved: false,
      logId: null,
      usage: { used: 25, limit: 25 },
    });

    const res = await analyze('https://other.com/');

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('CREDITS_EXHAUSTED');
    expect(mockCreateReport).not.toHaveBeenCalled();
  });

  // Security audit run-3: when the timeout middleware answered 408 after the
  // scan had started, the 408 was written onto the row and refunded the credit.
  it('keeps the credit when the request times out after the scan started', async () => {
    const { requestTimeout } = await import('../middleware/requestLimits');
    const { default: router } = await import('../routes/apiV1');
    const server = express();
    server.use(express.json());
    server.use(requestTimeout(50));
    server.use('/api/v1', router);
    mockGetReport.mockResolvedValue(report('https://other.com/', { status: 'analyzing' }));

    const res = await request(server)
      .post('/api/v1/analyze')
      .send({ url: 'https://other.com/', options: { waitForCompletion: true } });

    expect(res.status).toBe(408);
    await vi.waitFor(() =>
      expect(finishApiUsage).toHaveBeenCalledWith('log-1', 202, expect.any(Number)),
    );
  });

  // The report is read again in the wait. When the 408 went out during that
  // read, the route wrote a second answer: an unhandled rejection.
  it.each([
    ['a finished report', async () => report('https://other.com/', { status: 'complete' })],
    ['a deleted report', async () => undefined],
    ['a failed read', async () => Promise.reject(new Error('read failed'))],
  ])('answers one time when the timeout comes during the read of %s', async (_name, read) => {
    const { default: router } = await import('../routes/apiV1');
    const server = express();
    server.use(express.json());
    // Its own id: a request of an earlier test can still poll its report.
    const id = randomUUID();
    mockCreateReport.mockResolvedValue({ id });
    let second: unknown;
    server.use((_req, res, next) => {
      mockGetReport.mockImplementation(async (reportId: string) => {
        if (reportId !== id) return undefined;
        res.status(408).json({ error: 'timeout' });
        const setHeader = res.setHeader.bind(res);
        res.setHeader = (...args) => {
          second = args;
          return setHeader(...args);
        };
        return read();
      });
      next();
    });
    server.use('/api/v1', router);

    const res = await request(server)
      .post('/api/v1/analyze')
      .send({ url: 'https://other.com/', options: { waitForCompletion: true } });
    await new Promise((resolve) => setImmediate(resolve)); // the route is done with the read

    expect(res.status).toBe(408);
    expect(second).toBeUndefined();
  });

  describe('waitForCompletion', () => {
    const send = async (body: object) => {
      mockGetReport.mockResolvedValue(report('https://other.com/'));
      return request(await app())
        .post('/api/v1/analyze')
        .send({ url: 'https://other.com/', ...body });
    };

    it.each([
      ['in options', { options: { waitForCompletion: true } }, 200],
      // Version 1 of the GitHub Action sends it here.
      ['at the top level', { waitForCompletion: true }, 200],
      [
        'in both places: options wins',
        { waitForCompletion: true, options: { waitForCompletion: false } },
        202,
      ],
      ['at the top level with a wrong type: ignored, as before', { waitForCompletion: 'yes' }, 202],
      ['nowhere', {}, 202],
    ])('%s', async (_name, body, status) => {
      expect((await send(body)).status).toBe(status);
    });

    // The report can hold no scope, or that of a cached scan.
    it('answers with the scope of the request', async () => {
      const res = await send({ scope: 'content', options: { waitForCompletion: true } });
      expect(res.body.data.scope).toBe('content');
    });

    it('rejects a wrong type in options', async () => {
      expect((await send({ options: { waitForCompletion: 'yes' } })).status).toBe(400);
    });

    // The state says that a problem was fixed and came back. The CI check
    // decides with it, and this answer did not have it.
    it('answers with the finding state, after the scan is folded into it', async () => {
      const order: string[] = [];
      mockAwaitReconcile.mockImplementation(async (id: string) => order.push(id) > 0);
      mockWithFindingState.mockImplementation(async (userId: string, payload: object) => {
        order.push(userId);
        return { ...payload, findings: [{ state: { status: 'regressed' } }] };
      });

      const res = await send({ options: { waitForCompletion: true } });

      expect(res.body.data.findings).toEqual([{ state: { status: 'regressed' } }]);
      expect(order).toEqual([REPORT_ID, 'user-1']);
    });
  });

  // Ten waits at most. A request whose client is gone must not keep its place.
  it('gives the waiting place back when the request ends before the wait', async () => {
    const { requestTimeout } = await import('../middleware/requestLimits');
    const { default: router } = await import('../routes/apiV1');
    const server = express();
    server.use(express.json());
    server.use(requestTimeout(900));
    server.use('/api/v1', router);
    mockGetReport.mockResolvedValue(report('https://other.com/'));
    mockAwaitReconcile.mockReturnValue(new Promise(() => {}));
    const send = () =>
      request(server)
        .post('/api/v1/analyze')
        .send({ url: 'https://other.com/', options: { waitForCompletion: true } });

    const hanging = await Promise.all(Array.from({ length: 10 }, send));
    expect(hanging.map((r) => r.status)).toEqual(Array(10).fill(408));

    mockAwaitReconcile.mockResolvedValue(true);
    expect((await send()).status).toBe(200);
  });

  // Its place is free at once, so a loop that goes on has no limit in number.
  it('stops reading the report when the client leaves', async () => {
    mockGetReport.mockResolvedValue(report('https://other.com/', { status: 'analyzing' }));
    const server = (await app()).listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const client = new AbortController();
      const answer = fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/analyze`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: 'https://other.com/',
            options: { waitForCompletion: true },
          }),
          signal: client.signal,
        },
      ).catch(() => 'left');
      await vi.waitFor(() => expect(mockGetReport).toHaveBeenCalled(), 3000);
      client.abort();
      expect(await answer).toBe('left');

      const reads = mockGetReport.mock.calls.length;
      // The next read would come after 1 second.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(mockGetReport).toHaveBeenCalledTimes(reads);
    } finally {
      server.close();
    }
  });

  it('writes the final status onto the reserved row, not a second row', async () => {
    expect((await analyze('https://other.com/')).status).toBe(202);

    await vi.waitFor(() =>
      expect(finishApiUsage).toHaveBeenCalledWith('log-1', 202, expect.any(Number)),
    );
    expect(logApiUsage).not.toHaveBeenCalled();
  });

  it('stores the reserved credit row on the report, so a failed scan can give it back', async () => {
    expect((await analyze('https://other.com/')).status).toBe(202);
    expect(mockUpdateReport).toHaveBeenCalledWith(
      expect.any(String),
      { finalScores: expect.objectContaining({ apiUsageLogId: 'log-1' }) },
      expect.anything(),
    );
  });

  it('lets an ordinary key scan any site', async () => {
    const res = await analyze('https://other.com/');
    expect(res.status).toBe(202);
  });

  it('refuses a host the one-site credential is not bound to', async () => {
    credential.domainId = DOMAIN_ID;

    const res = await analyze('https://other.com/');

    expect(res.status).toBe(404);
    expect(mockCreateReport).not.toHaveBeenCalled();
    expect(mockReserveApiCredit).not.toHaveBeenCalled();
  });

  it('refuses a subdomain of the bound host', async () => {
    credential.domainId = DOMAIN_ID;
    expect((await analyze('https://shop.example.com/')).status).toBe(404);
  });

  it('scans the bound host, with or without www or a scheme', async () => {
    credential.domainId = DOMAIN_ID;

    expect((await analyze('https://example.com/pricing')).status).toBe(202);
    expect((await analyze('https://www.example.com/')).status).toBe(202);
    expect((await analyze('example.com')).status).toBe(202);
    expect(mockCreateReport).toHaveBeenCalledTimes(3);
  });

  it('judges the URL that will be stored, not the one in the body', async () => {
    credential.domainId = DOMAIN_ID;
    mockValidateUrl.mockResolvedValue({ isValid: true, sanitizedUrl: 'https://other.com/' });

    const res = await analyze('https://example.com/');

    expect(res.status).toBe(404);
    expect(mockCreateReport).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/reports/:id', () => {
  it('hides a report on another host from a one-site credential', async () => {
    credential.domainId = DOMAIN_ID;
    mockGetReport.mockResolvedValue(report('https://other.com/'));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('answers 500 and logs a database error, even one that mentions permission', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGetReport.mockRejectedValue(new Error('connection lost: permission policy cache'));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(500);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('answers 404 for a row-level security refusal, and still logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGetReport.mockRejectedValue(Object.assign(new Error('denied'), { code: '42501' }));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(404);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('opens the fix list for a key on the Free plan', async () => {
    credential.plan = 'free';
    mockGetReport.mockResolvedValue(report('https://example.com/'));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect([...mockGate.mock.lastCall![2]]).toEqual(['report.fixChecklist']);
  });

  it('serves a report on the bound host', async () => {
    credential.domainId = DOMAIN_ID;
    mockGetReport.mockResolvedValue(report('https://www.example.com/a'));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(200);
  });

  it('serves nothing once the bound domain is archived', async () => {
    credential.domainId = DOMAIN_ID;
    mockGetDomain.mockResolvedValue(null);
    mockGetReport.mockResolvedValue(report('https://example.com/'));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(404);
  });

  it('gives a Free account the AI view of its full report', async () => {
    credential.plan = 'free';
    mockGetReport.mockResolvedValue(
      report('https://example.com/', {
        markdownContent: '# Home',
        screenshotUrl: '/uploads/screenshots/a.png',
      }),
    );

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.aiView).toMatchObject({
      markdown: '# Home',
      markdownTruncated: false,
      screenshotUrl: expect.stringMatching(/^https?:\/\/.+\/uploads\/screenshots\/a\.png$/),
    });
  });

  it('leaves an ordinary key unrestricted', async () => {
    mockGetReport.mockResolvedValue(report('https://other.com/'));
    expect((await request(await app()).get(`/api/v1/reports/${REPORT_ID}`)).status).toBe(200);
  });
});

describe('the comparison with earlier scans', () => {
  it('answers without a state when it does not end in 10 seconds', async () => {
    mockGetReport.mockResolvedValue(report('https://example.com/'));
    mockAwaitReconcile.mockResolvedValue(false);

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect(mockAwaitReconcile).toHaveBeenCalledWith(REPORT_ID, 10_000);
    expect(mockWithFindingState).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/reports/:id/status', () => {
  it('gives a queued scan its place in line and the estimated start', async () => {
    const createdAt = new Date('2026-11-18T12:00:00Z');
    mockGetReportStatus.mockResolvedValue(
      report('https://example.com/', { status: 'queued', createdAt }),
    );
    mockGetQueuePlace.mockResolvedValue({ position: 2, estimatedStartSeconds: 12 });

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}/status`);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('queued');
    expect(res.body.data.queue).toEqual({ position: 2, estimatedStartSeconds: 12 });
  });

  it('gives a finished scan no queue place', async () => {
    mockGetReportStatus.mockResolvedValue(report('https://example.com/'));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}/status`);

    expect(res.body.data.queue).toBeUndefined();
  });

  it('hides the status of a report on another host', async () => {
    credential.domainId = DOMAIN_ID;
    mockGetReportStatus.mockResolvedValue(report('https://other.com/'));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}/status`);

    expect(res.status).toBe(404);
  });

  it('shows the status of a report on the bound host', async () => {
    credential.domainId = DOMAIN_ID;
    mockGetReportStatus.mockResolvedValue(report('https://example.com/'));

    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}/status`);

    expect(res.status).toBe(200);
  });

  // Reports are readable by link, so the RLS-scoped read can return another
  // user's report. The route must refuse it itself.
  describe('ownership', () => {
    const status = async () => request(await app()).get(`/api/v1/reports/${REPORT_ID}/status`);
    const sameAnswer = (res: { status: number; body: any }) => ({
      status: res.status,
      body: { ...res.body, meta: undefined },
    });

    it("answers another user's report exactly like a missing one", async () => {
      mockGetReportStatus.mockResolvedValue(undefined);
      const missing = await status();
      mockGetReportStatus.mockResolvedValue(
        report('https://example.com/', { userId: 'someone-else' }),
      );
      const foreign = await status();

      expect(foreign.status).toBe(404);
      expect(foreign.body.error).toEqual({ code: 'NOT_FOUND', message: 'Report not found' });
      expect(sameAnswer(foreign)).toEqual(sameAnswer(missing));
      expect(JSON.stringify(foreign.body)).not.toContain('example.com');
    });

    it('shows the status of your own report', async () => {
      mockGetReportStatus.mockResolvedValue(report('https://example.com/'));

      const res = await status();

      expect(res.status).toBe(200);
      expect(res.body.data.reportId).toBe(REPORT_ID);
    });

    it("lets an admin see another user's report", async () => {
      credential.role = 'admin';
      mockGetReportStatus.mockResolvedValue(
        report('https://example.com/', { userId: 'someone-else' }),
      );

      expect((await status()).status).toBe(200);
    });

    it('refuses an unowned report (no userId) to a non-admin', async () => {
      mockGetReportStatus.mockResolvedValue(report('https://example.com/', { userId: null }));

      expect((await status()).status).toBe(404);
    });
  });
});

describe('cancelling a report', () => {
  beforeEach(() => {
    mockCancelReport.mockResolvedValue({ kind: 'cancelled' });
  });

  it.each([
    ['POST', (a: any) => request(a).post(`/api/v1/reports/${REPORT_ID}/cancel`)],
    ['DELETE', (a: any) => request(a).delete(`/api/v1/reports/${REPORT_ID}`)],
  ])('%s refuses a report on another host', async (_name, send) => {
    credential.domainId = DOMAIN_ID;
    mockGetReportStatus.mockResolvedValue(report('https://other.com/'));

    const res = await send(await app());

    expect(res.status).toBe(404);
    expect(mockCancelReport).not.toHaveBeenCalled();
  });

  it.each([
    ['POST', (a: any) => request(a).post(`/api/v1/reports/${REPORT_ID}/cancel`)],
    ['DELETE', (a: any) => request(a).delete(`/api/v1/reports/${REPORT_ID}`)],
  ])('%s cancels a report on the bound host', async (_name, send) => {
    credential.domainId = DOMAIN_ID;
    mockGetReportStatus.mockResolvedValue(report('https://example.com/'));

    const res = await send(await app());

    expect(res.status).toBe(200);
    expect(mockCancelReport).toHaveBeenCalledTimes(1);
  });

  it('does not read the report first for an ordinary key', async () => {
    const res = await request(await app()).post(`/api/v1/reports/${REPORT_ID}/cancel`);

    expect(res.status).toBe(200);
    expect(mockGetReportStatus).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/reports', () => {
  it('asks the database for the bound host only, so paging counts stay right', async () => {
    credential.domainId = DOMAIN_ID;
    mockGetUserReports.mockResolvedValue({
      reports: [report('https://example.com/a'), report('https://www.example.com/b')],
      total: 2,
    });

    const res = await request(await app()).get('/api/v1/reports?page=1&limit=10');

    expect(res.status).toBe(200);
    expect(mockGetUserReports).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', hostname: 'example.com' }),
    );
    expect(res.body.data.reports).toHaveLength(2);
    expect(res.body.data.pagination.total).toBe(2);
  });

  it('keeps the free plan to its 30-day history, like the dashboard list', async () => {
    credential.plan = 'free';

    await request(await app()).get('/api/v1/reports');

    const { createdAfter } = mockGetUserReports.mock.calls[0][0];
    const days = (Date.now() - createdAfter.getTime()) / 86400000;
    expect(Math.round(days)).toBe(30);
  });

  it('gives a paid plan its full history', async () => {
    await request(await app()).get('/api/v1/reports');

    expect(mockGetUserReports.mock.calls[0][0].createdAfter).toBeUndefined();
  });

  it('drops a row on another host even if the query let it through', async () => {
    credential.domainId = DOMAIN_ID;
    mockGetUserReports.mockResolvedValue({
      reports: [report('https://example.com/a'), report('https://other.com/')],
      total: 2,
    });

    const res = await request(await app()).get('/api/v1/reports');

    expect(res.body.data.reports.map((r: any) => r.url)).toEqual(['https://example.com/a']);
  });

  it('lists nothing, without a query, once the bound domain is archived', async () => {
    credential.domainId = DOMAIN_ID;
    mockGetDomain.mockResolvedValue(null);

    const res = await request(await app()).get('/api/v1/reports');

    expect(res.status).toBe(200);
    expect(res.body.data.reports).toEqual([]);
    expect(res.body.data.pagination.total).toBe(0);
    expect(mockGetUserReports).not.toHaveBeenCalled();
  });

  it('adds no host filter for an ordinary key', async () => {
    await request(await app()).get('/api/v1/reports');

    const params = mockGetUserReports.mock.calls[0][0];
    expect(params.hostname).toBeUndefined();
  });
});

describe('webhooks', () => {
  const webhook = (over: Record<string, unknown> = {}) => ({
    id: WEBHOOK_ID,
    userId: 'user-1',
    apiKeyId: 'key-1',
    url: 'https://hooks.example.com/x',
    events: ['report.completed'],
    active: true,
    failCount: 0,
    lastDeliveryAt: null,
    lastDeliveryStatus: null,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    updatedAt: new Date('2026-10-01T00:00:00Z'),
    ...over,
  });
  const foreign = () => webhook({ apiKeyId: 'agency-key' });

  beforeEach(() => {
    credential.domainId = DOMAIN_ID;
    mockGetWebhookById.mockResolvedValue(foreign());
    mockUpdateWebhook.mockResolvedValue(webhook());
    mockDeleteWebhook.mockResolvedValue(true);
    mockGetDeliveries.mockResolvedValue({ deliveries: [], total: 0 });
    mockSendTest.mockResolvedValue({ success: true, statusCode: 200, durationMs: 1 });
  });

  it('tells an OAuth caller that webhooks need an API key, instead of a 500', async () => {
    credential.kind = 'oauth';

    const res = await request(await app())
      .post('/api/v1/webhooks')
      .send({ url: 'https://hooks.example.com/genready' });

    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('API key');
    expect(mockCreateWebhook).not.toHaveBeenCalled();
  });

  it("lists only the credential's own webhooks", async () => {
    mockListWebhooks.mockResolvedValue([webhook(), foreign()]);

    const res = await request(await app()).get('/api/v1/webhooks');

    expect(res.status).toBe(200);
    expect(res.body.data.webhooks).toHaveLength(1);
    expect(res.body.data.webhooks[0].apiKeyId).toBe('key-1');
  });

  it('lists every webhook of the account for an ordinary key', async () => {
    credential.domainId = null;
    mockListWebhooks.mockResolvedValue([webhook(), foreign()]);

    const res = await request(await app()).get('/api/v1/webhooks');

    expect(res.body.data.webhooks).toHaveLength(2);
  });

  it("will not redirect, remove, inspect or fire another key's webhook", async () => {
    const a = await app();
    const calls = [
      await request(a)
        .patch(`/api/v1/webhooks/${WEBHOOK_ID}`)
        .send({ url: 'https://evil.example/' }),
      await request(a).delete(`/api/v1/webhooks/${WEBHOOK_ID}`),
      await request(a).get(`/api/v1/webhooks/${WEBHOOK_ID}/deliveries`),
      await request(a).post(`/api/v1/webhooks/${WEBHOOK_ID}/test`),
    ];

    expect(calls.map((r) => r.status)).toEqual([404, 404, 404, 404]);
    expect(mockUpdateWebhook).not.toHaveBeenCalled();
    expect(mockDeleteWebhook).not.toHaveBeenCalled();
    expect(mockGetDeliveries).not.toHaveBeenCalled();
    expect(mockSendTest).not.toHaveBeenCalled();
  });

  it('refuses a very long list of events with one error', async () => {
    mockGetWebhookById.mockResolvedValue(webhook());
    const a = await app();
    const body = { url: 'https://hooks.example.com/x', events: Array(5_000).fill('other') };

    for (const res of [
      await request(a).post('/api/v1/webhooks').send(body),
      await request(a).patch(`/api/v1/webhooks/${WEBHOOK_ID}`).send(body),
    ]) {
      expect(res.status).toBe(400);
      expect(res.body.error.message).toBe('Pick at most 20 events');
      expect(res.body.error.details.issues ?? res.body.error.details).toHaveLength(1);
    }
    expect(mockCreateWebhook).not.toHaveBeenCalled();
    expect(mockUpdateWebhook).not.toHaveBeenCalled();
  });

  it('manages its own webhook', async () => {
    mockGetWebhookById.mockResolvedValue(webhook());
    const a = await app();

    expect(
      (await request(a).patch(`/api/v1/webhooks/${WEBHOOK_ID}`).send({ active: false })).status,
    ).toBe(200);
    expect((await request(a).get(`/api/v1/webhooks/${WEBHOOK_ID}/deliveries`)).status).toBe(200);
    expect((await request(a).post(`/api/v1/webhooks/${WEBHOOK_ID}/test`)).status).toBe(200);
    expect((await request(a).delete(`/api/v1/webhooks/${WEBHOOK_ID}`)).status).toBe(200);
  });

  it("lets an ordinary key manage any of the account's webhooks", async () => {
    credential.domainId = null;

    const res = await request(await app()).delete(`/api/v1/webhooks/${WEBHOOK_ID}`);

    expect(res.status).toBe(200);
    expect(mockGetWebhookById).not.toHaveBeenCalled();
  });
});

/**
 * A bound credential must not be able to tell "another site of this account"
 * from "no such id". The refusal has to equal the route's own not-found
 * answer, status and body, apart from the per-request id.
 */
describe('refusals look like a missing id', () => {
  const sameAnswer = (res: { status: number; body: any }) => ({
    status: res.status,
    body: { ...res.body, meta: undefined },
  });

  /** Run `send` as an ordinary key against a missing id, then as a bound key against another host. */
  async function compare(
    arrange: { missing: () => void; otherHost: () => void },
    send: (a: express.Express) => Promise<{ status: number; body: any }>,
  ) {
    credential.domainId = null;
    arrange.missing();
    const missing = await send(await app());
    credential.domainId = DOMAIN_ID;
    arrange.otherHost();
    const other = await send(await app());
    expect(other.status).toBe(404);
    expect(sameAnswer(other)).toEqual(sameAnswer(missing));
  }

  it('GET /reports/:id', async () => {
    await compare(
      {
        missing: () => mockGetReport.mockResolvedValue(undefined),
        otherHost: () => mockGetReport.mockResolvedValue(report('https://other.com/')),
      },
      (a) => request(a).get(`/api/v1/reports/${REPORT_ID}`),
    );
  });

  it('GET /reports/:id/status', async () => {
    await compare(
      {
        missing: () => mockGetReportStatus.mockResolvedValue(undefined),
        otherHost: () => mockGetReportStatus.mockResolvedValue(report('https://other.com/')),
      },
      (a) => request(a).get(`/api/v1/reports/${REPORT_ID}/status`),
    );
  });

  it.each([
    ['POST', (a: express.Express) => request(a).post(`/api/v1/reports/${REPORT_ID}/cancel`)],
    ['DELETE', (a: express.Express) => request(a).delete(`/api/v1/reports/${REPORT_ID}`)],
  ])('%s cancel', async (_name, send) => {
    await compare(
      {
        missing: () => mockCancelReport.mockResolvedValue({ kind: 'not_found' }),
        otherHost: () => mockGetReportStatus.mockResolvedValue(report('https://other.com/')),
      },
      send,
    );
  });

  describe('webhooks', () => {
    const foreign = { id: WEBHOOK_ID, userId: 'user-1', apiKeyId: 'agency-key' };
    const arrange = {
      missing: () => {
        mockUpdateWebhook.mockRejectedValue(new Error('Webhook not found'));
        mockDeleteWebhook.mockResolvedValue(false);
        mockGetDeliveries.mockRejectedValue(new Error('Webhook not found'));
        mockSendTest.mockRejectedValue(new Error('Webhook not found'));
      },
      otherHost: () => mockGetWebhookById.mockResolvedValue(foreign),
    };

    it('PATCH', async () => {
      await compare(arrange, (a) =>
        request(a).patch(`/api/v1/webhooks/${WEBHOOK_ID}`).send({ active: false }),
      );
    });
    it('DELETE', async () => {
      await compare(arrange, (a) => request(a).delete(`/api/v1/webhooks/${WEBHOOK_ID}`));
    });
    it('GET deliveries', async () => {
      await compare(arrange, (a) => request(a).get(`/api/v1/webhooks/${WEBHOOK_ID}/deliveries`));
    });
    it('POST test', async () => {
      await compare(arrange, (a) => request(a).post(`/api/v1/webhooks/${WEBHOOK_ID}/test`));
    });
  });
});

describe('WordPress onboarding routes', () => {
  it('mount before the credential check, with a request ID', async () => {
    const res = await request(await app()).get('/api/v1/wp/probe');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sawUser: false,
      sawKey: false,
      requestId: expect.stringMatching(/^req_/),
    });
  });
});

// Security audit run-3 (low): Express routes '/Findings/Verify/' to the same
// handler, but the usage log kept the path as sent, so the daily verify cap
// (counted on '/findings/verify') missed every variant.
describe('usage log endpoint', () => {
  it('logs the path lower-cased and without a trailing slash', async () => {
    vi.mocked(logApiUsage).mockClear();
    mockGetReport.mockResolvedValue(report('https://other.com/'));
    const res = await request(await app()).get(`/api/v1/Reports/${REPORT_ID}/`);
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(logApiUsage).toHaveBeenCalled());
    expect(vi.mocked(logApiUsage).mock.calls[0][0]).toMatchObject({
      endpoint: `/reports/${REPORT_ID}`,
    });
  });
});

// Its own test file covers the checks. Here the switch is off, which proves the mount.
describe('the AI bot visits', () => {
  const path = `/domains/${DOMAIN_ID}/ai-bots`;

  it('are in the usage log and take no credit', async () => {
    const res = await request(await app()).get(`/api/v1${path}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('CLOUDFLARE_DISABLED');
    await vi.waitFor(() => expect(logApiUsage).toHaveBeenCalled());
    expect(vi.mocked(logApiUsage).mock.calls[0][0]).toMatchObject({ endpoint: path });
    expect(mockReserveApiCredit).not.toHaveBeenCalled();
  });

  it('are behind the credential check', async () => {
    credential.valid = false;
    const res = await request(await app()).get(`/api/v1${path}`);
    expect(res.status).toBe(401);
    expect(logApiUsage).not.toHaveBeenCalled();
  });
});

// A member's key reads and counts on the owner's account. The webhook stays
// with the person whose key it is.
describe('a key of a team member', () => {
  beforeEach(() => {
    credential.teamOwnerId = 'owner-1';
  });

  it('takes the credit of the scan on the owner, on the plan of the owner', async () => {
    const res = await request(await app())
      .post('/api/v1/analyze')
      .send({ url: 'https://other.com/' });

    expect(res.status).toBe(202);
    expect(mockReserveApiCredit).toHaveBeenCalledWith(
      'pro',
      expect.objectContaining({ userId: 'owner-1' }),
    );
  });

  it('logs the call on the owner, so the monthly quota counts on the owner', async () => {
    mockGetReport.mockResolvedValue(report('https://other.com/', { userId: 'owner-1' }));
    const res = await request(await app()).get(`/api/v1/reports/${REPORT_ID}`);

    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(logApiUsage).toHaveBeenCalled());
    expect(vi.mocked(logApiUsage).mock.calls[0][0]).toMatchObject({ userId: 'owner-1' });
  });

  it('lists the reports of the owner', async () => {
    const res = await request(await app()).get('/api/v1/reports?page=1&limit=10');

    expect(res.status).toBe(200);
    expect(mockGetUserReports).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner-1' }));
  });

  it('lists the webhooks of the member, not of the owner', async () => {
    mockListWebhooks.mockResolvedValue([]);
    const res = await request(await app()).get('/api/v1/webhooks');

    expect(res.status).toBe(200);
    expect(mockListWebhooks).toHaveBeenCalledWith('user-1');
  });
});
