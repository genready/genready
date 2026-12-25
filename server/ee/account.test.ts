import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getUser: vi.fn() } }));

import {
  accessRefusal,
  accountView,
  ownerAccount,
  resolveAccount,
  requireOwner,
  requireAgencyPlan,
  requireTeamRole,
  requireClient,
  type Account,
} from './account';

type Membership = {
  ownerId: string;
  role: 'member' | 'client';
  clientId: string | null;
  suspendedAt: Date | null;
};

function user(over: Partial<Express.User> & { id: string }): Express.User {
  return { role: 'user', plan: 'free', email: `${over.id}@example.com`, ...over } as Express.User;
}

function deps(rows: Record<string, Membership>, users: Express.User[]) {
  return {
    readMembership: async (id: string) => rows[id] ?? null,
    readUser: async (id: string) => users.find((u) => u.id === id),
  };
}

const owner = user({ id: 'o1', plan: 'agency25' });

describe('resolveAccount', () => {
  it('makes a user without a row the owner of their own account', async () => {
    const u1 = user({ id: 'u1', plan: 'pro3' });
    const account = await resolveAccount(u1, deps({}, [u1]));
    expect(account).toMatchObject({
      actorId: 'u1',
      ownerId: 'u1',
      role: 'owner',
      plan: 'pro3',
      off: false,
    });
    expect(account?.owner).toBe(u1);
    expect(account?.clientId).toBeUndefined();
  });

  it('gives an admin the internal plan', async () => {
    const admin = user({ id: 'a1', plan: 'free', role: 'admin' });
    const account = await resolveAccount(admin, deps({}, [admin]));
    expect(account?.plan).toBe('internal');
  });

  it('resolves a member to the owner and the plan of the owner', async () => {
    const m1 = user({ id: 'm1', plan: 'free' });
    const rows = {
      m1: { ownerId: 'o1', role: 'member' as const, clientId: null, suspendedAt: null },
    };
    const account = await resolveAccount(m1, deps(rows, [m1, owner]));
    expect(account).toMatchObject({
      actorId: 'm1',
      ownerId: 'o1',
      role: 'member',
      plan: 'agency25',
      off: false,
    });
    expect(account?.owner).toBe(owner);
  });

  it('turns off a suspended member', async () => {
    const m1 = user({ id: 'm1' });
    const rows = {
      m1: { ownerId: 'o1', role: 'member' as const, clientId: null, suspendedAt: new Date() },
    };
    expect((await resolveAccount(m1, deps(rows, [m1, owner])))?.off).toBe(true);
  });

  it('turns off a member whose owner has no Agency plan', async () => {
    const m1 = user({ id: 'm1' });
    const proOwner = user({ id: 'o1', plan: 'pro3' });
    const rows = {
      m1: { ownerId: 'o1', role: 'member' as const, clientId: null, suspendedAt: null },
    };
    const account = await resolveAccount(m1, deps(rows, [m1, proOwner]));
    expect(account?.plan).toBe('pro3');
    expect(account?.off).toBe(true);
  });

  it('gives a client user the client id and the same off rules', async () => {
    const c1 = user({ id: 'c1' });
    const on = {
      c1: { ownerId: 'o1', role: 'client' as const, clientId: 'k1', suspendedAt: null },
    };
    expect(await resolveAccount(c1, deps(on, [c1, owner]))).toMatchObject({
      role: 'client',
      ownerId: 'o1',
      clientId: 'k1',
      off: false,
    });
    const suspended = { c1: { ...on.c1, suspendedAt: new Date() } };
    expect((await resolveAccount(c1, deps(suspended, [c1, owner])))?.off).toBe(true);
    const proOwner = user({ id: 'o1', plan: 'pro3' });
    expect((await resolveAccount(c1, deps(on, [c1, proOwner])))?.off).toBe(true);
  });

  it('gives null when the owner row is gone', async () => {
    const m1 = user({ id: 'm1' });
    const rows = {
      m1: { ownerId: 'o1', role: 'member' as const, clientId: null, suspendedAt: null },
    };
    expect(await resolveAccount(m1, deps(rows, [m1]))).toBeNull();
  });

  it('lets an error in the membership read reach the caller', async () => {
    const m1 = user({ id: 'm1' });
    const failing = {
      readMembership: async () => {
        throw new Error('db down');
      },
      readUser: async () => m1,
    };
    await expect(resolveAccount(m1, failing)).rejects.toThrow('db down');
  });
});

