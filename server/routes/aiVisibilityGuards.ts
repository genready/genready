/**
 * The guards, limiters and response helpers that the AI visibility routers share
 * (aiVisibility.ts, aiGaps.ts). The order of the checks is the same on every
 * route: the switch, auth, the rate limit, the domain, the plan. The header of
 * aiVisibility.ts describes it.
 */
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { ServerEvent } from '@shared/analyticsEvents';
import type { Domain } from '@shared/schemas/domains';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { aiTrackingState } from '../services/aiTracking/config';
import { errorLabel, hasTracking } from '../services/aiTracking/queue';
import type { trackEventOnce } from '../services/analyticsService';
import { getDomain } from '../services/domainService';
import { DomainNotFoundError } from '../services/searchConsole/liveData';
import { apiError, apiRateLimited, API_ERROR_CODES, zodIssueDetails } from '../utils/apiResponse';
import { SITE_PAUSED_CODE, SITE_PAUSED_MESSAGE } from '../utils/sitePaused';
import { pricingHint } from '../utils/pricingHint';

const uuid = z.string().uuid();

export function trackingGuard(_req: Request, res: Response, next: NextFunction): void {
  const state = aiTrackingState();
  if (state === 'enabled') return next();
  if (state === 'disabled') {
    // The client hides the section on this code.
    return apiError(
      res,
      404,
      API_ERROR_CODES.AI_TRACKING_DISABLED,
      'AI visibility tracking is turned off.',
    );
  }
  return apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'There is no API endpoint at this path.');
}

/** Keyed on the user, so it runs after authenticateToken. */
export const limiterFor = (windowMs: number, limit: number, message: string) =>
  rateLimit({
    windowMs,
    limit,
    keyGenerator: (req) => req.account!.actorId,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    validate: { trustProxy: false },
    handler: (req, res) => apiRateLimited(req, res, message, windowMs / 1000),
  });

export const dataLimiter = limiterFor(
  15 * 60 * 1000,
  120,
  'Too many AI visibility requests. Try again later.',
);
export function noSuchDomain(res: Response): void {
  apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such domain.');
}

export type Handler = (req: AuthenticatedRequest, res: Response) => Promise<void>;

/**
 * Runs an async handler. An error becomes one log line and one JSON error, so
 * nothing is ever an unhandled rejection. `failure` is the answer for an error
 * that the handler does not know.
 */
export function guarded(
  what: string,
  failure: { status: 500 | 503; message: string },
  run: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>,
) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      await run(req, res, next);
    } catch (err) {
      if (!(err instanceof DomainNotFoundError)) {
        console.error(`[ai-tracking] ${what} failed: ${errorLabel(err)}`);
      }
      // The request timeout can have answered already.
      if (res.headersSent) return;
      if (err instanceof DomainNotFoundError) return noSuchDomain(res);
      const code =
        failure.status === 503
          ? API_ERROR_CODES.SERVICE_UNAVAILABLE
          : API_ERROR_CODES.INTERNAL_ERROR;
      apiError(res, failure.status, code, failure.message);
    }
  };
}

export const COULD_NOT_LOAD = { status: 503, message: 'Could not load. Try again later.' } as const;

/** Puts the live domain of the user in res.locals. Another user's domain is also a 404: a 403 would confirm the id. */
const loadDomain = guarded('the domain check', COULD_NOT_LOAD, async (req, res, next) => {
  const id = uuid.safeParse(req.params.id);
  const domain = id.success ? await getDomain(id.data) : null;
  if (!domain || domain.userId !== req.account!.ownerId) return noSuchDomain(res);
  res.locals.domain = domain;
  next();
});

export const domainOf = (res: Response) => res.locals.domain as Domain;

export const isPaid = ({ account }: AuthenticatedRequest) =>
  hasTracking({ plan: account!.owner.plan ?? null, role: account!.owner.role });

export function requirePlan(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (isPaid(req)) return next();
  apiError(
    res,
    403,
    API_ERROR_CODES.PLAN_REQUIRED,
    `AI visibility tracking is part of the paid plans.${pricingHint('See')}`,
  );
}

/**
 * A paused site (plan limit) starts no paid work. Put after loadDomain on every
 * route that starts LLM or vendor work. The reads stay open.
 */
export function refuseWhenPaused(
  _req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  if (!domainOf(res).pausedAt) return next();
  apiError(res, 409, SITE_PAUSED_CODE, SITE_PAUSED_MESSAGE);
}

export const signedIn = [trackingGuard, authenticateToken as never, dataLimiter] as const;
export const onDomain = [...signedIn, loadDomain as never] as const;
export const onPaidDomain = [...onDomain, requirePlan as never] as const;
/** A paid domain that is not paused: for the routes that start LLM or vendor work. */
export const onActivePaidDomain = [...onPaidDomain, refuseWhenPaused as never] as const;

export const ok = (res: Response, data: unknown) => void res.json({ success: true, data });

export const read = (what: string, run: Handler) => guarded(what, COULD_NOT_LOAD, run) as never;

export function invalidBody(res: Response, error: z.ZodError): void {
  apiError(
    res,
    400,
    API_ERROR_CODES.VALIDATION_ERROR,
    'The request is not valid.',
    zodIssueDetails(error),
  );
}

/** Never delays or fails the answer. */
export function sendEvent(
  send: typeof trackEventOnce,
  req: AuthenticatedRequest,
  res: Response,
  eventType: ServerEvent,
): void {
  send({
    userId: req.account!.actorId,
    eventType,
    eventData: { domainId: domainOf(res).id },
  }).catch((err) =>
    console.warn(`[ai-tracking] the event ${eventType} failed: ${errorLabel(err)}`),
  );
}
