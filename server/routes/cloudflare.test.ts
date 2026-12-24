import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/**
 * Cloudflare connect, callback, list and disconnect. The real connection services run on the
 * in-memory database of `fakeCloudflare`. Cloudflare is a fake: no test uses the network.
 */
const h = vi.hoisted(() => ({
  exchangeCode: vi.fn(),
  trackEvent: vi.fn(),
  loadNewCloudflareHistory: vi.fn(),
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('../tests/helpers/fakeCloudflare')).db }));
vi.mock(
  '../utils/logger',
  async () => (await import('../tests/helpers/fakeCloudflare')).loggerMock,
);
vi.mock('../services/aiBots/cloudflareClient', async () => ({
  ...(await vi.importActual<object>('../services/aiBots/cloudflareClient')),
  ...(await import('../tests/helpers/fakeCloudflare')).cf,
  exchangeCode: h.exchangeCode,
}));
vi.mock('../services/analyticsService', () => ({ trackEvent: h.trackEvent }));
vi.mock('../jobs/cloudflareSync', () => ({
  loadNewCloudflareHistory: h.loadNewCloudflareHistory,
}));
vi.mock('../auth', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a stand-in for the middleware
  authenticateToken: (req: any, res: any, next: any) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).json({ message: 'No authentication token provided' });
    const plan = req.headers['x-test-plan'] ?? 'pro1';
    const owner = req.headers['x-test-owner'];
    // A member has a free plan of their own. The plan of the owner must count.
    if (owner) withMemberAccount(req, { id, plan: 'free' }, { id: owner, plan });
    else withOwnerAccount(req, { id, plan });
    next();
  },
}));

import {
  cloudflareConnections as connections,
  cloudflareDomainLinks as links,
} from '@shared/schemas/aiBots';
import { CloudflareTokenEndpointError } from '../services/aiBots/cloudflareClient';
import { withMemberAccount, withOwnerAccount } from '../tests/helpers/fakeAccount';
import {
  cf,
  cfZone,
  db,
  loggedText,
  linkOf,
  seedConnection,
  seedDomain,
  seedLink,
  seedZone,
  storedToken,
  txState,
  useFakeCloudflare,
  user,
  valid,
} from '../tests/helpers/fakeCloudflare';
import { fakeDb } from '../tests/helpers/fakeDrizzle';
import cloudflareRouter, { stateCookieValue } from './cloudflare';

useFakeCloudflare();

const ENV = {
  CLOUDFLARE_OAUTH_CLIENT_ID: 'client-id',
  CLOUDFLARE_OAUTH_CLIENT_SECRET: 'client-secret',
  CLOUDFLARE_ANALYTICS_ENABLED: '1',
  PUBLIC_APP_URL: 'https://app.test',
};
const BASE = '/api/cloudflare';
const REFRESH = 'refresh-secret-new';
const ACCESS = 'access-secret-new';
const CF_TEXT = 'cf-error-text from 192.0.2.77';

/** Answers the running request as the global request timeout does. */
let timeOut: () => void;
const app = express();
app.use(cookieParser());
app.use((_req, res, next) => {
  timeOut = () => void res.status(408).json({ message: 'Request timeout' });
  next();
});
app.use(cloudflareRouter);

type Method = 'get' | 'delete';
const call = (method: Method, path: string, as = user) =>
  request(app)[method](path).set('x-test-user', as);

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  h.exchangeCode.mockReset();
  h.trackEvent.mockReset().mockResolvedValue(undefined);
  h.loadNewCloudflareHistory.mockReset().mockResolvedValue(0);
});
afterEach(() => {
  vi.unstubAllEnvs();
  expect(loggedText()).not.toContain(CF_TEXT);
});

/** Cloudflare gives this approval for the next code. */
function grant(over: Record<string, unknown> = {}) {
  valid.add(REFRESH);
  h.exchangeCode.mockResolvedValue({
    accessToken: ACCESS,
    refreshToken: REFRESH,
    expiresInS: 3600,
    scope: 'analytics.read zone.read offline_access',
    ...over,
  });
}

