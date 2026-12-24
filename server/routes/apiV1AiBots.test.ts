import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/**
 * The bot visits on the versioned API, on the in-memory database. Only the credential check is
 * stubbed: requireScope, the binding, the switch, the owner and the plan are the real code.
 */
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
// The in-memory database has no SQL aggregates.
vi.mock('../services/aiBots/pageSums', () => ({
  sumPageRows: async () => [
    {
      path: '/old',
      visits: 14,
      bots: ['ChatGPT-User'],
      lastReadDay: null,
      lastErrorDay: '2026-12-20',
      errorStatus: 404,
      errorVisits: 14,
    },
  ],
}));

const key = vi.hoisted(() => ({
  scopes: [] as string[],
  boundTo: null as string | null,
  plan: '',
  /** Set: the key belongs to a member with a free plan of their own. */
  member: null as string | null,
}));
vi.mock('../middleware/apiKeyAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../middleware/apiKeyAuth')>()),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a stand-in for the middleware
  apiKeyAuth: (req: any, _res: any, next: any) => {
    const owner = { id: user, role: 'user', plan: key.plan } as never;
    if (key.member) withMemberAccount(req, { id: key.member, plan: 'free' }, owner);
    else withOwnerAccount(req, owner);
    req.apiKey = { id: 'key-1', userId: user, scopes: key.scopes, domainId: key.boundTo };
    next();
  },
}));

import { aiBotDaily, aiBotSites, cloudflareDomainLinks } from '@shared/schemas/aiBots';
import { apiKeyAuth } from '../middleware/apiKeyAuth';
import { AiBotViewSchema } from '../openapi/aiBotSchemas';
import { lastSettledDay } from '../services/aiBots/days';
import { withMemberAccount, withOwnerAccount } from '../tests/helpers/fakeAccount';
import {
  db,
  loggedText,
  seedConnection,
  seedDomain,
  seedZone,
  useFakeCloudflare,
  user,
} from '../tests/helpers/fakeCloudflare';
import { fakeDb } from '../tests/helpers/fakeDrizzle';
import router from './apiV1AiBots';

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
app.use('/api/v1', apiKeyAuth as never, router);
const get = (id: string) => request(app).get(`/api/v1/domains/${id}/ai-bots`);

const switchOff = () => vi.stubEnv('CLOUDFLARE_ANALYTICS_ENABLED', '');

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  Object.assign(key, { scopes: ['domain:read'], boundTo: null, plan: 'internal', member: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the order of the checks', () => {
  it('1: a key without domain:read gets 403 FORBIDDEN, before all other checks', async () => {
    key.scopes = ['report:read'];
    switchOff();
    const res = await get('not-a-uuid');
    expect(res.status).toBe(403);
    expect(res.body.error.code).not.toBe('PLAN_REQUIRED');
    expect(res.body.error.message).toContain('domain:read');
  });

  it('2: a bad id gets 400, also when the switch is off', async () => {
    switchOff();
    const res = await get('not-a-uuid');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ID');
  });

  it('3: the switch gives 404 CLOUDFLARE_DISABLED, also for a site that does not exist', async () => {
    switchOff();
    const res = await get(randomUUID());
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('CLOUDFLARE_DISABLED');
  });

  it('4 and 5: a foreign, archived, missing or unbound site gives one 404, before the plan', async () => {
    key.plan = 'free';
    const foreign = seedDomain('theirs.com', { userId: randomUUID() });
    const archived = seedDomain('archived.com', { archivedAt: new Date() });
    const own = seedDomain('own.com');
    const answers = [await get(foreign), await get(archived), await get(randomUUID())];
    key.boundTo = seedDomain('bound.com');
    answers.push(await get(own));
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'No such domain.' });
    }
  });

  it('6: a plan without the feature gets 403 PLAN_REQUIRED, also for a member', async () => {
    const site = seedDomain('example.com');
    key.plan = 'agency50';
    for (const member of [null, randomUUID()]) {
      key.member = member;
      const res = await get(site);
      expect(res.status).toBe(403);
      expect(res.body.error).toEqual({
        code: 'PLAN_REQUIRED',
        message: 'AI bot visits are not part of your plan.',
      });
    }
  });
});

describe('GET /api/v1/domains/:id/ai-bots', () => {
  it('gives the view to the owner, to a member and to a key of this site', async () => {
    const site = seedDomain('example.com');
    const day = lastSettledDay(new Date());
    fakeDb.seed(cloudflareDomainLinks, {
      domainId: site,
      zoneRowId: seedZone(seedConnection(), 'example.com'),
      historyLoadedAt: new Date(),
      lastSyncedDay: day,
      hasTraffic: true,
      lastError: null,
    });
    fakeDb.seed(aiBotSites, { domainId: site, source: 'cloudflare', robotsBlockedBots: [] });
    fakeDb.seed(aiBotDaily, {
      domainId: site,
      source: 'cloudflare',
      date: day,
      bot: 'Claude-SearchBot',
      read: 20,
      refusedCloudflare: 610,
      refusedServer: 0,
      refusedStatus: 403,
      notFound: 0,
      serverError: 0,
      unconfirmed: 7,
      estimated: false,
    });
    const asOwner = await get(site);
    key.boundTo = site;
    const asBoundKey = await get(site);
    key.boundTo = null;
    key.member = randomUUID();
    const asMember = await get(site);
    for (const res of [asOwner, asBoundKey, asMember]) {
      expect(res.status).toBe(200);
      // The schema drops a field that the API reference does not describe.
      expect(AiBotViewSchema.parse(res.body.data)).toEqual(res.body.data);
      expect(res.body.data).toMatchObject({
        state: 'ok',
        range: { end: day },
        warnings: [
          {
            bot: 'Claude-SearchBot',
            visits: 610,
            status: 403,
            by: 'cloudflare',
            estimated: false,
          },
        ],
        pages: [
          {
            url: 'https://example.com/old',
            visits: 14,
            bots: ['ChatGPT-User'],
            problem: { kind: 'status', status: 404 },
          },
        ],
        unconfirmed: 7,
      });
      const search = res.body.data.groups.find((g: { group: string }) => g.group === 'search');
      expect(search.bots).toEqual([
        {
          bot: 'Claude-SearchBot',
          read: 20,
          refused: 610,
          refusedBy: 'cloudflare',
          errors: 0,
          block: 'none',
        },
      ]);
    }
  });

  it('answers 200 with a state and no range when there are no numbers', async () => {
    const res = await get(seedDomain('example.com'));
    expect(res.status).toBe(200);
    expect(AiBotViewSchema.parse(res.body.data)).toEqual(res.body.data);
    expect(res.body.data).toMatchObject({ state: 'not_connected', range: null, groups: [] });
  });

  it('gives and logs no text of a failed read', async () => {
    const site = seedDomain('example.com');
    vi.spyOn(db, 'select').mockImplementation(() => {
      throw new Error(DB_TEXT);
    });
    const res = await get(site);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(res.text + loggedText()).not.toContain(DB_TEXT);
    expect(loggedText()).toContain(site);
  });

  it.each([false, true])(
    'does not answer again after the request timeout (the read fails: %s)',
    async (failing) => {
      const site = seedDomain('example.com');
      const real = db.select.bind(db);
      const select = vi.spyOn(db, 'select').mockImplementation((fields) => {
        timeOut();
        select.mockRestore();
        if (failing) throw new Error(DB_TEXT);
        return real(fields);
      });
      expect((await get(site)).status).toBe(408);
      // A throw in a later turn fails the test run.
      await new Promise((resolve) => setImmediate(resolve));
    },
  );
});
