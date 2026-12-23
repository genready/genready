/**
 * The clients of an agency and the client report on the versioned API (phase 3e).
 *
 *   GET /clients             the clients of the owner and their sites (domain:read)
 *   GET /clients/:id/report  the PDF report of one client (domain:read)
 *
 * Owner and member keys only. A client login never reaches here: its key is
 * refused earlier, and this router refuses a client account again. Mounted
 * onto apiV1.ts, so it inherits the credential check, the rate limiter and
 * usage logging by placement. The owner id always comes from the account of
 * the key, never from the request.
 *
 * The order of the checks: the scope (403), the role (403), the binding (404),
 * the plan (403 PLAN_REQUIRED), the id (400), the PDF limit (429). A client of
 * another owner and a missing client answer the same 404. Log lines hold the
 * action and the error class only.
 */
import type { NextFunction, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { isAgencyPlan } from '@shared/ee/agency';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../../middleware/apiKeyAuth';
import { boundNotFound, resolveBinding } from '../../middleware/domainBinding';
import { pdfExportLimiter } from '../../middleware/pdfRateLimit';
import { apiError, apiResponse, API_ERROR_CODES } from '../../utils/apiResponse';
import { listClients } from '../clients';
import { sendClientReport, type ReportAnswers } from './clientReport';

const router = Router();

const DOMAIN_READ = 'domain:read';
const NO_SUCH_CLIENT = 'No such client.';

const uuid = z.string().uuid();

type Req = ApiKeyAuthenticatedRequest;

/** The role, the binding, then the plan. */
async function agencyGate(req: Req, res: Response, next: NextFunction): Promise<void> {
  try {
    const account = req.account;
    if (!account || (account.role !== 'owner' && account.role !== 'member')) {
      return void apiError(
        res,
        403,
        API_ERROR_CODES.FORBIDDEN,
        'This login opens the client portal only.',
      );
    }
    // Clients are an account-wide resource: a key for one site sees none of them.
    if ((await resolveBinding(req)).domainId) return void boundNotFound(res);
    if (!isAgencyPlan(account.plan)) {
      return void apiError(
        res,
        403,
        API_ERROR_CODES.PLAN_REQUIRED,
        'Teams and clients are part of the Agency plan. See https://genready.ai/pricing.',
      );
    }
    next();
  } catch (err) {
    fail(res, 'the check', err);
  }
}

function fail(res: Response, what: string, err: unknown): void {
  console.error(`[ee] API v1 ${what} failed (${err instanceof Error ? err.name : 'unknown'})`);
  if (res.headersSent) return;
  apiError(res, 500, API_ERROR_CODES.INTERNAL_ERROR, 'Could not complete the request.');
}

function requireUuidParam(req: Req, res: Response, next: NextFunction): void {
  if (!uuid.safeParse(req.params.id).success) {
    return void apiError(res, 400, API_ERROR_CODES.INVALID_ID, 'Invalid client ID format');
  }
  next();
}

/** The answers of sendClientReport in the v1 envelope. */
const v1Answers: ReportAnswers = {
  notFound: (res) => apiError(res, 404, API_ERROR_CODES.NOT_FOUND, NO_SUCH_CLIENT),
  renderFailed: (res) => {
    // The request timeout may have answered 408 already.
    if (res.headersSent) return;
    apiError(res, 500, 'PDF_FAILED', 'Failed to generate PDF. Please try again.');
  },
};

router.get('/clients', requireScope(DOMAIN_READ), agencyGate, async (req: Req, res: Response) => {
  try {
    const clients = await listClients(req.account!.ownerId);
    // The list view holds logins and invites too. The API gives the sites only.
    apiResponse(res, 200, {
      clients: clients.map((c) => ({
        id: c.id,
        name: c.name,
        domainIds: c.domainIds,
        createdAt: c.createdAt,
      })),
    });
  } catch (err) {
    fail(res, 'the client list', err);
  }
});

router.get(
  '/clients/:id/report',
  requireScope(DOMAIN_READ),
  agencyGate,
  requireUuidParam,
  pdfExportLimiter,
  async (req: Req, res: Response) => {
    try {
      await sendClientReport(res, req.account!, req.params.id, v1Answers);
    } catch (err) {
      fail(res, 'the client report', err);
    }
  },
);

export default router;
