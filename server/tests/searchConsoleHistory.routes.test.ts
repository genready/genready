import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/**
 * GET /api/domains/:id/search-console/daily and .../fixes/:findingId.
 * The database is the in-memory fake. Google is mocked: no test calls it.
 */

const h = vi.hoisted(() => ({
  queryAnalytics: vi.fn(),
  withAccessToken: vi.fn(),
  pageFilterWithAi: true,
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('./helpers/fakeDrizzle')).fakeDb.db }));

vi.mock('../auth', () => ({
  authenticateToken: (req: any, res: any, next: any) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).json({ message: 'No authentication token provided' });
    withOwnerAccount(req, { id, plan: req.headers['x-test-plan'] ?? 'pro' });
    next();
  },
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../services/searchConsole/googleClient', async () => {
  const actual = await vi.importActual<typeof import('../services/searchConsole/googleClient')>(
    '../services/searchConsole/googleClient',
  );
  return {
    ...actual,
    queryAnalytics: h.queryAnalytics,
    // The probe result, with a switch for the branch where Google cannot filter AI by page.
    GSC_CAPABILITIES: {
      ...actual.GSC_CAPABILITIES,
      get pageFilterWithAi() {
        return h.pageFilterWithAi;
      },
    },
  };
});
vi.mock('../services/searchConsole/connections', async () => {
  const actual = await vi.importActual<typeof import('../services/searchConsole/connections')>(
    '../services/searchConsole/connections',
  );
  return { ...actual, withAccessToken: h.withAccessToken };
});
vi.mock('../services/analyticsService', () => ({ trackEvent: vi.fn() }));
vi.mock('../services/domainService', () => ({
  ensureDomainForUser: vi.fn(),
  listDomainsForUser: vi.fn(),
  listLatestSiteRunsForUser: vi.fn(),
  attachLatestScores: vi.fn(),
  getDomain: vi.fn(),
  archiveDomain: vi.fn(),
  runVerification: vi.fn(),
  updateDomainClientName: vi.fn(),
  getOwnedSiteAnalysis: vi.fn(),
}));

import { fakeDb } from './helpers/fakeDrizzle';
import { domains } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import {
  searchConsoleConnections as connections,
  searchConsoleProperties as properties,
  searchConsoleDomainLinks as links,
  searchConsoleDaily as daily,
} from '@shared/schemas/searchConsole';
import { clearFixImpactCache } from '../services/searchConsole/history';
import searchConsoleRouter from '../routes/searchConsole';
import { withOwnerAccount } from './helpers/fakeAccount';
import domainsRouter from '../routes/domains';

const ENV = {
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  SEARCH_CONSOLE_TOKEN_KEY: 'a'.repeat(64),
  SEARCH_CONSOLE_ENABLED: '1',
  PUBLIC_APP_URL: 'https://app.test',
};

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  // The same order as server/routes.ts: the domains router first.
  app.use(domainsRouter);
  app.use(searchConsoleRouter);
  return app;
}

let user: string;
let domainId: string;
let propertyId: string;

function seedLinked(over: { userId?: string; archivedAt?: Date | null; filtered?: boolean } = {}) {
  const owner = over.userId ?? user;
  const d = fakeDb.seed(domains, {
    userId: owner,
    hostname: 'example.com',
    archivedAt: over.archivedAt ?? null,
  });
  const c = fakeDb.seed(connections, { userId: owner, status: 'active' });
  const p = fakeDb.seed(properties, {
    connectionId: c.id,
    userId: owner,
    siteUrl: 'sc-domain:example.com',
    permissionLevel: 'siteOwner',
  });
  // A link whose first 16-month load ran (the site before/after needs it) and that synced today.
  fakeDb.seed(links, {
    domainId: d.id,
    propertyId: p.id,
    filtered: over.filtered ?? false,
    historyLoadedAt: new Date('2026-06-01T00:00:00Z'),
    lastSyncedAt: new Date(),
  });
  domainId = d.id as string;
  propertyId = p.id as string;
  return domainId;
}

