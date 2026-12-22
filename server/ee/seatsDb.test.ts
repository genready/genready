import { describe, it, expect, vi, beforeEach } from 'vitest';

// applySeatLimit, setActiveMembers and seatUsage on a scripted pool: the
// transaction, the seat lock, the reads and the writes are real code, the
// database answers from a small in-memory script.
interface Db {
  owner: {
    plan: string | null;
    role: string | null;
    name: string | null;
    brand_name: string | null;
  } | null;
  people: {
    user_id: string;
    role: 'member' | 'client';
    created_at: Date;
    suspended_at: Date | null;
    email: string;
    client_name: string | null;
  }[];
  invites: { id: string; created_at: Date }[];
  usage: { plan: string | null; role: string | null; active: string; open: string } | null;
}

const { script, sendEmail } = vi.hoisted(() => ({
  script: {
    sql: [] as { text: string; params: unknown[] }[],
    fail: null as unknown,
    db: null as unknown,
  },
  sendEmail: vi.fn(),
}));

function answer(text: string): unknown[] {
  const db = script.db as Db;
  if (text.includes('AS active')) return db.usage ? [db.usage] : [];
  if (text.startsWith('SELECT plan, role, name, brand_name')) return db.owner ? [db.owner] : [];
  if (text.startsWith('SELECT plan, role FROM users')) return db.owner ? [db.owner] : [];
  if (text.includes('FROM account_members m')) return db.people;
  if (text.includes('FROM account_invites')) return db.invites;
  return [];
}

vi.mock('../db', () => {
  const client = {
    query: async (text: string, params: unknown[] = []) => {
      const t = text.replace(/\s+/g, ' ').trim();
      script.sql.push({ text: t, params });
      if (script.fail && t.startsWith('SELECT plan, role, name')) throw script.fail;
      return { rows: answer(t) };
    },
    release: vi.fn(),
  };
  return {
    db: {},
    pool: { connect: async () => client, query: client.query },
  };
});
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('./membershipEmail', () => ({
  sendMembershipEmail: sendEmail,
  sendInvitesCancelledEmail: vi.fn(),
}));

import { applySeatLimit, seatUsage, setActiveMembers } from './seats';

const NOW = new Date('2026-12-22T12:00:00Z');
const day = (n: number) => new Date(Date.UTC(2026, 11, n));
const person = (
  id: string,
  n: number,
  over: Partial<Db['people'][number]> = {},
): Db['people'][number] => ({
  user_id: id,
  role: 'member',
  created_at: day(n),
  suspended_at: null,
  email: `${id}@x.com`,
  client_name: null,
  ...over,
});
const owner = (plan: string | null, over: Partial<NonNullable<Db['owner']>> = {}) => ({
  plan,
  role: null,
  name: 'Olga',
  brand_name: 'Acme Web',
  ...over,
});
const writes = () => script.sql.filter((s) => /^(UPDATE|DELETE)/.test(s.text));
const sawCommit = () => script.sql.some((s) => s.text === 'COMMIT');

