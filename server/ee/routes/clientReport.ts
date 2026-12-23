import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../../auth';
import { pdfExportLimiter } from '../../middleware/pdfRateLimit';
import { readRenderCache, renderPdf, type RenderPdfOptions } from '../../services/pdfRender';
import { resolveBranding } from '../../utils/pdfBranding';
import { requireAgencyPlan, requireClient, requireTeamRole, type Account } from '../account';
import {
  buildClientReportData,
  clientNameOf,
  clientReportVersion,
  reportPeriods,
} from '../clientReport';
import { buildClientReportPrintPath, clientReportFilename } from '../clientReportPath';
import { createGate, createKeyedGate } from '../gate';
import { signPrintToken, verifyPrintToken } from '../printToken';
import { answerError, notFound } from './answer';

/**
 * The client report: the data for the print page and the PDF endpoints. See
 * ../printToken.ts for the token. Every route reads stored results only.
 */
export const clientReportRouter = Router();

const uuid = z.string().uuid();
export const PRINT_TOKEN_COOKIE = 'client-report-token';
/**
 * The time budget of one render inside CLIENT_REPORT_MAX_MS (60 s): up to 40 s
 * for the page to load, up to 15 s for the ready flag, and the rest (5 s) for
 * the version read and page.pdf().
 */
const GOTO_TIMEOUT_MS = 40_000;

/**
 * At most 2 report builds at once in this process. A build of 50 sites runs
 * about 360 queries, and the pool of 20 connections serves every other request.
 * A caller above the limit waits. The request timeout bounds the wait: a
 * caller whose request already ended does not build.
 */
export const reportBuildGate = createGate(2);

/**
 * One render at a time for each owner. A burst of downloads of one agency
 * (for example from API v1) then holds one build slot at most, and the
 * renders of other agencies do not wait behind all of it. The wait is
 * before the headless page opens, so it is bounded by the request timeout
 * and not by the 15 s ready wait of the page.
 */
const ownerRenders = createKeyedGate(1);

const NO_CLIENT = 'This client was not found.';

/** The request ended before its render could start. Nobody waits for the answer. */
class RequestGone extends Error {}

/** The path of the print token cookie: the headless page sends it to the print data route only. */
export const PRINT_TOKEN_PATH = '/api/ee/print/client-report/';

/**
 * True when nobody waits for the answer any more: the response was sent (the
 * request timeout answered 408) or its connection closed. Not req.destroyed:
 * since Node 16 that is true once the request body is read, also on a live
 * request.
 */
export function requestIsGone(req: Request, res: Response): boolean {
  return (
    res.headersSent || res.writableEnded || res.destroyed || res.closed || !!req.socket?.destroyed
  );
}

/**
 * The print data. No session middleware: the headless browser has no login,
 * only the token in its cookie. One 404 for a missing, bad, old or wrong
 * token, an id that is not a uuid, and a client that is gone.
 */
clientReportRouter.get('/api/ee/print/client-report/:clientId', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const miss = () => notFound(res, 'NOT_FOUND', 'Not found');
  const clientId = uuid.safeParse(req.params.clientId);
  const value = (req.cookies as Record<string, unknown> | undefined)?.[PRINT_TOKEN_COOKIE];
  if (!clientId.success || typeof value !== 'string') return miss();
  const grant = verifyPrintToken(value, clientId.data, new Date());
  if (!grant) return miss();
  try {
    // The time of the PDF request, so the data agrees with the cache version it read.
    const data = await reportBuildGate.run(async () =>
      requestIsGone(req, res)
        ? null
        : buildClientReportData(grant.ownerId, clientId.data, grant.issuedAt),
    );
    if (requestIsGone(req, res)) return;
    if (!data) return miss();
    res.json(data);
  } catch (err) {
    answerError(res, 'client report print data', err);
  }
});

const dateText = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** How a caller words the 2 answers that are not a PDF. The default is the shape of /api/ee. */
export interface ReportAnswers {
  notFound(res: Response): void;
  renderFailed(res: Response): void;
}

