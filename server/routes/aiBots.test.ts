import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/** The bot visits of a site and the blocks on purpose, on the in-memory database. */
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
}));
vi.mock('../services/analyticsService', () => ({ trackEvent: vi.fn() }));
vi.mock('../jobs/cloudflareSync', () => ({ loadNewCloudflareHistory: vi.fn() }));
vi.mock('../auth', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a stand-in for the middleware
  authenticateToken: (req: any, res: any, next: any) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).json({ message: 'No authentication token provided' });
    const plan = req.headers['x-test-plan'] ?? 'internal';
    const owner = req.headers['x-test-owner'];
    // A member has a free plan of their own. The plan of the owner must count.
    if (owner) withMemberAccount(req, { id, plan: 'free' }, { id: owner, plan });
    else withOwnerAccount(req, { id, plan });
    next();
  },
}));

import { aiBotIntentionalBlocks as blocks } from '@shared/schemas/aiBots';
import { withMemberAccount, withOwnerAccount } from '../tests/helpers/fakeAccount';
import {
  db,
  loggedText,
  seedConnection,
  seedDomain,
  seedLink,
  seedZone,
  useFakeCloudflare,
  user,
} from '../tests/helpers/fakeCloudflare';
import { fakeDb } from '../tests/helpers/fakeDrizzle';
import aiBotsRouter from './aiBots';

useFakeCloudflare();

const ENV = {
  CLOUDFLARE_OAUTH_CLIENT_ID: 'client-id',
  CLOUDFLARE_OAUTH_CLIENT_SECRET: 'client-secret',
  CLOUDFLARE_ANALYTICS_ENABLED: '1',
};
const DB_TEXT = 'no answer for 192.0.2.77';

/** Answers the running request as the global request timeout does. */
let timeOut: () => void;
const app = express();
app.use((_req, res, next) => {
  timeOut = () => void res.status(408).json({ message: 'Request timeout' });
  next();
});
app.use(aiBotsRouter);

type Method = 'get' | 'put' | 'delete';
const viewPath = (id: string) => `/api/domains/${id}/ai-bots`;
const blockPath = (id: string, bot = 'GPTBot') => `${viewPath(id)}/blocks/${bot}`;
const call = (method: Method, path: string, as = user) =>
  request(app)[method](path).set('x-test-user', as);
