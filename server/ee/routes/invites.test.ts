import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AgencyError } from '../errors';

/**
 * The invite routes: what the preview shows, the codes of an accept, and what
 * a sign-up answers. The services are fakes, the routes are real.
 */
const h = vi.hoisted(() => ({
  readInvite: vi.fn(),
  acceptInvite: vi.fn(),
  signUpWithInvite: vi.fn(),
  checkRenewingSubscription: vi.fn(),
  issueSessionToken: vi.fn(),
}));

vi.mock('../../db', () => ({ db: {}, pool: {} }));
vi.mock('../../storage', () => ({ storage: {} }));
vi.mock('../../middleware/authLimiter', () => ({
  authLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../../auth', () => ({
  AUTH_COOKIE_OPTIONS: { httpOnly: true, sameSite: 'lax', path: '/' },
  issueSessionToken: h.issueSessionToken,
  authenticateToken: (req: any, res: any, next: any) => {
    if (!req.headers['x-test-user']) return res.status(401).json({ message: 'no token' });
    req.user = { id: 'u-1', email: 'ann@example.com', plan: 'free', role: 'user' };
    next();
  },
}));
vi.mock('../../services/accountDeletion', () => ({
  checkRenewingSubscription: h.checkRenewingSubscription,
}));
vi.mock('../invites', async () => ({
  ...(await vi.importActual<object>('../invites')),
  readInvite: h.readInvite,
  acceptInvite: h.acceptInvite,
  signUpWithInvite: h.signUpWithInvite,
}));

import { invitesRouter } from './invites';
import { InviteSignUpError } from '../invites';

const TOKEN = 'A'.repeat(43);
const PREVIEW = {
  id: 'inv-1',
  ownerId: 'secret-owner-id',
  email: 'ann@example.com',
  role: 'member',
  clientId: 'secret-client-id',
  clientName: null,
  agencyName: 'Northwind Agency',
  userExists: false,
};
const GOOD = { username: 'ann_new', password: 'Str0ng!Pass-word' };
const FULL_ROW = {
  id: 'u-9',
  email: 'ann@example.com',
  name: 'ann_new',
  username: 'ann_new',
  password: '$2b$10$HASHHASHHASH',
  role: 'user',
  plan: 'free',
  stripeCustomerId: 'cus_secret',
};

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(invitesRouter);

beforeEach(() => {
  vi.clearAllMocks();
  h.readInvite.mockResolvedValue(PREVIEW);
  h.issueSessionToken.mockResolvedValue({ token: 'jwt-token', expiresAt: new Date() });
  h.signUpWithInvite.mockResolvedValue(FULL_ROW);
});

