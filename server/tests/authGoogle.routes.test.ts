import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { GOOGLE_SESSION_COOKIE, postLoginPath } from '@shared/post-login';
import { MARKETING_CONSENT_TEXT } from '@shared/marketingConsent';
import { SignupClosedError } from '../selfHost/signup';

const h = vi.hoisted(() => ({
  profile: null as any,
  authOptions: [] as any[],
  storage: {
    getUserByGoogleId: vi.fn(),
    getUserByEmail: vi.fn(),
    updateUser: vi.fn(),
    createUser: vi.fn(),
    createSession: vi.fn(),
    deleteSessionsByUserId: vi.fn(),
    invalidatePasswordResetTokensForUser: vi.fn(),
    revokeApiCredentialsForUser: vi.fn(),
    transferSessionReportsToUser: vi.fn(),
  },
  claimWithGoogle: vi.fn(),
  findUnclaimedByEmail: vi.fn(),
  findUserByEmailAnyCase: vi.fn(),
  recordSignup: vi.fn(),
}));
vi.mock('../services/signupAttribution', () => ({
  recordSignup: h.recordSignup,
  signupRequest: (req: any) => ({ ipAddress: '203.0.113.9', userAgent: req.get('user-agent') }),
}));

vi.mock('../middleware/authLimiter', () => ({
  authLimiter: (_q: Request, _s: Response, n: NextFunction) => n(),
}));
vi.mock('../storage', () => ({ storage: h.storage }));
vi.mock('../turnstile', () => ({ isTurnstileOn: () => true, verifyTurnstileToken: vi.fn() }));
vi.mock('../repositories/userClaims', () => ({
  claimWithGoogle: h.claimWithGoogle,
  findUnclaimedByEmail: h.findUnclaimedByEmail,
  findUserByEmailAnyCase: h.findUserByEmailAnyCase,
  setPasswordAndClaim: vi.fn(),
}));
// Google is not called: this strategy hands the test's profile to the real
// verify callback, the way passport-oauth2 does after the token exchange.
vi.mock('passport-google-oauth20', async () => {
  const passport = (await import('passport')).default;
  class Strategy extends passport.Strategy {
    name = 'google';
    private readonly verify: (...args: any[]) => void;
    constructor(_options: unknown, verify: (...args: any[]) => void) {
      super();
      this.verify = verify;
    }
    authenticate(_req: unknown, options: unknown): void {
      h.authOptions.push(options);
      const self = this as any;
      if (h.profile === 'denied') return self.fail({ message: 'access_denied' });
      this.verify('access', 'refresh', h.profile, (err: unknown, user: unknown, info: unknown) => {
        if (err) return self.error(err);
        if (!user) return self.fail(info);
        return self.success(user, info);
      });
    }
  }
  return { Strategy };
});

const unclaimed = {
  id: 'u-wp',
  email: 'owner@example.com',
  name: 'owner',
  role: 'user',
  createdVia: 'wordpress',
  claimedAt: null,
  password: null,
  googleId: null,
  avatar: null,
};
const profile = (json?: Record<string, unknown>) => ({
  id: 'g-123',
  displayName: 'Owner',
  emails: [{ value: 'owner@example.com' }],
  photos: [{ value: 'https://lh3.googleusercontent.com/a.png' }],
  _json: json,
});

const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));

async function makeApp() {
  const { setupAuth } = await import('../auth');
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  setupAuth(app);
  return app;
}
// A callback from the browser that started the sign-in: the state matches its cookie.
const STATE = 's'.repeat(43);
const callback = async () =>
  request(await makeApp())
    .get(`/auth/google/callback?code=x&state=${STATE}`)
    .set('Cookie', `g-oauth-state=${STATE}`);
const authCookie = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).some((c) => c.startsWith('auth-token='));

