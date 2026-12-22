import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { users } from '@shared/schemas/auth';
import { accountMembers, clients } from '@shared/schemas/agency';

// The membership queries are the real Drizzle calls, on the in-memory fake.
const { storageMock, revokeKeys, revokeTokens, sendEmail, applySeatLimit } = vi.hoisted(() => ({
  storageMock: { getUser: vi.fn(), deleteSessionsByUserId: vi.fn(), deleteUser: vi.fn() },
  revokeKeys: vi.fn(),
  revokeTokens: vi.fn(),
  sendEmail: vi.fn(),
  applySeatLimit: vi.fn(),
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual('drizzle-orm')),
  ...(await import('../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => ({ db: (await import('../tests/helpers/fakeDrizzle')).fakeDb.db }));
vi.mock('../storage', () => ({ storage: storageMock }));
vi.mock('../services/apiKeyService', () => ({ revokeAllApiKeysForUser: revokeKeys }));
vi.mock('../services/oauth/tokens', () => ({ revokeAllOAuthTokensForUser: revokeTokens }));
vi.mock('./membershipEmail', () => ({ sendMembershipEmail: sendEmail }));
vi.mock('./seats', () => ({ applySeatLimit }));

import { fakeDb } from '../tests/helpers/fakeDrizzle';
import {
  afterOwnerDeleted,
  endAccess,
  leaveTeam,
  listMemberships,
  removeMember,
  type MembershipRow,
} from './membership';

const OWNER = 'owner-1';

function seedUser(id: string, over: Record<string, unknown> = {}) {
  fakeDb.seed(users, { id, email: `${id}@x.com`, createdVia: null, ...over });
}
function seedMember(userId: string, over: Record<string, unknown> = {}) {
  fakeDb.seed(accountMembers, {
    userId,
    ownerId: OWNER,
    role: 'member',
    clientId: null,
    suspendedAt: null,
    createdAt: new Date(),
    ...over,
  });
}
const memberIds = () => fakeDb.rows(accountMembers).map((r) => r.userId);

beforeEach(() => {
  fakeDb.reset();
  vi.clearAllMocks();
  storageMock.deleteSessionsByUserId.mockResolvedValue(undefined);
  storageMock.deleteUser.mockResolvedValue(true);
  storageMock.getUser.mockResolvedValue({ id: OWNER, name: 'Olga', brandName: 'Acme Web' });
  revokeKeys.mockResolvedValue(undefined);
  revokeTokens.mockResolvedValue(undefined);
  sendEmail.mockResolvedValue(undefined);
  applySeatLimit.mockResolvedValue({ suspend: [], resume: [], cancelInvites: [] });
});

describe('endAccess', () => {
  it('ends sessions, API keys and OAuth tokens of the user', async () => {
    await endAccess('u1');
    expect(storageMock.deleteSessionsByUserId).toHaveBeenCalledWith('u1');
    expect(revokeKeys).toHaveBeenCalledWith('u1');
    expect(revokeTokens).toHaveBeenCalledWith('u1');
  });

  it('runs the other two steps when one fails, then throws the error', async () => {
    revokeKeys.mockRejectedValue(new Error('keys down'));
    await expect(endAccess('u1')).rejects.toThrow('keys down');
    expect(storageMock.deleteSessionsByUserId).toHaveBeenCalledWith('u1');
    expect(revokeTokens).toHaveBeenCalledWith('u1');
  });
});

describe('removeMember', () => {
  it('deletes the row, ends the access and emails the removed member', async () => {
    seedUser('m1');
    seedMember('m1');
    expect(await removeMember(OWNER, 'm1', { role: 'member' })).toBe(true);
    expect(memberIds()).toEqual([]);
    expect(storageMock.deleteSessionsByUserId).toHaveBeenCalledWith('m1');
    expect(sendEmail).toHaveBeenCalledWith('removed', 'm1@x.com', {
      agencyName: 'Acme Web',
      role: 'member',
      clientName: null,
    });
  });

  it('is false and changes nothing when the user is not a member of this owner', async () => {
    seedUser('m1');
    seedMember('m1', { ownerId: 'other-owner' });
    expect(await removeMember(OWNER, 'm1', { role: 'member' })).toBe(false);
    expect(memberIds()).toEqual(['m1']);
    expect(storageMock.deleteSessionsByUserId).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('does not remove a client login with a member scope', async () => {
    seedUser('c1');
    seedMember('c1', { role: 'client', clientId: 'cl1' });
    expect(await removeMember(OWNER, 'c1', { role: 'member' })).toBe(false);
    expect(memberIds()).toEqual(['c1']);
  });

  it('removes a client login of the named client only, and names the client in the email', async () => {
    fakeDb.seed(clients, { id: 'cl1', ownerId: OWNER, name: 'Beta Ltd' });
    seedUser('c1');
    seedMember('c1', { role: 'client', clientId: 'cl1' });
    expect(await removeMember(OWNER, 'c1', { role: 'client', clientId: 'cl2' })).toBe(false);
    expect(await removeMember(OWNER, 'c1', { role: 'client', clientId: 'cl1' })).toBe(true);
    expect(sendEmail).toHaveBeenCalledWith(
      'removed',
      'c1@x.com',
      expect.objectContaining({ role: 'client', clientName: 'Beta Ltd' }),
    );
  });

  it('refuses a client scope without a client id, and removes nothing', async () => {
    fakeDb.seed(clients, { id: 'cl1', ownerId: OWNER, name: 'Beta Ltd' });
    seedUser('c1');
    seedMember('c1', { role: 'client', clientId: 'cl1' });
    await expect(
      removeMember(OWNER, 'c1', { role: 'client' } as unknown as Parameters<
        typeof removeMember
      >[2]),
    ).rejects.toThrow(/client id/);
    expect(memberIds()).toEqual(['c1']);
    expect(storageMock.deleteSessionsByUserId).not.toHaveBeenCalled();
  });

  it('falls back to a generic agency name when the owner is gone', async () => {
    storageMock.getUser.mockResolvedValue(undefined);
    seedUser('m1');
    seedMember('m1');
    await removeMember(OWNER, 'm1', { role: 'member' });
    const context = sendEmail.mock.calls[0][2] as { agencyName: string };
    expect(context.agencyName).toEqual(expect.any(String));
    expect(context.agencyName.length).toBeGreaterThan(0);
  });
});

describe('the seat fit after a member goes', () => {
  it('fits the seats of the owner after a member is removed, so a paused member gets the seat', async () => {
    seedUser('m1');
    seedMember('m1');
    await removeMember(OWNER, 'm1', { role: 'member' });
    expect(applySeatLimit).toHaveBeenCalledWith(OWNER);
  });

  it('fits the seats of the owner after a member leaves', async () => {
    seedUser('m1');
    seedMember('m1');
    await leaveTeam('m1');
    expect(applySeatLimit).toHaveBeenCalledWith(OWNER);
  });

  it('fits the seats after it ended the access, so the removal never waits for the seat lock', async () => {
    seedUser('m1');
    seedUser('m2');
    seedMember('m1');
    seedMember('m2');
    await removeMember(OWNER, 'm1', { role: 'member' });
    await leaveTeam('m2');
    const ended = storageMock.deleteSessionsByUserId.mock.invocationCallOrder;
    const fitted = applySeatLimit.mock.invocationCallOrder;
    expect(ended).toHaveLength(2);
    expect(fitted).toHaveLength(2);
    expect(ended[0]).toBeLessThan(fitted[0]);
    expect(ended[1]).toBeLessThan(fitted[1]);
  });

  it('still fits the seats when ending the access fails, and passes that error up', async () => {
    storageMock.deleteSessionsByUserId.mockRejectedValueOnce(new Error('db down'));
    seedUser('m1');
    seedMember('m1');
    await expect(leaveTeam('m1')).rejects.toThrow('db down');
    expect(applySeatLimit).toHaveBeenCalledWith(OWNER);
  });

  it('does not fit the seats when a client login goes (it holds no seat)', async () => {
    fakeDb.seed(clients, { id: 'cl1', ownerId: OWNER, name: 'Beta Ltd' });
    seedUser('c1');
    seedUser('c2');
    seedMember('c1', { role: 'client', clientId: 'cl1' });
    seedMember('c2', { role: 'client', clientId: 'cl1' });
    await removeMember(OWNER, 'c1', { role: 'client', clientId: 'cl1' });
    await leaveTeam('c2');
    expect(applySeatLimit).not.toHaveBeenCalled();
  });

  it('does not fit the seats when nothing was removed', async () => {
    expect(await removeMember(OWNER, 'nobody', { role: 'member' })).toBe(false);
    expect(await leaveTeam('nobody')).toBe(false);
    expect(applySeatLimit).not.toHaveBeenCalled();
  });

  it('keeps a remove and a leave a success when the fit fails, and logs only the owner id and the error name', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    applySeatLimit.mockRejectedValue(
      Object.assign(new Error('secret detail'), { name: 'NeonDbError' }),
    );
    seedUser('m1');
    seedUser('m2');
    seedMember('m1');
    seedMember('m2');
    expect(await removeMember(OWNER, 'm1', { role: 'member' })).toBe(true);
    expect(await leaveTeam('m2')).toBe(true);
    const lines = logged.mock.calls.map((c) => c.join(' '));
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toContain(OWNER);
      expect(line).toContain('NeonDbError');
      expect(line).not.toContain('secret detail');
    }
    logged.mockRestore();
  });
});

describe('leaveTeam', () => {
  it('deletes the row of the user and ends the access, with no email', async () => {
    seedUser('m1');
    seedMember('m1');
    expect(await leaveTeam('m1')).toBe(true);
    expect(memberIds()).toEqual([]);
    expect(revokeTokens).toHaveBeenCalledWith('m1');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('is false for a user with no row and ends no access', async () => {
    expect(await leaveTeam('nobody')).toBe(false);
    expect(storageMock.deleteSessionsByUserId).not.toHaveBeenCalled();
  });
});

describe('listMemberships', () => {
  it('lists the rows of the owner with email and the way the account was made', async () => {
    seedUser('m1');
    seedUser('c1', { createdVia: 'invite' });
    seedUser('z1');
    seedMember('m1');
    seedMember('c1', { role: 'client', clientId: 'cl1' });
    seedMember('z1', { ownerId: 'other-owner' });
    const rows = await listMemberships(OWNER);
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      userId: 'c1',
      email: 'c1@x.com',
      role: 'client',
      createdVia: 'invite',
    });
  });
});

describe('afterOwnerDeleted', () => {
  const row = (
    userId: string,
    role: MembershipRow['role'],
    createdVia: string | null,
  ): MembershipRow => ({ userId, email: `${userId}@x.com`, role, createdVia });

  it('keeps a member as a free account: ends the access and sends the plain notice', async () => {
    await afterOwnerDeleted('Acme Web', [row('m1', 'member', null)]);
    expect(storageMock.deleteSessionsByUserId).toHaveBeenCalledWith('m1');
    expect(storageMock.deleteUser).not.toHaveBeenCalled();
    expect(sendEmail).toHaveBeenCalledWith('owner_deleted', 'm1@x.com', {
      agencyName: 'Acme Web',
      role: 'member',
      accountDeleted: false,
    });
  });

  it('deletes a client user that an invite made, after the email, and tells them so', async () => {
    const order: string[] = [];
    sendEmail.mockImplementation(async () => void order.push('email'));
    storageMock.deleteUser.mockImplementation(async () => void order.push('delete'));
    await afterOwnerDeleted('Acme Web', [row('c1', 'client', 'invite')]);
    expect(order).toEqual(['email', 'delete']);
    expect(storageMock.deleteUser).toHaveBeenCalledWith('c1');
    expect(sendEmail).toHaveBeenCalledWith(
      'owner_deleted',
      'c1@x.com',
      expect.objectContaining({ accountDeleted: true }),
    );
  });

  it('keeps a client user with an account from before the invite', async () => {
    await afterOwnerDeleted('Acme Web', [row('c2', 'client', null)]);
    expect(storageMock.deleteUser).not.toHaveBeenCalled();
    expect(storageMock.deleteSessionsByUserId).toHaveBeenCalledWith('c2');
    expect(sendEmail).toHaveBeenCalledWith(
      'owner_deleted',
      'c2@x.com',
      expect.objectContaining({ accountDeleted: false }),
    );
  });

  it('keeps a member that an invite made (only client users are portal-only)', async () => {
    await afterOwnerDeleted('Acme Web', [row('m2', 'member', 'invite')]);
    expect(storageMock.deleteUser).not.toHaveBeenCalled();
  });

  describe('when a row fails', () => {
    let spy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => spy.mockRestore());

    it('goes on with the other rows and logs the id without the address', async () => {
      sendEmail.mockRejectedValueOnce(new Error('smtp down for m1@x.com'));
      await afterOwnerDeleted('Acme Web', [row('m1', 'member', null), row('m3', 'member', null)]);
      expect(sendEmail).toHaveBeenCalledTimes(2);
      const logged = JSON.stringify(spy.mock.calls);
      expect(logged).toContain('m1');
      expect(logged).not.toContain('m1@x.com');
    });
  });
});
