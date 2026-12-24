/**
 * The AI bot visits of one site, for the owner and the team members of an account whose plan has
 * `analytics.aiBots`.
 *
 *   GET    /api/domains/:id/ai-bots                the 28-day view
 *   PUT    /api/domains/:id/ai-bots/blocks/:bot    "I block this on purpose"
 *   DELETE /api/domains/:id/ai-bots/blocks/:bot    takes the mark away
 *
 * The paths are longer than any path of the domains router, so neither shadows the other.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { errorLabel } from '../services/aiBots/connectionTokens';
import { UnknownBotError, getAiBotView, setIntentionalBlock } from '../services/aiBots/view';
import { DomainNotFoundError } from '../services/searchConsole/liveData';
import { apiError, API_ERROR_CODES } from '../utils/apiResponse';
import { createLogger } from '../utils/logger';
import { aiBotsLimiter, cloudflareGuard, requireAiBots, sendOk } from './aiBotGuards';

// Log lines hold ids and error labels only.
const log = createLogger('aiBotsRoutes');
const router = Router();

const VIEW_PATH = '/api/domains/:id/ai-bots';
const BLOCK_PATH = `${VIEW_PATH}/blocks/:bot`;

/** The data is private: no proxy and no browser cache may store an answer. */
function neverStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
}

const notFound = (res: Response) =>
  apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such domain.');

/** An id that is no UUID would be an error in the database. */
function requireDomainId(req: Request, res: Response, next: NextFunction): void {
  if (z.string().uuid().safeParse(req.params.id).success) return next();
  notFound(res);
}

/** Never a raw 500: the dashboard shows "Could not load" for the envelope. */
function sendError(res: Response, domainId: string, err: unknown): void {
  const noDomain = err instanceof DomainNotFoundError;
  const noBot = err instanceof UnknownBotError;
  if (!noDomain && !noBot) {
    log.error({ domainId, err: errorLabel(err) }, 'AI bot visits route failed');
  }
  // The request timeout can have answered already.
  if (res.headersSent) return;
  if (noDomain) return notFound(res);
  if (noBot) return apiError(res, 400, API_ERROR_CODES.VALIDATION_ERROR, 'Unknown bot.');
  apiError(
    res,
    503,
    API_ERROR_CODES.SERVICE_UNAVAILABLE,
    'AI bot visits are not available. Try again later.',
  );
}

const access = [authenticateToken as never, requireAiBots, aiBotsLimiter, requireDomainId];

router.use(VIEW_PATH, cloudflareGuard, neverStore);

router.get(VIEW_PATH, ...access, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    sendOk(res, await getAiBotView(req.account!.ownerId, id));
  } catch (err) {
    sendError(res, id, err);
  }
});

const setBlock = (on: boolean) => async (req: AuthenticatedRequest, res: Response) => {
  const { id, bot } = req.params;
  const { ownerId, actorId } = req.account!;
  try {
    await setIntentionalBlock(ownerId, id, bot, actorId, on);
    sendOk(res);
  } catch (err) {
    sendError(res, id, err);
  }
};
router.put(BLOCK_PATH, ...access, setBlock(true));
router.delete(BLOCK_PATH, ...access, setBlock(false));

export default router;
