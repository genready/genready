import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { storage } from '../storage';
import { requireOwner } from '../ee/account';
import { isSelfHosted } from '../selfHost/mode';
import { authenticateToken, CLEAR_AUTH_COOKIE_OPTIONS, type AuthenticatedRequest } from '../auth';
import {
  checkRenewingSubscription,
  deleteAccount,
  deleteBillingCustomer,
  revokeAllSubscriptions,
} from '../services/accountDeletion';

const router = Router();

const deleteAccountSchema = z.object({
  confirmEmail: z.string().trim().min(1).max(255),
  password: z.string().max(128).optional(),
});

function refuse(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ code, message });
}

/**
 * The password check is a guessing oracle for anyone holding a hijacked
 * session. Key it on the account rather than the IP, so rotating proxies buy
 * nothing: five tries per account per 15 minutes.
 */
const deleteAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => (req as unknown as AuthenticatedRequest).account!.actorId,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (_req, res) =>
    refuse(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Wait 15 minutes and try again.'),
});

/**
 * Permanently delete the signed-in account and everything it owns.
 *
 * The person confirms by typing their email, plus their password when the
 * account has one (Google-only accounts have none). Nothing is checked against
 * billing until the confirmation passes, and nothing is deleted while a
 * subscription is still set to renew. See services/accountDeletion.ts.
 */
router.delete(
  '/api/account',
  authenticateToken as any,
  requireOwner,
  deleteAccountLimiter,
  async (req: Request, res: Response) => {
    const userId = req.account!.ownerId;
    try {
      const parsed = deleteAccountSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return refuse(res, 400, 'CONFIRMATION_REQUIRED', 'Type your email address to confirm.');
      }

      const user = await storage.getUser(userId);
      if (!user) return refuse(res, 404, 'NOT_FOUND', 'This account no longer exists.');

      if (user.role === 'admin') {
        return refuse(
          res,
          403,
          'ADMIN_ACCOUNT',
          // Without the admin nobody manages a self-hosted copy, and without any account
          // sign-up opens again (selfHost/signup.ts).
          isSelfHosted()
            ? 'This account manages this server, so it cannot be deleted. Without it, a stranger could sign up and become the admin. To remove everything, delete the database.'
            : "Admin accounts can't be deleted from settings. Remove the admin role first.",
        );
      }

      if (parsed.data.confirmEmail.toLowerCase() !== user.email.trim().toLowerCase()) {
        return refuse(
          res,
          400,
          'EMAIL_MISMATCH',
          "That email doesn't match this account. Type the email you sign in with.",
        );
      }

      if (user.password) {
        if (!parsed.data.password) {
          return refuse(res, 400, 'PASSWORD_REQUIRED', 'Enter your password to confirm.');
        }
        const bcrypt = await import('bcrypt');
        if (!(await bcrypt.compare(parsed.data.password, user.password))) {
          return refuse(res, 400, 'PASSWORD_INCORRECT', 'That password is incorrect.');
        }
      }

      let billing;
      try {
        // A €0 Free-plan subscription can't charge, so it doesn't block. Only a
        // paid one that renews has to be cancelled under Billing first.
        billing = await checkRenewingSubscription(user.id, undefined, { ignoreFree: true });
      } catch (error) {
        console.error('[account] Billing check failed before deletion:', error);
        return refuse(
          res,
          503,
          'BILLING_CHECK_FAILED',
          "We couldn't check your subscription with our payment provider, so nothing was deleted. Try again in a few minutes.",
        );
      }
      if (billing === 'renewing') {
        return refuse(
          res,
          409,
          'SUBSCRIPTION_ACTIVE',
          'Your subscription is still set to renew. Cancel it under Billing first, then delete your account.',
        );
      }

      // Only free or already-ending subscriptions get this far. Revoke them so
      // nothing keeps renewing in Polar for a deleted account, then delete the
      // Polar customer so a new account with this email gets a clean one.
      try {
        await revokeAllSubscriptions(user.id);
        await deleteBillingCustomer(user.id);
      } catch (error) {
        console.error('[account] Revoking subscriptions failed before deletion:', error);
        return refuse(
          res,
          503,
          'SUBSCRIPTION_CANCEL_FAILED',
          "We couldn't cancel your plan with our payment provider, so nothing was deleted. Try again in a few minutes.",
        );
      }

      await deleteAccount(user);
      console.log(`[account] Deleted account ${user.id}`);

      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return res.json({ message: 'Your account has been deleted.' });
    } catch (error) {
      console.error('[account] Account deletion failed:', error);
      return refuse(
        res,
        500,
        'DELETE_FAILED',
        "We couldn't delete your account, and nothing was removed. Try again, or contact support.",
      );
    }
  },
);

export default router;
