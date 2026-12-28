/**
 * POST /api/sites/pick - the user chooses which sites stay active under the
 * plan limit (the banner on a paused account). Plan changes that need a pick
 * also use `checkPick` (routes/polar.ts).
 */

import { Router, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { effectiveSiteLimit } from '@shared/plans';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { requireOwner } from '../ee/account';
import { applySiteLimit, listLiveSiteIds, saveSitePick } from '../services/siteLimit';
import { resolveEffectivePlan } from '../services/usageService';

/** Same bound as the site cap of the biggest plan, with room for a bad client. */
const MAX_PICK_IDS = 200;

export const pickBodySchema = z.object({
  keepDomainIds: limitedList(z.array(z.string().min(1).max(64)), MAX_PICK_IDS),
});

/**
 * A pick is good when every ID is a live site of the account, no ID repeats
 * and the count fits `limit`. `exact` also demands that the count equals the
 * limit (a downgrade that drops sites). Returns a plain message, or null.
 */
export function checkPick(
  ids: readonly string[],
  liveIds: readonly string[],
  limit: number | null,
  exact: boolean,
): string | null {
  if (new Set(ids).size !== ids.length) return 'Each site can be picked once.';
  const live = new Set(liveIds);
  if (ids.some((id) => !live.has(id))) return 'One of the picked sites is not one of your sites.';
  if (limit !== null && ids.length > limit) {
    return `Your plan has ${limit} ${limit === 1 ? 'site' : 'sites'}. Pick no more than ${limit}.`;
  }
  if (exact && limit !== null && ids.length !== limit) {
    return `Pick exactly ${limit} ${limit === 1 ? 'site' : 'sites'} to keep.`;
  }
  return null;
}

/** 30 picks per account per hour. Keyed on the user, so it runs after auth. */
const pickLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  keyGenerator: (req) => req.account?.actorId ?? ipKeyGenerator(req.ip ?? ''),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (_req, res) =>
    res.status(429).json({
      code: 'RATE_LIMITED',
      error: 'You can pick sites 30 times an hour. Try again later.',
    }),
});

const router = Router();

router.post(
  '/pick',
  authenticateToken as any,
  requireOwner,
  pickLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: 'Not authenticated' });

    const body = pickBodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      return res
        .status(400)
        .json({ code: 'BAD_PICK', error: 'Send keepDomainIds as a list of site IDs.' });
    }
    const { keepDomainIds } = body.data;

    try {
      const limit = effectiveSiteLimit(
        resolveEffectivePlan(user.plan, user.role ?? undefined),
        user.trialEndsAt ?? null,
        new Date(),
      );
      const problem = checkPick(keepDomainIds, await listLiveSiteIds(user.id), limit, false);
      if (problem) return res.status(400).json({ code: 'BAD_PICK', error: problem });

      await saveSitePick(user.id, keepDomainIds);
      return res.json(await applySiteLimit(user.id));
    } catch (err: any) {
      console.error('[SitePick] Pick failed:', err?.message);
      return res.status(500).json({ error: 'Failed to save the picked sites' });
    }
  },
);

export default router;