beforeEach(() => {
  vi.clearAllMocks();
  h.authOptions = [];
  vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-secret');
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('MAIL_FROM', 'hello@genready.ai');
  vi.stubGlobal('fetch', fetchSpy);
  h.storage.getUserByGoogleId.mockResolvedValue(undefined);
  h.storage.getUserByEmail.mockResolvedValue(unclaimed);
  h.storage.createSession.mockResolvedValue(undefined);
  h.findUnclaimedByEmail.mockResolvedValue(undefined);
  h.findUserByEmailAnyCase.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the way back after Google', () => {
  // It travels in a cookie: with its hash, and never to another site.
  it.each([
    ['/clients#client-1', '/clients#client-1'],
    ['//evil.com#client-1', '/dashboard'],
    ['/\\evil.com#client-1', '/dashboard'],
  ])('%s opens %s', async (returnTo, target) => {
    h.profile = profile({ email_verified: true });
    h.claimWithGoogle.mockResolvedValue({ ...unclaimed, googleId: 'g-123', claimedAt: new Date() });
    const app = await makeApp();
    const start = await request(app).get(`/auth/google?returnTo=${encodeURIComponent(returnTo)}`);
    const cookies = ([] as string[])
      .concat(start.headers['set-cookie'])
      .map((c) => c.split(';')[0]);
    const state = cookies.find((c) => c.startsWith('g-oauth-state='))!.split('=')[1];
    const res = await request(app)
      .get(`/auth/google/callback?code=x&state=${state}`)
      .set('Cookie', cookies.join('; '));
    expect(res.headers.location).toBe(target);
  });
});