/** A callback whose cookie was signed for the signed-in user. */
function callback(
  query: Record<string, string> = { code: 'the-code' },
  opts: { domainId?: string; cookie?: string; as?: string } = {},
) {
  const cookie = opts.cookie ?? stateCookieValue('good-state', user, opts.domainId ?? '');
  return call('get', `${BASE}/callback`, opts.as)
    .query({ state: 'good-state', ...query })
    .set('Cookie', `cf_state=${cookie}`);
}

const target = (res: request.Response) => res.headers.location as string;
const cookieOf = (res: request.Response): string => {
  const all = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  return all.find((c) => c.startsWith('cf_state=')) ?? '';
};
const cookieValue = (res: request.Response) =>
  cookieOf(res).split(';')[0].slice('cf_state='.length);

const ROUTES: [Method, string][] = [
  ['get', `${BASE}/connect`],
  ['get', `${BASE}/callback`],
  ['get', `${BASE}/connections`],
  ['delete', `${BASE}/connections/${randomUUID()}`],
];

describe('access', () => {
  it.each(ROUTES)('%s %s is a 404 when not configured or switched off', async (method, path) => {
    for (const name of ['CLOUDFLARE_OAUTH_CLIENT_ID', 'CLOUDFLARE_ANALYTICS_ENABLED']) {
      vi.stubEnv(name, '');
      for (const res of [await call(method, path), await request(app)[method](path)]) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('CLOUDFLARE_DISABLED');
      }
      vi.stubEnv(name, ENV[name as keyof typeof ENV]);
    }
  });

  it.each(ROUTES)('%s %s is a 401 when signed out', async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
  });

  it('refuses connect and callback without the feature', async () => {
    grant();
    for (const res of [
      await call('get', `${BASE}/connect`).set('x-test-plan', 'free'),
      await callback().set('x-test-plan', 'free'),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('PLAN_REQUIRED');
    }
    expect(h.exchangeCode).not.toHaveBeenCalled();
  });

  it('lists and disconnects also without the feature', async () => {
    const id = seedConnection();
    const list = await call('get', `${BASE}/connections`).set('x-test-plan', 'free');
    expect(list.body.data).toHaveLength(1);
    const res = await call('delete', `${BASE}/connections/${id}`).set('x-test-plan', 'free');
    expect(res.status).toBe(200);
    expect(fakeDb.rows(connections)).toEqual([]);
  });

  it('refuses a member on connect, callback and disconnect, and shows the connections', async () => {
    grant();
    const id = seedConnection();
    const member = randomUUID();
    const cookie = stateCookieValue('good-state', member, '');
    for (const res of [
      await call('get', `${BASE}/connect`, member).set('x-test-owner', user),
      await callback(undefined, { as: member, cookie }).set('x-test-owner', user),
      await call('delete', `${BASE}/connections/${id}`, member).set('x-test-owner', user),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('OWNER_ONLY');
    }
    expect(fakeDb.rows(connections)).toHaveLength(1);
    const list = await call('get', `${BASE}/connections`, member).set('x-test-owner', user);
    expect(list.body.data).toEqual([expect.objectContaining({ id })]);
  });
});

