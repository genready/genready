import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sign-up and "Forgot password?" of a self-hosted copy, where nobody solves a
 * CAPTCHA, and "Forgot password?" of the cloud. authLimiter does not count answers with 200, so it is left out here.
 */
const h = vi.hoisted(() => ({
  storage: {
    getUserByUsername: vi.fn(),
    getUserByEmail: vi.fn(),
    invalidatePasswordResetTokensForUser: vi.fn(),
    createPasswordResetToken: vi.fn(),
  },
  sendReset: vi.fn(),
}));
vi.mock('../middleware/authLimiter', () => ({
  authLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../db', () => ({ db: {} }));
vi.mock('../storage', () => ({ storage: h.storage }));
vi.mock('../selfHost/mode', async (original) => ({
  ...(await original<typeof import('../selfHost/mode')>()),
  isSignupOpen: async () => true,
}));
vi.mock('../turnstile', () => ({
  isTurnstileOn: () => false,
  verifyTurnstileToken: async () => true,
}));
vi.mock('../repositories/userClaims', () => ({
  setPasswordAndClaim: vi.fn(),
  claimWithGoogle: vi.fn(),
  findUnclaimedByEmail: vi.fn(),
  findUserByEmailAnyCase: vi.fn(async () => undefined),
}));
const DONE = 'If an account with that email exists, a password reset link has been sent.';

async function makeApp(selfHosted: string, resendKey = 'key') {
  vi.stubEnv('SELF_HOSTED', selfHosted);
  vi.stubEnv('RESEND_API_KEY', resendKey);
  vi.stubEnv('MAIL_FROM', 'app@example.com');
  vi.stubGlobal('fetch', h.sendReset);
  vi.resetModules();
  const { setupAuth } = await import('../auth');
  const app = express();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.json());
  setupAuth(app);
  return app;
}
type App = Awaited<ReturnType<typeof makeApp>>;

const reset = (app: App, ip: string, email = 'nobody@example.com') =>
  request(app).post('/api/auth/request-reset').set('x-forwarded-for', ip).send({ email });
const register = (app: App, ip: string) =>
  request(app).post('/api/auth/register').set('x-forwarded-for', ip).send({});
async function statuses(count: number, send: () => PromiseLike<{ status: number }>) {
  const found: number[] = [];
  for (let i = 0; i < count; i++) found.push((await send()).status);
  return found;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.sendReset.mockImplementation(async () => new Response('{}'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  h.storage.getUserByEmail.mockImplementation(async (email: string) =>
    email.endsWith('@known.example') ? { id: email, email, password: 'hash' } : undefined,
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a self-hosted copy', () => {
  it('answers 5 reset requests an hour from one IP address, also when all succeed', async () => {
    const app = await makeApp('1');
    vi.useFakeTimers({ toFake: ['Date'] });
    expect(await statuses(6, () => reset(app, '203.0.113.1'))).toEqual([
      200, 200, 200, 200, 200, 429,
    ]);
    const refused = await reset(app, '203.0.113.1');
    expect(refused.body.message).toMatch(/^Too many .* 1 hour/);
    expect((await reset(app, '203.0.113.2')).status).toBe(200);
    vi.setSystemTime(Date.now() + 3_600_001);
    expect((await reset(app, '203.0.113.1')).status).toBe(200);
  });

  it('sends 3 emails an hour for one account, then the normal answer and nothing else', async () => {
    const app = await makeApp('1');
    vi.useFakeTimers({ toFake: ['Date'] });
    const answers = [];
    for (let i = 1; i <= 5; i++)
      answers.push(await reset(app, `203.0.113.${i}`, 'a@known.example'));
    for (const { status, body } of answers) {
      expect([status, body]).toEqual([200, answers[0].body]);
    }
    expect(h.sendReset).toHaveBeenCalledTimes(3);
    expect(h.storage.createPasswordResetToken).toHaveBeenCalledTimes(3);
    // The link in the third email still works.
    expect(h.storage.invalidatePasswordResetTokensForUser).toHaveBeenCalledTimes(3);

    await reset(app, '203.0.113.9', 'b@known.example');
    expect(h.sendReset).toHaveBeenCalledTimes(4);
    vi.setSystemTime(Date.now() + 3_600_001);
    await reset(app, '203.0.113.9', 'a@known.example');
    expect(h.sendReset).toHaveBeenCalledTimes(5);
  });

  it('without email says that it cannot send the link, the same for every address', async () => {
    const app = await makeApp('1', '');
    const known = await reset(app, '203.0.113.1', 'a@known.example');
    const unknown = await reset(app, '203.0.113.2');
    expect([known.status, known.body]).toEqual([
      503,
      {
        message:
          'This server cannot send email. The person who runs it can make a link for a new password.',
      },
    ]);
    expect([unknown.status, unknown.body]).toEqual([known.status, known.body]);
    // An early answer, before the account: also its time says nothing.
    expect(h.storage.getUserByEmail).not.toHaveBeenCalled();
    expect(h.storage.createPasswordResetToken).not.toHaveBeenCalled();
  });

  it('answers 10 sign-up requests an hour from one IP address', async () => {
    const app = await makeApp('1');
    const found = await statuses(11, () => register(app, '203.0.113.1'));
    expect(found.slice(0, 10)).not.toContain(429);
    expect(found[10]).toBe(429);
    expect((await register(app, '203.0.113.2')).status).not.toBe(429);
  });
});

describe('the cloud', () => {
  it('keeps its answer without email', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = await makeApp('0', '');
    for (const email of ['a@known.example', 'nobody@example.com']) {
      const { status, body } = await reset(app, '203.0.113.1', email);
      expect([status, body.message]).toEqual([200, DONE]);
    }
    expect(h.storage.createPasswordResetToken).toHaveBeenCalledTimes(1);
  });

  it('sends 3 emails an hour for one address, then the normal answer and nothing else', async () => {
    const app = await makeApp('0');
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const email of ['a@known.example', 'nobody@example.com']) {
      for (let i = 1; i <= 5; i++) {
        // Another letter case is the same address.
        const { status, body } = await reset(
          app,
          `203.0.113.${i}`,
          i % 2 ? email : email.replace(/^./, (c) => c.toUpperCase()),
        );
        expect([status, body]).toEqual([200, { message: DONE }]);
      }
      // After the limit the server does not look for the account.
      expect(h.storage.getUserByEmail).toHaveBeenCalledTimes(3);
      h.storage.getUserByEmail.mockClear();
    }
    expect(h.storage.createPasswordResetToken).toHaveBeenCalledTimes(3);
    vi.setSystemTime(Date.now() + 3_600_001);
    await reset(app, '203.0.113.9', 'a@known.example');
    expect(h.storage.createPasswordResetToken).toHaveBeenCalledTimes(4);
  });

  it('answers 5 reset requests an hour of one visitor, then says why no email comes', async () => {
    const app = await makeApp('0');
    vi.useFakeTimers({ toFake: ['Date'] });
    const answers = [];
    // Known and unknown addresses get the same answer.
    for (const name of ['1@known', '2@known', '3@known', '4@known', '5@known', '6@known', '7@new'])
      answers.push(await reset(app, '203.0.113.1', `${name}.example`));
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 429, 429]);
    for (const { body } of answers.slice(5)) {
      expect(body).toEqual({
        message: 'Too many requests from your network. Try again in 1 hour.',
      });
    }
    expect(h.sendReset).toHaveBeenCalledTimes(5);
    // The refused request did not use the limit of its email address.
    for (let i = 2; i <= 4; i++) await reset(app, `203.0.113.${i}`, '6@known.example');
    expect(h.sendReset).toHaveBeenCalledTimes(8);
    vi.setSystemTime(Date.now() + 3_600_001);
    expect((await reset(app, '203.0.113.1', '1@known.example')).status).toBe(200);
    expect(h.sendReset).toHaveBeenCalledTimes(9);
  });

  it('has no limit of its own for sign-up', async () => {
    const app = await makeApp('0');
    expect(await statuses(12, () => register(app, '203.0.113.1'))).not.toContain(429);
  });
});

describe.each([
  ['the cloud', '0'],
  ['a self-hosted copy', '1'],
])('the reset email of %s', (_name, mode) => {
  it('does not delay the answer, so its time does not show that the account exists', async () => {
    const app = await makeApp(mode);
    h.sendReset.mockImplementation(() => new Promise(() => {}));
    for (const email of ['a@known.example', 'nobody@example.com']) {
      const { status, body } = await reset(app, '203.0.113.1', email);
      expect([status, body]).toEqual([200, { message: DONE }]);
    }
    expect(h.sendReset).toHaveBeenCalledTimes(1);
  });

  it('puts an error of the email service into the log, without the address', async () => {
    const app = await makeApp(mode);
    h.sendReset.mockImplementation(
      async () => new Response('{"message":"cannot send to a@known.example"}', { status: 422 }),
    );
    expect((await reset(app, '203.0.113.1', 'a@known.example')).status).toBe(200);
    const logged = () => vi.mocked(console.error).mock.calls.map((args) => args.map(String).join());
    await vi.waitFor(() =>
      expect(logged()).toContainEqual(expect.stringContaining('Resend API error (422)')),
    );
    expect(logged().join()).not.toContain('known.example');
  });
});
