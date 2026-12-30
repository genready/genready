import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'fs';
import { withMemberAccount, withOwnerAccount } from './helpers/fakeAccount';
import { NO_PAGE_SCANNED_MESSAGE } from '@shared/scanResult';
import { ROBOTS_BLOCKED_MESSAGE } from '../utils/crawlerRobots';

/**
 * The site-scoped fix plan on the versioned API.
 *
 * What these pin is the boundary, not the plan itself (buildFixPlan is
 * covered in fixPlanService.test.ts): who may read a plan, what happens when
 * they may not, and which run "the domain's plan" resolves to. The ownership
 * cases matter most - the route must not confirm that someone else's domain
 * id exists, so a mismatch is a 404 and never a 403.
 */

const {
  mockFindLatestCompleteRun,
  mockLoadFixPlanForRun,
  mockGetDomain,
  mockListDomains,
  mockStartDiscovery,
  mockCanStartSiteAnalysis,
  mockIsApiCreditOverLimit,
  mockEnsure,
  mockRunVerification,
  mockLiveCheck,
  mockRefreshAfterAdd,
  mockAfterVerified,
  mockClientOfDomains,
} = vi.hoisted(() => ({
  mockFindLatestCompleteRun: vi.fn(),
  mockLoadFixPlanForRun: vi.fn(),
  mockGetDomain: vi.fn(),
  mockListDomains: vi.fn(),
  mockStartDiscovery: vi.fn(),
  mockCanStartSiteAnalysis: vi.fn(),
  mockIsApiCreditOverLimit: vi.fn(),
  mockEnsure: vi.fn(),
  mockRunVerification: vi.fn(),
  mockLiveCheck: vi.fn(),
  mockRefreshAfterAdd: vi.fn(),
  mockAfterVerified: vi.fn(),
  mockClientOfDomains: vi.fn(),
}));

// The client of each site (phase 3e). The db mock below has no join, so the
// real read needs this stand-in.
vi.mock('../ee/clients', () => ({ clientOfDomains: mockClientOfDomains }));

vi.mock('../services/searchConsole/connections', () => ({
  refreshAfterDomainAdded: mockRefreshAfterAdd,
}));

vi.mock('../jobs/cloudflareSync', () => ({ cloudflareAfterDomainVerified: mockAfterVerified }));

/** Mimics a drizzle query builder: chainable, and awaitable to `result`. */
function chain(result: unknown) {
  const obj: any = {
    from: vi.fn(() => obj),
    where: vi.fn(() => obj),
    orderBy: vi.fn(() => obj),
    limit: vi.fn(() => obj),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return obj;
}

vi.mock('../db', () => ({
  db: {
    select: vi.fn(() => chain([])),
    execute: vi.fn().mockResolvedValue({ rows: [] }),
    update: vi.fn(() => chain([])),
    insert: vi.fn(() => chain([])),
  },
}));

vi.mock('../storage', () => ({ storage: { getUser: vi.fn() } }));

vi.mock('../services/siteFixPlanLoader', () => ({
  findLatestCompleteRun: mockFindLatestCompleteRun,
  loadFixPlanForRun: mockLoadFixPlanForRun,
}));

vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<typeof import('../services/domainService')>(
    '../services/domainService',
  );
  return {
    normalizeHostname: actual.normalizeHostname,
    getDomain: mockGetDomain,
    listDomainsForUser: mockListDomains,
    ensureDomainForUser: mockEnsure,
    runVerification: mockRunVerification,
  };
});

vi.mock('../services/liveCheck', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/liveCheck')>();
  return { ...actual, liveCheck: mockLiveCheck };
});

// The real store needs a database. This one counts in memory per key, so the
// 429 case still exercises the limiter's key and its position in the chain.
vi.mock('../middleware/pgRateLimitStore', () => ({
  PgRateLimitStore: class {
    hits = new Map<string, number>();
    windowMs = 0;
    init(o: { windowMs: number }) {
      this.windowMs = o.windowMs;
    }
    async increment(key: string) {
      const n = (this.hits.get(key) ?? 0) + 1;
      this.hits.set(key, n);
      return { totalHits: n, resetTime: new Date(Date.now() + this.windowMs) };
    }
    async decrement(key: string) {
      this.hits.set(key, Math.max((this.hits.get(key) ?? 0) - 1, 0));
    }
    async resetKey(key: string) {
      this.hits.delete(key);
    }
  },
}));

vi.mock('../services/siteAnalysisService', () => ({ startDiscovery: mockStartDiscovery }));

vi.mock('../services/usageService', () => ({
  canStartSiteAnalysis: mockCanStartSiteAnalysis,
  isApiCreditOverLimit: mockIsApiCreditOverLimit,
  resolveEffectivePlan: (plan: string) => plan,
}));

// Only the credential check is stubbed. requireScope stays real, so the 403
// case exercises the middleware that actually guards production.
let currentScopes: string[] = ['domain:read'];
/** The domain a one-site credential is bound to; null for an ordinary key. */
let boundDomainId: string | null = null;
/** 'oauth' makes the stubbed credential look like a connected app's token. */
let credentialKind: 'api_key' | 'oauth' | undefined;
/** Set: the key belongs to a member (free plan) of this owner (pro plan, a trial end). */
let teamOwnerId: string | null = null;
const OWNER_TRIAL_END = new Date('2027-01-15T00:00:00.000Z');
vi.mock('../middleware/apiKeyAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../middleware/apiKeyAuth')>();
  return {
    ...actual,
    apiKeyAuth: (req: any, _res: any, next: any) => {
      if (teamOwnerId) {
        withMemberAccount(
          req,
          { id: 'member-1', role: 'user', plan: 'free', trialEndsAt: null },
          { id: teamOwnerId, role: 'user', plan: 'pro', trialEndsAt: OWNER_TRIAL_END },
        );
      } else {
        withOwnerAccount(req, { id: 'user-1', role: 'user', plan: 'pro' });
      }
      req.apiKey = {
        id: 'key-1',
        userId: 'user-1',
        scopes: currentScopes,
        domainId: boundDomainId,
        kind: credentialKind,
      };
      next();
    },
  };
});

const DOMAIN_ID = '11111111-1111-4111-8111-111111111111';
const RUN_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';

const domain = (over: Record<string, unknown> = {}) => ({
  id: DOMAIN_ID,
  userId: 'user-1',
  hostname: 'example.com',
  displayName: 'Example',
  verificationStatus: 'verified',
  verificationToken: 'REDACTED-token',
  createdAt: new Date('2026-09-01T00:00:00.000Z'),
  archivedAt: null,
  ...over,
});

