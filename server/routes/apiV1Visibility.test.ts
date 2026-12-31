import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/**
 * Agent access to the AI visibility list and its plans (phase 3d, Task 10).
 * The credential check is stubbed. requireScope, the binding and the plan check
 * stay real, so the 403 and 404 cases test the code that guards production.
 */
const h = vi.hoisted(() => ({
  getDomain: vi.fn(),
  getGapList: vi.fn(),
  createBrief: vi.fn(),
  getBrief: vi.fn(),
  markDone: vi.fn(),
  dismiss: vi.fn(),
  createTrackingLlm: vi.fn(),
  getOverview: vi.fn(),
  getProfileView: vi.fn(),
}));

vi.mock('../db', () => ({
  db: { select: vi.fn(), execute: vi.fn().mockResolvedValue({ rows: [] }) },
  pool: { query: vi.fn() },
}));
vi.mock('../storage', () => ({ storage: { getUser: vi.fn() } }));
vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<object>('../services/domainService');
  return { ...actual, getDomain: h.getDomain };
});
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

vi.mock('../services/aiTracking/views', () => ({
  getOverview: h.getOverview,
  getProfileView: h.getProfileView,
}));

let scopes: string[] = [];
let boundDomainId: string | null = null;
let userPlan = 'pro';
let userId = 'user-1';
let credentialKind: 'api_key' | 'oauth' = 'api_key';
/** Set: the key belongs to a member (free plan) of this owner, who has `userPlan`. */
let teamOwnerId: string | null = null;
vi.mock('../middleware/apiKeyAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../middleware/apiKeyAuth')>();
  return {
    ...actual,
    apiKeyAuth: (req: any, _res: any, next: any) => {
      if (teamOwnerId) {
        withMemberAccount(
          req,
          { id: userId, role: 'user', plan: 'free' },
          { id: teamOwnerId, role: 'user', plan: userPlan },
        );
      } else {
        withOwnerAccount(req, { id: userId, role: 'user', plan: userPlan });
      }
      req.apiKey = { id: 'key-1', userId, scopes, domainId: boundDomainId, kind: credentialKind };
      next();
    },
  };
});

import { BriefError } from '../services/aiGaps/briefs';
import { withMemberAccount, withOwnerAccount } from '../tests/helpers/fakeAccount';
import { DomainNotFoundError } from '../services/searchConsole/liveData';
import router from './apiV1Visibility';

const DOMAIN_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const PLAN_ID = '44444444-4444-4444-8444-444444444444';
const THREAD = 'https://www.reddit.com/r/seo/comments/abc123/some_thread/';
const LIST = { weekStart: '2026-12-14', places: [], briefsLeft: 4, monthLabel: 'December' };
const VIEW = { id: PLAN_ID, placeKey: THREAD, status: 'open', prove: null };
const OVERVIEW = {
  state: 'active',
  capacity: 'ok',
  nextCheck: '2027-01-01',
  latestWeek: null,
  series: [],
  markers: [],
  promptChanges: [],
  topSources: [],
  searchConsoleAvailable: false,
  progress: null,
  startLimit: null,
};
const RESULTS = {
  state: 'active',
  nextCheck: '2027-01-01',
  waitingFor: null,
  latestWeek: null,
  series: [],
  topSources: [],
  fixes: [],
  promptChanges: [],
  prompts: [],
};
const READ = ['domain:read'];
const WRITE = ['domain:read', 'content:write'];

const domain = (over: Record<string, unknown> = {}) => ({
  id: DOMAIN_ID,
  userId: 'user-1',
  hostname: 'example.com',
  verificationStatus: 'verified',
  archivedAt: null,
  pausedAt: null,
  ...over,
});

async function makeApp() {
  const { apiKeyAuth } = await import('../middleware/apiKeyAuth');
  const server = express();
  server.use(express.json());
  server.use('/api/v1', apiKeyAuth as never, router);
  return server;
}

