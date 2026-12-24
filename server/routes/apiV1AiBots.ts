/**
 * The AI bot visits of a site on the versioned API: the same view as routes/aiBots.ts.
 *
 *   GET /domains/:id/ai-bots    the 28-day view (domain:read)
 *
 * The order of the checks: the scope, the id (400), the switch (404), the binding and the owner
 * (404), the plan (403). A missing site, the site of another user and a site outside the binding
 * give the same answer, so an id is never confirmed. Mounted onto apiV1.ts, so it inherits the
 * credential check, the rate limiter and usage logging by placement.
 */
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { bindingAllowsDomainId, resolveBinding } from '../middleware/domainBinding';
import { errorLabel } from '../services/aiBots/connectionTokens';
import { getAiBotView, ownedDomain } from '../services/aiBots/view';
import { DomainNotFoundError } from '../services/searchConsole/liveData';
import { apiError, apiResponse, API_ERROR_CODES } from '../utils/apiResponse';
import { createLogger } from '../utils/logger';
import { cloudflareGuard, requireAiBots } from './aiBotGuards';

// Log lines hold ids and error labels only.
const log = createLogger('apiV1AiBots');
const router = Router();

type Req = ApiKeyAuthenticatedRequest;

function requireDomainId(req: Req, res: Response, next: NextFunction): void {
  if (z.string().uuid().safeParse(req.params.id).success) return next();
  apiError(res, 400, API_ERROR_CODES.INVALID_ID, 'Invalid domain ID format');
}

function sendError(res: Response, domainId: string, err: unknown): void {
  const noDomain = err instanceof DomainNotFoundError;
  if (!noDomain) log.error({ domainId, err: errorLabel(err) }, 'API v1 AI bot visits failed');
  // The request timeout can have answered already.
  if (res.headersSent) return;
  if (noDomain) return apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such domain.');
  apiError(
    res,
    503,
    API_ERROR_CODES.SERVICE_UNAVAILABLE,
    'AI bot visits are not available. Try again later.',
  );
}

/** The view checks the owner too, but the plan must not answer before this check. */
async function requireSite(req: Req, res: Response, next: NextFunction): Promise<void> {
  const { id } = req.params;
  try {
    if (!bindingAllowsDomainId(await resolveBinding(req), id)) throw new DomainNotFoundError();
    await ownedDomain(req.account!.ownerId, id);
  } catch (err) {
    return sendError(res, id, err);
  }
  if (!res.headersSent) next();
}

router.get(
  '/domains/:id/ai-bots',
  requireScope('domain:read'),
  requireDomainId,
  cloudflareGuard,
  requireSite,
  requireAiBots,
  async (req: Req, res: Response) => {
    const { id } = req.params;
    try {
      const view = await getAiBotView(req.account!.ownerId, id);
      if (!res.headersSent) apiResponse(res, 200, view);
    } catch (err) {
      sendError(res, id, err);
    }
  },
);

export default router;
