import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/**
 * Google Search Console connect, callback, list and disconnect.
 *
 * The database is the in-memory fake in helpers/fakeDrizzle, so the real
 * services (saveConnection, refreshProperties, autoVerify, disconnect) run
 * against real rows. Google is mocked: no test calls it.
 */

const h = vi.hoisted(() => ({
  exchangeCode: vi.fn(),
  listSites: vi.fn(),
  getAccessToken: vi.fn(),
  revokeToken: vi.fn(),
  trackEvent: vi.fn(),
  ensureDomainForUser: vi.fn(),
  loadNewHistory: vi.fn(),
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
    const owner = req.headers['x-test-owner'];
    // A team member (free plan) of `owner` (pro plan): different ids and plans.
    if (owner) withMemberAccount(req, { id, plan: 'free' }, { id: owner, plan: 'pro' });
    else withOwnerAccount(req, { id, plan: 'pro' });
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
    exchangeCode: h.exchangeCode,
    listSites: h.listSites,
    getAccessToken: h.getAccessToken,
    revokeToken: h.revokeToken,
  };
});
vi.mock('../services/analyticsService', () => ({ trackEvent: h.trackEvent }));
vi.mock('../jobs/searchConsoleSync', () => ({ loadNewHistory: h.loadNewHistory }));
vi.mock('../services/domainService', () => ({
  ensureDomainForUser: h.ensureDomainForUser,
  listDomainsForUser: vi.fn(),
  listLatestSiteRunsForUser: vi.fn(),
  attachLatestScores: vi.fn(),
  getDomain: vi.fn(),
  archiveDomain: vi.fn(),
  runVerification: vi.fn(),
  updateDomainClientName: vi.fn(),
  getOwnedSiteAnalysis: vi.fn(),
}));

import { eq } from 'drizzle-orm';
import { fakeDb } from './helpers/fakeDrizzle';
import { domains } from '@shared/schemas/domains';
import {
  searchConsoleConnections as connections,
  searchConsoleProperties as properties,
  searchConsoleDomainLinks as links,
  searchConsoleDaily as daily,
} from '@shared/schemas/searchConsole';
import { encryptSecret, decryptSecret } from '../lib/crypto';
import { GoogleApiError, GrantRevokedError } from '../services/searchConsole/googleClient';
import { refreshAfterDomainAdded, refreshProperties } from '../services/searchConsole/connections';
import searchConsoleRouter, { stateCookieValue } from '../routes/searchConsole';
import domainsRouter from '../routes/domains';
import { withMemberAccount, withOwnerAccount } from './helpers/fakeAccount';

const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const FULL_SCOPE = `openid ${GSC_SCOPE} https://www.googleapis.com/auth/userinfo.email`;
const KEY = 'a'.repeat(64);
const ENV = {
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  SEARCH_CONSOLE_TOKEN_KEY: KEY,
  SEARCH_CONSOLE_ENABLED: '1',
  PUBLIC_APP_URL: 'https://app.test',
};

fakeDb.configure({
  uniques: [
    [connections, [['userId', 'googleSub']]],
    [properties, [['connectionId', 'siteUrl']]],
    [links, [['domainId']]],
  ],
  cascades: [
    { child: properties, childKey: 'connectionId', parent: connections, parentKey: 'id' },
    { child: links, childKey: 'propertyId', parent: properties, parentKey: 'id' },
    { child: daily, childKey: 'propertyId', parent: properties, parentKey: 'id' },
    { child: links, childKey: 'domainId', parent: domains, parentKey: 'id' },
  ],
});

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(searchConsoleRouter);
  app.use(domainsRouter);
  return app;
}

let user: string;

function seedDomain(over: Record<string, unknown> = {}) {
  return fakeDb.seed(domains, {
    userId: user,
    hostname: 'example.com',
    verificationToken: 'tok',
    verificationStatus: 'unverified',
    verificationMethod: null,
    verifiedAt: null,
    lastVerificationCheck: null,
    archivedAt: null,
    ...over,
  });
}

function seedConnection(over: Record<string, unknown> = {}) {
  return fakeDb.seed(connections, {
    userId: user,
    googleSub: `sub-${randomUUID()}`,
    googleEmail: 'owner@example.com',
    refreshTokenEnc: encryptSecret('stored-refresh', 'SEARCH_CONSOLE_TOKEN_KEY'),
    status: 'active',
    lastError: null,
    ...over,
  });
}

function seedProperty(connectionId: string, over: Record<string, unknown> = {}) {
  return fakeDb.seed(properties, {
    connectionId,
    userId: user,
    siteUrl: 'sc-domain:example.com',
    permissionLevel: 'siteOwner',
    ...over,
  });
}

/** A callback request whose state matches the cookie, bound to the signed-in user. */
function callback(query: Record<string, string>, opts: { state?: string; cookie?: string } = {}) {
  const state = opts.state ?? 'good-state';
  const cookie = opts.cookie ?? stateCookieValue(state, user);
  return request(makeApp())
    .get('/api/search-console/callback')
    .query({ state, ...query })
    .set('x-test-user', user)
    .set('Cookie', `gsc_state=${cookie}`);
}

function location(res: request.Response): URL {
  return new URL(res.headers.location, 'https://app.test');
}

function cookies(res: request.Response): string[] {
  const raw = res.headers['set-cookie'] as unknown;
  return Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
}

let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  Object.assign(process.env, ENV);
  fakeDb.reset();
  // A fresh user per test also keeps each test under the per-user rate limit.
  user = randomUUID();
  h.exchangeCode.mockReset();
  h.listSites.mockReset().mockResolvedValue([]);
  h.getAccessToken.mockReset().mockResolvedValue('access-token');
  h.revokeToken.mockReset().mockResolvedValue(undefined);
  h.trackEvent.mockReset().mockResolvedValue(undefined);
  h.ensureDomainForUser.mockReset();
  h.loadNewHistory.mockReset().mockResolvedValue(0);
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const k of Object.keys(ENV)) delete process.env[k];
  warnSpy.mockRestore();
  errorSpy.mockRestore();
});

