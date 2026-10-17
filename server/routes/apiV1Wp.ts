/**
 * WordPress plugin onboarding without an account (spec
 * docs/superpowers/specs/2026-10-16-wordpress-onboarding-v2-design.md, S11 to
 * S13). apiV1.ts mounts this router before apiKeyAuth: the routes read no API
 * key and no OAuth token. Only GET /wp/scans/:scanId reads Authorization, and
 * there it holds a scan token. /api/v1/ is in CSRF_SKIP_PATHS.
 *
 * Not in the public API reference (R16): server/tests/openapiCoverage.test.ts
 * leaves this file out.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { apiError, apiResponse, zodIssueDetails } from '../utils/apiResponse';
import { reportOutcome } from '../utils/reportOutcome';
import { transformReportForApi } from '../utils/apiResponseTransformer';
import { gateApiReport } from '../utils/apiResponseGating';
import { buildAiView } from '../utils/aiView';
import { validateURL } from '../utils/urlSecurity';
import { startAnalysisWorker } from '../workers/analysisWorker';
import { normalizeHostname } from '../services/domainService';
import { requireWpOnboarding } from '../services/wpOnboarding/killSwitch';
import { wpReadLimiter, wpScanHostLimiter, wpScanIpLimiter } from '../services/wpOnboarding/limits';
import { isPluginVersion } from '../services/wpOnboarding/pluginVersion';
import { bearerScanToken } from '../services/wpOnboarding/scanTokens';
import { readAnonymousScan, startAnonymousScan } from '../services/wpOnboarding/anonymousScans';
import { issuerUrl } from './oauth';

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
  if (!host) return apiError(res, 400, 'VALIDATION_ERROR', 'siteUrl must name a public host');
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
  wpScanHostLimiter,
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
      startAnalysisWorker(scanId);
      return apiResponse(res, 202, { scanId, scanToken });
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
    // No account, so no finding state; the Free gate applies.
    const gated = gateApiReport(report, transformReportForApi(report, 'full'), 'free');
    return apiResponse(res, 200, { ...gated, aiView: buildAiView(report, issuerUrl()) });
  } catch (error) {
    console.error('[wp] scan read failed:', (error as Error)?.message);
    return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to read the scan');
  }
});

export default router;