function account(role: Account['role'], off = false, plan: Account['plan'] = 'agency25'): Account {
  return {
    ...ownerAccount(user({ id: 'x', plan })),
    role,
    off,
    ...(role === 'client' ? { clientId: 'k1' } : {}),
  };
}

describe('accessRefusal', () => {
  const cases: [string, Account, string, string, string | null][] = [
    ['owner on DELETE /api/account', account('owner'), 'DELETE', '/api/account', null],
    [
      'member off on GET /api/domains',
      account('member', true),
      'GET',
      '/api/domains',
      'SEAT_SUSPENDED',
    ],
    ['member on on GET /api/domains', account('member'), 'GET', '/api/domains', null],
    [
      'member off on GET /api/auth/user?x=1',
      account('member', true),
      'GET',
      '/api/auth/user?x=1',
      null,
    ],
    [
      'member off on POST /api/auth/user',
      account('member', true),
      'POST',
      '/api/auth/user',
      'SEAT_SUSPENDED',
    ],
    ['client on GET /api/domains', account('client'), 'GET', '/api/domains', 'CLIENT_ACCOUNT'],
    [
      'client on GET /api/ee/client/sites/abc',
      account('client'),
      'GET',
      '/api/ee/client/sites/abc',
      null,
    ],
    ['client on GET /api/ee/client', account('client'), 'GET', '/api/ee/client', null],
    [
      'client on GET /api/ee/clients',
      account('client'),
      'GET',
      '/api/ee/clients',
      'CLIENT_ACCOUNT',
    ],
    [
      'client off on GET /api/ee/client',
      account('client', true),
      'GET',
      '/api/ee/client',
      'CLIENT_ACCESS_OFF',
    ],
    [
      'client off on GET /api/ee/client/sites/abc?x=1',
      account('client', true),
      'GET',
      '/api/ee/client/sites/abc?x=1',
      'CLIENT_ACCESS_OFF',
    ],
    [
      'client off on GET /api/domains',
      account('client', true),
      'GET',
      '/api/domains',
      'CLIENT_ACCOUNT',
    ],
    ['client on POST /API/EE/TEAM/LEAVE', account('client'), 'POST', '/API/EE/TEAM/LEAVE', null],
    ['client on post /api/events', account('client'), 'post', '/api/events', null],
    [
      'client on POST /api/profile/change-password',
      account('client'),
      'POST',
      '/api/profile/change-password',
      null,
    ],
    [
      'client off on POST /api/profile/change-password',
      account('client', true),
      'POST',
      '/api/profile/change-password',
      null,
    ],
    ['client on GET /API/DOMAINS', account('client'), 'GET', '/API/DOMAINS', 'CLIENT_ACCOUNT'],
    ['client off on GET /api/auth/user/', account('client', true), 'GET', '/api/auth/user/', null],
  ];

  it.each(cases)('%s', (_name, acc, method, path, code) => {
    const refusal = accessRefusal(acc, method, path);
    expect(refusal?.code ?? null).toBe(code);
  });

  it('uses the exact messages', () => {
    expect(accessRefusal(account('client'), 'GET', '/api/domains')?.message).toBe(
      'This login opens the client portal only.',
    );
    expect(accessRefusal(account('member', true), 'GET', '/api/domains')?.message).toBe(
      'Your seat in this team is paused. Ask the account owner for a seat.',
    );
    expect(accessRefusal(account('client', true), 'GET', '/api/ee/client')?.message).toBe(
      'The client portal of this agency is off. Ask the agency to turn it on again.',
    );
  });
});

function run(
  mw: (req: Request, res: Response, next: NextFunction) => void,
  acc: Account | undefined,
) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
  const next = vi.fn();
  mw({ account: acc } as unknown as Request, res as unknown as Response, next);
  return { res, next };
}