const ROUTES: [string, string][] = [
  ['get', '/api/search-console/connect'],
  ['get', '/api/search-console/callback'],
  ['get', '/api/search-console/connections'],
  ['delete', `/api/search-console/connections/${randomUUID()}`],
];

describe('when Search Console is not configured', () => {
  it.each(ROUTES)('%s %s is a 404 NOT_FOUND, signed in or not', async (method, path) => {
    delete process.env.GOOGLE_CLIENT_ID;
    const app = makeApp();
    const signedIn = await (request(app) as any)[method](path).set('x-test-user', user);
    const signedOut = await (request(app) as any)[method](path);
    for (const res of [signedIn, signedOut]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });
});

describe('when the SEARCH_CONSOLE_ENABLED kill switch is off', () => {
  it.each(ROUTES)(
    '%s %s is a 404 SEARCH_CONSOLE_DISABLED, signed in or not',
    async (method, path) => {
      delete process.env.SEARCH_CONSOLE_ENABLED;
      const app = makeApp();
      const signedIn = await (request(app) as any)[method](path).set('x-test-user', user);
      const signedOut = await (request(app) as any)[method](path);
      for (const res of [signedIn, signedOut]) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('SEARCH_CONSOLE_DISABLED');
      }
    },
  );

  it('a value other than "1" is off too', async () => {
    process.env.SEARCH_CONSOLE_ENABLED = 'true';
    const res = await request(makeApp())
      .get('/api/search-console/connections')
      .set('x-test-user', user);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SEARCH_CONSOLE_DISABLED');
  });
});

describe('when signed out', () => {
  it.each(ROUTES)('%s %s is a 401', async (method, path) => {
    const res = await (request(makeApp()) as any)[method](path);
    expect(res.status).toBe(401);
  });
});