const run = (over: Record<string, unknown> = {}) => ({
  id: RUN_ID,
  domainId: DOMAIN_ID,
  userId: 'user-1',
  status: 'complete',
  ...over,
});

const action = (over: Record<string, unknown> = {}) => ({
  id: 'issue-links-to-sources',
  source: 'issue',
  metric: 'Links to Sources',
  title: 'Fix Links to Sources (~12 pages)',
  severity: 'high',
  impactTier: 'medium',
  category: 'content',
  affectedPageCount: 12,
  confidence: 'estimated',
  problem: 'Pages cite nothing.',
  fix: 'Link the sources.',
  verifyUrls: ['https://example.com/blog/a'],
  ...over,
});

async function app() {
  const { default: router } = await import('../routes/apiV1Domains');
  const { apiKeyAuth } = await import('../middleware/apiKeyAuth');
  const server = express();
  // Production parses JSON globally (server/index.ts), before any router sees
  // the request. Without it here a POST body would arrive empty and every
  // body-validation test would pass for the wrong reason.
  server.use(express.json());
  server.use('/api/v1', apiKeyAuth as any, router);
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  currentScopes = ['domain:read'];
  boundDomainId = null;
  teamOwnerId = null;
  mockClientOfDomains.mockResolvedValue(new Map());
  mockGetDomain.mockResolvedValue(domain());
  mockListDomains.mockResolvedValue([domain()]);
  mockFindLatestCompleteRun.mockResolvedValue(run());
  mockLoadFixPlanForRun.mockResolvedValue({
    actions: [action()],
    generatedAt: '2026-09-03T09:00:00.000Z',
  });
});

describe('GET /api/v1/domains/:id/fix-plan', () => {
  it('returns the latest complete run plan in the standard envelope', async () => {
    const res = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      domainId: DOMAIN_ID,
      siteAnalysisId: RUN_ID,
      generatedAt: '2026-09-03T09:00:00.000Z',
    });
    expect(res.body.data.actions[0].metric).toBe('Links to Sources');
    expect(res.body.meta.requestId).toBeTruthy();
  });

  it('gives the number of pages that could not be scanned', async () => {
    mockFindLatestCompleteRun.mockResolvedValue(run({ failedPages: 3 }));
    const res = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);
    expect(res.body.data.failedPages).toBe(3);
  });

  describe('what the plan is worth', () => {
    const completedAt = new Date('2026-12-20T00:00:00Z');
    const get = async () =>
      (await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`)).body.data;

    // generatedAt is the moment the plan was built from the stored pages.
    it('gives the date of the site analysis and its number of pages', async () => {
      mockFindLatestCompleteRun.mockResolvedValue(run({ completedAt, completedPages: 12 }));
      expect(await get()).toMatchObject({
        analyzedAt: completedAt.toISOString(),
        completedPages: 12,
      });
    });

    // A re-scan reads only chosen pages and copies the rest from the older run.
    it('gives the date of the last full analysis when the plan is from a re-scan', async () => {
      const rescan = run({ kind: 'rescan', completedAt: new Date('2026-12-27T00:00:00Z') });
      mockFindLatestCompleteRun.mockImplementation(async (_id: string, only?: { full: boolean }) =>
        only?.full ? run({ completedAt }) : rescan,
      );
      expect((await get()).analyzedAt).toBe(completedAt.toISOString());
    });

    it('says when the rules for AI crawlers were not checked', async () => {
      const siteChecks = { aiAccess: { status: 'pass' } };
      mockFindLatestCompleteRun.mockResolvedValue(run({ siteChecks }));
      expect(await get()).not.toHaveProperty('accessUnverified');
      for (const failed of [null, { aiAccess: { status: 'error', message: 'timeout' } }]) {
        mockFindLatestCompleteRun.mockResolvedValue(run({ siteChecks: failed }));
        expect((await get()).accessUnverified).toBe(true);
      }
    });
  });

  it('refuses a key without the domain:read scope', async () => {
    currentScopes = ['analyze', 'report:read'];

    const res = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(mockLoadFixPlanForRun).not.toHaveBeenCalled();
  });

  it("answers 404, not 403, for another user's domain", async () => {
    mockGetDomain.mockResolvedValue(domain({ userId: 'someone-else' }));

    const res = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);

    // A 403 here would confirm the id exists to a caller who cannot read it.
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('404s when the domain has never finished a run', async () => {
    mockFindLatestCompleteRun.mockResolvedValue(null);

    const res = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('says when a newer run was blocked, next to the older plan', async () => {
    const { db } = await import('../db');
    const newestIs = (over: Record<string, unknown>) =>
      (db.select as any).mockReturnValueOnce(chain([run({ id: OTHER_ID, ...over })]));
    const get = async () =>
      (await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`)).body.data;

    const older = new Date('2026-12-01T00:00:00Z');
    const newer = new Date('2026-12-08T00:00:00Z');
    const blocked = { status: 'failed', errorMessage: ROBOTS_BLOCKED_MESSAGE, createdAt: newer };
    mockFindLatestCompleteRun.mockResolvedValue(run({ createdAt: older, completedAt: older }));

    newestIs(blocked);
    expect(await get()).toMatchObject({
      siteAnalysisId: RUN_ID,
      blockedRun: { siteAnalysisId: OTHER_ID, error: ROBOTS_BLOCKED_MESSAGE },
    });
    newestIs({ ...blocked, errorMessage: NO_PAGE_SCANNED_MESSAGE });
    expect((await get()).blockedRun?.error).toBe(NO_PAGE_SCANNED_MESSAGE);
    newestIs({ status: 'failed', errorMessage: 'Failed query' });
    expect((await get()).blockedRun).toBeNull();
    newestIs({ status: 'complete' });
    expect((await get()).blockedRun).toBeNull();

    // A re-scan that finished after the blocked run: the plan is the newer one.
    const later = new Date('2026-12-09T00:00:00Z');
    mockFindLatestCompleteRun.mockResolvedValue(run({ createdAt: later, completedAt: later }));
    newestIs(blocked);
    expect((await get()).blockedRun).toBeNull();
  });

  // An agent that reads "run one first" starts a run, and the same thing happens again.
  it.each([
    ['failed', ROBOTS_BLOCKED_MESSAGE, ROBOTS_BLOCKED_MESSAGE],
    ['failed', NO_PAGE_SCANNED_MESSAGE, NO_PAGE_SCANNED_MESSAGE],
    ['failed', 'Failed query: insert into "x"', 'The newest site analysis failed'],
    ['analyzing', null, 'The site analysis is not finished (analyzing)'],
  ])(
    'says why there is no plan when the only run is %s (%s)',
    async (status, errorMessage, text) => {
      mockFindLatestCompleteRun.mockResolvedValue(null);
      const { db } = await import('../db');
      (db.select as any).mockReturnValueOnce(chain([run({ status, errorMessage })]));

      const res = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);

      expect(res.status).toBe(404);
      expect(res.body.error.message).toContain(text);
      expect(res.body.error.message).not.toMatch(/Failed query|Run one/);
    },
  );

  it('rejects an id that is not a UUID before touching the database', async () => {
    const res = await request(await app()).get('/api/v1/domains/not-a-uuid/fix-plan');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ID');
    expect(mockGetDomain).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/site-analyses/:id/fix-plan', () => {
  it('returns the plan for that specific run', async () => {
    const { db } = await import('../db');
    (db.select as any).mockReturnValueOnce(chain([run({ failedPages: 1 })]));

    const res = await request(await app()).get(`/api/v1/site-analyses/${RUN_ID}/fix-plan`);

    expect(res.status).toBe(200);
    expect(res.body.data.failedPages).toBe(1);
    expect(res.body.data.siteAnalysisId).toBe(RUN_ID);
    expect(res.body.data.domainId).toBe(DOMAIN_ID);
  });

  it('gives the status, and the reason when the site was not scanned', async () => {
    const { db } = await import('../db');
    mockLoadFixPlanForRun.mockResolvedValue({ actions: [], generatedAt: '2026-09-03T09:00:00Z' });
    const get = async (over: Record<string, unknown>) => {
      (db.select as any).mockReturnValueOnce(chain([run(over)]));
      const res = await request(await app()).get(`/api/v1/site-analyses/${RUN_ID}/fix-plan`);
      return res.body.data;
    };

    expect(await get({ status: 'complete' })).toMatchObject({ status: 'complete', error: null });
    expect(await get({ status: 'failed', errorMessage: ROBOTS_BLOCKED_MESSAGE })).toMatchObject({
      status: 'failed',
      error: ROBOTS_BLOCKED_MESSAGE,
    });
    expect(await get({ status: 'failed', errorMessage: NO_PAGE_SCANNED_MESSAGE })).toMatchObject({
      status: 'failed',
      error: NO_PAGE_SCANNED_MESSAGE,
    });
    // Any other failure text can hold internal detail, so it stays inside.
    expect(
      await get({ status: 'failed', errorMessage: 'Failed query: insert into "x"' }),
    ).toMatchObject({ status: 'failed', error: null });
  });

  it("404s on another user's run", async () => {
    const { db } = await import('../db');
    (db.select as any).mockReturnValueOnce(chain([run({ userId: 'someone-else' })]));

    const res = await request(await app()).get(`/api/v1/site-analyses/${RUN_ID}/fix-plan`);

    expect(res.status).toBe(404);
    expect(mockLoadFixPlanForRun).not.toHaveBeenCalled();
  });

  it('404s on a run id that does not exist', async () => {
    const { db } = await import('../db');
    (db.select as any).mockReturnValueOnce(chain([]));

    const res = await request(await app()).get(`/api/v1/site-analyses/${OTHER_ID}/fix-plan`);

    expect(res.status).toBe(404);
  });
});

