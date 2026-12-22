import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/**
 * The gap and brief routes: the guards, their order, the bodies and the error
 * codes. The domains are rows of the in-memory database. The brief store and the
 * LLM are fakes.
 */
const h = vi.hoisted(() => ({
  query: vi.fn(),
  getGapList: vi.fn(),
  createBrief: vi.fn(),
  getBrief: vi.fn(),
  markDone: vi.fn(),
  dismiss: vi.fn(),
  createTrackingLlm: vi.fn(),
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({
  db: (await import('../tests/helpers/fakeDrizzle')).fakeDb.db,
  pool: { query: h.query },
}));
vi.mock('../auth', () => ({
  authenticateToken: (req: any, res: any, next: any) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).json({ message: 'No authentication token provided' });
    const owner = req.headers['x-test-owner'];
    // A team member on the free plan of an owner on `x-test-plan`: other id, other plan.
    if (owner) {
      withMemberAccount(
        req,
        { id, plan: 'free', role: 'user' },
        { id: owner, plan: req.headers['x-test-plan'] ?? 'pro', role: 'user' },
      );
    } else {
      withOwnerAccount(req, { id, plan: req.headers['x-test-plan'] ?? 'pro', role: 'user' });
    }
    next();
  },
}));
vi.mock('../services/aiTracking/llm', async () => ({
  ...(await vi.importActual<object>('../services/aiTracking/llm')),
  createTrackingLlm: h.createTrackingLlm,
}));
vi.mock('../services/aiGaps/briefs', async () => ({
  ...(await vi.importActual<object>('../services/aiGaps/briefs')),
  getGapList: h.getGapList,
  createBrief: h.createBrief,
  getBrief: h.getBrief,
  markDone: h.markDone,
  dismiss: h.dismiss,
}));

import { domains } from '@shared/schemas/domains';
import { fakeDb } from '../tests/helpers/fakeDrizzle';
import { BriefError } from '../services/aiGaps/briefs';
import aiGapsRouter from './aiGaps';
import { withMemberAccount, withOwnerAccount } from '../tests/helpers/fakeAccount';

const ENV = { CLORO_API_KEY: randomUUID(), AI_TRACKING_ENABLED: '1' };
const BRIEF_ID = '44444444-4444-4444-8444-444444444444';
const ARTICLE = 'https://a.example/post';
const LIST = {
  weekStart: '2026-12-14',
  builtAt: '2026-12-15T04:00:00.000Z',
  places: [],
  briefs: [],
};
const VIEW = { id: BRIEF_ID, placeKey: ARTICLE, status: 'open', prove: null };

const app = express();
app.use(express.json());
app.use(aiGapsRouter);

let user: string;
let domainId: string;

interface CallOptions {
  as?: string | null;
  plan?: string;
  body?: object;
}
function call(method: 'get' | 'post' | 'patch', path: string, o: CallOptions = {}) {
  const as = o.as === undefined ? user : o.as;
  let req = request(app)[method](path);
  if (as) req = req.set('x-test-user', as);
  if (o.plan) req = req.set('x-test-plan', o.plan);
  return method === 'get' ? req : req.send(o.body ?? {});
}
const base = (id = domainId) => `/api/domains/${id}/ai-visibility`;
const make = (placeKey: string = ARTICLE, o: CallOptions = {}) =>
  call('post', `${base()}/briefs`, { body: { placeKey }, ...o });
const patch = (body: object, o: CallOptions = {}) =>
  call('patch', `${base()}/briefs/${BRIEF_ID}`, { body, ...o });

type DomainCall = (id: string, o?: CallOptions) => ReturnType<typeof call>;
const DOMAIN_ROUTES: [string, DomainCall][] = [
  ['gaps', (id, o) => call('get', `${base(id)}/gaps`, o)],
  [
    'make a brief',
    (id, o) => call('post', `${base(id)}/briefs`, { body: { placeKey: ARTICLE }, ...o }),
  ],
  ['one brief', (id, o) => call('get', `${base(id)}/briefs/${BRIEF_ID}`, o)],
  [
    'done or dismiss',
    (id, o) =>
      call('patch', `${base(id)}/briefs/${BRIEF_ID}`, { body: { action: 'dismiss' }, ...o }),
  ],
];
const SERVICES = ['getGapList', 'createBrief', 'getBrief', 'markDone', 'dismiss'] as const;
const expectNoService = () => {
  for (const name of SERVICES) expect(h[name], name).not.toHaveBeenCalled();
  expect(h.createTrackingLlm).not.toHaveBeenCalled();
};

