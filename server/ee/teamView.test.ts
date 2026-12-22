import { describe, it, expect, vi, beforeEach } from 'vitest';
import { users } from '@shared/schemas/auth';
import { accountInvites, accountMembers } from '@shared/schemas/agency';

const { seatUsage } = vi.hoisted(() => ({ seatUsage: vi.fn() }));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual('drizzle-orm')),
  ...(await import('../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('../tests/helpers/fakeDrizzle')).fakeDb.db }));
vi.mock('./seats', () => ({ seatUsage }));

import { fakeDb } from '../tests/helpers/fakeDrizzle';
import { readTeamView } from './teamView';
import type { Account } from './account';

const OWNER = 'owner-1';
const NOW = new Date('2026-12-22T12:00:00Z');
const account = {
  ownerId: OWNER,
  owner: { name: 'Olga', email: 'olga@x.com' },
} as unknown as Account;

function member(userId: string, over: Record<string, unknown> = {}) {
  fakeDb.seed(users, { id: userId, name: `Name ${userId}`, email: `${userId}@x.com` });
  fakeDb.seed(accountMembers, {
    userId,
    ownerId: OWNER,
    role: 'member',
    clientId: null,
    suspendedAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ...over,
  });
}
function invite(id: string, over: Record<string, unknown> = {}) {
  fakeDb.seed(accountInvites, {
    id,
    ownerId: OWNER,
    email: `${id}@x.com`,
    role: 'member',
    acceptedAt: null,
    expiresAt: new Date('2026-12-30T00:00:00Z'),
    createdAt: new Date('2026-12-02T00:00:00Z'),
    ...over,
  });
}

beforeEach(() => {
  fakeDb.reset();
  seatUsage.mockResolvedValue({ seats: 5, used: 3, activeMembers: 1, openInvites: 1 });
});

describe('readTeamView', () => {
  it('shows the seats, the owner, the members and the open invites', async () => {
    member('m1');
    invite('i1');
    const view = await readTeamView(account, NOW);
    expect(seatUsage).toHaveBeenCalledWith(OWNER, NOW);
    expect(view.seats).toBe(5);
    expect(view.used).toBe(3);
    expect(view.owner).toEqual({ name: 'Olga', email: 'olga@x.com' });
    expect(view.members).toEqual([
      {
        userId: 'm1',
        name: 'Name m1',
        email: 'm1@x.com',
        suspended: false,
        createdAt: new Date('2026-12-01T00:00:00Z'),
      },
    ]);
    expect(view.invites).toEqual([
      { id: 'i1', email: 'i1@x.com', expiresAt: new Date('2026-12-30T00:00:00Z'), expired: false },
    ]);
  });

  it('keeps a paused member in the list and marks it suspended', async () => {
    member('m1', { suspendedAt: new Date('2026-12-10T00:00:00Z') });
    const view = await readTeamView(account, NOW);
    expect(view.members.map((m) => [m.userId, m.suspended])).toEqual([['m1', true]]);
  });

  it('marks an invite that is past its expiry, also at the exact moment', async () => {
    invite('past', { expiresAt: new Date('2026-12-20T00:00:00Z') });
    invite('edge', { expiresAt: NOW });
    const view = await readTeamView(account, NOW);
    expect(view.invites.map((i) => [i.id, i.expired])).toEqual([
      ['past', true],
      ['edge', true],
    ]);
  });

  it('leaves out client logins, client invites, accepted invites and other owners', async () => {
    member('c1', { role: 'client', clientId: 'cl1' });
    member('o2', { ownerId: 'other-owner' });
    invite('ic', { role: 'client' });
    invite('ia', { acceptedAt: new Date('2026-12-05T00:00:00Z') });
    invite('io', { ownerId: 'other-owner' });
    const view = await readTeamView(account, NOW);
    expect(view.members).toEqual([]);
    expect(view.invites).toEqual([]);
  });
});
