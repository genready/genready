import { Router, type Response } from 'express';
import { authenticateToken, requireAdmin, type AuthenticatedRequest } from '../auth';
import { storage } from '../storage';
import { z } from 'zod';

const router = Router();

// ── Share-to-earn: claim share reward ─────────────────────────────────────────

router.post(
  '/api/scan-credits/claim-share',
  authenticateToken as any,
  async (req, res: Response) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user!.id;

      const result = await storage.claimShareReward(userId);

      if ('error' in result) {
        return res.status(400).json({ message: result.error });
      }

      res.json({
        granted: result.granted,
        message:
          "Link copied! You've earned 5 extra scans. Paste it anywhere you'd like — we'd love for others to check their score too.",
      });
    } catch (error) {
      console.error('Error claiming share reward:', error);
      res.status(500).json({ message: 'Failed to claim share reward' });
    }
  },
);

// ── Admin: grant scan credits ─────────────────────────────────────────────────

const grantSchema = z.object({
  userId: z.string().uuid(),
  amount: z.number().int().min(1),
  note: z.string().optional(),
  expiresAt: z.string().datetime().optional(),
});

router.post(
  '/api/admin/scan-credits/grant',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const parsed = grantSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: 'Invalid request', errors: parsed.error.issues });
      }

      const { userId, amount, note, expiresAt } = parsed.data;

      // Verify user exists
      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }

      const credit = await storage.insertScanCredit({
        userId,
        amount,
        source: 'admin_grant',
        note,
        expiresAt: expiresAt ? new Date(expiresAt) : undefined,
      });

      res.json({ message: `Granted ${amount} scan credits`, credit });
    } catch (error) {
      console.error('Error granting scan credits:', error);
      res.status(500).json({ message: 'Failed to grant scan credits' });
    }
  },
);

// ── Admin: set per-user monthly scan limit ────────────────────────────────────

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
        message: `Monthly scan limit set to ${parsed.data.monthlyScanLimit === -1 ? 'unlimited' : parsed.data.monthlyScanLimit}`,
        monthlyScanLimit: parsed.data.monthlyScanLimit,
      });
    } catch (error) {
      console.error('Error setting scan limit:', error);
      res.status(500).json({ message: 'Failed to set scan limit' });
    }
  },
);

// ── Admin: get user scan credit history ───────────────────────────────────────

router.get(
  '/api/admin/users/:id/scan-credits',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const { id } = req.params;

      const user = await storage.getUser(id);
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }

      const credits = await storage.getUserScanCredits(id);
      const bonusBalance = await storage.getUserBonusCreditBalance(id);

      res.json({
        userId: id,
        monthlyScanLimit: user.monthlyScanLimit ?? 10,
        bonusBalance,
        credits,
      });
    } catch (error) {
      console.error('Error fetching scan credits:', error);
      res.status(500).json({ message: 'Failed to fetch scan credits' });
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
      const q = (req.query.q as string || '').trim();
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

export default router;