describe('a team member of the account', () => {
  let member: string;
  beforeEach(() => {
    member = randomUUID();
  });
  const asMember = (r: request.Test) => r.set('x-test-user', member).set('x-test-owner', user);

  it('is refused on connect, callback and disconnect with OWNER_ONLY', async () => {
    const conn = seedConnection();
    const app = makeApp();
    const calls = [
      asMember(request(app).get('/api/search-console/connect')),
      asMember(
        request(app)
          .get('/api/search-console/callback')
          .query({ state: 's', code: 'c' })
          .set('Cookie', `gsc_state=${stateCookieValue('s', member)}`),
      ),
      asMember(request(app).delete(`/api/search-console/connections/${conn.id}`)),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('OWNER_ONLY');
    }
    expect(h.exchangeCode).not.toHaveBeenCalled();
    expect(h.revokeToken).not.toHaveBeenCalled();
    expect(fakeDb.rows(connections)).toHaveLength(1);
  });

  it('reads the connections of the owner', async () => {
    seedConnection({ googleEmail: 'owner-google@example.com' });
    const res = await asMember(request(makeApp()).get('/api/search-console/connections'));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('reads the summary of an owner site, and a site of the member is not found', async () => {
    const site = seedDomain();
    const app = makeApp();
    const own = await asMember(request(app).get(`/api/domains/${site.id}/search-console/summary`));
    expect(own.status).toBe(200);
    expect(own.body.data.status).toBeDefined();

    // The member's own id owns nothing: a site that belongs to the actor row is not the account's.
    const foreign = fakeDb.seed(domains, {
      userId: member,
      hostname: 'member-own.example',
      verificationToken: 't',
      verificationStatus: 'unverified',
      archivedAt: null,
    });
    const res = await asMember(
      request(app).get(`/api/domains/${foreign.id}/search-console/summary`),
    );
    expect(res.status).toBe(404);
  });
});

describe('GET /api/search-console/connect', () => {
  it('redirects to Google with a fresh state that matches the gsc_state cookie', async () => {
    const res = await request(makeApp())
      .get('/api/search-console/connect')
      .set('x-test-user', user);
    expect(res.status).toBe(302);
    const target = new URL(res.headers.location);
    expect(target.origin + target.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(target.searchParams.get('redirect_uri')).toBe(
      'https://app.test/api/search-console/callback',
    );
    const state = target.searchParams.get('state')!;
    expect(Buffer.from(state, 'base64url')).toHaveLength(32);

    const cookie = cookies(res).find((c) => c.startsWith('gsc_state='))!;
    // The cookie binds the state to this user: state.mac
    expect(cookie).toContain(`gsc_state=${stateCookieValue(state, user)};`);
    expect(stateCookieValue(state, user)).toMatch(new RegExp(`^${state}\\.[A-Za-z0-9_-]{43}$`));
    expect(cookie).toContain('Max-Age=600');
    expect(cookie).toContain('Path=/api/search-console');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
  });

  it('limits a user to 20 starts in 15 minutes', async () => {
    const app = makeApp();
    for (let i = 0; i < 20; i++) {
      const ok = await request(app).get('/api/search-console/connect').set('x-test-user', user);
      expect(ok.status).toBe(302);
    }
    const res = await request(app).get('/api/search-console/connect').set('x-test-user', user);
    expect(res.status).toBe(429);
  });
});

describe('GET /api/search-console/callback', () => {
  function grant(over: Record<string, unknown> = {}) {
    h.exchangeCode.mockResolvedValue({
      refreshToken: 'refresh-secret-1',
      sub: 'google-sub-1',
      email: 'owner@example.com',
      scope: FULL_SCOPE,
      ...over,
    });
  }

  function expectClearedCookie(res: request.Response) {
    const cookie = cookies(res).find((c) => c.startsWith('gsc_state='));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cookie).toContain('Path=/api/search-console');
  }

  it('refuses a state that does not match the cookie and stores nothing', async () => {
    grant();
    const res = await callback({ code: 'c' }, { state: 'attacker-state', cookie: 'victim-state' });
    expect(res.status).toBe(302);
    const loc = location(res);
    expect(loc.pathname).toBe('/dashboard/domains');
    expect(loc.searchParams.get('gsc')).toBe('error');
    expect(loc.searchParams.get('reason')).toBe('state');
    expect(h.exchangeCode).not.toHaveBeenCalled();
    expect(fakeDb.rows(connections)).toHaveLength(0);
    expectClearedCookie(res);
  });

  it('refuses the callback when another user signed in after the connect (A to B swap)', async () => {
    grant();
    const userA = user;
    const start = await request(makeApp())
      .get('/api/search-console/connect')
      .set('x-test-user', userA);
    const state = new URL(start.headers.location).searchParams.get('state')!;
    const cookieA = cookies(start)
      .find((c) => c.startsWith('gsc_state='))!
      .split(';')[0]
      .slice('gsc_state='.length);

    const userB = randomUUID();
    const res = await request(makeApp())
      .get('/api/search-console/callback')
      .query({ state, code: 'c' })
      .set('x-test-user', userB)
      .set('Cookie', `gsc_state=${cookieA}`);

    expect(location(res).searchParams.get('gsc')).toBe('error');
    expect(location(res).searchParams.get('reason')).toBe('state');
    expect(h.exchangeCode).not.toHaveBeenCalled();
    expect(fakeDb.rows(connections)).toHaveLength(0);
    expectClearedCookie(res);
  });

  it('refuses a cookie whose state matches but whose binding is forged', async () => {
    grant();
    const res = await callback({ code: 'c' }, { cookie: `good-state.${'A'.repeat(43)}` });
    expect(location(res).searchParams.get('reason')).toBe('state');
    expect(h.exchangeCode).not.toHaveBeenCalled();
  });

  it('refuses a bare state cookie without a binding', async () => {
    grant();
    const res = await callback({ code: 'c' }, { cookie: 'good-state' });
    expect(location(res).searchParams.get('reason')).toBe('state');
    expect(h.exchangeCode).not.toHaveBeenCalled();
  });

  it('refuses a callback without the state cookie', async () => {
    grant();
    const res = await request(makeApp())
      .get('/api/search-console/callback')
      .query({ state: 's', code: 'c' })
      .set('x-test-user', user);
    expect(location(res).searchParams.get('reason')).toBe('state');
    expect(h.exchangeCode).not.toHaveBeenCalled();
  });

  it('stores nothing when the user pressed Cancel at Google', async () => {
    const res = await callback({ error: 'access_denied' });
    const loc = location(res);
    expect(loc.searchParams.get('gsc')).toBe('error');
    expect(loc.searchParams.get('reason')).toBe('denied');
    expect(res.headers.location).not.toContain('access_denied');
    expect(h.exchangeCode).not.toHaveBeenCalled();
    expect(fakeDb.rows(connections)).toHaveLength(0);
    expectClearedCookie(res);
  });

  it('keeps Google error text out of the redirect when the exchange fails', async () => {
    h.exchangeCode.mockRejectedValue(
      new GoogleApiError(400, 'Google API error 400: invalid_client secret-detail'),
    );
    const res = await callback({ code: 'c' });
    const loc = location(res);
    expect(loc.searchParams.get('gsc')).toBe('error');
    expect(loc.searchParams.get('reason')).toBe('exchange');
    expect(res.headers.location).not.toContain('secret-detail');
    expect(fakeDb.rows(connections)).toHaveLength(0);
  });

  it('revokes and stores nothing when the user unticked the Search Console scope', async () => {
    grant({ scope: 'openid https://www.googleapis.com/auth/userinfo.email' });
    const res = await callback({ code: 'c' });
    const loc = location(res);
    expect(loc.searchParams.get('gsc')).toBe('error');
    expect(loc.searchParams.get('reason')).toBe('scope');
    expect(h.revokeToken).toHaveBeenCalledWith('refresh-secret-1');
    expect(fakeDb.rows(connections)).toHaveLength(0);
    expect(res.headers.location).not.toContain('refresh-secret-1');
  });

  describe('when an active connection already holds the same Google account', () => {
    // Google keeps one grant per account and client: a revoke would end that connection.
    it.each([
      ['this user', () => user],
      ['another user', () => randomUUID()],
    ])('keeps the grant at Google when %s holds it', async (_label, owner) => {
      const existing = seedConnection({ userId: owner(), googleSub: 'google-sub-1' });
      grant({ scope: 'openid https://www.googleapis.com/auth/userinfo.email' });
      const res = await callback({ code: 'c' });
      expect(location(res).searchParams.get('reason')).toBe('scope');
      expect(h.revokeToken).not.toHaveBeenCalled();
      expect(fakeDb.rows(connections)).toEqual([existing]);
      expect(existing.status).toBe('active');
    });

    it('revokes when that connection is already revoked', async () => {
      seedConnection({ userId: randomUUID(), googleSub: 'google-sub-1', status: 'revoked' });
      grant({ scope: 'openid https://www.googleapis.com/auth/userinfo.email' });
      await callback({ code: 'c' });
      expect(h.revokeToken).toHaveBeenCalledWith('refresh-secret-1');
    });
  });

  it('treats a missing scope string as not granted', async () => {
    grant({ scope: undefined });
    const res = await callback({ code: 'c' });
    expect(location(res).searchParams.get('reason')).toBe('scope');
    expect(fakeDb.rows(connections)).toHaveLength(0);
  });

  it('stores the refresh token encrypted, links and verifies, then reports the counts', async () => {
    const domain = seedDomain();
    seedDomain({ hostname: 'other.org' });
    grant();
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
      { siteUrl: 'https://unrelated.net/', permissionLevel: 'siteFullUser' },
    ]);

    const res = await callback({ code: 'the-code' });

    expect(h.exchangeCode).toHaveBeenCalledWith(
      'the-code',
      'https://app.test/api/search-console/callback',
    );
    const loc = location(res);
    expect(loc.pathname).toBe('/dashboard/domains');
    expect(Object.fromEntries(loc.searchParams)).toEqual({
      gsc: 'connected',
      linked: '1',
      verified: '1',
    });
    expect(res.headers.location).not.toContain('refresh-secret-1');
    expectClearedCookie(res);

    const [conn] = fakeDb.rows(connections);
    expect(conn).toMatchObject({
      userId: user,
      googleSub: 'google-sub-1',
      googleEmail: 'owner@example.com',
      status: 'active',
    });
    expect(conn.refreshTokenEnc).not.toBe('refresh-secret-1');
    expect(String(conn.refreshTokenEnc)).not.toContain('refresh-secret-1');
    expect(decryptSecret(String(conn.refreshTokenEnc), 'SEARCH_CONSOLE_TOKEN_KEY')).toBe(
      'refresh-secret-1',
    );

    expect(fakeDb.rows(properties)).toHaveLength(2);
    expect(fakeDb.rows(links)).toEqual([
      expect.objectContaining({ domainId: domain.id, filtered: false }),
    ]);
    expect(fakeDb.rows(domains).find((d) => d.id === domain.id)).toMatchObject({
      verificationStatus: 'verified',
      verificationMethod: 'search_console',
    });

    expect(h.trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: user,
        eventType: 'search_console_connected',
        eventData: { properties: 2, linked: 1 },
      }),
    );
    const matched = h.trackEvent.mock.calls.filter(
      ([e]) => e.eventType === 'search_console_property_matched',
    );
    expect(matched).toHaveLength(1);
  });

  it('starts the history load for the user and redirects without waiting for it', async () => {
    seedDomain();
    grant();
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
    ]);
    // A load that never ends must not hold the redirect.
    h.loadNewHistory.mockReturnValue(new Promise(() => {}));
    const res = await callback({ code: 'c' });
    expect(location(res).searchParams.get('gsc')).toBe('connected');
    expect(h.loadNewHistory).toHaveBeenCalledTimes(1);
    expect(h.loadNewHistory).toHaveBeenCalledWith(user);
  });

  it('starts no history load when the user refused the Search Console scope', async () => {
    grant({ scope: 'openid email' });
    const res = await callback({ code: 'c' });
    expect(location(res).searchParams.get('reason')).toBe('scope');
    expect(h.loadNewHistory).not.toHaveBeenCalled();
  });

  it('updates the same Google account on reconnect instead of adding a second one', async () => {
    grant({ refreshToken: 'refresh-old' });
    await callback({ code: 'c1' });
    fakeDb.rows(connections)[0].status = 'revoked';
    grant({ refreshToken: 'refresh-new', email: 'renamed@example.com' });
    await callback({ code: 'c2' });

    const rows = fakeDb.rows(connections);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('active');
    expect(rows[0].googleEmail).toBe('renamed@example.com');
    expect(decryptSecret(String(rows[0].refreshTokenEnc), 'SEARCH_CONSOLE_TOKEN_KEY')).toBe(
      'refresh-new',
    );
  });

  it('keeps one Google account per user apart from other users', async () => {
    const otherUser = randomUUID();
    fakeDb.seed(connections, {
      userId: otherUser,
      googleSub: 'google-sub-1',
      googleEmail: 'owner@example.com',
      refreshTokenEnc: encryptSecret('theirs', 'SEARCH_CONSOLE_TOKEN_KEY'),
      status: 'active',
    });
    grant();
    await callback({ code: 'c' });
    const rows = fakeDb.rows(connections);
    expect(rows).toHaveLength(2);
    const theirs = rows.find((r) => r.userId === otherUser)!;
    expect(decryptSecret(String(theirs.refreshTokenEnc), 'SEARCH_CONSOLE_TOKEN_KEY')).toBe(
      'theirs',
    );
  });
});

