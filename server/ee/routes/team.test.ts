import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AgencyError } from '../errors';

/**
 * The team routes: the guards and their order, the bodies and the codes. The
 * services are fakes, the guards and the routes are real. The test sign-in
 * reads the role and the plan from the headers x-test-role and x-test-plan.
 */
const h = vi.hoisted(() => ({
  createInvite: vi.fn(),
  resendInvite: vi.fn(),
  cancelInvite: vi.fn(),
  removeMember: vi.fn(),
  leaveTeam: vi.fn(),
  clientNameOf: vi.fn(),
  setActiveMembers: vi.fn(),
  readTeamView: vi.fn(),
  sendMembershipEmail: vi.fn(),
}));

vi.mock('../../db', () => ({ db: {}, pool: {} }));
vi.mock('../../storage', () => ({ storage: {} }));
vi.mock('../../auth', () => ({
  CLEAR_AUTH_COOKIE_OPTIONS: { httpOnly: true, sameSite: 'lax', path: '/' },
  authenticateToken: (req: any, res: any, next: any) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).json({ message: 'No authentication token provided' });
    const role = req.headers['x-test-role'] ?? 'owner';
    const plan = req.headers['x-test-plan'] ?? 'agency10';
    const owner = { id: 'owner-1', plan, role: 'user', email: 'o@example.com', name: 'Olive' };
    if (role === 'owner') withOwnerAccount(req, { ...owner, id });
    else {
      withMemberAccount(req, { id, plan: 'free', role: 'user' }, owner);
      req.account.role = role;
    }
    next();
  },
}));
vi.mock('../invites', async () => ({
  ...(await vi.importActual<object>('../invites')),
  createInvite: h.createInvite,
  resendInvite: h.resendInvite,
  cancelInvite: h.cancelInvite,
}));
vi.mock('../membership', () => ({
  removeMember: h.removeMember,
  leaveTeam: h.leaveTeam,
  clientNameOf: h.clientNameOf,
}));
vi.mock('../seats', () => ({ setActiveMembers: h.setActiveMembers }));
vi.mock('../teamView', () => ({ readTeamView: h.readTeamView }));
vi.mock('../membershipEmail', () => ({ sendMembershipEmail: h.sendMembershipEmail }));

import { teamRouter } from './team';
import { withMemberAccount, withOwnerAccount } from '../../tests/helpers/fakeAccount';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const VIEW = {
  seats: 10,
  used: 2,
  owner: { name: 'Olive', email: 'o@example.com' },
  members: [],
  invites: [],
};

const app = express();
app.use(express.json());
app.use(teamRouter);

interface Opts {
  role?: 'owner' | 'member' | 'client';
  plan?: string;
  body?: object;
  anon?: boolean;
  user?: string;
}
function call(method: 'get' | 'post' | 'put' | 'delete', path: string, o: Opts = {}) {
  const r = request(app)[method](path);
  const role = o.role ?? 'owner';
  if (!o.anon) r.set('x-test-user', o.user ?? (role === 'owner' ? 'owner-1' : 'actor-1'));
  r.set('x-test-role', role);
  r.set('x-test-plan', o.plan ?? 'agency10');
  if (o.body) r.send(o.body);
  return r;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.readTeamView.mockResolvedValue(VIEW);
  h.createInvite.mockResolvedValue({ inviteId: U1, token: 'tok_abc' });
  h.sendMembershipEmail.mockResolvedValue(true);
  h.clientNameOf.mockResolvedValue(null);
});

