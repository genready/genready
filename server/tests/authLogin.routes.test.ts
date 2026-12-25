import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { SET_PASSWORD_FIRST_MESSAGE } from '@shared/wpOnboarding';
import { MARKETING_CONSENT_TEXT } from '@shared/marketingConsent';

// Login and registration hardening:
// 1. CAPTCHA runs before any credential check, so the response to a
//    CAPTCHA-less request can't reveal whether the password was right.
// 2. Usernames are case-insensitive: stored lowercase, looked up lowercase.
//
// CSRF is mounted globally in server/index.ts, not by setupAuth, so this
// app skips it (server/tests/csrf.routes.test.ts covers that).

const { storageMock, mockVerifyTurnstile, mockSetPasswordAndClaim, mockFindUserByEmailAnyCase } =
  vi.hoisted(() => ({
    storageMock: {
      getUserByUsername: vi.fn(),
      getUserByEmail: vi.fn(),
      createUserWithPassword: vi.fn(),
      createSession: vi.fn(),
      transferSessionReportsToUser: vi.fn(),
      getPasswordResetToken: vi.fn(),
      updateUser: vi.fn(),
      markPasswordResetTokenAsUsed: vi.fn(),
      invalidatePasswordResetTokensForUser: vi.fn(),
      deleteSessionsByUserId: vi.fn(),
      createPasswordResetToken: vi.fn(),
      getUser: vi.fn(),
      revokeApiCredentialsForUser: vi.fn(),
    },
    mockVerifyTurnstile: vi.fn(),
    mockSetPasswordAndClaim: vi.fn(),
    mockFindUserByEmailAnyCase: vi.fn(),
  }));
const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('../db', () => ({ db: { execute }, pool: {} }));
const { mockRecordSignup } = vi.hoisted(() => ({ mockRecordSignup: vi.fn() }));
vi.mock('../services/signupAttribution', () => ({
  recordSignup: mockRecordSignup,
  signupRequest: (req: Request) => ({ ipAddress: '203.0.113.9', userAgent: req.get('user-agent') }),
}));

// Importing the real '../index' would boot the app (see csrf.routes.test.ts).
vi.mock('../middleware/authLimiter', () => ({
  authLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../storage', () => ({ storage: storageMock }));
vi.mock('../turnstile', () => ({
  isTurnstileOn: () => true,
  verifyTurnstileToken: mockVerifyTurnstile,
}));
vi.mock('../repositories/userClaims', () => ({
  setPasswordAndClaim: mockSetPasswordAndClaim,
  claimWithGoogle: vi.fn(),
  findUnclaimedByEmail: vi.fn(),
  findUserByEmailAnyCase: mockFindUserByEmailAnyCase,
}));

const PASSWORD = 'Correct-Horse-9';
let passwordHash: string;

function storedUser(overrides: Record<string, unknown> = {}) {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    username: 'kris',
    password: passwordHash,
    email: 'kris@example.com',
    name: 'Kris',
    role: 'user',
    ...overrides,
  };
}

async function makeApp() {
  const { setupAuth } = await import('../auth');
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  setupAuth(app);
  return app;
}

beforeEach(async () => {
  passwordHash ??= await bcrypt.hash(PASSWORD, 4);
  vi.clearAllMocks();
  storageMock.getUserByUsername.mockImplementation(async (username: string) =>
    username === 'kris' ? storedUser() : undefined,
  );
  storageMock.getUserByEmail.mockResolvedValue(undefined);
  storageMock.createSession.mockResolvedValue(undefined);
  storageMock.transferSessionReportsToUser.mockResolvedValue(0);
  storageMock.createUserWithPassword.mockImplementation(async (data: Record<string, unknown>) =>
    storedUser({ ...data, id: '00000000-0000-0000-0000-000000000002' }),
  );
  mockVerifyTurnstile.mockImplementation(async (token: string) => token === 'valid-token');
  mockSetPasswordAndClaim.mockResolvedValue(true);
  mockFindUserByEmailAnyCase.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('POST /api/auth/login CAPTCHA ordering', () => {
  it('gives the same answer to a CAPTCHA-less request whether or not the password is right', async () => {
    const app = await makeApp();
    const right = await request(app)
      .post('/api/auth/login')
      .send({ username: 'kris', password: PASSWORD });
    const wrong = await request(app)
      .post('/api/auth/login')
      .send({ username: 'kris', password: 'Wrong-Password-1' });

    expect(right.status).toBe(400);
    expect(wrong.status).toBe(400);
    expect(right.body).toEqual(wrong.body);
    expect(right.body.message).toBe('CAPTCHA verification required');
  });

  it('never looks the user up when the CAPTCHA token is missing', async () => {
    const app = await makeApp();
    await request(app).post('/api/auth/login').send({ username: 'kris', password: PASSWORD });

    expect(storageMock.getUserByUsername).not.toHaveBeenCalled();
    expect(mockVerifyTurnstile).not.toHaveBeenCalled();
  });

  it('rejects an invalid CAPTCHA token before checking credentials', async () => {
    const app = await makeApp();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'kris', password: PASSWORD, turnstileToken: 'forged' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('CAPTCHA verification failed. Please try again.');
    expect(storageMock.getUserByUsername).not.toHaveBeenCalled();
  });

  it('logs in with a valid CAPTCHA and the right password', async () => {
    const app = await makeApp();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'kris', password: PASSWORD, turnstileToken: 'valid-token' });

    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('kris');
    expect(res.body.user.password).toBeUndefined();
  });

  it('returns 401 with a valid CAPTCHA and the wrong password', async () => {
    const app = await makeApp();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'kris', password: 'Wrong-Password-1', turnstileToken: 'valid-token' });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid email/username or password');
  });

  it('still skips the CAPTCHA in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const app = await makeApp();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'kris', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(mockVerifyTurnstile).not.toHaveBeenCalled();
  });
});

