import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CLIENT_USERS_PER_CLIENT, INVITE_DAYS } from '@shared/ee/agency';

// createInvite, resendInvite, cancelInvite and acceptInvite on a scripted
// pool. The seat lock, the transaction and the rules are real code, the
// database answers from a small script. The real database runs the same
// rules in server/tests/agencyInvites.db.test.ts.
interface Script {
  sql: { text: string; params: unknown[] }[];
  owner: { id: string; email: string; plan: string | null; role: string | null } | null;
  inTeam: boolean;
  clientOfOwner: boolean;
  used: string;
  invite: {
    id: string;
    owner_id: string;
    email: string;
    role: 'member' | 'client';
    client_id: string | null;
  } | null;
  facts: { in_team: boolean; owns_team: boolean; live_sites: string };
  insertError: unknown;
  deleted: { id: string }[];
}

const { script } = vi.hoisted(() => ({ script: {} as Script }));

vi.mock('../db', () => {
  const query = async (text: string, params: unknown[] = []) => {
    const t = text.replace(/\s+/g, ' ').trim();
    script.sql.push({ text: t, params });
    if (t.startsWith('SELECT id, email, plan, role FROM users'))
      return { rows: script.owner ? [script.owner] : [] };
    if (t.includes('FROM account_members m JOIN users u'))
      return { rows: script.inTeam ? [{}] : [] };
    if (t.startsWith('SELECT 1 FROM clients')) return { rows: script.clientOfOwner ? [{}] : [] };
    if (t.includes('AS used')) return { rows: [{ used: script.used }] };
    if (t.startsWith('INSERT INTO account_invites')) return { rows: [{ id: 'inv-1' }] };
    if (t.startsWith('INSERT INTO account_members')) {
      if (script.insertError) throw script.insertError;
      return { rows: [] };
    }
    if (t.startsWith('SELECT id, owner_id, email, role, client_id FROM account_invites'))
      return { rows: script.invite ? [script.invite] : [] };
    if (t.includes('AS in_team')) return { rows: [script.facts] };
    return { rows: [] };
  };
  const client = { query, release: vi.fn() };
  const chain = {
    where: () => chain,
    returning: async () => script.deleted,
  };
  return {
    db: { delete: () => chain },
    pool: { connect: async () => client, query },
  };
});
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../services/accountDeletion', () => ({ checkRenewingSubscription: vi.fn() }));

import { acceptInvite, cancelInvite, createInvite, hashInviteToken, resendInvite } from './invites';

const NOW = new Date('2026-12-22T12:00:00Z');
const DAY = 86_400_000;
const OWNER = { id: 'o1', email: 'olga@acme.test', plan: 'agency10', role: 'user' };
const noPolar = { renewingSubscription: async () => false };

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code ?? `other:${(err as Error).message}`;
  }
  return 'resolved';
};
const input = (over: Partial<Parameters<typeof createInvite>[0]> = {}) => ({
  ownerId: 'o1',
  invitedBy: 'o1',
  email: '  Ann@X.com ',
  role: 'member' as const,
  clientId: null,
  now: NOW,
  ...over,
});
const lastOf = (prefix: string) => script.sql.filter((s) => s.text.startsWith(prefix)).at(-1);
const committed = () => script.sql.some((s) => s.text === 'COMMIT');
/** The first read of the seat fit (fitSeats in seats.ts). */
const FIT_READ = 'SELECT plan, role, name, brand_name FROM users';
/** The fit runs after the one seat lock and before the seat count. */
const fitBeforeCount = () => {
  const lock = script.sql.findIndex((s) => s.text.includes('pg_advisory_xact_lock'));
  const fit = script.sql.findIndex((s) => s.text.startsWith(FIT_READ));
  const count = script.sql.findIndex((s) => s.text.includes('AS used'));
  return (
    script.sql.filter((s) => s.text.includes('pg_advisory_xact_lock')).length === 1 &&
    lock >= 0 &&
    fit > lock &&
    fit < count
  );
};

beforeEach(() => {
  Object.assign(script, {
    sql: [],
    owner: OWNER,
    inTeam: false,
    clientOfOwner: true,
    used: '1',
    invite: null,
    facts: { in_team: false, owns_team: false, live_sites: '0' },
    insertError: null,
    deleted: [],
  } satisfies Script);
});