describe('scans from before the sign-in with Google', () => {
  const SESSION = 'a1'.repeat(32);
  const signIn = async (session: string) => {
    h.profile = profile({ email_verified: true });
    h.claimWithGoogle.mockResolvedValue({ ...unclaimed, googleId: 'g-123', claimedAt: new Date() });
    return request(await makeApp())
      .get(`/auth/google/callback?code=x&state=${STATE}`)
      .set('Cookie', `g-oauth-state=${STATE}; ${GOOGLE_SESSION_COOKIE}=${session}`);
  };
  const cleared = (res: request.Response) =>
    ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .some((c) => c.startsWith(`${GOOGLE_SESSION_COOKIE}=;`) && c.includes('Path=/auth/google'));

  it('moves the scans of this browser to the account, and forgets the cookie', async () => {
    h.storage.transferSessionReportsToUser.mockResolvedValue(2);
    const res = await signIn(SESSION);
    expect(h.storage.transferSessionReportsToUser).toHaveBeenCalledWith(SESSION, 'u-wp');
    expect(res.headers.location).toBe('/dashboard');
    expect(cleared(res)).toBe(true);
  });

  it('signs in when the move fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.storage.transferSessionReportsToUser.mockRejectedValue(new Error('db down'));
    const res = await signIn(SESSION);
    expect(res.headers.location).toBe('/dashboard');
    expect(authCookie(res)).toBe(true);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it.each(['', 'short', `${'a1'.repeat(32)}x`, 'Z'.repeat(64)])(
    'ignores the value "%s"',
    async (v) => {
      expect((await signIn(v)).headers.location).toBe('/dashboard');
      expect(h.storage.transferSessionReportsToUser).not.toHaveBeenCalled();
    },
  );

  it('moves nothing when the callback is refused', async () => {
    const res = await request(await makeApp())
      .get('/auth/google/callback?code=x&state=wrong')
      .set('Cookie', `g-oauth-state=${STATE}; ${GOOGLE_SESSION_COOKIE}=${SESSION}`);
    expect(res.headers.location).toBe('/auth/login');
    expect(h.storage.transferSessionReportsToUser).not.toHaveBeenCalled();
    expect(cleared(res)).toBe(true);
  });
});

describe('Google sign-in for an account the plugin made', () => {
  it('claims it when Google says the email is verified, signs in, and sends no welcome email', async () => {
    h.profile = profile({ email_verified: true });
    h.claimWithGoogle.mockResolvedValue({ ...unclaimed, googleId: 'g-123', claimedAt: new Date() });
    const res = await callback();
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(postLoginPath({ role: 'user' }));
    expect(authCookie(res)).toBe(true);
    expect(h.claimWithGoogle).toHaveBeenCalledWith(
      'u-wp',
      'g-123',
      'https://lh3.googleusercontent.com/a.png',
    );
    expect(h.storage.updateUser).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['false', { email_verified: false }],
    ['missing', {}],
    ['a string', { email_verified: 'true' }],
    ['no _json', undefined],
  ])('sends the person to set a password when email_verified is %s', async (_name, json) => {
    h.profile = profile(json as Record<string, unknown> | undefined);
    const res = await callback();
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/auth/login?error=set_password');
    expect(authCookie(res)).toBe(false);
    expect(h.claimWithGoogle).not.toHaveBeenCalled();
    expect(h.storage.updateUser).not.toHaveBeenCalled();
    expect(h.storage.createSession).not.toHaveBeenCalled();
  });

  it('claims it when the Google email differs only in letter case', async () => {
    h.profile = { ...profile({ email_verified: true }), emails: [{ value: 'Owner@Example.com' }] };
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.findUnclaimedByEmail.mockResolvedValue(unclaimed);
    h.claimWithGoogle.mockResolvedValue({ ...unclaimed, googleId: 'g-123', claimedAt: new Date() });
    const res = await callback();
    expect(h.findUnclaimedByEmail).toHaveBeenCalledWith('Owner@Example.com');
    expect(h.claimWithGoogle).toHaveBeenCalledWith(
      'u-wp',
      'g-123',
      'https://lh3.googleusercontent.com/a.png',
    );
    expect(h.storage.createUser).not.toHaveBeenCalled();
    expect(authCookie(res)).toBe(true);
  });

  it('sends the person to set a password when the letter case differs and the email is not verified', async () => {
    h.profile = { ...profile({ email_verified: false }), emails: [{ value: 'Owner@Example.com' }] };
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.findUnclaimedByEmail.mockResolvedValue(unclaimed);
    const res = await callback();
    expect(res.headers.location).toBe('/auth/login?error=set_password');
    expect(h.claimWithGoogle).not.toHaveBeenCalled();
    expect(h.storage.createUser).not.toHaveBeenCalled();
    expect(authCookie(res)).toBe(false);
  });

  it('goes to the error page when the claim finds no row', async () => {
    h.profile = profile({ email_verified: true });
    h.claimWithGoogle.mockResolvedValue(null);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await callback();
    expect(res.headers.location).toBe('/?error=auth_failed');
    expect(authCookie(res)).toBe(false);
    error.mockRestore();
  });
});

// Security audit run-1: password sign-up does not verify the email, so the
// account Google links to by email may have been made by someone else
// (pre-hijack). Linking must end every way in that person could have kept.
describe('Google sign-in that links an existing account by email', () => {
  const preMade = { ...unclaimed, createdVia: null, password: 'attacker-hash' };

  beforeEach(() => {
    h.profile = profile({ email_verified: true });
    h.storage.getUserByEmail.mockResolvedValue(preMade);
    h.storage.updateUser.mockResolvedValue({ ...preMade, password: null, googleId: 'g-123' });
  });

  it('removes the password that was set before the link', async () => {
    await callback();
    expect(h.storage.updateUser).toHaveBeenCalledWith(
      'u-wp',
      expect.objectContaining({ googleId: 'g-123', password: null }),
    );
  });

  it('clears the marketing consent the account maker may have recorded', async () => {
    await callback();
    expect(h.storage.updateUser).toHaveBeenCalledWith('u-wp', {
      googleId: 'g-123',
      password: null,
      marketingConsentAt: null,
      marketingConsentText: null,
    });
  });

  it('ends the sessions and reset links that existed before the link', async () => {
    const res = await callback();
    expect(h.storage.deleteSessionsByUserId).toHaveBeenCalledWith('u-wp');
    expect(h.storage.invalidatePasswordResetTokensForUser).toHaveBeenCalledWith('u-wp');
    // The new Google session is made after the old ones are gone.
    const deletedAt = h.storage.deleteSessionsByUserId.mock.invocationCallOrder[0];
    const createdAt = h.storage.createSession.mock.invocationCallOrder[0];
    expect(deletedAt).toBeLessThan(createdAt);
    expect(authCookie(res)).toBe(true);
  });

  it('revokes the API keys and OAuth (MCP) tokens made before the link', async () => {
    await callback();
    expect(h.storage.revokeApiCredentialsForUser).toHaveBeenCalledWith('u-wp');
  });

  it('changes nothing for an account already linked by Google ID', async () => {
    h.storage.getUserByGoogleId.mockResolvedValue({ ...preMade, googleId: 'g-123' });
    await callback();
    expect(h.storage.updateUser).not.toHaveBeenCalled();
    expect(h.storage.deleteSessionsByUserId).not.toHaveBeenCalled();
    expect(h.storage.revokeApiCredentialsForUser).not.toHaveBeenCalled();
  });
});

describe('Google sign-in, unchanged paths', () => {
  it('links an ordinary account by email, as before', async () => {
    h.profile = profile({ email_verified: true });
    h.storage.getUserByEmail.mockResolvedValue({ ...unclaimed, createdVia: null });
    h.storage.updateUser.mockResolvedValue({ ...unclaimed, createdVia: null, googleId: 'g-123' });
    const res = await callback();
    expect(h.storage.updateUser).toHaveBeenCalledWith('u-wp', {
      googleId: 'g-123',
      password: null,
      marketingConsentAt: null,
      marketingConsentText: null,
    });
    expect(authCookie(res)).toBe(true);
  });

  it.each([
    ['false', { email_verified: false }],
    ['missing', {}],
    ['no _json', undefined],
  ])('does not link an existing admin account when email_verified is %s', async (_name, json) => {
    h.profile = profile(json as Record<string, unknown> | undefined);
    h.storage.getUserByEmail.mockResolvedValue({
      ...unclaimed,
      role: 'admin',
      createdVia: null,
      password: 'hash',
    });
    const res = await callback();
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/auth/login');
    expect(h.storage.updateUser).not.toHaveBeenCalled();
    expect(h.storage.createSession).not.toHaveBeenCalled();
    expect(authCookie(res)).toBe(false);
  });

  it('links an existing admin account when Google says the email is verified', async () => {
    h.profile = profile({ email_verified: true });
    const admin = { ...unclaimed, role: 'admin', createdVia: null, password: 'hash' };
    h.storage.getUserByEmail.mockResolvedValue(admin);
    h.storage.updateUser.mockResolvedValue({ ...admin, googleId: 'g-123' });
    const res = await callback();
    expect(h.storage.updateUser).toHaveBeenCalledWith('u-wp', {
      googleId: 'g-123',
      password: null,
      marketingConsentAt: null,
      marketingConsentText: null,
    });
    expect(authCookie(res)).toBe(true);
  });

  it('signs in an account already linked by Google ID, whatever email_verified says', async () => {
    h.profile = profile({ email_verified: false });
    h.storage.getUserByGoogleId.mockResolvedValue({
      ...unclaimed,
      createdVia: null,
      googleId: 'g-123',
    });
    const res = await callback();
    expect(h.storage.getUserByEmail).not.toHaveBeenCalled();
    expect(h.storage.updateUser).not.toHaveBeenCalled();
    expect(authCookie(res)).toBe(true);
  });

  it('sends a welcome email to a new Google user', async () => {
    h.profile = profile({ email_verified: true });
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.storage.createUser.mockResolvedValue({ ...unclaimed, id: 'u-new', createdVia: null });
    await callback();
    expect(fetchSpy).toHaveBeenCalledWith('https://api.resend.com/emails', expect.anything());
  });

  it('records the signup of a new Google user with the visitor address', async () => {
    h.profile = profile({ email_verified: true });
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.storage.createUser.mockResolvedValue({ ...unclaimed, id: 'u-new', createdVia: null });
    await request(await makeApp())
      .get(`/auth/google/callback?code=x&state=${STATE}`)
      .set('Cookie', `g-oauth-state=${STATE}`)
      .set('User-Agent', 'Firefox');
    expect(h.recordSignup).toHaveBeenCalledWith({
      userId: 'u-new',
      method: 'google',
      ipAddress: '203.0.113.9',
      userAgent: 'Firefox',
    });
  });

  it('records no signup when an existing account signs in with Google', async () => {
    h.profile = profile({ email_verified: true });
    h.storage.getUserByGoogleId.mockResolvedValue({
      ...unclaimed,
      googleId: 'g-123',
      createdVia: null,
    });
    await callback();
    expect(h.recordSignup).not.toHaveBeenCalled();
  });

  it('goes back to the sign-in page after a cancelled consent', async () => {
    h.profile = 'denied';
    const res = await callback();
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/auth/login');
  });
});

// The admin account of a self-hosted copy is the whole server, and nobody ever
// checked that its email belongs to the person who typed it.
describe('Google sign-in in a self-hosted copy', () => {
  const admin = { ...unclaimed, role: 'admin', createdVia: null, password: 'hash' };

  beforeEach(() => {
    vi.stubEnv('SELF_HOSTED', '1');
    h.profile = profile({ email_verified: true });
  });

  const expectNoChange = (res: request.Response) => {
    expect(authCookie(res)).toBe(false);
    for (const change of [
      h.storage.updateUser,
      h.storage.createUser,
      h.storage.createSession,
      h.storage.deleteSessionsByUserId,
      h.storage.invalidatePasswordResetTokensForUser,
      h.storage.revokeApiCredentialsForUser,
      h.claimWithGoogle,
    ]) {
      expect(change).not.toHaveBeenCalled();
    }
  };

  it.each([
    ['an admin with a password', admin],
    ['an admin without a password', { ...admin, password: null }],
    ['another role', { ...admin, role: 'editor' }],
    ['an admin that the plugin made', { ...admin, createdVia: 'wordpress', password: null }],
  ])('never links %s by email', async (_name, account) => {
    h.storage.getUserByEmail.mockResolvedValue(account);
    const res = await callback();
    expect(res.status).toBe(403);
    expect(res.type).toBe('text/html');
    expect(res.text).toContain('Sign in with your password.');
    expect(res.text).toContain('href="/auth/login"');
    expectNoChange(res);
  });

  it('never links an admin whose email differs only in letter case', async () => {
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.findUserByEmailAnyCase.mockResolvedValue({ ...admin, email: 'OWNER@example.com' });
    const res = await callback();
    expect(h.findUserByEmailAnyCase).toHaveBeenCalledWith('owner@example.com');
    expect(res.status).toBe(403);
    expect(res.text).toContain('Sign in with your password.');
    expectNoChange(res);
  });

  it.each(['admin', 'user'])(
    'does not link a %s in another letter case when the email is not verified',
    async (role) => {
      h.profile = profile({ email_verified: false });
      h.storage.getUserByEmail.mockResolvedValue(undefined);
      h.findUserByEmailAnyCase.mockResolvedValue({ ...admin, role });
      const res = await callback();
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/auth/login');
      expectNoChange(res);
    },
  );

  it('signs in an admin that Google made, by the Google ID', async () => {
    h.storage.getUserByGoogleId.mockResolvedValue({ ...admin, password: null, googleId: 'g-123' });
    const res = await callback();
    expect(res.status).toBe(302);
    expect(authCookie(res)).toBe(true);
    expect(h.storage.updateUser).not.toHaveBeenCalled();
  });

  it('still links a normal user, in any letter case', async () => {
    const user = { ...admin, role: 'user' };
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.findUserByEmailAnyCase.mockResolvedValue(user);
    h.storage.updateUser.mockResolvedValue({ ...user, password: null, googleId: 'g-123' });
    const res = await callback();
    expect(h.storage.updateUser).toHaveBeenCalledWith(
      'u-wp',
      expect.objectContaining({ googleId: 'g-123', password: null }),
    );
    expect(authCookie(res)).toBe(true);
  });

  it('shows a page to a new person when sign-up is closed', async () => {
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.storage.createUser.mockRejectedValue(new SignupClosedError());
    const res = await callback();
    expect(res.status).toBe(403);
    expect(res.type).toBe('text/html');
    expect(res.text).toContain('Sign-up is closed on this server. Ask its owner for access.');
    expect(authCookie(res)).toBe(false);
  });

  it('in the cloud does not look for the email in another letter case', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.findUserByEmailAnyCase.mockResolvedValue(admin);
    h.storage.createUser.mockResolvedValue({ ...unclaimed, id: 'u-new', createdVia: null });
    const res = await callback();
    expect(h.findUserByEmailAnyCase).not.toHaveBeenCalled();
    expect(h.storage.createUser).toHaveBeenCalled();
    expect(authCookie(res)).toBe(true);
  });
});