describe('case-insensitive usernames', () => {
  it.each(['Kris', 'KRIS', '  kris  '])(
    'logs in as "kris" when the user types %j',
    async (typed) => {
      const app = await makeApp();
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: typed, password: PASSWORD, turnstileToken: 'valid-token' });

      expect(res.status).toBe(200);
      expect(storageMock.getUserByUsername).toHaveBeenCalledWith('kris');
    },
  );

  it('stores a new username lowercase but keeps the typed casing as the display name', async () => {
    const app = await makeApp();
    const res = await request(app).post('/api/auth/register').send({
      username: 'NewUser',
      email: 'new@example.com',
      password: PASSWORD,
      turnstileToken: 'valid-token',
    });

    expect(res.status).toBe(200);
    expect(storageMock.getUserByUsername).toHaveBeenCalledWith('newuser');
    expect(storageMock.createUserWithPassword).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'newuser', name: 'NewUser' }),
    );
  });

  describe('marketing consent', () => {
    const body = (extra: Record<string, unknown> = {}) => ({
      username: 'NewUser',
      email: 'new@example.com',
      password: PASSWORD,
      turnstileToken: 'valid-token',
      ...extra,
    });

    it('stores the time and the consent text when the box is checked', async () => {
      const app = await makeApp();
      const res = await request(app)
        .post('/api/auth/register')
        .send(body({ marketingConsent: true }));

      expect(res.status).toBe(200);
      const arg = storageMock.createUserWithPassword.mock.calls[0][0];
      expect(arg.marketingConsentAt).toBeInstanceOf(Date);
      expect(arg.marketingConsentText).toBe(MARKETING_CONSENT_TEXT);
    });

    it.each([
      ['omitted', {}],
      ['false', { marketingConsent: false }],
    ])('stores no consent when the box is %s', async (_n, extra) => {
      const app = await makeApp();
      const res = await request(app).post('/api/auth/register').send(body(extra));

      expect(res.status).toBe(200);
      const arg = storageMock.createUserWithPassword.mock.calls[0][0];
      expect(arg.marketingConsentAt ?? null).toBeNull();
      expect(arg.marketingConsentText ?? null).toBeNull();
    });

    it.each([['yes'], [1], [null]])('answers 400 when marketingConsent is %j', async (value) => {
      const app = await makeApp();
      const res = await request(app)
        .post('/api/auth/register')
        .send(body({ marketingConsent: value }));

      expect(res.status).toBe(400);
      expect(storageMock.createUserWithPassword).not.toHaveBeenCalled();
    });

    it('returns a boolean to the client, not the consent time or text', async () => {
      const app = await makeApp();
      const res = await request(app)
        .post('/api/auth/register')
        .send(body({ marketingConsent: true }));

      expect(res.body.user.marketingConsent).toBe(true);
      expect(res.body.user).not.toHaveProperty('marketingConsentAt');
      expect(res.body.user).not.toHaveProperty('marketingConsentText');
    });
  });

  it('records the signup with the visitor address, for channel attribution', async () => {
    const app = await makeApp();
    await request(app).post('/api/auth/register').set('User-Agent', 'Firefox').send({
      username: 'NewUser',
      email: 'new@example.com',
      password: PASSWORD,
      turnstileToken: 'valid-token',
    });

    expect(mockRecordSignup).toHaveBeenCalledWith({
      userId: expect.any(String),
      method: 'password',
      ipAddress: '203.0.113.9',
      userAgent: 'Firefox',
    });
  });

  it('refuses to register a username that differs from an existing one only by case', async () => {
    const app = await makeApp();
    const res = await request(app).post('/api/auth/register').send({
      username: 'KRIS',
      email: 'someone-else@example.com',
      password: PASSWORD,
      turnstileToken: 'valid-token',
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Username or email already exists');
    expect(storageMock.createUserWithPassword).not.toHaveBeenCalled();
    expect(mockRecordSignup).not.toHaveBeenCalled();
  });
});