describe('GET /api/search-console/connections', () => {
  it("lists the user's connections and properties, never the token", async () => {
    const domain = seedDomain();
    const conn = seedConnection();
    const linked = seedProperty(String(conn.id));
    seedProperty(String(conn.id), {
      siteUrl: 'https://unrelated.net/',
      permissionLevel: 'siteFullUser',
    });
    const blog = seedDomain({ hostname: 'blog.example.com' });
    fakeDb.seed(links, { domainId: domain.id, propertyId: linked.id, filtered: true });
    fakeDb.seed(links, { domainId: blog.id, propertyId: linked.id, filtered: true });
    const otherUser = randomUUID();
    fakeDb.seed(connections, {
      userId: otherUser,
      googleSub: 'x',
      googleEmail: 'someone@else.com',
      refreshTokenEnc: 'enc',
      status: 'active',
    });

    const res = await request(makeApp())
      .get('/api/search-console/connections')
      .set('x-test-user', user);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: [
        {
          id: conn.id,
          googleEmail: 'owner@example.com',
          status: 'active',
          properties: expect.arrayContaining([
            {
              siteUrl: 'sc-domain:example.com',
              permissionLevel: 'siteOwner',
              domainIds: expect.arrayContaining([domain.id, blog.id]),
            },
            { siteUrl: 'https://unrelated.net/', permissionLevel: 'siteFullUser', domainIds: [] },
          ]),
        },
      ],
    });
    expect(res.body.data[0].properties).toHaveLength(2);
    const wide = res.body.data[0].properties.find(
      (p: { siteUrl: string }) => p.siteUrl === 'sc-domain:example.com',
    );
    expect(wide.domainIds).toHaveLength(2);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('refreshTokenEnc');
    expect(text).not.toContain(String(conn.refreshTokenEnc));
    expect(text).not.toContain('someone@else.com');
  });
});

