/**
 * The gap list and the content briefs (phase 3b). Paid plans only, with the same
 * guards and the same order of checks as aiVisibility.ts: the switch (404),
 * auth, the rate limit, the domain (404), the plan (403), then the rest.
 *
 *   GET   /api/domains/:id/ai-visibility/gaps             the list of the week and the briefs left (paid)
 *   POST  /api/domains/:id/ai-visibility/briefs           write a brief for one place, 10 an hour (paid)
 *   GET   /api/domains/:id/ai-visibility/briefs/:briefId  one brief (paid)
 *   PATCH /api/domains/:id/ai-visibility/briefs/:briefId  Done (with a URL) or Dismiss (paid)
 *
 * The data limiter is the one that the 3a routes use: a user has one data budget.
 * The log lines hold ids and error labels only.
 */
import { Router } from 'express';
import { z } from 'zod';
import { BRIEFS_PER_MONTH } from '@shared/aiGaps';
import { createTrackingLlm } from '../services/aiTracking/llm';
import {
  BriefError,
  createBrief,
  dismiss,
  getBrief,
  getGapList,
  markDone,
  nextMonthName,
  type BriefErrorCode,
} from '../services/aiGaps/briefs';
import { apiError, API_ERROR_CODES, type ApiErrorCode } from '../utils/apiResponse';
import {
  domainOf,
  guarded,
  invalidBody,
  limiterFor,
  ok,
  onActivePaidDomain,
  onPaidDomain,
  read,
} from './aiVisibilityGuards';

const router = Router();

const BASE = '/api/domains/:id/ai-visibility';
const uuid = z.string().uuid();

/** Each brief is one model call, so a brief has its own limit on top of the data limit. */
export const briefLimiter = limiterFor(
  60 * 60 * 1000,
  10,
  'You can get 10 plans an hour. Try again later.',
);

const makeBodySchema = z.object({ placeKey: z.string().min(1).max(2100) });
const patchBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('done'), resultUrl: z.string().max(2100).optional() }),
  z.object({ action: z.literal('dismiss') }),
]);

const noSuchBrief = (res: Parameters<typeof apiError>[0]) =>
  apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such plan.');

interface ErrorAnswer {
  status: number;
  code: ApiErrorCode;
  message: (now: Date) => string;
}

const ANSWERS: Record<BriefErrorCode, ErrorAnswer> = {
  LIMIT: {
    status: 409,
    code: API_ERROR_CODES.BRIEF_LIMIT,
    message: (now) =>
      `You used ${BRIEFS_PER_MONTH} plans for this site this month. Make the next one in ${nextMonthName(now)}.`,
  },
  OPEN_BRIEF: {
    status: 409,
    code: API_ERROR_CODES.BRIEF_EXISTS,
    message: () => 'This place has a plan already.',
  },
  NOT_IN_LIST: {
    status: 400,
    code: API_ERROR_CODES.NOT_A_GAP,
    message: () => 'This place is not in the list of this week.',
  },
  BUSY: {
    status: 409,
    code: API_ERROR_CODES.BRIEF_IN_PROGRESS,
    message: () => 'GenReady is writing a plan for this site. Wait until it ends.',
  },
  WRITE_FAILED: {
    status: 502,
    code: API_ERROR_CODES.BRIEF_FAILED,
    message: () => 'Could not write the plan. Try again in a few minutes. It does not count.',
  },
  NOT_FOUND: {
    status: 404,
    code: API_ERROR_CODES.NOT_FOUND,
    message: () => 'No such plan.',
  },
  NOT_OPEN: {
    status: 409,
    code: API_ERROR_CODES.BRIEF_NOT_OPEN,
    message: () => 'This plan is not open any more.',
  },
  URL_REQUIRED: {
    status: 400,
    code: API_ERROR_CODES.INVALID_URL,
    message: () => 'Add the link to what you made.',
  },
  URL_INVALID: {
    status: 400,
    code: API_ERROR_CODES.INVALID_URL,
    message: () => 'The link must start with http:// or https://.',
  },
  URL_WRONG_HOST: {
    status: 400,
    code: API_ERROR_CODES.INVALID_URL,
    message: () => 'The link is not on the right site for this plan.',
  },
  URL_WRONG_THREAD: {
    status: 400,
    code: API_ERROR_CODES.INVALID_URL,
    message: () => 'Use the link of your reply in this thread.',
  },
};

/** The status, code and text of a BriefError, or null for any other error. API v1 uses it too, so web and API answer alike. */
export function briefErrorAnswer(
  err: unknown,
): { status: number; code: ApiErrorCode; message: string } | null {
  if (!(err instanceof BriefError)) return null;
  const answer = ANSWERS[err.code];
  return { status: answer.status, code: answer.code, message: answer.message(new Date()) };
}

/** The answer for a BriefError. Any other error goes on to the handler guard. */
function answerFor(res: Parameters<typeof apiError>[0], err: unknown): void {
  const answer = briefErrorAnswer(err);
  if (!answer) throw err;
  apiError(res, answer.status, answer.code, answer.message);
}

router.get(
  `${BASE}/gaps`,
  ...onPaidDomain,
  read('the gap list', async (_req, res) =>
    ok(res, await getGapList(domainOf(res).id, new Date())),
  ),
);

/** It can take 2 minutes: AI_SETUP_MAX_MS in server/config/requestTimeouts.ts allows it. */
router.post(
  `${BASE}/briefs`,
  ...onActivePaidDomain,
  briefLimiter,
  guarded(
    'the brief',
    { status: 500, message: 'Could not make the plan. Try again later.' },
    async (req, res) => {
      const body = makeBodySchema.safeParse(req.body);
      if (!body.success) return invalidBody(res, body.error);
      const llm = createTrackingLlm();
      if (!llm) {
        const message = 'Plans are not available on this server.';
        return apiError(res, 503, API_ERROR_CODES.LLM_UNAVAILABLE, message);
      }
      try {
        const view = await createBrief(
          req.account!.ownerId,
          domainOf(res).id,
          body.data.placeKey,
          llm,
          new Date(),
        );
        ok(res, view);
      } catch (err) {
        // The request timeout can have answered already.
        if (res.headersSent) return;
        answerFor(res, err);
      }
    },
  ) as never,
);

router.get(
  `${BASE}/briefs/:briefId`,
  ...onPaidDomain,
  read('the brief', async (req, res) => {
    const id = uuid.safeParse(req.params.briefId);
    const view = id.success ? await getBrief(domainOf(res).id, id.data) : null;
    if (!view) return noSuchBrief(res);
    ok(res, view);
  }),
);

router.patch(
  `${BASE}/briefs/:briefId`,
  ...onPaidDomain,
  guarded(
    'the brief update',
    { status: 500, message: 'Could not save. Try again later.' },
    async (req, res) => {
      const id = uuid.safeParse(req.params.briefId);
      if (!id.success) return noSuchBrief(res);
      const body = patchBodySchema.safeParse(req.body);
      if (!body.success) return invalidBody(res, body.error);
      const domainId = domainOf(res).id;
      try {
        const view =
          body.data.action === 'done'
            ? await markDone(domainId, id.data, body.data.resultUrl?.trim() || null, new Date())
            : await dismiss(domainId, id.data, new Date());
        ok(res, view);
      } catch (err) {
        answerFor(res, err);
      }
    },
  ) as never,
);

export default router;