describe('login with email or username', () => {
  beforeEach(() => {
    storageMock.getUserByEmail.mockImplementation(async (email: string) => {
      if (email === 'kris@example.com') return storedUser();
      if (email === 'google-only@example.com') {
        return storedUser({ username: null, password: null, email });
      }
      return undefined;
    });
  });

  it.each(['kris@example.com', 'Kris@Example.COM', ' kris@example.com '])(
    'logs in by email when the user types %j',
    async (typed) => {
      const app = await makeApp();
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: typed, password: PASSWORD, turnstileToken: 'valid-token' });

      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe('kris@example.com');
      expect(storageMock.getUserByEmail).toHaveBeenCalledWith('kris@example.com');
      expect(storageMock.getUserByUsername).not.toHaveBeenCalled();
    },
  );

  it('looks up by username, not email, when there is no @', async () => {
    const app = await makeApp();
    await request(app)
      .post('/api/auth/login')
      .send({ username: 'kris', password: PASSWORD, turnstileToken: 'valid-token' });

    expect(storageMock.getUserByUsername).toHaveBeenCalledWith('kris');
    expect(storageMock.getUserByEmail).not.toHaveBeenCalled();
  });

  it('gives the generic error for an unknown email', async () => {
    const app = await makeApp();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'nobody@example.com', password: PASSWORD, turnstileToken: 'valid-token' });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid email/username or password');
  });

  it('gives the generic error for a wrong password by email', async () => {
    const app = await makeApp();
    const res = await request(app).post('/api/auth/login').send({
      username: 'kris@example.com',
      password: 'Wrong-Password-1',
      turnstileToken: 'valid-token',
    });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid email/username or password');
  });

  it('points a Google-only account to Google sign-in', async () => {
    const app = await makeApp();
    const res = await request(app).post('/api/auth/login').send({
      username: 'google-only@example.com',
      password: PASSWORD,
      turnstileToken: 'valid-token',
    });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe(
      'This account uses Google sign-in. Use "Sign in with Google" instead.',
    );
  });
});

