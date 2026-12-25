import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { DB_TESTS } from '../tests/helpers/aiTrackingDb';
import { createTempDatabase, type TempDatabase } from '../tests/helpers/tempDatabase';

/**
 * Sign-up in a self-hosted copy, with the real routes on a real Postgres. Runs
 * only with WP_DB_TESTS=1. It needs a database without users, so it makes its
 * own on the server of DATABASE_URL and deletes it at the end. The database
 * that DATABASE_URL names is never changed.
 */
const TIMEOUT_MS = 180_000;
const PASSWORD = 'Correct-Horse-9';
const STATE = 's'.repeat(43);

vi.mock('../middleware/authLimiter', () => ({
  authLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
// These tests sign up more often than one address may in an hour.
// authSelfHostLimits.routes.test.ts covers the limits.
vi.mock('../middleware/selfHostLimiters', async (importOriginal) => {
  const pass = (_req: Request, _res: Response, next: NextFunction) => next();
  return { ...(await importOriginal<object>()), registerLimiter: pass, resetLimiter: pass };
});
vi.mock('../turnstile', () => ({
  verifyTurnstileToken: async () => true,
  isTurnstileOn: () => false,
}));
vi.mock('../services/signupAttribution', () => ({
  recordSignup: vi.fn(),
  signupRequest: () => ({}),
}));
// Google is not called: the `code` of the callback names the person. The rest
// is the real verify callback and the real route.
vi.mock('passport-google-oauth20', async () => {
  const passport = (await import('passport')).default;
  class Strategy extends passport.Strategy {
    name = 'google';
    constructor(
      _options: unknown,
      private readonly verify: (...args: unknown[]) => void,
    ) {
      super();
    }
    authenticate(req: Request): void {
      const self = this as unknown as {
        error(err: unknown): void;
        fail(info: unknown): void;
        success(user: unknown, info: unknown): void;
      };
      const name = String(req.query.code);
      const profile = {
        id: `g-${name}`,
        displayName: name,
        emails: [{ value: `${name}@example.com` }],
        _json: { email_verified: true },
      };
      this.verify('', '', profile, (err: unknown, user: unknown, info: unknown) => {
        if (err) return self.error(err);
        return user ? self.success(user, info) : self.fail(info);
      });
    }
  }
  return { Strategy };
});

describe.skipIf(!DB_TESTS)(
  'sign-up of a self-hosted copy on a real database',
  { timeout: TIMEOUT_MS },
  () => {
    let database: TempDatabase;
    let db: typeof import('../db');
    let app: express.Express;

    beforeAll(async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      database = await createTempDatabase(process.env.DATABASE_URL ?? '');
      vi.stubEnv('DATABASE_URL', database.url);
      vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client');
      vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-secret');
      vi.stubEnv('RESEND_API_KEY', '');
      vi.resetModules();
      db = await import('../db');
      await (await import('./migrate')).migrateSelfHost(db.pool);
      const { setupAuth } = await import('../auth');
      app = express();
      app.use(cookieParser());
      app.use(express.json());
      setupAuth(app);
    }, TIMEOUT_MS);

    afterAll(async () => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
      await db?.pool.end().catch(() => {});
      await database?.drop();
    }, TIMEOUT_MS);

    beforeEach(async () => {
      vi.stubEnv('SELF_HOSTED', '1');
      vi.stubEnv('SIGNUP_OPEN', '');
      await db.pool.query('DELETE FROM users');
    });
    afterEach(() => vi.stubEnv('SELF_HOSTED', '0'));

    const people = async (): Promise<{ email: string; role: string }[]> =>
      (await db.pool.query('SELECT email, role FROM users ORDER BY created_at, email')).rows;
    const roles = async () => (await people()).map((p) => p.role).sort();

    const register = (name: string) =>
      request(app)
        .post('/api/auth/register')
        .send({
          username: name,
          email: `${name}@example.com`,
          password: PASSWORD,
          turnstileToken: 'ok',
        });
    const google = (name: string) =>
      request(app)
        .get(`/auth/google/callback?code=${name}&state=${STATE}`)
        .set('Cookie', `g-oauth-state=${STATE}`);

    // Two sign-ins of one person in the same second give the same token, which must be unique.
    const signOutAll = () => db.pool.query('DELETE FROM sessions');

    const CLOSED = {
      code: 'SIGNUP_CLOSED',
      message: 'Sign-up is closed on this server. Ask its owner for access.',
    };

    it('gives 1 admin and 4 refusals for 5 sign-ups at the same time', async () => {
      // More than once: a race can also end well by chance.
      for (let round = 0; round < 5; round++) {
        await db.pool.query('DELETE FROM users');
        const answers = await Promise.all(
          [1, 2, 3, 4, 5].map((i) => register(`person${round}${i}`)),
        );
        expect(answers.map((a) => a.status).sort()).toEqual([200, 403, 403, 403, 403]);
        for (const refused of answers.filter((a) => a.status === 403)) {
          expect(refused.body).toEqual(CLOSED);
          expect(String(refused.headers['set-cookie'])).not.toContain('auth-token');
        }
        expect(await roles()).toEqual(['admin']);
      }
    });

    it('gives 1 admin with Google sign-in in the mix', async () => {
      for (let round = 0; round < 5; round++) {
        await db.pool.query('DELETE FROM users');
        const answers = await Promise.all([
          google(`g${round}1`),
          register(`form${round}1`),
          google(`g${round}2`),
          register(`form${round}2`),
          google(`g${round}3`),
        ]);
        expect(answers.filter((a) => a.status === 403)).toHaveLength(4);
        expect(await roles()).toEqual(['admin']);
      }
    });

    it('makes the admin from Google, who can sign in again, and refuses a second person', async () => {
      const first = await google('owner');
      expect(first.status).toBe(302);
      // The admin of a copy is the person who scans.
      expect(first.headers.location).toBe('/dashboard');
      await signOutAll();
      const again = await google('owner');
      expect(again.headers.location).toBe('/dashboard');
      const other = await google('other');
      expect(other.status).toBe(403);
      expect(other.text).toContain(CLOSED.message);
      expect(await people()).toEqual([{ email: 'owner@example.com', role: 'admin' }]);
    });

    it('lets the admin sign in after sign-up closed, without a check of the email', async () => {
      expect((await register('owner')).status).toBe(200);
      await signOutAll();
      const login = await request(app)
        .post('/api/auth/login')
        .send({ username: 'owner', password: PASSWORD, turnstileToken: 'ok' });
      expect(login.status).toBe(200);
      expect(login.body.user.role).toBe('admin');
    });

    it('does not say that an address exists when sign-up is closed', async () => {
      await register('owner');
      const answer = await register('owner');
      expect(answer.status).toBe(403);
      expect(answer.body).toEqual(CLOSED);
    });

    it('SIGNUP_OPEN=1 makes 1 admin, then normal users', async () => {
      vi.stubEnv('SIGNUP_OPEN', '1');
      const answers = await Promise.all([
        register('one'),
        register('two'),
        google('three'),
        register('four'),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 200, 200, 302]);
      expect(await roles()).toEqual(['admin', 'user', 'user', 'user']);
    });

    it('ignores a row that nobody can sign in with', async () => {
      await db.pool.query(`INSERT INTO users (email, name) VALUES ('system@example.com', 'x')`);
      expect((await register('owner')).status).toBe(200);
      expect((await people()).find((p) => p.email === 'owner@example.com')?.role).toBe('admin');
    });

    it('reports the state for the sign-up page', async () => {
      const { isSignupOpen } = await import('./mode');
      expect(await isSignupOpen()).toBe(true);
      await register('owner');
      expect(await isSignupOpen()).toBe(false);
      vi.stubEnv('SIGNUP_OPEN', '1');
      expect(await isSignupOpen()).toBe(true);
    });

    it('in the cloud makes normal users, also the first one', async () => {
      vi.stubEnv('SELF_HOSTED', '0');
      const answers = await Promise.all([register('one'), register('two'), google('three')]);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 200, 302]);
      expect(await roles()).toEqual(['user', 'user', 'user']);
    });

    it('marks a site as verified when it is added, and as taken for a second user', async () => {
      await register('owner');
      vi.stubEnv('SIGNUP_OPEN', '1');
      await register('second');
      const { rows } = await db.pool.query('SELECT id FROM users ORDER BY role');
      const { ensureDomainForUser } = await import('../services/domainService');
      const add = (userId: string) =>
        ensureDomainForUser({
          userId,
          plan: 'selfhost',
          trialEndsAt: null,
          hostname: 'example.com',
        });
      // Both users and the same user twice, at the same time.
      const results = await Promise.all([
        add(rows[0].id),
        add(rows[1].id),
        add(rows[0].id),
        add(rows[1].id),
      ]);
      expect(results.filter((r) => r.ok && r.created)).toHaveLength(1);
      expect(results.filter((r) => !r.ok)).toEqual([
        { ok: false, reason: 'verified_elsewhere' },
        { ok: false, reason: 'verified_elsewhere' },
      ]);
      const sites = await db.pool.query(
        'SELECT verification_status, verification_method, verified_at FROM domains',
      );
      expect(sites.rows).toEqual([
        {
          verification_status: 'verified',
          verification_method: null,
          verified_at: expect.any(Date),
        },
      ]);
    });

    it('resets a password with the link of the CLI, once, and ends the sessions', async () => {
      const agent = request.agent(app);
      const signUp = await agent.post('/api/auth/register').send({
        username: 'owner',
        email: 'owner@example.com',
        password: PASSWORD,
        turnstileToken: 'ok',
      });
      expect(signUp.status).toBe(200);
      vi.stubEnv('APP_BASE_URL', 'https://genready.example.com/');
      const { resetPassword } = await import('./resetPassword');
      const older = await resetPassword('owner@example.com');
      const link = await resetPassword(' Owner@Example.com ');
      const url = new URL(link);
      expect(url.origin + url.pathname).toBe('https://genready.example.com/reset-password');

      const { rows } = await db.pool.query(
        `SELECT extract(epoch FROM expires_at - now()) AS seconds FROM password_reset_tokens WHERE token = $1`,
        [url.searchParams.get('token')],
      );
      expect(Number(rows[0].seconds)).toBeGreaterThan(3500);
      // 1 hour. The clock of the database can be a little behind the one of this process.
      expect(Number(rows[0].seconds)).toBeLessThan(3605);

      const use = (from: string, password: string) =>
        request(app)
          .post('/api/auth/reset-password')
          .send({
            token: new URL(from).searchParams.get('token'),
            password,
            turnstileToken: 'ok',
          });
      // A new link ends the one before it.
      expect((await use(older, 'Other-Horse-10')).status).toBe(400);
      expect((await use(link, 'Other-Horse-10')).status).toBe(200);
      expect((await use(link, 'Third-Horse-11')).status).toBe(400);
      expect((await agent.get('/api/auth/user')).body).toBeNull();
      const login = await request(app)
        .post('/api/auth/login')
        .send({ username: 'owner', password: 'Other-Horse-10', turnstileToken: 'ok' });
      expect(login.status).toBe(200);

      const expired = await resetPassword('owner@example.com');
      await db.pool.query(`UPDATE password_reset_tokens SET expires_at = now() - interval '1 s'`);
      expect((await use(expired, 'Third-Horse-11')).status).toBe(400);
    });

    it('keeps the admin account from a Google account with the same email', async () => {
      await register('owner');
      const { rows: before } = await db.pool.query('SELECT * FROM users');
      const { rows: sessions } = await db.pool.query('SELECT token FROM sessions');
      for (const signupOpen of ['', '1']) {
        vi.stubEnv('SIGNUP_OPEN', signupOpen);
        const answer = await google('owner');
        expect(answer.status).toBe(403);
        expect(answer.text).toContain('Sign in with your password.');
        expect(String(answer.headers['set-cookie'])).not.toContain('auth-token');
      }
      // Another letter case is the same mailbox.
      await db.pool.query(`UPDATE users SET email = 'Owner@Example.com'`);
      expect((await google('owner')).text).toContain('Sign in with your password.');
      await db.pool.query(`UPDATE users SET email = 'owner@example.com'`);
      expect((await db.pool.query('SELECT * FROM users')).rows).toEqual(before);
      expect((await db.pool.query('SELECT token FROM sessions')).rows).toEqual(sessions);
    });

    it('in the cloud still links the Google account to an admin account', async () => {
      vi.stubEnv('SELF_HOSTED', '0');
      await register('owner');
      await db.pool.query(`UPDATE users SET role = 'admin'`);
      expect((await google('owner')).status).toBe(302);
      const { rows } = await db.pool.query('SELECT role, google_id, password FROM users');
      expect(rows).toEqual([{ role: 'admin', google_id: 'g-owner', password: null }]);
    });

    describe('a password reset of an account with Google', () => {
      const credentials = async () =>
        (await db.pool.query('SELECT google_id, password IS NOT NULL AS password FROM users')).rows;
      const reset = async () => {
        const { resetPassword } = await import('./resetPassword');
        const link = new URL(await resetPassword('owner@example.com'));
        const use = () =>
          request(app)
            .post('/api/auth/reset-password')
            .send({
              token: link.searchParams.get('token'),
              password: 'Other-Horse-10',
              turnstileToken: 'ok',
            });
        return use;
      };

      it('removes Google with the new password, not with the link of the CLI', async () => {
        const { isSignupOpen } = await import('./mode');
        await google('owner');
        await signOutAll();
        const use = await reset();
        // Without a password and without Google, the next stranger would be the first person.
        expect(await credentials()).toEqual([{ google_id: 'g-owner', password: false }]);
        expect(await isSignupOpen()).toBe(false);

        expect((await use()).status).toBe(200);
        expect(await credentials()).toEqual([{ google_id: null, password: true }]);
        expect(await isSignupOpen()).toBe(false);
        // Whoever has that Google account is out.
        const again = await google('owner');
        expect(again.status).toBe(403);
        expect(again.text).toContain('Sign in with your password.');
      });

      it('in the cloud keeps Google', async () => {
        vi.stubEnv('SELF_HOSTED', '0');
        await google('owner');
        expect((await (await reset())()).status).toBe(200);
        expect(await credentials()).toEqual([{ google_id: 'g-owner', password: true }]);
      });
    });

    it('after a failed insert the lock is free, and the next person can be the first', async () => {
      const { insertSelfHostUser } = await import('./signup');
      await db.pool.query(`INSERT INTO users (email, name) VALUES ('taken@example.com', 'x')`);
      const values = { email: 'taken@example.com', name: 'x', password: 'hash' };
      // Twice at the same time: the second one waits for the lock of the first one.
      const failed = await Promise.allSettled([
        insertSelfHostUser(db.db, values),
        insertSelfHostUser(db.db, values),
      ]);
      expect(
        failed.map((r) => r.status === 'rejected' && (r.reason.cause ?? r.reason).code),
      ).toEqual(['23505', '23505']);
      const locks = await db.pool.query(
        `SELECT count(*)::int AS held FROM pg_locks WHERE locktype = 'advisory'
         AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      );
      expect(locks.rows).toEqual([{ held: 0 }]);
      expect((await register('owner')).status).toBe(200);
      expect((await people()).find((p) => p.email === 'owner@example.com')?.role).toBe('admin');
    });
  },
);

describe.skipIf(!DB_TESTS)('insertSelfHostUser', { timeout: TIMEOUT_MS }, () => {
  // With this level, a transaction that waited for the lock does not see the user of the one before.
  it('gives 1 admin also when the server has a stricter isolation level', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const database = await createTempDatabase(process.env.DATABASE_URL ?? '');
    let strict: typeof import('../db') | undefined;
    try {
      await database.set(`default_transaction_isolation = 'serializable'`);
      vi.stubEnv('DATABASE_URL', database.url);
      vi.stubEnv('SELF_HOSTED', '1');
      vi.resetModules();
      const { db, pool } = (strict = await import('../db'));
      await (await import('./migrate')).migrateSelfHost(pool);
      const { rows } = await pool.query('SHOW transaction_isolation');
      expect(rows).toEqual([{ transaction_isolation: 'serializable' }]);

      const { insertSelfHostUser } = await import('./signup');
      const people = [1, 2, 3, 4, 5].map((i) => ({
        email: `strict${i}@example.com`,
        name: 'strict',
        password: 'hash',
      }));
      // Opens 5 connections first, or the first sign-up is done before the others begin.
      await Promise.all(people.map(() => pool.query('SELECT pg_sleep(0.3)')));
      const results = await Promise.allSettled(people.map((p) => insertSelfHostUser(db, p)));
      expect(
        results.map((r) => (r.status === 'rejected' ? r.reason.name : r.value.role)).sort(),
      ).toEqual([...Array(4).fill('SignupClosedError'), 'admin']);
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
      await strict?.pool.end();
      await database.drop();
    }
  });
});
