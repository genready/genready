import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { registerUserSchema } from '@shared/schemas/auth';
import { AUTH_COOKIE_OPTIONS, authenticateToken, issueSessionToken } from '../../auth';
import { authLimiter } from '../../middleware/authLimiter';
import { isSelfHosted } from '../../selfHost/mode';
import { refuseSignup } from '../../selfHost/signup';
import { checkRenewingSubscription } from '../../services/accountDeletion';
import {
  acceptInvite,
  InviteSignUpError,
  readInvite,
  signUpWithInvite,
  type AcceptDeps,
} from '../invites';
import { answerError, notFound } from './answer';

export const invitesRouter = Router();

const BASE = '/api/ee/invites/:token';

/** A token is 32 random bytes in base64url (43 characters). Anything else is no invite, and costs no read. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,100}$/;

const NO_INVITE = 'This invite does not exist, has expired, or was already used.';

const BILLING_CHECK_FAILED =
  "We couldn't check your subscription with our payment provider, so the invite was not accepted. Try again in a few minutes.";

const SIGN_UP_REFUSALS = {
  EMAIL_EXISTS: {
    code: 'EMAIL_EXISTS',
    message: 'An account with this email address exists already. Sign in to accept the invite.',
  },
  USERNAME_TAKEN: {
    code: 'USERNAME_TAKEN',
    message: 'This username is taken. Choose another one.',
  },
} as const;

// The username and password rules of the register form. No email (the invite
// holds it), and no CAPTCHA: the invite token is the proof.
const signUpBody = registerUserSchema.pick({ username: true, password: true }).extend({
  marketingConsent: z
    .boolean({ invalid_type_error: 'marketingConsent must be true or false' })
    .optional(),
});

/** a***@example.com: the first letter, 3 stars, the domain. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

function tokenOf(req: Request): string | null {
  const token = req.params.token;
  return TOKEN_SHAPE.test(token) ? token : null;
}

function noInvite(res: Response): void {
  notFound(res, 'INVITE_NOT_FOUND', NO_INVITE);
}

/** A failed Polar check is its own answer, not a 500. Any other error of the accept goes up. */
class BillingCheckError extends Error {}

const polarDeps: AcceptDeps = {
  renewingSubscription: async (userId) => {
    try {
      return (
        (await checkRenewingSubscription(userId, undefined, { ignoreFree: true })) === 'renewing'
      );
    } catch {
      throw new BillingCheckError();
    }
  },
};

invitesRouter.get(BASE, authLimiter, async (req, res) => {
  const token = tokenOf(req);
  if (!token) return noInvite(res);
  try {
    const invite = await readInvite(token, new Date());
    if (!invite) return noInvite(res);
    // Only what the page needs. No owner id, no client id, no full address.
    res.json({
      agencyName: invite.agencyName,
      role: invite.role,
      clientName: invite.clientName,
      email: maskEmail(invite.email),
      userExists: invite.userExists,
    });
  } catch (err) {
    answerError(res, 'invite read', err);
  }
});

invitesRouter.post(`${BASE}/accept`, authLimiter, authenticateToken as never, async (req, res) => {
  const token = tokenOf(req);
  if (!token) return noInvite(res);
  try {
    const { role } = await acceptInvite(token, req.user!, new Date(), polarDeps);
    res.json({ role });
  } catch (err) {
    if (err instanceof BillingCheckError) {
      console.error('[ee] invite accept: billing check failed');
      res.status(503).json({ code: 'BILLING_CHECK_FAILED', message: BILLING_CHECK_FAILED });
      return;
    }
    answerError(res, 'invite accept', err);
  }
});

invitesRouter.post(`${BASE}/signup`, authLimiter, async (req, res) => {
  if (isSelfHosted()) return refuseSignup(res);
  const token = tokenOf(req);
  if (!token) return noInvite(res);
  const body = signUpBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({
      code: 'INVALID_BODY',
      message: body.error.errors[0]?.message || 'Check the username and the password.',
    });
    return;
  }
  try {
    const now = new Date();
    const invite = await readInvite(token, now);
    if (!invite) return noInvite(res);
    const user = await signUpWithInvite(
      token,
      {
        username: body.data.username,
        password: body.data.password,
        marketingConsent: body.data.marketingConsent ?? false,
      },
      now,
    );
    const { token: session } = await issueSessionToken({
      id: user.id,
      email: user.email,
      role: user.role,
    });
    res.cookie('auth-token', session, AUTH_COOKIE_OPTIONS);
    // The row has the password hash and the billing ids: only these 3 fields leave.
    res
      .status(201)
      .json({ role: invite.role, user: { id: user.id, email: user.email, name: user.name } });
  } catch (err) {
    if (err instanceof InviteSignUpError) {
      res.status(400).json(SIGN_UP_REFUSALS[err.reason]);
      return;
    }
    answerError(res, 'invite signup', err);
  }
});