describe('mounting', () => {
  /**
   * These handlers carry no auth of their own beyond requireScope - they take
   * the credential check, the rate limiter and usage logging from where they
   * are mounted. Mounted above `router.use(apiKeyAuth)` they would serve
   * site-wide data to anyone, and requireScope would 401 rather than the
   * request being rejected at the door. Asserting on source order is coarse,
   * but the alternative is importing apiV1.ts, which boots the analysis
   * worker's import graph.
   */
  it('mounts the site-scoped routes behind apiKeyAuth and the rate limiter', () => {
    const src = readFileSync('server/routes/apiV1.ts', 'utf8');
    const auth = src.indexOf('router.use(apiKeyAuth)');
    const limiter = src.indexOf('router.use(apiRateLimiter)');
    const mount = src.indexOf('router.use(apiV1DomainsRouter)');

    expect(mount, 'apiV1Domains router is not mounted in apiV1.ts').toBeGreaterThan(-1);
    expect(mount).toBeGreaterThan(auth);
    expect(mount).toBeGreaterThan(limiter);
  });
});

describe('GET /api/v1/domains', () => {
  it("lists the key owner's domains", async () => {
    const res = await request(await app()).get('/api/v1/domains');

    expect(res.status).toBe(200);
    expect(res.body.data.domains).toHaveLength(1);
    expect(res.body.data.domains[0]).toMatchObject({
      id: DOMAIN_ID,
      hostname: 'example.com',
      verificationStatus: 'verified',
    });
  });

  it('gives each domain its client, or null, from one batched read', async () => {
    const second = domain({ id: OTHER_ID, hostname: 'other.com' });
    mockListDomains.mockResolvedValue([domain(), second]);
    mockClientOfDomains.mockResolvedValue(new Map([[DOMAIN_ID, { id: 'client-1', name: 'Acme' }]]));

    const res = await request(await app()).get('/api/v1/domains');

    expect(res.body.data.domains.map((d: any) => d.client)).toEqual([
      { id: 'client-1', name: 'Acme' },
      null,
    ]);
    expect(mockClientOfDomains).toHaveBeenCalledTimes(1);
    // The owner of the account, and every listed id in one call.
    expect(mockClientOfDomains).toHaveBeenCalledWith('user-1', [DOMAIN_ID, OTHER_ID]);
  });

  it('never exposes the verification token', async () => {
    const res = await request(await app()).get('/api/v1/domains');

    // It is the secret that proves ownership of the hostname; a listing that
    // leaked it would let any key holder claim the domain elsewhere.
    expect(JSON.stringify(res.body)).not.toContain('REDACTED-token');
  });
});

