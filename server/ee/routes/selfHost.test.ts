import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import request from 'supertest';

// One route of each file in this folder. In a self-hosted copy it answers as
// it does for a Pro user of the cloud, also for an admin and a stored Agency
// plan. The authentication, the account and the plan checks are the real ones.

const h = vi.hoisted(() => {
  const secret = 'test-secret-that-is-at-least-32-characters-long';
  vi.stubEnv('JWT_SECRET', secret);
  return {
    secret,
    users: new Map<string, Record<string, unknown>>(),
    query: vi.fn(),
  };
});

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../../db', async () => ({
  db: (await import('../../tests/helpers/fakeDrizzle')).fakeDb.db,
  pool: { query: h.query },
}));
vi.mock('../../storage', () => ({
  storage: {
    getSession: async () => ({ expiresAt: new Date(Date.now() + 60_000) }),
    getUser: async (id: string) => h.users.get(id),
  },
}));
vi.mock('../../services/signupAttribution', () => ({
  recordSignup: vi.fn(),
  signupRequest: () => ({}),
}));
vi.mock('../../middleware/authLimiter', () => ({
  authLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../../middleware/domainBinding', async (original) => ({
  ...(await original<object>()),
  resolveBinding: async () => ({ domainId: null }),
}));

import { fakeDb } from '../../tests/helpers/fakeDrizzle';
import { ownerAccount } from '../account';
import apiV1ClientsRouter from './apiV1Clients';
import { clientPortalRouter } from './clientPortal';
import { clientReportRouter } from './clientReport';
import { clientsRouter } from './clients';
import { invitesRouter } from './invites';
import { teamRouter } from './team';

const CLIENT = '11111111-1111-4111-8111-111111111111';
const INVITE = 'a'.repeat(43);

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/api/v1', (req, _res, next) => {
  const user = h.users.get('u1') as unknown as Express.User;
  Object.assign(req, {
    user,
    account: ownerAccount(user),
    apiKey: { id: 'k1', userId: 'u1', scopes: ['domain:read'] },
  });
  next();
});
app.use('/api/v1', apiV1ClientsRouter);
app.use(teamRouter, clientsRouter, clientPortalRouter, clientReportRouter, invitesRouter);

const cookie = `auth-token=${jwt.sign({ userId: 'u1', email: 'u1@example.com', role: 'user' }, h.secret)}`;

type Method = 'get' | 'post';
async function answer(method: Method, path: string, user: { plan: string; role: string }) {
  const person = { id: 'u1', email: 'u1@example.com', name: 'U', ...user };
  h.users.set('u1', person);
  // The facts of an open invite. The owner of the invite has the same plan.
  h.query.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM account_invites') && !sql.includes('EXISTS')) {
      const invite = { id: 'i1', owner_id: 'o1', email: person.email, role: 'member' };
      return { rows: [{ ...invite, client_id: null }] };
    }
    if (sql.includes('FROM users WHERE id')) {
      return { rows: [{ id: 'o1', email: 'o1@example.com', ...user }] };
    }
    const facts = { in_team: false, owner_in_team: false, owns_team: false, live_sites: '1' };
    return { rows: [facts] };
  });
  const res = await request(app)[method](path).set('Cookie', cookie).send({});
  return { status: res.status, code: res.body.code ?? res.body.error?.code };
}

const ROUTES: [string, Method, string, { status: number; code: string }][] = [
  ['team.ts', 'post', '/api/ee/team/invites', { status: 403, code: 'PLAN_REQUIRED' }],
  ['clients.ts', 'get', '/api/ee/clients', { status: 403, code: 'PLAN_REQUIRED' }],
  [
    'clientReport.ts',
    'get',
    `/api/ee/clients/${CLIENT}/report.pdf`,
    { status: 403, code: 'PLAN_REQUIRED' },
  ],
  ['clientPortal.ts', 'get', '/api/ee/client', { status: 404, code: 'NOT_FOUND' }],
  ['invites.ts', 'post', `/api/ee/invites/${INVITE}/accept`, { status: 409, code: 'INVITE_OFF' }],
  ['apiV1Clients.ts', 'get', '/api/v1/clients', { status: 403, code: 'PLAN_REQUIRED' }],
];

beforeEach(() => {
  fakeDb.reset();
  h.users.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.stubEnv('SELF_HOSTED', undefined);
});

describe.each(ROUTES)('%s', (file, method, path, refusal) => {
  it('answers a Pro user of the cloud', async () => {
    expect(await answer(method, path, { plan: 'pro5', role: 'user' })).toEqual(refusal);
  });

  it.each([
    { plan: 'free', role: 'user' },
    { plan: 'agency10', role: 'user' },
    { plan: 'free', role: 'admin' },
  ])('gives the same answer in a self-hosted copy to %j', async (user) => {
    vi.stubEnv('SELF_HOSTED', '1');
    expect(await answer(method, path, user)).toEqual(refusal);
  });

  // The portal is for client logins only, so an owner gets 404 on every plan.
  it.runIf(file !== 'clientPortal.ts')('still lets an Agency plan of the cloud in', async () => {
    for (const user of [
      { plan: 'agency10', role: 'user' },
      { plan: 'free', role: 'admin' },
    ]) {
      expect((await answer(method, path, user)).code).not.toBe(refusal.code);
    }
  });
});
