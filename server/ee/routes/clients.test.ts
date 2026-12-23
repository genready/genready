import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { CLIENT_NAME_MAX } from '@shared/ee/agency';
import { AgencyError } from '../errors';

/**
 * The client routes: the guards and their order, the bodies, the ids and the
 * codes. The services are fakes, the guards and the routes are real. The test
 * sign-in reads the role and the plan from x-test-role and x-test-plan.
 */
const h = vi.hoisted(() => ({
  listClients: vi.fn(),
  createClient: vi.fn(),
  renameClient: vi.fn(),
  deleteClient: vi.fn(),
  setClientSites: vi.fn(),
  createClientsFromNames: vi.fn(),
  ownsClient: vi.fn(),
  createInvite: vi.fn(),
  resendInvite: vi.fn(),
  cancelInvite: vi.fn(),
  removeMember: vi.fn(),
  sendInviteEmail: vi.fn(),
  removeCachedPdfsForClient: vi.fn(),
}));

vi.mock('../../db', () => ({ db: {}, pool: {} }));
vi.mock('../../storage', () => ({ storage: {} }));
vi.mock('../../auth', () => ({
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
vi.mock('../clients', async () => ({
  ...(await vi.importActual<object>('../clients')),
  listClients: h.listClients,
  createClient: h.createClient,
  renameClient: h.renameClient,
  deleteClient: h.deleteClient,
  setClientSites: h.setClientSites,
  createClientsFromNames: h.createClientsFromNames,
  ownsClient: h.ownsClient,
}));
vi.mock('../invites', async () => ({
  ...(await vi.importActual<object>('../invites')),
  createInvite: h.createInvite,
  resendInvite: h.resendInvite,
  cancelInvite: h.cancelInvite,
}));
vi.mock('../membership', () => ({ removeMember: h.removeMember, clientNameOf: vi.fn() }));
vi.mock('../../utils/pdfCache', () => ({ removeCachedPdfsForClient: h.removeCachedPdfsForClient }));
vi.mock('./inviteMail', () => ({ sendInviteEmail: h.sendInviteEmail }));

import { clientsRouter } from './clients';
import { withMemberAccount, withOwnerAccount } from '../../tests/helpers/fakeAccount';

const C1 = '11111111-1111-4111-8111-111111111111';
const I1 = '22222222-2222-4222-8222-222222222222';
const U1 = '33333333-3333-4333-8333-333333333333';
const S1 = '44444444-4444-4444-8444-444444444444';

const app = express();
app.use(express.json());
app.use(clientsRouter);

interface Opts {
  role?: 'owner' | 'member' | 'client';
  plan?: string;
  body?: object;
  anon?: boolean;
}
function call(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, o: Opts = {}) {
  const r = request(app)[method](path);
  const role = o.role ?? 'owner';
  if (!o.anon) r.set('x-test-user', role === 'owner' ? 'owner-1' : 'actor-1');
  r.set('x-test-role', role);
  r.set('x-test-plan', o.plan ?? 'agency10');
  if (o.body) r.send(o.body);
  return r;
}

beforeEach(() => {
  vi.resetAllMocks();
  h.ownsClient.mockResolvedValue(true);
  h.listClients.mockResolvedValue([]);
  h.createClient.mockResolvedValue({ id: C1 });
  h.renameClient.mockResolvedValue(true);
  h.deleteClient.mockResolvedValue(true);
  h.setClientSites.mockResolvedValue(undefined);
  h.createClientsFromNames.mockResolvedValue({ created: 2, sitesAdded: 3 });
  h.createInvite.mockResolvedValue({ inviteId: I1, token: 'tok_abc' });
  h.resendInvite.mockResolvedValue({
    token: 'tok_new',
    email: 'a@b.com',
    role: 'client',
    clientId: C1,
  });
  h.cancelInvite.mockResolvedValue(true);
  h.removeMember.mockResolvedValue(true);
  h.sendInviteEmail.mockResolvedValue(true);
  h.removeCachedPdfsForClient.mockResolvedValue(undefined);
});

const ALL: [Parameters<typeof call>[0], string, object?][] = [
  ['get', '/api/ee/clients'],
  ['post', '/api/ee/clients', { name: 'Acme' }],
  ['patch', `/api/ee/clients/${C1}`, { name: 'Acme' }],
  ['delete', `/api/ee/clients/${C1}`],
  ['put', `/api/ee/clients/${C1}/sites`, { domainIds: [S1] }],
  ['post', '/api/ee/clients/from-names'],
  ['post', `/api/ee/clients/${C1}/invites`, { email: 'a@b.com' }],
  ['post', `/api/ee/clients/${C1}/invites/${I1}/resend`],
  ['delete', `/api/ee/clients/${C1}/invites/${I1}`],
  ['delete', `/api/ee/clients/${C1}/users/${U1}`],
];

describe('the guards of every client route', () => {
  it.each(ALL)('%s %s answers 401 without a sign-in', async (method, path, body) => {
    expect((await call(method, path, { anon: true, body })).status).toBe(401);
  });

  it.each(ALL)('%s %s refuses a client user with CLIENT_ACCOUNT', async (method, path, body) => {
    const res = await call(method, path, { role: 'client', body });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CLIENT_ACCOUNT');
  });

  it.each(ALL)('%s %s refuses an owner on pro3 with PLAN_REQUIRED', async (method, path, body) => {
    const res = await call(method, path, { plan: 'pro3', body });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PLAN_REQUIRED');
  });

  it.each(ALL)('%s %s lets a member through', async (method, path, body) => {
    const res = await call(method, path, { role: 'member', body });
    expect(res.status).toBeLessThan(300);
  });

  it('changes nothing for a refused call', async () => {
    await call('post', '/api/ee/clients', { plan: 'pro3', body: { name: 'Acme' } });
    await call('post', `/api/ee/clients/${C1}/invites`, {
      role: 'client',
      body: { email: 'a@b.com' },
    });
    expect(h.createClient).not.toHaveBeenCalled();
    expect(h.createInvite).not.toHaveBeenCalled();
  });
});

describe('GET /api/ee/clients', () => {
  it('lists the clients of the owner of the account, also for a member', async () => {
    h.listClients.mockResolvedValue([{ id: C1, name: 'Acme' }]);
    const res = await call('get', '/api/ee/clients', { role: 'member' });
    expect(res.body).toEqual({ clients: [{ id: C1, name: 'Acme' }] });
    expect(h.listClients).toHaveBeenCalledWith('owner-1');
  });
});

describe('POST /api/ee/clients', () => {
  const create = (name: unknown) => call('post', '/api/ee/clients', { body: { name } as object });

  it('creates a client with the trimmed name for the owner of the account', async () => {
    const res = await call('post', '/api/ee/clients', {
      role: 'member',
      body: { name: '  Acme  ' },
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: C1 });
    expect(h.createClient).toHaveBeenCalledWith('owner-1', 'Acme');
  });

  it('answers 400 for a name of 121 characters', async () => {
    const res = await create('x'.repeat(CLIENT_NAME_MAX + 1));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_BODY');
    expect(h.createClient).not.toHaveBeenCalled();
  });

  it('takes a name of 120 characters', async () => {
    expect((await create('x'.repeat(CLIENT_NAME_MAX))).status).toBe(201);
  });

  it.each([['   '], [''], [7], [null]])('answers 400 for the name %j', async (name) => {
    expect((await create(name)).status).toBe(400);
  });

  it('answers 409 CLIENT_NAME_TAKEN when the name exists', async () => {
    h.createClient.mockRejectedValue(new AgencyError('CLIENT_NAME_TAKEN'));
    const res = await create('Acme');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CLIENT_NAME_TAKEN');
  });

  it('answers 500 with a fixed text for any other error', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.createClient.mockRejectedValue(Object.assign(new Error('secret'), { name: 'NeonDbError' }));
    const res = await create('Acme');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret');
    expect(logged.mock.calls.join(' ')).not.toContain('secret');
    logged.mockRestore();
  });
});

describe('PATCH /api/ee/clients/:id', () => {
  it('renames the client', async () => {
    const res = await call('patch', `/api/ee/clients/${C1}`, { body: { name: ' Beta ' } });
    expect(res.status).toBe(200);
    expect(h.renameClient).toHaveBeenCalledWith('owner-1', C1, 'Beta');
  });

  it('answers 404 for a client that is not of this owner', async () => {
    h.renameClient.mockResolvedValue(false);
    expect((await call('patch', `/api/ee/clients/${C1}`, { body: { name: 'B' } })).status).toBe(
      404,
    );
  });

  it('answers 404 for an id that is not a uuid, and 400 for a long name', async () => {
    expect((await call('patch', '/api/ee/clients/nope', { body: { name: 'B' } })).status).toBe(404);
    const long = await call('patch', `/api/ee/clients/${C1}`, {
      body: { name: 'x'.repeat(CLIENT_NAME_MAX + 1) },
    });
    expect(long.status).toBe(400);
  });

  it('answers 409 CLIENT_NAME_TAKEN', async () => {
    h.renameClient.mockRejectedValue(new AgencyError('CLIENT_NAME_TAKEN'));
    const res = await call('patch', `/api/ee/clients/${C1}`, { body: { name: 'B' } });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CLIENT_NAME_TAKEN');
  });
});

describe('DELETE /api/ee/clients/:id', () => {
  it('deletes the client and answers 204', async () => {
    const res = await call('delete', `/api/ee/clients/${C1}`);
    expect(res.status).toBe(204);
    expect(h.deleteClient).toHaveBeenCalledWith('owner-1', C1);
  });

  it('answers 404 when there is no such client of this owner, and for a bad id', async () => {
    h.deleteClient.mockResolvedValue(false);
    expect((await call('delete', `/api/ee/clients/${C1}`)).status).toBe(404);
    expect((await call('delete', '/api/ee/clients/nope')).status).toBe(404);
    // Nothing was deleted, so no cached PDF is removed.
    expect(h.removeCachedPdfsForClient).not.toHaveBeenCalled();
  });

  it('removes the cached report PDFs of the client of this owner', async () => {
    await call('delete', `/api/ee/clients/${C1}`);
    expect(h.removeCachedPdfsForClient).toHaveBeenCalledWith('owner-1', C1);
  });

  it('answers 204 when the removal of the cached PDFs fails, and logs the class only', async () => {
    h.removeCachedPdfsForClient.mockRejectedValue(new RangeError('secret path /cache/x'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await call('delete', `/api/ee/clients/${C1}`);
    expect(res.status).toBe(204);
    expect(JSON.stringify(log.mock.calls)).toContain('RangeError');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret path');
    log.mockRestore();
  });
});

describe('PUT /api/ee/clients/:id/sites', () => {
  const put = (body: object, id = C1) => call('put', `/api/ee/clients/${id}/sites`, { body });

  it('sets the sites, with each id once', async () => {
    const res = await put({ domainIds: [S1, S1] });
    expect(res.status).toBe(200);
    expect(h.setClientSites).toHaveBeenCalledWith('owner-1', C1, [S1]);
  });

  it('takes an empty list (the client keeps no site)', async () => {
    expect((await put({ domainIds: [] })).status).toBe(200);
    expect(h.setClientSites).toHaveBeenCalledWith('owner-1', C1, []);
  });

  it('answers 400 for more than 50 ids, a bad id or a missing list', async () => {
    const many = Array.from({ length: 51 }, (_, i) => `${i}`.padStart(8, '0') + S1.slice(8));
    expect((await put({ domainIds: many })).status).toBe(400);
    expect((await put({ domainIds: ['nope'] })).status).toBe(400);
    expect((await put({})).status).toBe(400);
    expect(h.setClientSites).not.toHaveBeenCalled();
  });

  it('answers 404 for a client of another owner or a bad client id, before it reads the body', async () => {
    h.ownsClient.mockResolvedValue(false);
    expect((await put({ domainIds: [S1] })).status).toBe(404);
    expect((await put({ domainIds: [S1] }, 'nope')).status).toBe(404);
    expect(h.setClientSites).not.toHaveBeenCalled();
  });

  it('answers 404 SITE_NOT_FOUND when a site is not a live site of the owner', async () => {
    h.setClientSites.mockRejectedValue(new AgencyError('SITE_NOT_FOUND'));
    const res = await put({ domainIds: [S1] });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('SITE_NOT_FOUND');
  });
});

describe('POST /api/ee/clients/from-names', () => {
  it('answers the counts and is not read as a client id', async () => {
    const res = await call('post', '/api/ee/clients/from-names');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ created: 2, sitesAdded: 3 });
    expect(h.createClientsFromNames).toHaveBeenCalledWith('owner-1');
  });
});

describe('POST /api/ee/clients/:id/invites', () => {
  const invite = (o: Opts & { id?: string } = {}) =>
    call('post', `/api/ee/clients/${o.id ?? C1}/invites`, {
      body: { email: ' Ann@Example.com ' },
      ...o,
    });

  it('creates a client invite for the owner of the account, invited by the actor, and emails it', async () => {
    const res = await invite({ role: 'member' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ inviteId: I1, emailSent: true });
    expect(h.createInvite).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: 'owner-1',
        invitedBy: 'actor-1',
        email: 'ann@example.com',
        role: 'client',
        clientId: C1,
      }),
    );
    expect(h.sendInviteEmail).toHaveBeenCalledWith(expect.anything(), {
      token: 'tok_abc',
      email: 'ann@example.com',
      role: 'client',
      clientId: C1,
    });
  });

  it('never puts the token in the answer', async () => {
    expect(JSON.stringify((await invite()).body)).not.toContain('tok_abc');
  });

  it('answers 400 for a bad address', async () => {
    const res = await call('post', `/api/ee/clients/${C1}/invites`, { body: { email: 'nope' } });
    expect(res.status).toBe(400);
    expect(h.createInvite).not.toHaveBeenCalled();
  });

  it('answers 404 for a client of another owner and creates nothing', async () => {
    h.ownsClient.mockResolvedValue(false);
    expect((await invite()).status).toBe(404);
    expect(h.createInvite).not.toHaveBeenCalled();
  });

  it('answers 404, not 500, when the client is deleted between the check and the invite', async () => {
    const { ClientNotFoundError } = await import('../clients');
    h.createInvite.mockRejectedValue(new ClientNotFoundError());
    const res = await invite();
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: 'CLIENT_NOT_FOUND', message: 'This client was not found.' });
    expect(h.sendInviteEmail).not.toHaveBeenCalled();
  });

  it('answers 409 ALREADY_INVITED when the address has an open invite of another kind', async () => {
    h.createInvite.mockRejectedValue(new AgencyError('ALREADY_INVITED'));
    const res = await invite();
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      code: 'ALREADY_INVITED',
      message: 'This email already has an open invite. Cancel it first.',
    });
  });

  it('answers 409 CLIENT_USER_LIMIT at the sixth login', async () => {
    h.createInvite.mockRejectedValue(new AgencyError('CLIENT_USER_LIMIT'));
    const res = await invite();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CLIENT_USER_LIMIT');
  });
});