describe('a key of a team member', () => {
  beforeEach(() => {
    teamOwnerId = 'owner-1';
    credentialKind = undefined;
    currentScopes = ['domain:read', 'domain:write', 'site:analyze'];
    mockGetDomain.mockResolvedValue(domain({ userId: 'owner-1' }));
    mockCanStartSiteAnalysis.mockResolvedValue({ allowed: true });
    mockStartDiscovery.mockResolvedValue({ siteAnalysisId: RUN_ID });
  });

  it("lists the owner's sites", async () => {
    const res = await request(await app()).get('/api/v1/domains');

    expect(res.status).toBe(200);
    expect(mockListDomains).toHaveBeenCalledWith('owner-1');
  });

  it('starts a site analysis on the owner id and counts the weekly cap on the owner', async () => {
    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(202);
    expect(mockStartDiscovery).toHaveBeenCalledWith('owner-1', DOMAIN_ID, expect.anything());
    expect(mockCanStartSiteAnalysis).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'owner-1', plan: 'pro' }),
    );
  });

  it('names the weekly limit in the answer only in the cloud', async () => {
    const note = async () =>
      (
        await request(await app())
          .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
          .send({})
      ).body.data.note;
    const poll =
      ' Poll GET /site-analyses/:id/fix-plan, or subscribe to the finding.regressed webhook.';
    expect(await note()).toBe(
      `A site analysis uses no credits. Each site gets one analysis a week, from the dashboard or from an agent.${poll}`,
    );
    vi.stubEnv('SELF_HOSTED', '1');
    const own = await note();
    vi.stubEnv('SELF_HOSTED', undefined);
    expect(own).toBe(`There is no limit on the number of analyses.${poll}`);
  });

  it('adds a site to the owner, on the plan and the trial of the owner', async () => {
    mockEnsure.mockResolvedValue({ ok: true, created: true, domain: domain() });

    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'example.com' });

    expect(res.status).toBe(201);
    expect(mockEnsure).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'owner-1',
        plan: 'pro',
        trialEndsAt: OWNER_TRIAL_END,
      }),
    );
    expect(mockRefreshAfterAdd).toHaveBeenCalledWith('owner-1');
  });

  describe('bound to one site', () => {
    beforeEach(() => {
      boundDomainId = DOMAIN_ID;
    });

    it('reads the owner site it is bound to', async () => {
      mockListDomains.mockResolvedValue([domain({ userId: 'owner-1' })]);

      const list = await request(await app()).get('/api/v1/domains');
      expect(list.status).toBe(200);
      expect(list.body.data.domains.map((d: any) => d.id)).toEqual([DOMAIN_ID]);

      const plan = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);
      expect(plan.status).toBe(200);
    });

    it('is refused on a site of another owner, as for any bound key', async () => {
      mockGetDomain.mockResolvedValue(domain({ userId: 'someone-else' }));
      mockListDomains.mockResolvedValue([domain({ userId: 'someone-else' })]);

      const list = await request(await app()).get('/api/v1/domains');
      expect(list.body.data.domains).toEqual([]);

      const plan = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);
      expect(plan.status).toBe(404);
      expect(mockLoadFixPlanForRun).not.toHaveBeenCalled();
    });
  });

  it('answers 404 for a site of the member row', async () => {
    mockGetDomain.mockResolvedValue(domain({ userId: 'member-1' }));
    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(404);
    expect(mockStartDiscovery).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/domains/:id/site-analyses', () => {
  beforeEach(() => {
    credentialKind = undefined;
    currentScopes = ['domain:read', 'site:analyze'];
    mockCanStartSiteAnalysis.mockResolvedValue({ allowed: true });
    mockIsApiCreditOverLimit.mockResolvedValue({
      overLimit: false,
      usage: { used: 3, limit: 500 },
    });
    mockStartDiscovery.mockResolvedValue({ siteAnalysisId: RUN_ID });
  });

  // A site analysis uses the weekly limit, not credits, the same as a
  // dashboard run. A key with no credits left still starts one.
  it('starts a run when no credits are left', async () => {
    mockIsApiCreditOverLimit.mockResolvedValue({
      overLimit: true,
      usage: { used: 2000, limit: 2000 },
    });

    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(202);
    expect(res.body.data.note).toMatch(/uses no credits/);
    expect(mockStartDiscovery).toHaveBeenCalled();
  });

  // 3c: a paused site (plan limit) starts no paid analysis, whatever the caller.
  it('refuses a paused site with 409 SITE_PAUSED', async () => {
    mockGetDomain.mockResolvedValue(domain({ pausedAt: new Date() }));

    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SITE_PAUSED');
    expect(res.body.error.message).toBe(
      'This site is paused. Your plan has fewer sites than your account. Pick the sites to keep on the Sites page.',
    );
    expect(mockCanStartSiteAnalysis).not.toHaveBeenCalled();
    expect(mockStartDiscovery).not.toHaveBeenCalled();
  });

  it('refuses a second run in the same week with 429, and says when the next one can start', async () => {
    mockCanStartSiteAnalysis.mockResolvedValue({
      allowed: false,
      reason: 'weekly_cap_reached',
      nextAvailable: new Date('2027-01-05T10:00:00Z'),
    });

    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('SITE_ANALYSIS_LIMIT');
    expect(res.body.error.message).toBe(
      'This site already had its scan of the week. The next one can start at 2027-01-05T10:00:00.000Z.',
    );
    expect(mockStartDiscovery).not.toHaveBeenCalled();
  });

  // A site analysis uses no credits but uses the week's run, so a small
  // default would block the full run for 7 days. With no maxPages the run
  // gets the plan cap (applyAutoCuration), the same as the dashboard.
  it('gives an OAuth-connected app the plan cap unless it asks for fewer pages', async () => {
    credentialKind = 'oauth';

    await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});
    expect(mockStartDiscovery).toHaveBeenLastCalledWith(
      'user-1',
      DOMAIN_ID,
      expect.objectContaining({ apiKeyId: undefined, autoCuration: { mode: 'auto' } }),
    );

    await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({ curation: { mode: 'auto', maxPages: 200 } });
    expect(mockStartDiscovery).toHaveBeenLastCalledWith(
      'user-1',
      DOMAIN_ID,
      expect.objectContaining({ autoCuration: { mode: 'auto', maxPages: 200 } }),
    );
  });

  it('accepts maxPages up to the largest plan cap and refuses more', async () => {
    const ok = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({ curation: { mode: 'auto', maxPages: 5000 } });
    expect(ok.status).toBeLessThan(400);

    const tooMany = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({ curation: { mode: 'auto', maxPages: 5001 } });
    expect(tooMany.status).toBe(400);
  });

  // Security audit run-3: the weekly gate read and the run insert were
  // separate steps, so a parallel burst saw no run and started one each.
  it('starts one run for a parallel burst on the weekly plan', async () => {
    let runs = 0;
    const tick = () => new Promise((r) => setTimeout(r, 10));
    mockCanStartSiteAnalysis.mockImplementation(async () => {
      await tick();
      return runs === 0 ? { allowed: true } : { allowed: false, reason: 'weekly_cap_reached' };
    });
    mockStartDiscovery.mockImplementation(async () => {
      await tick();
      runs++;
      return { siteAnalysisId: RUN_ID };
    });

    const server = await app();
    const statuses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(server).post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`).send({}),
      ),
    ).then((all) => all.map((r) => r.status).sort());

    expect(statuses).toEqual([202, 429, 429, 429, 429]);
    expect(runs).toBe(1);
  });

  it('starts a run an agent can leave unattended', async () => {
    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({ siteAnalysisId: RUN_ID, status: 'discovering' });
    // Nobody is going to curate this one, so it has to curate itself.
    expect(mockStartDiscovery).toHaveBeenCalledWith(
      'user-1',
      DOMAIN_ID,
      expect.objectContaining({ apiKeyId: 'key-1', autoCuration: { mode: 'auto' } }),
    );
  });

  it('passes the caller filters through to curation', async () => {
    await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({ curation: { mode: 'auto', maxPages: 25, exclude: ['*/staging/*'] } });

    expect(mockStartDiscovery).toHaveBeenCalledWith(
      'user-1',
      DOMAIN_ID,
      expect.objectContaining({
        autoCuration: { mode: 'auto', maxPages: 25, exclude: ['*/staging/*'] },
      }),
    );
  });

  it('refuses a key that was not granted site analysis', async () => {
    currentScopes = ['domain:read'];

    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(403);
    expect(mockStartDiscovery).not.toHaveBeenCalled();
  });

  it("does not confirm that someone else's domain exists", async () => {
    mockGetDomain.mockResolvedValue(domain({ userId: 'someone-else' }));

    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(404);
    expect(mockStartDiscovery).not.toHaveBeenCalled();
  });

  it('asks a free plan to upgrade rather than starting', async () => {
    mockCanStartSiteAnalysis.mockResolvedValue({
      allowed: false,
      reason: 'plan_does_not_include_site_analysis',
    });

    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(429);
    expect(res.body.error.message).toMatch(/pro|upgrade/i);
    expect(mockStartDiscovery).not.toHaveBeenCalled();
  });

  it('rejects a malformed domain id before touching anything', async () => {
    const res = await request(await app())
      .post('/api/v1/domains/not-a-uuid/site-analyses')
      .send({});

    expect(res.status).toBe(400);
    expect(mockGetDomain).not.toHaveBeenCalled();
  });

  it('rejects a curation mode it does not implement', async () => {
    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({ curation: { mode: 'manual' } });

    expect(res.status).toBe(400);
    expect(mockStartDiscovery).not.toHaveBeenCalled();
  });
});

// ── One-site credentials ──────────────────────────────────────────────────

describe('one-site credentials', () => {
  const sibling = () =>
    domain({ id: OTHER_ID, hostname: 'other.com', displayName: 'Other', userId: 'user-1' });

  beforeEach(() => {
    currentScopes = ['domain:read', 'site:analyze'];
    boundDomainId = DOMAIN_ID;
    // Both domains belong to the same account, which is the case that matters.
    mockGetDomain.mockImplementation(async (id: string) =>
      id === DOMAIN_ID ? domain() : id === OTHER_ID ? sibling() : null,
    );
    mockListDomains.mockResolvedValue([domain(), sibling()]);
    mockCanStartSiteAnalysis.mockResolvedValue({ allowed: true });
    mockIsApiCreditOverLimit.mockResolvedValue({
      overLimit: false,
      usage: { used: 0, limit: 500 },
    });
    mockStartDiscovery.mockResolvedValue({ siteAnalysisId: RUN_ID });
  });

  it('lists only the bound domain', async () => {
    const res = await request(await app()).get('/api/v1/domains');

    expect(res.status).toBe(200);
    expect(res.body.data.domains.map((d: any) => d.id)).toEqual([DOMAIN_ID]);
  });

  it('lists nothing when the bound domain is gone', async () => {
    mockGetDomain.mockResolvedValue(null);

    const res = await request(await app()).get('/api/v1/domains');

    expect(res.status).toBe(200);
    expect(res.body.data.domains).toEqual([]);
  });

  it("hides a sibling domain's fix plan", async () => {
    const res = await request(await app()).get(`/api/v1/domains/${OTHER_ID}/fix-plan`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(mockFindLatestCompleteRun).not.toHaveBeenCalled();
    expect(mockLoadFixPlanForRun).not.toHaveBeenCalled();
  });

  it('serves the bound domain its own fix plan', async () => {
    const res = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);

    expect(res.status).toBe(200);
    expect(res.body.data.domainId).toBe(DOMAIN_ID);
  });

  it('will not start a run on a sibling domain', async () => {
    const res = await request(await app())
      .post(`/api/v1/domains/${OTHER_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(404);
    expect(mockStartDiscovery).not.toHaveBeenCalled();
    expect(mockIsApiCreditOverLimit).not.toHaveBeenCalled();
  });

  it('starts a run on the bound domain', async () => {
    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(202);
    expect(mockStartDiscovery).toHaveBeenCalledTimes(1);
  });

  it("hides a sibling domain's site analysis", async () => {
    const { db } = await import('../db');
    (db.select as any).mockReturnValueOnce(chain([run({ domainId: OTHER_ID })]));

    const res = await request(await app()).get(`/api/v1/site-analyses/${RUN_ID}/fix-plan`);

    expect(res.status).toBe(404);
    expect(mockLoadFixPlanForRun).not.toHaveBeenCalled();
  });

  it('serves the bound domain its own site analysis', async () => {
    const { db } = await import('../db');
    (db.select as any).mockReturnValueOnce(chain([run()]));

    const res = await request(await app()).get(`/api/v1/site-analyses/${RUN_ID}/fix-plan`);

    expect(res.status).toBe(200);
    expect(res.body.data.domainId).toBe(DOMAIN_ID);
  });

  it('refuses every domain route once the bound domain is gone', async () => {
    mockGetDomain.mockResolvedValue(null);

    const res = await request(await app()).get(`/api/v1/domains/${DOMAIN_ID}/fix-plan`);

    expect(res.status).toBe(404);
  });

  it('refuses the site analysis of a bound domain that was archived', async () => {
    const { db } = await import('../db');
    mockGetDomain.mockResolvedValue(null);
    (db.select as any).mockReturnValueOnce(chain([run()]));

    const res = await request(await app()).get(`/api/v1/site-analyses/${RUN_ID}/fix-plan`);

    expect(res.status).toBe(404);
    expect(mockLoadFixPlanForRun).not.toHaveBeenCalled();
  });
});

