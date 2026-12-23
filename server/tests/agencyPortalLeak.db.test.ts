import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type express from 'express';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { users, type User } from '@shared/schemas/auth';
import { clientSites } from '@shared/schemas/agency';
import { aiBriefs } from '@shared/schemas/aiGaps';
import { findings } from '@shared/schemas/findings';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

/**
 * The client portal API on a real database (phase 3e): a client user reads
 * the sites of their own client and nothing else. The leak table: for each of
 * the 3 site endpoints, a site of another client, a site of another owner, a
 * paused site, an archived site and a random id all answer the same 404 body,
 * so a client cannot tell "not yours" from "does not exist". Runs only with
 * WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db. Never
 * prints the URL. Every row carries the run ID and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;

const NOT_SHARED = { code: 'NOT_FOUND', message: 'This site is not shared with you.' };

describe.skipIf(!RUN)('client portal API on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let app: express.Express;
  let db: (typeof import('../db'))['db'];
  let owner: User;
  let clientA: string;
  let clientB: string;
  let a1: string;
  let b1: string;
  let o1: string;
  let o2: string;
  let paused: string;
  let archived: string;
  let briefOfA1: string;
  let briefOfB1: string;
  let clientCookie: string;
  let ownerCookie: string;

  const endpoints = (id: string, briefId: string = randomUUID()) => ({
    site: `/api/ee/client/sites/${id}`,
    visibility: `/api/ee/client/sites/${id}/visibility`,
    plan: `/api/ee/client/sites/${id}/plans/${briefId}`,
  });
  const get = (path: string, cookie = clientCookie) => request(app).get(path).set('Cookie', cookie);

  const brief = (domainId: string, placeKey: string) => ({
    domainId,
    placeKey,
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
  });

  beforeAll(async () => {
    await fixture.open();
    ({ db } = await import('../db'));
    owner = await fixture.owner('agency25');
    const other = await fixture.owner('agency25');
    clientA = await fixture.client(owner.id, 'Client A');
    clientB = await fixture.client(owner.id, 'Client B');
    a1 = await fixture.site(owner.id);
    b1 = await fixture.site(owner.id);
    o1 = await fixture.site(other.id);
    o2 = await fixture.site(other.id);
    paused = await fixture.site(owner.id, { paused: true });
    archived = await fixture.site(owner.id, { archived: true });
    await db.insert(clientSites).values([
      { domainId: a1, clientId: clientA },
      { domainId: b1, clientId: clientB },
      { domainId: paused, clientId: clientA },
      { domainId: archived, clientId: clientA },
      // A bad row: a site of another owner in client A. The API must still refuse it.
      { domainId: o2, clientId: clientA },
    ]);
    const [x, y] = await db
      .insert(aiBriefs)
      .values([brief(a1, 'https://a1.example.com/p'), brief(b1, 'https://b1.example.com/p')])
      .returning({ id: aiBriefs.id, domainId: aiBriefs.domainId });
    briefOfA1 = [x, y].find((r) => r.domainId === a1)!.id;
    briefOfB1 = [x, y].find((r) => r.domainId === b1)!.id;
    await db.insert(findings).values([
      finding(owner.id, a1, 'f-open', 'open'),
      finding(owner.id, a1, 'f-pending', 'fixed_pending'),
      finding(owner.id, a1, 'f-verified', 'verified', { lastVerifiedAt: new Date() }),
      // A regressed finding keeps the time of its last check: it is not a fix of the period.
      finding(owner.id, a1, 'f-regressed', 'regressed', {
        regressedAt: new Date(),
        lastVerifiedAt: new Date(),
      }),
      finding(owner.id, b1, 'f-b1', 'open'),
    ]);

    const clientUser = await fixture.clientUser(owner.id, clientA);
    clientCookie = await fixture.cookie(clientUser);
    ownerCookie = await fixture.cookie(owner);

    const { eeRouter } = await import('../ee/router');
    app = await agencyTestApp((a) => {
      a.use(eeRouter);
    });
  }, TIMEOUT_MS);

  afterAll(async () => {
    expect(await fixture.close()).toBe(0);
  }, TIMEOUT_MS);

  function finding(
    userId: string,
    domainId: string,
    fingerprint: string,
    status: string,
    extra: Partial<typeof findings.$inferInsert> = {},
  ): typeof findings.$inferInsert {
    return {
      userId,
      ownerKey: `domain:${domainId}`,
      fingerprint,
      targetKey: 'site',
      ruleId: 'content.filler.high',
      metric: 'Filler Words',
      category: 'content',
      severity: 'medium',
      status,
      ...extra,
    };
  }

  it('answers 200 for a site of the client on all 3 endpoints', async () => {
    const e = endpoints(a1, briefOfA1);
    for (const path of [e.site, e.visibility, e.plan]) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
    }
  });

  it('lists only the live sites of the client, with the header', async () => {
    const res = await get('/api/ee/client');
    expect(res.status).toBe(200);
    expect(res.body.sites.map((s: { domainId: string }) => s.domainId)).toEqual([a1]);
    expect(res.body.header.clientName).toBe('Client A');
    // The owner fixture has no brand name: the label is empty, and the person's name never reaches a client.
    expect(res.body.header.agency.label).toBe('');
    expect(JSON.stringify(res.body.header)).not.toContain(owner.name);
  });

  it('shows the brand name in the header when the owner has one', async () => {
    await db.update(users).set({ brandName: 'Studio Nord' }).where(eq(users.id, owner.id));
    try {
      const res = await get('/api/ee/client');
      expect(res.status).toBe(200);
      expect(res.body.header.agency.label).toBe('Studio Nord');
      expect(JSON.stringify(res.body.header)).not.toContain(owner.name);
    } finally {
      await db.update(users).set({ brandName: null }).where(eq(users.id, owner.id));
    }
  });

  it('shows the findings summary and the gaps of a site, with no brief allowance', async () => {
    const res = await get(endpoints(a1).site);
    expect(res.body.site).toMatchObject({ domainId: a1 });
    // Open counts the regressed finding too: open, pending and regressed.
    expect(res.body.audit.open).toBe(3);
    expect(res.body.audit.fixedInPeriod).toHaveLength(1);
    expect(res.body.audit.regressions).toHaveLength(1);
    expect(res.body).not.toHaveProperty('findings');
    expect(res.body.gaps).not.toHaveProperty('briefsLeft');
    expect(res.body.gaps).not.toHaveProperty('monthLabel');
  });

  it('keeps setup, progress and Search Console fields out of the visibility answer', async () => {
    const res = await get(endpoints(a1).visibility);
    expect(Object.keys(res.body).sort()).toEqual([
      'latestWeek',
      'markers',
      'series',
      'state',
      'topSources',
    ]);
  });

  const misses = (): [string, () => string][] => [
    ['a site of another client', () => b1],
    ['a site of another owner', () => o1],
    ['a site of another owner that sits in the client', () => o2],
    ['a paused site of the client', () => paused],
    ['an archived site of the client', () => archived],
    ['a random id', () => randomUUID()],
    ['an id that is not a uuid', () => 'not-a-uuid'],
  ];

  for (const [label, id] of misses()) {
    for (const name of ['site', 'visibility', 'plan'] as const) {
      it(`answers the same 404 for ${label} on the ${name} endpoint`, async () => {
        const res = await get(endpoints(id())[name]);
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_SHARED);
      });
    }
  }

  it('answers the same 404 for a brief of another site and for a random brief', async () => {
    const other = await get(`/api/ee/client/sites/${a1}/plans/${briefOfB1}`);
    const random = await get(`/api/ee/client/sites/${a1}/plans/${randomUUID()}`);
    const bad = await get(`/api/ee/client/sites/${a1}/plans/not-a-uuid`);
    for (const res of [other, random, bad]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_SHARED);
    }
  });

  it('answers 404 for a bad range on a foreign site and 400 on an own site', async () => {
    const foreign = await get(`${endpoints(b1).visibility}?range=nope`);
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(NOT_SHARED);
    const own = await get(`${endpoints(a1).visibility}?range=nope`);
    expect(own.status).toBe(400);
    const ok = await get(`${endpoints(a1).visibility}?range=6m`);
    expect(ok.status).toBe(200);
  });

  it('refuses the owner on the portal API with 404', async () => {
    const res = await get('/api/ee/client', ownerCookie);
    expect(res.status).toBe(404);
    const site = await get(endpoints(a1).site, ownerCookie);
    expect(site.status).toBe(404);
  });

  it('answers 403 CLIENT_ACCESS_OFF on every portal route after the owner leaves the Agency plan', async () => {
    const { users } = await import('@shared/schemas/auth');
    const { eq } = await import('drizzle-orm');
    const agency = await fixture.owner('agency25');
    const client = await fixture.client(agency.id, 'Downgraded');
    const site = await fixture.site(agency.id);
    await db.insert(clientSites).values({ domainId: site, clientId: client });
    const cookie = await fixture.cookie(await fixture.clientUser(agency.id, client));
    expect((await get('/api/ee/client', cookie)).status).toBe(200);

    await db.update(users).set({ plan: 'pro3' }).where(eq(users.id, agency.id));

    const e = endpoints(site);
    for (const path of ['/api/ee/client', '/api/ee/client/header', e.site, e.visibility, e.plan]) {
      const res = await get(path, cookie);
      expect(res.status, path).toBe(403);
      expect(res.body.code, path).toBe('CLIENT_ACCESS_OFF');
    }
  });

  it('answers 401 without a login', async () => {
    const res = await request(app).get('/api/ee/client');
    expect(res.status).toBe(401);
  });

  it('stops showing a site on the next read after the owner moves it to another client', async () => {
    const { setClientSites } = await import('../ee/clients');
    await setClientSites(owner.id, clientB, [a1, b1]);

    const detail = await get(endpoints(a1).site);
    expect(detail.status).toBe(404);
    expect(detail.body).toEqual(NOT_SHARED);
    const list = await get('/api/ee/client');
    expect(list.status).toBe(200);
    expect(list.body.sites.map((s: { domainId: string }) => s.domainId)).not.toContain(a1);
  });
});