beforeEach(() => {
  script.sql = [];
  script.fail = null;
  script.db = { owner: owner('agency10'), people: [], invites: [], usage: null } satisfies Db;
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(undefined);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const setDb = (over: Partial<Db>) => {
  script.db = { ...(script.db as Db), ...over };
};

describe('applySeatLimit', () => {
  it('takes the seat lock first, then reads and commits', async () => {
    await applySeatLimit('o1', NOW);
    expect(script.sql[0].text).toBe('BEGIN');
    expect(script.sql[1].text).toContain('pg_advisory_xact_lock');
    expect(script.sql[1].params).toEqual(['o1']);
    expect(sawCommit()).toBe(true);
  });

  it('writes nothing when the team already fits', async () => {
    setDb({ people: [person('a', 1), person('b', 2)] });
    const d = await applySeatLimit('o1', NOW);
    expect(d).toEqual({ suspend: [], resume: [], cancelInvites: [] });
    expect(writes()).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('on a plan that is not Agency suspends every login, ends open invites and emails the suspended', async () => {
    setDb({
      owner: owner('free'),
      people: [
        person('a', 1),
        person('c', 2, { role: 'client', client_name: 'Beta Ltd', email: 'c@x.com' }),
        person('p', 3, { suspended_at: day(5) }),
      ],
      invites: [{ id: 'i1', created_at: day(4) }],
    });
    const d = await applySeatLimit('o1', NOW);
    expect(d.suspend).toEqual(['a', 'c']);
    expect(d.cancelInvites).toEqual(['i1']);
    expect(writes().map((w) => w.text.split(' ').slice(0, 3).join(' '))).toEqual([
      'UPDATE account_members SET',
      'DELETE FROM account_invites',
    ]);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail).toHaveBeenCalledWith('suspended', 'a@x.com', {
      agencyName: 'Acme Web',
      role: 'member',
      clientName: null,
    });
    expect(sendEmail).toHaveBeenCalledWith(
      'suspended',
      'c@x.com',
      expect.objectContaining({ role: 'client', clientName: 'Beta Ltd' }),
    );
  });

  it('logs the owner id and the id of each open invite it cancels, so a dropped invite is never silent', async () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setDb({
      people: [person('a', 1), person('b', 2)],
      invites: [
        { id: 'i1', created_at: day(4) },
        { id: 'i2', created_at: day(5) },
      ],
    });
    const d = await applySeatLimit('o1', NOW);
    expect(d.cancelInvites).toEqual(['i1', 'i2']);
    const lines = logged.mock.calls.map((c) => c.join(' '));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('o1');
    expect(lines[0]).toContain('i1');
    expect(lines[0]).toContain('i2');
  });

  it('suspends the newest members when the size is smaller', async () => {
    // agency10 has 3 seats: the owner and 2 members.
    setDb({ people: [person('a', 1), person('b', 2), person('c', 3)] });
    const d = await applySeatLimit('o1', NOW);
    expect(d.suspend).toEqual(['c']);
    const update = writes()[0];
    expect(update.params[0]).toEqual(['c']);
    expect(update.params[1]).toEqual(NOW);
  });

  it('resumes the oldest paused member when a seat is free', async () => {
    setDb({ people: [person('a', 1), person('b', 2, { suspended_at: day(9) })] });
    const d = await applySeatLimit('o1', NOW);
    expect(d.resume).toEqual(['b']);
    expect(writes()[0].text).toContain('suspended_at = NULL');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('does nothing when the owner is gone', async () => {
    setDb({ owner: null });
    expect(await applySeatLimit('o1', NOW)).toEqual({ suspend: [], resume: [], cancelInvites: [] });
    expect(writes()).toEqual([]);
  });

  it('does nothing and does not throw when a team table is missing (42P01)', async () => {
    script.fail = Object.assign(new Error('relation does not exist'), { code: '42P01' });
    expect(await applySeatLimit('o1', NOW)).toEqual({ suspend: [], resume: [], cancelInvites: [] });
    expect(sawCommit()).toBe(false);
    expect(script.sql.some((s) => s.text === 'ROLLBACK')).toBe(true);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('throws any other database error and rolls back', async () => {
    script.fail = Object.assign(new Error('connection reset'), { code: '08006' });
    await expect(applySeatLimit('o1', NOW)).rejects.toThrow('connection reset');
    expect(sawCommit()).toBe(false);
  });

  it('sends no email before the commit', async () => {
    setDb({ owner: owner('free'), people: [person('a', 1)] });
    let sentAfterCommit = false;
    sendEmail.mockImplementation(async () => {
      sentAfterCommit = sawCommit();
    });
    await applySeatLimit('o1', NOW);
    expect(sentAfterCommit).toBe(true);
  });
});

describe('setActiveMembers', () => {
  it('throws TOO_MANY_ACTIVE for more picks than seats - 1 and writes nothing', async () => {
    await expect(setActiveMembers('o1', ['a', 'b', 'c'], NOW)).rejects.toMatchObject({
      code: 'TOO_MANY_ACTIVE',
    });
    expect(writes()).toEqual([]);
    expect(sawCommit()).toBe(false);
  });

  it('counts a repeated id once', async () => {
    await expect(setActiveMembers('o1', ['a', 'a', 'b'], NOW)).resolves.toBeUndefined();
    expect(sawCommit()).toBe(true);
  });

  it('activates the pick and pauses the other members of this owner, with no email', async () => {
    setDb({ people: [person('a', 1), person('b', 2)] });
    await setActiveMembers('o1', ['b'], NOW);
    const [resume, pause] = writes();
    expect(resume.params).toEqual(['o1', ['b']]);
    expect(resume.text).toContain('suspended_at = NULL');
    expect(pause.params).toEqual(['o1', ['b'], NOW]);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('seatUsage', () => {
  it('counts the owner, the active members and the open invites against the seats of the plan', async () => {
    setDb({ usage: { plan: 'agency25', role: null, active: '2', open: '1' } });
    expect(await seatUsage('o1', NOW)).toEqual({
      seats: 5,
      used: 4,
      activeMembers: 2,
      openInvites: 1,
    });
  });

  it('reads an owner with no row as a free account that uses its own seat', async () => {
    setDb({ usage: null });
    const usage = await seatUsage('o1', NOW);
    expect(usage).toMatchObject({ seats: 1, used: 1, activeMembers: 0, openInvites: 0 });
  });
});