const seedDomain = (over: Record<string, unknown> = {}) =>
  fakeDb.seed(domains, {
    userId: user,
    hostname: 'example.com',
    verificationStatus: 'verified',
    archivedAt: null,
    ...over,
  }).id as string;

beforeEach(() => {
  Object.assign(process.env, ENV);
  fakeDb.reset();
  user = randomUUID();
  domainId = seedDomain();
  for (const mock of Object.values(h)) mock.mockReset();
  h.query.mockResolvedValue({ rows: [] });
  h.getGapList.mockResolvedValue({ ...LIST, briefsLeft: 3, monthLabel: 'December' });
  h.createBrief.mockResolvedValue(VIEW);
  h.getBrief.mockResolvedValue(VIEW);
  h.markDone.mockResolvedValue({ ...VIEW, status: 'done' });
  h.dismiss.mockResolvedValue({ ...VIEW, status: 'dismissed' });
  h.createTrackingLlm.mockReturnValue({ complete: vi.fn() });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const key of Object.keys(ENV)) delete process.env[key];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the guards of every route', () => {
  it('answers 404 AI_TRACKING_DISABLED when switched off, before auth', async () => {
    delete process.env.AI_TRACKING_ENABLED;
    for (const [name, run] of DOMAIN_ROUTES) {
      const res = await run(domainId, { as: null });
      expect(res.status, name).toBe(404);
      expect(res.body.error.code, name).toBe('AI_TRACKING_DISABLED');
    }
    expectNoService();
  });

  it('answers 404 NOT_FOUND without a vendor key, before auth', async () => {
    delete process.env.CLORO_API_KEY;
    for (const [name, run] of DOMAIN_ROUTES) {
      const res = await run(domainId, { as: null });
      expect(res.status, name).toBe(404);
      expect(res.body.error.code, name).toBe('NOT_FOUND');
    }
  });

  it('answers 401 when signed out', async () => {
    for (const [name, run] of DOMAIN_ROUTES) {
      expect((await run(domainId, { as: null })).status, name).toBe(401);
    }
    expectNoService();
  });

  it('a domain of another user is 404 on every route, before the plan check', async () => {
    const ids = [
      seedDomain({ userId: randomUUID() }),
      seedDomain({ archivedAt: new Date() }),
      randomUUID(),
      'not-a-uuid',
    ];
    for (const id of ids) {
      for (const [name, run] of DOMAIN_ROUTES) {
        for (const plan of ['pro', 'free']) {
          const res = await run(id, { plan });
          expect(res.status, `${name} ${id}`).toBe(404);
          expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'No such domain.' });
        }
      }
    }
    expectNoService();
  });

  it('a free user gets 403 PLAN_REQUIRED on every route', async () => {
    for (const [name, run] of DOMAIN_ROUTES) {
      const res = await run(domainId, { plan: 'free' });
      expect(res.status, name).toBe(403);
      expect(res.body.error.code, name).toBe('PLAN_REQUIRED');
    }
    expectNoService();
  });

  it('an invalid body of a foreign domain is 404, not 400', async () => {
    const res = await call('post', `${base(randomUUID())}/briefs`, { body: {} });
    expect(res.status).toBe(404);
  });

  it('answers 429 after 120 requests of one user', async () => {
    for (let i = 0; i < 120; i++) await call('get', `${base()}/gaps`);
    const res = await call('get', `${base()}/gaps`);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('GET gaps', () => {
  it('returns the list of the domain', async () => {
    const res = await call('get', `${base()}/gaps`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { ...LIST, briefsLeft: 3, monthLabel: 'December' },
    });
    expect(h.getGapList).toHaveBeenCalledWith(domainId, expect.any(Date));
  });

  it('a failed read is 503 and logs no message', async () => {
    h.getGapList.mockRejectedValue(new Error('secret detail'));
    const res = await call('get', `${base()}/gaps`);
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain('secret detail');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('secret detail');
  });
});

describe('a team member of the account', () => {
  it('makes a brief for an owner site and the service gets the owner id', async () => {
    const actor = randomUUID();
    const res = await request(app)
      .post(`${base()}/briefs`)
      .set('x-test-user', actor)
      .set('x-test-owner', user)
      .send({ placeKey: ARTICLE });

    expect(res.status).toBe(200);
    expect(h.createBrief).toHaveBeenCalledWith(
      user,
      domainId,
      ARTICLE,
      expect.anything(),
      expect.any(Date),
    );
  });
});

describe('POST briefs', () => {
  it('returns the brief for the user, the domain and the place', async () => {
    const res = await make();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: VIEW });
    expect(h.createBrief).toHaveBeenCalledWith(
      user,
      domainId,
      ARTICLE,
      expect.anything(),
      expect.any(Date),
    );
  });

  // 3c: a paused site (plan limit) starts no paid work. The plan, the brief and the LLM stay untouched.
  it('is 409 SITE_PAUSED for a paused site, before the body and the LLM', async () => {
    domainId = seedDomain({ pausedAt: new Date() });
    const res = await make();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SITE_PAUSED');
    expect(res.body.error.message).toBe(
      'This site is paused. Your plan has fewer sites than your account. Pick the sites to keep on the Sites page.',
    );
    expectNoService();
  });

  it('refuses a body without a place key, with an empty one or with one over 2100 chars', async () => {
    for (const body of [{}, { placeKey: '' }, { placeKey: 5 }, { placeKey: 'x'.repeat(2101) }]) {
      const res = await call('post', `${base()}/briefs`, { body });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(h.createBrief).not.toHaveBeenCalled();
  });

  it('accepts a place key of 2100 chars', async () => {
    expect((await make('x'.repeat(2100))).status).toBe(200);
  });

  it('is 503 LLM_UNAVAILABLE without an LLM', async () => {
    h.createTrackingLlm.mockReturnValue(null);
    const res = await make();
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LLM_UNAVAILABLE');
    expect(h.createBrief).not.toHaveBeenCalled();
  });

  it('LIMIT is 409 BRIEF_LIMIT and names the next month', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:30:00Z') });
    h.createBrief.mockRejectedValue(new BriefError('LIMIT'));
    const res = await make();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BRIEF_LIMIT');
    expect(res.body.error.message).toBe(
      'You used 4 plans for this site this month. Make the next one in January.',
    );
  });

  it('the other errors have their codes', async () => {
    const cases: [ConstructorParameters<typeof BriefError>[0], number, string][] = [
      ['OPEN_BRIEF', 409, 'BRIEF_EXISTS'],
      ['NOT_IN_LIST', 400, 'NOT_A_GAP'],
      ['BUSY', 409, 'BRIEF_IN_PROGRESS'],
      ['WRITE_FAILED', 502, 'BRIEF_FAILED'],
    ];
    for (const [code, status, apiCode] of cases) {
      h.createBrief.mockRejectedValueOnce(new BriefError(code));
      const res = await make();
      expect(res.status, code).toBe(status);
      expect(res.body.error.code, code).toBe(apiCode);
    }
  });

  it('a failed write says that it does not count', async () => {
    h.createBrief.mockRejectedValue(new BriefError('WRITE_FAILED'));
    const res = await make();
    expect(res.body.error.message).toBe(
      'Could not write the plan. Try again in a few minutes. It does not count.',
    );
  });

  it('an unknown error is 500 and leaks nothing', async () => {
    h.createBrief.mockRejectedValue(new Error('secret detail'));
    const res = await make();
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('secret detail');
  });

  it('answers 429 on the 11th brief request of an hour', async () => {
    for (let i = 0; i < 10; i++) expect((await make()).status).toBe(200);
    const res = await make();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(h.createBrief).toHaveBeenCalledTimes(10);
    // Another user is not limited, and the reads of this user still work.
    expect((await call('get', `${base()}/gaps`)).status).toBe(200);
  });
});

