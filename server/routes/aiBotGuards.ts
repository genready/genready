/**
 * The guards and limiters that cloudflare.ts and aiBots.ts share. The order of the checks is the
 * same on every route: the switch, auth, the owner, the plan, the rate limit.
 */
import type { NextFunction, Request, Response } from 'express';
import { hasFeature } from '@shared/plans';
import { cloudflareState } from '../services/aiBots/cloudflareClient';
import { apiError, API_ERROR_CODES } from '../utils/apiResponse';
import { limiterFor } from './aiVisibilityGuards';

/** The client hides every AI bot panel on this code. */
export const CLOUDFLARE_DISABLED = 'CLOUDFLARE_DISABLED';

export function cloudflareGuard(_req: Request, res: Response, next: NextFunction): void {
  if (cloudflareState() === 'enabled') return next();
  apiError(res, 404, CLOUDFLARE_DISABLED, 'The Cloudflare connection is turned off.');
}

/** The plan of the account counts, not the plan of the member. Runs after authenticateToken. */
export function requireAiBots(req: Request, res: Response, next: NextFunction): void {
  if (hasFeature(req.account?.plan, 'analytics.aiBots')) return next();
  apiError(res, 403, API_ERROR_CODES.PLAN_REQUIRED, 'AI bot visits are not part of your plan.');
}

const WINDOW_MS = 15 * 60 * 1000;
export const oauthLimiter = limiterFor(
  WINDOW_MS,
  20,
  'Too many Cloudflare connection attempts. Try again later.',
);
/** One budget for the connections, the bot visits and the blocks. */
export const aiBotsLimiter = limiterFor(
  WINDOW_MS,
  120,
  'Too many requests for AI bot visits. Try again later.',
);

/** `{ success: true, data }`, unless the request timeout answered already. */
export function sendOk(res: Response, data?: unknown): void {
  if (!res.headersSent) res.json({ success: true, data });
}