describe('connect', () => {
  it('goes to Cloudflare with a state that the cookie binds to the user', async () => {
    const res = await call('get', `${BASE}/connect`);
    expect(res.status).toBe(302);
    const url = new URL(target(res));
    expect(url.origin + url.pathname).toBe('https://dash.cloudflare.com/oauth2/auth');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.test/api/cloudflare/callback');
    const state = url.searchParams.get('state')!;
    expect(Buffer.from(state, 'base64url')).toHaveLength(32);
    expect(cookieValue(res)).toBe(stateCookieValue(state, user, ''));
    for (const part of ['Max-Age=600', `Path=${BASE}`, 'HttpOnly', 'SameSite=Lax']) {
      expect(cookieOf(res)).toContain(part);
    }
  });

  it('keeps the id of a live site of the owner in the cookie, not in the URL', async () => {
    const site = seedDomain('example.com');
    const res = await call('get', `${BASE}/connect?domain=${site}`);
    const state = new URL(target(res)).searchParams.get('state')!;
    expect(cookieValue(res)).toBe(stateCookieValue(state, user, site));
    expect(target(res)).not.toContain(site);
  });

  it('leaves out any other domain without an error', async () => {
    const others = [
      seedDomain('theirs.com', { userId: randomUUID() }),
      seedDomain('archived.com', { archivedAt: new Date() }),
      randomUUID(),
      '../../evil',
      'https://evil.example',
    ];
    const queries = others.map((d) => `domain=${encodeURIComponent(d)}`);
    const twice = `domain=${seedDomain('mine.com')}&domain=x`;
    for (const query of [...queries, twice]) {
      const res = await call('get', `${BASE}/connect?${query}`);
      expect(res.status).toBe(302);
      const state = new URL(target(res)).searchParams.get('state')!;
      expect(cookieValue(res), query).toBe(stateCookieValue(state, user, ''));
    }
  });

  it('allows 20 starts in 15 minutes', async () => {
    for (let i = 0; i < 20; i++) {
      expect((await call('get', `${BASE}/connect`)).status).toBe(302);
    }
    const res = await call('get', `${BASE}/connect`);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('callback: refused', () => {
  const nothingStored = () => {
    expect(h.exchangeCode).not.toHaveBeenCalled();
    expect(fakeDb.rows(connections)).toEqual([]);
  };
  const STATE_ERROR = '/dashboard/domains?cf=error&reason=state';

  it('refuses a wrong state and clears the cookie', async () => {
    grant();
    const res = await callback({ code: 'c', state: 'other-state' });
    expect(target(res)).toBe(STATE_ERROR);
    expect(cookieOf(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
    nothingStored();
  });

  it('refuses the state of another user', async () => {
    grant();
    const res = await callback(undefined, { as: randomUUID() });
    expect(target(res)).toBe(STATE_ERROR);
    nothingStored();
  });

  it('refuses a cookie with another domain than the signed one', async () => {
    grant();
    const [state, , mac] = stateCookieValue('good-state', user, randomUUID()).split('.');
    for (const cookie of [
      `${state}.${randomUUID()}.${mac}`,
      `${state}..${mac}`,
      `${state}.${mac}`,
      state,
      '',
    ]) {
      const res = await callback(undefined, { cookie });
      expect(target(res), cookie).toBe(STATE_ERROR);
    }
    nothingStored();
  });

  it('works once: the browser has no cookie for a second use', async () => {
    const agent = request.agent(app);
    grant();
    const start = await agent.get(`${BASE}/connect`).set('x-test-user', user);
    const state = new URL(target(start)).searchParams.get('state')!;
    const finish = () =>
      agent.get(`${BASE}/callback`).query({ state, code: 'c' }).set('x-test-user', user);
    expect(target(await finish())).toContain('cf=connected');
    expect(target(await finish())).toBe(STATE_ERROR);
    expect(h.exchangeCode).toHaveBeenCalledTimes(1);
    expect(fakeDb.rows(connections)).toHaveLength(1);
  });

  it('Cancel gives `denied` on the page of the site, without the text of Cloudflare', async () => {
    const site = seedDomain('example.com');
    const res = await callback(
      { error: 'access_denied', error_description: CF_TEXT, code: 'c' },
      { domainId: site },
    );
    expect(target(res)).toBe(`/dashboard/domains/${site}?cf=error&reason=denied`);
    nothingStored();
  });

  it('a missing, long or refused code gives `exchange`', async () => {
    h.exchangeCode.mockRejectedValue(new CloudflareTokenEndpointError(400));
    for (const query of [{}, { code: 'x'.repeat(2049) }, { code: 'c' }]) {
      const res = await callback(query as Record<string, string>);
      expect(target(res)).toBe('/dashboard/domains?cf=error&reason=exchange');
    }
    expect(h.exchangeCode).toHaveBeenCalledTimes(1);
    expect(fakeDb.rows(connections)).toEqual([]);
  });

  it.each(['zone.read offline_access', 'analytics.read', ''])(
    'revokes an approval with the scopes "%s"',
    async (scope) => {
      grant({ scope });
      const res = await callback();
      expect(target(res)).toBe('/dashboard/domains?cf=error&reason=scope');
      expect(cf.revokeToken.mock.calls).toEqual([[REFRESH]]);
      expect(fakeDb.rows(connections)).toEqual([]);
      expect(h.loadNewCloudflareHistory).not.toHaveBeenCalled();
    },
  );
});

describe('callback: connected', () => {
  it('stores, links, tracks and goes back to the site that the cookie names', async () => {
    const site = seedDomain('example.com');
    seedDomain('other.org');
    cf.listZones.mockResolvedValue([cfZone('example.com'), cfZone('unrelated.net')]);
    grant();
    const query = { code: 'the-code', domain: randomUUID(), redirect: 'https://evil.example' };
    const res = await callback(query, { domainId: site });

    expect(target(res)).toBe(`/dashboard/domains/${site}?cf=connected&linked=1`);
    expect(h.exchangeCode).toHaveBeenCalledWith(
      'the-code',
      'https://app.test/api/cloudflare/callback',
    );
    expect(linkOf(site)).toBeDefined();
    expect(h.trackEvent.mock.calls.map(([e]) => e)).toEqual([
      { userId: user, eventType: 'cloudflare_connected', eventData: { zones: 2, linked: 1 } },
      { userId: user, eventType: 'cloudflare_zone_matched', eventData: { linked: 1 } },
    ]);
    expect(cf.revokeToken).not.toHaveBeenCalled();
  });

  it('starts the load after the links exist and does not wait for it', async () => {
    seedDomain('example.com');
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    let linksAtLoad = 0;
    h.loadNewCloudflareHistory.mockImplementation(() => {
      linksAtLoad = fakeDb.rows(links).length;
      return new Promise(() => {});
    });
    grant();
    expect(target(await callback())).toBe('/dashboard/domains?cf=connected&linked=1');
    expect(h.loadNewCloudflareHistory.mock.calls).toEqual([[user]]);
    expect(linksAtLoad).toBe(1);
  });

  it('accepts an answer without scopes, and tracks no match without a link', async () => {
    grant({ scope: null });
    expect(target(await callback())).toBe('/dashboard/domains?cf=connected&linked=0');
    expect(h.trackEvent.mock.calls.map(([e]) => e.eventType)).toEqual(['cloudflare_connected']);
  });

  it('gives `sync` when the zones cannot be linked, and keeps the connection', async () => {
    grant();
    // The save lists the zones first. After the second listing only the write of the links is left.
    cf.listZones.mockResolvedValueOnce([]).mockImplementationOnce(async () => {
      txState.failCommits = 1;
      return [];
    });
    expect(target(await callback())).toBe('/dashboard/domains?cf=error&reason=sync');
    expect(fakeDb.rows(connections)).toHaveLength(1);
    expect(cf.revokeToken).not.toHaveBeenCalled();
  });
});

describe('callback: the sites of this account only', () => {
  const matched = () =>
    h.trackEvent.mock.calls
      .map(([e]) => e)
      .filter((e) => e.eventType === 'cloudflare_zone_matched')
      .map((e) => e.eventData);
  /** An approval whose access ended, with the site that it links. It covers `acc-1`. */
  async function lostAccess(): Promise<string> {
    const site = seedDomain('example.com');
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    valid.add('refresh-secret-first');
    grant({ refreshToken: 'refresh-secret-first' });
    await callback();
    fakeDb.rows(connections)[0].status = 'revoked';
    Object.assign(linkOf(site)!, { historyLoadedAt: new Date(), lastError: 'access_lost' });
    h.trackEvent.mockClear();
    return site;
  }

  it('does not count an old link after a connect to the wrong account', async () => {
    const site = await lostAccess();
    cf.listZones.mockResolvedValue([cfZone('unrelated.net', { accountId: 'acc-2' })]);
    grant();
    expect(target(await callback())).toBe('/dashboard/domains?cf=connected&linked=0');
    expect(matched()).toEqual([]);
    expect(linkOf(site)?.lastError).toBe('access_lost');
  });

  it('counts the site after a reconnect with the right account, and ends its lost access', async () => {
    const site = await lostAccess();
    grant();
    expect(target(await callback())).toBe('/dashboard/domains?cf=connected&linked=1');
    expect(matched()).toEqual([{ linked: 1 }]);
    expect(fakeDb.rows(connections)).toHaveLength(1);
    expect(linkOf(site)?.lastError).toBeNull();
  });

  it('says how many sites another active account links already', async () => {
    const first = seedConnection();
    for (const name of ['example.com', 'second.com']) {
      seedLink(seedDomain(name), seedZone(first, name));
    }
    const zones = [cfZone('example.com'), cfZone('second.com')];
    cf.listZones.mockResolvedValue(zones);
    grant();
    expect(target(await callback())).toBe('/dashboard/domains?cf=connected&linked=0&already=2');
    expect(matched()).toEqual([]);
    expect(h.trackEvent.mock.calls.map(([e]) => e)).toEqual([
      { userId: user, eventType: 'cloudflare_connected', eventData: { zones: 2, linked: 0 } },
    ]);
  });

  it('says how many paused sites are in the account when it links no site', async () => {
    seedDomain('example.com', { pausedAt: new Date() });
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    grant();
    expect(target(await callback())).toBe('/dashboard/domains?cf=connected&linked=0&paused=1');
  });

  it('says nothing about paused sites when it links another site', async () => {
    seedDomain('example.com');
    seedDomain('blog.example.com', { pausedAt: new Date() });
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    grant();
    expect(target(await callback())).toBe('/dashboard/domains?cf=connected&linked=1');
  });

  it('answers without a count when only the count fails, and the load still starts', async () => {
    seedDomain('example.com');
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    grant();
    const select = vi.spyOn(db, 'select');
    h.loadNewCloudflareHistory.mockImplementation(async () => {
      select.mockImplementation(() => {
        throw new Error(CF_TEXT);
      });
      return 0;
    });
    try {
      expect(target(await callback())).toBe('/dashboard/domains?cf=connected');
    } finally {
      select.mockRestore();
    }
    expect(fakeDb.rows(links)).toHaveLength(1);
    expect(h.trackEvent).not.toHaveBeenCalled();
    expect(loggedText()).toContain('counting the linked sites failed');
  });
});

describe('callback: the save fails', () => {
  const EXCHANGE_ERROR = '/dashboard/domains?cf=error&reason=exchange';

  it('revokes the new approval when it is not stored', async () => {
    grant();
    txState.failCommits = 1;
    expect(target(await callback())).toBe(EXCHANGE_ERROR);
    expect(cf.revokeToken.mock.calls).toEqual([[REFRESH]]);
    expect(h.loadNewCloudflareHistory).not.toHaveBeenCalled();
  });

  it('revokes the access token when Cloudflare sent no refresh token', async () => {
    grant({ refreshToken: null });
    expect(target(await callback())).toBe(EXCHANGE_ERROR);
    expect(cf.revokeToken.mock.calls).toEqual([[ACCESS]]);
  });

  it('goes on without a revoke when only the answer of the commit was lost', async () => {
    grant();
    txState.loseAnswer = true;
    expect(target(await callback())).toBe('/dashboard/domains?cf=connected&linked=0');
    expect(cf.revokeToken).not.toHaveBeenCalled();
    expect(fakeDb.rows(connections)).toHaveLength(1);
  });

  it('does not revoke when it cannot tell if the approval is stored', async () => {
    grant();
    txState.failCommits = 1;
    const select = vi.spyOn(db, 'select');
    txState.afterRollback = () =>
      void select.mockImplementation(() => {
        throw new Error(`no answer for ${REFRESH}`);
      });
    try {
      expect(target(await callback())).toBe(EXCHANGE_ERROR);
      expect(cf.revokeToken).not.toHaveBeenCalled();
    } finally {
      select.mockRestore();
    }
  });
});

describe('callback: a slow Cloudflare', () => {
  const BUDGET_MS = 20_000;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  });

  /** A step that starts, then waits for the test. */
  function slowStep<T>() {
    let started!: () => void;
    let end!: { resolve: (value: T) => void; reject: (err: Error) => void };
    const running = new Promise<void>((resolve) => (started = resolve));
    const result = new Promise<T>((resolve, reject) => (end = { resolve, reject }));
    const step = () => (started(), result);
    return { step, running, ...end };
  }
  /** The zone step after the save hangs. The save itself lists the zones first. */
  function slowZones() {
    seedDomain('example.com');
    grant();
    const zones = slowStep<ReturnType<typeof cfZone>[]>();
    cf.listZones.mockResolvedValueOnce([]).mockImplementationOnce(zones.step);
    return zones;
  }
  /** Sends the request now. Supertest is lazy. */
  const start = (site?: string) => callback(undefined, { domainId: site }).then((res) => res);

  it('answers `connected` without a count when the zones take too long, then goes on', async () => {
    const zones = slowZones();
    const site = seedDomain('other.org');
    const answer = start(site);
    await zones.running;
    await vi.advanceTimersByTimeAsync(BUDGET_MS);
    expect(target(await answer)).toBe(`/dashboard/domains/${site}?cf=connected`);
    expect(h.trackEvent).not.toHaveBeenCalled();

    zones.resolve([cfZone('example.com')]);
    await vi.waitFor(() => expect(h.loadNewCloudflareHistory).toHaveBeenCalledWith(user));
    expect(fakeDb.rows(links)).toHaveLength(1);
    expect(h.trackEvent).toHaveBeenCalledTimes(2);
  });

  it('logs a label when the zone step fails after the answer', async () => {
    const zones = slowZones();
    const answer = start();
    await zones.running;
    await vi.advanceTimersByTimeAsync(BUDGET_MS);
    await answer;
    txState.failCommits = 1;
    zones.resolve([]);
    await vi.waitFor(() => expect(loggedText()).toContain('linking Cloudflare zones failed'));
    expect(h.loadNewCloudflareHistory).not.toHaveBeenCalled();
  });

  const approval = { accessToken: ACCESS, refreshToken: REFRESH, expiresInS: 3600, scope: null };

  it('answers `exchange` when the exchange takes too long, and stores a late approval', async () => {
    const exchange = slowStep<typeof approval>();
    h.exchangeCode.mockImplementation(exchange.step);
    const answer = start();
    await exchange.running;
    await vi.advanceTimersByTimeAsync(BUDGET_MS);
    expect(target(await answer)).toBe('/dashboard/domains?cf=error&reason=exchange');
    expect(fakeDb.rows(connections)).toEqual([]);

    valid.add(REFRESH);
    exchange.resolve(approval);
    await vi.waitFor(() => expect(h.loadNewCloudflareHistory).toHaveBeenCalled());
    expect(fakeDb.rows(connections)).toHaveLength(1);
    expect(cf.revokeToken).not.toHaveBeenCalled();
  });

  it('revokes a late approval that cannot be stored', async () => {
    const exchange = slowStep<typeof approval>();
    h.exchangeCode.mockImplementation(exchange.step);
    const answer = start();
    await exchange.running;
    await vi.advanceTimersByTimeAsync(BUDGET_MS);
    await answer;
    txState.failCommits = 1;
    exchange.resolve(approval);
    await vi.waitFor(() => expect(cf.revokeToken.mock.calls).toEqual([[REFRESH]]));
    expect(fakeDb.rows(connections)).toEqual([]);
  });

  it('does not answer a second time after the request timeout', async () => {
    const zones = slowZones();
    const answer = start();
    await zones.running;
    timeOut();
    expect((await answer).status).toBe(408);
    zones.resolve([cfZone('example.com')]);
    await vi.waitFor(() => expect(h.loadNewCloudflareHistory).toHaveBeenCalled());
    // The answer of the route comes in the next turns. A throw there fails the test run.
    await new Promise((resolve) => setImmediate(resolve));
    expect(loggedText()).not.toContain('failed');
  });

  it('does not hold the `scope` answer for the revoke', async () => {
    grant({ scope: 'zone.read' });
    cf.revokeToken.mockReturnValue(new Promise(() => {}));
    expect(target(await start())).toBe('/dashboard/domains?cf=error&reason=scope');
  });
});

describe('after the request timeout', () => {
  /** The request is answered while it reads the database. */
  async function timedOut(method: Method, path: string, failing = false) {
    const real = db.select.bind(db);
    const select = vi.spyOn(db, 'select').mockImplementation((fields) => {
      timeOut();
      select.mockRestore();
      if (failing) throw new Error(CF_TEXT);
      return real(fields);
    });
    const res = await call(method, path);
    await new Promise((resolve) => setImmediate(resolve));
    return res.status;
  }

  it('connect and connections do not answer again', async () => {
    const site = seedDomain('example.com');
    expect(await timedOut('get', `${BASE}/connect?domain=${site}`)).toBe(408);
    expect(await timedOut('get', `${BASE}/connections`)).toBe(408);
    expect(loggedText()).not.toContain('failed');
    expect(await timedOut('get', `${BASE}/connections`, true)).toBe(408);
    expect(loggedText()).toContain('listing Cloudflare connections failed');
  });

  it('disconnect does not answer again', async () => {
    const id = seedConnection();
    cf.revokeToken.mockImplementation(async () => timeOut());
    expect((await call('delete', `${BASE}/connections/${id}`)).status).toBe(408);
    await new Promise((resolve) => setImmediate(resolve));
    expect(loggedText()).not.toContain('failed');
  });
});

describe('connections', () => {
  it('lists the own connections without a token or an error text', async () => {
    const id = seedConnection({ status: 'revoked', lastError: CF_TEXT });
    const site = seedDomain('example.com');
    seedLink(site, seedZone(id, 'example.com'));
    seedConnection({ userId: randomUUID() });
    const res = await call('get', `${BASE}/connections`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: [
        {
          id,
          label: 'Acme',
          status: 'revoked',
          zones: [{ name: 'example.com', domainIds: [site] }],
        },
      ],
    });
  });

  it('answers 503 with an envelope when the database fails', async () => {
    const select = vi.spyOn(db, 'select').mockImplementation(() => {
      throw new Error(CF_TEXT);
    });
    try {
      const res = await call('get', `${BASE}/connections`);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(JSON.stringify(res.body)).not.toContain(CF_TEXT);
    } finally {
      select.mockRestore();
    }
  });
});

describe('disconnect', () => {
  it('removes the own connection and revokes its token', async () => {
    const id = seedConnection();
    const token = storedToken(id);
    const res = await call('delete', `${BASE}/connections/${id}`);
    expect(res.body).toEqual({ success: true });
    expect(cf.revokeToken.mock.calls).toEqual([[token]]);
    expect(fakeDb.rows(connections)).toEqual([]);
  });

  it('is a 404 for the connection of another user and for an id that is no UUID', async () => {
    const theirs = seedConnection({ userId: randomUUID() });
    for (const id of [theirs, randomUUID(), 'not-a-uuid']) {
      const res = await call('delete', `${BASE}/connections/${id}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect(fakeDb.rows(connections)).toHaveLength(1);
    expect(cf.revokeToken).not.toHaveBeenCalled();
  });
});