describe('one-site refusals look like a missing id', () => {
  const OTHER_ID = '33333333-3333-4333-8333-333333333333';
  const sameAnswer = (res: { status: number; body: any }) => ({
    status: res.status,
    body: { ...res.body, meta: undefined },
  });

  beforeEach(() => {
    currentScopes = ['domain:read', 'site:analyze'];
    mockCanStartSiteAnalysis.mockResolvedValue({ allowed: true });
    mockIsApiCreditOverLimit.mockResolvedValue({
      overLimit: false,
      usage: { used: 0, limit: 500 },
    });
    mockStartDiscovery.mockResolvedValue({ siteAnalysisId: RUN_ID });
  });

  /** An ordinary key against a missing id, then a bound key against a sibling. */
  async function compare(
    missing: () => void,
    sibling: () => void,
    send: (a: express.Express) => Promise<{ status: number; body: any }>,
  ) {
    boundDomainId = null;
    missing();
    const gone = await send(await app());
    boundDomainId = DOMAIN_ID;
    sibling();
    const other = await send(await app());
    expect(other.status).toBe(404);
    expect(sameAnswer(other)).toEqual(sameAnswer(gone));
  }

  const siblingDomain = () =>
    mockGetDomain.mockImplementation(async (id: string) =>
      id === DOMAIN_ID ? domain() : domain({ id: OTHER_ID, hostname: 'other.com' }),
    );

  it('GET /domains/:id/fix-plan', async () => {
    await compare(
      () => mockGetDomain.mockResolvedValue(null),
      siblingDomain,
      (a) => request(a).get(`/api/v1/domains/${OTHER_ID}/fix-plan`),
    );
  });

  it('POST /domains/:id/site-analyses', async () => {
    await compare(
      () => mockGetDomain.mockResolvedValue(null),
      siblingDomain,
      (a) => request(a).post(`/api/v1/domains/${OTHER_ID}/site-analyses`).send({}),
    );
  });

  it('GET /site-analyses/:id/fix-plan', async () => {
    const { db } = await import('../db');
    await compare(
      () => (db.select as any).mockReturnValueOnce(chain([])),
      () => {
        siblingDomain();
        (db.select as any).mockReturnValueOnce(chain([run({ domainId: OTHER_ID })]));
      },
      (a) => request(a).get(`/api/v1/site-analyses/${RUN_ID}/fix-plan`),
    );
  });
});

