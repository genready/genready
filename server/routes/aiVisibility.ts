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
import { Router, type Response } from 'express';
import { z } from 'zod';
import { AI_ENGINES, MAX_BRANDED_PROMPTS, SETUP_PROMPTS } from '@shared/aiTracking';
import {
  OVERVIEW_RANGES,
  profileSaveBodySchema,
  setupBodySchema,
  type ProfileSaveBody,
  type ProfileSaveResult,
  type SetupBody,
  type SetupDraft,
  type SnapshotView,
} from '@shared/aiVisibilityTypes';
import type { AuthenticatedRequest } from '../auth';
import { checkCountry, readCountries, supportedOrDefault } from '../services/aiTracking/countries';
import { draftSetup, SetupDraftError } from '../services/aiTracking/draft';
import { createTrackingLlm } from '../services/aiTracking/llm';
import {
  ProfileSaveError,
  recordSearchConsoleConsent,
  saveProfile,
} from '../services/aiTracking/profile';
import { collectSetupInputs, describeSetupSource } from '../services/aiTracking/setupInputs';
import { getSnapshotView, requestSnapshot } from '../services/aiTracking/snapshot';
import { getAnswer, getOverview, getProfileView } from '../services/aiTracking/views';
import { trackEvent, trackEventOnce } from '../services/analyticsService';
import { apiError, API_ERROR_CODES } from '../utils/apiResponse';
import {
  COULD_NOT_LOAD,
  domainOf,
  guarded,
  invalidBody,
  isPaid,
  limiterFor,
  noSuchDomain,
  ok,
  onDomain,
  onActivePaidDomain,
  onPaidDomain,
  read,
  requirePlan,
  sendEvent,
  signedIn,
} from './aiVisibilityGuards';

const router = Router();

const BASE = '/api/domains/:id/ai-visibility';
const COUNTRIES_PATH = '/api/ai-visibility/countries';
const uuid = z.string().uuid();

// The guards are in aiVisibilityGuards.ts. This limiter is only for the setup.
const setupLimiter = limiterFor(
  60 * 60 * 1000,
  5,
  'You can ask for new prompt suggestions 5 times an hour. Try again later.',
);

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
    ok(res, await getOverview(req.account!.ownerId, domainOf(res).id, range.data));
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
    ok(res, await describeSetupSource(req.account!.ownerId, domainOf(res).id)),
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
  { useSearchConsole, pages }: SetupBody,
): Promise<void> {
  const { id: domainId } = domainOf(res);
  // First: collectSetupInputs reads Search Console only with a stored consent.
  if (useSearchConsole) await recordSearchConsoleConsent(domainId);
  const inputs = await collectSetupInputs(req.account!.ownerId, domainId, {
    useSearchConsole,
    pages,
  });
  // One missing page is enough: the user decides what to read, before the paid work starts.
  if (pages?.some((url) => !inputs.pages.some((page) => page.url === url))) {
    const message =
      'The site has a newer scan without some of these pages. Choose the pages again.';
    return apiError(res, 409, API_ERROR_CODES.PAGES_CHANGED, message);
  }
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
  ...onActivePaidDomain,
  setupLimiter,
  guarded(
    'the setup',
    { status: 500, message: 'Could not prepare the setup. Try again later.' },
    async (req, res) => {
      const body = setupBodySchema.safeParse(req.body);
      if (!body.success) return invalidBody(res, body.error);
      const domain = domainOf(res);
      if (domain.verificationStatus !== 'verified') {
        const message = 'Verify this site before you set up the tracking.';
        return apiError(res, 400, API_ERROR_CODES.DOMAIN_NOT_VERIFIED, message);
      }
      const llm = createTrackingLlm();
      if (!llm) {
        const message = 'Prompt suggestions are not available on this server.';
        return apiError(res, 503, API_ERROR_CODES.LLM_UNAVAILABLE, message);
      }
      if (setupsRunning.has(domain.id)) {
        const message = 'The setup of this site is already running. Wait until it ends.';
        return apiError(res, 409, API_ERROR_CODES.SETUP_IN_PROGRESS, message);
      }
      setupsRunning.add(domain.id);
      try {
        await makeDraft(req, res, llm, body.data);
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
      const saved = await trySave(req.account!.ownerId, domainId, body.data, res);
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
    await requestSnapshot(req.account!.ownerId, domainId);
    const view = await getSnapshotView(req.account!.ownerId, domainId);
    if (view.status === 'done') sendEvent(trackEventOnce, req, res, 'ai_snapshot_seen');
    ok(res, view);
  }),
);

export default router;
