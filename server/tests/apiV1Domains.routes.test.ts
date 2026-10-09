import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'fs';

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
} = vi.hoisted(() => ({
  mockFindLatestCompleteRun: vi.fn(),
  mockLoadFixPlanForRun: vi.fn(),
  mockGetDomain: vi.fn(),
  mockListDomains: vi.fn(),
  mockStartDiscovery: vi.fn(),
  mockCanStartSiteAnalysis: vi.fn(),
  mockIsApiCreditOverLimit: vi.fn(),
}));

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
  };
});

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
vi.mock('../middleware/apiKeyAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../middleware/apiKeyAuth')>();
  return {
    ...actual,
    apiKeyAuth: (req: any, _res: any, next: any) => {
      req.user = { id: 'user-1', role: 'user', plan: 'pro' };
      req.apiKey = {
        id: 'key-1',
        userId: 'user-1',
        scopes: currentScopes,
        domainId: boundDomainId,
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
    (db.select as any).mockReturnValueOnce(chain([run()]));

    const res = await request(await app()).get(`/api/v1/site-analyses/${RUN_ID}/fix-plan`);

    expect(res.status).toBe(200);
    expect(res.body.data.siteAnalysisId).toBe(RUN_ID);
    expect(res.body.data.domainId).toBe(DOMAIN_ID);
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

  it('never exposes the verification token', async () => {
    const res = await request(await app()).get('/api/v1/domains');

    // It is the secret that proves ownership of the hostname; a listing that
    // leaked it would let any key holder claim the domain elsewhere.
    expect(JSON.stringify(res.body)).not.toContain('REDACTED-token');
  });
});

describe('POST /api/v1/domains/:id/site-analyses', () => {
  beforeEach(() => {
    currentScopes = ['domain:read', 'site:analyze'];
    mockCanStartSiteAnalysis.mockResolvedValue({ allowed: true });
    mockIsApiCreditOverLimit.mockResolvedValue({
      overLimit: false,
      usage: { used: 3, limit: 500 },
    });
    mockStartDiscovery.mockResolvedValue({ siteAnalysisId: RUN_ID });
  });

  // Each page uses a credit, so a key with none left gets 402 up front rather
  // than a run that discovers the site and then scans nothing.
  it('refuses with 402 when no credits are left', async () => {
    mockIsApiCreditOverLimit.mockResolvedValue({
      overLimit: true,
      usage: { used: 500, limit: 500 },
    });

    const res = await request(await app())
      .post(`/api/v1/domains/${DOMAIN_ID}/site-analyses`)
      .send({});

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('CREDITS_EXHAUSTED');
    expect(res.body.error.message).toMatch(/one credit per page/);
    expect(mockStartDiscovery).not.toHaveBeenCalled();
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
