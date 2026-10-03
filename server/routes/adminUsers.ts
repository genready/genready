import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticateToken, requireAdmin, type AuthenticatedRequest } from '../auth';
import { storage } from '../storage';
import {
  checkRenewingSubscription,
  deleteAccount,
  deleteBillingCustomer,
  revokeAllSubscriptions,
} from '../services/accountDeletion';
import { z } from 'zod';

const router = Router();

function refuse(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ code, message });
}

// ── Admin: set per-user daily scan-cap override ──────────────────────────────
// Support tool: overrides the plan's `scansPerDayPerUser` fair-use guardrail
// for a single user (stored in users.monthly_scan_limit; -1 = unlimited).

const scanLimitSchema = z.object({
  monthlyScanLimit: z.number().int().min(-1), // -1 = unlimited
});

router.patch(
  '/api/admin/users/:id/scan-limit',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const { id } = req.params;
      const parsed = scanLimitSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: 'Invalid request', errors: parsed.error.issues });
      }

      const user = await storage.getUser(id);
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }

      await storage.setUserScanLimit(id, parsed.data.monthlyScanLimit);

      res.json({
        message: `Daily scan cap set to ${parsed.data.monthlyScanLimit === -1 ? 'unlimited' : parsed.data.monthlyScanLimit}`,
        monthlyScanLimit: parsed.data.monthlyScanLimit,
      });
    } catch (error) {
      console.error('Error setting scan limit:', error);
      res.status(500).json({ message: 'Failed to set scan limit' });
    }
  },
);

// ── Admin: search users by email ──────────────────────────────────────────────

router.get(
  '/api/admin/users/search',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const q = ((req.query.q as string) || '').trim();
      if (!q) {
        return res.json({ users: [] });
      }

      const results = await storage.searchUsersByEmail(q, 20);
      res.json({ users: results });
    } catch (error) {
      console.error('Error searching users:', error);
      res.status(500).json({ message: 'Failed to search users' });
    }
  },
);

// ── Admin: delete a user and everything they own ──────────────────────────────

const deleteUserSchema = z.object({
  confirmEmail: z.string().trim().min(1).max(255),
  // Set once the admin has seen SUBSCRIPTION_ACTIVE and chosen to end it.
  cancelSubscription: z.boolean().optional(),
});

/**
 * Keyed on the admin's own id (not IP) so this survives shared office/VPN
 * egress; caps how many users one admin session can delete in a burst.
 */
const deleteUserLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => (req as unknown as AuthenticatedRequest).user!.id,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (_req, res) =>
    refuse(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many deletions. Wait 15 minutes and try again.'),
});

/**
 * Permanently delete a user and everything they own. Reuses the same
 * cascading delete as self-serve account deletion (Profile > Account) - see
 * services/accountDeletion.ts - so it covers every table, uploaded file, and
 * cached PDF that route already covers.
 *
 * The admin confirms by typing the target's email, mirroring the self-serve
 * confirmation and guarding against a misclick. Admin accounts can't be
 * deleted here, same rule self-serve enforces - since the caller is always an
 * admin, this also rules out deleting yourself through this route. A paid
 * subscription still set to renew blocks deletion until the admin explicitly
 * asks for it to be cancelled too (cancelSubscription). Either way, every
 * remaining subscription is revoked before the rows go, so Polar never keeps
 * billing an account that no longer exists. Revoking issues no refund.
 */
router.delete(
  '/api/admin/users/:id',
  authenticateToken as any,
  requireAdmin as any,
  deleteUserLimiter,
  async (req, res: Response) => {
    const { id } = req.params;
    try {
      const parsed = deleteUserSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return refuse(res, 400, 'CONFIRMATION_REQUIRED', "Type the user's email to confirm.");
      }

      const user = await storage.getUser(id);
      if (!user) {
        return refuse(res, 404, 'NOT_FOUND', 'This user no longer exists.');
      }

      if (user.role === 'admin') {
        return refuse(
          res,
          403,
          'ADMIN_ACCOUNT',
          "Admin accounts can't be deleted here. Remove the admin role first.",
        );
      }

      if (parsed.data.confirmEmail.toLowerCase() !== user.email.trim().toLowerCase()) {
        return refuse(res, 400, 'EMAIL_MISMATCH', "That email doesn't match this user.");
      }

      let billing;
      try {
        // A €0 Free-plan subscription can't charge, so it doesn't count here.
        billing = await checkRenewingSubscription(user.id, undefined, { ignoreFree: true });
      } catch (error) {
        console.error('[admin] Billing check failed before user deletion:', error);
        return refuse(
          res,
          503,
          'BILLING_CHECK_FAILED',
          "Couldn't check this user's subscription with our payment provider, so nothing was deleted. Try again in a few minutes.",
        );
      }
      if (billing === 'renewing' && !parsed.data.cancelSubscription) {
        return refuse(
          res,
          409,
          'SUBSCRIPTION_ACTIVE',
          'This user has a paid subscription still set to renew.',
        );
      }

      let revoked;
      try {
        revoked = await revokeAllSubscriptions(user.id);
        await deleteBillingCustomer(user.id);
      } catch (error) {
        console.error('[admin] Revoking subscriptions failed before user deletion:', error);
        return refuse(
          res,
          503,
          'SUBSCRIPTION_CANCEL_FAILED',
          "Couldn't cancel this user's subscription with our payment provider, so nothing was deleted. Try again in a few minutes.",
        );
      }

      await deleteAccount(user);
      console.log(
        `[admin] Deleted user ${user.id} (${user.email}); revoked ${revoked} subscription(s)`,
      );

      return res.json({ message: `${user.email} and all their data has been deleted.` });
    } catch (error) {
      console.error('Error deleting user:', error);
      res.status(500).json({ message: 'Failed to delete user' });
    }
  },
);

export default router;
