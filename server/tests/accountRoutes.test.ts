import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcrypt';

const {
  mockGetUser,
  mockCheckRenewing,
  mockDeleteAccount,
  mockRevokeAll,
  mockDeleteCustomer,
  session,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockCheckRenewing: vi.fn(),
  mockDeleteAccount: vi.fn(),
  mockRevokeAll: vi.fn(),
  mockDeleteCustomer: vi.fn(),
  // A fresh signed-in id per test keeps the per-account rate limiter from
  // carrying attempts over between tests.
  session: { userId: 'user-1', n: 0, memberOf: null as string | null },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../auth', async () => {
  const { withOwnerAccount, withMemberAccount } = await import('./helpers/fakeAccount');
  return {
    authenticateToken: (req: any, _res: any, next: any) => {
      if (session.memberOf) {
        withMemberAccount(req, { id: session.userId }, { id: session.memberOf });
      } else {
        withOwnerAccount(req, { id: session.userId });
      }
      next();
    },
    CLEAR_AUTH_COOKIE_OPTIONS: { path: '/' },
  };
});
vi.mock('../storage', () => ({ storage: { getUser: mockGetUser } }));
vi.mock('../services/accountDeletion', () => ({
  checkRenewingSubscription: mockCheckRenewing,
  deleteAccount: mockDeleteAccount,
  revokeAllSubscriptions: mockRevokeAll,
  deleteBillingCustomer: mockDeleteCustomer,
}));

import accountRouter from '../routes/account';

const PASSWORD = 'Correct-horse-9';
let passwordHash = '';

function app() {
  const server = express();
  server.use(express.json());
  server.use(accountRouter);
  return server;
}

function accountUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    email: 'kris@example.com',
    password: passwordHash,
    role: 'user',
    avatar: null,
    brandLogo: null,
    ...overrides,
  };
}

function del(body: Record<string, unknown>) {
  return request(app()).delete('/api/account').send(body);
}

beforeAll(async () => {
  passwordHash = await bcrypt.hash(PASSWORD, 4);
});

beforeEach(() => {
  session.n += 1;
  session.userId = `session-user-${session.n}`;
  session.memberOf = null;
  vi.clearAllMocks();
  mockGetUser.mockResolvedValue(accountUser());
  mockCheckRenewing.mockResolvedValue('none');
  mockRevokeAll.mockResolvedValue(0);
  mockDeleteCustomer.mockResolvedValue(true);
  mockDeleteAccount.mockResolvedValue(undefined);
});

describe('DELETE /api/account', () => {
  it('deletes the account and signs the browser out', async () => {
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(mockDeleteAccount).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }));
    expect(String(res.headers['set-cookie'])).toMatch(/auth-token=;/);
  });

  it('refuses a team member and deletes nothing', async () => {
    session.memberOf = 'owner-1';
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWNER_ONLY');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('accepts the email with different case and stray spaces', async () => {
    const res = await del({ confirmEmail: '  Kris@Example.COM ', password: PASSWORD });
    expect(res.status).toBe(200);
  });

  it('asks for the email when it is missing', async () => {
    const res = await del({ password: PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CONFIRMATION_REQUIRED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('refuses when the typed email is not this account', async () => {
    const res = await del({ confirmEmail: 'someone@example.com', password: PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('EMAIL_MISMATCH');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('requires the password on a password account', async () => {
    const res = await del({ confirmEmail: 'kris@example.com' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PASSWORD_REQUIRED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('refuses a wrong password', async () => {
    const res = await del({ confirmEmail: 'kris@example.com', password: 'Wrong-password-1' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PASSWORD_INCORRECT');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('lets a Google account confirm with its email alone', async () => {
    mockGetUser.mockResolvedValue(accountUser({ password: null }));
    const res = await del({ confirmEmail: 'kris@example.com' });
    expect(res.status).toBe(200);
    expect(mockDeleteAccount).toHaveBeenCalled();
  });

  it('will not delete an admin account from settings', async () => {
    mockGetUser.mockResolvedValue(accountUser({ role: 'admin' }));
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ADMIN_ACCOUNT');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('tells the admin of a self-hosted copy why the account must stay', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    mockGetUser.mockResolvedValue(accountUser({ role: 'admin' }));
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    vi.unstubAllEnvs();
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: 'ADMIN_ACCOUNT',
      message:
        'This account manages this server, so it cannot be deleted. Without it, a stranger could sign up and become the admin. To remove everything, delete the database.',
    });
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('sends a paying user to cancel first, and deletes nothing', async () => {
    mockCheckRenewing.mockResolvedValue('renewing');
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SUBSCRIPTION_ACTIVE');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('ignores €0 Free-plan subscriptions in the billing check', async () => {
    await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(mockCheckRenewing).toHaveBeenCalledWith(expect.any(String), undefined, {
      ignoreFree: true,
    });
  });

  it('revokes leftover (free) subscriptions before deleting', async () => {
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(mockRevokeAll).toHaveBeenCalled();
    expect(mockRevokeAll.mock.invocationCallOrder[0]).toBeLessThan(
      mockDeleteAccount.mock.invocationCallOrder[0],
    );
  });

  it('deletes the Polar customer before deleting, so the email can sign up again', async () => {
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(mockDeleteCustomer).toHaveBeenCalledWith('user-1');
    expect(mockDeleteCustomer.mock.invocationCallOrder[0]).toBeLessThan(
      mockDeleteAccount.mock.invocationCallOrder[0],
    );
  });

  it('deletes nothing when the Polar customer cannot be deleted', async () => {
    mockDeleteCustomer.mockRejectedValue(new Error('Polar is down'));
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SUBSCRIPTION_CANCEL_FAILED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('deletes nothing when leftover subscriptions cannot be revoked', async () => {
    mockRevokeAll.mockRejectedValue(new Error('Polar is down'));
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SUBSCRIPTION_CANCEL_FAILED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('never lets a self-serve request cancel a paid renewing subscription', async () => {
    mockCheckRenewing.mockResolvedValue('renewing');
    const res = await del({
      confirmEmail: 'kris@example.com',
      password: PASSWORD,
      cancelSubscription: true,
    });
    expect(res.status).toBe(409);
    expect(mockRevokeAll).not.toHaveBeenCalled();
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('deletes nothing when billing cannot be checked', async () => {
    mockCheckRenewing.mockRejectedValue(new Error('Polar is down'));
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('BILLING_CHECK_FAILED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('checks billing only after the confirmation passes', async () => {
    await del({ confirmEmail: 'someone@example.com', password: PASSWORD });
    expect(mockCheckRenewing).not.toHaveBeenCalled();
  });

  it('reports a failed delete without signing the browser out', async () => {
    mockDeleteAccount.mockRejectedValue(new Error('connection reset'));
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(500);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('stops password guessing after five tries on one account', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await del({ confirmEmail: 'kris@example.com', password: `Guess-${i}-x` });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 5)).toEqual([400, 400, 400, 400, 400]);
    expect(statuses[5]).toBe(429);
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('answers 404 when the account is already gone', async () => {
    mockGetUser.mockResolvedValue(undefined);
    const res = await del({ confirmEmail: 'kris@example.com', password: PASSWORD });
    expect(res.status).toBe(404);
  });
});
