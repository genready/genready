import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import type express from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import type { User } from '@shared/schemas/auth';
import { accountInvites, accountMembers, clients, clientSites } from '@shared/schemas/agency';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

const sendMail = vi.fn();
vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  sendTransactionalEmail: (...args: unknown[]) => sendMail(...args),
}));

/**
 * The client routes on a real database (phase 3e): a unique name without case,
 * sites that move between clients, a client delete that ends the logins, the
 * limit of 5 logins under parallel invites, "create clients from names" that
 * runs twice, and the client on the site list for a member. Runs only with
 * WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db. Never
 * prints the URL. Every row carries the run ID and goes in afterAll. The email
 * sender is a mock: nothing is sent.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;

describe.skipIf(!RUN)('client routes on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let app: express.Express;
  let db: (typeof import('../db'))['db'];
  let n = 0;

  beforeAll(async () => {
    await fixture.open();
    ({ db } = await import('../db'));
    const [{ eeRouter }, { default: domainsRouter }] = await Promise.all([
      import('../ee/router'),
      import('../routes/domains'),
    ]);
    app = await agencyTestApp((a) => {
      a.use(eeRouter);
      a.use(domainsRouter);
    });
  }, TIMEOUT_MS);

  afterAll(async () => {
    expect(await fixture.close()).toBe(0);
  }, TIMEOUT_MS);

  beforeEach(() => sendMail.mockReset().mockResolvedValue(undefined));

  const email = () => fixture.emailFor(`c${(n += 1)}`);
  const as = (cookie: string) => ({
    get: (path: string) => request(app).get(path).set('Cookie', cookie),
    post: (path: string, body?: object) =>
      request(app)
        .post(path)
        .set('Cookie', cookie)
        .send(body ?? {}),
    patch: (path: string, body: object) =>
      request(app).patch(path).set('Cookie', cookie).send(body),
    put: (path: string, body: object) => request(app).put(path).set('Cookie', cookie).send(body),
    del: (path: string) => request(app).delete(path).set('Cookie', cookie),
  });
  /** A fresh Agency owner with its cookie. */
  async function agency(plan = 'agency25') {
    const owner = await fixture.owner(plan);
    return { owner, api: as(await fixture.cookie(owner)) };
  }
  const siteIdsOf = async (clientId: string) =>
    (await db.select().from(clientSites).where(eq(clientSites.clientId, clientId)))
      .map((r) => r.domainId)
      .sort();

  it('creates, lists, renames and deletes a client, and keeps the name unique without case', async () => {
    const { owner, api } = await agency();
    const created = await api.post('/api/ee/clients', { name: ' Acme ' });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const list = await api.get('/api/ee/clients');
    expect(list.body.clients).toHaveLength(1);
    expect(list.body.clients[0]).toMatchObject({
      id,
      name: 'Acme',
      domainIds: [],
      users: [],
      invites: [],
    });

    const twin = await api.post('/api/ee/clients', { name: 'acme' });
    expect(twin.status).toBe(409);
    expect(twin.body.code).toBe('CLIENT_NAME_TAKEN');

    const beta = (await api.post('/api/ee/clients', { name: 'Beta' })).body.id as string;
    const clash = await api.patch(`/api/ee/clients/${beta}`, { name: 'ACME' });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('CLIENT_NAME_TAKEN');
    // The same name with other letters is the same client: a rename to itself works.
    expect((await api.patch(`/api/ee/clients/${id}`, { name: 'ACME' })).status).toBe(200);
    expect(
      (await api.get('/api/ee/clients')).body.clients.map((c: { name: string }) => c.name),
    ).toContain('ACME');

    // Another owner may use the same name.
    const other = await agency();
    expect((await other.api.post('/api/ee/clients', { name: 'Beta' })).status).toBe(201);

    expect((await api.del(`/api/ee/clients/${beta}`)).status).toBe(204);
    expect((await api.del(`/api/ee/clients/${beta}`)).status).toBe(404);
    expect(await db.select().from(clients).where(eq(clients.ownerId, owner.id))).toHaveLength(1);
  });

  it('answers 404 for a client of another owner on every route, and changes nothing', async () => {
    const mine = await agency();
    const theirs = await agency();
    const clientId = await fixture.client(theirs.owner.id, 'Theirs');
    const inviteTo = email();
    expect(
      (await theirs.api.post(`/api/ee/clients/${clientId}/invites`, { email: inviteTo })).status,
    ).toBe(201);
    const [invite] = await db
      .select()
      .from(accountInvites)
      .where(eq(accountInvites.clientId, clientId));
    const user = await fixture.clientUser(theirs.owner.id, clientId);
    const site = await fixture.site(mine.owner.id);

    const results = await Promise.all([
      mine.api.patch(`/api/ee/clients/${clientId}`, { name: 'Mine now' }),
      mine.api.put(`/api/ee/clients/${clientId}/sites`, { domainIds: [site] }),
      mine.api.post(`/api/ee/clients/${clientId}/invites`, { email: email() }),
      mine.api.post(`/api/ee/clients/${clientId}/invites/${invite.id}/resend`),
      mine.api.del(`/api/ee/clients/${clientId}/invites/${invite.id}`),
      mine.api.del(`/api/ee/clients/${clientId}/users/${user.id}`),
      mine.api.del(`/api/ee/clients/${clientId}`),
    ]);
    expect(results.map((r) => r.status)).toEqual(Array(7).fill(404));

    const [row] = await db.select().from(clients).where(eq(clients.id, clientId));
    expect(row.name).toBe('Theirs');
    expect(await siteIdsOf(clientId)).toEqual([]);
    expect(
      await db.select().from(accountInvites).where(eq(accountInvites.id, invite.id)),
    ).toHaveLength(1);
    expect(
      await db.select().from(accountMembers).where(eq(accountMembers.userId, user.id)),
    ).toHaveLength(1);
  });

  it('puts sites in a client, moves them between clients, and refuses a site of another owner without a change', async () => {
    const { owner, api } = await agency();
    const a = await fixture.client(owner.id, 'A');
    const b = await fixture.client(owner.id, 'B');
    const [s1, s2, s3] = [
      await fixture.site(owner.id),
      await fixture.site(owner.id),
      await fixture.site(owner.id),
    ];

    expect((await api.put(`/api/ee/clients/${a}/sites`, { domainIds: [s1, s2] })).status).toBe(200);
    expect(await siteIdsOf(a)).toEqual([s1, s2].sort());

    // s2 moves from A to B. s1 is not listed for A any more, so it leaves A.
    expect((await api.put(`/api/ee/clients/${b}/sites`, { domainIds: [s2, s3] })).status).toBe(200);
    expect(await siteIdsOf(b)).toEqual([s2, s3].sort());
    expect(await siteIdsOf(a)).toEqual([s1]);
    expect((await api.put(`/api/ee/clients/${a}/sites`, { domainIds: [] })).status).toBe(200);
    expect(await siteIdsOf(a)).toEqual([]);

    // A site of another owner, with a valid one in the same list: nothing changes.
    const foreign = await fixture.site((await fixture.owner('agency25')).id);
    const refused = await api.put(`/api/ee/clients/${b}/sites`, { domainIds: [s1, foreign] });
    expect(refused.status).toBe(404);
    expect(refused.body.code).toBe('SITE_NOT_FOUND');
    expect(await siteIdsOf(b)).toEqual([s2, s3].sort());
    expect(await siteIdsOf(a)).toEqual([]);

    // An archived site and an unknown id are not live sites of the owner.
    const archived = await fixture.site(owner.id, { archived: true });
    const gone = await api.put(`/api/ee/clients/${b}/sites`, { domainIds: [archived] });
    expect(gone.body.code).toBe('SITE_NOT_FOUND');
    const unknown = await api.put(`/api/ee/clients/${b}/sites`, {
      domainIds: ['00000000-0000-4000-8000-000000000000'],
    });
    expect(unknown.body.code).toBe('SITE_NOT_FOUND');
    expect(await siteIdsOf(b)).toEqual([s2, s3].sort());
    // A paused site is a live site: it can be put in a client.
    const paused = await fixture.site(owner.id, { paused: true });
    expect((await api.put(`/api/ee/clients/${a}/sites`, { domainIds: [paused] })).status).toBe(200);
  });

  it('deletes a client with its logins: rows go, every way in ends, sites and invites cascade', async () => {
    const { owner, api } = await agency();
    const clientId = (await api.post('/api/ee/clients', { name: 'Doomed' })).body.id as string;
    const site = await fixture.site(owner.id);
    await api.put(`/api/ee/clients/${clientId}/sites`, { domainIds: [site] });
    const user = await fixture.clientUser(owner.id, clientId);
    const userCookie = await fixture.cookie(user);
    // A client login reads no site data, but the session works.
    expect((await as(userCookie).get('/api/domains')).status).toBe(403);
    await api.post(`/api/ee/clients/${clientId}/invites`, { email: email() });
    const other = await fixture.client(owner.id, 'Stays');
    const otherUser = await fixture.clientUser(owner.id, other);

    expect((await api.del(`/api/ee/clients/${clientId}`)).status).toBe(204);

    expect(await db.select().from(clients).where(eq(clients.id, clientId))).toHaveLength(0);
    expect(
      await db.select().from(accountMembers).where(eq(accountMembers.userId, user.id)),
    ).toHaveLength(0);
    expect(await db.select().from(clientSites).where(eq(clientSites.domainId, site))).toHaveLength(
      0,
    );
    expect(
      await db.select().from(accountInvites).where(eq(accountInvites.clientId, clientId)),
    ).toHaveLength(0);
    // The session of the login is revoked. The user row stays as a free account.
    expect((await as(userCookie).get('/api/domains')).status).toBe(401);
    const { storage } = await import('../storage');
    expect(await storage.getUser(user.id)).toBeDefined();
    // The other client, its login and the site of the owner stay.
    expect(
      await db.select().from(accountMembers).where(eq(accountMembers.userId, otherUser.id)),
    ).toHaveLength(1);
    expect(sendMail).toHaveBeenCalledTimes(2); // the invite, and the removal of the login
  });

  it('ends the session of a login that joins the client while the delete waits for the seat lock', async () => {
    const { owner } = await agency();
    const clientId = await fixture.client(owner.id, 'Racing');
    const { pool } = await import('../db');
    const { deleteClient } = await import('../ee/clients');
    const holder = await pool.connect();
    let deleting: Promise<boolean> | undefined;
    let lateCookie = '';
    let late: User | undefined;
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT pg_advisory_xact_lock(hashtextextended('seat-limit:' || $1, 0))`, [
        owner.id,
      ]);
      deleting = deleteClient(owner.id, clientId);
      deleting.catch(() => {});
      // The delete has read the client and now waits for the lock. A login joins in that moment.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      late = await fixture.clientUser(owner.id, clientId);
      lateCookie = await fixture.cookie(late);
    } finally {
      await holder.query('COMMIT');
      holder.release();
    }
    expect(await deleting).toBe(true);

    expect(await db.select().from(clients).where(eq(clients.id, clientId))).toHaveLength(0);
    // Not a silent session on an empty account: every way in of the login ended.
    expect((await as(lateCookie).get('/api/domains')).status).toBe(401);
    const mails = sendMail.mock.calls.map((c) => c[0] as { to: string; subject: string });
    expect(mails.filter((m) => m.to === late!.email)).toHaveLength(1);
    expect(mails[0].subject).toContain('ended');
  });

  it('answers 404 to a client invite when the client is deleted after the route checked it', async () => {
    const { owner } = await agency();
    const clientId = await fixture.client(owner.id, 'Gone');
    await db.delete(clients).where(eq(clients.id, clientId));
    const { createInvite } = await import('../ee/invites');
    const { ClientNotFoundError } = await import('../ee/clients');
    await expect(
      createInvite({
        ownerId: owner.id,
        invitedBy: owner.id,
        email: email(),
        role: 'client',
        clientId,
        now: new Date(),
      }),
    ).rejects.toBeInstanceOf(ClientNotFoundError);
  });

  it('names the client of a site only when the client and the site have the same owner', async () => {
    const { owner } = await agency();
    const other = await fixture.owner('agency25');
    const clientId = await fixture.client(owner.id, 'Own client');
    const own = await fixture.site(owner.id);
    const foreign = await fixture.site(other.id);
    // A bad row: a site of another owner in this client.
    await db.insert(clientSites).values([
      { domainId: own, clientId },
      { domainId: foreign, clientId },
    ]);
    const { clientNameForDomain } = await import('../ee/clients');
    expect(await clientNameForDomain(own)).toBe('Own client');
    expect(await clientNameForDomain(foreign)).toBeNull();
  });

  it('gives CLIENT_USER_LIMIT for the sixth login or open invite, and never lets parallel invites pass 5', async () => {
    const { owner, api } = await agency();
    const clientId = (await api.post('/api/ee/clients', { name: 'Busy' })).body.id as string;
    for (let i = 0; i < 3; i += 1) await fixture.clientUser(owner.id, clientId);
    for (let i = 0; i < 2; i += 1) {
      const ok = await api.post(`/api/ee/clients/${clientId}/invites`, { email: email() });
      expect(ok.status).toBe(201);
    }
    const sixth = await api.post(`/api/ee/clients/${clientId}/invites`, { email: email() });
    expect(sixth.status).toBe(409);
    expect(sixth.body.code).toBe('CLIENT_USER_LIMIT');

    // 8 parallel invites for a client with 1 free place: 1 passes. A member sends them
    // (the limit of 20 invites an hour counts per person).
    const member = await fixture.member(owner.id);
    const memberApi = as(await fixture.cookie(member));
    const second = (await api.post('/api/ee/clients', { name: 'Parallel' })).body.id as string;
    for (let i = 0; i < 4; i += 1) await fixture.clientUser(owner.id, second);
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        memberApi.post(`/api/ee/clients/${second}/invites`, { email: email() }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.body.code === 'CLIENT_USER_LIMIT')).toHaveLength(7);
    expect(
      await db.select().from(accountInvites).where(eq(accountInvites.clientId, second)),
    ).toHaveLength(1);
  });

  it('refuses a client invite after the plan fell below Agency, before any write', async () => {
    const { owner, api } = await agency('agency10');
    const clientId = (await api.post('/api/ee/clients', { name: 'Lapsed' })).body.id as string;
    const { createInvite, resendInvite } = await import('../ee/invites');
    const first = await createInvite({
      ownerId: owner.id,
      invitedBy: owner.id,
      email: email(),
      role: 'client',
      clientId,
      now: new Date(),
    });
    const { users } = await import('@shared/schemas/auth');
    await db.update(users).set({ plan: 'pro3' }).where(eq(users.id, owner.id));
    const to = email();
    await expect(
      createInvite({
        ownerId: owner.id,
        invitedBy: owner.id,
        email: to,
        role: 'client',
        clientId,
        now: new Date(),
      }),
    ).rejects.toMatchObject({ code: 'INVITE_OFF' });
    await expect(resendInvite(owner.id, first.inviteId, new Date())).rejects.toMatchObject({
      code: 'INVITE_OFF',
    });
    const rows = await db
      .select()
      .from(accountInvites)
      .where(eq(accountInvites.clientId, clientId));
    expect(rows.map((r) => r.email)).not.toContain(to);
    // The route refuses first, with the plan code.
    expect(
      (await api.post(`/api/ee/clients/${clientId}/invites`, { email: email() })).body.code,
    ).toBe('PLAN_REQUIRED');
  });

  it('keeps invite and login routes inside their client', async () => {
    const { owner, api } = await agency();
    const a = (await api.post('/api/ee/clients', { name: 'A' })).body.id as string;
    const b = (await api.post('/api/ee/clients', { name: 'B' })).body.id as string;
    const ofA = await api.post(`/api/ee/clients/${a}/invites`, { email: email() });
    const memberInvite = await api.post('/api/ee/team/invites', { email: email() });
    expect(memberInvite.status).toBe(201);
    const userA = await fixture.clientUser(owner.id, a);
    const member = await fixture.member(owner.id);

    // The invite of A through the route of B, and the member invite through the route of A.
    expect((await api.del(`/api/ee/clients/${b}/invites/${ofA.body.inviteId}`)).status).toBe(404);
    expect(
      (await api.post(`/api/ee/clients/${b}/invites/${ofA.body.inviteId}/resend`)).status,
    ).toBe(404);
    expect(
      (await api.del(`/api/ee/clients/${a}/invites/${memberInvite.body.inviteId}`)).status,
    ).toBe(404);
    expect(
      (await api.post(`/api/ee/clients/${a}/invites/${memberInvite.body.inviteId}/resend`)).status,
    ).toBe(404);
    // A login of A through the route of B, and a team member through the route of A.
    expect((await api.del(`/api/ee/clients/${b}/users/${userA.id}`)).status).toBe(404);
    expect((await api.del(`/api/ee/clients/${a}/users/${member.id}`)).status).toBe(404);
    expect(
      await db
        .select()
        .from(accountMembers)
        .where(inArray(accountMembers.userId, [userA.id, member.id])),
    ).toHaveLength(2);

    // The right routes work.
    expect(
      (await api.post(`/api/ee/clients/${a}/invites/${ofA.body.inviteId}/resend`)).status,
    ).toBe(200);
    expect((await api.del(`/api/ee/clients/${a}/invites/${ofA.body.inviteId}`)).status).toBe(204);
    expect((await api.del(`/api/ee/clients/${a}/users/${userA.id}`)).status).toBe(204);
  });

  it('lists the logins and open invites of a client, with expired ones marked', async () => {
    const { owner, api } = await agency();
    const clientId = (await api.post('/api/ee/clients', { name: 'Listed' })).body.id as string;
    const user = await fixture.clientUser(owner.id, clientId, { suspended: true });
    const to = email();
    const sent = await api.post(`/api/ee/clients/${clientId}/invites`, { email: to });
    const expired = email();
    await api.post(`/api/ee/clients/${clientId}/invites`, { email: expired });
    await db
      .update(accountInvites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(and(eq(accountInvites.ownerId, owner.id), eq(accountInvites.email, expired)));

    const [view] = (await api.get('/api/ee/clients')).body.clients;
    expect(view.users).toEqual([
      { userId: user.id, name: user.name, email: user.email, suspended: true },
    ]);
    const byEmail = Object.fromEntries(
      view.invites.map((i: { email: string; expired: boolean }) => [i.email, i]),
    );
    expect(byEmail[to]).toMatchObject({ id: sent.body.inviteId, expired: false });
    expect(byEmail[expired].expired).toBe(true);
    expect(JSON.stringify(view)).not.toMatch(/token/i);
  });

  it('creates clients from the old client names, once', async () => {
    const { owner, api } = await agency();
    const s = [
      await fixture.site(owner.id, { clientName: ' Acme ' }),
      await fixture.site(owner.id, { clientName: 'acme' }),
      await fixture.site(owner.id, { clientName: 'Beta' }),
      await fixture.site(owner.id, { clientName: '  ' }),
      await fixture.site(owner.id),
      await fixture.site(owner.id, { clientName: 'Gamma', archived: true }),
    ];
    const taken = await fixture.client(owner.id, 'ACME');
    const inBeta = await fixture.client(owner.id, 'Other');
    await api.put(`/api/ee/clients/${inBeta}/sites`, { domainIds: [s[2]] });

    const first = await api.post('/api/ee/clients/from-names');
    expect(first.status).toBe(200);
    // Acme reuses the client that exists. Beta's site is in a client already, so no client Beta.
    expect(first.body).toEqual({ created: 0, sitesAdded: 2 });
    expect(await siteIdsOf(taken)).toEqual([s[0], s[1]].sort());

    const more = await fixture.site(owner.id, { clientName: 'Delta' });
    const second = await api.post('/api/ee/clients/from-names');
    expect(second.body).toEqual({ created: 1, sitesAdded: 1 });
    const third = await api.post('/api/ee/clients/from-names');
    expect(third.body).toEqual({ created: 0, sitesAdded: 0 });

    const names = (await api.get('/api/ee/clients')).body.clients
      .map((c: { name: string }) => c.name)
      .sort();
    expect(names).toEqual(['ACME', 'Delta', 'Other']);
    const delta = (await db.select().from(clients).where(eq(clients.ownerId, owner.id))).find(
      (c) => c.name === 'Delta',
    )!;
    expect(await siteIdsOf(delta.id)).toEqual([more]);
    // The column stays as it was.
    const { domains } = await import('@shared/schemas/domains');
    const [row] = await db.select().from(domains).where(eq(domains.id, s[0]));
    expect(row.clientName).toBe(' Acme ');
  });

  it('runs 2 parallel "create clients from names" without a duplicate or an error', async () => {
    const { owner, api } = await agency();
    await fixture.site(owner.id, { clientName: 'Solo' });
    await fixture.site(owner.id, { clientName: 'Duo' });
    const [x, y] = await Promise.all([
      api.post('/api/ee/clients/from-names'),
      api.post('/api/ee/clients/from-names'),
    ]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(await db.select().from(clients).where(eq(clients.ownerId, owner.id))).toHaveLength(2);
  });

  it('shows client.name on the site list and the site for the owner and for a member, and null for a site without one', async () => {
    const { owner, api } = await agency();
    const clientId = (await api.post('/api/ee/clients', { name: 'Shown' })).body.id as string;
    const inClient = await fixture.site(owner.id);
    const free = await fixture.site(owner.id);
    await api.put(`/api/ee/clients/${clientId}/sites`, { domainIds: [inClient] });
    const member = await fixture.member(owner.id);
    const memberApi = as(await fixture.cookie(member));

    for (const who of [api, memberApi]) {
      const list = await who.get('/api/domains');
      const byId = Object.fromEntries(
        list.body.domains.map((d: { id: string; client: unknown }) => [d.id, d.client]),
      );
      expect(byId[inClient]).toEqual({ id: clientId, name: 'Shown' });
      expect(byId[free]).toBeNull();
      const one = await who.get(`/api/domains/${inClient}`);
      expect(one.body.domain.client).toEqual({ id: clientId, name: 'Shown' });
      expect((await who.get(`/api/domains/${free}`)).body.domain.client).toBeNull();
    }
  });
});