const url = (id = DOMAIN_ID, rest = '') => `/api/v1/domains/${id}/visibility${rest}`;

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
  scopes = WRITE;
  boundDomainId = null;
  userPlan = 'pro';
  userId = 'user-1';
  credentialKind = 'api_key';
  teamOwnerId = null;
  process.env.CLORO_API_KEY = randomUUID();
  process.env.AI_TRACKING_ENABLED = '1';
  h.getDomain.mockResolvedValue(domain());
  h.getGapList.mockResolvedValue(LIST);
  h.createBrief.mockResolvedValue(VIEW);
  h.getBrief.mockResolvedValue(VIEW);
  h.markDone.mockResolvedValue({ ...VIEW, status: 'done' });
  h.dismiss.mockResolvedValue({ ...VIEW, status: 'dismissed' });
  h.getOverview.mockResolvedValue(OVERVIEW);
  h.getProfileView.mockResolvedValue({
    brandNames: [],
    country: null,
    language: null,
    prompts: [],
  });
  h.createTrackingLlm.mockReturnValue({ complete: vi.fn() });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  delete process.env.CLORO_API_KEY;
  delete process.env.AI_TRACKING_ENABLED;
  vi.restoreAllMocks();
});

describe('GET /domains/:id/visibility', () => {
  const read = async (query = '') => request(await makeApp()).get(url(DOMAIN_ID, query));

  it('returns the results of the last 12 weeks for a domain:read key', async () => {
    scopes = READ;
    const res = await read();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(RESULTS);
    expect(h.getOverview).toHaveBeenCalledWith('user-1', DOMAIN_ID, '12w');
    expect(h.getProfileView).toHaveBeenCalledWith(DOMAIN_ID, { finishedOnly: true });
  });

  it('takes the range', async () => {
    expect((await read('?range=all')).status).toBe(200);
    expect(h.getOverview).toHaveBeenCalledWith('user-1', DOMAIN_ID, 'all');
  });

  it('says that a site waits for its verification', async () => {
    h.getDomain.mockResolvedValue(domain({ verificationStatus: 'pending' }));
    expect((await read()).body.data.waitingFor).toBe('verification');
  });

  it('reads with the owner id for a key of a team member', async () => {
    userId = 'member-1';
    teamOwnerId = 'owner-1';
    h.getDomain.mockResolvedValue(domain({ userId: 'owner-1' }));
    expect((await read()).status).toBe(200);
    expect(h.getOverview).toHaveBeenCalledWith('owner-1', DOMAIN_ID, '12w');
  });

  it('refuses a key without domain:read', async () => {
    scopes = ['content:write'];
    const res = await read();
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(h.getOverview).not.toHaveBeenCalled();
  });

  it('answers 403 PLAN_REQUIRED for a Free owner', async () => {
    userPlan = 'free';
    const res = await read();
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
    expect(h.getOverview).not.toHaveBeenCalled();
  });

  it('answers the same 404 for a missing site, another account and a bound key', async () => {
    h.getDomain.mockResolvedValue(null);
    const missing = await read();
    h.getDomain.mockResolvedValue(domain({ userId: 'someone-else' }));
    const other = await read('?range=1y');
    h.getDomain.mockImplementation(async (id: string) => domain({ id }));
    boundDomainId = OTHER_ID;
    const bound = await read();
    for (const res of [missing, other, bound]) {
      expect(res.status).toBe(404);
      expect(res.body.error).toEqual(missing.body.error);
    }
    expect(h.getOverview).not.toHaveBeenCalled();
  });

  it('answers 404 when the site is gone during the read', async () => {
    h.getOverview.mockRejectedValue(new DomainNotFoundError());
    const res = await read();
    expect(res.status).toBe(404);
    expect(res.body.error.message).toBe('No such domain.');
  });

  it('answers 400 for an unknown range', async () => {
    const res = await read('?range=1y');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(h.getOverview).not.toHaveBeenCalled();
  });

  it('stays open for a paused site', async () => {
    h.getDomain.mockResolvedValue(domain({ pausedAt: new Date() }));
    expect((await read()).status).toBe(200);
  });
});

