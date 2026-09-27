import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import bcrypt from 'bcrypt';

// Login and registration hardening:
// 1. CAPTCHA runs before any credential check, so the response to a
//    CAPTCHA-less request can't reveal whether the password was right.
// 2. Usernames are case-insensitive: stored lowercase, looked up lowercase.
//
// CSRF is mounted globally in server/index.ts, not by setupAuth, so this
// app skips it (server/tests/csrf.routes.test.ts covers that).

const { storageMock, mockVerifyTurnstile } = vi.hoisted(() => ({
  storageMock: {
    getUserByUsername: vi.fn(),
    getUserByEmail: vi.fn(),
    createUserWithPassword: vi.fn(),
    createSession: vi.fn(),
    transferSessionReportsToUser: vi.fn(),
  },
  mockVerifyTurnstile: vi.fn(),
}));

// Importing the real '../index' would boot the app (see csrf.routes.test.ts).
vi.mock('../index', () => ({
  authLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../storage', () => ({ storage: storageMock }));
vi.mock('../turnstile', () => ({ verifyTurnstileToken: mockVerifyTurnstile }));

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

describe('failed-login rate limit', () => {
  const wrong = { username: 'kris', password: 'Wrong-Password-1', turnstileToken: 'valid-token' };
  const right = { username: 'kris', password: PASSWORD, turnstileToken: 'valid-token' };

  async function failTimes(app: express.Express, n: number) {
    for (let i = 0; i < n; i++) {
      const res = await request(app).post('/api/auth/login').send(wrong);
      expect(res.status).toBe(401);
    }
  }

  it('blocks the 6th attempt after 5 wrong passwords with a readable JSON message', async () => {
    const app = await makeApp();
    await failTimes(app, 5);

    const res = await request(app).post('/api/auth/login').send(wrong);

    expect(res.status).toBe(429);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.message).toBe('Too many failed login attempts. Try again in 15 minutes.');
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('keeps blocking even when the 6th attempt has the right password', async () => {
    const app = await makeApp();
    await failTimes(app, 5);

    const res = await request(app).post('/api/auth/login').send(right);

    expect(res.status).toBe(429);
    expect(storageMock.createSession).not.toHaveBeenCalled();
  });

  it('does not count successful logins', async () => {
    const app = await makeApp();
    for (let i = 0; i < 6; i++) {
      expect((await request(app).post('/api/auth/login').send(right)).status).toBe(200);
    }

    const res = await request(app).post('/api/auth/login').send(wrong);
    expect(res.status).toBe(401);
  });

  it('does not count CAPTCHA failures (authLimiter covers those)', async () => {
    const app = await makeApp();
    for (let i = 0; i < 6; i++) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: 'kris', password: 'x' });
      expect(res.status).toBe(400);
    }

    const res = await request(app).post('/api/auth/login').send(wrong);
    expect(res.status).toBe(401);
  });
});
