import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { optionalAuthenticateToken, type AuthenticatedRequest } from '../auth';
import { getClientIp, handleRateLimitViolation } from '../middleware/securityMiddleware';
import { trackEvent } from '../services/analyticsService';
import { requestSignals } from '../services/traffic';
import { CLIENT_ERROR_EVENT, clientErrorSchema } from '@shared/clientErrors';
import { getClientIpKey } from '../utils/clientIpKey';
import { redactSecretPath, redactSecretPathsDeep } from '@shared/redactSecretPath';

const router = Router();

// A broken page can throw in a loop. The client sends at most 5 reports per
// page load; this caps what one address can store.
const clientErrorLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => getClientIpKey(req),
  handler: async (req, res) => {
    await handleRateLimitViolation(req);
    res.status(429).json({ message: 'Too many error reports.' });
  },
});

/**
 * POST /api/client-errors: an error from a visitor's browser. It is stored as
 * a `client_error` app event (shown in Admin > Analytics) and written to the
 * server log, so a crash in the browser is no longer seen only by the person
 * it happened to.
 */
router.post(
  '/api/client-errors',
  optionalAuthenticateToken as any,
  clientErrorLimiter,
  (req, res: Response) => {
    const parsed = clientErrorSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid error report' });
    }
    const report = parsed.data;
    const authReq = req as AuthenticatedRequest;
    const userAgent = req.headers['user-agent'];

    // The schema already scrubs every field. This second pass keeps an invite
    // token out of the log and the stored event even if the schema changes.
    console.warn(
      redactSecretPath(
        `[client-error] ${report.kind} on ${report.path}: ${report.message.slice(0, 200)}`,
      ),
    );
    trackEvent({
      userId: authReq.account?.actorId,
      eventType: CLIENT_ERROR_EVENT,
      eventData: redactSecretPathsDeep(report),
      ipAddress: getClientIp(req),
      userAgent: Array.isArray(userAgent) ? userAgent[0] : userAgent,
      signals: requestSignals(req),
    }).catch((err) => console.error('Failed to store client error:', err));

    return res.status(204).end();
  },
);

export default router;
