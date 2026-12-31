/**
 * The AI visibility results, the list of the week and its plans on the versioned API (phase 3d).
 *
 *   GET   /domains/:id/visibility                  the tracking results (domain:read)
 *   GET   /domains/:id/visibility/list             the list of the week (domain:read)
 *   POST  /domains/:id/visibility/plans            make a plan for one place (content:write)
 *   GET   /domains/:id/visibility/plans/:planId    one plan (domain:read)
 *   PATCH /domains/:id/visibility/plans/:planId    Done or Dismiss (content:write)
 *
 * It calls the same services as routes/aiVisibility.ts and routes/aiGaps.ts, with the same checks. A
 * BriefError answers through briefErrorAnswer, so web and API give the same
 * status and text. Mounted onto apiV1.ts, so it inherits the credential check,
 * the rate limiter and usage logging by placement.
 *
 * The order of the checks: the scope, the id, the switch (404), the binding
 * (404), the owner (404), the plan (403). Another site, another user's site and
 * a missing site all answer the same 404, so an id is never confirmed. A plan
 * uses 1 of the 4 plans of the site in the month (a self-hosted copy has no
 * limit, and its owner pays for the model), so `content:write` is a scope
 * that keys and old OAuth grants do not carry unless they were given it.
 * Log lines hold ids and error labels only.
 */
import type { NextFunction, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { OVERVIEW_RANGES } from '@shared/aiVisibilityTypes';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { bindingAllowsDomainId, boundNotFound, resolveBinding } from '../middleware/domainBinding';
import { createBrief, dismiss, getBrief, getGapList, markDone } from '../services/aiGaps/briefs';
import { toVisibilityResults } from '../services/aiTracking/publicResults';
import { getOverview, getProfileView } from '../services/aiTracking/views';
import { createTrackingLlm } from '../services/aiTracking/llm';
import { errorLabel, hasTracking } from '../services/aiTracking/queue';
import { getDomain } from '../services/domainService';
import { DomainNotFoundError } from '../services/searchConsole/liveData';
import { apiError, apiResponse, API_ERROR_CODES, zodIssueDetails } from '../utils/apiResponse';
import { SITE_PAUSED_CODE, SITE_PAUSED_MESSAGE } from '../utils/sitePaused';
import { trackingGuard } from './aiVisibilityGuards';
import { briefErrorAnswer, briefLimiter } from './aiGaps';
import { pricingHint } from '../utils/pricingHint';

const router = Router();

const DOMAIN_READ = 'domain:read';
const CONTENT_WRITE = 'content:write';
const NO_SUCH_DOMAIN = 'No such domain.';

const uuid = z.string().uuid();
const rangeSchema = z.object({ range: z.enum(OVERVIEW_RANGES).default('12w') });
const makeBodySchema = z.object({ placeKey: z.string().min(1).max(2100) });
const patchBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('done'), resultUrl: z.string().max(2100).optional() }),
  z.object({ action: z.literal('dismiss') }),
]);

type Req = ApiKeyAuthenticatedRequest;

const noSuchPlan = (res: Response) =>
  apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such plan.');

/** The site of a request: set by `domainGate`, read by the handlers. */
const domainIdOf = (res: Response): string => res.locals.visibilityDomainId as string;

function requireUuidParam(req: Req, res: Response, next: NextFunction) {
  if (!uuid.safeParse(req.params.id).success) {
    return apiError(res, 400, API_ERROR_CODES.INVALID_ID, 'Invalid domain ID format');
  }
  next();
}

/** An async handler that never leaves a rejection: an error becomes one log line and one JSON error. */
function guarded(what: string, run: (req: Req, res: Response) => Promise<void>) {
  return async (req: Req, res: Response): Promise<void> => {
    try {
      await run(req, res);
    } catch (err) {
      // The request timeout can have answered already.
      if (res.headersSent) return;
      if (err instanceof DomainNotFoundError) {
        return void apiError(res, 404, API_ERROR_CODES.NOT_FOUND, NO_SUCH_DOMAIN);
      }
      const known = briefErrorAnswer(err);
      if (known) return apiError(res, known.status, known.code, known.message);
      console.error(`[ai-tracking] API v1 ${what} failed: ${errorLabel(err)}`);
      apiError(res, 500, API_ERROR_CODES.INTERNAL_ERROR, 'Could not complete the request.');
    }
  };
}