// Security audit run-2: without a state bound to the browser, a callback link
// made by an attacker signs the victim into the attacker's account.
describe('Google sign-in state (login CSRF)', () => {
  const stateCookie = (res: request.Response) =>
    ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('g-oauth-state='));

  it('sets an httpOnly state cookie and sends the same state to Google', async () => {
    h.profile = 'denied';
    const res = await request(await makeApp()).get('/auth/google');
    const cookie = stateCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    const value = cookie!.split(';')[0].split('=')[1];
    expect(value.length).toBeGreaterThanOrEqual(43);
    expect(h.authOptions[0]).toMatchObject({ state: value });
  });

  it('sends a new state on each start', async () => {
    h.profile = 'denied';
    const app = await makeApp();
    await request(app).get('/auth/google');
    await request(app).get('/auth/google');
    expect(h.authOptions[0].state).not.toBe(h.authOptions[1].state);
  });

  it.each([
    ['no state and no cookie', '/auth/google/callback?code=x', undefined],
    ['a state but no cookie', `/auth/google/callback?code=x&state=${STATE}`, undefined],
    ['a cookie but no state', '/auth/google/callback?code=x', `g-oauth-state=${STATE}`],
    [
      'a state that does not match the cookie',
      `/auth/google/callback?code=x&state=${'t'.repeat(43)}`,
      `g-oauth-state=${STATE}`,
    ],
  ])('refuses a callback with %s and creates no session', async (_name, url, cookie) => {
    h.profile = profile({ email_verified: true });
    let req = request(await makeApp()).get(url);
    if (cookie) req = req.set('Cookie', cookie);
    const res = await req;
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/auth/login');
    expect(authCookie(res)).toBe(false);
    expect(h.storage.createSession).not.toHaveBeenCalled();
    expect(h.authOptions).toHaveLength(0);
  });

  it('clears the state cookie after a matching callback, so it works once', async () => {
    h.profile = profile({ email_verified: true });
    h.storage.getUserByGoogleId.mockResolvedValue({
      ...unclaimed,
      googleId: 'g-123',
      claimedAt: new Date(),
      createdVia: null,
    });
    const res = await callback();
    expect(authCookie(res)).toBe(true);
    expect(stateCookie(res)).toMatch(/g-oauth-state=;/);
  });
});

