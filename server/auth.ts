import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import type { Express, Request, Response, NextFunction } from 'express';
import { storage } from './storage';
import type { User, RegisterUser, LoginUser } from '@shared/schemas/auth';
import {
  registerUserSchema,
  loginUserSchema,
  normalizeUsername,
  requestPasswordResetSchema,
  resetPasswordSchema,
} from '@shared/schemas/auth';
import { authLimiter } from './middleware/authLimiter';
import { mayAddressReset, mayVisitorReset } from './middleware/cloudResetLimit';
import {
  VISITOR_LIMIT_MESSAGE,
  mayEmailReset,
  registerLimiter,
  resetLimiter,
} from './middleware/selfHostLimiters';
import { isTurnstileOn, verifyTurnstileToken } from './turnstile';
import {
  LoginLockout,
  lockoutKey,
  lockedOutMessage,
  attemptsLeftWarning,
} from './middleware/loginLockout';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { z } from 'zod';
import { scrubClientErrorText } from '@shared/clientErrors';
import { GOOGLE_SESSION_COOKIE, postLoginPath } from '@shared/post-login';
import { getAppBaseUrl } from './utils/appBaseUrl';
import { isEmailConfigured } from './utils/emailConfigured';
import { ownAddress, secureCookies } from './utils/ownAddress';
import { isSelfHosted } from './selfHost/mode';
import { SET_PASSWORD_FIRST_MESSAGE } from '@shared/wpOnboarding';
import { isUnclaimed } from './services/wpOnboarding/unclaimed';
import { findUserByEmailAnyCase, setPasswordAndClaim } from './repositories/userClaims';
import { resolveGoogleSignIn } from './services/googleSignIn';
import { recordSignup, signupRequest } from './services/signupAttribution';
import { marketingConsentColumns, withMarketingConsentFlag } from '@shared/marketingConsent';
import {
  accountView,
  attachAccount,
  readsSharedReport,
  startMembershipRead,
  type Account,
} from './ee/account';
import { brandFields } from './utils/pdfBranding';
import { refusedGoogle, refusedSignup, refuseSignup, SignupClosedError } from './selfHost/signup';

const INVALID_LOGIN_MESSAGE = 'Invalid email/username or password';

const registerLimits = [authLimiter, registerLimiter];
const resetLimits = [authLimiter, resetLimiter];

const NO_EMAIL_MESSAGE =
  'This server cannot send email. The person who runs it can make a link for a new password.';
const PASSWORD_RESET_SUCCESS_MESSAGE =
  'If an account with that email exists, a password reset link has been sent.';

// A slow Resend must not hang the caller: a scheduled scan batch awaits its
// regression email. Undici's own limits are about 300 s.
const RESEND_TIMEOUT_MS = 10_000;

export async function sendTransactionalEmail(payload: {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}): Promise<void> {
  const resendApiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.MAIL_FROM;

  if (!resendApiKey || !fromEmail) {
    console.warn('Transactional email not sent: RESEND_API_KEY or MAIL_FROM is not configured.');
    return;
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [payload.to],
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      ...(payload.headers ? { headers: payload.headers } : {}),
    }),
  });

  if (!response.ok) {
    const responseText = await response.text();
    throw new Error(`Resend API error (${response.status}): ${responseText}`);
  }
}