/** The binding, then the owner, then the plan. The 2 not-found answers are the same words. */
async function domainGate(req: Req, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    if (!bindingAllowsDomainId(await resolveBinding(req), id))
      return void boundNotFound(res, NO_SUCH_DOMAIN);
    const domain = await getDomain(id);
    if (!domain || domain.userId !== req.account!.ownerId) {
      return void apiError(res, 404, API_ERROR_CODES.NOT_FOUND, NO_SUCH_DOMAIN);
    }
    if (!hasTracking({ plan: req.account!.owner.plan ?? null, role: req.account!.owner.role })) {
      return void apiError(
        res,
        403,
        API_ERROR_CODES.PLAN_REQUIRED,
        `AI visibility tracking is part of the paid plans.${pricingHint('See')}`,
      );
    }
    res.locals.visibilityDomainId = domain.id;
    res.locals.visibilityPaused = Boolean(domain.pausedAt);
    res.locals.visibilityVerified = domain.verificationStatus === 'verified';
    next();
  } catch (err) {
    console.error(`[ai-tracking] API v1 the domain check failed: ${errorLabel(err)}`);
    if (!res.headersSent) {
      apiError(res, 503, API_ERROR_CODES.SERVICE_UNAVAILABLE, 'Could not load. Try again later.');
    }
  }
}

/** A paused site starts no paid work. The reads stay open. */
function refuseWhenPaused(_req: Req, res: Response, next: NextFunction) {
  if (!res.locals.visibilityPaused) return next();
  apiError(res, 409, SITE_PAUSED_CODE, SITE_PAUSED_MESSAGE);
}

const checks = (scope: string) => [
  requireScope(scope),
  requireUuidParam,
  trackingGuard,
  domainGate,
];

router.get(
  '/domains/:id/visibility',
  ...checks(DOMAIN_READ),
  guarded('the results', async (req, res) => {
    const query = rangeSchema.safeParse(req.query);
    if (!query.success) {
      return void apiError(
        res,
        400,
        API_ERROR_CODES.VALIDATION_ERROR,
        'The request is not valid.',
        zodIssueDetails(query.error),
      );
    }
    const domainId = domainIdOf(res);
    const [overview, profile] = await Promise.all([
      getOverview(req.account!.ownerId, domainId, query.data.range),
      // On a day of checks, an agent still gets the last answers.
      getProfileView(domainId, { finishedOnly: true }),
    ]);
    apiResponse(
      res,
      200,
      toVisibilityResults(overview, profile, res.locals.visibilityVerified === true),
    );
  }),
);

router.get(
  '/domains/:id/visibility/list',
  ...checks(DOMAIN_READ),
  guarded('the list', async (_req, res) => {
    apiResponse(res, 200, await getGapList(domainIdOf(res), new Date()));
  }),
);

/** It can take 2 minutes: the override in server/config/requestTimeouts.ts allows it. */
router.post(
  '/domains/:id/visibility/plans',
  ...checks(CONTENT_WRITE),
  refuseWhenPaused,
  briefLimiter,
  guarded('the plan', async (req, res) => {
    const body = makeBodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      return void apiError(
        res,
        400,
        API_ERROR_CODES.VALIDATION_ERROR,
        'The request is not valid.',
        zodIssueDetails(body.error),
      );
    }
    const llm = createTrackingLlm();
    if (!llm) {
      return void apiError(
        res,
        503,
        API_ERROR_CODES.LLM_UNAVAILABLE,
        'Plans are not available on this server.',
      );
    }
    const view = await createBrief(
      req.account!.ownerId,
      domainIdOf(res),
      body.data.placeKey,
      llm,
      new Date(),
    );
    apiResponse(res, 200, view);
  }),
);

router.get(
  '/domains/:id/visibility/plans/:planId',
  ...checks(DOMAIN_READ),
  guarded('the plan read', async (req, res) => {
    const id = uuid.safeParse(req.params.planId);
    const view = id.success ? await getBrief(domainIdOf(res), id.data) : null;
    if (!view) return void noSuchPlan(res);
    apiResponse(res, 200, view);
  }),
);

router.patch(
  '/domains/:id/visibility/plans/:planId',
  ...checks(CONTENT_WRITE),
  guarded('the plan update', async (req, res) => {
    const id = uuid.safeParse(req.params.planId);
    if (!id.success) return void noSuchPlan(res);
    const body = patchBodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      return void apiError(
        res,
        400,
        API_ERROR_CODES.VALIDATION_ERROR,
        'The request is not valid.',
        zodIssueDetails(body.error),
      );
    }
    const domainId = domainIdOf(res);
    const view =
      body.data.action === 'done'
        ? await markDone(domainId, id.data, body.data.resultUrl?.trim() || null, new Date())
        : await dismiss(domainId, id.data, new Date());
    apiResponse(res, 200, view);
  }),
);

export default router;