describe('GET /domains/:id/visibility/list', () => {
  it('returns the list for a domain:read key', async () => {
    scopes = READ;
    const res = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(LIST);
    expect(h.getGapList).toHaveBeenCalledWith(DOMAIN_ID, expect.any(Date));
  });

  it('refuses a key without domain:read', async () => {
    scopes = ['content:write'];
    const res = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(res.status).toBe(403);
    expect(h.getGapList).not.toHaveBeenCalled();
  });

  it('answers 404 for a key bound to another site', async () => {
    boundDomainId = OTHER_ID;
    h.getDomain.mockImplementation(async (id: string) =>
      id === OTHER_ID ? domain({ id: OTHER_ID, hostname: 'other.com' }) : domain(),
    );
    const res = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(res.status).toBe(404);
    expect(h.getGapList).not.toHaveBeenCalled();
  });

  it("answers 404 for another user's domain, the same as a missing one", async () => {
    h.getDomain.mockResolvedValue(domain({ userId: 'someone-else' }));
    const other = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    h.getDomain.mockResolvedValue(null);
    const missing = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(other.status).toBe(404);
    expect(other.body.error).toEqual(missing.body.error);
  });

  it('rejects an id that is not a UUID before the database', async () => {
    const res = await request(await makeApp()).get(url('not-a-uuid', '/list'));
    expect(res.status).toBe(400);
    expect(h.getDomain).not.toHaveBeenCalled();
  });

  it('answers 403 PLAN_REQUIRED for a Free owner', async () => {
    userPlan = 'free';
    const res = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
    expect(h.getGapList).not.toHaveBeenCalled();
  });

  it('answers 404 when tracking is not enabled', async () => {
    process.env.AI_TRACKING_ENABLED = '0';
    const res = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(res.status).toBe(404);
    expect(h.getGapList).not.toHaveBeenCalled();
  });
});

describe('a key of a team member', () => {
  beforeEach(() => {
    userId = 'member-1';
    teamOwnerId = 'owner-1';
    h.getDomain.mockResolvedValue(domain({ userId: 'owner-1' }));
  });

  it('reads the list of an owner site on the plan of the owner', async () => {
    const res = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(res.status).toBe(200);
    expect(h.getGapList).toHaveBeenCalledWith(DOMAIN_ID, expect.any(Date));
  });

  it('answers 403 PLAN_REQUIRED when the owner is on the Free plan', async () => {
    userPlan = 'free';
    const res = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
  });

  it('makes a plan on the owner id', async () => {
    const res = await request(await makeApp())
      .post(url(DOMAIN_ID, '/plans'))
      .send({ placeKey: THREAD });
    expect(res.status).toBe(200);
    expect(h.createBrief).toHaveBeenCalledWith(
      'owner-1',
      DOMAIN_ID,
      THREAD,
      expect.anything(),
      expect.any(Date),
    );
  });

  it('answers 404 for a site of the member row', async () => {
    h.getDomain.mockResolvedValue(domain({ userId: 'member-1' }));
    const res = await request(await makeApp()).get(url(DOMAIN_ID, '/list'));
    expect(res.status).toBe(404);
  });
});

