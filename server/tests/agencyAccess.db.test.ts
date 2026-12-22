import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type express from 'express';
import { eq } from 'drizzle-orm';
import type { User } from '@shared/schemas/auth';
import { apiKeys, apiUsageLog } from '@shared/schemas/api';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

/**
 * Who a request acts for, proved on a real database (phase 3e): an owner is
 * unchanged, a team member reads the data of the owner, a paused member and a
 * client user are refused. Runs only with WP_DB_TESTS=1 against the e2e test
 * database in ~/.genready-e2e-db. Never prints the URL. Every row carries the
 * run ID and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;

describe.skipIf(!RUN)('account resolution on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let app: express.Express;
  let owner: User;
  let siteIds: string[];
  let member: User;
  let paused: User;
  let clientUser: User;
  let clientId: string;
  let cookies: { owner: string; member: string; paused: string; client: string };

  beforeAll(async () => {
    await fixture.open();
    owner = await fixture.owner('agency25');
    siteIds = [await fixture.site(owner.id), await fixture.site(owner.id)];
    // An archived site is in no list.
    await fixture.site(owner.id, { archived: true });
    member = await fixture.member(owner.id);
    paused = await fixture.member(owner.id, { suspended: true });
    clientId = await fixture.client(owner.id, 'Northwind');
    clientUser = await fixture.clientUser(owner.id, clientId);
    cookies = {
      owner: await fixture.cookie(owner),
      member: await fixture.cookie(member),
      paused: await fixture.cookie(paused),
      client: await fixture.cookie(clientUser),
    };

    const [{ default: domainsRouter }, { default: reportsRouter }] = await Promise.all([
      import('../routes/domains'),
      import('../routes/reports'),
    ]);
    const { default: polarRouter } = await import('../routes/polar');
    const { default: apiV1Router } = await import('../routes/apiV1');
    app = await agencyTestApp((a) => {
      a.use('/api/v1', apiV1Router);
      a.use('/api/polar', polarRouter);
      a.use(reportsRouter);
      a.use(domainsRouter);
    });
  }, TIMEOUT_MS);

  afterAll(async () => {
    // The users cascade to every row of the run: nothing is left behind.
    expect(await fixture.close()).toBe(0);
  }, TIMEOUT_MS);

  it('leaves an owner unchanged on the routes that read the account', async () => {
    const { listDomainsForUser, getReadableDomain, listLatestSiteRunsForUser, attachLatestScores } =
      await import('../services/domainService');
    const { getFullUsage } = await import('../services/usageService');

    const list = await request(app).get('/api/domains').set('Cookie', cookies.owner);
    const expectedList = attachLatestScores(
      await listDomainsForUser(owner.id),
      await listLatestSiteRunsForUser(owner.id),
    );
    expect(list.status).toBe(200);
    // Each site also carries its client (client: null for a site that is in none).
    expect(list.body).toEqual(
      JSON.parse(JSON.stringify({ domains: expectedList.map((d) => ({ ...d, client: null })) })),
    );
    expect(list.body.domains.map((d: { id: string }) => d.id).sort()).toEqual([...siteIds].sort());

    const one = await request(app).get(`/api/domains/${siteIds[0]}`).set('Cookie', cookies.owner);
    const readable = await getReadableDomain(siteIds[0], owner.id);
    expect(one.status).toBe(200);
    expect(one.body.domain.id).toBe(readable?.domain.id);
    expect(one.body.domain.hostname).toBe(readable?.domain.hostname);

    const usage = await request(app).get('/api/usage').set('Cookie', cookies.owner);
    const expectedUsage = await getFullUsage('agency25', owner.id);
    expect(usage.status).toBe(200);
    expect(usage.body.plan).toBe('agency25');
    expect(usage.body.subscriptionPlan).toBe('agency25');
    expect(usage.body.apiCredits).toEqual(
      JSON.parse(JSON.stringify({ ...usage.body.apiCredits, ...expectedUsage.apiCredits })),
    );

    const key = await fixture.apiKey(owner, ['domain:read']);
    const v1 = await request(app).get('/api/v1/domains').set('Authorization', `Bearer ${key}`);
    expect(v1.status).toBe(200);
    expect(v1.body.data.domains.map((d: { id: string }) => d.id).sort()).toEqual(
      (await listDomainsForUser(owner.id)).map((d) => d.id).sort(),
    );

    const me = await request(app).get('/api/auth/user').set('Cookie', cookies.owner);
    expect(me.status).toBe(200);
    expect(me.body.id).toBe(owner.id);
    expect(me.body.account).toMatchObject({ role: 'owner', plan: 'agency25', off: false });
  });

  it('shows a member the sites and the plan of the owner', async () => {
    const list = await request(app).get('/api/domains').set('Cookie', cookies.member);
    expect(list.status).toBe(200);
    expect(list.body.domains.map((d: { id: string }) => d.id).sort()).toEqual([...siteIds].sort());

    const me = await request(app).get('/api/auth/user').set('Cookie', cookies.member);
    expect(me.status).toBe(200);
    expect(me.body.id).toBe(member.id);
    expect(me.body.email).toBe(member.email);
    expect(me.body.plan).toBe('agency25');
    expect(me.body.account).toMatchObject({
      role: 'member',
      plan: 'agency25',
      off: false,
      clientId: null,
      clientName: null,
    });
    expect(JSON.stringify(me.body)).not.toContain(owner.email);
  });

  it('refuses a member on a billing route before any Polar call', async () => {
    const res = await request(app)
      .post('/api/polar/change')
      .set('Cookie', cookies.member)
      .send({ plan: 'agency10' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWNER_ONLY');
  });

  it('lists the sites of the owner for the key of a member, and logs the call on the owner', async () => {
    const key = await fixture.apiKey(member, ['domain:read']);
    const res = await request(app).get('/api/v1/domains').set('Authorization', `Bearer ${key}`);
    expect(res.status).toBe(200);
    expect(res.body.data.domains.map((d: { id: string }) => d.id).sort()).toEqual(
      [...siteIds].sort(),
    );

    const { db } = await import('../db');
    const [keyRow] = await db.select().from(apiKeys).where(eq(apiKeys.userId, member.id)).limit(1);
    // The row is written when the response finishes, so wait for it.
    let logged: { userId: string }[] = [];
    for (let i = 0; i < 50 && logged.length === 0; i++) {
      logged = await db
        .select({ userId: apiUsageLog.userId })
        .from(apiUsageLog)
        .where(eq(apiUsageLog.apiKeyId, keyRow.id));
      if (logged.length === 0) await new Promise((r) => setTimeout(r, 100));
    }
    expect(logged).toHaveLength(1);
    expect(logged[0].userId).toBe(owner.id);
  });

  it('refuses a paused member everywhere except on the account probe', async () => {
    const list = await request(app).get('/api/domains').set('Cookie', cookies.paused);
    expect(list.status).toBe(403);
    expect(list.body.code).toBe('SEAT_SUSPENDED');

    const me = await request(app).get('/api/auth/user').set('Cookie', cookies.paused);
    expect(me.status).toBe(200);
    expect(me.body.account).toMatchObject({ role: 'member', off: true });
  });

  it('refuses a client user on the app routes and shows the client on the account probe', async () => {
    const list = await request(app).get('/api/domains').set('Cookie', cookies.client);
    expect(list.status).toBe(403);
    expect(list.body.code).toBe('CLIENT_ACCOUNT');

    const analyze = await request(app)
      .post('/api/analyze')
      .set('Cookie', cookies.client)
      .send({ url: 'https://example.com' });
    expect(analyze.status).toBe(403);
    expect(analyze.body.code).toBe('CLIENT_ACCOUNT');

    const me = await request(app).get('/api/auth/user').set('Cookie', cookies.client);
    expect(me.status).toBe(200);
    // The plan of the agency is not sent to its client (fix wave PR 3, item C).
    expect(me.body.account).toMatchObject({
      role: 'client',
      plan: null,
      clientId,
      clientName: 'Northwind',
    });
  });
});