// ── POST /domains and POST /domains/:id/verify (WordPress plugin) ─────────

const D3 = '44444444-4444-4444-8444-444444444444';

/** The same body a request id and timestamp aside, so two answers can be compared. */
const sansMeta = (body: any) => {
  const { meta: _meta, ...rest } = body;
  return rest;
};

describe('POST /api/v1/domains', () => {
  beforeEach(() => {
    currentScopes = ['domain:write'];
  });

  it('adds a site and returns its verification token', async () => {
    mockEnsure.mockResolvedValue({
      ok: true,
      created: true,
      domain: domain({ verificationToken: 'tok' }),
    });
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'example.com' });
    expect(res.status).toBe(201);
    expect(res.body.data.domain.verificationToken).toBe('tok');
    expect(res.body.data.domain.id).toBe(DOMAIN_ID);
    expect(mockEnsure).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', hostname: 'example.com' }),
    );
    expect(mockRefreshAfterAdd).toHaveBeenCalledWith('user-1');
  });

  it('returns 200 for a site already in the account', async () => {
    mockEnsure.mockResolvedValue({ ok: true, created: false, domain: domain() });
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'example.com' });
    expect(res.status).toBe(200);
    expect(mockRefreshAfterAdd).not.toHaveBeenCalled();
    // The site is verified, but a repeated add starts no Cloudflare refresh.
    expect(mockAfterVerified).not.toHaveBeenCalled();
  });

  it('still answers 201 with client null when the read of the client fails, and logs the class only', async () => {
    mockEnsure.mockResolvedValue({
      ok: true,
      created: true,
      domain: domain({ verificationToken: 'tok' }),
    });
    mockClientOfDomains.mockRejectedValue(new TypeError('secret detail of the database'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'example.com' });
    expect(res.status).toBe(201);
    expect(res.body.data.domain.client).toBeNull();
    expect(res.body.data.domain.verificationToken).toBe('tok');
    expect(JSON.stringify(log.mock.calls)).toContain('TypeError');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret detail');
    log.mockRestore();
  });

  it('says the plan is full', async () => {
    mockEnsure.mockResolvedValue({
      ok: false,
      reason: 'limit_reached',
      plan: 'free',
      limit: 1,
      trial: false,
      trialEndsAt: null,
    });
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'b.com' });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('DOMAIN_LIMIT_REACHED');
    expect(res.body.error.details).toEqual({
      plan: 'free',
      limit: 1,
      trial: false,
      trialEndsAt: null,
    });
  });

  it('says the Agency trial caps the sites and when the plan opens fully', async () => {
    mockEnsure.mockResolvedValue({
      ok: false,
      reason: 'limit_reached',
      plan: 'agency25',
      limit: 10,
      trial: true,
      trialEndsAt: new Date('2026-12-27T00:00:00.000Z'),
    });
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'b.com' });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('DOMAIN_LIMIT_REACHED');
    expect(res.body.error.message).toBe(
      'During the trial, Agency tracks up to 10 sites. All 25 open on 27 December 2026.',
    );
    expect(res.body.error.details).toEqual({
      plan: 'agency25',
      limit: 10,
      trial: true,
      trialEndsAt: '2026-12-27T00:00:00.000Z',
    });
  });

  it('names the plan by its label, not its key', async () => {
    mockEnsure.mockResolvedValue({
      ok: false,
      reason: 'limit_reached',
      plan: 'agency',
      limit: 20,
      trial: false,
      trialEndsAt: null,
    });
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'b.com' });
    expect(res.body.error.message).toContain('Your Agency 20 sites plan');
    expect(res.body.error.details).toMatchObject({ plan: 'agency' });
  });

  it('says another account holds the site', async () => {
    mockEnsure.mockResolvedValue({ ok: false, reason: 'verified_elsewhere' });
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'c.com' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VERIFIED_ELSEWHERE');
  });

  it('rejects a body with no hostname', async () => {
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({});
    expect(res.status).toBe(400);
    expect(mockEnsure).not.toHaveBeenCalled();
  });

  it('rejects a hostname that does not parse', async () => {
    mockEnsure.mockResolvedValue({ ok: false, reason: 'invalid_hostname' });
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'not a host' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('needs the domain:write scope', async () => {
    currentScopes = ['report:read'];
    const res = await request(await app())
      .post('/api/v1/domains')
      .send({ hostname: 'example.com' });
    expect(res.status).toBe(403);
    expect(mockEnsure).not.toHaveBeenCalled();
  });

  describe('with a one-site credential', () => {
    beforeEach(() => {
      boundDomainId = DOMAIN_ID;
      // The bound domain belongs to the credential's user, so the binding is live.
      mockGetDomain.mockResolvedValue(domain({ userId: 'user-1', hostname: 'example.com' }));
    });

    it('may add its own hostname', async () => {
      mockEnsure.mockResolvedValue({ ok: true, created: false, domain: domain() });
      const res = await request(await app())
        .post('/api/v1/domains')
        .send({ hostname: 'www.Example.com' });
      expect(res.status).toBe(200);
      expect(mockEnsure).toHaveBeenCalled();
    });

    it('cannot add another hostname', async () => {
      const res = await request(await app())
        .post('/api/v1/domains')
        .send({ hostname: 'other.com' });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(mockEnsure).not.toHaveBeenCalled();
    });

    it('cannot add anything when its domain is gone', async () => {
      mockGetDomain.mockResolvedValue(null);
      const res = await request(await app())
        .post('/api/v1/domains')
        .send({ hostname: 'example.com' });
      expect(res.status).toBe(404);
      expect(mockEnsure).not.toHaveBeenCalled();
    });
  });
});

