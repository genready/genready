import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { eq } from 'drizzle-orm';
import { clientSites } from '@shared/schemas/agency';
import { aiBriefs, aiGapBuilds, aiGapWeeks } from '@shared/schemas/aiGaps';
import { aiTrackingProfiles, aiTrackingWeekly } from '@shared/schemas/aiTracking';
import { findings } from '@shared/schemas/findings';
import { RULES } from '@shared/findings/rules';
import { REPORT_TOP_PLACES } from '@shared/ee/agency';
import { weekStartOf } from '../services/aiTracking/analysis';
import { addDays } from '../services/aiTracking/schedule';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

const render = vi.hoisted(() => ({ renderPdf: vi.fn() }));
vi.mock('../services/pdfRender', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/pdfRender')>()),
  renderPdf: (...args: unknown[]) => render.renderPdf(...args),
}));

/**
 * The client report data, the print token and the PDF endpoints on a real
 * database (phase 3e, task 13). Runs only with WP_DB_TESTS=1 against the e2e
 * test database in ~/.genready-e2e-db. Never prints the URL. Every row carries
 * the run ID and goes in afterAll. renderPdf is a mock: no browser starts.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 120_000;
const DAY = 86_400_000;

describe.skipIf(!RUN)('client report on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let app: express.Express;
  let db: (typeof import('../db'))['db'];
  let pool: (typeof import('../db'))['pool'];
  let m: typeof import('../ee/clientReport');
  let token: typeof import('../ee/printToken');

  const now = new Date();
  const ws = weekStartOf(now);
  const periodStart = addDays(ws, -21);

  let owner: Awaited<ReturnType<AgencyDb['owner']>>;
  let clientA: string;
  let clientB: string;
  let tracked: string;
  let untracked: string;
  let paused: string;
  let archived: string;
  let siteOfB: string;
  let ownerCookie: string;
  let memberCookie: string;
  let clientUserACookie: string;
  let clientUserBCookie: string;
  let otherMemberCookie: string;
  let freeCookie: string;

  const get = (path: string, cookie: string) => request(app).get(path).set('Cookie', cookie);

  const brief = (domainId: string, over: Partial<typeof aiBriefs.$inferInsert>) => ({
    domainId,
    placeKey: 'https://tracked.example.com/p1',
    kind: 'own_site',
    title: 'A brief',
    promptIds: [],
    exampleUrls: [],
    content: {
      kind: 'own_site',
      summary: 's',
      whyItMatters: 'w',
      questions: [],
      coveredByOthers: [],
      outline: [],
    },
    ...over,
  });

  const finding = (
    domainId: string,
    fingerprint: string,
    status: string,
    extra: Partial<typeof findings.$inferInsert> = {},
  ): typeof findings.$inferInsert => ({
    userId: owner.id,
    ownerKey: `domain:${domainId}`,
    fingerprint,
    targetKey: 'site',
    ruleId: 'content.filler.high',
    metric: 'Filler Words',
    category: 'content',
    severity: 'medium',
    status,
    ...extra,
  });

  const weekly = (
    domainId: string,
    week: number,
    answers: number,
    mentioned: number,
    extra: Partial<typeof aiTrackingWeekly.$inferInsert> = {},
  ): typeof aiTrackingWeekly.$inferInsert => ({
    domainId,
    weekStart: addDays(ws, week * 7),
    engine: 'all',
    branded: false,
    answers,
    mentioned,
    ...extra,
  });

  async function activeProfile(domainId: string) {
    await db.insert(aiTrackingProfiles).values({
      domainId,
      status: 'active',
      schedule: 'mwf',
      slotMinute: 0,
      brandNames: ['Acme'],
      reviewedAt: now,
    });
  }

  beforeAll(async () => {
    await fixture.open();
    ({ db, pool } = await import('../db'));
    m = await import('../ee/clientReport');
    token = await import('../ee/printToken');
    owner = await fixture.owner('agency50');
    const other = await fixture.owner('agency25');
    clientA = await fixture.client(owner.id, 'Client A');
    clientB = await fixture.client(owner.id, 'Client B');
    // hostnames sort by their creation number, so the order is tracked, then untracked
    tracked = await fixture.site(owner.id);
    untracked = await fixture.site(owner.id);
    paused = await fixture.site(owner.id, { paused: true });
    archived = await fixture.site(owner.id, { archived: true });
    siteOfB = await fixture.site(owner.id);
    await db.insert(clientSites).values([
      { domainId: tracked, clientId: clientA },
      { domainId: untracked, clientId: clientA },
      { domainId: paused, clientId: clientA },
      { domainId: archived, clientId: clientA },
      { domainId: siteOfB, clientId: clientB },
    ]);

    // The tracked site: 2 weeks in the period (100 at 20 %, 300 at 40 %) and 2 before it.
    await activeProfile(tracked);
    await db.insert(aiTrackingWeekly).values([
      weekly(tracked, -3, 100, 20, { lowPct: 10, highPct: 30, runDays: 3 }),
      weekly(tracked, -3, 50, 25, { engine: 'gemini' }),
      weekly(tracked, -2, 300, 120, { lowPct: 25, highPct: 55, runDays: 3 }),
      weekly(tracked, -2, 100, 30, { engine: 'chatgpt' }),
      // A branded row never counts.
      weekly(tracked, -2, 50, 50, { branded: true }),
      weekly(tracked, -5, 200, 20, { lowPct: 5, highPct: 15 }),
      weekly(tracked, -6, 200, 60, { lowPct: 20, highPct: 40 }),
      // Older than both periods.
      weekly(tracked, -9, 100, 100),
    ]);
    // The site of B has numbers too: they must never reach client A.
    await activeProfile(siteOfB);
    await db.insert(aiTrackingWeekly).values([weekly(siteOfB, -1, 40, 40)]);

    await db
      .insert(aiGapBuilds)
      .values({ domainId: tracked, weekStart: ws, builtAt: now, places: 7 });
    await db.insert(aiGapWeeks).values(
      Array.from({ length: 7 }, (_, i) => ({
        domainId: tracked,
        weekStart: ws,
        placeKey: `https://tracked.example.com/p${i + 1}`,
        kind: 'own_site',
        rank: i + 1,
        answers: 10 - i,
        promptIds: [],
        exampleUrls: [],
        title: `Place ${i + 1}`,
      })),
    );
    await db.insert(aiBriefs).values([
      brief(tracked, { placeKey: 'https://tracked.example.com/p1', title: 'Open plan' }),
      brief(tracked, {
        placeKey: 'https://tracked.example.com/p2',
        title: 'Done plan',
        status: 'done',
        createdAt: new Date(now.getTime() - 40 * DAY),
        doneAt: new Date(now.getTime() - 3 * DAY),
      }),
      brief(tracked, {
        placeKey: 'https://tracked.example.com/p3',
        title: 'Old plan',
        status: 'done',
        createdAt: new Date(now.getTime() - 90 * DAY),
        doneAt: new Date(now.getTime() - 80 * DAY),
      }),
      brief(tracked, {
        placeKey: 'https://tracked.example.com/p4',
        title: 'Dismissed plan',
        status: 'dismissed',
      }),
    ]);
    await db.insert(findings).values([
      finding(tracked, 'f-verified', 'verified', { lastVerifiedAt: new Date(now.getTime() - DAY) }),
      finding(tracked, 'f-old', 'verified', { lastVerifiedAt: new Date(now.getTime() - 90 * DAY) }),
      finding(tracked, 'f-regressed', 'regressed', {
        regressedAt: new Date(now.getTime() - DAY),
        lastVerifiedAt: new Date(now.getTime() - 2 * DAY),
        ruleId: 'content.filler.high',
        primaryUrl: 'https://tracked.example.com/r',
      }),
      // Reopened findings keep their old check time. They are no fixes, however many there are.
      finding(tracked, 'f-open-old-check', 'open', {
        lastVerifiedAt: new Date(now.getTime() - DAY),
      }),
      finding(tracked, 'f-pending-old-check', 'fixed_pending', {
        lastVerifiedAt: new Date(now.getTime() - DAY),
      }),
      ...Array.from({ length: 25 }, (_, i) =>
        finding(tracked, `f-regressed-extra-${i}`, 'regressed', {
          regressedAt: new Date(now.getTime() - 2 * DAY - i * 1000),
          lastVerifiedAt: new Date(now.getTime() - 3 * DAY),
        }),
      ),
      finding(untracked, 'f-untracked', 'verified', {
        lastVerifiedAt: new Date(now.getTime() - 2 * DAY),
        primaryUrl: 'https://untracked.example.com/v',
      }),
    ]);

    const member = await fixture.member(owner.id);
    const cuA = await fixture.clientUser(owner.id, clientA);
    const cuB = await fixture.clientUser(owner.id, clientB);
    const otherMember = await fixture.member(other.id);
    const free = await fixture.owner('free');
    [
      ownerCookie,
      memberCookie,
      clientUserACookie,
      clientUserBCookie,
      otherMemberCookie,
      freeCookie,
    ] = await Promise.all(
      [owner, member, cuA, cuB, otherMember, free].map((u) => fixture.cookie(u)),
    );

    const { eeRouter } = await import('../ee/router');
    app = await agencyTestApp((a) => {
      a.use(eeRouter);
    });
  }, TIMEOUT_MS);

  afterAll(async () => {
    expect(await fixture.close()).toBe(0);
  }, TIMEOUT_MS);

  beforeEach(() => {
    render.renderPdf
      .mockReset()
      .mockResolvedValue({ pdf: Buffer.from('%PDF-test'), cached: false });
  });

  describe('buildClientReportData', () => {
    it('has the 2 live sites of client A, by hostname, and no paused, archived or other site', async () => {
      const data = await m.buildClientReportData(owner.id, clientA, now);
      expect(data).not.toBeNull();
      expect(data!.clientName).toBe('Client A');
      expect(data!.sites.map((s) => s.domainId)).toEqual([tracked, untracked]);
      expect(data!.totals.sites).toBe(2);
      expect(data!.periodStart).toBe(periodStart);
      expect(data!.periodEnd).toBe(now.toISOString().slice(0, 10));
      const ids = data!.sites.map((s) => s.domainId);
      for (const left of [paused, archived, siteOfB]) expect(ids).not.toContain(left);
      expect(JSON.stringify(data)).not.toContain(siteOfB);
    });

    it('is null for a client of another owner and for an unknown client', async () => {
      const other = await fixture.owner('agency25');
      expect(await m.buildClientReportData(other.id, clientA, now)).toBeNull();
      expect(
        await m.buildClientReportData(owner.id, '00000000-0000-4000-8000-000000000000', now),
      ).toBeNull();
    });

    it('a site with no tracking has no visibility and no gaps, and keeps its fixes', async () => {
      const data = await m.buildClientReportData(owner.id, clientA, now);
      const site = data!.sites.find((s) => s.domainId === untracked)!;
      expect(site.visibility).toBeNull();
      expect(site.gaps).toBeNull();
      expect(site.fixes.verified).toHaveLength(1);
      expect(site.fixes.verified[0]).toMatchObject({
        ruleId: 'content.filler.high',
        label: RULES['content.filler.high'].metric,
        primaryUrl: 'https://untracked.example.com/v',
      });
      expect(site.fixes.regressions).toEqual([]);
    });

    it('a draft profile that is not reviewed counts as no tracking', async () => {
      const site = await fixture.site(owner.id);
      const client = await fixture.client(owner.id, 'Draft client');
      await db.insert(clientSites).values({ domainId: site, clientId: client });
      await db.insert(aiTrackingProfiles).values({
        domainId: site,
        status: 'draft',
        schedule: 'mwf',
        slotMinute: 0,
        brandNames: ['x'],
      });
      await db.insert(aiTrackingWeekly).values(weekly(site, -1, 10, 5));
      const data = await m.buildClientReportData(owner.id, client, now);
      expect(data!.sites[0].visibility).toBeNull();
      expect(data!.sites[0].gaps).toBeNull();
    });

    it('the tracked site has the shares of the 2 periods', async () => {
      const data = await m.buildClientReportData(owner.id, clientA, now);
      const site = data!.sites.find((s) => s.domainId === tracked)!;
      expect(site.visibility!.current.mentionedPct).toBe(35);
      expect(site.visibility!.current.lowPct).toBe(10);
      expect(site.visibility!.current.highPct).toBe(55);
      expect(
        site.visibility!.current.engines.find((e) => e.engine === 'chatgpt')?.mentionedPct,
      ).toBe(30);
      expect(
        site.visibility!.current.engines.find((e) => e.engine === 'gemini')?.mentionedPct,
      ).toBe(50);
      expect(site.visibility!.previous.mentionedPct).toBe(20);
      expect(site.visibility!.previous.lowPct).toBe(5);
      expect(site.visibility!.previous.highPct).toBe(40);
      // Only the tracked site has numbers, so the totals are its numbers.
      expect(data!.totals.visibility).toEqual({ current: 35, previous: 20 });
    });

    it('equals getOverview for the same rows (the per-period numbers)', async () => {
      const { getOverview } = await import('../services/aiTracking/views');
      const overview = await getOverview(owner.id, tracked, '12w', now);
      const inCurrent = overview.series.filter(
        (w) => w.weekStart >= periodStart && w.weekStart <= ws,
      );
      const inPrevious = overview.series.filter(
        (w) => w.weekStart >= addDays(ws, -49) && w.weekStart < periodStart,
      );
      expect(inCurrent.length).toBeGreaterThan(0);
      expect(inPrevious.length).toBeGreaterThan(0);
      const data = await m.buildClientReportData(owner.id, clientA, now);
      const site = data!.sites.find((s) => s.domainId === tracked)!;
      expect(site.visibility!.current).toEqual(m.periodShare(inCurrent));
      expect(site.visibility!.previous).toEqual(m.periodShare(inPrevious));
    });

    it('has the top places, the plans of the period with Prove for the done ones, and the fixes', async () => {
      const data = await m.buildClientReportData(owner.id, clientA, now);
      const site = data!.sites.find((s) => s.domainId === tracked)!;
      expect(site.gaps!.weekStart).toBe(ws);
      expect(site.gaps!.top).toHaveLength(REPORT_TOP_PLACES);
      expect(site.gaps!.top.map((p) => p.rank)).toEqual([1, 2, 3, 4, 5]);
      const plans = Object.fromEntries(site.gaps!.plans.map((p) => [p.title, p]));
      expect(Object.keys(plans).sort()).toEqual(['Done plan', 'Open plan']);
      expect(plans['Open plan']).toMatchObject({ status: 'open', prove: null });
      expect(plans['Done plan'].status).toBe('done');
      expect(plans['Done plan'].prove).not.toBeNull();
      // Only a finding that is verified now counts: not an open, pending or regressed one (also
      // beyond the 20 regressions that are listed), and not a fix from before the period.
      expect(site.fixes.verified).toHaveLength(1);
      expect(site.fixes.verified[0].date).toBe(
        new Date(now.getTime() - DAY).toISOString().slice(0, 10),
      );
      expect(site.fixes.regressions).toHaveLength(20); // the list is capped at 20
      expect(site.fixes.regressions[0]).toMatchObject({
        primaryUrl: 'https://tracked.example.com/r',
      });
      expect(data!.totals.fixes).toBe(2); // 1 here and 1 of the site with no tracking
    });

    it('counts the fixes of the last 28 days, the same number as the portal summary', async () => {
      const { getFindingsSummary } = await import('../services/findings/summary');
      const client = await fixture.client(owner.id, 'Window client');
      const site = await fixture.site(owner.id);
      await db.insert(clientSites).values({ domainId: site, clientId: client });
      await db
        .insert(findings)
        .values([
          finding(site, 'w-25', 'verified', { lastVerifiedAt: new Date(now.getTime() - 25 * DAY) }),
          finding(site, 'w-27', 'verified', { lastVerifiedAt: new Date(now.getTime() - 27 * DAY) }),
          finding(site, 'w-29', 'verified', { lastVerifiedAt: new Date(now.getTime() - 29 * DAY) }),
        ]);
      const portal = await getFindingsSummary(site, now);
      const data = await m.buildClientReportData(owner.id, client, now);
      expect(portal.verifiedInPeriod).toBe(2);
      expect(data!.sites[0].fixes.verified).toHaveLength(2);
      expect(data!.totals.fixes).toBe(2);
    });

    it('writes nothing', async () => {
      const count = async () =>
        (
          await pool.query(
            'SELECT (SELECT count(*) FROM ai_briefs) AS b, (SELECT count(*) FROM ai_tracking_runs) AS r',
          )
        ).rows[0];
      const before = await count();
      await m.buildClientReportData(owner.id, clientA, now);
      expect(await count()).toEqual(before);
    });
  });

  describe('clientReportVersion', () => {
    it('is 12 hex characters and the same on 2 calls without a change', async () => {
      const a = await m.clientReportVersion(owner.id, clientA, now);
      const b = await m.clientReportVersion(owner.id, clientA, now);
      expect(a).toMatch(/^[0-9a-f]{12}$/);
      expect(b).toBe(a);
    });

    it('differs for another client', async () => {
      expect(await m.clientReportVersion(owner.id, clientB, now)).not.toBe(
        await m.clientReportVersion(owner.id, clientA, now),
      );
    });

    it('changes after a site joins the client, and after a new gap build', async () => {
      const client = await fixture.client(owner.id, 'Version client');
      const first = await fixture.site(owner.id);
      await db.insert(clientSites).values({ domainId: first, clientId: client });
      const v0 = await m.clientReportVersion(owner.id, client, now);

      const second = await fixture.site(owner.id);
      await db.insert(clientSites).values({ domainId: second, clientId: client });
      const v1 = await m.clientReportVersion(owner.id, client, now);
      expect(v1).not.toBe(v0);

      await db
        .insert(aiGapBuilds)
        .values({ domainId: first, weekStart: ws, builtAt: new Date(), places: 0 });
      const v2 = await m.clientReportVersion(owner.id, client, now);
      expect(v2).not.toBe(v1);

      await db.insert(aiTrackingWeekly).values(weekly(first, -1, 10, 5));
      const v3 = await m.clientReportVersion(owner.id, client, now);
      expect(v3).not.toBe(v2);

      await db.insert(findings).values(finding(first, 'f-v', 'open'));
      expect(await m.clientReportVersion(owner.id, client, now)).not.toBe(v3);
    });

    it('changes when the client is renamed, and when the day changes', async () => {
      const client = await fixture.client(owner.id, 'Rename me');
      const v0 = await m.clientReportVersion(owner.id, client, now);
      expect(
        await m.clientReportVersion(owner.id, client, new Date(now.getTime() + 2 * DAY)),
      ).not.toBe(v0);
      const { clients } = await import('@shared/schemas/agency');
      await db.update(clients).set({ name: 'Renamed' }).where(eq(clients.id, client));
      expect(await m.clientReportVersion(owner.id, client, now)).not.toBe(v0);
    });
  });

  describe('the PDF endpoints', () => {
    const urlOf = (id: string) => `/api/ee/clients/${id}/report.pdf`;
    const keyOf = (call: number) => render.renderPdf.mock.calls[call][0].cache;

    it('the owner, a member and the client user of A get the same cache key', async () => {
      const results = [
        await get(urlOf(clientA), ownerCookie),
        await get(urlOf(clientA), memberCookie),
        await get('/api/ee/client/report.pdf', clientUserACookie),
      ];
      for (const res of results) {
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
        expect(res.headers['x-pdf-cache']).toBe('miss');
        expect(res.headers['content-disposition']).toMatch(
          /^attachment; filename="[a-z0-9-]+-client-report-client-a-\d{4}-\d{2}-\d{2}\.pdf"$/,
        );
      }
      expect(render.renderPdf).toHaveBeenCalledTimes(3);
      expect(keyOf(1)).toEqual(keyOf(0));
      expect(keyOf(2)).toEqual(keyOf(0));
      expect(keyOf(0)).toMatchObject({ kind: 'client', userId: owner.id });
      expect(keyOf(0).id).toMatch(new RegExp(`^${clientA}-[0-9a-f]{12}$`));
    });

    it('the cache key of client B differs from client A', async () => {
      await get(urlOf(clientA), ownerCookie);
      await get(urlOf(clientB), ownerCookie);
      expect(keyOf(1).id).not.toBe(keyOf(0).id);
    });

    it('renders with a print token for this client in a cookie, and none in the URL', async () => {
      await get(urlOf(clientA), memberCookie);
      const options = render.renderPdf.mock.calls[0][0];
      expect(options.gotoTimeoutMs).toBe(40_000);
      expect(options.extraCookies).toHaveLength(1);
      const [cookie] = options.extraCookies;
      expect(cookie.name).toBe('client-report-token');
      expect(token.verifyPrintToken(cookie.value, clientA, new Date())).toEqual({
        ownerId: owner.id,
      });
      expect(token.verifyPrintToken(cookie.value, clientB, new Date())).toBeNull();
      expect(options.printPath).toMatch(new RegExp(`^/print/client-report/${clientA}\\?wl=1`));
      expect(options.printPath).not.toContain(cookie.value);
      expect(JSON.stringify(options.cache)).not.toContain(cookie.value);
      expect(options.authToken).toBeUndefined();
      // The owner fixture has no brand name: the header shows the client, so the right side is empty.
      expect(options.branding.headerLabel).toBe('CLIENT A');
      expect(options.documentDomain).toBe('');
    });

    it('a client user of B on the route of client A gets 403 CLIENT_ACCOUNT', async () => {
      const res = await get(urlOf(clientA), clientUserBCookie);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CLIENT_ACCOUNT');
      expect(render.renderPdf).not.toHaveBeenCalled();
    });

    it('a client user gets the report of their own client only, whatever the route', async () => {
      const res = await get('/api/ee/client/report.pdf', clientUserBCookie);
      expect(res.status).toBe(200);
      expect(keyOf(0).id.startsWith(clientB)).toBe(true);
    });

    it('a member of another owner gets 404, and renders nothing', async () => {
      const res = await get(urlOf(clientA), otherMemberCookie);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('CLIENT_NOT_FOUND');
      expect(render.renderPdf).not.toHaveBeenCalled();
    });

    it('answers 404 for an id that is not a uuid, 401 without a login, 403 without an Agency plan', async () => {
      expect((await get(urlOf('nope'), ownerCookie)).status).toBe(404);
      expect((await request(app).get(urlOf(clientA))).status).toBe(401);
      expect((await request(app).get('/api/ee/client/report.pdf')).status).toBe(401);
      const free = await get(urlOf(clientA), freeCookie);
      expect(free.status).toBe(403);
      expect(free.body.code).toBe('PLAN_REQUIRED');
      // An owner or a member never uses the client route.
      expect((await get('/api/ee/client/report.pdf', ownerCookie)).status).toBe(404);
      expect(render.renderPdf).not.toHaveBeenCalled();
    });

    it('answers 500 with a fixed text when the render fails, and logs no message', async () => {
      const secret = 'secret-render-detail';
      render.renderPdf.mockRejectedValue(new Error(secret));
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await get(urlOf(clientA), ownerCookie);
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain(secret);
      expect(JSON.stringify(spy.mock.calls)).not.toContain(secret);
      spy.mockRestore();
    });
  });

  describe('the print data route', () => {
    const path = (id: string) => `/api/ee/print/client-report/${id}`;
    const withToken = (id: string, value: string) =>
      request(app).get(path(id)).set('Cookie', `client-report-token=${value}`);

    it('answers the data for a valid token, with no session', async () => {
      const value = token.signPrintToken({ ownerId: owner.id, clientId: clientA }, new Date());
      const res = await withToken(clientA, value);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.body.clientName).toBe('Client A');
      expect(res.body.sites).toHaveLength(2);
      expect(JSON.stringify(res.body)).not.toContain(value);
    });

    it('answers the same 404 for no token, a bad token, an old token and a token of another client', async () => {
      const fresh = token.signPrintToken({ ownerId: owner.id, clientId: clientA }, new Date());
      const old = token.signPrintToken(
        { ownerId: owner.id, clientId: clientA },
        new Date(Date.now() - 200_000),
      );
      const other = token.signPrintToken({ ownerId: owner.id, clientId: clientB }, new Date());
      const wrongOwner = token.signPrintToken(
        { ownerId: (await fixture.owner('agency25')).id, clientId: clientA },
        new Date(),
      );
      const answers = [
        await request(app).get(path(clientA)),
        await withToken(clientA, `${fresh.slice(0, -2)}xx`),
        await withToken(clientA, old),
        await withToken(clientA, other),
        await withToken(clientA, wrongOwner),
        await withToken('not-a-uuid', fresh),
        await withToken('00000000-0000-4000-8000-000000000000', fresh),
      ];
      for (const res of answers) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(answers[0].body);
      }
      expect(JSON.stringify(answers[0].body)).not.toMatch(/token|expired|client/i);
    });

    it('is not opened by a session cookie, and the token is not logged by the request logger', async () => {
      expect((await get(path(clientA), ownerCookie)).status).toBe(404);

      const { createRequestLogger } = await import('../middleware/requestLogger');
      const lines: string[] = [];
      const logged = express();
      logged.use(createRequestLogger((line) => lines.push(line)));
      logged.use((await import('cookie-parser')).default());
      const { eeRouter } = await import('../ee/router');
      logged.use(eeRouter);
      const value = token.signPrintToken({ ownerId: owner.id, clientId: clientA }, new Date());
      const res = await request(logged)
        .get(path(clientA))
        .set('Cookie', `client-report-token=${value}`);
      expect(res.status).toBe(200);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.join('\n')).not.toContain(value);
    });
  });

  describe('50 sites', () => {
    it('builds the data in under 10 s with a bounded number of queries', async () => {
      const client = await fixture.client(owner.id, 'Big client');
      const ids: string[] = [];
      for (let i = 0; i < 50; i += 1) ids.push(await fixture.site(owner.id));
      await db.insert(clientSites).values(ids.map((domainId) => ({ domainId, clientId: client })));
      await db.insert(aiTrackingProfiles).values(
        ids.map((domainId) => ({
          domainId,
          status: 'active',
          schedule: 'mwf',
          slotMinute: 0,
          brandNames: ['Acme'],
          reviewedAt: now,
        })),
      );
      await db
        .insert(aiTrackingWeekly)
        .values(
          ids.flatMap((id) =>
            [-7, -6, -5, -4, -3, -2, -1, 0].flatMap((week) => [
              weekly(id, week, 100, 30, { lowPct: 20, highPct: 40 }),
              weekly(id, week, 25, 10, { engine: 'chatgpt' }),
              weekly(id, week, 25, 5, { engine: 'gemini' }),
            ]),
          ),
        );
      await db
        .insert(aiGapBuilds)
        .values(ids.map((domainId) => ({ domainId, weekStart: ws, builtAt: now, places: 1 })));
      await db.insert(aiGapWeeks).values(
        ids.map((domainId) => ({
          domainId,
          weekStart: ws,
          placeKey: `https://big.example.com/${domainId}`,
          kind: 'own_site',
          rank: 1,
          answers: 3,
          promptIds: [],
          exampleUrls: [],
          title: 'Place',
        })),
      );
      await db.insert(aiBriefs).values(
        ids.map((domainId) =>
          brief(domainId, {
            placeKey: `https://big.example.com/${domainId}`,
            status: 'done',
            doneAt: new Date(now.getTime() - 2 * DAY),
          }),
        ),
      );
      await db
        .insert(findings)
        .values(
          ids.map((id) =>
            finding(id, 'f-big', 'verified', { lastVerifiedAt: new Date(now.getTime() - DAY) }),
          ),
        );

      // Count the queries and the most that run at the same time (each one holds a connection).
      const original = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
      let queryCount = 0;
      let inFlight = 0;
      let peak = 0;
      const queries = vi.spyOn(pool, 'query').mockImplementation(((...args: unknown[]) => {
        queryCount += 1;
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        return original(...args).finally(() => {
          inFlight -= 1;
        });
      }) as never);
      const started = performance.now();
      const data = await m.buildClientReportData(owner.id, client, now);
      const ms = performance.now() - started;
      queries.mockRestore();
      // eslint-disable-next-line no-console
      console.log(
        `[client report] 50 sites: ${Math.round(ms)} ms, ${queryCount} queries, at most ${peak} at once`,
      );

      expect(data!.sites).toHaveLength(50);
      expect(data!.totals.visibility.current).toBe(30);
      expect(data!.totals.fixes).toBe(50);
      expect(data!.sites.every((s) => s.gaps!.plans.length === 1 && s.gaps!.plans[0].prove)).toBe(
        true,
      );
      expect(ms).toBeLessThan(10_000);
      // The pool has 20 connections and serves every other request too.
      expect(peak).toBeLessThanOrEqual(9);

      const versionStarted = performance.now();
      await m.clientReportVersion(owner.id, client, now);
      // eslint-disable-next-line no-console
      console.log(
        `[client report] version of 50 sites: ${Math.round(performance.now() - versionStarted)} ms`,
      );
    });
  });
});