describe('GET /api/search-console/connections limits and failures', () => {
  it('limits a user to 120 requests in 15 minutes, with a JSON 429', async () => {
    const app = makeApp();
    const call = () => request(app).get('/api/search-console/connections').set('x-test-user', user);
    for (let i = 0; i < 120; i++) expect((await call()).status).toBe(200);
    const limited = await call();
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });

  it('never answers 500 when the database fails: a 503 JSON error envelope', async () => {
    const spy = vi.spyOn(fakeDb.db, 'select').mockImplementation(() => {
      throw new Error('connection terminated');
    });
    try {
      const res = await request(makeApp())
        .get('/api/search-console/connections')
        .set('x-test-user', user);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(JSON.stringify(res.body)).not.toContain('connection terminated');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('DELETE /api/search-console/connections/:id', () => {
  it("is a 404 for another user's connection and leaves it alone", async () => {
    const theirs = fakeDb.seed(connections, {
      userId: randomUUID(),
      googleSub: 'x',
      googleEmail: 'someone@else.com',
      refreshTokenEnc: encryptSecret('theirs', 'SEARCH_CONSOLE_TOKEN_KEY'),
      status: 'active',
    });
    const res = await request(makeApp())
      .delete(`/api/search-console/connections/${theirs.id}`)
      .set('x-test-user', user);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(fakeDb.rows(connections)).toHaveLength(1);
    expect(h.revokeToken).not.toHaveBeenCalled();
  });

  it('is a 404 for an id that is not a UUID', async () => {
    const res = await request(makeApp())
      .delete('/api/search-console/connections/not-a-uuid')
      .set('x-test-user', user);
    expect(res.status).toBe(404);
  });

  it('revokes, unverifies search_console domains without other proof, keeps dns ones', async () => {
    const conn = seedConnection();
    const other = seedConnection();
    const prop = seedProperty(String(conn.id));
    seedProperty(String(conn.id), { siteUrl: 'sc-domain:dns-site.com' });
    seedProperty(String(other.id), { siteUrl: 'https://still-proved.com/' });
    seedProperty(String(conn.id), { siteUrl: 'https://still-proved.com/' });
    const verified = { verificationStatus: 'verified', verifiedAt: new Date() };
    const scOnly = seedDomain({ ...verified, verificationMethod: 'search_console' });
    const dns = seedDomain({
      ...verified,
      hostname: 'dns-site.com',
      verificationMethod: 'dns',
    });
    const proved = seedDomain({
      ...verified,
      hostname: 'still-proved.com',
      verificationMethod: 'search_console',
    });
    fakeDb.seed(links, { domainId: scOnly.id, propertyId: prop.id, filtered: false });
    fakeDb.seed(daily, {
      domainId: scOnly.id,
      propertyId: prop.id,
      date: '2026-12-01',
      scope: 'overall',
      clicks: 1,
      impressions: 2,
    });

    const res = await request(makeApp())
      .delete(`/api/search-console/connections/${conn.id}`)
      .set('x-test-user', user);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(h.revokeToken).toHaveBeenCalledWith('stored-refresh');

    const byId = (id: unknown) => fakeDb.rows(domains).find((d) => d.id === id)!;
    expect(byId(scOnly.id).verificationStatus).toBe('failed');
    expect(byId(scOnly.id).lastVerificationCheck).toBeInstanceOf(Date);
    expect(byId(dns.id).verificationStatus).toBe('verified');
    expect(byId(proved.id).verificationStatus).toBe('verified');

    expect(fakeDb.rows(connections).map((c) => c.id)).toEqual([other.id]);
    expect(fakeDb.rows(properties).every((p) => p.connectionId === other.id)).toBe(true);
    expect(fakeDb.rows(links)).toHaveLength(0);
    expect(fakeDb.rows(daily)).toHaveLength(0);
  });

  describe('when another account holds a connection to the same Google account', () => {
    function seedShared(status: string) {
      const conn = seedConnection({ googleSub: 'shared-sub' });
      fakeDb.seed(connections, {
        userId: randomUUID(),
        googleSub: 'shared-sub',
        googleEmail: 'owner@example.com',
        refreshTokenEnc: encryptSecret('theirs', 'SEARCH_CONSOLE_TOKEN_KEY'),
        status,
      });
      return conn;
    }

    it('keeps the grant at Google when that connection is active', async () => {
      const conn = seedShared('active');
      const scOnly = seedDomain({
        verificationStatus: 'verified',
        verificationMethod: 'search_console',
        verifiedAt: new Date(),
      });
      const res = await request(makeApp())
        .delete(`/api/search-console/connections/${conn.id}`)
        .set('x-test-user', user);
      expect(res.status).toBe(200);
      // Revoking would end the other account's access too: one grant per Google account.
      expect(h.revokeToken).not.toHaveBeenCalled();
      expect(fakeDb.rows(connections).map((c) => c.userId)).not.toContain(user);
      expect(fakeDb.rows(connections)).toHaveLength(1);
      expect(fakeDb.rows(domains).find((d) => d.id === scOnly.id)!.verificationStatus).toBe(
        'failed',
      );
    });

    it('revokes when that connection is already revoked', async () => {
      const conn = seedShared('revoked');
      const res = await request(makeApp())
        .delete(`/api/search-console/connections/${conn.id}`)
        .set('x-test-user', user);
      expect(res.status).toBe(200);
      expect(h.revokeToken).toHaveBeenCalledWith('stored-refresh');
    });
  });

  it('revokes when no other connection has the same Google account', async () => {
    const conn = seedConnection({ googleSub: 'unique-sub' });
    seedConnection({ userId: randomUUID(), googleSub: 'another-sub' });
    const res = await request(makeApp())
      .delete(`/api/search-console/connections/${conn.id}`)
      .set('x-test-user', user);
    expect(res.status).toBe(200);
    expect(h.revokeToken).toHaveBeenCalledTimes(1);
    expect(h.revokeToken).toHaveBeenCalledWith('stored-refresh');
  });

  it('still disconnects when the stored token cannot be decrypted', async () => {
    const conn = seedConnection({ refreshTokenEnc: 'garbage' });
    const res = await request(makeApp())
      .delete(`/api/search-console/connections/${conn.id}`)
      .set('x-test-user', user);
    expect(res.status).toBe(200);
    expect(h.revokeToken).not.toHaveBeenCalled();
    expect(fakeDb.rows(connections)).toHaveLength(0);
  });
});

describe('adding a domain', () => {
  function addDomain(hostname: string) {
    h.ensureDomainForUser.mockImplementation(async () => ({
      ok: true,
      created: true,
      domain: seedDomain({ hostname }),
    }));
    return request(makeApp()).post('/api/domains').set('x-test-user', user).send({ hostname });
  }

  it('links the new domain to a matching property the user already has', async () => {
    const conn = seedConnection();
    h.listSites.mockResolvedValue([
      { siteUrl: 'https://blog.example.com/', permissionLevel: 'siteFullUser' },
    ]);
    seedProperty(String(conn.id), {
      siteUrl: 'https://blog.example.com/',
      permissionLevel: 'siteFullUser',
    });

    const res = await addDomain('blog.example.com');

    expect(res.status).toBe(201);
    await vi.waitFor(() => expect(fakeDb.rows(links)).toHaveLength(1));
    expect(fakeDb.rows(links)[0].domainId).toBe(res.body.domain.id);
  });

  it('does not call Google when the user has no active connection', async () => {
    seedConnection({ status: 'revoked' });
    const res = await addDomain('example.com');
    expect(res.status).toBe(201);
    await new Promise((r) => setTimeout(r, 20));
    expect(h.getAccessToken).not.toHaveBeenCalled();
    expect(fakeDb.rows(links)).toHaveLength(0);
  });
});

describe('refreshProperties', () => {
  it('records the error on a failing connection and carries on with the others', async () => {
    seedDomain();
    const broken = seedConnection({
      refreshTokenEnc: encryptSecret('r1', 'SEARCH_CONSOLE_TOKEN_KEY'),
    });
    const revoked = seedConnection({
      refreshTokenEnc: encryptSecret('r2', 'SEARCH_CONSOLE_TOKEN_KEY'),
    });
    const good = seedConnection({
      refreshTokenEnc: encryptSecret('r3', 'SEARCH_CONSOLE_TOKEN_KEY'),
      lastError: 'an old failure',
    });
    seedProperty(String(broken.id), { siteUrl: 'https://kept.com/' });
    h.getAccessToken.mockImplementation(async (refresh: string) => {
      if (refresh === 'r1') throw new GoogleApiError(503, 'Google API error 503');
      if (refresh === 'r2') throw new GrantRevokedError();
      return 'access';
    });
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteFullUser' },
    ]);

    const out = await refreshProperties(user);

    const byId = (id: unknown) => fakeDb.rows(connections).find((c) => c.id === id)!;
    expect(byId(broken.id).lastError).toEqual(expect.any(String));
    expect(byId(broken.id).status).toBe('active');
    expect(byId(revoked.id).status).toBe('revoked');
    expect(byId(good.id).lastError).toBeNull();
    // The failing connection keeps its stored properties.
    expect(
      fakeDb
        .rows(properties)
        .map((p) => p.siteUrl)
        .sort(),
    ).toEqual(['https://kept.com/', 'sc-domain:example.com']);
    expect(out).toEqual({ properties: 2, linked: 1, verified: 0 });
  });

  it('deletes properties Google no longer returns and updates the permission', async () => {
    const conn = seedConnection();
    seedProperty(String(conn.id), { siteUrl: 'https://gone.com/' });
    const kept = seedProperty(String(conn.id), {
      siteUrl: 'https://example.com/',
      permissionLevel: 'siteFullUser',
    });
    h.listSites.mockResolvedValue([
      { siteUrl: 'https://example.com/', permissionLevel: 'siteOwner' },
    ]);
    await refreshProperties(user);
    expect(fakeDb.rows(properties)).toEqual([
      expect.objectContaining({ id: kept.id, permissionLevel: 'siteOwner' }),
    ]);
  });

  it('moves a link to a better property, resets its history, and drops stale links', async () => {
    const domain = seedDomain();
    const archived = seedDomain({ hostname: 'old.com', archivedAt: new Date() });
    const conn = seedConnection();
    const wide = seedProperty(String(conn.id), {
      siteUrl: 'sc-domain:example.com',
      permissionLevel: 'siteFullUser',
    });
    const oldProp = seedProperty(String(conn.id), { siteUrl: 'https://old.com/' });
    fakeDb.seed(links, {
      domainId: domain.id,
      propertyId: wide.id,
      filtered: false,
      historyLoadedAt: new Date(),
    });
    fakeDb.seed(links, { domainId: archived.id, propertyId: oldProp.id, filtered: false });
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteFullUser' },
      { siteUrl: 'https://example.com/', permissionLevel: 'siteFullUser' },
      { siteUrl: 'https://old.com/', permissionLevel: 'siteOwner' },
    ]);

    const out = await refreshProperties(user);

    const prefix = fakeDb.rows(properties).find((p) => p.siteUrl === 'https://example.com/')!;
    expect(fakeDb.rows(links)).toEqual([
      expect.objectContaining({
        domainId: domain.id,
        propertyId: prefix.id,
        historyLoadedAt: null,
      }),
    ]);
    expect(out.linked).toBe(1);
    // Only new links are announced, not moved ones.
    expect(
      h.trackEvent.mock.calls.filter(([e]) => e.eventType === 'search_console_property_matched'),
    ).toHaveLength(0);
  });

  function seedDaily(domainId: unknown, propertyId: unknown, date = '2026-12-01') {
    fakeDb.seed(daily, { domainId, propertyId, date, scope: 'overall', clicks: 1, impressions: 2 });
  }

  it('deletes the daily rows of a link it drops (archived domain), keeps the others', async () => {
    const live = seedDomain();
    const archived = seedDomain({ hostname: 'old.com', archivedAt: new Date() });
    const conn = seedConnection();
    const prop = seedProperty(String(conn.id));
    const oldProp = seedProperty(String(conn.id), { siteUrl: 'https://old.com/' });
    fakeDb.seed(links, { domainId: live.id, propertyId: prop.id, filtered: false });
    fakeDb.seed(links, { domainId: archived.id, propertyId: oldProp.id, filtered: false });
    seedDaily(live.id, prop.id);
    seedDaily(archived.id, oldProp.id);
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
      { siteUrl: 'https://old.com/', permissionLevel: 'siteOwner' },
    ]);

    await refreshProperties(user);

    expect(fakeDb.rows(links).map((l) => l.domainId)).toEqual([live.id]);
    expect(fakeDb.rows(daily).map((r) => r.domainId)).toEqual([live.id]);
  });

  it('deletes the daily rows of a link whose only connection is revoked', async () => {
    const domain = seedDomain();
    const conn = seedConnection({ status: 'revoked' });
    const prop = seedProperty(String(conn.id));
    fakeDb.seed(links, { domainId: domain.id, propertyId: prop.id, filtered: false });
    seedDaily(domain.id, prop.id);

    await refreshProperties(user);

    expect(fakeDb.rows(links)).toHaveLength(0);
    expect(fakeDb.rows(daily)).toHaveLength(0);
  });

  it('deletes the daily rows of a link that moves to another property', async () => {
    const domain = seedDomain();
    const conn = seedConnection();
    const wide = seedProperty(String(conn.id), { permissionLevel: 'siteFullUser' });
    fakeDb.seed(links, {
      domainId: domain.id,
      propertyId: wide.id,
      filtered: false,
      historyLoadedAt: new Date(),
    });
    seedDaily(domain.id, wide.id);
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteFullUser' },
      { siteUrl: 'https://example.com/', permissionLevel: 'siteFullUser' },
    ]);

    await refreshProperties(user);

    expect(fakeDb.rows(links)[0].propertyId).not.toBe(wide.id);
    expect(fakeDb.rows(daily)).toHaveLength(0);
  });

  describe('when two connections list the same siteUrl', () => {
    const loadedAt = new Date('2026-06-01T00:00:00Z');
    const syncedAt = new Date('2026-12-10T04:00:00Z');

    /** Two accounts with a copy of the same property. The link uses the lower id (the tie-break). */
    function seedTwoCopies() {
      const domain = seedDomain();
      const a = seedConnection();
      const b = seedConnection();
      const pa = seedProperty(String(a.id));
      const pb = seedProperty(String(b.id));
      const [inUse, spare] = String(pa.id) < String(pb.id) ? [pa, pb] : [pb, pa];
      const used = inUse === pa ? a : b;
      fakeDb.seed(links, {
        domainId: domain.id,
        propertyId: inUse.id,
        filtered: false,
        historyLoadedAt: loadedAt,
        lastSyncedAt: syncedAt,
      });
      seedDaily(domain.id, inUse.id, '2025-03-01');
      seedDaily(domain.id, inUse.id, '2026-12-01');
      h.listSites.mockResolvedValue([
        { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
      ]);
      return { domain, used, inUse, spare };
    }

    it('keeps the rows and the history when the connection in use is revoked', async () => {
      const s = seedTwoCopies();
      fakeDb.rows(connections).find((c) => c.id === s.used.id)!.status = 'revoked';

      await refreshProperties(user);

      expect(fakeDb.rows(links)).toEqual([
        expect.objectContaining({
          domainId: s.domain.id,
          propertyId: s.spare.id,
          historyLoadedAt: loadedAt,
          lastSyncedAt: syncedAt,
        }),
      ]);
      expect(fakeDb.rows(daily).map((r) => [r.date, r.propertyId])).toEqual([
        ['2025-03-01', s.spare.id],
        ['2026-12-01', s.spare.id],
      ]);

      // The old copy goes later (cascade on property delete): the moved rows stay.
      await fakeDb.db.delete(properties).where(eq(properties.id, String(s.inUse.id)));
      expect(fakeDb.rows(daily)).toHaveLength(2);
      expect(fakeDb.rows(links)).toHaveLength(1);
    });

    it('keeps the rows and the history when the connection in use is disconnected', async () => {
      const s = seedTwoCopies();

      const res = await request(makeApp())
        .delete(`/api/search-console/connections/${s.used.id}`)
        .set('x-test-user', user);

      expect(res.status).toBe(200);
      expect(fakeDb.rows(properties).map((p) => p.id)).toEqual([s.spare.id]);
      expect(fakeDb.rows(links)).toEqual([
        expect.objectContaining({
          propertyId: s.spare.id,
          historyLoadedAt: loadedAt,
          lastSyncedAt: syncedAt,
        }),
      ]);
      expect(fakeDb.rows(daily).map((r) => r.propertyId)).toEqual([s.spare.id, s.spare.id]);
    });

    it('keeps the rows and the history when the account in use stops listing the property', async () => {
      const s = seedTwoCopies();
      // Each connection gets its own token, so Google can answer per account.
      const refreshOf = (c: Record<string, unknown>) =>
        decryptSecret(String(c.refreshTokenEnc), 'SEARCH_CONSOLE_TOKEN_KEY');
      const usedRow = fakeDb.rows(connections).find((c) => c.id === s.used.id)!;
      usedRow.refreshTokenEnc = encryptSecret('used-refresh', 'SEARCH_CONSOLE_TOKEN_KEY');
      expect(refreshOf(usedRow)).toBe('used-refresh');
      h.getAccessToken.mockImplementation(async (refresh: string) => `access-${refresh}`);
      h.listSites.mockImplementation(async (token: string) =>
        token === 'access-used-refresh'
          ? [{ siteUrl: 'https://other.com/', permissionLevel: 'siteOwner' }]
          : [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }],
      );

      await refreshProperties(user);

      expect(fakeDb.rows(properties).some((p) => p.id === s.inUse.id)).toBe(false);
      expect(fakeDb.rows(links)).toEqual([
        expect.objectContaining({
          domainId: s.domain.id,
          propertyId: s.spare.id,
          historyLoadedAt: loadedAt,
          lastSyncedAt: syncedAt,
        }),
      ]);
      expect(fakeDb.rows(daily).map((r) => [r.date, r.propertyId])).toEqual([
        ['2025-03-01', s.spare.id],
        ['2026-12-01', s.spare.id],
      ]);
    });

    it('does not move a link that changed since it was read, and keeps its rows', async () => {
      const s = seedTwoCopies();
      fakeDb.rows(connections).find((c) => c.id === s.used.id)!.status = 'revoked';
      const third = seedProperty(String(s.spare.connectionId), {
        siteUrl: 'https://unrelated.com/',
      });
      const warn = vi.mocked(console.warn);
      // Another request moves the link between the read and the move.
      vi.spyOn(fakeDb.db, 'transaction').mockImplementationOnce((async (fn: any) => {
        fakeDb.rows(links)[0].propertyId = third.id;
        return fn(fakeDb.db);
      }) as any);

      await refreshProperties(user);

      expect(fakeDb.rows(links)).toEqual([
        expect.objectContaining({
          propertyId: third.id,
          historyLoadedAt: loadedAt,
          lastSyncedAt: syncedAt,
        }),
      ]);
      expect(fakeDb.rows(daily).map((r) => r.propertyId)).toEqual([s.inUse.id, s.inUse.id]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('moved'));
    });

    it('still deletes the rows when the link moves to a different siteUrl', async () => {
      const s = seedTwoCopies();
      fakeDb.rows(connections).find((c) => c.id === s.used.id)!.status = 'revoked';
      fakeDb.rows(properties).find((p) => p.id === s.spare.id)!.siteUrl = 'https://example.com/';
      h.listSites.mockResolvedValue([
        { siteUrl: 'https://example.com/', permissionLevel: 'siteOwner' },
      ]);

      await refreshProperties(user);

      expect(fakeDb.rows(links)).toEqual([
        expect.objectContaining({ propertyId: s.spare.id, historyLoadedAt: null }),
      ]);
      expect(fakeDb.rows(daily)).toHaveLength(0);
    });
  });

  it('keeps stored properties, links and history when Google lists no property', async () => {
    const domain = seedDomain();
    const conn = seedConnection();
    const prop = seedProperty(String(conn.id));
    fakeDb.seed(links, { domainId: domain.id, propertyId: prop.id, filtered: false });
    seedDaily(domain.id, prop.id);
    h.listSites.mockResolvedValue([]);

    await refreshProperties(user);

    expect(fakeDb.rows(properties).map((p) => p.id)).toEqual([prop.id]);
    expect(fakeDb.rows(links)).toHaveLength(1);
    expect(fakeDb.rows(daily)).toHaveLength(1);
    const stored = fakeDb.rows(connections).find((c) => c.id === conn.id)!;
    expect(stored.lastError).toEqual(expect.any(String));
    expect(stored.status).toBe('active');
  });

  it('accepts an empty list when the connection has no stored property', async () => {
    const conn = seedConnection({ lastError: 'old' });
    h.listSites.mockResolvedValue([]);
    await refreshProperties(user);
    expect(fakeDb.rows(connections).find((c) => c.id === conn.id)!.lastError).toBeNull();
  });

  it('recomputes filtered when a sibling subdomain is added', async () => {
    const root = seedDomain();
    const conn = seedConnection();
    const prop = seedProperty(String(conn.id), { permissionLevel: 'siteFullUser' });
    const at = new Date('2026-12-01T00:00:00Z');
    fakeDb.seed(links, {
      domainId: root.id,
      propertyId: prop.id,
      filtered: false,
      historyLoadedAt: at,
    });
    seedDomain({ hostname: 'blog.example.com' });
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteFullUser' },
    ]);

    await refreshProperties(user);

    const rootLink = fakeDb.rows(links).find((l) => l.domainId === root.id)!;
    expect(rootLink.filtered).toBe(true);
    // Same property, so the loaded history stays valid.
    expect(rootLink.historyLoadedAt).toEqual(at);
    expect(fakeDb.rows(links)).toHaveLength(2);
  });
});

describe('refreshAfterDomainAdded', () => {
  it('links the new domain and then loads its history', async () => {
    seedConnection({ userId: user });
    seedDomain();
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
    ]);
    refreshAfterDomainAdded(user);
    await vi.waitFor(() => expect(h.loadNewHistory).toHaveBeenCalledWith(user));
    expect(fakeDb.rows(links)).toHaveLength(1);
  });

  it('loads nothing when the user has no active connection', async () => {
    seedConnection({ userId: user, status: 'revoked' });
    refreshAfterDomainAdded(user);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.loadNewHistory).not.toHaveBeenCalled();
  });
});
