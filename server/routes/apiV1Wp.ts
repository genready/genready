/**
 * WordPress plugin onboarding without an account.
 * apiV1.ts mounts this router before apiKeyAuth: the routes read no API
 * key and no OAuth token. Only GET /wp/scans/:scanId reads Authorization, and
 * there it holds a scan token. /api/v1/ is in CSRF_SKIP_PATHS.
 *
 * Not in the public API reference (R16): server/tests/openapiCoverage.test.ts
 * leaves this file out.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { apiError, apiRateLimited, apiResponse, zodIssueDetails } from '../utils/apiResponse';
import { getAppBaseUrl } from '../utils/appBaseUrl';
import { errorKind, errorText } from '../utils/logSafeError';
import { reportOutcome } from '../utils/reportOutcome';
import { transformReportForApi } from '../utils/apiResponseTransformer';
import { apiReportEntitlements } from '../services/entitlementService';
import { gateApiReport } from '../utils/apiResponseGating';
import { buildAiView } from '../utils/aiView';
import { validateURL } from '../utils/urlSecurity';
import { startAnalysisWorker } from '../workers/analysisWorker';
import { normalizeHostname, verifiedHolderOf } from '../services/domainService';
import { sendSetPasswordEmail } from '../services/emailNotifications';
import { requireWpOnboarding } from '../services/wpOnboarding/killSwitch';
import {
  DAY_MS,
  firstUseOfProof,
  hitAccountHostLimit,
  wpAccountIpLimiter,
  wpAccountNetLimiter,
  wpReadLimiter,
  wpScanGlobalLimiter,
  wpScanHostLimiter,
  wpScanIpLimiter,
  wpScanNetLimiter,
} from '../services/wpOnboarding/limits';
import { logWpAccountOutcome } from '../services/wpOnboarding/audit';
import {
  isPluginVersion,
  pluginVersionFromUserAgent,
} from '../services/wpOnboarding/pluginVersion';
import { SCAN_TOKEN_RE, bearerScanToken, hashScanToken } from '../services/wpOnboarding/scanTokens';
import { checkProof, type ProofResult } from '../services/wpOnboarding/proof';
import {
  createWordpressAccount,
  emailHasAccount,
  setPasswordLink,
  type CreateAccountResult,
} from '../services/wpOnboarding/accounts';
import { readAnonymousScan, startAnonymousScan } from '../services/wpOnboarding/anonymousScans';
import { issuerUrl } from './oauth';
import { recordSignup } from '../services/signupAttribution';

const router = Router();

// The kill switch answers before any other work on every /wp route.
router.use('/wp', requireWpOnboarding);

const MAX_URL_LENGTH = 2048;
const SAME_SITE_MESSAGE = 'The page must be on the same site as siteUrl.';

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const httpUrl = z
  .string()
  .max(MAX_URL_LENGTH)
  .refine(isHttpUrl, 'Must be an http or https URL of at most 2048 characters');

/** normalizeHostname of a URL's host (lower case, no www.), or null. */
export function hostKeyOf(value: string): string | null {
  try {
    return normalizeHostname(new URL(value).hostname);
  } catch {
    return null;
  }
}

function badBody(res: Response, error: z.ZodError): void {
  apiError(
    res,
    400,
    'VALIDATION_ERROR',
    error.issues[0]?.message || 'Invalid request body',
    zodIssueDetails(error),
  );
}

// ── POST /wp/scans ─────────────────────────────────────────────────────────

const scanBody = z.object({
  siteUrl: httpUrl,
  pageUrl: httpUrl,
  pluginVersion: z.string().refine(isPluginVersion, 'pluginVersion must look like 1.2.3'),
});

export interface WpScanInput {
  pageUrl: string;
  host: string;
  pluginVersion: string;
}

/** The body check. It runs before the limits, so a bad request does not count. */
function validateScanBody(req: Request, res: Response, next: NextFunction): void {
  const parsed = scanBody.safeParse(req.body ?? {});
  if (!parsed.success) return badBody(res, parsed.error);
  const host = hostKeyOf(parsed.data.siteUrl);
  if (!host) return apiError(res, 400, 'VALIDATION_ERROR', 'siteUrl must name a valid host');
  if (hostKeyOf(parsed.data.pageUrl) !== host) {
    return apiError(res, 400, 'INVALID_URL', SAME_SITE_MESSAGE);
  }
  const input: WpScanInput = {
    pageUrl: parsed.data.pageUrl,
    host,
    pluginVersion: parsed.data.pluginVersion,
  };
  res.locals.wpScan = input;
  next();
}

