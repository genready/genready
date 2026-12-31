import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { optionalAuthenticateToken, type AuthenticatedRequest } from '../auth';
import { handleRateLimitViolation } from '../middleware/securityMiddleware';
import { recordError } from '../services/errorTracking';
import { visitorOf } from '../services/visitor';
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
    // A form on another site can send the other types without a question of the browser.
    if (!req.is('application/json')) {
      return res.status(415).json({ message: 'Send JSON' });
    }
    const parsed = clientErrorSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid error report' });
    }
    const report = parsed.data;
    const authReq = req as AuthenticatedRequest;

    // The schema already scrubs every field. This second pass keeps an invite
    // token out of the log and the stored event even if the schema changes.
    console.warn(
      redactSecretPath(
        `[client-error] ${report.kind} on ${report.path}: ${report.message.slice(0, 200).replace(/\s+/g, ' ')}`,
      ),
    );
    void recordError({
      userId: authReq.account?.actorId,
      eventType: CLIENT_ERROR_EVENT,
      eventData: redactSecretPathsDeep(report),
      ...visitorOf(req),
    });

    return res.status(204).end();
  },
);

export default router;
