import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type express from 'express';
import type { User } from '@shared/schemas/auth';
import { clientSites } from '@shared/schemas/agency';
import { aiTrackingProfiles, aiTrackingWeekly } from '@shared/schemas/aiTracking';
import { siteAnalyses } from '@shared/schemas/domains';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

/**
 * The load of the client portal home on a real database (phase 3e): the site
 * list reads the visibility of all sites in one read and the scores in one
 * read, so the count of database calls of GET /api/ee/client does not grow
 * with the count of sites. The visibility share is the same value that the
 * full overview gives. Runs only with WP_DB_TESTS=1 against the e2e test
 * database in ~/.genready-e2e-db. Never prints the URL. Every row carries the
 * run ID and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 120_000;
const MANY = 50;

type WeekRow = typeof aiTrackingWeekly.$inferInsert;

describe.skipIf(!RUN)('client portal home load on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let app: express.Express;
  let db: (typeof import('../db'))['db'];
  let pool: (typeof import('../db'))['pool'];
  let owner: User;
  let oneCookie: string;
  let manyCookie: string;
  let mixedCookie: string;
  let mixedSites: string[];

  const week = (domainId: string, weekStart: string, over: Partial<WeekRow> = {}): WeekRow => ({
    domainId,
    weekStart,
    engine: 'all',
    branded: false,
    answers: 20,
    mentioned: 5,
    cited: 2,
    ...over,
  });

  const profile = (domainId: string, status: string, reviewed = true) => ({
    domainId,
    status,
    schedule: 'mwf',
    slotMinute: 0,
    brandNames: ['Acme'],
    reviewedAt: reviewed ? new Date() : null,
  });

  /** A live site with an active profile, 3 weeks of rows and a complete run. */
  async function trackedSite(clientId: string, score: number): Promise<string> {
    const id = await fixture.site(owner.id);
    await db.insert(clientSites).values({ domainId: id, clientId });
    await db.insert(aiTrackingProfiles).values(profile(id, 'active'));
    await db
      .insert(aiTrackingWeekly)
      .values([
        week(id, '2026-11-30', { mentioned: 2 }),
        week(id, '2026-12-07', { mentioned: 4 }),
        week(id, '2026-12-14', { mentioned: 6, answers: 24 }),
        week(id, '2026-12-14', { engine: 'chatgpt', mentioned: 3, answers: 8 }),
      ]);
    await db.insert(siteAnalyses).values({
      domainId: id,
      userId: owner.id,
      status: 'complete',
      completedAt: new Date(),
      aggregateScores: { overall: score },
    });
    return id;
  }

  beforeAll(async () => {
    await fixture.open();
    ({ db, pool } = await import('../db'));
    owner = await fixture.owner('agency25');

    const one = await fixture.client(owner.id, 'One site');
    await trackedSite(one, 61);
    oneCookie = await fixture.cookie(await fixture.clientUser(owner.id, one));

    const many = await fixture.client(owner.id, 'Many sites');
    for (let i = 0; i < MANY; i += 1) await trackedSite(many, 40 + (i % 50));
    manyCookie = await fixture.cookie(await fixture.clientUser(owner.id, many));

    // Every branch of the overview: no profile, a draft that is not reviewed, a
    // reviewed draft, an active and a paused profile, a newest week without the
    // main row, a week with 0 answers, and a profile without weeks.
    const mixed = await fixture.client(owner.id, 'Mixed');
    const site = async () => {
      const id = await fixture.site(owner.id);
      await db.insert(clientSites).values({ domainId: id, clientId: mixed });
      return id;
    };
    const noProfile = await site();
    await db.insert(aiTrackingWeekly).values(week(noProfile, '2026-12-14'));
    const draft = await site();
    await db.insert(aiTrackingProfiles).values(profile(draft, 'draft', false));
    await db.insert(aiTrackingWeekly).values(week(draft, '2026-12-14'));
    const reviewedDraft = await site();
    await db.insert(aiTrackingProfiles).values(profile(reviewedDraft, 'draft', true));
    await db.insert(aiTrackingWeekly).values(week(reviewedDraft, '2026-12-07', { mentioned: 7 }));
    const active = await site();
    await db.insert(aiTrackingProfiles).values(profile(active, 'active'));
    await db
      .insert(aiTrackingWeekly)
      .values([week(active, '2026-12-07', { mentioned: 1 }), week(active, '2026-12-14')]);
    const paused = await site();
    await db.insert(aiTrackingProfiles).values(profile(paused, 'paused'));
    await db.insert(aiTrackingWeekly).values(week(paused, '2025-06-02', { mentioned: 9 }));
    const noMainRow = await site();
    await db.insert(aiTrackingProfiles).values(profile(noMainRow, 'active'));
    await db
      .insert(aiTrackingWeekly)
      .values([
        week(noMainRow, '2026-12-07'),
        week(noMainRow, '2026-12-14', { branded: true }),
        week(noMainRow, '2026-12-14', { engine: 'gemini' }),
      ]);
    const zero = await site();
    await db.insert(aiTrackingProfiles).values(profile(zero, 'active'));
    await db
      .insert(aiTrackingWeekly)
      .values(week(zero, '2026-12-14', { answers: 0, mentioned: 0 }));
    const noWeeks = await site();
    await db.insert(aiTrackingProfiles).values(profile(noWeeks, 'active'));
    mixedSites = [noProfile, draft, reviewedDraft, active, paused, noMainRow, zero, noWeeks];
    mixedCookie = await fixture.cookie(await fixture.clientUser(owner.id, mixed));

    const { eeRouter } = await import('../ee/router');
    app = await agencyTestApp((a) => {
      a.use(eeRouter);
    });
  }, TIMEOUT_MS);

  afterAll(async () => {
    expect(await fixture.close()).toBe(0);
  }, TIMEOUT_MS);

  /**
   * The database calls of `work`: each pool.query, each pool.connect, and each
   * query on a connection that pool.connect gave out.
   */
  async function countCalls(work: () => Promise<unknown>): Promise<number> {
    let calls = 0;
    type Call = (...a: unknown[]) => unknown;
    const query = pool.query.bind(pool) as unknown as Call;
    const connect = pool.connect.bind(pool) as unknown as Call;
    const p = pool as unknown as Record<string, unknown>;
    p.query = (...args: unknown[]) => {
      calls += 1;
      return query(...args);
    };
    p.connect = (...args: unknown[]) => {
      // pool.query takes its connection with a callback: that call is counted already.
      if (typeof args[0] === 'function') return connect(...args);
      calls += 1;
      return (connect(...args) as Promise<Record<string, unknown>>).then((client) => {
        const own = client.query as (...a: unknown[]) => unknown;
        const release = client.release as (...a: unknown[]) => unknown;
        client.query = (...a: unknown[]) => {
          calls += 1;
          return own.apply(client, a);
        };
        client.release = (...a: unknown[]) => {
          client.query = own;
          client.release = release;
          return release.apply(client, a);
        };
        return client;
      });
    };
    try {
      await work();
    } finally {
      delete p.query;
      delete p.connect;
    }
    return calls;
  }

  it('reads the home of 50 sites with as many database calls as the home of 1 site', async () => {
    const home = (cookie: string) => async () => {
      const res = await request(app).get('/api/ee/client').set('Cookie', cookie);
      expect(res.status).toBe(200);
      return res;
    };
    // Warm the module caches and the connections first.
    await home(oneCookie)();
    await home(manyCookie)();
    const one = await countCalls(home(oneCookie));
    const many = await countCalls(home(manyCookie));
    expect({ one, many }).toEqual({ one, many: one });
  });

  it('gives each of the 50 sites its score and its share of the newest week', async () => {
    const res = await request(app).get('/api/ee/client').set('Cookie', manyCookie);
    expect(res.body.sites).toHaveLength(MANY);
    for (const [i, s] of (res.body.sites as { score: number; visibilityPct: number }[]).entries()) {
      expect(s.score).toBe(40 + (i % 50));
      expect(s.visibilityPct).toBe(25);
    }
  });

  it('gives the same share as the overview of each site, in every branch', async () => {
    const { getOverview } = await import('../services/aiTracking/views');
    const res = await request(app).get('/api/ee/client').set('Cookie', mixedCookie);
    expect(res.status).toBe(200);
    const listed = new Map(
      (res.body.sites as { domainId: string; visibilityPct: number | null }[]).map((s) => [
        s.domainId,
        s.visibilityPct,
      ]),
    );
    expect([...listed.keys()].sort()).toEqual([...mixedSites].sort());
    const expected = await Promise.all(
      mixedSites.map(
        async (id) => (await getOverview(owner.id, id, '12w')).latestWeek?.mentionedPct ?? null,
      ),
    );
    expect(mixedSites.map((id) => listed.get(id))).toEqual(expected);
    // The branches are real: some sites have a share and some have none.
    expect(expected.filter((v) => v !== null).length).toBeGreaterThanOrEqual(3);
    expect(expected.filter((v) => v === null).length).toBeGreaterThanOrEqual(3);
  });

  it('reads the newest run of the named sites only', async () => {
    const { listLatestSiteRunsForUser } = await import('../services/domainService');
    const all = await listLatestSiteRunsForUser(owner.id);
    expect(all.length).toBeGreaterThan(2);
    const [first, second] = all;
    const some = await listLatestSiteRunsForUser(owner.id, [first.domainId, second.domainId]);
    expect(some.map((r) => r.domainId).sort()).toEqual([first.domainId, second.domainId].sort());
    expect(await listLatestSiteRunsForUser(owner.id, [])).toEqual([]);
  });

  it('answers the header alone, without the site list', async () => {
    const res = await request(app).get('/api/ee/client/header').set('Cookie', manyCookie);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['header']);
    expect(res.body.header.clientName).toBe('Many sites');
    const calls = await countCalls(() =>
      request(app).get('/api/ee/client/header').set('Cookie', manyCookie),
    );
    const one = await countCalls(() =>
      request(app).get('/api/ee/client/header').set('Cookie', oneCookie),
    );
    expect(calls).toBe(one);
  });
});