describe('createInvite', () => {
  it('stores the lower-case address, the hash of the token and the expiry, and returns the token', async () => {
    const { inviteId, token } = await createInvite(input());
    expect(inviteId).toBe('inv-1');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const insert = lastOf('INSERT INTO account_invites')!;
    expect(insert.params).toEqual([
      'o1',
      'ann@x.com',
      'member',
      null,
      hashInviteToken(token),
      'o1',
      new Date(NOW.getTime() + INVITE_DAYS * DAY),
    ]);
    expect(JSON.stringify(script.sql)).not.toContain(token);
    expect(committed()).toBe(true);
  });

  it('takes the seat lock before it reads the owner', async () => {
    await createInvite(input());
    const lock = script.sql.findIndex((s) => s.text.includes('pg_advisory_xact_lock'));
    const read = script.sql.findIndex((s) => s.text.startsWith('SELECT id, email, plan, role'));
    expect(lock).toBeGreaterThan(0);
    expect(lock).toBeLessThan(read);
  });

  it('refuses when the owner is gone', async () => {
    script.owner = null;
    expect(await codeOf(createInvite(input()))).toBe('INVITE_OFF');
  });

  it('refuses the address of the owner, in any letter case', async () => {
    expect(await codeOf(createInvite(input({ email: 'OLGA@acme.test' })))).toBe('ALREADY_IN_TEAM');
  });

  it('refuses an address that is in the team already', async () => {
    script.inTeam = true;
    expect(await codeOf(createInvite(input()))).toBe('ALREADY_IN_TEAM');
    expect(lastOf('INSERT INTO account_invites')).toBeUndefined();
  });

  it('refuses a member invite when all seats are used, and commits the seat fit before it', async () => {
    script.used = '3';
    expect(await codeOf(createInvite(input()))).toBe('NO_FREE_SEAT');
    expect(lastOf('INSERT INTO account_invites')).toBeUndefined();
    expect(committed()).toBe(true);
  });

  it('fits the seats under the lock before it counts them, so a paused member gets a free seat first', async () => {
    await createInvite(input());
    const lock = script.sql.findIndex((s) => s.text.includes('pg_advisory_xact_lock'));
    const fit = script.sql.findIndex((s) => s.text.startsWith(FIT_READ));
    const count = script.sql.findIndex((s) => s.text.includes('AS used'));
    expect(lock).toBeGreaterThan(0);
    expect(fit).toBeGreaterThan(lock);
    expect(fit).toBeLessThan(count);
    expect(script.sql.filter((s) => s.text.includes('pg_advisory_xact_lock'))).toHaveLength(1);
  });

  it('does not fit the seats for a client invite (a client login holds no seat)', async () => {
    await createInvite(input({ role: 'client', clientId: 'cl1' }));
    expect(script.sql.some((s) => s.text.startsWith(FIT_READ))).toBe(false);
  });

  it('refuses a client invite when the client has the most logins', async () => {
    script.used = String(CLIENT_USERS_PER_CLIENT);
    expect(await codeOf(createInvite(input({ role: 'client', clientId: 'cl1' })))).toBe(
      'CLIENT_USER_LIMIT',
    );
  });

  it('refuses a client invite when the owner has no Agency plan, before any write', async () => {
    script.owner = { ...OWNER, plan: 'pro3' };
    expect(await codeOf(createInvite(input({ role: 'client', clientId: 'cl1' })))).toBe(
      'INVITE_OFF',
    );
    expect(lastOf('INSERT INTO account_invites')).toBeUndefined();
  });

  it('rejects a client invite for a client of another owner', async () => {
    script.clientOfOwner = false;
    expect(await codeOf(createInvite(input({ role: 'client', clientId: 'cl9' })))).toMatch(
      /^other:/,
    );
  });

  it('rejects a member invite that names a client', async () => {
    expect(await codeOf(createInvite(input({ clientId: 'cl1' })))).toMatch(/^other:/);
  });
});

describe('resendInvite', () => {
  beforeEach(() => {
    script.invite = {
      id: 'inv-1',
      owner_id: 'o1',
      email: 'ann@x.com',
      role: 'member',
      client_id: null,
    };
  });

  it('stores the hash of a new token with a new expiry and returns the token', async () => {
    const out = await resendInvite('o1', 'inv-1', NOW);
    expect(out).toMatchObject({ email: 'ann@x.com', role: 'member', clientId: null });
    const update = lastOf('UPDATE account_invites')!;
    expect(update.params).toEqual([
      'inv-1',
      hashInviteToken(out.token),
      new Date(NOW.getTime() + INVITE_DAYS * DAY),
    ]);
  });

  it('refuses an invite that is not there, or is not the owner', async () => {
    script.invite = null;
    expect(await codeOf(resendInvite('o1', 'inv-1', NOW))).toBe('INVITE_NOT_FOUND');
  });

  it('refuses when its seat is taken meanwhile', async () => {
    script.used = '3';
    expect(await codeOf(resendInvite('o1', 'inv-1', NOW))).toBe('NO_FREE_SEAT');
    expect(lastOf('UPDATE account_invites')).toBeUndefined();
  });

  it('fits the seats under the lock before it counts them', async () => {
    await resendInvite('o1', 'inv-1', NOW);
    expect(fitBeforeCount()).toBe(true);
  });

  describe('a client invite', () => {
    beforeEach(() => {
      script.invite = {
        id: 'inv-1',
        owner_id: 'o1',
        email: 'ann@x.com',
        role: 'client',
        client_id: 'cl1',
      };
    });

    it('refuses when the owner has no Agency plan, before any write', async () => {
      script.owner = { ...OWNER, plan: 'free' };
      expect(await codeOf(resendInvite('o1', 'inv-1', NOW))).toBe('INVITE_OFF');
      expect(lastOf('UPDATE account_invites')).toBeUndefined();
    });

    it('looks the invite up by its client when a scope names one', async () => {
      await resendInvite('o1', 'inv-1', NOW, { role: 'client', clientId: 'cl1' });
      const read = lastOf('SELECT id, owner_id, email, role, client_id FROM account_invites')!;
      expect(read.text).toContain("role = 'client' AND client_id = $3");
      expect(read.params).toEqual(['inv-1', 'o1', 'cl1']);
    });

    it('does not scope the lookup without a scope', async () => {
      await resendInvite('o1', 'inv-1', NOW);
      const read = lastOf('SELECT id, owner_id, email, role, client_id FROM account_invites')!;
      expect(read.params).toEqual(['inv-1', 'o1']);
    });
  });
});