describe('GET one brief', () => {
  it('returns the brief', async () => {
    const res = await call('get', `${base()}/briefs/${BRIEF_ID}`);
    expect(res.body).toEqual({ success: true, data: VIEW });
    expect(h.getBrief).toHaveBeenCalledWith(domainId, BRIEF_ID);
  });

  it('a brief of another domain is 404', async () => {
    h.getBrief.mockResolvedValue(null);
    const res = await call('get', `${base()}/briefs/${BRIEF_ID}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('an id that is not a UUID is 404 without a read', async () => {
    expect((await call('get', `${base()}/briefs/1`)).status).toBe(404);
    expect(h.getBrief).not.toHaveBeenCalled();
  });
});

describe('PATCH one brief', () => {
  it('Done takes an optional URL', async () => {
    const res = await patch({ action: 'done', resultUrl: 'https://a.example/new' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('done');
    expect(h.markDone).toHaveBeenLastCalledWith(
      domainId,
      BRIEF_ID,
      'https://a.example/new',
      expect.any(Date),
    );
    await patch({ action: 'done' });
    expect(h.markDone).toHaveBeenLastCalledWith(domainId, BRIEF_ID, null, expect.any(Date));
    await patch({ action: 'done', resultUrl: '  ' });
    expect(h.markDone).toHaveBeenLastCalledWith(domainId, BRIEF_ID, null, expect.any(Date));
  });

  it('Dismiss takes no URL', async () => {
    const res = await patch({ action: 'dismiss' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('dismissed');
    expect(h.dismiss).toHaveBeenCalledWith(domainId, BRIEF_ID, expect.any(Date));
  });

  it('refuses a bad body', async () => {
    const bodies = [{}, { action: 'close' }, { action: 'done', resultUrl: 'x'.repeat(2101) }];
    for (const body of [...bodies, { action: 'done', resultUrl: 5 }]) {
      const res = await patch(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(h.markDone).not.toHaveBeenCalled();
    expect(h.dismiss).not.toHaveBeenCalled();
  });

  it('an id that is not a UUID is 404', async () => {
    const res = await call('patch', `${base()}/briefs/1`, { body: { action: 'dismiss' } });
    expect(res.status).toBe(404);
    expect(h.dismiss).not.toHaveBeenCalled();
  });

  it('maps the errors of the store', async () => {
    const cases: [ConstructorParameters<typeof BriefError>[0], number, string][] = [
      ['NOT_FOUND', 404, 'NOT_FOUND'],
      ['NOT_OPEN', 409, 'BRIEF_NOT_OPEN'],
      ['URL_REQUIRED', 400, 'INVALID_URL'],
      ['URL_INVALID', 400, 'INVALID_URL'],
      ['URL_WRONG_HOST', 400, 'INVALID_URL'],
      ['URL_WRONG_THREAD', 400, 'INVALID_URL'],
    ];
    for (const [code, status, apiCode] of cases) {
      h.markDone.mockRejectedValueOnce(new BriefError(code));
      const res = await patch({ action: 'done', resultUrl: 'https://a.example' });
      expect(res.status, code).toBe(status);
      expect(res.body.error.code, code).toBe(apiCode);
    }
    h.dismiss.mockRejectedValueOnce(new BriefError('NOT_OPEN'));
    expect((await patch({ action: 'dismiss' })).status).toBe(409);
  });

  it('a share link as the link of a reply is 400 with the message of the thread rule', async () => {
    h.markDone.mockRejectedValueOnce(new BriefError('URL_WRONG_THREAD'));
    const res = await patch({ action: 'done', resultUrl: 'https://reddit.com/r/saas/s/AbCd' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_URL');
    expect(res.body.error.message).toBe('Use the link of your reply in this thread.');
  });
});