describe('failed-login lockout', () => {
  const wrong = { username: 'kris', password: 'Wrong-Password-1', turnstileToken: 'valid-token' };
  const right = { username: 'kris', password: PASSWORD, turnstileToken: 'valid-token' };
  const LOCKED_MESSAGE =
    'Too many failed login attempts. Try again in 15 minutes, or use "Forgot password?" to get back in now.';

  async function failTimes(app: express.Express, n: number) {
    for (let i = 0; i < n; i++) {
      const res = await request(app).post('/api/auth/login').send(wrong);
      expect(res.status).toBe(401);
    }
  }

  it('warns when 3 or fewer attempts are left', async () => {
    const app = await makeApp();
    await failTimes(app, 6);

    const res = await request(app).post('/api/auth/login').send(wrong);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe(
      'Invalid email/username or password. 3 attempts left before a 15-minute lockout.',
    );
  });

  it('locks on the 10th wrong password with a readable JSON message', async () => {
    const app = await makeApp();
    await failTimes(app, 9);

    const res = await request(app).post('/api/auth/login').send(wrong);

    expect(res.status).toBe(429);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['retry-after']).toBe('900');
    expect(res.body.message).toBe(LOCKED_MESSAGE);
  });

  it('does not check the password while locked, even a correct one', async () => {
    const app = await makeApp();
    await failTimes(app, 9);
    await request(app).post('/api/auth/login').send(wrong);
    const compare = vi.spyOn(bcrypt, 'compare');

    const res = await request(app).post('/api/auth/login').send(right);

    expect(res.status).toBe(429);
    expect(res.body.message).toBe(LOCKED_MESSAGE);
    expect(compare).not.toHaveBeenCalled();
    expect(storageMock.createSession).not.toHaveBeenCalled();
    compare.mockRestore();
  });

  it('locks the account, whether the user types the username or the email', async () => {
    storageMock.getUserByEmail.mockImplementation(async (email: string) =>
      email === 'kris@example.com' ? storedUser() : undefined,
    );
    const app = await makeApp();
    await failTimes(app, 9);
    await request(app).post('/api/auth/login').send(wrong);

    const res = await request(app)
      .post('/api/auth/login')
      .send({ ...right, username: 'kris@example.com' });

    expect(res.status).toBe(429);
  });

  it('does not lock other accounts from the same IP', async () => {
    storageMock.getUserByUsername.mockImplementation(async (username: string) => {
      if (username === 'kris') return storedUser();
      if (username === 'other') return storedUser({ id: 'other-id', username: 'other' });
      return undefined;
    });
    const app = await makeApp();
    await failTimes(app, 9);
    await request(app).post('/api/auth/login').send(wrong);

    const res = await request(app)
      .post('/api/auth/login')
      .send({ ...right, username: 'other' });

    expect(res.status).toBe(200);
  });

  it('resets the count after a successful login', async () => {
    const app = await makeApp();
    await failTimes(app, 9);
    expect((await request(app).post('/api/auth/login').send(right)).status).toBe(200);

    await failTimes(app, 9);
  });

  it('does not count CAPTCHA failures', async () => {
    const app = await makeApp();
    for (let i = 0; i < 12; i++) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: 'kris', password: 'x' });
      expect(res.status).toBe(400);
    }

    await failTimes(app, 9);
  });

  it('lifts the lockout once the password is reset', async () => {
    storageMock.getPasswordResetToken.mockResolvedValue({
      token: 'reset-token',
      userId: storedUser().id,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      used: false,
    });
    const app = await makeApp();
    await failTimes(app, 9);
    await request(app).post('/api/auth/login').send(wrong);

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: 'reset-token', password: PASSWORD, turnstileToken: 'valid-token' });
    expect(reset.status).toBe(200);

    const res = await request(app).post('/api/auth/login').send(right);
    expect(res.status).toBe(200);
  });
});

describe('after a lockout expires', () => {
  const wrong = { username: 'kris', password: 'Wrong-Password-1', turnstileToken: 'valid-token' };

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows 5 more wrong passwords, warns about the longer lockout, then locks for 30 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 8, 29, 12, 0, 0) });
    const app = await makeApp();
    for (let i = 0; i < 10; i++) await request(app).post('/api/auth/login').send(wrong);

    vi.setSystemTime(Date.UTC(2026, 8, 29, 12, 15, 0));
    const first = await request(app).post('/api/auth/login').send(wrong);
    expect(first.status).toBe(401);
    expect(first.body.message).toBe('Invalid email/username or password');

    const second = await request(app).post('/api/auth/login').send(wrong);
    expect(second.body.message).toBe(
      'Invalid email/username or password. 3 attempts left before a 30-minute lockout.',
    );

    await request(app).post('/api/auth/login').send(wrong);
    await request(app).post('/api/auth/login').send(wrong);
    const fifth = await request(app).post('/api/auth/login').send(wrong);
    expect(fifth.status).toBe(429);
    expect(fifth.headers['retry-after']).toBe('1800');
    expect(fifth.body.message).toMatch(/^Too many failed login attempts\. Try again in 30 minutes/);
  });
});

const unclaimed = (over: Record<string, unknown> = {}) =>
  storedUser({ password: null, googleId: null, createdVia: 'wordpress', claimedAt: null, ...over });