async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
  await sendTransactionalEmail({
    to,
    subject: 'Reset your GenReady password',
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
        <h2 style="margin-bottom: 12px;">Reset your password</h2>
        <p style="margin-top: 0;">We received a request to reset your GenReady password.</p>
        <p>
          <a href="${resetUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">
            Reset Password
          </a>
        </p>
        <p style="font-size: 14px; color: #4b5563;">
          This link expires in 1 hour and can only be used once.
        </p>
        <p style="font-size: 14px; color: #4b5563;">
          If you didn’t request this, you can safely ignore this email.
        </p>
        <p style="font-size: 12px; color: #6b7280;">${resetUrl}</p>
      </div>
    `,
    text: `Reset your GenReady password\n\nOpen this link: ${resetUrl}\n\nThis link expires in 1 hour and can only be used once.\nIf you didn’t request this, you can ignore this email.`,
  });
}

async function sendWelcomeEmail(to: string, name?: string): Promise<void> {
  const safeName = name?.trim() || 'there';
  // We cannot help with a copy that somebody else runs.
  const help = isSelfHosted()
    ? { html: '', text: '' }
    : {
        html: '<p style="font-size: 14px; color: #4b5563;">Need help? Reach us at support@genready.ai</p>',
        text: '\n\nNeed help? support@genready.ai',
      };
  await sendTransactionalEmail({
    to,
    subject: 'Welcome to GenReady 🚀',
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
        <h2 style="margin-bottom: 12px;">Welcome to GenReady</h2>
        <p style="margin-top: 0;">Hi ${safeName},</p>
        <p>Thanks for signing up. Your account is ready.</p>
        <p>Start your first analysis to see how AI-ready your website is.</p>
        <p>
          <a href="${ownAddress()}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">
            Analyze your first website
          </a>
        </p>
        ${help.html}
      </div>
    `,
    text: `Welcome to GenReady\n\nHi ${safeName},\n\nThanks for signing up. Your account is ready.\nStart your first analysis: ${ownAddress()}${help.text}`,
  });
}

// Extend Request interface for TypeScript
export interface AuthenticatedRequest extends Omit<Request, 'user'> {
  user?: User;
}

// JWT secret configuration and validation
function getJWTSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret === 'your-strong-jwt-secret-change-in-production') {
    console.error(
      '❌ CRITICAL SECURITY ERROR: JWT_SECRET environment variable is not set or uses default value!',
    );
    console.error('Please set a strong, random JWT_SECRET in your environment variables.');
    console.error('Generate a secure secret with: openssl rand -base64 32');

    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be set in production environment!');
    } else {
      const devSecret = 'dev-only-secret-' + randomBytes(32).toString('hex');
      console.warn(
        '⚠️  WARNING: Using weak JWT secret for development only. This MUST be changed for production!',
      );
      return devSecret;
    }
  }

  // Validate secret strength
  if (secret.length < 32) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be at least 32 characters long in production!');
    }
    console.warn('⚠️  JWT_SECRET should be at least 32 characters long for security');
  }

  return secret;
}

const JWT_SECRET = getJWTSecret();

/** A key for one purpose, derived from the JWT secret. The secret itself stays private to this module. */
export function deriveSubKey(label: string): Buffer {
  return createHmac('sha256', JWT_SECRET).update(label).digest();
}

const secure = secureCookies();

export const AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/',
};

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/',
};

// The Google sign-in state: random per start, kept in a cookie of the browser
// that started it, so a callback link from anyone else is refused (login CSRF,
// security audit run-2). The path covers /auth/google/callback.
const GOOGLE_STATE_COOKIE = 'g-oauth-state';
const GOOGLE_STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  path: '/auth/google',
};

// The sign-in page's marketing box, carried from /auth/google to the callback.
const GOOGLE_MARKETING_COOKIE = 'g-marketing';

// Marketing consent in the register body. registerUserSchema strips unknown
// keys, so the box is validated here: a non-boolean is a 400, not a silent no.
const registerConsentSchema = z.object({
  marketingConsent: z
    .boolean({ invalid_type_error: 'marketingConsent must be true or false' })
    .optional(),
});

function googleStateMatches(fromQuery: unknown, fromCookie: unknown): boolean {
  if (typeof fromQuery !== 'string' || typeof fromCookie !== 'string' || !fromCookie) return false;
  const a = Buffer.from(fromQuery);
  const b = Buffer.from(fromCookie);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const CLEAR_AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  path: '/',
};

// Google OAuth configuration
if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
  console.warn(
    '⚠️  Google OAuth not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET environment variables.',
  );
}

/** Both reset forms need a CAPTCHA token. Where Turnstile is off, nobody has one. */
const withCaptchaField = (body: object) =>
  isTurnstileOn() ? body : { ...body, turnstileToken: 'off' };

/** Sign a 7-day session JWT and store the session. The caller sets the cookie. */
export async function issueSessionToken(user: {
  id: string;
  email: string;
  role: string;
}): Promise<{ token: string; expiresAt: Date }> {
  const token = jwt.sign({ userId: user.id, email: user.email, role: user.role }, JWT_SECRET, {
    expiresIn: '7d',
  });
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);
  await storage.createSession({ userId: user.id, token, expiresAt });
  return { token, expiresAt };
}

