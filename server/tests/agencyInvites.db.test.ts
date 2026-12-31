import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { sessions, users, type User } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import { apiKeys } from '@shared/schemas/api';
import { accountInvites, accountMembers } from '@shared/schemas/agency';
import { INVITE_DAYS } from '@shared/ee/agency';
import { AgencyDb } from './helpers/agencyDb';

const sendMail = vi.fn();
vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  sendTransactionalEmail: (...args: unknown[]) => sendMail(...args),
}));

/**
 * Invites, accept and owner delete on a real database (phase 3e): the seat
 * count under the advisory lock, the accept rules, the sign-up that rolls back
 * and the owner delete. Runs only with WP_DB_TESTS=1 against the e2e test
 * database in ~/.genready-e2e-db. Never prints the URL. Every row carries the
 * run ID and goes in afterAll. The email sender is a mock: nothing is sent.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const DAY = 86_400_000;

describe.skipIf(!RUN)('invites and membership on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let n = 0;
  let db: (typeof import('../db'))['db'];
  let pool: (typeof import('../db'))['pool'];
  let inv: typeof import('../ee/invites');
  let mem: typeof import('../ee/membership');
  let deletion: typeof import('../services/accountDeletion');
  const now = new Date();
  const noPolar = { renewingSubscription: async () => false };

  beforeAll(async () => {
    await fixture.open();
    ({ db, pool } = await import('../db'));
    inv = await import('../ee/invites');
    mem = await import('../ee/membership');
    deletion = await import('../services/accountDeletion');
  }, TIMEOUT_MS);

  afterAll(async () => {
    const left = await fixture.close();
    expect(left).toBe(0);
  }, TIMEOUT_MS);

  beforeEach(() => sendMail.mockReset());

  const email = () => fixture.emailFor(`i${(n += 1)}`);
  const invite = (
    ownerId: string,
    to: string,
    over: Partial<Parameters<typeof inv.createInvite>[0]> = {},
  ) =>
    inv.createInvite({
      ownerId,
      invitedBy: ownerId,
      email: to,
      role: 'member',
      clientId: null,
      now,
      ...over,
    });
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (err) {
      return (err as { code?: string }).code ?? `other:${(err as Error).message}`;
    }
    return 'resolved';
  };
  /**
   * Hold the seat lock of the owner (the key of applySeatLimit) in another
   * connection, start `work`, and report whether it finished while the lock was
   * held. Then release the lock and let `work` end.
   */
  const finishedWhileLocked = async (ownerId: string, work: () => Promise<unknown>) => {
    const holder = await pool.connect();
    let finished = false;
    let running: Promise<unknown> | undefined;
    let during = false;
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT pg_advisory_xact_lock(hashtextextended('seat-limit:' || $1, 0))`, [
        ownerId,
      ]);
      running = work().finally(() => {
        finished = true;
      });
      running.catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 1500));
      during = finished;
    } finally {
      await holder.query('COMMIT');
      holder.release();
      if (running) await running.catch(() => {});
    }
    return during;
  };
  const memberRow = async (userId: string) =>
    (await db.select().from(accountMembers).where(eq(accountMembers.userId, userId)))[0];
  const inviteRows = (ownerId: string) =>
    db.select().from(accountInvites).where(eq(accountInvites.ownerId, ownerId));

  describe('createInvite', () => {
    it('2 member invites fill the 3 seats of agency10 and the third is refused', async () => {
      const owner = await fixture.owner('agency10');
      await invite(owner.id, email());
      await invite(owner.id, email());
      expect(await codeOf(invite(owner.id, email()))).toBe('NO_FREE_SEAT');
      expect(await inviteRows(owner.id)).toHaveLength(2);
    });

    it('counts an active member as a seat and gives a free seat to a paused member before an invite', async () => {
      const owner = await fixture.owner('agency10');
      await fixture.member(owner.id);
      const paused = await fixture.member(owner.id, { suspended: true });
      // agency10: the owner and 2 members. The free seat goes to the paused member.
      expect(await codeOf(invite(owner.id, email()))).toBe('NO_FREE_SEAT');
      expect((await memberRow(paused.id)).suspendedAt).toBeNull();
      expect(await inviteRows(owner.id)).toHaveLength(0);
    });

    it('does not count an expired invite as a seat', async () => {
      const owner = await fixture.owner('agency10');
      const old = new Date(now.getTime() - (INVITE_DAYS + 1) * DAY);
      await invite(owner.id, email(), { now: old });
      await invite(owner.id, email(), { now: old });
      await invite(owner.id, email());
      await invite(owner.id, email());
      expect(await codeOf(invite(owner.id, email()))).toBe('NO_FREE_SEAT');
    });

    it('stores the address in lower case, replaces an open invite and never stores the token', async () => {
      const owner = await fixture.owner('agency10');
      const mixed = email().replace('agency-db', 'Agency-DB').replace('example.com', 'Example.COM');
      const first = await invite(owner.id, mixed);
      const second = await invite(owner.id, mixed.toUpperCase().replace('AGENCY-DB', 'agency-db'));
      const rows = await inviteRows(owner.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].email).toBe(mixed.toLowerCase());
      expect(rows[0].tokenHash).toBe(inv.hashInviteToken(second.token));
      expect(JSON.stringify(rows)).not.toContain(first.token);
      expect(JSON.stringify(rows)).not.toContain(second.token);
      expect(first.inviteId).toBe(second.inviteId);
      expect(await inv.readInvite(first.token, now)).toBeNull();
      expect((await inv.readInvite(second.token, now))?.email).toBe(mixed.toLowerCase());
    });

    it('sees a legacy mixed-case account as an existing user of the invite address', async () => {
      const owner = await fixture.owner('agency10');
      const legacy = fixture.emailFor(`Legacy${(n += 1)}`);
      await db.insert(users).values({ email: legacy, name: 'Legacy', plan: 'free' });
      const { token } = await invite(owner.id, legacy);
      const preview = await inv.readInvite(token, now);
      expect(preview?.email).toBe(legacy.toLowerCase());
      expect(preview?.userExists).toBe(true);
    });

    it('lets an open invite be replaced when all seats are used', async () => {
      const owner = await fixture.owner('agency10');
      const a = email();
      await invite(owner.id, a);
      await invite(owner.id, email());
      await expect(invite(owner.id, a)).resolves.toBeDefined();
    });

    it('replaces an expired invite of the same address', async () => {
      const owner = await fixture.owner('agency10');
      const a = email();
      await invite(owner.id, a, { now: new Date(now.getTime() - 30 * DAY) });
      await expect(invite(owner.id, a)).resolves.toBeDefined();
      expect(await inviteRows(owner.id)).toHaveLength(1);
    });

    it('refuses ALREADY_INVITED when an open invite of the address has another role or another client', async () => {
      const owner = await fixture.owner('agency25');
      const north = await fixture.client(owner.id, 'North');
      const south = await fixture.client(owner.id, 'South');
      const asMember = email();
      const asClient = email();
      await invite(owner.id, asMember);
      await invite(owner.id, asClient, { role: 'client', clientId: north });

      expect(await codeOf(invite(owner.id, asMember, { role: 'client', clientId: north }))).toBe(
        'ALREADY_INVITED',
      );
      expect(await codeOf(invite(owner.id, asClient))).toBe('ALREADY_INVITED');
      expect(await codeOf(invite(owner.id, asClient, { role: 'client', clientId: south }))).toBe(
        'ALREADY_INVITED',
      );
      // Nothing changed: each invite keeps its role and its client.
      const rows = await inviteRows(owner.id);
      const of = (to: string) => rows.find((r) => r.email === to)!;
      expect([of(asMember).role, of(asMember).clientId]).toEqual(['member', null]);
      expect([of(asClient).role, of(asClient).clientId]).toEqual(['client', north]);

      // The same role and the same client refresh the invite, as before.
      await expect(
        invite(owner.id, asClient, { role: 'client', clientId: north }),
      ).resolves.toBeDefined();
      await expect(invite(owner.id, asMember)).resolves.toBeDefined();
      expect(await inviteRows(owner.id)).toHaveLength(2);
    });

    it('refreshes a client invite when the API sends the client id in upper case', async () => {
      const owner = await fixture.owner('agency25');
      const north = await fixture.client(owner.id, 'North');
      const a = email();
      await invite(owner.id, a, { role: 'client', clientId: north });
      await expect(
        invite(owner.id, a, { role: 'client', clientId: north.toUpperCase() }),
      ).resolves.toBeDefined();
      expect(await inviteRows(owner.id)).toHaveLength(1);
    });

    it('replaces an expired invite of the address also when the role is different', async () => {
      const owner = await fixture.owner('agency25');
      const north = await fixture.client(owner.id, 'North');
      const a = email();
      await invite(owner.id, a, { now: new Date(now.getTime() - 30 * DAY) });
      await expect(invite(owner.id, a, { role: 'client', clientId: north })).resolves.toBeDefined();
      const rows = await inviteRows(owner.id);
      expect(rows.map((r) => [r.role, r.clientId])).toEqual([['client', north]]);
    });

    it('refuses the owner address and the address of a user in the team', async () => {
      const owner = await fixture.owner('agency10');
      const member = await fixture.member(owner.id);
      expect(await codeOf(invite(owner.id, owner.email.toUpperCase()))).toBe('ALREADY_IN_TEAM');
      expect(await codeOf(invite(owner.id, member.email))).toBe('ALREADY_IN_TEAM');
    });

    it('limits the logins of one client to 5, open invites included', async () => {
      const owner = await fixture.owner('agency25');
      const clientId = await fixture.client(owner.id, 'Northwind');
      for (let i = 0; i < 3; i += 1) await fixture.clientUser(owner.id, clientId);
      const a = email();
      await invite(owner.id, a, { role: 'client', clientId });
      await invite(owner.id, email(), { role: 'client', clientId });
      expect(await codeOf(invite(owner.id, email(), { role: 'client', clientId }))).toBe(
        'CLIENT_USER_LIMIT',
      );
      // The open invite of the same address does not count against itself.
      await expect(invite(owner.id, a, { role: 'client', clientId })).resolves.toBeDefined();
      // A client login never takes a team seat.
      await expect(invite(owner.id, email())).resolves.toBeDefined();
    });

    it('refuses a client invite for a client of another owner', async () => {
      const owner = await fixture.owner('agency25');
      const other = await fixture.owner('agency25');
      const clientId = await fixture.client(other.id, 'Other');
      expect(await codeOf(invite(owner.id, email(), { role: 'client', clientId }))).toMatch(
        /^other:/,
      );
    });

    it('gives 1 invite and NO_FREE_SEAT to the rest for 6 parallel invites for the last seat', async () => {
      const owner = await fixture.owner('agency10');
      await invite(owner.id, email());
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () => invite(owner.id, email())),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const codes = results.flatMap((r) =>
        r.status === 'rejected' ? [(r.reason as { code: string }).code] : [],
      );
      expect(codes).toEqual(Array(5).fill('NO_FREE_SEAT'));
      expect(await inviteRows(owner.id)).toHaveLength(2);
    });
  });

  describe('the seat lock', () => {
    it('makes createInvite wait while another transaction holds the lock of the owner', async () => {
      const owner = await fixture.owner('agency10');
      expect(await finishedWhileLocked(owner.id, () => invite(owner.id, email()))).toBe(false);
      expect(await inviteRows(owner.id)).toHaveLength(1);
    });

    it('makes acceptInvite and resendInvite wait for it too', async () => {
      const owner = await fixture.owner('agency10');
      const user = await fixture.owner('free');
      const { token, inviteId } = await invite(owner.id, user.email);
      expect(
        await finishedWhileLocked(owner.id, () => inv.resendInvite(owner.id, inviteId, now)),
      ).toBe(false);
      const fresh = await inv.resendInvite(owner.id, inviteId, now);
      expect(token).not.toBe(fresh.token);
      expect(
        await finishedWhileLocked(owner.id, () =>
          inv.acceptInvite(fresh.token, user, now, noPolar),
        ),
      ).toBe(false);
      expect(await memberRow(user.id)).toBeDefined();
    });
  });

  describe('acceptInvite', () => {
    it('makes the row, sets accepted_at and refuses a second accept of the token', async () => {
      const owner = await fixture.owner('agency10');
      const user = await fixture.owner('free');
      const { token } = await invite(owner.id, user.email);
      await expect(inv.acceptInvite(token, user, now, noPolar)).resolves.toEqual({
        ownerId: owner.id,
        role: 'member',
        clientId: null,
      });
      expect(await memberRow(user.id)).toMatchObject({ ownerId: owner.id, role: 'member' });
      expect((await inviteRows(owner.id))[0].acceptedAt).not.toBeNull();
      expect(await codeOf(inv.acceptInvite(token, user, now, noPolar))).toBe('INVITE_NOT_FOUND');
      expect(await inv.readInvite(token, now)).toBeNull();
    });

    it('lets only one of 2 parallel accepts of the same token pass', async () => {
      const owner = await fixture.owner('agency10');
      const user = await fixture.owner('free');
      const { token } = await invite(owner.id, user.email);
      const results = await Promise.allSettled([
        inv.acceptInvite(token, user, now, noPolar),
        inv.acceptInvite(token, user, now, noPolar),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect((failed.reason as { code: string }).code).toBe('INVITE_NOT_FOUND');
    });

    it('accepts a client invite with the client id', async () => {
      const owner = await fixture.owner('agency10');
      const clientId = await fixture.client(owner.id, 'Bluebird');
      const user = await fixture.owner('free');
      const { token } = await invite(owner.id, user.email, { role: 'client', clientId });
      await expect(inv.acceptInvite(token, user, now, noPolar)).resolves.toMatchObject({
        role: 'client',
        clientId,
      });
      expect(await memberRow(user.id)).toMatchObject({ role: 'client', clientId });
    });

    it('refuses an expired invite, another email and an owner without an Agency plan', async () => {
      const owner = await fixture.owner('agency10');
      const user = await fixture.owner('free');
      const stranger = await fixture.owner('free');
      const old = await invite(owner.id, user.email, {
        now: new Date(now.getTime() - 30 * DAY),
      });
      expect(await codeOf(inv.acceptInvite(old.token, user, now, noPolar))).toBe(
        'INVITE_NOT_FOUND',
      );
      const { token } = await invite(owner.id, user.email);
      expect(await codeOf(inv.acceptInvite(token, stranger, now, noPolar))).toBe(
        'INVITE_EMAIL_MISMATCH',
      );
      await db.update(users).set({ plan: 'pro3' }).where(eq(users.id, owner.id));
      expect(await codeOf(inv.acceptInvite(token, user, now, noPolar))).toBe('INVITE_OFF');
      expect(await memberRow(user.id)).toBeUndefined();
    });

    it('refuses a user with a live site, a paid plan, a renewing subscription or a team', async () => {
      const owner = await fixture.owner('agency50');
      const withSite = await fixture.owner('free');
      await fixture.site(withSite.id);
      const paid = await fixture.owner('pro1');
      const renewing = await fixture.owner('free');
      const clientOwner = await fixture.owner('free');
      await fixture.client(clientOwner.id, 'Mine');
      const other = await fixture.owner('agency10');
      const inTeam = await fixture.member(other.id);
      const cases: [User, string, typeof noPolar][] = [
        [withSite, 'HAS_SITES', noPolar],
        [paid, 'HAS_PAID_PLAN', noPolar],
        [renewing, 'HAS_PAID_PLAN', { renewingSubscription: async () => true }],
        [clientOwner, 'OWNS_A_TEAM', noPolar],
        [inTeam, 'ALREADY_IN_TEAM', noPolar],
      ];
      for (const [user, code, deps] of cases) {
        const { token } = await invite(owner.id, user.email);
        expect(await codeOf(inv.acceptInvite(token, user, now, deps)), user.email).toBe(code);
        const row = await memberRow(user.id);
        if (user.id === inTeam.id) expect(row?.ownerId).toBe(other.id);
        else expect(row).toBeUndefined();
      }
    });

    it('refuses INVITE_OFF when the inviting owner joined a team (an admin on plan free is internal)', async () => {
      const admin = await fixture.owner('free');
      await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.id));
      const user = await fixture.owner('free');
      const { token } = await invite(admin.id, user.email);
      const other = await fixture.owner('agency10');
      await db
        .insert(accountMembers)
        .values({ userId: admin.id, ownerId: other.id, role: 'member' });
      expect(await codeOf(inv.acceptInvite(token, user, now, noPolar))).toBe('INVITE_OFF');
      expect(await memberRow(user.id)).toBeUndefined();
    });

    it('lets an archived site pass and refuses a user who has an open invite as an owner', async () => {
      const owner = await fixture.owner('agency10');
      const archived = await fixture.owner('free');
      await fixture.site(archived.id, { archived: true });
      const a = await invite(owner.id, archived.email);
      await expect(inv.acceptInvite(a.token, archived, now, noPolar)).resolves.toBeDefined();

      const other = await fixture.owner('agency10');
      const inviter = await fixture.owner('agency10');
      await invite(inviter.id, email());
      const b = await invite(other.id, inviter.email);
      expect(await codeOf(inv.acceptInvite(b.token, inviter, now, noPolar))).toBe('OWNS_A_TEAM');
    });

    it('lets a Polar error go up and makes no row', async () => {
      const owner = await fixture.owner('agency10');
      const user = await fixture.owner('free');
      const { token } = await invite(owner.id, user.email);
      const boom = new Error('polar down');
      await expect(
        inv.acceptInvite(token, user, now, {
          renewingSubscription: async () => {
            throw boom;
          },
        }),
      ).rejects.toBe(boom);
      expect(await memberRow(user.id)).toBeUndefined();
      expect((await inviteRows(owner.id))[0].acceptedAt).toBeNull();
    });

    it('gives the seat of an open invite to a paused member first and answers NO_FREE_SEAT', async () => {
      const owner = await fixture.owner('agency10');
      const user = await fixture.owner('free');
      await fixture.member(owner.id);
      const { token } = await invite(owner.id, user.email);
      const paused = await fixture.member(owner.id, { suspended: true });
      expect(await codeOf(inv.acceptInvite(token, user, now, noPolar))).toBe('NO_FREE_SEAT');
      expect(await memberRow(user.id)).toBeUndefined();
      expect((await memberRow(paused.id)).suspendedAt).toBeNull();
      expect(await inviteRows(owner.id)).toHaveLength(0);
    });

    it('refuses when the seats shrank below the active members after the invite', async () => {
      const owner = await fixture.owner('agency10');
      const user = await fixture.owner('free');
      const { token } = await invite(owner.id, user.email);
      await fixture.member(owner.id);
      await fixture.member(owner.id);
      expect(await codeOf(inv.acceptInvite(token, user, now, noPolar))).toBe('NO_FREE_SEAT');
    });
  });

  describe('signUpWithInvite', () => {
    const input = () => ({
      username: `inv${randomBytes(5).toString('hex')}`,
      password: 'Sup3r-secret-pass',
      marketingConsent: false,
    });
    const byEmail = (to: string) => db.select().from(users).where(eq(users.email, to));

    it('makes the user with the invite email and the team row', async () => {
      const owner = await fixture.owner('agency10');
      const to = email();
      const { token } = await invite(owner.id, to);
      const created = await inv.signUpWithInvite(token, input(), now);
      expect(created.email).toBe(to);
      expect(created.createdVia).toBe('invite');
      expect(created.password).not.toContain('Sup3r');
      expect(await memberRow(created.id)).toMatchObject({ ownerId: owner.id, role: 'member' });
    });

    it('leaves no user for a bad token', async () => {
      const data = input();
      expect(await codeOf(inv.signUpWithInvite('no-such-token', data, now))).toBe(
        'INVITE_NOT_FOUND',
      );
      expect(
        await db.select({ id: users.id }).from(users).where(eq(users.username, data.username)),
      ).toHaveLength(0);
    });

    it('leaves no user when the owner has no Agency plan', async () => {
      const owner = await fixture.owner('agency10');
      const to = email();
      const { token } = await invite(owner.id, to);
      await db.update(users).set({ plan: 'free' }).where(eq(users.id, owner.id));
      expect(await codeOf(inv.signUpWithInvite(token, input(), now))).toBe('INVITE_OFF');
      expect(await byEmail(to)).toHaveLength(0);
    });

    it('deletes the new user when the accept fails after the user was made', async () => {
      const owner = await fixture.owner('agency10');
      const to = email();
      const { token } = await invite(owner.id, to);
      await invite(owner.id, email());
      // Two active members over the seats: the sign-up check passes, the accept does not.
      await fixture.member(owner.id);
      await fixture.member(owner.id);
      expect(await codeOf(inv.signUpWithInvite(token, input(), now))).toBe('NO_FREE_SEAT');
      expect(await byEmail(to)).toHaveLength(0);
    });

    it('refuses an address that already has an account, with no new user', async () => {
      const owner = await fixture.owner('agency10');
      const existing = await fixture.owner('free');
      const { token } = await invite(owner.id, existing.email);
      await expect(inv.signUpWithInvite(token, input(), now)).rejects.toMatchObject({
        name: 'InviteSignUpError',
        reason: 'EMAIL_EXISTS',
      });
    });
  });

  describe('resendInvite and cancelInvite', () => {
    it('gives a new token and a new expiry and kills the old token', async () => {
      const owner = await fixture.owner('agency10');
      const to = email();
      const first = await invite(owner.id, to, { now: new Date(now.getTime() - 30 * DAY) });
      const again = await inv.resendInvite(owner.id, first.inviteId, now);
      expect(again).toMatchObject({ email: to, role: 'member', clientId: null });
      expect(again.token).not.toBe(first.token);
      expect(await inv.readInvite(first.token, now)).toBeNull();
      expect((await inv.readInvite(again.token, now))?.email).toBe(to);
    });

    it('gives the seat of an expired invite to a paused member, not to the resend', async () => {
      const owner = await fixture.owner('agency10');
      await fixture.member(owner.id);
      const { inviteId } = await invite(owner.id, email(), {
        now: new Date(now.getTime() - 30 * DAY),
      });
      const paused = await fixture.member(owner.id, { suspended: true });
      expect(await codeOf(inv.resendInvite(owner.id, inviteId, now))).toBe('NO_FREE_SEAT');
      expect((await memberRow(paused.id)).suspendedAt).toBeNull();
    });

    it('refuses an accepted invite and the invite of another owner', async () => {
      const owner = await fixture.owner('agency10');
      const other = await fixture.owner('agency10');
      const user = await fixture.owner('free');
      const { token, inviteId } = await invite(owner.id, user.email);
      expect(await codeOf(inv.resendInvite(other.id, inviteId, now))).toBe('INVITE_NOT_FOUND');
      await inv.acceptInvite(token, user, now, noPolar);
      expect(await codeOf(inv.resendInvite(owner.id, inviteId, now))).toBe('INVITE_NOT_FOUND');
    });

    it('cancels an open invite once and frees the seat', async () => {
      const owner = await fixture.owner('agency10');
      await invite(owner.id, email());
      const { inviteId } = await invite(owner.id, email());
      const stranger = await fixture.owner('agency10');
      expect(await inv.cancelInvite(stranger.id, inviteId)).toBe(false);
      expect(await inv.cancelInvite(owner.id, inviteId)).toBe(true);
      expect(await inv.cancelInvite(owner.id, inviteId)).toBe(false);
      await expect(invite(owner.id, email())).resolves.toBeDefined();
    });
  });

  describe('membership', () => {
    it('removes a member: row gone, API key revoked, email sent, user kept as free', async () => {
      const owner = await fixture.owner('agency10');
      const member = await fixture.member(owner.id);
      const key = await fixture.apiKey(member, ['domain:read']);
      expect(key.length).toBeGreaterThan(10);
      sendMail.mockResolvedValue(undefined);

      expect(await mem.removeMember(owner.id, member.id, { role: 'member' })).toBe(true);
      expect(await memberRow(member.id)).toBeUndefined();
      const keys = await db.select().from(apiKeys).where(eq(apiKeys.userId, member.id));
      expect(keys.every((k) => k.revokedAt !== null)).toBe(true);
      const [kept] = await db.select().from(users).where(eq(users.id, member.id));
      expect(kept.plan).toBe('free');
      expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: member.email }));
      expect(await mem.removeMember(owner.id, member.id, { role: 'member' })).toBe(false);
    });

    it('removes a client login only with the right client', async () => {
      const owner = await fixture.owner('agency25');
      const a = await fixture.client(owner.id, 'A');
      const b = await fixture.client(owner.id, 'B');
      const login = await fixture.clientUser(owner.id, a);
      sendMail.mockResolvedValue(undefined);
      expect(await mem.removeMember(owner.id, login.id, { role: 'client', clientId: b })).toBe(
        false,
      );
      expect(await mem.removeMember(owner.id, login.id, { role: 'member' })).toBe(false);
      expect(await mem.removeMember(owner.id, login.id, { role: 'client', clientId: a })).toBe(
        true,
      );
    });

    it('lets a member leave without an email', async () => {
      const owner = await fixture.owner('agency10');
      const member = await fixture.member(owner.id);
      expect(await mem.leaveTeam(member.id)).toBe(true);
      expect(await memberRow(member.id)).toBeUndefined();
      expect(sendMail).not.toHaveBeenCalled();
      expect(await mem.leaveTeam(member.id)).toBe(false);
    });

    it('gives the seat of a removed member to the paused member, so a new invite finds no free seat', async () => {
      const owner = await fixture.owner('agency10');
      const a = await fixture.member(owner.id);
      await fixture.member(owner.id);
      const b = await fixture.member(owner.id, { suspended: true });
      sendMail.mockResolvedValue(undefined);
      expect(await mem.removeMember(owner.id, a.id, { role: 'member' })).toBe(true);
      expect((await memberRow(b.id)).suspendedAt).toBeNull();
      expect(await codeOf(invite(owner.id, email()))).toBe('NO_FREE_SEAT');
    });

    it('gives the seat of a member who leaves to the oldest paused member', async () => {
      const owner = await fixture.owner('agency10');
      const a = await fixture.member(owner.id);
      await fixture.member(owner.id);
      const older = await fixture.member(owner.id, {
        suspended: true,
        createdAt: new Date(now.getTime() - 2 * DAY),
      });
      const newer = await fixture.member(owner.id, {
        suspended: true,
        createdAt: new Date(now.getTime() - DAY),
      });
      expect(await mem.leaveTeam(a.id)).toBe(true);
      expect((await memberRow(older.id)).suspendedAt).toBeNull();
      expect((await memberRow(newer.id)).suspendedAt).not.toBeNull();
    });

    it('lists the memberships with the email and the role', async () => {
      const owner = await fixture.owner('agency10');
      const member = await fixture.member(owner.id);
      const clientId = await fixture.client(owner.id, 'C');
      const login = await fixture.clientUser(owner.id, clientId);
      const list = await mem.listMemberships(owner.id);
      expect(list).toHaveLength(2);
      expect(list).toContainEqual({
        userId: member.id,
        email: member.email,
        role: 'member',
        createdVia: null,
      });
      expect(list).toContainEqual({
        userId: login.id,
        email: login.email,
        role: 'client',
        createdVia: null,
      });
    });
  });

  describe('owner delete', () => {
    const deleteOwner = async (owner: User) => {
      const { storage } = await import('../storage');
      await deletion.deleteAccount(
        { id: owner.id, name: owner.name, brandName: 'Acme Web' },
        {
          deleteUserRows: (id) => storage.deleteUser(id),
          removeFile: async () => {},
          removeCachedPdfs: async () => {},
          listMemberships: mem.listMemberships,
          afterOwnerDeleted: mem.afterOwnerDeleted,
          revokeCloudflareApprovals: async () => {},
          readHistoryFacts: async () => null,
          recordDeleted: async () => {},
        },
      );
    };
    const userRows = (id: string) => db.select().from(users).where(eq(users.id, id));
    const sessionRows = (id: string) => db.select().from(sessions).where(eq(sessions.userId, id));
    const keyRows = (id: string) => db.select().from(apiKeys).where(eq(apiKeys.userId, id));
    const mailTo = () => sendMail.mock.calls.map((c) => (c[0] as { to: string }).to).sort();

    it('deletes a client user that an invite made, keeps the member as a free user and revokes the member key', async () => {
      const owner = await fixture.owner('agency10');
      const member = await fixture.member(owner.id);
      await fixture.apiKey(member, ['domain:read']);
      const clientId = await fixture.client(owner.id, 'Northwind');
      const to = email();
      const { token } = await invite(owner.id, to, { role: 'client', clientId });
      const login = await inv.signUpWithInvite(
        token,
        {
          username: `inv${randomBytes(5).toString('hex')}`,
          password: 'Sup3r-secret-pass',
          marketingConsent: false,
        },
        now,
      );
      expect(login.createdVia).toBe('invite');
      sendMail.mockResolvedValue(undefined);

      await deleteOwner(owner);

      expect(await userRows(owner.id)).toHaveLength(0);
      expect(await userRows(login.id)).toHaveLength(0);
      const [kept] = await userRows(member.id);
      expect(kept.plan).toBe('free');
      const keys = await keyRows(member.id);
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.every((k) => k.revokedAt !== null)).toBe(true);
      expect(mailTo()).toEqual([login.email, member.email].sort());
      expect(sendMail.mock.calls[0][0]).toMatchObject({
        subject: expect.stringContaining('Acme Web'),
      });
    });

    it('keeps the own account of a client user that did not come from an invite', async () => {
      const owner = await fixture.owner('agency10');
      const clientId = await fixture.client(owner.id, 'Northwind');
      // A free user with an account of their own (an archived site) who accepted a client invite.
      const login = await fixture.clientUser(owner.id, clientId);
      const ownSite = await fixture.site(login.id, { archived: true });
      await fixture.cookie(login);
      await fixture.apiKey(login, ['domain:read']);
      expect(await sessionRows(login.id)).toHaveLength(1);
      sendMail.mockResolvedValue(undefined);

      await deleteOwner(owner);

      expect(await userRows(owner.id)).toHaveLength(0);
      const [kept] = await userRows(login.id);
      expect(kept.plan).toBe('free');
      const sites = await db.select().from(domains).where(eq(domains.id, ownSite));
      expect(sites).toHaveLength(1);
      expect(await sessionRows(login.id)).toHaveLength(0);
      const keys = await keyRows(login.id);
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.every((k) => k.revokedAt !== null)).toBe(true);
      expect(mailTo()).toEqual([login.email]);
    });
  });
});
