import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import type express from 'express';
import type { User } from '@shared/schemas/auth';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

const sendMail = vi.fn();
vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  sendTransactionalEmail: (...args: unknown[]) => sendMail(...args),
}));

/**
 * The team and invite routes on a real database (phase 3e): an invite and a
 * sign-up through its link, an existing user who accepts, the cut-off of
 * every way in when a member is removed or leaves, and the refusal of a second
 * invite for a member. Runs only with WP_DB_TESTS=1 against the e2e test
 * database in ~/.genready-e2e-db. Never prints the URL. Every row carries the
 * run ID and goes in afterAll. The email sender is a mock: nothing is sent.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const GOOD_PASSWORD = 'Str0ng!Team-pass';

describe.skipIf(!RUN)('team and invite routes on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let app: express.Express;
  let owner: User;
  let ownerCookie: string;
  let siteIds: string[];
  let n = 0;

  beforeAll(async () => {
    await fixture.open();
    owner = await fixture.owner('agency50');
    siteIds = [await fixture.site(owner.id), await fixture.site(owner.id)];
    ownerCookie = await fixture.cookie(owner);

    const [{ eeRouter }, { default: domainsRouter }, { default: apiV1Router }] = await Promise.all([
      import('../ee/router'),
      import('../routes/domains'),
      import('../routes/apiV1'),
    ]);
    app = await agencyTestApp((a) => {
      a.use('/api/v1', apiV1Router);
      a.use(eeRouter);
      a.use(domainsRouter);
    });
  }, TIMEOUT_MS);

  afterAll(async () => {
    expect(await fixture.close()).toBe(0);
  }, TIMEOUT_MS);

  beforeEach(() => sendMail.mockReset());

  /** The token in the link of the last invite email. */
  const lastToken = (): string => {
    const mail = sendMail.mock.calls.at(-1)?.[0] as { text: string } | undefined;
    const found = mail?.text.match(/\/invite\/([A-Za-z0-9_-]+)/);
    if (!found) throw new Error('no invite link in the last email');
    return found[1];
  };
  const email = () => fixture.emailFor(`t${(n += 1)}`);
  const inviteAs = (cookie: string, to: string) =>
    request(app).post('/api/ee/team/invites').set('Cookie', cookie).send({ email: to });
  const siteList = async (cookie: string) => {
    const res = await request(app).get('/api/domains').set('Cookie', cookie);
    return { status: res.status, ids: (res.body.domains ?? []).map((d: { id: string }) => d.id) };
  };
  const authCookie = (res: request.Response): string => {
    const raw = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('auth-token='),
    );
    if (!raw) throw new Error('no auth-token cookie');
    return raw.split(';')[0];
  };

  it('invites by email, then a new person signs up through the link and reads the sites of the owner', async () => {
    const to = email();
    const created = await inviteAs(ownerCookie, to);
    expect(created.status).toBe(201);
    expect(created.body.emailSent).toBe(true);
    const token = lastToken();
    expect((sendMail.mock.calls.at(-1)?.[0] as { to: string }).to).toBe(to);

    const preview = await request(app).get(`/api/ee/invites/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.userExists).toBe(false);
    expect(preview.body.role).toBe('member');
    expect(preview.body.email).toBe(`${to[0]}***${to.slice(to.indexOf('@'))}`);
    expect(Object.keys(preview.body).sort()).toEqual(
      ['agencyName', 'clientName', 'email', 'role', 'userExists'].sort(),
    );

    const signup = await request(app)
      .post(`/api/ee/invites/${token}/signup`)
      .send({ username: `agdb${Date.now().toString(36)}`, password: GOOD_PASSWORD });
    expect(signup.status).toBe(201);
    expect(signup.body.role).toBe('member');
    expect(signup.body.user.email).toBe(to);
    expect(JSON.stringify(signup.body)).not.toMatch(/\$2[aby]\$|password/i);

    const list = await siteList(authCookie(signup));
    expect(list.status).toBe(200);
    expect([...list.ids].sort()).toEqual([...siteIds].sort());

    // The token is spent: a second preview finds nothing.
    expect((await request(app).get(`/api/ee/invites/${token}`)).status).toBe(404);

    const team = await request(app).get('/api/ee/team').set('Cookie', ownerCookie);
    expect(team.status).toBe(200);
    expect(team.body.canManage).toBe(true);
    expect(team.body.members.map((m: { email: string }) => m.email)).toContain(to);
    expect(team.body.owner.email).toBe(owner.email);
  });

  it('lets an existing free user sign in, accept, and read the sites of the owner', async () => {
    const existing = await fixture.owner('free');
    const cookie = await fixture.cookie(existing);
    expect((await inviteAs(ownerCookie, existing.email)).status).toBe(201);
    const token = lastToken();

    const preview = await request(app).get(`/api/ee/invites/${token}`);
    expect(preview.body.userExists).toBe(true);

    expect((await siteList(cookie)).ids).toEqual([]);
    const accepted = await request(app)
      .post(`/api/ee/invites/${token}/accept`)
      .set('Cookie', cookie);
    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({ role: 'member' });
    expect([...(await siteList(cookie)).ids].sort()).toEqual([...siteIds].sort());

    const asMember = await request(app).get('/api/ee/team').set('Cookie', cookie);
    expect(asMember.status).toBe(200);
    expect(asMember.body.canManage).toBe(false);
  });

  it('refuses an accept by another signed-in user with INVITE_EMAIL_MISMATCH', async () => {
    const other = await fixture.owner('free');
    expect((await inviteAs(ownerCookie, email())).status).toBe(201);
    const res = await request(app)
      .post(`/api/ee/invites/${lastToken()}/accept`)
      .set('Cookie', await fixture.cookie(other));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('INVITE_EMAIL_MISMATCH');
  });

  it('answers 409 ALREADY_IN_TEAM for a second invite to a member', async () => {
    const member = await fixture.member(owner.id);
    const res = await inviteAs(ownerCookie, member.email);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_IN_TEAM');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('refuses a bad id on the pick with 400, not 500', async () => {
    const res = await request(app)
      .put('/api/ee/team/active')
      .set('Cookie', ownerCookie)
      .send({ userIds: ['not-a-uuid'] });
    expect(res.status).toBe(400);
  });

  const MCP_SCOPES = ['domain:read'];

  /** A key, an OAuth access token and a cookie for the person. */
  async function ways(user: User) {
    const { issueGrant } = await import('../services/oauth/tokens');
    const { mcpResourceUri } = await import('../routes/oauth');
    const grant = await issueGrant({
      userId: user.id,
      clientId: 'agency-db-test',
      scopes: MCP_SCOPES,
      audience: mcpResourceUri(),
    });
    return {
      key: await fixture.apiKey(user, MCP_SCOPES),
      oauth: grant.accessToken,
      cookie: await fixture.cookie(user),
    };
  }
  const v1 = (token: string) =>
    request(app).get('/api/v1/domains').set('Authorization', `Bearer ${token}`);

  it('ends every way in at once when the owner removes a member', async () => {
    const member = await fixture.member(owner.id);
    const w = await ways(member);
    // The key is now in the cache.
    expect((await v1(w.key)).status).toBe(200);
    expect((await v1(w.oauth)).status).toBe(200);
    expect((await siteList(w.cookie)).status).toBe(200);

    const removed = await request(app)
      .delete(`/api/ee/team/members/${member.id}`)
      .set('Cookie', ownerCookie);
    expect(removed.status).toBe(204);

    expect((await v1(w.key)).status).toBe(401);
    expect((await v1(w.oauth)).status).toBe(401);
    expect((await siteList(w.cookie)).status).toBe(401);
    // A second removal finds no member.
    const again = await request(app)
      .delete(`/api/ee/team/members/${member.id}`)
      .set('Cookie', ownerCookie);
    expect(again.status).toBe(404);
  });

  it('shows the paused member active on the Team page after the owner removes a member', async () => {
    const small = await fixture.owner('agency10');
    const cookie = await fixture.cookie(small);
    const a = await fixture.member(small.id);
    await fixture.member(small.id);
    const b = await fixture.member(small.id, { suspended: true });
    sendMail.mockResolvedValue(undefined);
    const removed = await request(app).delete(`/api/ee/team/members/${a.id}`).set('Cookie', cookie);
    expect(removed.status).toBe(204);

    const view = await request(app).get('/api/ee/team').set('Cookie', cookie);
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({ seats: 3, used: 3 });
    const shown = view.body.members.find((m: { userId: string }) => m.userId === b.id);
    expect(shown.suspended).toBe(false);
    const refused = await inviteAs(cookie, email());
    expect(refused.body.code).toBe('NO_FREE_SEAT');
  });

  it('refuses a member who tries to remove another member', async () => {
    const a = await fixture.member(owner.id);
    const b = await fixture.member(owner.id);
    const res = await request(app)
      .delete(`/api/ee/team/members/${b.id}`)
      .set('Cookie', await fixture.cookie(a));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWNER_ONLY');
  });

  it('ends every way in at once when a client user leaves', async () => {
    const clientId = await fixture.client(owner.id, 'Northwind');
    const user = await fixture.clientUser(owner.id, clientId);
    const w = await ways(user);
    // A client login never reads the API of the owner, but the key is validated and cached.
    expect((await v1(w.key)).status).toBe(403);

    const left = await request(app).post('/api/ee/team/leave').set('Cookie', w.cookie);
    expect(left.status).toBe(204);
    expect(String(left.headers['set-cookie'])).toMatch(/auth-token=;/);

    expect((await v1(w.key)).status).toBe(401);
    expect((await v1(w.oauth)).status).toBe(401);
    expect((await siteList(w.cookie)).status).toBe(401);
  });

  it('lets a paused member leave, and keeps an owner in', async () => {
    const paused = await fixture.member(owner.id, { suspended: true });
    const cookie = await fixture.cookie(paused);
    expect((await siteList(cookie)).status).toBe(403);
    expect((await request(app).post('/api/ee/team/leave').set('Cookie', cookie)).status).toBe(204);
    expect((await siteList(cookie)).status).toBe(401);

    const ownerLeave = await request(app).post('/api/ee/team/leave').set('Cookie', ownerCookie);
    expect(ownerLeave.status).toBe(400);
  });
});