/** The scans that this browser made before the sign-in join the account, as after a password sign-in. */
async function claimBrowserScans(sessionId: unknown, userId: string): Promise<void> {
  if (typeof sessionId !== 'string' || !/^[0-9a-f]{64}$/.test(sessionId)) return;
  try {
    await storage.transferSessionReportsToUser(sessionId, userId);
  } catch (error) {
    console.error('Could not move the scans of the browser session (Google sign-in):', error);
  }
}

async function finishGoogleSignIn(req: Request, res: Response, user: User): Promise<void> {
  try {
    const { token } = await issueSessionToken(user);
    res.cookie('auth-token', token, AUTH_COOKIE_OPTIONS);

    // A safe returnTo wins; otherwise admins go to /admin and everyone
    // else to the dashboard (see shared/post-login.ts).
    const returnTo = req.cookies?.['auth-return-to'];
    res.clearCookie('auth-return-to');
    res.redirect(postLoginPath({ returnTo, role: user.role }));
  } catch (error) {
    console.error('Authentication error:', error);
    res.redirect('/?error=auth_failed');
  }
}

/** The user fields of GET /api/auth/user for the role of the account (see the route). */
function shownUser<T extends { plan?: unknown; trialEndsAt?: unknown }>(
  account: Account,
  userRecord: T,
): Omit<T, 'plan' | 'trialEndsAt'> & { plan?: unknown; trialEndsAt?: unknown } {
  // An owner: the raw plan column in the cloud, selfhost in a self-hosted copy.
  if (account.actorId === account.ownerId) {
    return { ...userRecord, plan: account.owner.plan, trialEndsAt: account.owner.trialEndsAt };
  }
  if (account.role === 'client') {
    const { plan: _plan, trialEndsAt: _trialEndsAt, ...rest } = userRecord;
    return { ...rest, ...brandFields(account.owner) };
  }
  return {
    ...userRecord,
    plan: account.plan,
    trialEndsAt: account.owner.trialEndsAt,
    ...brandFields(account.owner),
  };
}

