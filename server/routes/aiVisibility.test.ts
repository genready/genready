import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

/**
 * The AI visibility routes: the guards, their order and the error codes. The
 * domains are rows of the in-memory database. The services, the LLM and the
 * vendor are fakes.
 */
const h = vi.hoisted(() => ({
  query: vi.fn(),
  getOverview: vi.fn(),
  getProfileView: vi.fn(),
  getAnswer: vi.fn(),
  collectSetupInputs: vi.fn(),
  describeSetupSource: vi.fn(),
  createTrackingLlm: vi.fn(),
  draftSetup: vi.fn(),
  recordSearchConsoleConsent: vi.fn(),
  saveProfile: vi.fn(),
  requestSnapshot: vi.fn(),
  getSnapshotView: vi.fn(),
  countries: vi.fn(),
  trackEvent: vi.fn(),
  trackEventOnce: vi.fn(),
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
vi.mock('../services/analyticsService', () => ({
  trackEvent: h.trackEvent,
  trackEventOnce: h.trackEventOnce,
}));
vi.mock('../services/aiTracking/views', () => ({
  getOverview: h.getOverview,
  getProfileView: h.getProfileView,
  getAnswer: h.getAnswer,
}));
vi.mock('../services/aiTracking/setupInputs', () => ({
  collectSetupInputs: h.collectSetupInputs,
  describeSetupSource: h.describeSetupSource,
}));
vi.mock('../services/aiTracking/llm', async () => ({
  ...(await vi.importActual<object>('../services/aiTracking/llm')),
  createTrackingLlm: h.createTrackingLlm,
}));
vi.mock('../services/aiTracking/draft', async () => ({
  ...(await vi.importActual<object>('../services/aiTracking/draft')),
  draftSetup: h.draftSetup,
}));
vi.mock('../services/aiTracking/profile', async () => ({
  ...(await vi.importActual<object>('../services/aiTracking/profile')),
  recordSearchConsoleConsent: h.recordSearchConsoleConsent,
  saveProfile: h.saveProfile,
}));
vi.mock('../services/aiTracking/snapshot', () => ({
  requestSnapshot: h.requestSnapshot,
  getSnapshotView: h.getSnapshotView,
}));
vi.mock('../services/aiTracking/vendors/cloro', () => ({
  createCloroVendor: () => ({ countries: h.countries }),
}));

import { domains } from '@shared/schemas/domains';
import { fakeDb } from '../tests/helpers/fakeDrizzle';
import { SetupDraftError } from '../services/aiTracking/draft';
import { ProfileSaveError } from '../services/aiTracking/profile';
import { VendorError } from '../services/aiTracking/vendors/types';
import { DomainNotFoundError } from '../services/searchConsole/liveData';
import aiVisibilityRouter from './aiVisibility';
import { withMemberAccount, withOwnerAccount } from '../tests/helpers/fakeAccount';

const RUN_ID = '44444444-4444-4444-8444-444444444444';
const ENV = { CLORO_API_KEY: randomUUID(), AI_TRACKING_ENABLED: '1' };
const SOURCE = { kind: 'site_analysis', day: '2026-12-12', pages: ['https://example.com/'] };
const INPUTS = {
  hostname: 'example.com',
  displayName: null,
  pages: [{ url: 'https://example.com/', excerpt: 'text' }],
  queries: [],
  topCountry: null,
};
const DRAFT = { brandNames: ['Example'], language: 'en', country: 'BG', prompts: [] };
const SNAPSHOT = { status: 'queued', answers: 0, mentioned: 0, engines: [], prompts: [] };
const prompt = (over: Record<string, unknown> = {}) => ({
  text: 'What is it?',
  searchQuery: 'what is it',
  group: 'topic',
  source: 'user',
  ...over,
});
const saveBody = (over: Record<string, unknown> = {}) => ({
  brandNames: ['Example'],
  country: 'US',
  language: 'en',
  prompts: [prompt()],
  ...over,
});

const app = express();
app.use(express.json());
app.use(aiVisibilityRouter);

let user: string;
let domainId: string;

interface CallOptions {
  as?: string | null;
  plan?: string;
  body?: object;
}
function call(method: 'get' | 'post' | 'put', path: string, o: CallOptions = {}) {
  const as = o.as === undefined ? user : o.as;
  let req = request(app)[method](path);
  if (as) req = req.set('x-test-user', as);
  if (o.plan) req = req.set('x-test-plan', o.plan);
  return method === 'get' ? req : req.send(o.body ?? {});
}
const base = (id = domainId) => `/api/domains/${id}/ai-visibility`;
const setup = (o: CallOptions = {}) =>
  call('post', `${base()}/setup`, { body: { useSearchConsole: false }, ...o });
const save = (body: object = saveBody(), o: CallOptions = {}) =>
  call('put', `${base()}/profile`, { body, ...o });

/** Every route of a domain: [name, needs a paid plan, the call]. */
type DomainCall = (id: string, o?: CallOptions) => ReturnType<typeof call>;
const DOMAIN_ROUTES: [string, boolean, DomainCall][] = [
  ['overview', true, (id, o) => call('get', base(id), o)],
  ['prompts', true, (id, o) => call('get', `${base(id)}/prompts`, o)],
  ['answer', true, (id, o) => call('get', `${base(id)}/answers/${RUN_ID}`, o)],
  ['setup source', true, (id, o) => call('get', `${base(id)}/setup-source`, o)],
  [
    'setup',
    true,
    (id, o) => call('post', `${base(id)}/setup`, { body: { useSearchConsole: true }, ...o }),
  ],
  ['profile', true, (id, o) => call('put', `${base(id)}/profile`, { body: saveBody(), ...o })],
  ['snapshot', false, (id, o) => call('get', `${base(id)}/snapshot`, o)],
];
const SERVICES = [
  'getOverview',
  'getProfileView',
  'getAnswer',
  'collectSetupInputs',
  'describeSetupSource',
  'draftSetup',
  'recordSearchConsoleConsent',
  'saveProfile',
  'requestSnapshot',
  'getSnapshotView',
] as const;
const expectNoService = () => {
  for (const name of SERVICES) expect(h[name], name).not.toHaveBeenCalled();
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
  h.getOverview.mockResolvedValue({ state: 'active' });
  h.getProfileView.mockResolvedValue({ prompts: [] });
  h.getAnswer.mockResolvedValue({ runId: RUN_ID });
  h.collectSetupInputs.mockResolvedValue(INPUTS);
  h.describeSetupSource.mockResolvedValue(SOURCE);
  h.createTrackingLlm.mockReturnValue({ complete: vi.fn() });
  h.draftSetup.mockResolvedValue(DRAFT);
  h.saveProfile.mockResolvedValue({ status: 'active', activated: true });
  h.requestSnapshot.mockResolvedValue('queued');
  h.getSnapshotView.mockResolvedValue(SNAPSHOT);
  h.countries.mockResolvedValue(['US', 'BG']);
  h.trackEvent.mockResolvedValue(undefined);
  h.trackEventOnce.mockResolvedValue(undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const key of Object.keys(ENV)) delete process.env[key];
  vi.restoreAllMocks();
});

describe('a team member of the account', () => {
  const member = () => randomUUID();

  it('reads the overview of an owner site, and the service gets the owner id', async () => {
    const actor = member();
    const res = await request(app).get(base()).set('x-test-user', actor).set('x-test-owner', user);

    expect(res.status).toBe(200);
    expect(h.getOverview).toHaveBeenCalledWith(user, domainId, expect.anything());
    expect(h.getOverview).not.toHaveBeenCalledWith(actor, expect.anything(), expect.anything());
  });

  it('is judged on the plan of the owner, not on its own', async () => {
    const res = await request(app)
      .get(base())
      .set('x-test-user', member())
      .set('x-test-owner', user)
      .set('x-test-plan', 'free');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
  });

  it('does not find a site that belongs to the member row', async () => {
    const actor = member();
    const own = seedDomain({ userId: actor });
    const res = await request(app)
      .get(base(own))
      .set('x-test-user', actor)
      .set('x-test-owner', user);

    expect(res.status).toBe(404);
  });
});

describe('the guards of every route', () => {
  const allRoutes: [string, (o?: CallOptions) => ReturnType<typeof call>][] = [
    ...DOMAIN_ROUTES.map(
      ([name, , run]): [string, (o?: CallOptions) => ReturnType<typeof call>] => [
        name,
        (o) => run(domainId, o),
      ],
    ),
    ['countries', (o) => call('get', '/api/ai-visibility/countries', o)],
  ];

  it('answers 404 AI_TRACKING_DISABLED when switched off, before auth', async () => {
    delete process.env.AI_TRACKING_ENABLED;
    for (const [name, run] of allRoutes) {
      const res = await run({ as: null });
      expect(res.status, name).toBe(404);
      expect(res.body.error.code, name).toBe('AI_TRACKING_DISABLED');
    }
    expectNoService();
  });

  it('answers 404 NOT_FOUND without a vendor key, before auth', async () => {
    delete process.env.CLORO_API_KEY;
    for (const [name, run] of allRoutes) {
      const res = await run({ as: null });
      expect(res.status, name).toBe(404);
      expect(res.body.error.code, name).toBe('NOT_FOUND');
    }
  });

  it('answers 401 when signed out', async () => {
    for (const [name, run] of allRoutes) expect((await run({ as: null })).status, name).toBe(401);
  });

  it('a domain of another user is 404 on every route', async () => {
    const ids = [
      seedDomain({ userId: randomUUID() }),
      seedDomain({ archivedAt: new Date() }),
      randomUUID(),
      'not-a-uuid',
    ];
    for (const id of ids) {
      for (const [name, , run] of DOMAIN_ROUTES) {
        // 404 before the plan check and before the body check.
        for (const plan of ['pro', 'free']) {
          const res = await run(id, { plan });
          expect(res.status, `${name} ${id}`).toBe(404);
          expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'No such domain.' });
        }
      }
    }
    expectNoService();
  });

  it('a free user gets 403 PLAN_REQUIRED on paid routes and 200 on the snapshot', async () => {
    for (const [name, paid, run] of DOMAIN_ROUTES) {
      const res = await run(domainId, { plan: 'free' });
      expect(res.status, name).toBe(paid ? 403 : 200);
      if (paid) expect(res.body.error.code).toBe('PLAN_REQUIRED');
    }
    const countries = await call('get', '/api/ai-visibility/countries', { plan: 'free' });
    expect(countries.status).toBe(403);
    expect(h.countries).not.toHaveBeenCalled();
  });

  it('answers 429 after 120 requests of one user', async () => {
    for (let i = 0; i < 120; i++) await call('get', base());
    const res = await call('get', base());
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect((await call('get', base(), { as: randomUUID() })).status).toBe(404);
  });
});

