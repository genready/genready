import { Router, type Response } from 'express';
import { z } from 'zod';
import { and, desc, eq, gt, ilike, notLike, sql } from 'drizzle-orm';
import { authenticateToken, requireAdmin, type AuthenticatedRequest } from '../auth';
import { db } from '../db';
import { apiRateLimits } from '@shared/schemas/api';
import { describeRateLimitKey } from '../services/rateLimitCatalog';

const router = Router();

// ── Admin: rate-limit counters ──────────────────────────────────────────────
//
// Every PgRateLimitStore keeps its counters in api_rate_limits, one row per
// `<prefix>:<key>`. Deleting a row resets that counter: the next request
// starts a new window at 1 hit. Limiters with the default in-memory store
// (the domain verify limiter, the auth limiter) are not in the table and are
// not covered here.
//
// `wpproof:<proofId>` rows share the table but are not counters: each one
// makes a WordPress ownership proof single-use for 10 minutes
// (firstUseOfProof in server/services/wpOnboarding/limits.ts). Deleting one
// would allow a replayed proof, so they are never listed and never reset.

const PROTECTED_PREFIX = 'wpproof:';
const LIST_LIMIT = 200;

const listQuerySchema = z.object({
  q: z.string().trim().max(255).optional(),
});

const resetBodySchema = z.object({
  key: z.string().min(1).max(512),
});

/** ILIKE treats % and _ as wildcards and \ as the escape character. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// ── GET /api/admin/rate-limits?q= ────────────────────────────────────────────
// The active counters (window not yet over), newest window first. `q` matches
// any part of the key, so a host, an IP address or a user ID finds every
// counter for it. Counters that are used up come first.

router.get(
  '/api/admin/rate-limits',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ message: 'The search must be 255 characters or fewer.' });
    }
    try {
      const q = parsed.data.q;
      const conditions = [
        gt(apiRateLimits.resetAt, sql`now()`),
        notLike(apiRateLimits.key, `${PROTECTED_PREFIX}%`),
      ];
      if (q) conditions.push(ilike(apiRateLimits.key, `%${escapeLike(q)}%`));

      const rows = await db
        .select()
        .from(apiRateLimits)
        .where(and(...conditions))
        .orderBy(desc(apiRateLimits.resetAt))
        .limit(LIST_LIMIT);

      const limits = rows.map((row) => {
        const description = describeRateLimitKey(row.key);
        return {
          key: row.key,
          hits: row.hits,
          resetAt: row.resetAt,
          ...description,
          usedUp: description.max !== null && row.hits >= description.max,
        };
      });
      const sorted = [...limits.filter((l) => l.usedUp), ...limits.filter((l) => !l.usedUp)];

      res.json({ limits: sorted, truncated: rows.length === LIST_LIMIT });
    } catch (error) {
      console.error('Error listing rate limits for admin:', error);
      res.status(500).json({ message: 'Failed to list rate limits' });
    }
  },
);

// ── POST /api/admin/rate-limits/reset ────────────────────────────────────────
// Body: { key } with the full row key from the list. Deletes that one row.

router.post(
  '/api/admin/rate-limits/reset',
  authenticateToken as any,
  requireAdmin as any,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = resetBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'A rate limit key is required.' });
    }
    const { key } = parsed.data;
    if (key.startsWith(PROTECTED_PREFIX)) {
      return res.status(400).json({
        message: 'This row makes a WordPress proof single-use. It cannot be reset.',
        reason: 'protected',
      });
    }
    try {
      const deleted = await db
        .delete(apiRateLimits)
        .where(eq(apiRateLimits.key, key))
        .returning({ key: apiRateLimits.key });
      if (deleted.length === 0) {
        return res.status(404).json({
          message: 'This counter does not exist. Its window may have ended.',
          reason: 'not_found',
        });
      }
      console.info(`[admin] rate limit reset by ${req.account?.actorId ?? 'unknown'}: ${key}`);
      res.json({ message: 'Counter reset.', key });
    } catch (error) {
      console.error('Error resetting rate limit:', error);
      res.status(500).json({ message: 'Failed to reset the rate limit' });
    }
  },
);

export default router;