describe('accounts that the WordPress plugin made', () => {
  it('asks an unclaimed account to set its password first', async () => {
    storageMock.getUserByEmail.mockResolvedValue(unclaimed());
    const res = await request(await makeApp())
      .post('/api/auth/login')
      .send({
        username: 'kris@example.com',
        password: 'Anything-1',
        turnstileToken: 'valid-token',
      });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe(SET_PASSWORD_FIRST_MESSAGE);
  });

  it('records no lockout failure for an unclaimed account', async () => {
    storageMock.getUserByEmail.mockResolvedValue(unclaimed());
    const app = await makeApp();
    for (let i = 0; i < 12; i++) {
      const res = await request(app).post('/api/auth/login').send({
        username: 'kris@example.com',
        password: 'Wrong-Password-1',
        turnstileToken: 'valid-token',
      });
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(SET_PASSWORD_FIRST_MESSAGE);
    }
  });

  it('lets a claimed account sign in with its password', async () => {
    storageMock.getUserByEmail.mockResolvedValue(
      storedUser({ createdVia: 'wordpress', claimedAt: new Date(), password: passwordHash }),
    );
    const res = await request(await makeApp())
      .post('/api/auth/login')
      .send({ username: 'kris@example.com', password: PASSWORD, turnstileToken: 'valid-token' });
    expect(res.status).toBe(200);
  });

  it('sends the normal reset email to an unclaimed account', async () => {
    storageMock.getUserByEmail.mockResolvedValue(unclaimed());
    const res = await request(await makeApp())
      .post('/api/auth/request-reset')
      .send({ email: 'kris@example.com', turnstileToken: 'valid-token' });
    expect(res.status).toBe(200);
    expect(storageMock.createPasswordResetToken).toHaveBeenCalledWith(
      expect.objectContaining({ userId: '00000000-0000-0000-0000-000000000001' }),
    );
  });

  it('finds the account when the email differs only in letter case', async () => {
    mockFindUserByEmailAnyCase.mockImplementation(async (email: string) =>
      email.toLowerCase() === 'owner@example.com'
        ? unclaimed({ email: 'owner@example.com' })
        : undefined,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const res = await request(await makeApp())
        .post('/api/auth/request-reset')
        .send({ email: 'Owner@Example.com', turnstileToken: 'valid-token' });
      expect(res.status).toBe(200);
      expect(mockFindUserByEmailAnyCase).toHaveBeenCalledWith('Owner@Example.com');
      expect(storageMock.createPasswordResetToken).toHaveBeenCalledWith(
        expect.objectContaining({ userId: '00000000-0000-0000-0000-000000000001' }),
      );
    } finally {
      log.mockRestore();
    }
  });

  it('still sends nothing to a Google-only account', async () => {
    storageMock.getUserByEmail.mockResolvedValue(
      storedUser({ password: null, googleId: 'g-1', createdVia: null }),
    );
    await request(await makeApp())
      .post('/api/auth/request-reset')
      .send({ email: 'kris@example.com', turnstileToken: 'valid-token' });
    expect(storageMock.createPasswordResetToken).not.toHaveBeenCalled();
  });

  it('sets the password and the claim in one update', async () => {
    storageMock.getPasswordResetToken.mockResolvedValue({
      userId: 'u-wp',
      token: 't',
      expiresAt: new Date(Date.now() + 60_000),
      used: false,
    });
    const res = await request(await makeApp())
      .post('/api/auth/reset-password')
      .send({ token: 't', password: 'New-Password-9', turnstileToken: 'valid-token' });
    expect(res.status).toBe(200);
    expect(mockSetPasswordAndClaim).toHaveBeenCalledWith(
      'u-wp',
      expect.stringMatching(/^\$2[aby]\$/),
    );
    expect(storageMock.updateUser).not.toHaveBeenCalled();
  });

  it('refuses a reset when the account is gone', async () => {
    storageMock.getPasswordResetToken.mockResolvedValue({
      userId: 'u-gone',
      token: 't',
      expiresAt: new Date(Date.now() + 60_000),
      used: false,
    });
    mockSetPasswordAndClaim.mockResolvedValueOnce(false);
    const res = await request(await makeApp())
      .post('/api/auth/reset-password')
      .send({ token: 't', password: 'New-Password-9', turnstileToken: 'valid-token' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid or expired reset token');
    expect(storageMock.markPasswordResetTokenAsUsed).not.toHaveBeenCalled();
    expect(storageMock.revokeApiCredentialsForUser).not.toHaveBeenCalled();
  });

  // Security audit run-2: a reset proves email ownership, so it must end every
  // way in that whoever held the account before kept, as the Google link does.
  it('revokes API keys and OAuth tokens when an existing account resets its password', async () => {
    storageMock.getPasswordResetToken.mockResolvedValue({
      userId: 'u-owner',
      token: 't',
      expiresAt: new Date(Date.now() + 60_000),
      used: false,
    });
    storageMock.getUser.mockResolvedValue(
      storedUser({ id: 'u-owner', createdVia: null, claimedAt: null }),
    );
    const res = await request(await makeApp())
      .post('/api/auth/reset-password')
      .send({ token: 't', password: 'New-Password-9', turnstileToken: 'valid-token' });
    expect(res.status).toBe(200);
    expect(storageMock.deleteSessionsByUserId).toHaveBeenCalledWith('u-owner');
    expect(storageMock.revokeApiCredentialsForUser).toHaveBeenCalledWith('u-owner');
  });

  // Kris 2026-11-14: a WordPress plugin account stays connected when its owner
  // claims it, so the first set-password of an unclaimed plugin account keeps
  // the plugin's key.
  it('keeps the plugin connection when the set-password link claims a plugin account', async () => {
    storageMock.getPasswordResetToken.mockResolvedValue({
      userId: 'u-wp',
      token: 't',
      expiresAt: new Date(Date.now() + 60_000),
      used: false,
    });
    storageMock.getUser.mockResolvedValue(
      storedUser({ id: 'u-wp', createdVia: 'wordpress', claimedAt: null, password: null }),
    );
    const res = await request(await makeApp())
      .post('/api/auth/reset-password')
      .send({ token: 't', password: 'New-Password-9', turnstileToken: 'valid-token' });
    expect(res.status).toBe(200);
    expect(storageMock.revokeApiCredentialsForUser).not.toHaveBeenCalled();
  });
});

describe('a self-hosted copy', () => {
  beforeEach(() => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', '');
    execute.mockResolvedValue({ rows: [{ found: true }] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const post = async (path: string, body: Record<string, string>) =>
    request(await makeApp())
      .post(`/api/auth/${path}`)
      .send({ ...body, turnstileToken: 'valid-token' });
  const register = () =>
    post('register', { username: 'mia', email: 'mia@example.com', password: PASSWORD });
  const askForReset = () => post('request-reset', { email: 'kris@example.com' });

  describe('register', () => {
    it('refuses when an account exists, before any other check', async () => {
      const res = await register();
      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        code: 'SIGNUP_CLOSED',
        message: 'Sign-up is closed on this server. Ask its owner for access.',
      });
      expect(mockVerifyTurnstile).not.toHaveBeenCalled();
      expect(storageMock.getUserByEmail).not.toHaveBeenCalled();
      expect(storageMock.createUserWithPassword).not.toHaveBeenCalled();
    });

    it('gives the same answer when another person was first', async () => {
      execute.mockResolvedValue({ rows: [{ found: false }] });
      const { SignupClosedError } = await import('../selfHost/signup');
      storageMock.createUserWithPassword.mockRejectedValue(new SignupClosedError());
      const res = await register();
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('SIGNUP_CLOSED');
    });

    it('says that the database does not answer, not that sign-up is closed', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      execute.mockRejectedValue(new Error('connect postgres://u:secret@db'));
      const res = await register();
      expect(res.status).toBe(503);
      expect(res.body).toEqual({
        code: 'DATABASE_UNAVAILABLE',
        message: 'This server cannot read its database. Try again in a minute.',
      });
      expect(JSON.stringify(error.mock.calls)).not.toContain('secret');
      expect(storageMock.createUserWithPassword).not.toHaveBeenCalled();
    });

    /** The email that Resend gets after a registration. */
    async function welcomeEmail(): Promise<{ html: string; text: string }> {
      vi.stubEnv('RESEND_API_KEY', 'test-only-not-a-real-key');
      vi.stubEnv('MAIL_FROM', 'GenReady <noreply@example.com>');
      vi.stubEnv('APP_BASE_URL', 'http://192.0.2.7:3030');
      const send = vi.fn(async () => ({ ok: true }));
      vi.stubGlobal('fetch', send);
      execute.mockResolvedValue({ rows: [{ found: false }] });
      storageMock.createUserWithPassword.mockResolvedValue(
        storedUser({ email: 'mia@example.com' }),
      );
      expect((await register()).status).toBe(200);
      const [, { body }] = send.mock.calls[0] as unknown as [string, { body: string }];
      return JSON.parse(body);
    }

    it('welcomes a new account of a copy without our support address', async () => {
      const { html, text } = await welcomeEmail();
      expect(`${html}${text}`).not.toMatch(/genready\.ai|Need help/);
      expect(text).toMatch(/Start your first analysis: http:\/\/192\.0\.2\.7:3030$/);
    });

    it('gives the support address in the welcome email of the cloud', async () => {
      vi.stubEnv('SELF_HOSTED', '0');
      const { html, text } = await welcomeEmail();
      expect(html).toContain(
        '<p style="font-size: 14px; color: #4b5563;">Need help? Reach us at support@genready.ai</p>\n      </div>',
      );
      expect(text).toMatch(/\n\nNeed help\? support@genready\.ai$/);
    });

    it('in the cloud asks the database nothing', async () => {
      vi.stubEnv('SELF_HOSTED', '0');
      execute.mockRejectedValue(new Error('down'));
      expect((await register()).status).toBe(200);
      expect(execute).not.toHaveBeenCalled();
    });
  });

  it('login does not say that an account uses Google', async () => {
    storageMock.getUserByEmail.mockImplementation(async (email: string) =>
      email === 'google@example.com' ? storedUser({ password: null, googleId: 'g-1' }) : undefined,
    );
    const login = (username: string) => post('login', { username, password: PASSWORD });
    const google = await login('google@example.com');
    const unknown = await login('nobody@example.com');
    expect(google.status).toBe(401);
    expect(google.body).toEqual({ message: 'Invalid email/username or password' });
    expect(unknown.body).toEqual(google.body);
  });

  it('login counts the attempts on a Google account like the ones on an unknown name', async () => {
    storageMock.getUserByEmail.mockResolvedValue(storedUser({ password: null, googleId: 'g-1' }));
    const app = await makeApp();
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) {
      const res = await request(app).post('/api/auth/login').send({
        username: 'google@example.com',
        password: PASSWORD,
        turnstileToken: 'valid-token',
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([...Array(9).fill(401), 429]);
  });

  describe('the reset email', () => {
    const log = () => vi.spyOn(console, 'log').mockImplementation(() => {});
    beforeEach(() => {
      vi.stubEnv('RESEND_API_KEY', 're_test');
      vi.stubEnv('MAIL_FROM', 'hello@example.com');
      storageMock.getUserByEmail.mockResolvedValue(storedUser());
    });

    /** Asks for a reset while the send hangs. True when the answer came before the send ended. */
    async function answersBeforeTheSend(): Promise<boolean> {
      log();
      let finish = (_: unknown) => {};
      const send = vi.fn(() => new Promise((resolve) => (finish = resolve)));
      vi.stubGlobal('fetch', send);
      let answered = false;
      const asked = askForReset().then((res) => {
        answered = true;
        return res;
      });
      await vi.waitFor(() => expect(send).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 100));
      const before = answered;
      finish({ ok: true });
      expect((await asked).status).toBe(200);
      return before;
    }

    it('does not hold the answer, whose time would show that the account exists', async () => {
      expect(await answersBeforeTheSend()).toBe(true);
    });

    it('in the cloud is sent before the answer, as before', async () => {
      vi.stubEnv('SELF_HOSTED', '0');
      expect(await answersBeforeTheSend()).toBe(false);
    });

    it('that fails goes to the log', async () => {
      log();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new Error('no route to the mail server');
        }),
      );
      expect((await askForReset()).status).toBe(200);
      await vi.waitFor(() =>
        expect(error).toHaveBeenCalledWith(
          'Failed to send password reset email:',
          expect.objectContaining({ message: 'no route to the mail server' }),
        ),
      );
    });
  });
});