/** Every route of this file for one site. */
const routes = (id: string): [Method, string][] => [
  ['get', viewPath(id)],
  ['put', blockPath(id)],
  ['delete', blockPath(id)],
];

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('access', () => {
  it('is a 404 on every route when not configured or switched off, signed in or not', async () => {
    for (const name of ['CLOUDFLARE_OAUTH_CLIENT_ID', 'CLOUDFLARE_ANALYTICS_ENABLED']) {
      vi.stubEnv(name, '');
      for (const [method, path] of routes(seedDomain(`${name}.com`))) {
        for (const res of [await call(method, path), await request(app)[method](path)]) {
          expect(res.status).toBe(404);
          expect(res.body.error.code).toBe('CLOUDFLARE_DISABLED');
        }
      }
      vi.stubEnv(name, ENV[name as keyof typeof ENV]);
    }
  });

  it('is a 401 when signed out', async () => {
    for (const [method, path] of routes(seedDomain('example.com'))) {
      expect((await request(app)[method](path)).status).toBe(401);
    }
  });

  it('is a 403 PLAN_REQUIRED without the feature, also for a member', async () => {
    const site = seedDomain('example.com');
    for (const [method, path] of routes(site)) {
      for (const res of [
        await call(method, path).set('x-test-plan', 'agency50'),
        await call(method, path, randomUUID())
          .set('x-test-owner', user)
          .set('x-test-plan', 'agency50'),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('PLAN_REQUIRED');
      }
    }
    expect(fakeDb.rows(blocks)).toEqual([]);
  });

  it('is a 404 for a site of another user, an archived one and an id that is no UUID', async () => {
    const ids = [
      seedDomain('theirs.com', { userId: randomUUID() }),
      seedDomain('archived.com', { archivedAt: new Date() }),
      randomUUID(),
      'not-a-uuid',
    ];
    for (const [method, path] of ids.flatMap(routes)) {
      const res = await call(method, path);
      expect(res.status, path).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect(fakeDb.rows(blocks)).toEqual([]);
  });
});

describe('after the request timeout', () => {
  /** The request is answered while it reads the site. */
  const answerDuringRead = (failing: boolean) => {
    const real = db.select.bind(db);
    const select = vi.spyOn(db, 'select').mockImplementation((fields) => {
      timeOut();
      select.mockRestore();
      if (failing) throw new Error(DB_TEXT);
      return real(fields);
    });
  };

  it.each([false, true])('no route answers again (the read fails: %s)', async (failing) => {
    for (const [method, path] of routes(seedDomain('example.com'))) {
      answerDuringRead(failing);
      expect((await call(method, path)).status).toBe(408);
      // A throw in a later turn fails the test run.
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(loggedText().includes('AI bot visits route failed')).toBe(failing);
  });
});

describe('GET /api/domains/:id/ai-bots', () => {
  it('gives the view to the owner and to a member, and no proxy may store it', async () => {
    const site = seedDomain('example.com');
    for (const res of [
      await call('get', viewPath(site)),
      await call('get', viewPath(site), randomUUID()).set('x-test-owner', user),
    ]) {
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, data: { state: 'not_connected' } });
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
  });

  it('says that the access is lost without a token or an error text', async () => {
    const site = seedDomain('example.com');
    const id = seedConnection({ status: 'revoked', lastError: DB_TEXT });
    seedLink(site, seedZone(id, 'example.com'), {
      historyLoadedAt: null,
      lastSyncedDay: null,
      lastError: 'cloudflare_error',
    });
    const res = await call('get', viewPath(site));
    expect(res.body.data).toMatchObject({ accessLost: true, syncError: true });
    expect(res.text).not.toContain(DB_TEXT);
    expect(res.text).not.toMatch(/token|cloudflare_error/i);
  });

  it('answers 503 with an envelope when the read fails, and logs no text of it', async () => {
    const site = seedDomain('example.com');
    vi.spyOn(db, 'select').mockImplementation(() => {
      throw new Error(DB_TEXT);
    });
    const res = await call('get', viewPath(site));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.text + loggedText()).not.toContain(DB_TEXT);
    expect(loggedText()).toContain(site);
  });

  it('allows 120 requests in 15 minutes', async () => {
    const site = seedDomain('example.com');
    for (let i = 0; i < 120; i++) expect((await call('get', viewPath(site))).status).toBe(200);
    const res = await call('get', viewPath(site));
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('/api/domains/:id/ai-bots/blocks/:bot', () => {
  it('a member marks a bot and takes the mark away, and a repeat changes nothing', async () => {
    const site = seedDomain('example.com');
    const member = randomUUID();
    const as = (method: Method) => call(method, blockPath(site), member).set('x-test-owner', user);
    for (let i = 0; i < 2; i++) {
      const res = await as('put');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true });
    }
    expect(fakeDb.rows(blocks)).toEqual([
      expect.objectContaining({ domainId: site, bot: 'GPTBot', createdBy: member }),
    ]);
    for (let i = 0; i < 2; i++) expect((await as('delete')).body).toEqual({ success: true });
    expect(fakeDb.rows(blocks)).toEqual([]);
  });

  it('is a 400 for a bot outside the catalog', async () => {
    const site = seedDomain('example.com');
    for (const method of ['put', 'delete'] as const) {
      const res = await call(method, blockPath(site, 'EvilBot'));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.text).not.toContain('EvilBot');
    }
    expect(fakeDb.rows(blocks)).toEqual([]);
  });

  it('answers 503 with an envelope when the write fails', async () => {
    const site = seedDomain('example.com');
    vi.spyOn(db, 'select').mockImplementation(() => {
      throw new Error(DB_TEXT);
    });
    const res = await call('put', blockPath(site));
    expect(res.status).toBe(503);
    expect(res.text + loggedText()).not.toContain(DB_TEXT);
  });
});