router.post(
  '/wp/scans',
  validateScanBody,
  wpScanIpLimiter,
  wpScanNetLimiter,
  wpScanHostLimiter,
  // Last, so the daily total counts only scans that passed the other limits.
  wpScanGlobalLimiter,
  async (_req: Request, res: Response) => {
    const scan = res.locals.wpScan as WpScanInput;
    try {
      // After the limits: a refused page counts (spec 5.3), and the DNS
      // look-up of the SSRF guard cannot run without a limit.
      const check = await validateURL(scan.pageUrl);
      if (!check.isValid) {
        return apiError(res, 400, 'INVALID_URL', check.error || 'Invalid or unsafe URL');
      }
      const url = check.sanitizedUrl || scan.pageUrl;
      // The stored URL is the one the scanner loads, so its host is checked too.
      if (hostKeyOf(url) !== scan.host) return apiError(res, 400, 'INVALID_URL', SAME_SITE_MESSAGE);
      const { scanId, scanToken } = await startAnonymousScan({
        url,
        host: scan.host,
        pluginVersion: scan.pluginVersion,
      });
      apiResponse(res, 202, { scanId, scanToken });
      // After the answer, outside this try: a worker that fails to start,
      // also with a synchronous throw, goes to the log and never to the catch.
      void Promise.resolve()
        .then(() => startAnalysisWorker(scanId))
        .catch((error) =>
          console.error(`[wp] analysis worker for ${scanId} failed to start:`, errorText(error)),
        );
      return;
    } catch (error) {
      console.error('[wp] scan start failed:', (error as Error)?.message);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to start the scan');
    }
  },
);

// ── GET /wp/scans/:scanId ──────────────────────────────────────────────────

/** The only 404 of this route: every failed look-up answers exactly this. */
function scanNotFound(res: Response): void {
  apiError(res, 404, 'NOT_FOUND', 'Scan not found');
}

router.get('/wp/scans/:scanId', wpReadLimiter, async (req: Request, res: Response) => {
  try {
    const report = await readAnonymousScan(
      req.params.scanId,
      bearerScanToken(req.headers.authorization),
    );
    if (!report) return scanNotFound(res);
    const outcome = reportOutcome(report);
    if (outcome.kind === 'ended') {
      return apiError(res, 422, outcome.code, outcome.message, {
        reportId: report.id,
        status: outcome.status,
      });
    }
    if (outcome.kind === 'pending') {
      return apiResponse(res, 202, { reportId: report.id, status: outcome.status });
    }
    // No account, so no finding state. The gate of a Free key applies: the fix list is open, as on the website.
    const gated = gateApiReport(
      report,
      transformReportForApi(report, 'full'),
      apiReportEntitlements('free'),
    );
    return apiResponse(res, 200, { ...gated, aiView: buildAiView(report, issuerUrl()) });
  } catch (error) {
    console.error('[wp] scan read failed:', (error as Error)?.message);
    return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to read the scan');
  }
});

// ── POST /wp/accounts ──────────────────────────────────────────────────────

const accountBody = z.object({
  email: z.string().trim().toLowerCase().max(255).email(),
  siteUrl: httpUrl,
  proofId: z.string().regex(/^[a-f0-9]{32}$/, 'proofId must be 32 hex characters'),
  proofHash: z.string().regex(/^[a-f0-9]{64}$/, 'proofHash must be 64 hex characters'),
  scanTokens: limitedList(z.array(z.string().regex(SCAN_TOKEN_RE)), 10).default([]),
});

export interface WpAccountInput {
  email: string;
  siteUrl: string;
  host: string;
  proofId: string;
  proofHash: string;
  scanTokens: string[];
}

type CreatedAccount = Extract<CreateAccountResult, { ok: true }>;
type AccountRefusal = 'ACCOUNT_EXISTS' | 'VERIFIED_ELSEWHERE';

const PROOF_FAILED_MESSAGE =
  'GenReady could not confirm that this site is yours. Connect with a GenReady account instead.';
const ACCOUNT_LIMIT_MESSAGE = 'Too many account requests today. Try again tomorrow.';
const REFUSAL_MESSAGES: Record<AccountRefusal, string> = {
  ACCOUNT_EXISTS: 'An account with this email already exists. Sign in to connect the site.',
  VERIFIED_ELSEWHERE: 'This site is connected to another GenReady account.',
};
/** The unique violations of the transaction, as answer codes. */
const REFUSAL_OF_REASON = {
  account_exists: 'ACCOUNT_EXISTS',
  verified_elsewhere: 'VERIFIED_ELSEWHERE',
} as const satisfies Record<string, AccountRefusal>;

/** The body check. It runs before the limits, so a bad request does not count. */
function validateAccountBody(req: Request, res: Response, next: NextFunction): void {
  const parsed = accountBody.safeParse(req.body ?? {});
  if (!parsed.success) return badBody(res, parsed.error);
  const host = hostKeyOf(parsed.data.siteUrl);
  if (!host) return apiError(res, 400, 'VALIDATION_ERROR', 'siteUrl must name a valid host');
  const input: WpAccountInput = { ...parsed.data, host };
  res.locals.wpAccount = input;
  next();
}

/** The one 409 for an email or a host that is taken, with its one audit entry. */
function refuseAccount(req: Request, res: Response, host: string, code: AccountRefusal): void {
  logWpAccountOutcome(req, host, code);
  apiError(res, 409, code, REFUSAL_MESSAGES[code]);
}

/**
 * A proof ID works once; a replay fails like a used proof, with no fetch. When
 * the single-use check cannot run, the proof fails the same way (fail closed),
 * so no account is made.
 */