export function setupAuth(app: Express) {
  // Initialize Passport
  app.use(passport.initialize());

  // Configure Google OAuth strategy
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    passport.use(
      new GoogleStrategy(
        {
          clientID: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          // A relative one takes the host from the request.
          callbackURL: `${isSelfHosted() ? ownAddress() : ''}/auth/google/callback`,
        },
        async (_accessToken, _refreshToken, profile, done) => {
          try {
            const result = await resolveGoogleSignIn(profile);
            if (result.kind !== 'user') {
              // The Google email is not verified and an account has it: no
              // link and no session. set_password: an unclaimed plugin
              // account (spec 8.3). unverified_email: any other account.
              // signup_closed and use_password: only in a self-hosted copy.
              return done(null, false, { reason: result.kind });
            }
            if (result.isNew) {
              try {
                await sendWelcomeEmail(result.user.email, result.user.name || undefined);
              } catch (emailError) {
                console.error('Failed to send welcome email (Google signup):', emailError);
              }
            }
            // The callback route records the signup: it has the request.
            return done(null, result.user, { isNew: result.isNew });
          } catch (error) {
            return done(error);
          }
        },
      ),
    );
  }

  // Auth routes
  app.get('/auth/google', (req: Request, res: Response, next: NextFunction) => {
    // Store returnTo in session cookie so we can redirect after OAuth callback
    if (req.query.returnTo) {
      res.cookie('auth-return-to', req.query.returnTo as string, {
        httpOnly: true,
        maxAge: 5 * 60 * 1000,
        sameSite: 'lax',
      });
    }
    const state = randomBytes(32).toString('base64url');
    res.cookie(GOOGLE_STATE_COOKIE, state, {
      ...GOOGLE_STATE_COOKIE_OPTIONS,
      maxAge: 10 * 60 * 1000,
    });
    // Consent is asked on the sign-in page, before Google. The callback keeps
    // it only for a new account.
    if (req.query.marketing === '1') {
      res.cookie(GOOGLE_MARKETING_COOKIE, '1', {
        ...GOOGLE_STATE_COOKIE_OPTIONS,
        maxAge: 10 * 60 * 1000,
      });
    } else {
      res.clearCookie(GOOGLE_MARKETING_COOKIE, GOOGLE_STATE_COOKIE_OPTIONS);
    }
    passport.authenticate('google', { scope: ['profile', 'email'], state })(req, res, next);
  });

  // A custom callback, so a refusal redirects instead of a bare 401 page.
  app.get('/auth/google/callback', (req: Request, res: Response, next: NextFunction) => {
    const expectedState = req.cookies?.[GOOGLE_STATE_COOKIE];
    res.clearCookie(GOOGLE_STATE_COOKIE, GOOGLE_STATE_COOKIE_OPTIONS);
    // Read once and always clear, whatever the outcome.
    const marketingChosen = req.cookies?.[GOOGLE_MARKETING_COOKIE] === '1';
    res.clearCookie(GOOGLE_MARKETING_COOKIE, GOOGLE_STATE_COOKIE_OPTIONS);
    res.clearCookie(GOOGLE_SESSION_COOKIE, GOOGLE_STATE_COOKIE_OPTIONS);
    if (!googleStateMatches(req.query.state, expectedState)) {
      return res.redirect('/auth/login');
    }
    passport.authenticate(
      'google',
      { session: false },
      (
        err: unknown,
        user: User | false | undefined,
        info?: { reason?: string; isNew?: boolean },
      ) => {
        if (err) {
          console.error('Google sign-in error:', err);
          return res.redirect('/?error=auth_failed');
        }
        if (!user) {
          if (refusedGoogle(res, info?.reason)) return;
          return res.redirect(
            info?.reason === 'set_password' ? '/auth/login?error=set_password' : '/auth/login',
          );
        }
        if (info?.isNew) {
          void recordSignup({ userId: user.id, method: 'google', ...signupRequest(req) });
        }
        void (async () => {
          // Consent only for a new account. Signing in again never changes it.
          if (info?.isNew && marketingChosen) {
            try {
              await storage.updateUser(user.id, marketingConsentColumns(true));
            } catch (consentError) {
              console.error('Failed to store marketing consent (Google signup):', consentError);
            }
          }
          await claimBrowserScans(req.cookies?.[GOOGLE_SESSION_COOKIE], user.id);
          await finishGoogleSignIn(req, res, user);
        })();
      },
    )(req, res, next);
  });

  // Logout route
  app.post('/auth/logout', async (req: Request, res: Response) => {
    try {
      const token = req.cookies['auth-token'];

      if (token) {
        // Remove session from database
        await storage.deleteSession(token);

        // Clear cookie
        res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      }

      res.json({ message: 'Logged out successfully' });
    } catch (error) {
      console.error('Logout error:', error);
      res.status(500).json({ message: 'Logout failed' });
    }
  });

  // Username/password registration
  app.post('/api/auth/register', registerLimits, async (req: Request, res: Response) => {
    try {
      // Before the checks below: they would say if an account exists.
      if (await refusedSignup(res)) return;

      // Skip Turnstile verification in development mode
      const shouldSkipTurnstile = process.env.NODE_ENV === 'development' || !isTurnstileOn();

      if (!shouldSkipTurnstile) {
        // Verify Turnstile token in production
        const turnstileToken = req.body.turnstileToken;
        if (!turnstileToken) {
          return res.status(400).json({ message: 'CAPTCHA verification required' });
        }

        const isTurnstileValid = await verifyTurnstileToken(turnstileToken);
        if (!isTurnstileValid) {
          return res
            .status(400)
            .json({ message: 'CAPTCHA verification failed. Please try again.' });
        }
      }

      const { marketingConsent } = registerConsentSchema.parse(req.body);
      const userData = registerUserSchema.parse(req.body);
      const username = normalizeUsername(userData.username);

      // Check if username or email already exists
      const existingUser =
        (await storage.getUserByUsername(username)) ||
        (await storage.getUserByEmail(userData.email));

      if (existingUser) {
        return res.status(400).json({
          message: 'Username or email already exists',
        });
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(userData.password, 10);

      // Default role is 'user' - Admin roles should be assigned manually
      // This prevents security issues from accidental admin access
      const role = 'user';

      // Create user with username as display name, keeping the typed casing
      const user = await storage.createUserWithPassword({
        username,
        password: hashedPassword,
        email: userData.email,
        name: userData.username, // Use username as display name
        role,
        ...(marketingConsent ? marketingConsentColumns(true) : {}),
      });
      void recordSignup({ userId: user.id, method: 'password', ...signupRequest(req) });

      const { token } = await issueSessionToken(user);

      // Transfer session reports to the new user if sessionId is provided
      const browserSessionId = req.headers['x-session-id'] as string | undefined;
      let transferredReports = 0;
      if (browserSessionId) {
        transferredReports = await storage.transferSessionReportsToUser(browserSessionId, user.id);
        if (transferredReports > 0) {
          console.log(`Transferred ${transferredReports} session reports to new user ${user.id}`);
        }
      }

      res.cookie('auth-token', token, AUTH_COOKIE_OPTIONS);

      try {
        await sendWelcomeEmail(user.email, user.name || user.username || undefined);
      } catch (emailError) {
        console.error('Failed to send welcome email (password signup):', emailError);
      }

      // Return user without password
      const { password, ...userRecord } = user;
      const userResponse = withMarketingConsentFlag(userRecord);
      res.json({ user: userResponse, message: 'Registration successful', transferredReports });
    } catch (error) {
      // Someone else made the first account after the check above.
      if (error instanceof SignupClosedError) return refuseSignup(res);
      console.error('Registration error:', error);
      if (error instanceof z.ZodError) {
        const firstError = error.errors[0];
        return res.status(400).json({ message: firstError?.message || 'Validation failed' });
      }
      if (error instanceof Error && error.message.includes('validation')) {
        return res.status(400).json({ message: 'Validation failed' });
      }
      res.status(500).json({ message: 'Registration failed' });
    }
  });

  // Escalating per IP + account lockout (server/middleware/loginLockout.ts).
  // Created per setupAuth call so each app (and each test) gets its own
  // state; the reset-password route below clears it.
  const loginLockout = new LoginLockout();

  const sendLockedOut = (res: Response, retryAfterMs: number) =>
    res
      .status(429)
      .set('Retry-After', String(Math.ceil(retryAfterMs / 1000)))
      .json({ message: lockedOutMessage(retryAfterMs) });

  const rejectFailedLogin = (res: Response, key: string) => {
    const { lockedForMs, attemptsLeft, nextLockoutMs } = loginLockout.recordFailure(key);
    if (lockedForMs > 0) return sendLockedOut(res, lockedForMs);
    const warning = attemptsLeftWarning(attemptsLeft, nextLockoutMs);
    return res
      .status(401)
      .json({ message: warning ? `${INVALID_LOGIN_MESSAGE}. ${warning}` : INVALID_LOGIN_MESSAGE });
  };

  app.post('/api/auth/login', authLimiter, async (req: Request, res: Response) => {
    try {
      // Verify Turnstile CAPTCHA before touching credentials (skip only in
      // development mode). Checking the password first made the CAPTCHA
      // error itself reveal a correct password, so scripts could test
      // passwords without ever solving a CAPTCHA.
      if (process.env.NODE_ENV !== 'development' && isTurnstileOn()) {
        const turnstileToken = req.body.turnstileToken;
        if (!turnstileToken) {
          return res.status(400).json({ message: 'CAPTCHA verification required' });
        }

        const isTurnstileValid = await verifyTurnstileToken(turnstileToken);
        if (!isTurnstileValid) {
          return res
            .status(400)
            .json({ message: 'CAPTCHA verification failed. Please try again.' });
        }
      }

      const loginData = loginUserSchema.parse(req.body);

      const identifier = loginData.username;
      const user = identifier.includes('@')
        ? await storage.getUserByEmail(identifier)
        : await storage.getUserByUsername(identifier);

      // Unknown identifiers get locked the same way, so a lockout response
      // never reveals whether an account exists.
      const key = lockoutKey(req.ip ?? 'unknown', user ? { userId: user.id } : { identifier });
      const lock = loginLockout.check(key);
      if (lock.locked) {
        return sendLockedOut(res, lock.retryAfterMs);
      }

      // In a self-hosted copy, an account without a password gets the same answer.
      if (!user || (isSelfHosted() && !user.password)) {
        return rejectFailedLogin(res, key);
      }

      // An account the WordPress plugin made has no password until its owner
      // sets one from the email link or signs in with Google. Not a failed
      // attempt, so it records no lockout failure (spec 8.3).
      if (isUnclaimed(user)) {
        return res.status(401).json({ message: SET_PASSWORD_FIRST_MESSAGE });
      }

      // Google-only accounts have no password to check. Saying so reveals the
      // account exists, which /api/auth/register already does for any email.
      if (!user.password) {
        return res.status(401).json({
          message: 'This account uses Google sign-in. Use "Sign in with Google" instead.',
        });
      }

      // Verify password
      const isValidPassword = await bcrypt.compare(loginData.password, user.password);

      if (!isValidPassword) {
        return rejectFailedLogin(res, key);
      }

      loginLockout.clear(key);

      // Create JWT token
      const token = jwt.sign({ userId: user.id, email: user.email, role: user.role }, JWT_SECRET, {
        expiresIn: '7d',
      });

      // Create session
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);

      await storage.createSession({
        userId: user.id,
        token,
        expiresAt,
      });

      // Transfer session reports to the logged-in user if sessionId is provided
      const browserSessionId = req.headers['x-session-id'] as string | undefined;
      let transferredReports = 0;
      if (browserSessionId) {
        transferredReports = await storage.transferSessionReportsToUser(browserSessionId, user.id);
        if (transferredReports > 0) {
          console.log(
            `Transferred ${transferredReports} session reports to user ${user.id} on login`,
          );
        }
      }

      res.cookie('auth-token', token, AUTH_COOKIE_OPTIONS);

      // Rotate session ID to prevent session fixation
      const newSessionId = randomBytes(32).toString('hex');
      res.cookie('sessionId', newSessionId, SESSION_COOKIE_OPTIONS);

      // Return user without password
      const { password, ...userRecord } = user;
      const userResponse = withMarketingConsentFlag(userRecord);
      res.json({ user: userResponse, message: 'Login successful', transferredReports });
    } catch (error) {
      console.error('Login error:', error);
      if (error instanceof z.ZodError) {
        const firstError = error.errors[0];
        return res.status(400).json({ message: firstError?.message || 'Validation failed' });
      }
      res.status(500).json({ message: 'Login failed' });
    }
  });

  // Get current user route. Signed-out is the normal case for this probe, so it
  // answers 200 with null instead of 401 (which browsers log as a console error).
  app.get('/api/auth/user', optionalAuthenticateToken as any, async (req: any, res: Response) => {
    const user = req.user;
    const account = req.account;
    if (!user || !account) {
      return res.json(null);
    }
    // Return user without password, but include hasPassword flag
    const { password, ...userRecord } = user;
    // A member sees the plan, trial and brand of the owner, so the client reads
    // of user.plan work unchanged. The plan is the effective plan of the owner
    // (an admin owner is internal), the same as the gates on the server. An
    // owner keeps the raw plan column. A client user sees the brand only: the
    // portal reads no plan, and the plan and trial of the agency are not the
    // business of its client. Every other field stays the person's own: nothing
    // else of the owner row leaves the server.
    const shown = shownUser(account, userRecord);
    try {
      const accountBlock = await accountView(account);
      res.json({
        ...withMarketingConsentFlag(shown),
        hasPassword: !!password,
        // trial_ends_at is kept forever, so not null means the one trial is used.
        trialUsed: shown.trialEndsAt != null,
        account: accountBlock,
      });
    } catch (error) {
      // The client row read failed. Answer with no user data; Express 4 would
      // leave the request open on a rejected promise.
      console.error('Account probe error:', error instanceof Error ? error.name : 'unknown');
      res.status(500).json({ message: 'Could not load the account' });
    }
  });

  // Request password reset
  app.post('/api/auth/request-reset', resetLimits, async (req: Request, res: Response) => {
    try {
      const resetData = requestPasswordResetSchema.parse(withCaptchaField(req.body));

      // Verify Turnstile token
      const isTurnstileValid = await verifyTurnstileToken(resetData.turnstileToken);
      if (!isTurnstileValid) {
        return res.status(400).json({ message: 'CAPTCHA verification failed. Please try again.' });
      }

      // Before the account, so the answer is the same for every address.
      if (isSelfHosted() && !isEmailConfigured()) {
        return res.status(503).json({ message: NO_EMAIL_MESSAGE });
      }

      // Also before the account. The last link stays valid.
      if (!(await mayVisitorReset(req))) {
        return res.status(429).json({ message: VISITOR_LIMIT_MESSAGE });
      }
      if (!(await mayAddressReset(resetData.email))) {
        return res.json({ message: PASSWORD_RESET_SUCCESS_MESSAGE });
      }

      // Find user by email, in any letter case after the exact look-up misses
      const user =
        (await storage.getUserByEmail(resetData.email)) ??
        (await findUserByEmailAnyCase(resetData.email));

      // Always return success to prevent email enumeration
      if (!user) {
        return res.json({ message: PASSWORD_RESET_SUCCESS_MESSAGE });
      }

      // Only users with a password get a reset email (not OAuth-only users),
      // and unclaimed plugin accounts, so a lost set-password link is not a
      // dead end.
      if (!user.password && !isUnclaimed(user)) {
        return res.json({ message: PASSWORD_RESET_SUCCESS_MESSAGE });
      }

      // The last link stays valid.
      if (!(await mayEmailReset(user.id))) {
        return res.json({ message: PASSWORD_RESET_SUCCESS_MESSAGE });
      }

      // Generate reset token
      const resetToken = randomBytes(32).toString('hex');
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + 1); // Token valid for 1 hour

      // Invalidate previous unused tokens for this user before issuing a new one
      await storage.invalidatePasswordResetTokensForUser(user.id);

      // Save reset token
      await storage.createPasswordResetToken({
        userId: user.id,
        token: resetToken,
        expiresAt,
      });

      const resetUrl = `${getAppBaseUrl(req)}/reset-password?token=${resetToken}`;

      // Send reset email when configured, otherwise log URL for local/dev testing
      // Nobody waits for the email: the time would show that the account exists.
      void sendPasswordResetEmail(user.email, resetUrl).catch((emailError) => {
        // The answer of the email service can repeat the address.
        console.error(
          'Failed to send password reset email:',
          scrubClientErrorText(String(emailError)),
        );
      });

      if (process.env.NODE_ENV !== 'production') {
        console.log(`Password reset URL for ${user.email}: ${resetUrl}`);
      }

      res.json({ message: PASSWORD_RESET_SUCCESS_MESSAGE });
    } catch (error) {
      console.error('Password reset request error:', error);
      res.status(500).json({ message: 'Failed to process password reset request' });
    }
  });

  // Reset password
  app.post('/api/auth/reset-password', authLimiter, async (req: Request, res: Response) => {
    try {
      const resetData = resetPasswordSchema.parse(withCaptchaField(req.body));

      // Verify Turnstile token
      const isTurnstileValid = await verifyTurnstileToken(resetData.turnstileToken);
      if (!isTurnstileValid) {
        return res.status(400).json({ message: 'CAPTCHA verification failed. Please try again.' });
      }

      // Find reset token
      const resetToken = await storage.getPasswordResetToken(resetData.token);

      if (!resetToken) {
        return res.status(400).json({ message: 'Invalid or expired reset token' });
      }

      // Check if token is expired
      if (new Date() > resetToken.expiresAt) {
        return res.status(400).json({ message: 'Reset token has expired' });
      }

      // Check if token has been used
      if (resetToken.used) {
        return res.status(400).json({ message: 'Reset token has already been used' });
      }

      // Hash new password
      const hashedPassword = await bcrypt.hash(resetData.password, 10);

      // Read the account state before the claim: the first set-password of a
      // plugin account keeps its WordPress connection (Kris, 2026-11-14).
      const accountBefore = await storage.getUser(resetToken.userId);
      const firstPluginClaim = accountBefore ? isUnclaimed(accountBefore) : false;

      // The password and, for a plugin account, the claim in one update.
      const updated = await setPasswordAndClaim(resetToken.userId, hashedPassword);
      if (!updated) {
        return res.status(400).json({ message: 'Invalid or expired reset token' });
      }

      // Mark this token as used and invalidate all other outstanding reset tokens
      await storage.markPasswordResetTokenAsUsed(resetData.token);
      await storage.invalidatePasswordResetTokensForUser(resetToken.userId);

      // Invalidate all existing sessions for this user
      await storage.deleteSessionsByUserId(resetToken.userId);

      // A reset proves ownership of the email, so it also ends the API keys and
      // OAuth connections that whoever held the account before could have left
      // (security audit run-2), as the Google link does. The first claim of a
      // plugin account is the exception: its plugin stays connected.
      if (!firstPluginClaim) {
        await storage.revokeApiCredentialsForUser(resetToken.userId);
      }

      // Resetting proves ownership of the email: lift any login lockout on
      // this account so "Forgot password?" is the way back in.
      loginLockout.clearAccount(resetToken.userId);

      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      res.json({
        message: 'Password reset successful. You can now log in with your new password.',
      });
    } catch (error) {
      console.error('Password reset error:', error);
      res.status(500).json({ message: 'Failed to reset password' });
    }
  });
}

