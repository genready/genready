import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { users, type User } from '@shared/schemas/auth';
import { accountInvites, accountMembers } from '@shared/schemas/agency';
import { AgencyDb } from './helpers/agencyDb';

const { sendMail, smtp } = vi.hoisted(() => ({ sendMail: vi.fn(), smtp: { down: false } }));
vi.mock('../auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth')>()),
  sendTransactionalEmail: async (...args: unknown[]) => {
    if (smtp.down) throw new Error('smtp down');
    return sendMail(...args);
  },
}));

/**
 * applySeatLimit, seatUsage and setActiveMembers on a real database (phase
 * 3e): who is suspended on a downgrade, who comes back on an upgrade, the
 * emails, and the seat lock shared with createInvite. Runs only with
 * WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db. Never
 * prints the URL. Every row carries the run ID and goes in afterAll. The email
 * sender is a mock: nothing is sent.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const dayN = (n: number) => new Date(T0 + n * DAY);

describe.skipIf(!RUN)('seat limit on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let n = 0;
  let db: (typeof import('../db'))['db'];
  let pool: (typeof import('../db'))['pool'];
  let seats: typeof import('../ee/seats');
  let inv: typeof import('../ee/invites');
  let account: typeof import('../ee/account');
  const now = new Date();

  beforeAll(async () => {
    await fixture.open();
    ({ db, pool } = await import('../db'));
    seats = await import('../ee/seats');
    inv = await import('../ee/invites');
    account = await import('../ee/account');
  }, TIMEOUT_MS);

  afterAll(async () => {
    const left = await fixture.close();
    expect(left).toBe(0);
  }, TIMEOUT_MS);

  beforeEach(() => sendMail.mockReset());

  const email = () => fixture.emailFor(`s${(n += 1)}`);
  const setPlan = (userId: string, plan: string) =>
    db.update(users).set({ plan }).where(eq(users.id, userId));
  const rowOf = async (userId: string) =>
    (await db.select().from(accountMembers).where(eq(accountMembers.userId, userId)))[0];
  const suspendedOf = async (list: User[]) =>
    Promise.all(list.map(async (u) => (await rowOf(u.id)).suspendedAt !== null));
  const inviteRows = (ownerId: string) =>
    db.select().from(accountInvites).where(eq(accountInvites.ownerId, ownerId));
  const invite = (ownerId: string, to: string) =>
    inv.createInvite({
      ownerId,
      invitedBy: ownerId,
      email: to,
      role: 'member',
      clientId: null,
      now,
    });
  /** An owner on `plan` with `count` members made on days 1, 2, 3 ... (oldest first). */
  const team = async (plan: string, count: number) => {
    const owner = await fixture.owner(plan);
    const members: User[] = [];
    for (let i = 1; i <= count; i++) {
      members.push(await fixture.member(owner.id, { createdAt: dayN(i) }));
    }
    return { owner, members };
  };
  const emailsTo = (to: string) => sendMail.mock.calls.filter((c) => c[0].to === to);
  /** Hold the seat lock of the owner in another connection and report whether `work` finished meanwhile. */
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

  describe('applySeatLimit', () => {
    it('suspends the 2 newest of 4 members on a drop from agency25 to agency10 and emails each', async () => {
      const { owner, members } = await team('agency25', 4);
      await setPlan(owner.id, 'agency10');

      const result = await seats.applySeatLimit(owner.id, now);

      expect(result.suspend.sort()).toEqual([members[2].id, members[3].id].sort());
      expect(await suspendedOf(members)).toEqual([false, false, true, true]);
      expect(sendMail).toHaveBeenCalledTimes(2);
      for (const m of [members[2], members[3]]) {
        expect(emailsTo(m.email)).toHaveLength(1);
        expect(emailsTo(m.email)[0][0].subject).toContain('paused');
      }
      expect(emailsTo(members[0].email)).toHaveLength(0);
    });

    it('brings all 4 back on the return to agency25, and a second call changes and sends nothing', async () => {
      const { owner, members } = await team('agency25', 4);
      await setPlan(owner.id, 'agency10');
      await seats.applySeatLimit(owner.id, now);
      await setPlan(owner.id, 'agency25');
      sendMail.mockReset();

      const result = await seats.applySeatLimit(owner.id, now);

      expect(result.resume.sort()).toEqual([members[2].id, members[3].id].sort());
      expect(await suspendedOf(members)).toEqual([false, false, false, false]);
      expect(sendMail).not.toHaveBeenCalled();
      expect(await seats.applySeatLimit(owner.id, now)).toEqual({
        suspend: [],
        resume: [],
        cancelInvites: [],
      });
    });

    it('keeps the first suspension time on a second call', async () => {
      const { owner, members } = await team('agency10', 3);
      await seats.applySeatLimit(owner.id, new Date('2026-06-01T10:00:00Z'));
      const first = (await rowOf(members[2].id)).suspendedAt;
      await seats.applySeatLimit(owner.id, new Date('2026-06-02T10:00:00Z'));
      expect((await rowOf(members[2].id)).suspendedAt).toEqual(first);
      expect(sendMail).toHaveBeenCalledTimes(1);
    });

    it('suspends every member and client user on pro3, and resolveAccount gives off for both', async () => {
      const { owner, members } = await team('agency25', 2);
      const clientId = await fixture.client(owner.id, 'Northwind');
      const clientUser = await fixture.clientUser(owner.id, clientId);
      await invite(owner.id, email());
      await setPlan(owner.id, 'pro3');

      await seats.applySeatLimit(owner.id, now);

      expect(await suspendedOf([...members, clientUser])).toEqual([true, true, true]);
      expect(await inviteRows(owner.id)).toHaveLength(0);
      for (const u of [members[0], clientUser]) {
        const [fresh] = await db.select().from(users).where(eq(users.id, u.id));
        const resolved = await account.resolveAccount(fresh as unknown as Express.User);
        expect(resolved?.off).toBe(true);
      }
      // 2 members and 1 client user got an email, and the owner got the list of the cancelled invite.
      expect(sendMail).toHaveBeenCalledTimes(4);
      expect(emailsTo(owner.email)).toHaveLength(1);
    });

    it('resumes the client users on the return to Agency, whatever the seat count', async () => {
      const owner = await fixture.owner('agency10');
      const clientId = await fixture.client(owner.id, 'Contoso');
      const clientUser = await fixture.clientUser(owner.id, clientId, { suspended: true });

      await seats.applySeatLimit(owner.id, now);

      expect(await suspendedOf([clientUser])).toEqual([false]);
    });

    it('cancels the newest open invites beyond the free seats', async () => {
      const owner = await fixture.owner('agency25');
      await invite(owner.id, email());
      await invite(owner.id, email());
      await invite(owner.id, email());
      await setPlan(owner.id, 'agency10');

      const result = await seats.applySeatLimit(owner.id, now);

      expect(result.cancelInvites).toHaveLength(1);
      expect(await inviteRows(owner.id)).toHaveLength(2);
    });

    it('sends the owner one email with the cancelled invite addresses, once per run', async () => {
      const owner = await fixture.owner('agency25');
      const sent = [email(), email(), email()];
      for (const to of sent) await invite(owner.id, to);
      await setPlan(owner.id, 'agency10');
      sendMail.mockReset();

      const result = await seats.applySeatLimit(owner.id, now);

      expect(result.cancelInvites).toHaveLength(1);
      const left = (await inviteRows(owner.id)).map((r) => r.email);
      const cancelled = sent.filter((to) => !left.includes(to));
      expect(cancelled).toHaveLength(1);
      const toOwner = emailsTo(owner.email);
      expect(toOwner).toHaveLength(1);
      expect(toOwner[0][0].subject).toBe('Open invites were cancelled after your plan change');
      expect(toOwner[0][0].text).toContain(`- ${cancelled[0]}`);
      expect(toOwner[0][0].text).toContain('Your plan now has 3 seats');
      for (const kept of left) expect(toOwner[0][0].text).not.toContain(kept);

      // A second run cancels nothing and sends nothing.
      sendMail.mockReset();
      await seats.applySeatLimit(owner.id, now);
      expect(sendMail).not.toHaveBeenCalled();
    });

    it('lists every open invite for the owner when the plan is no longer Agency', async () => {
      const owner = await fixture.owner('agency25');
      const sent = [email(), email()];
      for (const to of sent) await invite(owner.id, to);
      await setPlan(owner.id, 'pro3');
      sendMail.mockReset();

      await seats.applySeatLimit(owner.id, now);

      const toOwner = emailsTo(owner.email);
      expect(toOwner).toHaveLength(1);
      expect(toOwner[0][0].text).toContain('Your plan has no team seats now');
      for (const to of sent) expect(toOwner[0][0].text).toContain(`- ${to}`);
    });

    it('sends the owner no email when no invite was cancelled', async () => {
      const { owner } = await team('agency25', 3);
      await setPlan(owner.id, 'agency10');
      sendMail.mockReset();
      await seats.applySeatLimit(owner.id, now);
      expect(emailsTo(owner.email)).toHaveLength(0);
    });

    it('does not fail when the email sender fails, and the log has counts and the owner id only', async () => {
      const { owner, members } = await team('agency25', 3);
      await setPlan(owner.id, 'agency10');
      smtp.down = true;
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const result = await seats.applySeatLimit(owner.id, now);
        expect(result.suspend).toEqual([members[2].id]);
        expect(await suspendedOf(members)).toEqual([false, false, true]);
        const lines = [...log.mock.calls, ...err.mock.calls].map((c) => c.join(' ')).join('\n');
        expect(lines).toContain(
          `[seat-limit] owner ${owner.id}: suspended 1, resumed 0, invites cancelled 0`,
        );
        expect(lines).not.toContain('@example.com');
      } finally {
        smtp.down = false;
        log.mockRestore();
        err.mockRestore();
      }
    });

    it('returns an empty answer for an owner that does not exist', async () => {
      expect(await seats.applySeatLimit('00000000-0000-4000-8000-000000000000', now)).toEqual({
        suspend: [],
        resume: [],
        cancelInvites: [],
      });
    });

    it('never passes the seat count when it runs in parallel with createInvite', async () => {
      const owner = await fixture.owner('agency25');
      await setPlan(owner.id, 'agency10');
      const results = await Promise.allSettled([
        ...Array.from({ length: 4 }, () => invite(owner.id, email())),
        seats.applySeatLimit(owner.id, now),
        ...Array.from({ length: 2 }, () => invite(owner.id, email())),
        seats.applySeatLimit(owner.id, now),
      ]);
      expect(results.filter((r) => r.status === 'rejected' && !(r.reason as any).code)).toEqual([]);
      const usage = await seats.seatUsage(owner.id, now);
      expect(usage.used).toBeLessThanOrEqual(3);
      expect(usage.openInvites).toBe(2);
    });

    it('waits while another transaction holds the seat lock of the owner', async () => {
      const { owner } = await team('agency10', 3);
      expect(await finishedWhileLocked(owner.id, () => seats.applySeatLimit(owner.id, now))).toBe(
        false,
      );
    });
  });

  describe('seatUsage', () => {
    it('counts the owner, the active members and the open member invites', async () => {
      const { owner } = await team('agency25', 2);
      await invite(owner.id, email());
      // Made after the invite: an invite gives a free seat to a paused member first.
      await fixture.member(owner.id, { suspended: true });
      expect(await seats.seatUsage(owner.id, now)).toEqual({
        seats: 5,
        used: 4,
        activeMembers: 2,
        openInvites: 1,
      });
    });

    it('does not count an expired invite', async () => {
      const owner = await fixture.owner('agency10');
      await invite(owner.id, email());
      const later = new Date(now.getTime() + 30 * DAY);
      expect((await seats.seatUsage(owner.id, later)).openInvites).toBe(0);
    });
  });

  describe('setActiveMembers', () => {
    it('keeps the picked members active and suspends the others, without an email', async () => {
      const { owner, members } = await team('agency10', 2);
      const third = await fixture.member(owner.id, { suspended: true, createdAt: dayN(3) });

      await seats.setActiveMembers(owner.id, [members[1].id, third.id], now);

      expect(await suspendedOf([members[0], members[1], third])).toEqual([true, false, false]);
      expect(sendMail).not.toHaveBeenCalled();
    });

    it('refuses more members than seats - 1 with TOO_MANY_ACTIVE and changes nothing', async () => {
      const { owner, members } = await team('agency10', 2);
      const extra = await fixture.member(owner.id, { suspended: true });

      await expect(
        seats.setActiveMembers(owner.id, [members[0].id, members[1].id, extra.id], now),
      ).rejects.toMatchObject({ code: 'TOO_MANY_ACTIVE' });
      expect(await suspendedOf([members[0], members[1], extra])).toEqual([false, false, true]);
    });

    it('ignores an id that is not a member of this owner', async () => {
      const { owner, members } = await team('agency10', 3);
      const other = await team('agency10', 1);

      await seats.setActiveMembers(owner.id, [members[2].id, other.members[0].id], now);

      // The foreign id counts for nothing. The pick keeps member 3 and the rule
      // fills the 2nd seat with the oldest member that is left.
      expect(await suspendedOf(members)).toEqual([false, true, false]);
      expect(await suspendedOf(other.members)).toEqual([false]);
    });

    it('cancels the open invites that the pick leaves without a seat', async () => {
      const { owner, members } = await team('agency25', 1);
      await invite(owner.id, email());
      await invite(owner.id, email());
      await setPlan(owner.id, 'agency10');

      await seats.setActiveMembers(owner.id, [members[0].id], now);

      expect(await inviteRows(owner.id)).toHaveLength(1);
    });

    it('waits for the seat lock', async () => {
      const { owner, members } = await team('agency10', 1);
      expect(
        await finishedWhileLocked(owner.id, () =>
          seats.setActiveMembers(owner.id, [members[0].id], now),
        ),
      ).toBe(false);
    });
  });
});