describe('the read routes', () => {
  it('the overview takes the range, 12w by default', async () => {
    const res = await call('get', base());
    expect(res.body).toEqual({ success: true, data: { state: 'active' } });
    expect(h.getOverview).toHaveBeenLastCalledWith(user, domainId, '12w');
    await call('get', `${base()}?range=all`);
    expect(h.getOverview).toHaveBeenLastCalledWith(user, domainId, 'all');
    const bad = await call('get', `${base()}?range=1d`);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('a failed read is 503 and logs no error message', async () => {
    h.getOverview.mockRejectedValue(new Error('secret detail'));
    const res = await call('get', base());
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain('secret detail');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('secret detail');
  });

  it('a domain that is removed during the read is 404', async () => {
    h.getOverview.mockRejectedValue(new DomainNotFoundError());
    expect((await call('get', base())).status).toBe(404);
  });

  it('an answer run id of another domain is 404', async () => {
    h.getAnswer.mockResolvedValue(null);
    const res = await call('get', `${base()}/answers/${RUN_ID}`);
    expect(res.status).toBe(404);
    expect(h.getAnswer).toHaveBeenCalledWith(domainId, RUN_ID);
  });

  it('an answer run id that is not a UUID is 404 without a read', async () => {
    expect((await call('get', `${base()}/answers/1`)).status).toBe(404);
    expect(h.getAnswer).not.toHaveBeenCalled();
  });

  it('the countries are the sorted ones that all engines support', async () => {
    h.countries.mockImplementation(async (engine: string) =>
      engine === 'gemini' ? ['US', 'DE', 'BG'] : ['US', 'BG', 'CN', 'DE'],
    );
    const res = await call('get', '/api/ai-visibility/countries');
    expect(res.body).toEqual({ success: true, data: ['BG', 'DE', 'US'] });
  });

  it('the countries are 503 when the vendor does not answer', async () => {
    h.countries.mockRejectedValue(new VendorError('unavailable', 'down'));
    const res = await call('get', '/api/ai-visibility/countries');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });
});

describe('GET setup source', () => {
  it('says what the setup reads, for the user and the domain', async () => {
    const res = await call('get', `${base()}/setup-source`);
    expect(res.body).toEqual({ success: true, data: SOURCE });
    expect(h.describeSetupSource).toHaveBeenCalledWith(user, domainId);
  });
});

describe('POST setup', () => {
  it('returns the draft and sends the event', async () => {
    const res = await setup();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: DRAFT });
    expect(h.collectSetupInputs).toHaveBeenCalledWith(user, domainId, { useSearchConsole: false });
    expect(h.draftSetup).toHaveBeenCalledWith(INPUTS, expect.anything(), 20);
    expect(h.trackEvent).toHaveBeenCalledWith({
      userId: user,
      eventType: 'ai_tracking_setup_started',
      eventData: { domainId },
    });
  });

  // 3c: a paused site (plan limit) starts no paid work.
  it('setup on a paused domain is 409 SITE_PAUSED', async () => {
    domainId = seedDomain({ pausedAt: new Date() });
    const res = await setup();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SITE_PAUSED');
    expect(res.body.error.message).toBe(
      'This site is paused. Your plan has fewer sites than your account. Pick the sites to keep on the Sites page.',
    );
    expectNoService();
    expect(h.trackEvent).not.toHaveBeenCalled();
  });

  it('setup on an unverified domain is 400', async () => {
    domainId = seedDomain({ verificationStatus: 'unverified' });
    const res = await setup({ body: { useSearchConsole: true } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DOMAIN_NOT_VERIFIED');
    expectNoService();
  });

  it('setup records consent before reading Search Console', async () => {
    expect((await setup({ body: { useSearchConsole: true } })).status).toBe(200);
    expect(h.recordSearchConsoleConsent).toHaveBeenCalledWith(domainId);
    expect(h.recordSearchConsoleConsent.mock.invocationCallOrder[0]).toBeLessThan(
      h.collectSetupInputs.mock.invocationCallOrder[0],
    );
  });

  it('records no consent without a true value in the body', async () => {
    await setup();
    for (const body of [{}, { useSearchConsole: 'true' }, { useSearchConsole: 1 }]) {
      const res = await setup({ body });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(h.recordSearchConsoleConsent).not.toHaveBeenCalled();
  });

  it('a site without a page text is 409 SCAN_REQUIRED, with no LLM call', async () => {
    h.collectSetupInputs.mockResolvedValue({ ...INPUTS, pages: [] });
    const res = await setup();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SCAN_REQUIRED');
    expect(h.draftSetup).not.toHaveBeenCalled();
    expect(h.trackEvent).not.toHaveBeenCalled();
  });

  it('gives the chosen pages to the setup', async () => {
    const pages = ['https://example.com/a'];
    h.collectSetupInputs.mockResolvedValue({
      ...INPUTS,
      pages: [{ url: pages[0], excerpt: 'Text' }],
    });
    expect((await setup({ body: { useSearchConsole: false, pages } })).status).toBe(200);
    expect(h.collectSetupInputs).toHaveBeenCalledWith(user, domainId, {
      useSearchConsole: false,
      pages,
    });
  });

  it('refuses a list of pages that is empty, too long or not a list', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`);
    for (const pages of [[], eleven, 'x', [''], [1]]) {
      const res = await setup({ body: { useSearchConsole: false, pages } });
      expect(res.status, JSON.stringify(pages)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(h.collectSetupInputs).not.toHaveBeenCalled();
  });

  it('is 409 PAGES_CHANGED when no chosen page is in the newest scan', async () => {
    h.collectSetupInputs.mockResolvedValue({ ...INPUTS, pages: [] });
    const res = await setup({
      body: { useSearchConsole: false, pages: ['https://example.com/gone'] },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PAGES_CHANGED');
    expect(h.draftSetup).not.toHaveBeenCalled();
    expect(h.trackEvent).not.toHaveBeenCalled();
  });

  it('is 409 PAGES_CHANGED when one of the chosen pages is not in the newest scan', async () => {
    const left = 'https://example.com/left';
    h.collectSetupInputs.mockResolvedValue({
      ...INPUTS,
      pages: [{ url: left, excerpt: 'Text' }],
    });
    const res = await setup({
      body: { useSearchConsole: false, pages: [left, 'https://example.com/gone'] },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PAGES_CHANGED');
    expect(h.draftSetup).not.toHaveBeenCalled();
  });

  it('is 503 LLM_UNAVAILABLE without an LLM, and stores no consent', async () => {
    h.createTrackingLlm.mockReturnValue(null);
    const res = await setup({ body: { useSearchConsole: true } });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LLM_UNAVAILABLE');
    expectNoService();
  });

  it('a second setup of the domain is 409 SETUP_IN_PROGRESS until the first one ends', async () => {
    let fail!: (err: Error) => void;
    h.draftSetup.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const first = setup().then((res) => res);
    await vi.waitFor(() => expect(h.draftSetup).toHaveBeenCalledTimes(1));

    const second = await setup();
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('SETUP_IN_PROGRESS');
    expect(h.draftSetup).toHaveBeenCalledTimes(1);

    fail(new SetupDraftError('no usable prompt', false));
    const res = await first;
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('DRAFT_FAILED');
    expect((await setup()).status).toBe(200);
  });

  it('the country falls back to US when it is not supported or the list cannot be read', async () => {
    h.draftSetup.mockResolvedValue({ ...DRAFT, country: 'CN' });
    expect((await setup()).body.data.country).toBe('US');
    h.draftSetup.mockResolvedValue(DRAFT);
    h.countries.mockRejectedValue(new VendorError('unavailable', 'down'));
    expect((await setup()).body.data.country).toBe('US');
  });

  it('is 429 after 5 requests in an hour', async () => {
    for (let i = 0; i < 5; i++) expect((await setup()).status).toBe(200);
    const res = await setup();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect((await call('get', base())).status).toBe(200);
  });
});

describe('PUT profile', () => {
  it('saves the parsed body and sends the activation event', async () => {
    const res = await save(saveBody({ brandNames: ['  Exa\nmple '], extra: 1 }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { status: 'active', activated: true } });
    expect(h.saveProfile).toHaveBeenCalledWith(
      user,
      domainId,
      saveBody({ brandNames: ['Exa mple'] }),
    );
    expect(h.trackEvent.mock.calls.map(([e]) => e.eventType)).toEqual(['ai_tracking_activated']);
  });

  it('a save that does not start the tracking sends the edit event', async () => {
    h.saveProfile.mockResolvedValue({ status: 'active', activated: false });
    await save();
    expect(h.trackEvent.mock.calls.map(([e]) => e.eventType)).toEqual([
      'ai_tracking_prompts_edited',
    ]);
  });

  it('a failed event does not fail the save', async () => {
    h.trackEvent.mockRejectedValue(new Error('down'));
    expect((await save()).status).toBe(200);
  });

  it('profile save rejects 26 prompts and a 301-character prompt', async () => {
    for (const prompts of [
      Array.from({ length: 26 }, (_, i) => prompt({ text: `Prompt ${i}` })),
      [prompt({ text: 'x'.repeat(301) })],
    ]) {
      const res = await save(saveBody({ prompts }));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(h.saveProfile).not.toHaveBeenCalled();
  });

  it('maps the errors of the save', async () => {
    h.saveProfile.mockRejectedValue(new ProfileSaveError('TOO_MANY_BRANDED'));
    const branded = await save();
    expect(branded.status).toBe(400);
    expect(branded.body.error.code).toBe('TOO_MANY_BRANDED');
    expect(branded.body.error.message).toContain('5');
    h.saveProfile.mockRejectedValue(new ProfileSaveError('NOT_FOUND'));
    expect((await save()).status).toBe(404);
    h.saveProfile.mockRejectedValue(new Error('down'));
    const failed = await save();
    expect(failed.status).toBe(500);
    expect(failed.body.error.code).toBe('INTERNAL_ERROR');
  });

  it('a country that an engine does not support is 400 INVALID_COUNTRY', async () => {
    h.query.mockResolvedValue({ rows: [{ country: 'CN' }] });
    const res = await save(saveBody({ country: 'CN' }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_COUNTRY');
    expect(h.saveProfile).not.toHaveBeenCalled();
  });

  it('without the country list it accepts US and the stored country, else 503', async () => {
    // An empty list of one engine would refuse every country, so it counts as not read.
    for (const fail of [
      () => h.countries.mockRejectedValue(new VendorError('unavailable', 'down')),
      () => h.countries.mockResolvedValue([]),
    ]) {
      fail();
      h.query.mockResolvedValue({ rows: [{ country: 'DE' }] });
      expect((await save(saveBody({ country: 'US' }))).status).toBe(200);
      expect((await save(saveBody({ country: 'DE' }))).status).toBe(200);
      const res = await save(saveBody({ country: 'BG' }));
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    }
    expect(h.saveProfile).toHaveBeenCalledTimes(4);
  });
});

describe('GET snapshot', () => {
  const snapshot = (plan = 'free') => call('get', `${base()}/snapshot`, { plan });

  it('asks for the snapshot, then reads it', async () => {
    const res = await snapshot();
    expect(res.body).toEqual({ success: true, data: SNAPSHOT });
    expect(h.requestSnapshot).toHaveBeenCalledWith(user, domainId);
    expect(h.requestSnapshot.mock.invocationCallOrder[0]).toBeLessThan(
      h.getSnapshotView.mock.invocationCallOrder[0],
    );
    expect(h.trackEventOnce).not.toHaveBeenCalled();
  });

  it('a paid owner is not eligible, and nothing is asked for', async () => {
    const res = await snapshot('pro');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'not_eligible', answers: 0, prompts: [] });
    expect(res.body.data.engines).toHaveLength(4);
    expectNoService();
  });

  it('a done snapshot sends ai_snapshot_seen through the once-per-user event', async () => {
    h.getSnapshotView.mockResolvedValue({ ...SNAPSHOT, status: 'done' });
    h.trackEventOnce.mockRejectedValue(new Error('down'));
    expect((await snapshot()).status).toBe(200);
    expect(h.trackEventOnce).toHaveBeenCalledWith({
      userId: user,
      eventType: 'ai_snapshot_seen',
      eventData: { domainId },
    });
  });
});
