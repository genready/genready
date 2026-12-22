/**
 * Marketing consent (GDPR): PUT /api/profile/marketing-consent stores the
 * time and the exact text, or clears both. It needs a signed-in user, and the
 * global CSRF middleware covers it like the other profile routes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { MARKETING_CONSENT_TEXT } from '@shared/marketingConsent';

const { storageMock, sessions, users } = vi.hoisted(() => {
  process.env.JWT_SECRET = 'test-only-dummy-secret-0123456789abcdef0123';
  const sessions = new Map<string, { userId: string; token: string; expiresAt: Date }>();
  const users = new Map<string, any>();
  const storageMock: any = {
    getSession: vi.fn(async (t: string) => sessions.get(t)),
    deleteSession: vi.fn(async () => undefined),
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

const UID = '00000000-0000-0000-0000-0000000000cc';

function signIn(): string {
  const t = jwt.sign(
    { userId: UID, email: 'a@example.test', role: 'user' },
    process.env.JWT_SECRET!,
    { expiresIn: '7d' },
  );
  sessions.set(t, { userId: UID, token: t, expiresAt: new Date(Date.now() + 864e5) });
  return t;
}

async function makeApp() {
  const { default: profileRouter } = await import('../routes/profile');
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use(profileRouter);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  sessions.clear();
  users.set(UID, { id: UID, email: 'a@example.test', role: 'user', marketingConsentAt: null });
});

describe('PUT /api/profile/marketing-consent', () => {
  it('stores the time and the consent text when consent is true', async () => {
    const app = await makeApp();
    const res = await request(app)
      .put('/api/profile/marketing-consent')
      .set('Cookie', `auth-token=${signIn()}`)
      .send({ consent: true });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ consent: true });
    expect(storageMock.updateUser.mock.calls[0][0]).toBe(UID);
    const patch = storageMock.updateUser.mock.calls[0][1];
    expect(patch.marketingConsentAt).toBeInstanceOf(Date);
    expect(patch.marketingConsentText).toBe(MARKETING_CONSENT_TEXT);
  });

  it('sets both columns to null when consent is false', async () => {
    users.set(UID, { id: UID, marketingConsentAt: new Date(), marketingConsentText: 'x' });
    const app = await makeApp();
    const res = await request(app)
      .put('/api/profile/marketing-consent')
      .set('Cookie', `auth-token=${signIn()}`)
      .send({ consent: false });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ consent: false });
    expect(storageMock.updateUser).toHaveBeenCalledWith(UID, {
      marketingConsentAt: null,
      marketingConsentText: null,
    });
  });

  it.each([['yes'], [1], [null], [undefined]])(
    'answers 400 when consent is %j',
    async (consent) => {
      const app = await makeApp();
      const res = await request(app)
        .put('/api/profile/marketing-consent')
        .set('Cookie', `auth-token=${signIn()}`)
        .send({ consent });

      expect(res.status).toBe(400);
      expect(storageMock.updateUser).not.toHaveBeenCalled();
    },
  );

  it('answers 401 when signed out and stores nothing', async () => {
    const app = await makeApp();
    const res = await request(app).put('/api/profile/marketing-consent').send({ consent: true });

    expect(res.status).toBe(401);
    expect(storageMock.updateUser).not.toHaveBeenCalled();
  });
});
