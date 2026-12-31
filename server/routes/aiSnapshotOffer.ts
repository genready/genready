/**
 * The free AI snapshot on a page report.
 *
 *   GET  /api/report/:jobId/ai-snapshot  what the reader can do, or the result (a visitor too)
 *   POST /api/report/:jobId/ai-snapshot  adds the site and starts the snapshot, 5 an hour
 *
 * Both answer a SnapshotOffer. A report that cannot start one answers the state
 * `hidden`, not an error: the page then shows no card. The rules are in
 * services/aiTracking/snapshotOffer.ts. The log lines hold error labels only.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { ServerEvent } from '@shared/analyticsEvents';
import type { SnapshotOffer } from '@shared/aiVisibilityTypes';
import { authenticateToken, optionalAuthenticateToken, type AuthenticatedRequest } from '../auth';
import { errorLabel } from '../services/aiTracking/queue';
import { readOffer, startOffer, type OfferViewer } from '../services/aiTracking/snapshotOffer';
import { trackEventOnce } from '../services/analyticsService';
import { apiError, apiRateLimited, API_ERROR_CODES } from '../utils/apiResponse';
import { getClientIpKey } from '../utils/clientIpKey';
import { COULD_NOT_LOAD, guarded, limiterFor, ok, trackingGuard } from './aiVisibilityGuards';

const router = Router();
const PATH = '/api/report/:jobId/ai-snapshot';
const READ_WINDOW_MS = 15 * 60 * 1000;

/** The card asks again while the snapshot runs. A visitor has no account, so the address counts. */
const readLimiter = rateLimit({
  windowMs: READ_WINDOW_MS,
  limit: 120,
  keyGenerator: (req) => req.account?.actorId ?? getClientIpKey(req),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (req, res) =>
    apiRateLimited(req, res, 'Too many requests. Try again later.', READ_WINDOW_MS / 1000),
});
const startLimiter = limiterFor(
  60 * 60 * 1000,
  5,
  'You can start an AI snapshot 5 times an hour. Try again later.',
);

function requireReportId(req: Request, res: Response, next: NextFunction): void {
  if (z.string().uuid().safeParse(req.params.jobId).success) return next();
  apiError(res, 400, API_ERROR_CODES.INVALID_ID, 'Invalid report ID format');
}

function viewerOf({ account }: AuthenticatedRequest): OfferViewer | null {
  if (!account) return null;
  const { plan, role, trialEndsAt } = account.owner;
  return {
    ownerId: account.ownerId,
    plan: plan ?? null,
    role,
    trialEndsAt: trialEndsAt ?? null,
  };
}

const noSuchReport = (res: Response) =>
  apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such report.');

/** Never delays or fails the answer. */
function countOnce(
  req: AuthenticatedRequest,
  eventType: ServerEvent,
  { site }: SnapshotOffer,
): void {
  if (!req.account) return;
  trackEventOnce({
    userId: req.account.actorId,
    eventType,
    eventData: { domainId: site?.id },
  }).catch((err) =>
    console.warn(`[ai-tracking] the event ${eventType} failed: ${errorLabel(err)}`),
  );
}

router.get(
  PATH,
  requireReportId,
  optionalAuthenticateToken as never,
  readLimiter,
  guarded('the snapshot offer', COULD_NOT_LOAD, async (req, res) => {
    const offer = await readOffer(viewerOf(req), req.params.jobId);
    if (!offer) return noSuchReport(res);
    if (offer.state === 'done') countOnce(req, 'ai_snapshot_seen', offer);
    ok(res, offer);
  }) as never,
);

router.post(
  PATH,
  requireReportId,
  trackingGuard,
  authenticateToken as never,
  startLimiter,
  guarded('the snapshot start', COULD_NOT_LOAD, async (req, res) => {
    const result = await startOffer(viewerOf(req)!, req.params.jobId);
    if (!result) return noSuchReport(res);
    if (result.started) countOnce(req, 'ai_snapshot_started', result.offer);
    ok(res, result.offer);
  }) as never,
);

export default router;
