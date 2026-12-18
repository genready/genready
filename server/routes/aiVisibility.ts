/**
 * AI visibility tracking: the dashboard data, the prompt setup and the free snapshot.
 *
 *   GET  /api/domains/:id/ai-visibility                   the overview (paid)
 *   GET  /api/domains/:id/ai-visibility/prompts           the settings and the prompts (paid)
 *   GET  /api/domains/:id/ai-visibility/answers/:runId    one answer and its sources (paid)
 *   GET  /api/domains/:id/ai-visibility/setup-source      what the setup reads (paid)
 *   POST /api/domains/:id/ai-visibility/setup             a draft of the prompts (paid)
 *   PUT  /api/domains/:id/ai-visibility/profile           save the reviewed prompts (paid)
 *   GET  /api/domains/:id/ai-visibility/snapshot          the free snapshot (any plan)
 *   GET  /api/ai-visibility/countries                     the countries of the setup (paid)
 *
 * The order of the checks is the same on every route: the switch (404, before
 * auth, so the feature does not show to anyone), auth, the rate limit, the
 * domain (404), the plan (403), then the rest. The services trust the domain id,
 * so no service is called before the owner is checked. The log lines hold ids
 * and error labels only.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { AI_ENGINES, MAX_BRANDED_PROMPTS, SETUP_PROMPTS } from '@shared/aiTracking';
import {
  OVERVIEW_RANGES,
  profileSaveBodySchema,
  setupBodySchema,
  type ProfileSaveBody,
  type ProfileSaveResult,
  type SetupDraft,
  type SnapshotView,
} from '@shared/aiVisibilityTypes';
import type { Domain } from '@shared/schemas/domains';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { aiTrackingState } from '../services/aiTracking/config';
import { checkCountry, readCountries, supportedOrDefault } from '../services/aiTracking/countries';
import { draftSetup, SetupDraftError } from '../services/aiTracking/draft';
import { createTrackingLlm } from '../services/aiTracking/llm';
import {
  ProfileSaveError,
  recordSearchConsoleConsent,
  saveProfile,
} from '../services/aiTracking/profile';
import { errorLabel, hasTracking } from '../services/aiTracking/queue';
import { collectSetupInputs, describeSetupSource } from '../services/aiTracking/setupInputs';
import { getSnapshotView, requestSnapshot } from '../services/aiTracking/snapshot';
import { getAnswer, getOverview, getProfileView } from '../services/aiTracking/views';
import { trackEvent, trackEventOnce } from '../services/analyticsService';
import { getDomain } from '../services/domainService';
import { DomainNotFoundError } from '../services/searchConsole/liveData';
import { apiError, apiRateLimited, API_ERROR_CODES, zodIssueDetails } from '../utils/apiResponse';

const router = Router();

const BASE = '/api/domains/:id/ai-visibility';
const COUNTRIES_PATH = '/api/ai-visibility/countries';
const uuid = z.string().uuid();

// --- Guards -----------------------------------------------------------------------

function trackingGuard(_req: Request, res: Response, next: NextFunction): void {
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
const limiterFor = (windowMs: number, limit: number, message: string) =>
  rateLimit({
    windowMs,
    limit,
    keyGenerator: (req) => (req as unknown as AuthenticatedRequest).user!.id,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    validate: { trustProxy: false },
    handler: (req, res) => apiRateLimited(req, res, message, windowMs / 1000),
  });

const dataLimiter = limiterFor(
  15 * 60 * 1000,
  120,
  'Too many AI visibility requests. Try again later.',
);
const setupLimiter = limiterFor(
  60 * 60 * 1000,
  5,
  'You can ask for new prompt suggestions 5 times an hour. Try again later.',
);

function noSuchDomain(res: Response): void {
  apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such domain.');
}

type Handler = (req: AuthenticatedRequest, res: Response) => Promise<void>;

/**
 * Runs an async handler. An error becomes one log line and one JSON error, so
 * nothing is ever an unhandled rejection. `failure` is the answer for an error
 * that the handler does not know.
 */
