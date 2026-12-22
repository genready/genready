import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/**
 * GET /api/domains/:id/search-console/summary. The database is the in-memory
 * fake. Google is mocked: no test calls it.
 */

const h = vi.hoisted(() => ({
  queryAnalytics: vi.fn(),
  getAccessToken: vi.fn(),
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
    withOwnerAccount(req, { id, plan: 'pro' });
    next();
  },
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../services/searchConsole/googleClient', async () => {
  const actual = await vi.importActual<typeof import('../services/searchConsole/googleClient')>(
    '../services/searchConsole/googleClient',
  );
  return { ...actual, queryAnalytics: h.queryAnalytics, getAccessToken: h.getAccessToken };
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
import {
  searchConsoleConnections as connections,
  searchConsoleProperties as properties,
  searchConsoleDomainLinks as links,
} from '@shared/schemas/searchConsole';
import { encryptSecret } from '../lib/crypto';
import { GoogleApiError } from '../services/searchConsole/googleClient';
import { clearSummaryCache, revokedMatch } from '../services/searchConsole/liveData';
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

function seedLinked(over: { userId?: string; archivedAt?: Date | null } = {}) {
  const owner = over.userId ?? user;
  const d = fakeDb.seed(domains, {
    userId: owner,
    hostname: 'example.com',
    archivedAt: over.archivedAt ?? null,
  });
  const c = fakeDb.seed(connections, {
    userId: owner,
    googleSub: `sub-${randomUUID()}`,
    googleEmail: 'owner@example.com',
    refreshTokenEnc: encryptSecret('stored-refresh', 'SEARCH_CONSOLE_TOKEN_KEY'),
    status: 'active',
  });
  const p = fakeDb.seed(properties, {
    connectionId: c.id,
    userId: owner,
    siteUrl: 'sc-domain:example.com',
    permissionLevel: 'siteOwner',
  });
  fakeDb.seed(links, { domainId: d.id, propertyId: p.id, filtered: false });
  return d.id as string;
}

const get = (id: string, asUser: string | null = user) => {
  const req = request(makeApp()).get(`/api/domains/${id}/search-console/summary`);
  return asUser ? req.set('x-test-user', asUser) : req;
};

beforeEach(() => {
  Object.assign(process.env, ENV);
  fakeDb.reset();
  clearSummaryCache();
  user = randomUUID();
  h.queryAnalytics.mockReset().mockResolvedValue([]);
  h.getAccessToken.mockReset().mockResolvedValue('access-token');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const k of Object.keys(ENV)) delete process.env[k];
  vi.restoreAllMocks();
});

describe('GET /api/domains/:id/search-console/summary', () => {
  it('is a 404 NOT_FOUND when Search Console is not configured, before auth', async () => {
    const id = seedLinked();
    delete process.env.GOOGLE_CLIENT_ID;
    for (const res of [await get(id), await get(id, null)]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('is a 404 SEARCH_CONSOLE_DISABLED when the kill switch is off, before auth', async () => {
    const id = seedLinked();
    delete process.env.SEARCH_CONSOLE_ENABLED;
    for (const res of [await get(id), await get(id, null)]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('SEARCH_CONSOLE_DISABLED');
    }
  });

  it('limits a user to 120 data requests in 15 minutes, with a JSON 429', async () => {
    const id = seedLinked();
    const app = makeApp();
    const call = (who: string) =>
      request(app).get(`/api/domains/${id}/search-console/summary`).set('x-test-user', who);
    for (let i = 0; i < 120; i++) expect((await call(user)).status).not.toBe(429);
    const limited = await call(user);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(limited.body.error.details.retryAfterSeconds).toEqual(expect.any(Number));
    // The limit is per user.
    expect((await call(randomUUID())).status).not.toBe(429);
  });

  it('is a 401 when signed out', async () => {
    const res = await get(seedLinked(), null);
    expect(res.status).toBe(401);
  });

  it('answers the summary envelope for the owner', async () => {
    const id = seedLinked();
    h.queryAnalytics.mockImplementation(async (_t: string, _s: string, q: any) =>
      q.scope === 'generativeAi' ? [{ keys: [], clicks: 4, impressions: 40 }] : [],
    );
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      status: 'ok',
      property: 'sc-domain:example.com',
      filtered: false,
      ai: { clicks: 4, impressions: 40 },
      noFindings: true,
    });
    expect(res.body.data.range.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.data.range.end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('answers no_property with a range when the domain has no link', async () => {
    const d = fakeDb.seed(domains, { userId: user, hostname: 'example.com', archivedAt: null });
    const res = await get(d.id as string);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('no_property');
    expect(res.body.data.range).toBeDefined();
  });

  describe('when the domain has no link but a revoked connection holds a matching property', () => {
    function seedRevoked(
      over: { userId?: string; siteUrl?: string; permissionLevel?: string } = {},
    ) {
      const owner = over.userId ?? user;
      const c = fakeDb.seed(connections, {
        userId: owner,
        googleSub: `sub-${randomUUID()}`,
        googleEmail: 'old@example.com',
        refreshTokenEnc: encryptSecret('old-refresh', 'SEARCH_CONSOLE_TOKEN_KEY'),
        status: 'revoked',
      });
      fakeDb.seed(properties, {
        connectionId: c.id,
        userId: owner,
        siteUrl: over.siteUrl ?? 'sc-domain:example.com',
        permissionLevel: over.permissionLevel ?? 'siteOwner',
      });
    }
    const unlinkedDomain = () =>
      fakeDb.seed(domains, { userId: user, hostname: 'blog.example.com', archivedAt: null })
        .id as string;

    it('answers revoked (Reconnect) with the property, without a Google call', async () => {
      const id = unlinkedDomain();
      seedRevoked();
      const res = await get(id);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        status: 'revoked',
        property: 'sc-domain:example.com',
      });
      expect(res.body.data.range).toBeDefined();
      expect(h.getAccessToken).not.toHaveBeenCalled();
      expect(h.queryAnalytics).not.toHaveBeenCalled();
    });

    it('an active link wins over a revoked match', async () => {
      const id = seedLinked();
      seedRevoked();
      const res = await get(id);
      expect(res.body.data.status).toBe('ok');
    });

    it('stays no_property when the revoked property does not match the domain', async () => {
      const id = unlinkedDomain();
      seedRevoked({ siteUrl: 'sc-domain:other.com' });
      seedRevoked({ siteUrl: 'https://example.com/' }); // a URL prefix of the parent host only
      const res = await get(id);
      expect(res.body.data.status).toBe('no_property');
    });

    it('stays no_property for an unverified-user property or another user', async () => {
      const id = unlinkedDomain();
      seedRevoked({ permissionLevel: 'siteUnverifiedUser' });
      seedRevoked({ userId: randomUUID() });
      const res = await get(id);
      expect(res.body.data.status).toBe('no_property');
    });

    it('revokedMatch finds nothing for an archived domain', async () => {
      const live = unlinkedDomain();
      const archived = fakeDb.seed(domains, {
        userId: user,
        hostname: 'old.example.com',
        archivedAt: new Date(),
      });
      seedRevoked();
      expect(await revokedMatch(user, live)).toBe('sc-domain:example.com');
      expect(await revokedMatch(user, archived.id as string)).toBeNull();
    });

    it('answers no_property, never 500, when the revoked lookup fails', async () => {
      const id = unlinkedDomain();
      seedRevoked();
      // The ownership check does two selects and passes; the next select throws.
      const original = fakeDb.db.select.bind(fakeDb.db);
      let calls = 0;
      vi.spyOn(fakeDb.db, 'select').mockImplementation(((...args: unknown[]) => {
        if (calls++ < 2) return (original as any)(...args);
        throw new TypeError('db down');
      }) as any);
      const res = await get(id);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('no_property');
    });
  });

  it("is a 404 JSON envelope for another user's domain", async () => {
    const id = seedLinked({ userId: randomUUID() });
    const res = await get(id);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(h.queryAnalytics).not.toHaveBeenCalled();
  });

  it('is a 404 for an archived domain', async () => {
    const res = await get(seedLinked({ archivedAt: new Date() }));
    expect(res.status).toBe(404);
  });

  it('is a 404 for a domain that does not exist', async () => {
    const res = await get(randomUUID());
    expect(res.status).toBe(404);
  });

  it('is a 404 for an id that is not a UUID', async () => {
    const res = await get('not-a-uuid');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('answers status error, not 500, when Google fails', async () => {
    const id = seedLinked();
    h.queryAnalytics.mockRejectedValue(new GoogleApiError(500, 'boom'));
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('error');
    expect(res.body.data.range).toBeDefined();
  });

  it('answers status error, not 500, when the token refresh breaks', async () => {
    const id = seedLinked();
    h.getAccessToken.mockRejectedValue(new TypeError('unexpected'));
    const res = await get(id);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('error');
  });
});
