/**
 * Security audit run-2 (medium): changing the password only stored the new
 * hash. An intruder's other session (7 days), API keys and OAuth tokens kept
 * working, so the owner's remediation step did not remove the intruder.
 * A password change must end every other session, open reset tokens and the
 * API credentials, and keep the session that made the change.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';

const { storageMock, sessions, users } = vi.hoisted(() => {
  process.env.JWT_SECRET = 'test-only-dummy-secret-0123456789abcdef0123';
  const sessions = new Map<string, { userId: string; token: string; expiresAt: Date }>();
  const users = new Map<string, any>();
  const storageMock: any = {
    getSession: vi.fn(async (t: string) => sessions.get(t)),
    deleteSession: vi.fn(async (t: string) => void sessions.delete(t)),
    deleteSessionsByUserId: vi.fn(async (uid: string) => {
      for (const [t, s] of sessions) if (s.userId === uid) sessions.delete(t);
    }),
    deleteOtherSessions: vi.fn(async (uid: string, keep: string) => {
      for (const [t, s] of sessions) if (s.userId === uid && t !== keep) sessions.delete(t);
    }),
    revokeApiCredentialsForUser: vi.fn(async () => undefined),
    invalidatePasswordResetTokensForUser: vi.fn(async () => undefined),
    getUser: vi.fn(async (id: string) => users.get(id)),
    updateUser: vi.fn(async (id: string, patch: any) => {
      const u = { ...users.get(id), ...patch };
      users.set(id, u);
      return u;
    }),
  };
  return { storageMock, sessions, users };
});

vi.mock('../storage', () => ({ storage: storageMock }));
// The real authenticateToken reads account_members: no row, the user is an owner.
vi.mock('../db', async () => ({
  db: (await import('./helpers/fakeAccount')).noMembershipDb,
  pool: {},
}));
vi.mock('../services/usageService', () => ({ resolveEffectivePlan: () => 'free' }));
vi.mock('../middleware/fileUpload', () => ({
  uploadImage: (_q: any, _s: any, n: any) => n(),
  validateUploadedFile: (_q: any, _s: any, n: any) => n(),
}));

const UID = '00000000-0000-0000-0000-0000000000bb';

function session(label: string): string {
  const t = jwt.sign(
    { userId: UID, email: 'owner@example.test', role: 'user', label },
    process.env.JWT_SECRET!,
    { expiresIn: '7d' },
  );
  sessions.set(t, { userId: UID, token: t, expiresAt: new Date(Date.now() + 7 * 864e5) });
  return t;
}

async function makeApp() {
  const { default: profileRouter } = await import('../routes/profile');
  const { authenticateToken } = await import('../auth');
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(profileRouter);
  app.get('/probe', authenticateToken as any, (req: any, res) => res.json({ uid: req.user.id }));
  return app;
}

describe('POST /api/profile/change-password ends the old access', () => {
  beforeEach(async () => {
    sessions.clear();
    vi.clearAllMocks();
    users.set(UID, {
      id: UID,
      email: 'owner@example.test',
      role: 'user',
      password: await bcrypt.hash('Old-Password-1!', 4),
    });
  });

  it('logs out every other session, keeps the current one, and revokes API credentials', async () => {
    const owner = session('owner');
    const intruder = session('intruder');
    const app = await makeApp();

    const change = await request(app)
      .post('/api/profile/change-password')
      .set('Cookie', `auth-token=${owner}`)
      .send({ currentPassword: 'Old-Password-1!', newPassword: 'New-Password-2!' });
    expect(change.status).toBe(200);

    const intruderAfter = await request(app).get('/probe').set('Cookie', `auth-token=${intruder}`);
    expect(intruderAfter.status).toBe(401);
    const ownerAfter = await request(app).get('/probe').set('Cookie', `auth-token=${owner}`);
    expect(ownerAfter.status).toBe(200);

    expect(storageMock.revokeApiCredentialsForUser).toHaveBeenCalledWith(UID);
    expect(storageMock.invalidatePasswordResetTokensForUser).toHaveBeenCalledWith(UID);
  });

  it('changes nothing when the current password is wrong', async () => {
    const owner = session('owner');
    const intruder = session('intruder');
    const app = await makeApp();

    const change = await request(app)
      .post('/api/profile/change-password')
      .set('Cookie', `auth-token=${owner}`)
      .send({ currentPassword: 'Wrong-Password-1!', newPassword: 'New-Password-2!' });
    expect(change.status).toBe(400);

    const intruderAfter = await request(app).get('/probe').set('Cookie', `auth-token=${intruder}`);
    expect(intruderAfter.status).toBe(200);
    expect(storageMock.revokeApiCredentialsForUser).not.toHaveBeenCalled();
  });
});