// Middleware to authenticate JWT token
export async function authenticateToken(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const token = req.cookies['auth-token'];

    if (!token) {
      return res.status(401).json({ message: 'No authentication token provided' });
    }

    // Verify JWT
    const decoded = jwt.verify(token, JWT_SECRET) as {
      userId: string;
      email: string;
      role: string;
    };

    // Check if session exists and is valid
    const session = await storage.getSession(token);
    if (!session) {
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return res.status(401).json({ message: 'Invalid session' });
    }

    // Check if session is expired
    if (new Date() > session.expiresAt) {
      await storage.deleteSession(token);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return res.status(401).json({ message: 'Session expired' });
    }

    // Get user data. The membership read runs in parallel, for the same id.
    const membership = startMembershipRead(decoded.userId);
    const user = await storage.getUser(decoded.userId);
    if (!user) {
      await storage.deleteSession(token);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return res.status(401).json({ message: 'User not found' });
    }

    req.user = user;
    // A refusal is answered there. A failed read throws to the catch below (401).
    if (!(await attachAccount(req as Request, res, 'json', membership))) return;
    next();
  } catch (error) {
    console.error('Token authentication error:', error);
    res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
    return res.status(401).json({ message: 'Invalid authentication token' });
  }
}

// Middleware for optional authentication - attaches user if token present, but allows anonymous access
export async function optionalAuthenticateToken(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  try {
    const token = req.cookies['auth-token'];

    // No token - continue as anonymous user
    if (!token) {
      return next();
    }

    // Try to verify JWT
    const decoded = jwt.verify(token, JWT_SECRET) as {
      userId: string;
      email: string;
      role: string;
    };

    // Check if session exists and is valid
    const session = await storage.getSession(token);
    if (!session) {
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return next(); // Continue without user
    }

    // Check if session is expired
    if (new Date() > session.expiresAt) {
      await storage.deleteSession(token);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return next(); // Continue without user
    }

    // Get user data. The membership read runs in parallel, for the same id.
    const membership = startMembershipRead(decoded.userId);
    const user = await storage.getUser(decoded.userId);
    if (!user) {
      await storage.deleteSession(token);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return next(); // Continue without user
    }

    // Attach user to request
    req.user = user;
    // A refusal is answered there. A failed read throws to the catch below.
    const orVisitor = readsSharedReport(req.method, req.originalUrl);
    if (!(await attachAccount(req as Request, res, 'json', membership, { orVisitor }))) return;
    next();
  } catch (error) {
    // On any error, just continue without user (anonymous access). A user
    // without an account must not go on: the routes would read req.user.
    req.user = undefined;
    (req as Request).account = undefined;
    console.debug('Optional auth error (continuing as anonymous):', error);
    res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
    next();
  }
}

// Middleware to check if user is admin
export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  if (req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' });
  }

  next();
}

// Middleware to check if user has CMS access (admin or editor)
export function requireCmsAccess(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }

  if (req.user.role !== 'admin' && req.user.role !== 'editor') {
    return res
      .status(403)
      .json({ message: 'CMS access required. You need admin or editor privileges.' });
  }

  next();
}