const eeAnswers: ReportAnswers = {
  notFound: (res) => notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT),
  renderFailed: (res) => {
    if (res.headersSent) return;
    res
      .status(500)
      .json({ code: 'PDF_FAILED', message: 'Failed to generate PDF. Please try again.' });
  },
};

/**
 * Render and send the PDF of the report of one client of the account. The
 * caller checked the role and the plan. Answers 404 when the client is not a
 * client of the owner of the account. Shared by the 2 routes below and by the
 * API v1 route, which passes its own `answers` for the v1 envelope.
 */
export async function sendClientReport(
  res: Response,
  account: Account,
  clientId: string,
  answers: ReportAnswers = eeAnswers,
): Promise<void> {
  const clientName = await clientNameOf(account.ownerId, clientId);
  if (clientName === null) return answers.notFound(res);

  const now = new Date();
  const { periodEnd } = reportPeriods(now);
  const branding = resolveBranding({ plan: account.plan, user: account.owner, clientName });
  const version = await clientReportVersion(account.ownerId, clientId, now, clientName);

  const options: RenderPdfOptions = {
    printPath: buildClientReportPrintPath(clientId, branding),
    branding,
    cache: { kind: 'client', id: `${clientId}-${version}`, userId: account.ownerId },
    // With no brand name the header label already is the client name: show it once.
    documentDomain: branding.headerLabel === clientName.toUpperCase() ? '' : clientName,
    documentDate: dateText(periodEnd),
    extraCookies: [
      {
        name: PRINT_TOKEN_COOKIE,
        value: signPrintToken({ ownerId: account.ownerId, clientId }, now),
        path: PRINT_TOKEN_PATH,
      },
    ],
    gotoTimeoutMs: GOTO_TIMEOUT_MS,
  };

  let result: { pdf: Buffer; cached: boolean };
  try {
    // A cached file needs no render slot. Another request for the same report that waits in the
    // owner queue finds the file of the first one there (renderPdf reads the cache first).
    const hit = await readRenderCache(options);
    result = hit
      ? { pdf: hit, cached: true }
      : await ownerRenders.run(account.ownerId, async () => {
          // A request that ended (408, or a closed connection) while it waited does not render.
          // The print token then stays inside its 120 s: at most the 60 s request budget of
          // waiting, then the render.
          if (requestIsGone(res.req, res)) throw new RequestGone();
          return renderPdf(options);
        });
  } catch (err) {
    if (err instanceof RequestGone) return;
    // Class name only: the message of a render error can hold a page URL.
    console.error(
      `[ee] client report render failed (${err instanceof Error ? err.name : 'unknown'})`,
    );
    answers.renderFailed(res);
    return;
  }
  // The request timeout answered 408 while the render ran. The file is cached for the next click.
  if (res.headersSent) return;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${clientReportFilename(branding, clientName, periodEnd)}"`,
  );
  res.setHeader('X-PDF-Cache', result.cached ? 'hit' : 'miss');
  res.send(result.pdf);
}

const login = authenticateToken as never;

/** 404 for a client id that is not a uuid, before the limiter, so a bad id spends no part of the budget. */
function requireClientIdParam(req: Request, res: Response, next: NextFunction): void {
  if (!uuid.safeParse(req.params.clientId).success) {
    return notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT);
  }
  next();
}

/** The owner or a member, on an Agency plan: any client of the owner. */
clientReportRouter.get(
  '/api/ee/clients/:clientId/report.pdf',
  login,
  requireTeamRole,
  requireAgencyPlan,
  requireClientIdParam,
  pdfExportLimiter,
  async (req: Request, res: Response) => {
    try {
      await sendClientReport(res, req.account!, req.params.clientId);
    } catch (err) {
      answerError(res, 'client report', err);
    }
  },
);

/** A client user: the client of the login, and no other. */
clientReportRouter.get(
  '/api/ee/client/report.pdf',
  login,
  requireClient,
  pdfExportLimiter,
  async (req: Request, res: Response) => {
    const account = req.account!;
    try {
      await sendClientReport(res, account, account.clientId!);
    } catch (err) {
      answerError(res, 'client report', err);
    }
  },
);