describe('role guards', () => {
  it('requireOwner lets the owner through and refuses a member and a missing account', () => {
    expect(run(requireOwner, account('owner')).next).toHaveBeenCalled();
    for (const acc of [account('member'), undefined]) {
      const { res, next } = run(requireOwner, acc);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        code: 'OWNER_ONLY',
        message: 'Only the account owner can do this.',
      });
    }
  });

  it('requireAgencyPlan refuses a pro3 account', () => {
    expect(run(requireAgencyPlan, account('owner', false, 'agency25')).next).toHaveBeenCalled();
    const { res, next } = run(requireAgencyPlan, account('owner', false, 'pro3'));
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      code: 'PLAN_REQUIRED',
      message: 'Teams and clients are part of the Agency plan.',
    });
  });

  it('requireTeamRole lets an owner and a member through and refuses a client', () => {
    expect(run(requireTeamRole, account('owner')).next).toHaveBeenCalled();
    expect(run(requireTeamRole, account('member')).next).toHaveBeenCalled();
    for (const acc of [account('client'), undefined]) {
      const { res, next } = run(requireTeamRole, acc);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    }
  });

  it('requireClient answers 404 to an owner and a member', () => {
    expect(run(requireClient, account('client')).next).toHaveBeenCalled();
    for (const acc of [account('owner'), account('member'), undefined]) {
      const { res, next } = run(requireClient, acc);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOT_FOUND' }));
    }
  });
});

describe('accountView: the agency name for each role', () => {
  const person = user({ id: 'o2', plan: 'agency25', name: 'Kris Petkov' });
  const readName = async () => 'Acme';
  const asClient = (owner: Express.User): Account => ({
    ...ownerAccount(owner),
    actorId: 'c1',
    role: 'client',
    clientId: 'k1',
  });

  it('gives a client user no agency name when the owner has no brand name', async () => {
    const view = await accountView(asClient(person), readName);
    expect(view.agencyName).toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/kris|petkov/i);
  });

  it('gives a client user the brand name when the owner has one', async () => {
    const view = await accountView(asClient({ ...person, brandName: 'Studio Nord' }), readName);
    expect(view.agencyName).toBe('Studio Nord');
  });

  it('treats a blank brand name as none for a client user', async () => {
    const view = await accountView(asClient({ ...person, brandName: '   ' }), readName);
    expect(view.agencyName).toBeNull();
  });

  it('keeps the owner name for the owner and a member', async () => {
    expect((await accountView(ownerAccount(person), readName)).agencyName).toBe('Kris Petkov');
    const member: Account = { ...ownerAccount(person), actorId: 'm1', role: 'member' };
    expect((await accountView(member, readName)).agencyName).toBe('Kris Petkov');
  });
});

describe('a row with the plan selfhost in the cloud', () => {
  it('is an account on the Free plan', async () => {
    const u1 = user({ id: 'u1', plan: 'selfhost' });
    const account = await resolveAccount(u1, deps({}, [u1]));
    expect(account).toMatchObject({ plan: 'free', owner: { id: 'u1', plan: 'free' } });
  });
});

describe('a self-hosted copy', () => {
  afterEach(() => vi.unstubAllEnvs());

  // Routes read account.owner.plan too, so the owner carries the same plan as the account.
  it.each([
    user({ id: 'u1', plan: 'free' }),
    user({ id: 'u1', plan: 'agency25', trialEndsAt: new Date('2099-01-01') }),
    user({ id: 'u1', plan: 'free', role: 'admin' }),
  ])('gives every owner the selfhost plan and no trial', async (u1) => {
    vi.stubEnv('SELF_HOSTED', '1');
    const account = await resolveAccount(u1, deps({}, [u1]));
    expect(account).toMatchObject({ plan: 'selfhost', role: 'owner', off: false });
    expect(account?.owner).toEqual({ ...u1, plan: 'selfhost', trialEndsAt: null });
  });

  it('treats a team member as the member of an owner without an Agency plan', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    const m1 = user({ id: 'm1' });
    const rows = {
      m1: { ownerId: 'o1', role: 'member' as const, clientId: null, suspendedAt: null },
    };
    expect(await resolveAccount(m1, deps(rows, [m1, owner]))).toMatchObject({
      plan: 'selfhost',
      owner: { id: 'o1', plan: 'selfhost' },
      off: true,
    });
  });
});