describe('GET /api/ee/team', () => {
  it('answers 401 without a sign-in', async () => {
    expect((await call('get', '/api/ee/team', { anon: true })).status).toBe(401);
  });

  it('lets a member read the list with canManage false', async () => {
    const res = await call('get', '/api/ee/team', { role: 'member' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...VIEW, canManage: false });
  });

  it('gives an owner canManage true, also on a plan that is not Agency', async () => {
    const res = await call('get', '/api/ee/team', { plan: 'pro3' });
    expect(res.status).toBe(200);
    expect(res.body.canManage).toBe(true);
  });

  it('refuses a client user', async () => {
    const res = await call('get', '/api/ee/team', { role: 'client' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CLIENT_ACCOUNT');
  });
});

describe('POST /api/ee/team/invites', () => {
  const send = (o: Opts = {}) =>
    call('post', '/api/ee/team/invites', { body: { email: ' Ann@Example.com ' }, ...o });

  it('refuses a member with OWNER_ONLY', async () => {
    const res = await send({ role: 'member' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWNER_ONLY');
    expect(h.createInvite).not.toHaveBeenCalled();
  });

  it('refuses an owner on pro3 with PLAN_REQUIRED', async () => {
    const res = await send({ plan: 'pro3' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PLAN_REQUIRED');
    expect(h.createInvite).not.toHaveBeenCalled();
  });

  it('answers 400 for a bad address', async () => {
    const res = await send({ body: { email: 'not-an-email' } });
    expect(res.status).toBe(400);
    expect(h.createInvite).not.toHaveBeenCalled();
  });

  it('answers 409 with the message when there is no free seat', async () => {
    h.createInvite.mockRejectedValue(new AgencyError('NO_FREE_SEAT'));
    const res = await send();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NO_FREE_SEAT');
    expect(res.body.message).toMatch(/seats of this plan are in use/);
  });

  it('answers 409 ALREADY_IN_TEAM', async () => {
    h.createInvite.mockRejectedValue(new AgencyError('ALREADY_IN_TEAM'));
    const res = await send();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_IN_TEAM');
  });

  it('stores the invite for the owner with a clean address, emails the link, answers 201', async () => {
    const res = await send({ role: 'owner' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ inviteId: U1, emailSent: true });
    expect(h.createInvite).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: 'owner-1',
        invitedBy: 'owner-1',
        email: 'ann@example.com',
        role: 'member',
        clientId: null,
      }),
    );
    const [kind, to, ctx] = h.sendMembershipEmail.mock.calls[0];
    expect(kind).toBe('invite');
    expect(to).toBe('ann@example.com');
    expect(ctx.inviteUrl).toMatch(/\/invite\/tok_abc$/);
    expect(ctx.role).toBe('member');
  });

  it('answers 201 with emailSent false when the email fails', async () => {
    h.sendMembershipEmail.mockResolvedValue(false);
    const res = await send();
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(false);
  });

  it('answers 500 without the error text for an unknown error', async () => {
    h.createInvite.mockRejectedValue(new Error('secret ann@example.com detail'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await send();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/secret|ann@/);
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/secret|ann@/);
    spy.mockRestore();
  });
});

describe('invite resend and cancel', () => {
  it('resends: a new link by email, answers emailSent', async () => {
    h.resendInvite.mockResolvedValue({
      token: 'tok_new',
      email: 'ann@example.com',
      role: 'member',
      clientId: null,
    });
    const res = await call('post', `/api/ee/team/invites/${U1}/resend`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ emailSent: true });
    expect(h.resendInvite).toHaveBeenCalledWith('owner-1', U1, expect.any(Date));
    expect(h.sendMembershipEmail.mock.calls[0][2].inviteUrl).toMatch(/\/invite\/tok_new$/);
  });

  it('refuses a member on resend and cancel', async () => {
    const a = await call('post', `/api/ee/team/invites/${U1}/resend`, { role: 'member' });
    const b = await call('delete', `/api/ee/team/invites/${U1}`, { role: 'member' });
    expect([a.status, b.status]).toEqual([403, 403]);
  });

  it('answers 404 for an unknown or a malformed id', async () => {
    h.resendInvite.mockRejectedValue(new AgencyError('INVITE_NOT_FOUND'));
    expect((await call('post', `/api/ee/team/invites/${U1}/resend`)).status).toBe(404);
    expect((await call('post', '/api/ee/team/invites/nope/resend')).status).toBe(404);
    expect((await call('delete', '/api/ee/team/invites/nope')).status).toBe(404);
  });

  it('cancels: 204, or 404 when there is no such invite', async () => {
    h.cancelInvite.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect((await call('delete', `/api/ee/team/invites/${U1}`)).status).toBe(204);
    expect((await call('delete', `/api/ee/team/invites/${U1}`)).status).toBe(404);
    expect(h.cancelInvite).toHaveBeenCalledWith('owner-1', U1);
  });
});

describe('DELETE /api/ee/team/members/:userId', () => {
  it('refuses a member with OWNER_ONLY', async () => {
    const res = await call('delete', `/api/ee/team/members/${U2}`, { role: 'member' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWNER_ONLY');
  });

  it('removes a member on every plan: 204', async () => {
    h.removeMember.mockResolvedValue(true);
    const res = await call('delete', `/api/ee/team/members/${U2}`, { plan: 'pro3' });
    expect(res.status).toBe(204);
    expect(h.removeMember).toHaveBeenCalledWith('owner-1', U2, { role: 'member' });
  });

  it('answers 404 when there is no such member or the id is malformed', async () => {
    h.removeMember.mockResolvedValue(false);
    expect((await call('delete', `/api/ee/team/members/${U2}`)).status).toBe(404);
    expect((await call('delete', '/api/ee/team/members/nope')).status).toBe(404);
  });
});

describe('PUT /api/ee/team/active', () => {
  const put = (o: Opts) => call('put', '/api/ee/team/active', o);

  it('refuses a member and a plan that is not Agency', async () => {
    expect((await put({ role: 'member', body: { userIds: [] } })).body.code).toBe('OWNER_ONLY');
    expect((await put({ plan: 'pro3', body: { userIds: [] } })).body.code).toBe('PLAN_REQUIRED');
  });

  it('answers 400 for a bad id, a missing list and more than 50 ids', async () => {
    expect((await put({ body: { userIds: ['nope'] } })).status).toBe(400);
    expect((await put({ body: {} })).status).toBe(400);
    const many = Array.from({ length: 51 }, () => U1);
    expect((await put({ body: { userIds: many } })).status).toBe(400);
    expect(h.setActiveMembers).not.toHaveBeenCalled();
  });

  it('answers 400 TOO_MANY_ACTIVE', async () => {
    h.setActiveMembers.mockRejectedValue(new AgencyError('TOO_MANY_ACTIVE'));
    const res = await put({ body: { userIds: [U1] } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TOO_MANY_ACTIVE');
  });

  it('saves the pick and answers the new view', async () => {
    h.setActiveMembers.mockResolvedValue(undefined);
    const res = await put({ body: { userIds: [U1, U2] } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...VIEW, canManage: true });
    expect(h.setActiveMembers).toHaveBeenCalledWith('owner-1', [U1, U2], expect.any(Date));
  });
});

describe('POST /api/ee/team/leave', () => {
  it('answers 400 for an owner', async () => {
    const res = await call('post', '/api/ee/team/leave');
    expect(res.status).toBe(400);
    expect(h.leaveTeam).not.toHaveBeenCalled();
  });

  it.each(['member', 'client'] as const)(
    'lets a %s leave: 204 and a cleared cookie',
    async (role) => {
      h.leaveTeam.mockResolvedValue(true);
      const res = await call('post', '/api/ee/team/leave', { role });
      expect(res.status).toBe(204);
      expect(h.leaveTeam).toHaveBeenCalledWith('actor-1');
      expect(String(res.headers['set-cookie'])).toMatch(/auth-token=;/);
    },
  );
});

describe('the invite limiter', () => {
  it('answers 429 after 20 invites an hour for one person', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 21; i += 1) {
      const res = await call('post', '/api/ee/team/invites', {
        user: 'busy-owner',
        body: { email: 'a@example.com' },
      });
      codes.push(res.status);
    }
    expect(codes.filter((c) => c === 201).length).toBeGreaterThanOrEqual(1);
    expect(codes[codes.length - 1]).toBe(429);
  });
});

describe('CSRF', () => {
  it('keeps every route of /api/ee under the CSRF check', async () => {
    const { shouldSkipCsrf } = await import('../../middleware/csrf');
    for (const path of [
      '/api/ee/team/invites',
      `/api/ee/team/invites/${U1}/resend`,
      `/api/ee/team/members/${U2}`,
      '/api/ee/team/active',
      '/api/ee/team/leave',
      `/api/ee/invites/${'A'.repeat(43)}/accept`,
      `/api/ee/invites/${'A'.repeat(43)}/signup`,
    ]) {
      expect(shouldSkipCsrf(path), path).toBe(false);
    }
  });
});