async function proveSite(input: WpAccountInput): Promise<ProofResult> {
  let firstUse: boolean;
  try {
    firstUse = await firstUseOfProof(input.proofId);
  } catch (error) {
    console.error('[wp] proof single-use check failed, proof refused:', errorKind(error));
    firstUse = false;
  }
  if (!firstUse) return { ok: false, reason: 'not_found' };
  return checkProof({ siteUrl: input.siteUrl, proofId: input.proofId, proofHash: input.proofHash });
}

/**
 * Steps 4 and 5: the proof, then the per-host limit, which counts only a
 * passed proof. Answers a failure itself (with its audit entry) and returns
 * false; returns true when the request may go on.
 */
async function passProofAndHostLimit(
  req: Request,
  res: Response,
  input: WpAccountInput,
): Promise<boolean> {
  const proof = await proveSite(input);
  if (!proof.ok) {
    logWpAccountOutcome(req, input.host, 'PROOF_FAILED');
    apiError(res, 409, 'PROOF_FAILED', PROOF_FAILED_MESSAGE, { reason: proof.reason });
    return false;
  }
  const hostLimit = await hitAccountHostLimit(input.host);
  if (!hostLimit.allowed) {
    logWpAccountOutcome(req, input.host, 'RATE_LIMITED');
    const limited = { rateLimit: { resetTime: hostLimit.resetTime } };
    apiRateLimited(limited, res, ACCOUNT_LIMIT_MESSAGE, DAY_MS / 1000);
    return false;
  }
  return true;
}

/** Steps 6 and 7: a taken email or host that is known before the transaction. */
async function takenBeforeCreate(input: WpAccountInput): Promise<AccountRefusal | null> {
  if (await emailHasAccount(input.email)) return 'ACCOUNT_EXISTS';
  if (await verifiedHolderOf(input.host)) return 'VERIFIED_ELSEWHERE';
  return null;
}

/**
 * Steps 4 to 8. Answers every refusal itself, each with one audit entry, and
 * returns the new account only when the transaction made it.
 */
async function createOrRefuse(
  req: Request,
  res: Response,
  input: WpAccountInput,
): Promise<CreatedAccount | null> {
  if (!(await passProofAndHostLimit(req, res, input))) return null;
  const taken = await takenBeforeCreate(input);
  if (taken) {
    refuseAccount(req, res, input.host, taken);
    return null;
  }
  const result = await createWordpressAccount({
    email: input.email,
    host: input.host,
    pluginVersion: pluginVersionFromUserAgent(req.get('user-agent')),
    tokenHashes: input.scanTokens.map(hashScanToken),
  });
  if (result.ok) {
    // The plugin server makes this request, not the visitor's browser, so
    // there is no visit to match: the plugin itself is the channel.
    void recordSignup({
      userId: result.userId,
      method: 'wordpress',
      utm: { utm_source: 'wordpress-plugin' },
    });
    return result;
  }
  // A request that raced this one took the email or the host first.
  refuseAccount(req, res, input.host, REFUSAL_OF_REASON[result.reason]);
  return null;
}

/**
 * Step 10, after the answer. A failed send does not undo the account:
 * "Forgot password?" also works for an unclaimed account. The logs name the
 * user ID, never the email; the link is logged only outside production.
 */
function sendSetPasswordAfterAnswer(req: Request, input: WpAccountInput, created: CreatedAccount) {
  const link = setPasswordLink(getAppBaseUrl(req), created.resetToken);
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[wp] Set-password URL for new account ${created.userId}: ${link}`);
  }
  sendSetPasswordEmail({ to: input.email, host: input.host, link }).catch((error) =>
    console.error(`[wp] set-password email for ${created.userId} failed:`, errorText(error)),
  );
}

/**
 * Spec 5.5. The order of the steps is part of the design: the kill switch
 * (router.use above), the body, the per-IP limits (/64, then /48 for IPv6),
 * the proof, the per-host limit, the email, the verified host, then one
 * transaction.
 */
router.post(
  '/wp/accounts',
  validateAccountBody,
  wpAccountIpLimiter,
  wpAccountNetLimiter,
  async (req: Request, res: Response) => {
    const input = res.locals.wpAccount as WpAccountInput;
    let created: CreatedAccount | null;
    try {
      created = await createOrRefuse(req, res, input);
    } catch (error) {
      // Only name and code: a query error lists the email and the tokens.
      console.error('[wp] account creation failed:', errorKind(error));
      // A step that already answered (with its audit entry) is not answered twice.
      if (res.headersSent) return;
      logWpAccountOutcome(req, input.host, 'INTERNAL_ERROR');
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to create the account');
    }
    if (!created) return;
    logWpAccountOutcome(req, input.host, 'CREATED');
    apiResponse(res, 201, {
      apiKey: created.apiKey,
      domainId: created.domainId,
      verificationToken: created.verificationToken,
      adoptedScanIds: created.adoptedScanIds,
    });
    sendSetPasswordAfterAnswer(req, input, created);
  },
);

export default router;
