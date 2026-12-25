import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));

import {
  acceptRefusal,
  hashInviteToken,
  readInvite,
  newInviteToken,
  normalizeEmail,
  type AcceptFacts,
  signUpWithInvite,
} from './invites';

const base: AcceptFacts = {
  invite: { email: 'ann@x.com', role: 'member' },
  userEmail: 'Ann@X.com ',
  ownerPlan: 'agency10',
  ownerInTeam: false,
  inTeam: false,
  ownsTeam: false,
  liveSites: 0,
  paid: false,
  free: true,
};

describe('acceptRefusal', () => {
  it('accepts the base case, also with another case and spaces in the email', () => {
    expect(acceptRefusal(base)).toBeNull();
  });

  it('refuses when there is no open invite', () => {
    expect(acceptRefusal({ ...base, invite: null })).toBe('INVITE_NOT_FOUND');
  });

  it('refuses another email', () => {
    expect(acceptRefusal({ ...base, userEmail: 'bob@x.com' })).toBe('INVITE_EMAIL_MISMATCH');
  });

  it('refuses when the owner is not on an Agency plan', () => {
    expect(acceptRefusal({ ...base, ownerPlan: 'pro3' })).toBe('INVITE_OFF');
    expect(acceptRefusal({ ...base, ownerPlan: 'free' })).toBe('INVITE_OFF');
  });

  it('refuses when the inviting owner is in a team of their own (no nested teams), also on the internal plan', () => {
    expect(acceptRefusal({ ...base, ownerInTeam: true })).toBe('INVITE_OFF');
    expect(acceptRefusal({ ...base, ownerPlan: 'internal', ownerInTeam: true })).toBe('INVITE_OFF');
  });

  it('refuses a user who is in a team', () => {
    expect(acceptRefusal({ ...base, inTeam: true })).toBe('ALREADY_IN_TEAM');
  });

  it('refuses a user who owns a team', () => {
    expect(acceptRefusal({ ...base, ownsTeam: true })).toBe('OWNS_A_TEAM');
  });

  it('refuses a user with a live site', () => {
    expect(acceptRefusal({ ...base, liveSites: 1 })).toBe('HAS_SITES');
  });

  it('refuses a user with a paid plan or a renewing subscription', () => {
    expect(acceptRefusal({ ...base, paid: true })).toBe('HAS_PAID_PLAN');
  });

  it('refuses when no seat is free (member) or no client login is free (client)', () => {
    expect(acceptRefusal({ ...base, free: false })).toBe('NO_FREE_SEAT');
    expect(
      acceptRefusal({ ...base, invite: { email: 'ann@x.com', role: 'client' }, free: false }),
    ).toBe('CLIENT_USER_LIMIT');
  });

  it('keeps the order: mismatch before owner off before team before sites before plan', () => {
    const all = {
      ...base,
      userEmail: 'bob@x.com',
      ownerPlan: 'free',
      inTeam: true,
      ownsTeam: true,
      liveSites: 2,
      paid: true,
      free: false,
    };
    expect(acceptRefusal(all)).toBe('INVITE_EMAIL_MISMATCH');
    expect(acceptRefusal({ ...all, userEmail: 'ann@x.com' })).toBe('INVITE_OFF');
    expect(acceptRefusal({ ...all, userEmail: 'ann@x.com', ownerPlan: 'agency10' })).toBe(
      'ALREADY_IN_TEAM',
    );
    expect(
      acceptRefusal({ ...all, userEmail: 'ann@x.com', ownerPlan: 'agency10', inTeam: false }),
    ).toBe('OWNS_A_TEAM');
    expect(
      acceptRefusal({
        ...all,
        userEmail: 'ann@x.com',
        ownerPlan: 'agency10',
        inTeam: false,
        ownsTeam: false,
      }),
    ).toBe('HAS_SITES');
  });
});

describe('invite tokens', () => {
  it('makes a url-safe token of 32 random bytes', () => {
    const a = newInviteToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newInviteToken()).not.toBe(a);
  });

  it('hashes with sha256 hex and never returns the token', () => {
    const h = hashInviteToken('abc');
    expect(h).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(h).not.toContain('abc');
  });

  it('normalizes an email: trim and lower case', () => {
    expect(normalizeEmail('  Ann@X.COM ')).toBe('ann@x.com');
  });
});

describe('readInvite', () => {
  it('reports an existing user when the account email differs only in letter case', async () => {
    const { db } = await import('../db');
    const claims = await import('../repositories/userClaims');
    const inviteRow = {
      id: 'i1',
      ownerId: 'o1',
      email: 'ann@x.com',
      role: 'member',
      clientId: null,
      clientName: null,
      brandName: 'Acme Web',
      ownerName: 'Owner',
    };
    // The invite read answers; any exact-case look-up of the user finds nothing.
    const chain = (rows: unknown[]) => {
      const q: Record<string, unknown> = {};
      for (const m of ['from', 'innerJoin', 'leftJoin', 'where']) q[m] = () => q;
      q.limit = async () => rows;
      return q;
    };
    let reads = 0;
    (db as unknown as { select: unknown }).select = () => chain(reads++ === 0 ? [inviteRow] : []);
    const spy = vi
      .spyOn(claims, 'findUserByEmailAnyCase')
      .mockResolvedValue({ id: 'u1', email: 'Ann@X.com' } as never);

    const preview = await readInvite('token', new Date());

    expect(spy).toHaveBeenCalledWith('ann@x.com');
    expect(preview).toMatchObject({
      email: 'ann@x.com',
      role: 'member',
      agencyName: 'Acme Web',
      userExists: true,
    });
    spy.mockRestore();
  });

  it('is null for an unknown, expired or used token', async () => {
    const { db } = await import('../db');
    const q: Record<string, unknown> = {};
    for (const m of ['from', 'innerJoin', 'leftJoin', 'where']) q[m] = () => q;
    q.limit = async () => [];
    (db as unknown as { select: unknown }).select = () => q;
    expect(await readInvite('nope', new Date())).toBeNull();
  });
});

describe('signUpWithInvite in a self-hosted copy', () => {
  it('is closed before it reads the database, also with SIGNUP_OPEN=1', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', '1');
    const input = { username: 'ann', password: 'Correct-Horse-9', marketingConsent: false };
    await expect(signUpWithInvite('a'.repeat(43), input, new Date())).rejects.toMatchObject({
      name: 'SignupClosedError',
    });
    vi.unstubAllEnvs();
  });
});