describe('POST /api/v1/domains/:id/verify', () => {
  beforeEach(() => {
    currentScopes = ['domain:write'];
  });

  const verify = async (server: any, id = DOMAIN_ID, body: any = { method: 'meta' }) =>
    request(server).post(`/api/v1/domains/${id}/verify`).send(body);

  it('checks the meta tag and reports the result', async () => {
    mockGetDomain.mockResolvedValue(domain({ verificationStatus: 'pending' }));
    mockRunVerification.mockResolvedValue({ status: 'failed', detail: 'purge your page cache' });
    const res = await verify(await app());
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ verified: false, detail: 'purge your page cache' });
    expect(mockAfterVerified).not.toHaveBeenCalled();
    expect(mockRunVerification).toHaveBeenCalledWith(
      expect.objectContaining({ id: DOMAIN_ID }),
      'meta',
    );
  });

  it('keeps the method wordpress for a plugin site that lost its verification', async () => {
    mockGetDomain.mockResolvedValue(
      domain({ verificationStatus: 'failed', verificationMethod: 'wordpress' }),
    );
    mockRunVerification.mockResolvedValue({ status: 'verified', detail: 'Meta tag found.' });
    const res = await verify(await app());
    expect(res.body.data).toEqual({ verified: true, detail: 'Meta tag found.' });
    expect(mockRunVerification).toHaveBeenCalledWith(
      expect.objectContaining({ id: DOMAIN_ID }),
      'wordpress',
    );
  });

  it('does not re-check a site that is already verified', async () => {
    mockRunVerification.mockResolvedValue({ status: 'failed', detail: 'cached page' });
    const res = await verify(await app());
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ verified: true, detail: 'example.com is already verified.' });
    expect(mockRunVerification).not.toHaveBeenCalled();
  });

  it('reports a verified site', async () => {
    mockGetDomain.mockResolvedValue(domain({ verificationStatus: 'pending' }));
    mockRunVerification.mockResolvedValue({ status: 'verified', detail: 'Meta tag found.' });
    const res = await verify(await app());
    expect(res.body.data).toEqual({ verified: true, detail: 'Meta tag found.' });
    expect(mockAfterVerified).toHaveBeenCalledExactlyOnceWith('user-1');
  });

  it('only accepts the meta method', async () => {
    const res = await verify(await app(), DOMAIN_ID, { method: 'dns' });
    expect(res.status).toBe(400);
    expect(mockRunVerification).not.toHaveBeenCalled();
  });

  it('rejects an id that is not a UUID', async () => {
    const res = await verify(await app(), 'nope');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ID');
  });

  it("answers 404 for another user's domain", async () => {
    mockGetDomain.mockResolvedValue(domain({ userId: 'someone-else' }));
    const res = await verify(await app());
    expect(res.status).toBe(404);
    expect(mockRunVerification).not.toHaveBeenCalled();
  });

  it('needs the domain:write scope', async () => {
    currentScopes = ['domain:read'];
    const res = await verify(await app());
    expect(res.status).toBe(403);
    expect(mockRunVerification).not.toHaveBeenCalled();
  });

  it('stops after 10 checks in an hour', async () => {
    mockGetDomain.mockResolvedValue(domain({ id: D3, verificationStatus: 'pending' }));
    mockRunVerification.mockResolvedValue({ status: 'failed', detail: 'x' });
    const server = await app();
    for (let i = 0; i < 10; i++) {
      const ok = await verify(server, D3);
      expect(ok.status).toBe(200);
    }
    const res = await verify(server, D3);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBe(String(res.body.error.details.retryAfterSeconds));
    expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
  });

  describe('with a one-site credential', () => {
    beforeEach(() => {
      boundDomainId = DOMAIN_ID;
      // userId matches the credential's user, so the binding is live and the
      // refusals below come from the binding check, not from a vanished domain.
      mockGetDomain.mockImplementation(async (id: string) =>
        id === DOMAIN_ID ? domain({ userId: 'user-1' }) : null,
      );
    });

    it('verifies its own domain', async () => {
      mockRunVerification.mockResolvedValue({ status: 'verified', detail: 'ok' });
      const res = await verify(await app());
      expect(res.status).toBe(200);
      expect(res.body.data.verified).toBe(true);
    });

    it("cannot verify another of the account's domains", async () => {
      // OTHER_ID exists and belongs to the same user; only the binding stops it.
      mockGetDomain.mockImplementation(async (id: string) =>
        domain({ id, userId: 'user-1', hostname: id === DOMAIN_ID ? 'example.com' : 'other.com' }),
      );
      const res = await verify(await app(), OTHER_ID);
      expect(res.status).toBe(404);
      expect(mockRunVerification).not.toHaveBeenCalled();
    });

    it('answers another domain exactly like a missing one', async () => {
      mockGetDomain.mockImplementation(async (id: string) =>
        id === DOMAIN_ID || id === OTHER_ID ? domain({ id, userId: 'user-1' }) : null,
      );
      const refused = await verify(await app(), OTHER_ID);

      boundDomainId = null;
      mockGetDomain.mockResolvedValue(null);
      const missing = await verify(await app(), D3.replace('4444', '5555'));

      expect(refused.status).toBe(missing.status);
      expect(sansMeta(refused.body)).toEqual(sansMeta(missing.body));
      expect(refused.status).toBe(404);
    });
  });
});