function seedFinding(over: Record<string, unknown> = {}) {
  return fakeDb.seed(findings, {
    userId: user,
    ownerKey: `domain:${domainId}`,
    fingerprint: randomUUID(),
    ruleId: 'rule-a',
    status: 'verified',
    scopeLevel: 'site',
    primaryUrl: null,
    lastVerifiedAt: new Date(Date.now() - 20 * 86_400_000),
    ...over,
  });
}

const getDaily = (id: string, query = '', asUser: string | null = user, plan?: string) => {
  let req = request(makeApp()).get(`/api/domains/${id}/search-console/daily${query}`);
  if (asUser) req = req.set('x-test-user', asUser);
  if (plan) req = req.set('x-test-plan', plan);
  return req;
};

const getFix = (id: string, findingId: string, asUser: string | null = user, plan?: string) => {
  let req = request(makeApp()).get(`/api/domains/${id}/search-console/fixes/${findingId}`);
  if (asUser) req = req.set('x-test-user', asUser);
  if (plan) req = req.set('x-test-plan', plan);
  return req;
};

beforeEach(() => {
  Object.assign(process.env, ENV);
  fakeDb.reset();
  clearFixImpactCache();
  user = randomUUID();
  h.pageFilterWithAi = true;
  h.queryAnalytics.mockReset().mockResolvedValue([]);
  h.withAccessToken.mockReset().mockImplementation(async (_id: string, fn: any) => fn('token'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const k of Object.keys(ENV)) delete process.env[k];
  vi.restoreAllMocks();
});

describe('GET /api/domains/:id/search-console/daily', () => {
  it('is a 404 NOT_FOUND when Search Console is not configured, before auth', async () => {
    const id = seedLinked();
    delete process.env.GOOGLE_CLIENT_ID;
    for (const res of [await getDaily(id), await getDaily(id, '', null)]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('daily and fix routes are a 404 SEARCH_CONSOLE_DISABLED when the switch is off', async () => {
    const id = seedLinked();
    delete process.env.SEARCH_CONSOLE_ENABLED;
    const fid = '44444444-4444-4444-8444-444444444444';
    for (const res of [await getDaily(id), await getDaily(id, '', null), await getFix(id, fid)]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('SEARCH_CONSOLE_DISABLED');
    }
  });

  it('is a 401 when signed out', async () => {
    expect((await getDaily(seedLinked(), '', null)).status).toBe(401);
  });

  it('has no whole-property note for a filtered link when Google filters AI answers by page', async () => {
    const id = seedLinked({ filtered: true });
    const res = await getDaily(id, '?range=28d');
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.aiScopeWholeProperty).toBeUndefined();
  });

  it('says the AI numbers cover the whole property for a filtered link (no AI page filter)', async () => {
    h.pageFilterWithAi = false;
    const id = seedLinked({ filtered: true });
    const res = await getDaily(id, '?range=28d');
    expect(res.body.data).toMatchObject({
      status: 'ok',
      property: 'sc-domain:example.com',
      aiScopeWholeProperty: true,
    });
  });

  it('has no whole-property note for a link that is not filtered', async () => {
    const id = seedLinked();
    const res = await getDaily(id, '?range=28d');
    expect(res.body.data.aiScopeWholeProperty).toBeUndefined();
  });

  it('answers series and markers for a paid user', async () => {
    const id = seedLinked();
    const fiveDaysAgo = Date.now() - 5 * 86_400_000;
    const yesterday = new Date(fiveDaysAgo).toISOString().slice(0, 10);
    fakeDb.seed(daily, {
      domainId: id,
      propertyId,
      date: yesterday,
      scope: 'overall',
      clicks: 7,
      impressions: 70,
    });
    const f = seedFinding({ lastVerifiedAt: new Date(fiveDaysAgo) });
    const res = await getDaily(id, '?range=3m');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    // The loaded history covers the whole range: a day without a row is 0, not null.
    const series = res.body.data.series as { date: string }[];
    expect(series).toHaveLength(90);
    expect(series[89].date).toBe(new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10));
    expect(series.find((r) => r.date === yesterday)).toEqual({
      date: yesterday,
      aiClicks: 0,
      aiImpressions: 0,
      webClicks: 7,
    });
    expect(series.every((r: any) => r.aiClicks === 0 && r.aiImpressions === 0)).toBe(true);
    expect(res.body.data.markers).toHaveLength(1);
    expect(res.body.data.markers[0].fixes[0]).toEqual({
      findingId: f.id,
      ruleId: 'rule-a',
      primaryUrl: null,
    });
  });

  it('defaults the range to 28d', async () => {
    const res = await getDaily(seedLinked());
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    // A loaded history without rows: 28 covered days, each 0.
    expect(res.body.data.series).toHaveLength(28);
    expect(res.body.data.markers).toEqual([]);
  });

  it('answers status error, never 500, when the database fails', async () => {
    const id = seedLinked();
    // The ownership check does two selects and passes; the next select throws.
    const original = fakeDb.db.select.bind(fakeDb.db);
    let calls = 0;
    vi.spyOn(fakeDb.db, 'select').mockImplementation(((...args: unknown[]) => {
      if (calls++ < 2) return (original as any)(...args);
      throw new TypeError('db down');
    }) as any);
    const res = await getDaily(id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { status: 'error', series: [], markers: [] },
    });
    expect(console.error).toHaveBeenCalledWith(expect.not.stringContaining('db down'));
  });

  it('is a 400 JSON envelope for a bad range', async () => {
    const res = await getDaily(seedLinked(), '?range=5y');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('is a 403 PLAN_REQUIRED for a free user', async () => {
    const res = await getDaily(seedLinked(), '', user, 'free');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
  });

  it("is a 404 for another user's domain, even for a free user", async () => {
    const id = seedLinked({ userId: randomUUID() });
    for (const plan of ['pro', 'free']) {
      const res = await getDaily(id, '', user, plan);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('is a 404 for an id that is not a UUID', async () => {
    expect((await getDaily('not-a-uuid')).status).toBe(404);
  });
});

describe('GET /api/domains/:id/search-console/fixes/:findingId', () => {
  it('answers the fix impact for a site fix without a Google call', async () => {
    const id = seedLinked();
    const f = seedFinding();
    const res = await getFix(id, f.id as string);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({ status: 'ok', level: 'site', daysAfter: 18 });
    expect(res.body.data.before.web).toEqual({ clicks: 0, impressions: 0 });
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('answers status error, not 500, when Google fails for a page fix', async () => {
    const id = seedLinked();
    const f = seedFinding({ scopeLevel: 'page', primaryUrl: 'https://example.com/a' });
    h.queryAnalytics.mockRejectedValue(new Error('boom'));
    const res = await getFix(id, f.id as string);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('error');
  });

  it('is a 403 PLAN_REQUIRED for a free user', async () => {
    const id = seedLinked();
    const f = seedFinding();
    const res = await getFix(id, f.id as string, user, 'free');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
  });

  it('is a 404 for a finding of another domain', async () => {
    const id = seedLinked();
    const f = seedFinding({ ownerKey: `domain:${randomUUID()}` });
    const res = await getFix(id, f.id as string);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('is a 404 for a finding of another user', async () => {
    const id = seedLinked();
    const f = seedFinding({ userId: randomUUID() });
    expect((await getFix(id, f.id as string)).status).toBe(404);
  });

  it("is a 404 for another user's domain", async () => {
    const id = seedLinked({ userId: randomUUID() });
    expect((await getFix(id, randomUUID())).status).toBe(404);
  });

  it('is a 404 for ids that are not UUIDs', async () => {
    const id = seedLinked();
    expect((await getFix(id, 'nope')).status).toBe(404);
    expect((await getFix('nope', randomUUID())).status).toBe(404);
  });
});