describe('POST /domains/:id/visibility/plans', () => {
  const post = async (body: object = { placeKey: THREAD }) =>
    request(await makeApp())
      .post(url(DOMAIN_ID, '/plans'))
      .send(body);

  it('makes a plan with content:write', async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(VIEW);
    expect(h.createBrief).toHaveBeenCalledWith(
      'user-1',
      DOMAIN_ID,
      THREAD,
      expect.anything(),
      expect.any(Date),
    );
  });

  it('refuses a key with domain:read only, and starts no work', async () => {
    scopes = READ;
    const res = await post();
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('content:write');
    expect(h.createBrief).not.toHaveBeenCalled();
    expect(h.createTrackingLlm).not.toHaveBeenCalled();
  });

  it('refuses an OAuth grant made before the scope existed', async () => {
    // A stored grant keeps the scopes it had. Nothing widens it.
    credentialKind = 'oauth';
    scopes = ['analyze', 'report:read', 'report:list', 'usage:read', 'domain:read', 'site:analyze'];
    const res = await post();
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('content:write');
    expect(h.createBrief).not.toHaveBeenCalled();
  });

  it('answers 404 for a key bound to another site', async () => {
    boundDomainId = OTHER_ID;
    h.getDomain.mockResolvedValue(domain({ id: OTHER_ID }));
    const res = await post();
    expect(res.status).toBe(404);
    expect(h.createBrief).not.toHaveBeenCalled();
  });

  it('answers 403 PLAN_REQUIRED for a Free owner', async () => {
    userPlan = 'free';
    const res = await post();
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
    expect(h.createBrief).not.toHaveBeenCalled();
  });

  it('answers 409 for a paused site and starts no work', async () => {
    h.getDomain.mockResolvedValue(domain({ pausedAt: new Date() }));
    const res = await post();
    expect(res.status).toBe(409);
    expect(h.createBrief).not.toHaveBeenCalled();
  });

  it('answers 400 for a body without placeKey', async () => {
    const res = await post({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('answers 503 when no model is configured', async () => {
    h.createTrackingLlm.mockReturnValue(null);
    const res = await post();
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LLM_UNAVAILABLE');
  });

  it('answers 400 NOT_A_GAP with the web message for a place not in the list', async () => {
    h.createBrief.mockRejectedValue(new BriefError('NOT_IN_LIST'));
    const res = await post();
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NOT_A_GAP');
    expect(res.body.error.message).toBe('This place is not in the list of this week.');
  });

  it('answers 409 BRIEF_LIMIT with the web message', async () => {
    h.createBrief.mockRejectedValue(new BriefError('LIMIT'));
    const res = await post();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BRIEF_LIMIT');
    expect(res.body.error.message).toMatch(/^You used 4 plans for this site this month\./);
  });

  it('answers 500 with a fixed message for an unknown error', async () => {
    h.createBrief.mockRejectedValue(new Error('select * from secret_table failed'));
    const res = await post();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret_table');
  });

  it('limits a user to 10 plans an hour', async () => {
    userId = 'user-limited';
    h.getDomain.mockResolvedValue(domain({ userId: 'user-limited' }));
    const app = await makeApp();
    let last = 0;
    for (let i = 0; i < 11; i += 1) {
      last = (await request(app).post(url(DOMAIN_ID, '/plans')).send({ placeKey: THREAD })).status;
    }
    expect(last).toBe(429);
    expect(h.createBrief).toHaveBeenCalledTimes(10);
  });
});

describe('GET /domains/:id/visibility/plans/:planId', () => {
  it('returns the plan for a domain:read key', async () => {
    scopes = READ;
    const res = await request(await makeApp()).get(url(DOMAIN_ID, `/plans/${PLAN_ID}`));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(VIEW);
    expect(h.getBrief).toHaveBeenCalledWith(DOMAIN_ID, PLAN_ID);
  });

  it('answers 404 for an unknown plan or a bad id', async () => {
    h.getBrief.mockResolvedValue(null);
    const app = await makeApp();
    expect((await request(app).get(url(DOMAIN_ID, `/plans/${PLAN_ID}`))).status).toBe(404);
    expect((await request(app).get(url(DOMAIN_ID, '/plans/nope'))).status).toBe(404);
  });
});

describe('PATCH /domains/:id/visibility/plans/:planId', () => {
  const patch = async (body: object) =>
    request(await makeApp())
      .patch(url(DOMAIN_ID, `/plans/${PLAN_ID}`))
      .send(body);

  it('marks a plan done with the result link', async () => {
    const res = await patch({ action: 'done', resultUrl: ' https://example.com/post ' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('done');
    expect(h.markDone).toHaveBeenCalledWith(
      DOMAIN_ID,
      PLAN_ID,
      'https://example.com/post',
      expect.any(Date),
    );
  });

  it('dismisses a plan', async () => {
    const res = await patch({ action: 'dismiss' });
    expect(res.status).toBe(200);
    expect(h.dismiss).toHaveBeenCalledWith(DOMAIN_ID, PLAN_ID, expect.any(Date));
  });

  it('refuses a key with domain:read only', async () => {
    scopes = READ;
    const res = await patch({ action: 'dismiss' });
    expect(res.status).toBe(403);
    expect(h.dismiss).not.toHaveBeenCalled();
  });

  it('answers 400 with the thread message for a share link', async () => {
    h.markDone.mockRejectedValue(new BriefError('URL_WRONG_THREAD'));
    const res = await patch({ action: 'done', resultUrl: 'https://www.reddit.com/r/seo/s/AbC123' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_URL');
    expect(res.body.error.message).toBe('Use the link of your reply in this thread.');
  });

  it('answers 409 when the plan is not open', async () => {
    h.dismiss.mockRejectedValue(new BriefError('NOT_OPEN'));
    const res = await patch({ action: 'dismiss' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BRIEF_NOT_OPEN');
  });

  it('answers 400 for an unknown action', async () => {
    const res = await patch({ action: 'delete' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