describe('POST /api/ee/clients/:id/invites/:inviteId/resend', () => {
  const resend = (inviteId = I1, id = C1) =>
    call('post', `/api/ee/clients/${id}/invites/${inviteId}/resend`);

  it('resends within the scope of the client and emails the new token', async () => {
    const res = await resend();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ emailSent: true });
    expect(h.resendInvite).toHaveBeenCalledWith('owner-1', I1, expect.any(Date), {
      role: 'client',
      clientId: C1,
    });
    expect(h.sendInviteEmail).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ token: 'tok_new' }),
    );
  });

  it('answers 404 for a bad id of the invite or the client, and for a client of another owner', async () => {
    expect((await resend('nope')).status).toBe(404);
    expect((await resend(I1, 'nope')).status).toBe(404);
    h.ownsClient.mockResolvedValue(false);
    expect((await resend()).status).toBe(404);
    expect(h.resendInvite).not.toHaveBeenCalled();
  });

  it('answers 404 INVITE_NOT_FOUND when the invite is not of this client', async () => {
    h.resendInvite.mockRejectedValue(new AgencyError('INVITE_NOT_FOUND'));
    const res = await resend();
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('INVITE_NOT_FOUND');
  });
});

describe('DELETE /api/ee/clients/:id/invites/:inviteId', () => {
  const cancel = (inviteId = I1, id = C1) =>
    call('delete', `/api/ee/clients/${id}/invites/${inviteId}`);

  it('cancels within the scope of the client and answers 204', async () => {
    expect((await cancel()).status).toBe(204);
    expect(h.cancelInvite).toHaveBeenCalledWith('owner-1', I1, { role: 'client', clientId: C1 });
  });

  it('answers 404 when there is no such invite, for a bad id, and for a client of another owner', async () => {
    h.cancelInvite.mockResolvedValue(false);
    expect((await cancel()).status).toBe(404);
    expect((await cancel('nope')).status).toBe(404);
    h.ownsClient.mockResolvedValue(false);
    h.cancelInvite.mockClear();
    expect((await cancel()).status).toBe(404);
    expect(h.cancelInvite).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/ee/clients/:id/users/:userId', () => {
  const remove = (userId = U1, id = C1) => call('delete', `/api/ee/clients/${id}/users/${userId}`);

  it('removes the login of this client only, and answers 204', async () => {
    expect((await remove()).status).toBe(204);
    expect(h.removeMember).toHaveBeenCalledWith('owner-1', U1, { role: 'client', clientId: C1 });
  });

  it('lets a member remove a client login', async () => {
    expect(
      (await call('delete', `/api/ee/clients/${C1}/users/${U1}`, { role: 'member' })).status,
    ).toBe(204);
  });

  it('answers 404 when there is no such login, for a bad id, and for a client of another owner', async () => {
    h.removeMember.mockResolvedValue(false);
    expect((await remove()).status).toBe(404);
    expect((await remove('nope')).status).toBe(404);
    h.ownsClient.mockResolvedValue(false);
    h.removeMember.mockClear();
    expect((await remove()).status).toBe(404);
    expect(h.removeMember).not.toHaveBeenCalled();
  });
});

// Last: it uses up the invite budget of the signed-in test person.
describe('the invite limit', () => {
  it('stops a person after 20 invites in an hour, on the client invite routes', async () => {
    const send = () =>
      call('post', `/api/ee/clients/${C1}/invites`, { body: { email: 'a@b.com' } });
    let last = 0;
    for (let i = 0; i < 21; i += 1) last = (await send()).status;
    expect(last).toBe(429);
    expect(h.createInvite.mock.calls.length).toBeLessThanOrEqual(20);
  });
});