describe('cancelInvite', () => {
  it('is true when an open invite of the owner was deleted', async () => {
    script.deleted = [{ id: 'inv-1' }];
    expect(await cancelInvite('o1', 'inv-1')).toBe(true);
  });

  it('is false when there is none', async () => {
    expect(await cancelInvite('o1', 'inv-1')).toBe(false);
  });
});

describe('acceptInvite', () => {
  const user = (over: Record<string, unknown> = {}) =>
    ({ id: 'u1', email: 'Ann@X.com', plan: 'free', role: 'user', ...over }) as Express.User;
  beforeEach(() => {
    script.invite = {
      id: 'inv-1',
      owner_id: 'o1',
      email: 'ann@x.com',
      role: 'member',
      client_id: null,
    };
  });

  it('joins the team, marks the invite accepted and returns the owner and role', async () => {
    const out = await acceptInvite('tok', user(), NOW, noPolar);
    expect(out).toEqual({ ownerId: 'o1', role: 'member', clientId: null });
    expect(lastOf('INSERT INTO account_members')!.params).toEqual(['u1', 'o1', 'member', null]);
    expect(lastOf('UPDATE account_invites')!.params).toEqual(['inv-1', NOW]);
    expect(committed()).toBe(true);
  });

  it('looks the invite up by the hash of the token, never the token', async () => {
    await acceptInvite('tok', user(), NOW, noPolar);
    const reads = script.sql.filter((s) => s.text.includes('WHERE token_hash'));
    expect(reads.length).toBeGreaterThanOrEqual(2);
    for (const r of reads) expect(r.params[0]).toBe(hashInviteToken('tok'));
    expect(JSON.stringify(script.sql)).not.toContain('"tok"');
  });

  it('refuses another email before it takes any lock', async () => {
    expect(await codeOf(acceptInvite('tok', user({ email: 'bob@x.com' }), NOW, noPolar))).toBe(
      'INVITE_EMAIL_MISMATCH',
    );
    expect(script.sql.some((s) => s.text === 'BEGIN')).toBe(false);
  });

  it('refuses an unknown token', async () => {
    script.invite = null;
    expect(await codeOf(acceptInvite('tok', user(), NOW, noPolar))).toBe('INVITE_NOT_FOUND');
  });

  it('refuses a user on a paid plan, without asking the billing service', async () => {
    const renewing = vi.fn();
    expect(
      await codeOf(
        acceptInvite('tok', user({ plan: 'pro3' }), NOW, { renewingSubscription: renewing }),
      ),
    ).toBe('HAS_PAID_PLAN');
    expect(renewing).not.toHaveBeenCalled();
  });

  it('refuses a free user whose subscription still renews', async () => {
    expect(
      await codeOf(acceptInvite('tok', user(), NOW, { renewingSubscription: async () => true })),
    ).toBe('HAS_PAID_PLAN');
  });

  it('refuses a user with a live site', async () => {
    script.facts = { in_team: false, owns_team: false, live_sites: '2' };
    expect(await codeOf(acceptInvite('tok', user(), NOW, noPolar))).toBe('HAS_SITES');
  });

  it('refuses when the seat is gone under the lock', async () => {
    script.used = '3';
    expect(await codeOf(acceptInvite('tok', user(), NOW, noPolar))).toBe('NO_FREE_SEAT');
    expect(lastOf('INSERT INTO account_members')).toBeUndefined();
  });

  it('fits the seats under the lock before it counts them', async () => {
    await acceptInvite('tok', user(), NOW, noPolar);
    expect(fitBeforeCount()).toBe(true);
  });

  it('does not fit the seats for a client invite', async () => {
    script.invite = { ...script.invite!, role: 'client', client_id: 'cl1' };
    await acceptInvite('tok', user(), NOW, noPolar);
    expect(script.sql.some((s) => s.text.startsWith(FIT_READ))).toBe(false);
  });

  it('answers ALREADY_IN_TEAM when the insert hits the primary key', async () => {
    script.insertError = Object.assign(new Error('duplicate'), { code: '23505' });
    expect(await codeOf(acceptInvite('tok', user(), NOW, noPolar))).toBe('ALREADY_IN_TEAM');
    expect(committed()).toBe(false);
  });

  it('passes any other insert error up', async () => {
    script.insertError = new Error('disk full');
    expect(await codeOf(acceptInvite('tok', user(), NOW, noPolar))).toBe('other:disk full');
  });
});
