import { Router, type Response } from 'express';
import { authenticateToken, requireAdmin, type AuthenticatedRequest } from '../auth';
import { storage } from '../storage';
import { z } from 'zod';

const router = Router();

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

export default router;
