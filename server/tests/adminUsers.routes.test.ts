import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// Mirrors adminDomains.routes.test.ts: mock '../auth' directly rather than
// pulling in the real module, which re-exports pieces of server/index.ts and
// boots the live app (app.listen collides with the PM2 process on :5000).
const {
  mockAuthFn,
  mockGetUser,
  mockCheckRenewing,
  mockDeleteAccount,
  mockRevokeAll,
  mockDeleteCustomer,
  session,
} = vi.hoisted(() => ({
  mockAuthFn: vi.fn((req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'admin-1', role: 'admin' });
    next();
  }),
  mockGetUser: vi.fn(),
  mockCheckRenewing: vi.fn(),
  mockDeleteAccount: vi.fn(),
  mockRevokeAll: vi.fn(),
  mockDeleteCustomer: vi.fn(),
  // A fresh admin id per test keeps the per-admin rate limiter (a module-
  // level singleton, since the router is imported once) from carrying
  // attempts over between tests.
  session: { adminId: 'admin-1', n: 0 },
}));

vi.mock('../auth', () => ({
  authenticateToken: mockAuthFn,
  requireAdmin: (req: any, res: any, next: any) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    if (req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Admin access required' });
    }
    next();
  },
}));

vi.mock('../storage', () => ({
  storage: {
    getUser: mockGetUser,
    searchUsersByEmail: vi.fn(),
  },
}));

vi.mock('../services/accountDeletion', () => ({
  checkRenewingSubscription: mockCheckRenewing,
  deleteAccount: mockDeleteAccount,
  revokeAllSubscriptions: mockRevokeAll,
  deleteBillingCustomer: mockDeleteCustomer,
}));

import adminUsersRouter from '../routes/adminUsers';
import { withOwnerAccount } from './helpers/fakeAccount';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(adminUsersRouter);
  return app;
}

function targetUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    email: 'target@example.com',
    role: 'user',
    avatar: null,
    brandLogo: null,
    ...overrides,
  };
}

function del(body: Record<string, unknown>) {
  return request(makeApp()).delete('/api/admin/users/user-1').send(body);
}

beforeEach(() => {
  session.n += 1;
  session.adminId = `admin-${session.n}`;
  vi.clearAllMocks();
  mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: session.adminId, role: 'admin' });
    next();
  });
  mockGetUser.mockResolvedValue(targetUser());
  mockCheckRenewing.mockResolvedValue('none');
  mockRevokeAll.mockResolvedValue(0);
  mockDeleteCustomer.mockResolvedValue(true);
  mockDeleteAccount.mockResolvedValue(undefined);
});

describe('DELETE /api/admin/users/:id', () => {
  it('deletes the user and their data', async () => {
    const res = await del({ confirmEmail: 'target@example.com' });

    expect(res.status).toBe(200);
    expect(mockDeleteAccount).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-1' }),
      undefined,
      'admin',
    );
  });

  it('accepts the email with different case and stray spaces', async () => {
    const res = await del({ confirmEmail: '  Target@Example.COM ' });
    expect(res.status).toBe(200);
  });

  it('rejects an unauthenticated request', async () => {
    mockAuthFn.mockImplementation((_req: any, res: any) => {
      res.status(401).json({ message: 'No authentication token provided' });
    });
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(401);
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('rejects a non-admin caller', async () => {
    mockAuthFn.mockImplementation((req: any, _res: any, next: any) => {
      withOwnerAccount(req, { id: 'user-2', role: 'user' });
      next();
    });
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(403);
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('asks for the email when it is missing', async () => {
    const res = await del({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CONFIRMATION_REQUIRED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('refuses when the typed email does not match the target user', async () => {
    const res = await del({ confirmEmail: 'someone-else@example.com' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('EMAIL_MISMATCH');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('answers 404 when the user is already gone', async () => {
    mockGetUser.mockResolvedValue(undefined);
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(404);
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('will not delete an admin account through this route', async () => {
    mockGetUser.mockResolvedValue(targetUser({ role: 'admin' }));
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: 'ADMIN_ACCOUNT',
      message: "Admin accounts can't be deleted here. Remove the admin role first.",
    });
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('tells the admin of a self-hosted copy why the account must stay', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    mockGetUser.mockResolvedValue(targetUser({ role: 'admin' }));
    const res = await del({ confirmEmail: 'target@example.com' });
    vi.unstubAllEnvs();
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      code: 'ADMIN_ACCOUNT',
      message:
        'This account manages this server, so it cannot be deleted. Without it, a stranger could sign up and become the admin. To remove everything, delete the database.',
    });
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('blocks deletion while a subscription is still set to renew', async () => {
    mockCheckRenewing.mockResolvedValue('renewing');
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SUBSCRIPTION_ACTIVE');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('cancels a renewing subscription and deletes when the admin asks for both', async () => {
    mockCheckRenewing.mockResolvedValue('renewing');
    mockRevokeAll.mockResolvedValue(1);
    const res = await del({ confirmEmail: 'target@example.com', cancelSubscription: true });
    expect(res.status).toBe(200);
    expect(mockRevokeAll).toHaveBeenCalledWith('user-1');
    expect(mockRevokeAll.mock.invocationCallOrder[0]).toBeLessThan(
      mockDeleteAccount.mock.invocationCallOrder[0],
    );
  });

  it('revokes leftover subscriptions even when nothing paid renews', async () => {
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(200);
    expect(mockRevokeAll).toHaveBeenCalledWith('user-1');
  });

  it('deletes the Polar customer before deleting, so the email can sign up again', async () => {
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(200);
    expect(mockDeleteCustomer).toHaveBeenCalledWith('user-1');
    expect(mockDeleteCustomer.mock.invocationCallOrder[0]).toBeLessThan(
      mockDeleteAccount.mock.invocationCallOrder[0],
    );
  });

  it('deletes nothing when the Polar customer cannot be deleted', async () => {
    mockDeleteCustomer.mockRejectedValue(new Error('Polar is down'));
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SUBSCRIPTION_CANCEL_FAILED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('deletes nothing when cancelling the subscription fails', async () => {
    mockCheckRenewing.mockResolvedValue('renewing');
    mockRevokeAll.mockRejectedValue(new Error('Forbidden'));
    const res = await del({ confirmEmail: 'target@example.com', cancelSubscription: true });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SUBSCRIPTION_CANCEL_FAILED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('does not cancel anything when the subscription blocks deletion', async () => {
    mockCheckRenewing.mockResolvedValue('renewing');
    await del({ confirmEmail: 'target@example.com' });
    expect(mockRevokeAll).not.toHaveBeenCalled();
  });

  it('ignores €0 Free-plan subscriptions in the billing check', async () => {
    await del({ confirmEmail: 'target@example.com' });
    expect(mockCheckRenewing).toHaveBeenCalledWith('user-1', undefined, { ignoreFree: true });
  });

  it('deletes nothing when billing cannot be checked', async () => {
    mockCheckRenewing.mockRejectedValue(new Error('Polar is down'));
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('BILLING_CHECK_FAILED');
    expect(mockDeleteAccount).not.toHaveBeenCalled();
  });

  it('reports a failed delete with 500', async () => {
    mockDeleteAccount.mockRejectedValue(new Error('connection reset'));
    const res = await del({ confirmEmail: 'target@example.com' });
    expect(res.status).toBe(500);
  });

  it('rate-limits repeated attempts against the same admin', async () => {
    mockGetUser.mockResolvedValue(undefined); // cheapest path to a fast 404
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      const res = await del({ confirmEmail: 'target@example.com' });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 20)).not.toContain(429);
    expect(statuses[20]).toBe(429);
  });
});