describe('verify limiter ordering', () => {
  beforeEach(() => {
    currentScopes = ['domain:write'];
  });

  it('does not count requests with a malformed id', async () => {
    mockRunVerification.mockResolvedValue({ status: 'failed', detail: 'x' });
    const server = await app();
    for (let i = 0; i < 12; i++) {
      const bad = await request(server)
        .post('/api/v1/domains/nope/verify')
        .send({ method: 'meta' });
      expect(bad.status).toBe(400);
    }
    // Same malformed id, still 400 and never 429.
    const again = await request(server)
      .post('/api/v1/domains/nope/verify')
      .send({ method: 'meta' });
    expect(again.status).toBe(400);
  });
});

describe('POST /api/v1/domains/:id/live-check', () => {
  const HASH = 'a'.repeat(64);
  const L1 = '66666666-6666-4666-8666-666666666661';
  const L2 = '66666666-6666-4666-8666-666666666662';
  const live = async (
    server: any,
    id = DOMAIN_ID,
    body: any = { path: '/llms.txt', sha256: HASH },
  ) => request(server).post(`/api/v1/domains/${id}/live-check`).send(body);

  beforeEach(() => {
    currentScopes = ['domain:read'];
    mockLiveCheck.mockResolvedValue({
      status: 200,
      match: true,
      cache: { age: 5, cfCacheStatus: 'HIT' },
    });
  });

  it('answers with the live check result for the verified domain', async () => {
    const res = await live(await app());
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      status: 200,
      match: true,
      cache: { age: 5, cfCacheStatus: 'HIT' },
    });
    expect(mockLiveCheck).toHaveBeenCalledWith('https://example.com', '/llms.txt', HASH);
  });

  it('refuses a path that leaves the site, without fetching', async () => {
    for (const path of ['//evil.com/x', 'https://evil.com/', '/a\nb', '/' + 'a'.repeat(2048)]) {
      const res = await live(await app(), DOMAIN_ID, { path, sha256: HASH });
      expect(res.status).toBe(400);
    }
    expect(mockLiveCheck).not.toHaveBeenCalled();
  });

  it('refuses a bad hash and a missing body', async () => {
    expect((await live(await app(), DOMAIN_ID, { path: '/a', sha256: 'XYZ' })).status).toBe(400);
    expect((await live(await app(), DOMAIN_ID, {})).status).toBe(400);
    expect(mockLiveCheck).not.toHaveBeenCalled();
  });

  it('rejects an id that is not a UUID', async () => {
    const res = await live(await app(), 'nope');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ID');
  });

  it('needs the domain:read scope', async () => {
    currentScopes = ['analyze'];
    expect((await live(await app())).status).toBe(403);
    expect(mockLiveCheck).not.toHaveBeenCalled();
  });

  it("answers 404 for another user's domain", async () => {
    mockGetDomain.mockResolvedValue(domain({ userId: 'someone-else' }));
    const res = await live(await app());
    expect(res.status).toBe(404);
    expect(mockLiveCheck).not.toHaveBeenCalled();
  });

  it('answers 409 NOT_VERIFIED for a domain that is not verified', async () => {
    mockGetDomain.mockResolvedValue(domain({ verificationStatus: 'pending' }));
    const res = await live(await app());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_VERIFIED');
    expect(res.body.error.message).toBe('Verify this site first.');
    expect(mockLiveCheck).not.toHaveBeenCalled();
  });

  it('answers 200 "not live" when the fetch fails, without the error text', async () => {
    mockLiveCheck.mockRejectedValue(new Error('Unsafe URL: resolves to 10.0.0.1'));
    const res = await live(await app());
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      status: null,
      match: false,
      cache: { age: null, cfCacheStatus: null },
    });
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.1');
  });

  it('stops after 30 checks in an hour, and malformed requests do not count', async () => {
    const server = await app();
    for (let i = 0; i < 40; i++) await live(server, L1, { path: '//x', sha256: HASH });
    for (let i = 0; i < 30; i++) expect((await live(server, L1)).status).toBe(200);
    const res = await live(server, L1);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBe(String(res.body.error.details.retryAfterSeconds));
    expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    // Another domain keeps its own budget.
    expect((await live(server, L2)).status).toBe(200);
  });

  describe('with a one-site credential', () => {
    beforeEach(() => {
      boundDomainId = DOMAIN_ID;
      mockGetDomain.mockImplementation(async (id: string) =>
        id === DOMAIN_ID || id === OTHER_ID ? domain({ id, userId: 'user-1' }) : null,
      );
    });

    it('checks its own domain', async () => {
      expect((await live(await app())).status).toBe(200);
    });

    it("cannot check another domain, and the refusal equals the route's own 404", async () => {
      const refused = await live(await app(), OTHER_ID);
      expect(mockLiveCheck).not.toHaveBeenCalled();

      boundDomainId = null;
      mockGetDomain.mockResolvedValue(null);
      const missing = await live(await app(), L2.replace('6666', '7777'));

      expect(refused.status).toBe(404);
      expect(sansMeta(refused.body)).toEqual(sansMeta(missing.body));
    });

    it('is refused when the bound domain belongs to another user', async () => {
      mockGetDomain.mockResolvedValue(domain({ userId: 'someone-else' }));
      const res = await live(await app());
      expect(res.status).toBe(404);
      expect(mockLiveCheck).not.toHaveBeenCalled();
    });
  });
});