describe('GET /api/ee/invites/:token', () => {
  it('masks the address and answers only the fields of the brief', async () => {
    const res = await request(app).get(`/api/ee/invites/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      agencyName: 'Northwind Agency',
      role: 'member',
      clientName: null,
      email: 'a***@example.com',
      userExists: false,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/secret|ann@/);
  });

  it('answers 404 for an unknown token, and for a token of a wrong shape without a read', async () => {
    h.readInvite.mockResolvedValue(null);
    expect((await request(app).get(`/api/ee/invites/${TOKEN}`)).status).toBe(404);
    h.readInvite.mockClear();
    expect((await request(app).get('/api/ee/invites/short')).status).toBe(404);
    expect(h.readInvite).not.toHaveBeenCalled();
  });
});

describe('POST /api/ee/invites/:token/accept', () => {
  const accept = () =>
    request(app).post(`/api/ee/invites/${TOKEN}/accept`).set('x-test-user', 'u-1');

  it('needs a sign-in', async () => {
    expect((await request(app).post(`/api/ee/invites/${TOKEN}/accept`)).status).toBe(401);
  });

  it('answers the role', async () => {
    h.acceptInvite.mockResolvedValue({ ownerId: 'o', role: 'client', clientId: 'c' });
    const res = await accept();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ role: 'client' });
  });

  it('answers 403 INVITE_EMAIL_MISMATCH', async () => {
    h.acceptInvite.mockRejectedValue(new AgencyError('INVITE_EMAIL_MISMATCH'));
    const res = await accept();
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('INVITE_EMAIL_MISMATCH');
  });

  it('answers 404 for an unknown invite and 409 for a user in a team', async () => {
    h.acceptInvite.mockRejectedValueOnce(new AgencyError('INVITE_NOT_FOUND'));
    expect((await accept()).status).toBe(404);
    h.acceptInvite.mockRejectedValueOnce(new AgencyError('ALREADY_IN_TEAM'));
    expect((await accept()).status).toBe(409);
  });

  it('answers 503 BILLING_CHECK_FAILED when the Polar check fails', async () => {
    h.checkRenewingSubscription.mockRejectedValue(new Error('polar down'));
    h.acceptInvite.mockImplementation(async (_t: string, user: { id: string }, _n: Date, deps) => {
      await deps.renewingSubscription(user.id);
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await accept();
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('BILLING_CHECK_FAILED');
    expect(res.body.message).toMatch(/subscription with our payment provider/);
    spy.mockRestore();
  });

  it('answers 500 for any other error, without its text', async () => {
    h.acceptInvite.mockRejectedValue(new Error('db secret'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await accept();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/secret/);
    spy.mockRestore();
  });

  it('passes a Polar answer of "renewing" as true', async () => {
    h.checkRenewingSubscription.mockResolvedValue('renewing');
    let seen: boolean | undefined;
    h.acceptInvite.mockImplementation(async (_t: string, user: { id: string }, _n: Date, deps) => {
      seen = await deps.renewingSubscription(user.id);
      return { ownerId: 'o', role: 'member', clientId: null };
    });
    await accept();
    expect(seen).toBe(true);
  });
});

describe('POST /api/ee/invites/:token/signup', () => {
  const signup = (body: object = GOOD) =>
    request(app).post(`/api/ee/invites/${TOKEN}/signup`).send(body);

  it('answers 201 with safe fields only and sets the session cookie', async () => {
    const res = await signup({ ...GOOD, marketingConsent: true });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      role: 'member',
      user: { id: 'u-9', email: 'ann@example.com', name: 'ann_new' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/HASH|cus_secret|password/i);
    expect(String(res.headers['set-cookie'])).toMatch(/auth-token=jwt-token/);
    expect(h.issueSessionToken).toHaveBeenCalledWith({
      id: 'u-9',
      email: 'ann@example.com',
      role: 'user',
    });
    expect(h.signUpWithInvite).toHaveBeenCalledWith(
      TOKEN,
      { username: 'ann_new', password: GOOD.password, marketingConsent: true },
      expect.any(Date),
    );
  });

  it('defaults marketing consent to false', async () => {
    await signup();
    expect(h.signUpWithInvite.mock.calls[0][1].marketingConsent).toBe(false);
  });

  it.each([
    ['a short username', { ...GOOD, username: 'ab' }],
    ['a weak password', { ...GOOD, password: 'password123' }],
    ['no password', { username: 'ann_new' }],
    ['a non-boolean consent', { ...GOOD, marketingConsent: 'yes' }],
  ])('answers 400 for %s', async (_name, body) => {
    const res = await signup(body);
    expect(res.status).toBe(400);
    expect(h.signUpWithInvite).not.toHaveBeenCalled();
  });

  it('answers 400 with a plain message for EMAIL_EXISTS and USERNAME_TAKEN', async () => {
    h.signUpWithInvite.mockRejectedValueOnce(new InviteSignUpError('EMAIL_EXISTS'));
    const a = await signup();
    h.signUpWithInvite.mockRejectedValueOnce(new InviteSignUpError('USERNAME_TAKEN'));
    const b = await signup();
    expect([a.status, b.status]).toEqual([400, 400]);
    expect(a.body.code).toBe('EMAIL_EXISTS');
    expect(a.body.message).toMatch(/sign in/i);
    expect(b.body.code).toBe('USERNAME_TAKEN');
    expect(b.body.message).toMatch(/username/i);
    expect(h.issueSessionToken).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown invite, before any sign-up', async () => {
    h.readInvite.mockResolvedValue(null);
    expect((await signup()).status).toBe(404);
    expect(h.signUpWithInvite).not.toHaveBeenCalled();
  });

  it('answers the agency code of a refused accept', async () => {
    h.signUpWithInvite.mockRejectedValue(new AgencyError('NO_FREE_SEAT'));
    const res = await signup();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NO_FREE_SEAT');
  });
});

describe('POST /api/ee/invites/:token/signup in a self-hosted copy', () => {
  it('is closed before the invite is read, also with SIGNUP_OPEN=1', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', '1');
    const res = await request(app)
      .post(`/api/ee/invites/${TOKEN}/signup`)
      .send({ username: 'ann_new', password: 'Correct-Horse-9' });
    vi.unstubAllEnvs();
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: 'SIGNUP_CLOSED',
      message: 'Sign-up is closed on this server. Ask its owner for access.',
    });
    expect(h.readInvite).not.toHaveBeenCalled();
    expect(h.signUpWithInvite).not.toHaveBeenCalled();
  });
});
