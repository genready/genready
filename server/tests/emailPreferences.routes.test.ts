import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockUpdateUser, session } = vi.hoisted(() => ({
  mockUpdateUser: vi.fn(),
  session: { userId: 'b3f1c2a4-0d5e-4f6a-8b7c-9d0e1f2a3b4c' },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../auth', async () => {
  const { createHmac } = await import('crypto');
  return {
    authenticateToken: (req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: session.userId });
      next();
    },
    sendTransactionalEmail: vi.fn(),
    deriveSubKey: (label: string) =>
      createHmac('sha256', 'test-only-dummy-secret-0123456789abcdef0123').update(label).digest(),
  };
});
vi.mock('../storage', () => ({ storage: { updateUser: mockUpdateUser } }));

import emailPreferencesRouter from '../routes/emailPreferences';
import { signEmailLink } from '../services/emailLinkToken';
import { withOwnerAccount } from './helpers/fakeAccount';

const USER_A = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const USER_B = 'b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const PATH = '/api/email/regression-alerts/unsubscribe';
const PURPOSE = 'regression-alerts-unsubscribe' as const;

function app() {
  const server = express();
  server.use(express.json());
  server.use(express.urlencoded({ extended: false }));
  server.set('trust proxy', false);
  server.use(emailPreferencesRouter);
  return server;
}

function link(userId: string, token = signEmailLink(userId, PURPOSE)) {
  return `${PATH}?u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}`;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdateUser.mockResolvedValue({});
});

describe('PUT /api/profile/regression-emails', () => {
  it('writes the setting for the signed-in user and returns it', async () => {
    const res = await request(app()).put('/api/profile/regression-emails').send({ enabled: false });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: false });
    expect(mockUpdateUser).toHaveBeenCalledWith(session.userId, { regressionEmails: false });
  });

  it('answers 400 for a body that is not a boolean', async () => {
    const res = await request(app()).put('/api/profile/regression-emails').send({ enabled: 'no' });
    expect(res.status).toBe(400);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });
});

describe('GET unsubscribe page', () => {
  it('shows the form for a valid token', async () => {
    const res = await request(app()).get(link(USER_A));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.text).toContain('Turn off regression alerts');
    expect(res.text).toContain('method="post"');
    expect(res.text).toContain(`action="${link(USER_A).replace(/&/g, '&amp;')}"`);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it("rejects another user's id with this user's token and touches no storage", async () => {
    const res = await request(app()).get(link(USER_B, signEmailLink(USER_A, PURPOSE)));
    expect(res.status).toBe(400);
    expect(res.text).toContain('This link is not valid.');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('rejects missing parameters and a user id that is not a UUID', async () => {
    const missing = await request(app()).get(PATH);
    expect(missing.status).toBe(400);
    const notUuid = await request(app()).get(link('not-a-uuid'));
    expect(notUuid.status).toBe(400);
    expect(notUuid.text).toContain('This link is not valid.');
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('does not put the raw query values into the page', async () => {
    const res = await request(app()).get(
      `${PATH}?u=${encodeURIComponent('"><script>x</script>')}&t=y`,
    );
    expect(res.status).toBe(400);
    expect(res.text).not.toContain('<script>');
  });
});

describe('POST unsubscribe', () => {
  it('turns the alerts off for that user only', async () => {
    const res = await request(app()).post(link(USER_A));
    expect(res.status).toBe(200);
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.text).toContain('Regression alerts are off.');
    expect(res.text).toContain('href="/profile/account"');
    expect(mockUpdateUser).toHaveBeenCalledTimes(1);
    expect(mockUpdateUser).toHaveBeenCalledWith(USER_A, { regressionEmails: false });
  });

  it('accepts the RFC 8058 one-click body', async () => {
    const res = await request(app())
      .post(link(USER_A))
      .type('form')
      .send('List-Unsubscribe=One-Click');
    expect(res.status).toBe(200);
    expect(mockUpdateUser).toHaveBeenCalledWith(USER_A, { regressionEmails: false });
  });

  it('rejects a bad token with no storage call', async () => {
    const res = await request(app()).post(link(USER_A, 'bad-token'));
    expect(res.status).toBe(400);
    expect(res.text).toContain('This link is not valid.');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('answers 500 with a plain message and logs no token when the write fails', async () => {
    mockUpdateUser.mockRejectedValueOnce(new Error('db down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const token = signEmailLink(USER_A, PURPOSE);
    const res = await request(app()).post(link(USER_A, token));
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(JSON.stringify(spy.mock.calls)).not.toContain(token);
    spy.mockRestore();
  });
});
