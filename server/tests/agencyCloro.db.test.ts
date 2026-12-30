import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import type express from 'express';
import { eq, inArray } from 'drizzle-orm';
import { clientSites } from '@shared/schemas/agency';
import { aiBriefChecks, aiBriefs, aiGapBuilds, aiGapWeeks } from '@shared/schemas/aiGaps';
import {
  aiSnapshots,
  aiTrackingProfiles,
  aiTrackingPrompts,
  aiTrackingRuns,
  aiTrackingWeekly,
} from '@shared/schemas/aiTracking';
import { weekStartOf } from '../services/aiTracking/analysis';
import { addDays } from '../services/aiTracking/schedule';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

const spy = vi.hoisted(() => ({
  createCloroVendor: vi.fn(),
  requestSnapshot: vi.fn(),
  readCountries: vi.fn(),
  checkCountry: vi.fn(),
  supportedOrDefault: vi.fn(),
  fetchPage: vi.fn(),
  fetchPageForCheck: vi.fn(),
  writeBrief: vi.fn(),
  renderPdf: vi.fn(),
}));

// No browser starts. The route still runs its own reads before the render.
vi.mock('../services/pdfRender', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/pdfRender')>()),
  renderPdf: (...args: unknown[]) => spy.renderPdf(...args),
}));