function guarded(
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

const COULD_NOT_LOAD = { status: 503, message: 'Could not load. Try again later.' } as const;

/** Puts the live domain of the user in res.locals. Another user's domain is also a 404: a 403 would confirm the id. */
const loadDomain = guarded('the domain check', COULD_NOT_LOAD, async (req, res, next) => {
  const id = uuid.safeParse(req.params.id);
  const domain = id.success ? await getDomain(id.data) : null;
  if (!domain || domain.userId !== req.user!.id) return noSuchDomain(res);
  res.locals.domain = domain;
  next();
});

const domainOf = (res: Response) => res.locals.domain as Domain;

const isPaid = ({ user }: AuthenticatedRequest) =>
  hasTracking({ plan: user!.plan ?? null, role: user!.role });

function requirePlan(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (isPaid(req)) return next();
  apiError(
    res,
    403,
    API_ERROR_CODES.PLAN_REQUIRED,
    'AI visibility tracking is part of the paid plans. See https://genready.ai/pricing.',
  );
}

const signedIn = [trackingGuard, authenticateToken as never, dataLimiter] as const;
const onDomain = [...signedIn, loadDomain as never] as const;
const onPaidDomain = [...onDomain, requirePlan as never] as const;

const ok = (res: Response, data: unknown) => void res.json({ success: true, data });

const read = (what: string, run: Handler) => guarded(what, COULD_NOT_LOAD, run) as never;

function invalidBody(res: Response, error: z.ZodError): void {
  apiError(
    res,
    400,
    API_ERROR_CODES.VALIDATION_ERROR,
    'The request is not valid.',
    zodIssueDetails(error),
  );
}

/** Never delays or fails the answer. */
function sendEvent(
  send: typeof trackEventOnce,
  req: AuthenticatedRequest,
  res: Response,
  eventType: string,
): void {
  send({ userId: req.user!.id, eventType, eventData: { domainId: domainOf(res).id } }).catch(
    (err) => console.warn(`[ai-tracking] the event ${eventType} failed: ${errorLabel(err)}`),
  );
}

// --- Read ---------------------------------------------------------------------------

const rangeSchema = z.enum(OVERVIEW_RANGES).default('12w');

router.get(
  BASE,
  ...onPaidDomain,
  read('the overview', async (req, res) => {
    const range = rangeSchema.safeParse(req.query.range);
    if (!range.success) {
      const message = `range must be one of ${OVERVIEW_RANGES.join(', ')}.`;
      return apiError(res, 400, API_ERROR_CODES.VALIDATION_ERROR, message);
    }
    ok(res, await getOverview(req.user!.id, domainOf(res).id, range.data));
  }),
);

router.get(
  `${BASE}/prompts`,
  ...onPaidDomain,
  read('the prompts', async (_req, res) => ok(res, await getProfileView(domainOf(res).id))),
);

router.get(
  `${BASE}/answers/:runId`,
  ...onPaidDomain,
  read('the answer', async (req, res) => {
    const runId = uuid.safeParse(req.params.runId);
    const answer = runId.success ? await getAnswer(domainOf(res).id, runId.data) : null;
    if (!answer) return apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such answer.');
    ok(res, answer);
  }),
);

router.get(
  `${BASE}/setup-source`,
  ...onPaidDomain,
  read('the setup source', async (req, res) =>
    ok(res, await describeSetupSource(req.user!.id, domainOf(res).id)),
  ),
);

router.get(
  COUNTRIES_PATH,
  ...signedIn,
  requirePlan as never,
  read('the countries', async (_req, res) => {
    const countries = await readCountries();
    if (countries) return ok(res, countries);
    apiError(res, 503, API_ERROR_CODES.SERVICE_UNAVAILABLE, COULD_NOT_LOAD.message);
  }),
);

// --- Setup --------------------------------------------------------------------------

/**
 * The domains with a setup that runs now. Memory is enough: the server is one
 * process, and after a restart no setup runs.
 */
const setupsRunning = new Set<string>();

async function makeDraft(
  req: AuthenticatedRequest,
  res: Response,
  llm: NonNullable<ReturnType<typeof createTrackingLlm>>,
  useSearchConsole: boolean,
): Promise<void> {
  const { id: domainId } = domainOf(res);
  // First: collectSetupInputs reads Search Console only with a stored consent.
  if (useSearchConsole) await recordSearchConsoleConsent(domainId);
  const inputs = await collectSetupInputs(req.user!.id, domainId, { useSearchConsole });
  if (inputs.pages.length === 0) {
    return apiError(
      res,
      409,
      API_ERROR_CODES.SCAN_REQUIRED,
      'Scan this site first. The prompt suggestions are made from the text of its pages.',
    );
  }
  sendEvent(trackEvent, req, res, 'ai_tracking_setup_started');
  try {
    const draft = await draftSetup(inputs, llm, SETUP_PROMPTS);
    const checked: SetupDraft = { ...draft, country: await supportedOrDefault(draft.country) };
    ok(res, checked);
  } catch (err) {
    // draftSetup has logged the reason.
    if (!(err instanceof SetupDraftError)) throw err;
    if (res.headersSent) return;
    apiError(
      res,
      502,
      API_ERROR_CODES.DRAFT_FAILED,
      'Could not make the prompt suggestions. Try again in a few minutes.',
    );
  }
}

/** It can take 2 minutes: AI_SETUP_MAX_MS in server/config/requestTimeouts.ts allows it. */
router.post(
  `${BASE}/setup`,
  ...onPaidDomain,
  setupLimiter,
  guarded(
    'the setup',
    { status: 500, message: 'Could not prepare the setup. Try again later.' },
    async (req, res) => {
      const body = setupBodySchema.safeParse(req.body);
      if (!body.success) return invalidBody(res, body.error);
      const domain = domainOf(res);
      if (domain.verificationStatus !== 'verified') {
        const message = 'Verify this domain before you set up the tracking.';
        return apiError(res, 400, API_ERROR_CODES.DOMAIN_NOT_VERIFIED, message);
      }
      const llm = createTrackingLlm();
      if (!llm) {
        const message = 'Prompt suggestions are not available on this server.';
        return apiError(res, 503, API_ERROR_CODES.LLM_UNAVAILABLE, message);
      }
      if (setupsRunning.has(domain.id)) {
        const message = 'The setup of this domain is already running. Wait until it ends.';
        return apiError(res, 409, API_ERROR_CODES.SETUP_IN_PROGRESS, message);
      }
      setupsRunning.add(domain.id);
      try {
        await makeDraft(req, res, llm, body.data.useSearchConsole);
      } finally {
        setupsRunning.delete(domain.id);
      }
    },
  ) as never,
);

/** The saved profile, or null after an error answer. */
async function trySave(
  userId: string,
  domainId: string,
  body: ProfileSaveBody,
  res: Response,
): Promise<ProfileSaveResult | null> {
  try {
    return await saveProfile(userId, domainId, body);
  } catch (err) {
    if (!(err instanceof ProfileSaveError)) throw err;
    if (err.code === 'NOT_FOUND') noSuchDomain(res);
    else {
      const message = `At most ${MAX_BRANDED_PROMPTS} prompts can contain a brand name. Change or remove the others.`;
      apiError(res, 400, API_ERROR_CODES.TOO_MANY_BRANDED, message);
    }
    return null;
  }
}

router.put(
  `${BASE}/profile`,
  ...onPaidDomain,
  guarded(
    'the save',
    { status: 500, message: 'Could not save. Try again later.' },
    async (req, res) => {
      const body = profileSaveBodySchema.safeParse(req.body);
      if (!body.success) return invalidBody(res, body.error);
      const { id: domainId } = domainOf(res);
      const country = await checkCountry(domainId, body.data.country);
      if (country === 'unsupported') {
        const message = 'Not every AI engine supports this country. Select another one.';
        return apiError(res, 400, API_ERROR_CODES.INVALID_COUNTRY, message);
      }
      if (country === 'unknown') {
        const message = 'Could not check the country. Try again in a few minutes.';
        return apiError(res, 503, API_ERROR_CODES.SERVICE_UNAVAILABLE, message);
      }
      const saved = await trySave(req.user!.id, domainId, body.data, res);
      if (!saved) return;
      const event = saved.activated ? 'ai_tracking_activated' : 'ai_tracking_prompts_edited';
      sendEvent(trackEvent, req, res, event);
      ok(res, saved);
    },
  ) as never,
);

// --- Snapshot -------------------------------------------------------------------------

const NO_SNAPSHOT: SnapshotView = {
  status: 'not_eligible',
  answers: 0,
  mentioned: 0,
  engines: AI_ENGINES.map((engine) => ({ engine, answers: 0, mentioned: 0 })),
  prompts: [],
};

router.get(
  `${BASE}/snapshot`,
  ...onDomain,
  read('the snapshot', async (req, res) => {
    // A paid owner has the tracking, also when the account had a snapshot before.
    if (isPaid(req)) return ok(res, NO_SNAPSHOT);
    const { id: domainId } = domainOf(res);
    await requestSnapshot(req.user!.id, domainId);
    const view = await getSnapshotView(req.user!.id, domainId);
    if (view.status === 'done') sendEvent(trackEventOnce, req, res, 'ai_snapshot_seen');
    ok(res, view);
  }),
);

export default router;