// Marketing consent (GDPR). The box on the sign-in page sends marketing=1 to
// the start route, which keeps it in a cookie for the callback. Only a new
// account takes consent from it: a sign-in of an existing account changes nothing.
describe('Google sign-in and marketing consent', () => {
  const setCookies = (res: request.Response) =>
    ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const marketingCookie = (res: request.Response) =>
    setCookies(res).find((c) => c.startsWith('g-marketing='));
  const callbackWith = async (cookie?: string) =>
    request(await makeApp())
      .get(`/auth/google/callback?code=x&state=${STATE}`)
      .set('Cookie', [`g-oauth-state=${STATE}`, ...(cookie ? [cookie] : [])]);
  const newUserSetup = () => {
    h.profile = profile({ email_verified: true });
    h.storage.getUserByEmail.mockResolvedValue(undefined);
    h.storage.createUser.mockResolvedValue({ ...unclaimed, id: 'u-new', createdVia: null });
    h.storage.updateUser.mockResolvedValue({ ...unclaimed, id: 'u-new' });
  };

  describe('start route', () => {
    beforeEach(() => {
      h.profile = 'denied';
    });

    it('keeps the choice in a short-lived httpOnly cookie when marketing=1', async () => {
      const res = await request(await makeApp()).get('/auth/google?marketing=1');
      const cookie = marketingCookie(res);
      expect(cookie).toMatch(/^g-marketing=1;/);
      expect(cookie).toMatch(/Path=\/auth\/google/);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Lax/);
      expect(cookie).toMatch(/Max-Age=600/);
    });

    it.each(['/auth/google', '/auth/google?marketing=0', '/auth/google?marketing=true'])(
      'clears the cookie for %s',
      async (url) => {
        const res = await request(await makeApp()).get(url);
        expect(marketingCookie(res)).toMatch(/^g-marketing=;/);
      },
    );
  });

  it('stores consent for a new user when the cookie is 1', async () => {
    newUserSetup();
    const res = await callbackWith('g-marketing=1');
    expect(authCookie(res)).toBe(true);
    expect(h.storage.updateUser).toHaveBeenCalledTimes(1);
    const [id, patch] = h.storage.updateUser.mock.calls[0];
    expect(id).toBe('u-new');
    expect(patch.marketingConsentAt).toBeInstanceOf(Date);
    expect(patch.marketingConsentText).toBe(MARKETING_CONSENT_TEXT);
    expect(marketingCookie(res)).toMatch(/^g-marketing=;/);
  });

  it.each([
    ['no cookie', undefined],
    ['cookie 0', 'g-marketing=0'],
    ['cookie yes', 'g-marketing=yes'],
  ])('stores no consent for a new user with %s', async (_n, cookie) => {
    newUserSetup();
    const res = await callbackWith(cookie);
    expect(authCookie(res)).toBe(true);
    expect(h.storage.updateUser).not.toHaveBeenCalled();
    expect(marketingCookie(res)).toMatch(/^g-marketing=;/);
  });

  it('does not change consent of an existing user linked by Google ID, and clears the cookie', async () => {
    h.profile = profile({ email_verified: true });
    h.storage.getUserByGoogleId.mockResolvedValue({
      ...unclaimed,
      googleId: 'g-123',
      createdVia: null,
    });
    const res = await callbackWith('g-marketing=1');
    expect(authCookie(res)).toBe(true);
    expect(h.storage.updateUser).not.toHaveBeenCalled();
    expect(marketingCookie(res)).toMatch(/^g-marketing=;/);
  });

  it('does not set consent when Google links an existing account by email', async () => {
    h.profile = profile({ email_verified: true });
    const preMade = { ...unclaimed, createdVia: null, password: 'hash' };
    h.storage.getUserByEmail.mockResolvedValue(preMade);
    h.storage.updateUser.mockResolvedValue({ ...preMade, password: null, googleId: 'g-123' });
    const res = await callbackWith('g-marketing=1');
    expect(authCookie(res)).toBe(true);
    for (const [, patch] of h.storage.updateUser.mock.calls) {
      // The takeover clears consent; the cookie never sets it.
      expect(patch.marketingConsentAt ?? null).toBeNull();
      expect(patch.marketingConsentText ?? null).toBeNull();
    }
    expect(marketingCookie(res)).toMatch(/^g-marketing=;/);
  });

  it('clears the cookie when the state does not match', async () => {
    const res = await request(await makeApp())
      .get('/auth/google/callback?code=x&state=wrong')
      .set('Cookie', [`g-oauth-state=${STATE}`, 'g-marketing=1']);
    expect(res.headers.location).toBe('/auth/login');
    expect(h.storage.updateUser).not.toHaveBeenCalled();
    expect(marketingCookie(res)).toMatch(/^g-marketing=;/);
  });
});