vi.mock('../services/aiTracking/vendors/cloro', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/aiTracking/vendors/cloro')>()),
  createCloroVendor: (...args: unknown[]) => spy.createCloroVendor(...args),
}));
vi.mock('../services/aiTracking/snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/aiTracking/snapshot')>()),
  requestSnapshot: (...args: unknown[]) => spy.requestSnapshot(...args),
}));
vi.mock('../services/aiGaps/pageText', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/aiGaps/pageText')>()),
  fetchPage: (...args: unknown[]) => spy.fetchPage(...args),
  fetchPageForCheck: (...args: unknown[]) => spy.fetchPageForCheck(...args),
}));
vi.mock('../services/aiGaps/briefWriter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/aiGaps/briefWriter')>()),
  writeBrief: (...args: unknown[]) => spy.writeBrief(...args),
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
 * reads stored results only. The site of the client has stored results on
 * every read path (an active profile with weeks, a gap list of this week and a
 * done plan with a check), so the portal routes run their deep branches. The
 * vendor-facing modules, the page fetch and the brief writer are mocks that
 * count calls, and the row counts of the runs, profiles, snapshots, plans,
 * checks and gap builds of the owner's sites must not change. Runs only with WP_DB_TESTS=1 against the e2e test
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
  let doneBrief: string;
  let ownerId: string;
  let clientId: string;

  const total = () =>
    spy.createCloroVendor.mock.calls.length +
    spy.requestSnapshot.mock.calls.length +
    spy.readCountries.mock.calls.length +
    spy.checkCountry.mock.calls.length +
    spy.supportedOrDefault.mock.calls.length +
    spy.fetchPage.mock.calls.length +
    spy.fetchPageForCheck.mock.calls.length +
    spy.writeBrief.mock.calls.length;

  async function counts() {
    const [runs, profiles, snapshots, briefs, checks, builds] = await Promise.all([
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
      db.select({ id: aiBriefs.id }).from(aiBriefs).where(inArray(aiBriefs.domainId, siteIds)),
      db
        .select({ id: aiBriefChecks.briefId })
        .from(aiBriefChecks)
        .innerJoin(aiBriefs, eq(aiBriefs.id, aiBriefChecks.briefId))
        .where(inArray(aiBriefs.domainId, siteIds)),
      db
        .select({ id: aiGapBuilds.domainId })
        .from(aiGapBuilds)
        .where(inArray(aiGapBuilds.domainId, siteIds)),
    ]);
    return {
      runs: runs.length,
      profiles: profiles.length,
      snapshots: snapshots.length,
      briefs: briefs.length,
      checks: checks.length,
      builds: builds.length,
    };
  }

  /** Stored results on every read path of the portal: profile, weeks, gap list, done plan, check. */
  async function storeResults(domainId: string): Promise<string> {
    const now = new Date();
    const thisWeek = weekStartOf(now);
    await db.insert(aiTrackingProfiles).values({
      domainId,
      status: 'active',
      schedule: 'mwf',
      slotMinute: 0,
      brandNames: ['Acme'],
      reviewedAt: now,
    });
    const [prompt] = await db
      .insert(aiTrackingPrompts)
      .values({
        domainId,
        text: 'best tools for acme work',
        searchQuery: 'acme tools',
        group: 'category',
        source: 'user',
      })
      .returning({ id: aiTrackingPrompts.id });
    await db.insert(aiTrackingWeekly).values([
      {
        domainId,
        weekStart: addDays(thisWeek, -7),
        engine: 'all',
        branded: false,
        answers: 10,
        mentioned: 2,
      },
      { domainId, weekStart: thisWeek, engine: 'all', branded: false, answers: 12, mentioned: 3 },
      {
        domainId,
        weekStart: thisWeek,
        engine: 'chatgpt',
        branded: false,
        answers: 4,
        mentioned: 1,
      },
    ]);
    const placeKey = 'https://acme.example.com/tools';
    await db.insert(aiGapBuilds).values({ domainId, weekStart: thisWeek, builtAt: now, places: 1 });
    await db.insert(aiGapWeeks).values({
      domainId,
      weekStart: thisWeek,
      placeKey,
      kind: 'own_site',
      rank: 1,
      answers: 3,
      promptIds: [prompt.id],
      exampleUrls: ['https://other.example.com/list'],
      title: 'Acme tools',
    });
    const [brief] = await db
      .insert(aiBriefs)
      .values({
        domainId,
        placeKey,
        kind: 'own_site',
        title: 'A page on acme tools',
        promptIds: [prompt.id],
        exampleUrls: [],
        content: {
          kind: 'own_site',
          summary: 's',
          whyItMatters: 'w',
          questions: [],
          coveredByOthers: [],
          outline: [],
        },
        status: 'done',
        resultUrl: placeKey,
        doneAt: new Date(now.getTime() - 3 * 86_400_000),
      })
      .returning({ id: aiBriefs.id });
    await db
      .insert(aiBriefChecks)
      .values({ briefId: brief.id, checkedOn: thisWeek, named: true, httpStatus: 200 });
    return brief.id;
  }

  beforeAll(async () => {
    // Tracking is on with a fake key, so a route that is not refused would reach the mocks.
    vi.stubEnv('CLORO_API_KEY', 'test-key');
    vi.stubEnv('AI_TRACKING_ENABLED', '1');
    await fixture.open();
    ({ db } = await import('../db'));
    const owner = await fixture.owner('agency25');
    const client = await fixture.client(owner.id, 'Client A');
    ownerId = owner.id;
    clientId = client;
    const site = await fixture.site(owner.id);
    const second = await fixture.site(owner.id);
    siteIds = [site, second];
    await db.insert(clientSites).values({ domainId: site, clientId: client });
    sitePath = site;
    doneBrief = await storeResults(site);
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
      { default: aiSnapshotOfferRouter },
      { default: apiV1Router },
    ] = await Promise.all([
      import('../ee/router'),
      import('../routes/aiVisibility'),
      import('../routes/aiGaps'),
      import('../routes/aiSnapshotOffer'),
      import('../routes/apiV1'),
    ]);
    app = await agencyTestApp((a) => {
      a.use('/api/v1', apiV1Router);
      a.use(eeRouter);
      a.use(aiVisibilityRouter);
      a.use(aiGapsRouter);
      a.use(aiSnapshotOfferRouter);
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
    spy.fetchPage.mockReset().mockResolvedValue({ status: 200, text: 'Acme' });
    spy.fetchPageForCheck.mockReset().mockResolvedValue({ status: 200, text: 'Acme' });
    spy.writeBrief.mockReset();
    spy.renderPdf.mockReset().mockResolvedValue({ pdf: Buffer.from('%PDF-test'), cached: false });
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
      ['/api/ee/client/header', 200],
      [`/api/ee/client/sites/${id}`, 200],
      [`/api/ee/client/sites/${id}/visibility`, 200],
      [`/api/ee/client/sites/${id}/visibility?range=all`, 200],
      [`/api/ee/client/sites/${id}/plans/${doneBrief}`, 200],
      [`/api/ee/client/sites/${id}/plans/00000000-0000-4000-8000-000000000000`, 404],
    ];
    for (const [path, status] of portal) {
      expect((await as(path)).status, path).toBe(status);
    }

    // The deep branches ran: the stored results came back.
    const home = (await as('/api/ee/client')).body;
    expect(home.sites[0].visibilityPct).toBe(25);
    const detail = (await as(`/api/ee/client/sites/${id}`)).body;
    expect(detail.gaps.places).toHaveLength(1);
    expect(detail.gaps.places[0].brief).toEqual({ id: doneBrief, status: 'done' });
    expect(detail.gaps.briefs).toHaveLength(1);
    const visibility = (await as(`/api/ee/client/sites/${id}/visibility`)).body;
    expect(visibility.state).toBe('active');
    expect(visibility.latestWeek.mentionedPct).toBe(25);
    expect(visibility.series.length).toBeGreaterThanOrEqual(2);
    const plan = (await as(`/api/ee/client/sites/${id}/plans/${doneBrief}`)).body;
    expect(plan.status).toBe('done');
    expect(plan.prompts).toEqual([{ text: 'best tools for acme work', tracked: true }]);
    expect(plan.prove.signal1.state).toBe('live');
    expect(plan.prove.signal2).toBeDefined();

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
      [
        'snapshot from a page report',
        post('/api/report/00000000-0000-4000-8000-000000000000/ai-snapshot', {}),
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

  it('the client report of a client user reads only: the PDF route and the print data route start nothing', async () => {
    const before = await counts();
    const pdf = await request(app).get('/api/ee/client/report.pdf').set('Cookie', clientCookie);
    expect(pdf.status).toBe(200);
    expect(spy.renderPdf).toHaveBeenCalledTimes(1);

    // The print data route, with a token like the one that the render got. It reads the stored results.
    const { signPrintToken } = await import('../ee/printToken');
    const value = signPrintToken({ ownerId, clientId }, new Date());
    const data = await request(app)
      .get(`/api/ee/print/client-report/${clientId}`)
      .set('Cookie', `client-report-token=${value}`);
    expect(data.status).toBe(200);
    // The deep branches ran: the numbers of the stored weeks and the done plan came back.
    const site = data.body.sites.find((s: { domainId: string }) => s.domainId === sitePath);
    expect(site.visibility.current.mentionedPct).not.toBeNull();
    expect(site.gaps.plans).toHaveLength(1);
    expect(site.gaps.plans[0].prove).not.toBeNull();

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
