import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import type express from 'express';
import { inArray } from 'drizzle-orm';
import { clientSites } from '@shared/schemas/agency';
import { aiSnapshots, aiTrackingProfiles, aiTrackingRuns } from '@shared/schemas/aiTracking';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

const spy = vi.hoisted(() => ({
  createCloroVendor: vi.fn(),
  requestSnapshot: vi.fn(),
  readCountries: vi.fn(),
  checkCountry: vi.fn(),
  supportedOrDefault: vi.fn(),
}));

vi.mock('../services/aiTracking/vendors/cloro', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/aiTracking/vendors/cloro')>()),
  createCloroVendor: (...args: unknown[]) => spy.createCloroVendor(...args),
}));
vi.mock('../services/aiTracking/snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/aiTracking/snapshot')>()),
  requestSnapshot: (...args: unknown[]) => spy.requestSnapshot(...args),
}));
vi.mock('../services/aiTracking/countries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/aiTracking/countries')>()),
  readCountries: (...args: unknown[]) => spy.readCountries(...args),
  checkCountry: (...args: unknown[]) => spy.checkCountry(...args),
  supportedOrDefault: (...args: unknown[]) => spy.supportedOrDefault(...args),
}));

/**
 * The cloro condition (phase 3e): a client user never starts a cloro run, a
 * setup or a snapshot, which are paid calls to a vendor. The client portal
 * reads stored results only. The 3 vendor-facing modules are mocks that count
 * calls, and the row counts of the runs, profiles and snapshots of the owner's
 * sites must not change. Runs only with WP_DB_TESTS=1 against the e2e test
 * database in ~/.genready-e2e-db. Never prints the URL.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;

describe.skipIf(!RUN)('the cloro condition on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let app: express.Express;
  let db: (typeof import('../db'))['db'];
  let siteIds: string[];
  let freeSite: string;
  let freeCookie: string;
  let clientCookie: string;
  let clientKey: string;
  let sitePath: string;

  const total = () =>
    spy.createCloroVendor.mock.calls.length +
    spy.requestSnapshot.mock.calls.length +
    spy.readCountries.mock.calls.length +
    spy.checkCountry.mock.calls.length +
    spy.supportedOrDefault.mock.calls.length;

  async function counts() {
    const [runs, profiles, snapshots] = await Promise.all([
      db
        .select({ id: aiTrackingRuns.id })
        .from(aiTrackingRuns)
        .where(inArray(aiTrackingRuns.domainId, siteIds)),
      db
        .select({ id: aiTrackingProfiles.domainId })
        .from(aiTrackingProfiles)
        .where(inArray(aiTrackingProfiles.domainId, siteIds)),
      db
        .select({ id: aiSnapshots.userId })
        .from(aiSnapshots)
        .where(inArray(aiSnapshots.domainId, siteIds)),
    ]);
    return { runs: runs.length, profiles: profiles.length, snapshots: snapshots.length };
  }

  beforeAll(async () => {
    // Tracking is on with a fake key, so a route that is not refused would reach the mocks.
    vi.stubEnv('CLORO_API_KEY', 'test-key');
    vi.stubEnv('AI_TRACKING_ENABLED', '1');
    await fixture.open();
    ({ db } = await import('../db'));
    const owner = await fixture.owner('agency25');
    const client = await fixture.client(owner.id, 'Client A');
    const site = await fixture.site(owner.id);
    const second = await fixture.site(owner.id);
    siteIds = [site, second];
    await db.insert(clientSites).values({ domainId: site, clientId: client });
    sitePath = site;
    const clientUser = await fixture.clientUser(owner.id, client);
    clientCookie = await fixture.cookie(clientUser);
    // A client user cannot make a key through the API, so the row is made directly.
    clientKey = await fixture.apiKey(clientUser, ['domain:read', 'content:write']);

    // A free account with a site: the control that proves the mocks sit on the real path.
    const free = await fixture.owner('free');
    freeSite = await fixture.site(free.id);
    freeCookie = await fixture.cookie(free);

    const [
      { eeRouter },
      { default: aiVisibilityRouter },
      { default: aiGapsRouter },
      { default: apiV1Router },
    ] = await Promise.all([
      import('../ee/router'),
      import('../routes/aiVisibility'),
      import('../routes/aiGaps'),
      import('../routes/apiV1'),
    ]);
    app = await agencyTestApp((a) => {
      a.use('/api/v1', apiV1Router);
      a.use(eeRouter);
      a.use(aiVisibilityRouter);
      a.use(aiGapsRouter);
    });
  }, TIMEOUT_MS);

  afterAll(async () => {
    vi.unstubAllEnvs();
    expect(await fixture.close()).toBe(0);
  }, TIMEOUT_MS);

  beforeEach(() => {
    spy.createCloroVendor.mockReset();
    spy.requestSnapshot.mockReset().mockResolvedValue(undefined);
    spy.readCountries.mockReset().mockResolvedValue(['US']);
    spy.checkCountry.mockReset().mockResolvedValue('ok');
    spy.supportedOrDefault.mockReset().mockResolvedValue('US');
  });

  const code = (body: { code?: string; error?: { code?: string } }) =>
    body.code ?? body.error?.code;

  it('a client user never starts a cloro run, setup or snapshot', async () => {
    const before = await counts();
    const id = sitePath;
    const as = (path: string) => request(app).get(path).set('Cookie', clientCookie);

    // The portal routes answer, and read only.
    const portal: [string, number][] = [
      ['/api/ee/client', 200],
      [`/api/ee/client/sites/${id}`, 200],
      [`/api/ee/client/sites/${id}/visibility`, 200],
      [`/api/ee/client/sites/${id}/visibility?range=all`, 200],
      [`/api/ee/client/sites/${id}/plans/00000000-0000-4000-8000-000000000000`, 404],
    ];
    for (const [path, status] of portal) {
      expect((await as(path)).status, path).toBe(status);
    }

    // Every route that can reach the vendor is refused for the login.
    const post = (path: string, body: object) =>
      request(app).post(path).set('Cookie', clientCookie).send(body);
    const attempts: [string, request.Test][] = [
      ['setup', post(`/api/domains/${id}/ai-visibility/setup`, { brandNames: ['x'] })],
      [
        'profile',
        request(app)
          .put(`/api/domains/${id}/ai-visibility/profile`)
          .set('Cookie', clientCookie)
          .send({ brandNames: ['x'] }),
      ],
      [
        'snapshot',
        request(app).get(`/api/domains/${id}/ai-visibility/snapshot`).set('Cookie', clientCookie),
      ],
      ['countries', request(app).get('/api/ai-visibility/countries').set('Cookie', clientCookie)],
      ['brief', post(`/api/domains/${id}/ai-visibility/briefs`, { placeKey: 'https://x.test/x' })],
      [
        'v1 plan with the key of the client',
        request(app)
          .post(`/api/v1/domains/${id}/visibility/plans`)
          .set('Authorization', `Bearer ${clientKey}`)
          .send({ placeKey: 'https://x.test/x' }),
      ],
    ];
    for (const [label, attempt] of attempts) {
      const res = await attempt;
      expect(res.status, label).toBe(403);
      expect(code(res.body), label).toBe('CLIENT_ACCOUNT');
    }

    expect(total()).toBe(0);
    expect(await counts()).toEqual(before);
  });

  it('control: the mocks sit on the real path (a free owner reaches requestSnapshot)', async () => {
    const res = await request(app)
      .get(`/api/domains/${freeSite}/ai-visibility/snapshot`)
      .set('Cookie', freeCookie);
    expect(res.status).toBeLessThan(500);
    expect(spy.requestSnapshot).toHaveBeenCalledTimes(1);
  });
});
