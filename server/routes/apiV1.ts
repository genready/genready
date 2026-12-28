import { Router } from 'express';
import { getQueuePlace } from '../workers/analysis/queuePlace';
import { redactSecretPath } from '@shared/redactSecretPath';
import type { Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import {
  apiKeyAuth,
  requireScope,
  type ApiKeyAuthenticatedRequest,
} from '../middleware/apiKeyAuth';
import {
  bindingAllowsHost,
  boundNotFound,
  hostOf,
  resolveBinding,
} from '../middleware/domainBinding';
import { finishApiUsage, logApiUsage, storedApiKeyId } from '../services/apiKeyService';
import {
  apiResponse,
  apiError,
  generateRequestId,
  zodIssueDetails,
  creditHeaderValues,
} from '../utils/apiResponse';
import { reportOutcome } from '../utils/reportOutcome';
import { transformReportForApi, transformReportSummary } from '../utils/apiResponseTransformer';
import { storage } from '../storage';
import { cancelReport } from '../services/reportCancel';
import { startAnalysisWorker } from '../workers/analysisWorker';
import { awaitReconcile } from '../workers/pendingReconciles';
import { validateURL } from '../utils/urlSecurity';
import { reserveApiCredit, getFullUsage, getMonthPeriod } from '../services/usageService';
import { getClientIp } from '../middleware/securityMiddleware';
import { apiRateLimitPerMinute } from '../utils/apiRateTiers';
import { PgRateLimitStore } from '../middleware/pgRateLimitStore';
import { historyRetentionCutoff } from '@shared/plans';
import { apiUsageLog } from '@shared/schemas/api';
import { analysisReports } from '@shared/schemas/reports';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { gateApiReport } from '../utils/apiResponseGating';
import { nextDay } from '../services/billingWindow';
import { createSlotCounter } from '../utils/slotCounter';
import {
  createWebhook,
  updateWebhook,
  deleteWebhook,
  listWebhooks,
  getWebhookDeliveries,
  sendTestWebhook,
  getWebhookById,
  KNOWN_WEBHOOK_EVENTS,
} from '../services/webhookService';

import { analyzeBodySchema } from './analyzeBody';
import apiV1DomainsRouter from './apiV1Domains';
import apiV1VisibilityRouter from './apiV1Visibility';
import apiV1AiBotsRouter from './apiV1AiBots';
import apiV1ClientsRouter from '../ee/routes/apiV1Clients';
import { withFindingState } from '../services/findings/store';
import apiV1FindingsRouter from './apiV1Findings';
import apiV1ArtifactsRouter from './apiV1Artifacts';
import apiV1ArtifactMergeRouter from './apiV1ArtifactMerge';
import apiV1WpRouter from './apiV1Wp';
import { buildAiView } from '../utils/aiView';
import { issuerUrl } from './oauth';
import { ANALYZE_SYNC_WAIT_MS } from '../config/requestTimeouts';
import { getClientIpKey } from '../utils/clientIpKey';
import { ownAddress } from '../utils/ownAddress';
import { pricingHint } from '../utils/pricingHint';

const router = Router();

// ── Request ID + Usage Logging Middleware ──────────────────────────────────

function apiUsageLogger(req: ApiKeyAuthenticatedRequest, res: Response, next: NextFunction) {
  const requestId = generateRequestId();
  (res as any).__requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startTime = Date.now();

  // Hook into response finish to log usage
  res.on('finish', () => {
    // The monthly API credits count these rows, so an OAuth call is logged too.
    // Its key id stays null: api_key_id references api_keys, and a token is
    // not one of them.
    if (req.apiKey && req.user && req.account) {
      const responseTimeMs = Date.now() - startTime;
      // POST /analyze inserted its row before the scan (reserveApiCredit).
      const reservedLogId = res.locals.apiUsageLogId as number | undefined;
      if (reservedLogId !== undefined) {
        // A 408 from the timeout middleware after the scan started is not a
        // failed scan: keep the credit (audit run-3). A failed report refunds itself.
        const status = res.locals.scanStarted && res.statusCode === 408 ? 202 : res.statusCode;
        void finishApiUsage(reservedLogId, status, responseTimeMs);
        return;
      }
      logApiUsage({
        apiKeyId: storedApiKeyId(req.apiKey) ?? null,
        userId: req.account.ownerId,
        // As Express routes it (case-insensitive, optional trailing slash), so
        // counts on the endpoint, like the daily verify cap, see every spelling.
        endpoint:
          redactSecretPath(req.path)
            .toLowerCase()
            .replace(/(?<!\/)\/+$/, '') || '/',
        method: req.method,
        statusCode: res.statusCode,
        responseTimeMs,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent']?.slice(0, 500),
      }).catch((err) => {
        console.warn('[API] Usage logging failed:', err?.message || err);
      });
    }
  });

  next();
}

// ── API Rate Limiter (per API key, 60 req/min) ────────────────────────────

const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: (req) => {
    const apiReq = req as ApiKeyAuthenticatedRequest;
    if (!apiReq.account) return 60;
    const plan = apiReq.account.plan;
    return apiRateLimitPerMinute(plan);
  },
  standardHeaders: true,
  legacyHeaders: false,
  store: new PgRateLimitStore('v1'),
  keyGenerator: (req) => {
    const apiReq = req as ApiKeyAuthenticatedRequest;
    return apiReq.apiKey?.id || getClientIpKey(req);
  },
  handler: (_req, res) => {
    res.setHeader('Retry-After', '60');
    apiError(res, 429, 'RATE_LIMITED', 'Too many requests. Please slow down.', {
      retryAfterSeconds: 60,
    });
  },
});

// ── Apply middleware to all routes ─────────────────────────────────────────

router.use(apiUsageLogger);

// ── Ping Rate Limiter (per IP, 120 req/min — generous but prevents DoS) ──

const pingRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  store: new PgRateLimitStore('ping'),
  keyGenerator: (req) => getClientIpKey(req),
  handler: (_req, res) => {
    res.setHeader('Retry-After', '60');
    apiError(res, 429, 'RATE_LIMITED', 'Too many requests. Please slow down.', {
      retryAfterSeconds: 60,
    });
  },
});

// Cap concurrent synchronous waits so waitForCompletion can't exhaust
// sockets / DB pool. Over the cap, requests degrade to the async 202 flow.
const syncWaitSlots = createSlotCounter(10);

// ── Health Check (no auth, but rate-limited) ──────────────────────────────

router.get('/ping', pingRateLimiter, (_req, res) => {
  apiResponse(res, 200, {
    status: 'ok',
    version: '1.0',
    timestamp: new Date().toISOString(),
  });
});

// WordPress plugin onboarding without an account. Mounted before the
// credential check on purpose: these routes take no API key or OAuth token.
// They keep the request ID and the v1 envelope from apiUsageLogger above.
router.use(apiV1WpRouter);

// ── Apply auth + rate limiting to everything below ────────────────────────

router.use(apiKeyAuth);
router.use(apiRateLimiter);

// Site-scoped routes (domains, site-analysis fix plans). Mounted here so they
// inherit the credential check, the rate limiter and usage logging above.
router.use(apiV1DomainsRouter);
// The AI visibility list and its plans (scope content:write for the writes).
router.use(apiV1VisibilityRouter);
// The AI bot visits of a site.
router.use(apiV1AiBotsRouter);
// The clients of an agency and the client report (owner and member keys, Agency plan).
router.use(apiV1ClientsRouter);
// Fix verification and generated artifacts, mounted for the same reason.
router.use(apiV1FindingsRouter);
router.use(apiV1ArtifactsRouter);
router.use(apiV1ArtifactMergeRouter);

// ── UUID validation helper ────────────────────────────────────────────────

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── POST /analyze ─────────────────────────────────────────────────────────

type CompleteReport = NonNullable<Awaited<ReturnType<typeof storage.getAnalysisReport>>>;
type ReportScope = 'full' | 'content' | 'crawlability';

/** How long an answer waits until a scan is compared with the earlier ones. */
const COMPARISON_LIMIT_MS = 10_000;

/** A complete report as the API answers it: from POST /analyze and from GET /reports/:id. */
async function completeReport(
  report: CompleteReport,
  account: NonNullable<ApiKeyAuthenticatedRequest['account']>,
  scope: ReportScope = (report.finalScores as any)?.apiScope || 'full',
) {
  const gated = gateApiReport(report, transformReportForApi(report, scope), account.plan);
  // A scan is complete a moment before its findings are compared with the
  // earlier ones, and the stored state is the old one until then. Without a
  // comparison the findings have no state: the caller must see that it is not known.
  const isCompared = await awaitReconcile(report.id, COMPARISON_LIMIT_MS);
  const withState = isCompared ? await withFindingState(account.ownerId, gated) : gated;
  // Free on every plan, so it is added after the plan gate.
  return scope === 'full' ? { ...withState, aiView: buildAiView(report, issuerUrl()) } : withState;
}

router.post(
  '/analyze',
  requireScope('analyze'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      // Parse & validate body
      const parsed = analyzeBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        const path = firstIssue?.path?.[0];
        const code =
          path === 'scope' ? 'INVALID_SCOPE' : path === 'url' ? 'INVALID_URL' : 'VALIDATION_ERROR';
        return apiError(
          res,
          400,
          code,
          firstIssue?.message || 'Invalid request body',
          zodIssueDetails(parsed.error),
        );
      }

      const { url, scope, waitForCompletion } = parsed.data;

      // Validate URL
      const urlValidation = await validateURL(url);
      if (!urlValidation.isValid) {
        return apiError(res, 400, 'INVALID_URL', urlValidation.error || 'Invalid or unsafe URL');
      }

      // One-site credentials scan their own host only. Judge the URL that will
      // be stored, so the check and the scan cannot disagree about the host.
      const targetUrl = urlValidation.sanitizedUrl || url;
      if (!bindingAllowsHost(await resolveBinding(req), hostOf(targetUrl))) {
        return boundNotFound(res);
      }

      // Take the API credit now, before the scan starts. See reserveApiCredit.
      const effectivePlan = req.account!.plan;
      const usageLimitCheck = await reserveApiCredit(effectivePlan, {
        userId: req.account!.ownerId,
        apiKeyId: storedApiKeyId(req.apiKey) ?? null,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent']?.slice(0, 500),
      });

      if (!usageLimitCheck.reserved) {
        // Say when the allowance comes back and how to get more, not only
        // that it ran out.
        const { periodEnd } = await getMonthPeriod(req.account!.ownerId);
        const resetsOn = nextDay(periodEnd);
        return apiError(
          res,
          402,
          'CREDITS_EXHAUSTED',
          `You have used all ${usageLimitCheck.usage.limit} API credits for this billing period. They reset on ${resetsOn}.${pricingHint('For more, upgrade at')}`,
          {
            used: usageLimitCheck.usage.used,
            limit: usageLimitCheck.usage.limit,
            resetsOn,
          },
        );
      }
      res.locals.apiUsageLogId = usageLimitCheck.logId;

      // Set credit headers if plan has limits
      const creditHeaders = creditHeaderValues(
        usageLimitCheck.usage.used,
        usageLimitCheck.usage.limit,
      );
      if (creditHeaders) {
        for (const [name, value] of Object.entries(creditHeaders)) {
          res.setHeader(name, value);
        }
      }

      // Create the analysis report, then store scope metadata
      const report = await storage.createAnalysisReport(
        {
          url: targetUrl,
          userId: req.account!.ownerId,
        },
        { userId: req.account!.ownerId, role: req.user!.role },
      );

      // Store scope + API key ID in finalScores metadata (best-effort — worker defaults to 'full' if missing)
      await storage
        .updateAnalysisReport(
          report.id,
          {
            finalScores: {
              apiScope: scope,
              source: 'api',
              apiKeyId: storedApiKeyId(req.apiKey),
              apiUsageLogId: usageLimitCheck.logId,
            } as any,
          },
          { userId: req.account!.ownerId, role: req.user!.role },
        )
        .catch((err) => {
          console.warn(
            `[API] Failed to store scope metadata for report ${report.id}:`,
            err?.message,
          );
        });

      // Start the analysis worker
      startAnalysisWorker(report.id);
      res.locals.scanStarted = true;

      // Synchronous mode: wait for completion (capped concurrency — see syncWaitSlots)
      if (waitForCompletion && syncWaitSlots.tryAcquire()) {
        // Also when the client is gone or the request timed out while a read hangs.
        let isWaiting = true;
        const endWait = () => {
          if (isWaiting) syncWaitSlots.release();
          isWaiting = false;
        };
        res.once('close', endWait);
        try {
          // The global request timeout is extended for this route to cover the
          // wait (server/config/requestTimeouts.ts); keep the two in step there.
          const maxWaitMs = ANALYZE_SYNC_WAIT_MS;
          let pollIntervalMs = 500; // start fast, back off exponentially
          const startTime = Date.now();

          // Track client disconnection to stop polling early
          let clientDisconnected = false;
          req.on('close', () => {
            clientDisconnected = true;
          });

          while (Date.now() - startTime < maxWaitMs && !clientDisconnected && !res.headersSent) {
            await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
            pollIntervalMs = Math.min(pollIntervalMs * 2, 2_000); // 500 → 1000 → 2000 → 2000...
            if (clientDisconnected) break;

            const currentReport = await storage.getAnalysisReport(report.id, {
              userId: req.account!.ownerId,
              role: req.user!.role,
            });
            if (res.headersSent) return; // the timeout answered during the read

            if (!currentReport) {
              return apiError(res, 404, 'NOT_FOUND', 'Report was deleted or access revoked');
            }

            if (currentReport.status === 'complete') {
              const answer = await completeReport(currentReport, req.account!, scope);
              if (res.headersSent) return; // the timeout answered during the wait
              return apiResponse(res, 200, answer);
            }

            if (currentReport.status === 'failed' || currentReport.status === 'error') {
              // The report exists and its status stays readable, so hand back
              // its ID like every other analyze response does.
              return apiError(
                res,
                500,
                'ANALYSIS_FAILED',
                currentReport.errorMessage || 'Analysis failed',
                { reportId: report.id },
              );
            }
          }

          if (res.headersSent) return; // the timeout middleware answered first

          // Timeout — return 202 with status info
          return apiResponse(res, 202, {
            reportId: report.id,
            scope,
            status: 'analyzing',
            message: 'Analysis is still in progress. Poll the status endpoint.',
            statusUrl: `/api/v1/reports/${report.id}/status`,
            reportUrl: `/api/v1/reports/${report.id}`,
          });
        } finally {
          endWait();
        }
      }

      // Async mode (default), or degraded sync when the concurrent-wait cap is full
      return apiResponse(res, 202, {
        reportId: report.id,
        scope,
        status: 'queued',
        estimatedSeconds: scope === 'full' ? 30 : scope === 'crawlability' ? 12 : 20,
        ...(waitForCompletion && {
          message:
            'Synchronous capacity is full — analysis started in async mode. Poll the status endpoint.',
        }),
        statusUrl: `/api/v1/reports/${report.id}/status`,
        reportUrl: `/api/v1/reports/${report.id}`,
      });
    } catch (error) {
      console.error('API v1 analyze error:', error);
      if (res.headersSent) return;
      if (error instanceof z.ZodError) {
        return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid request data');
      }
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to start analysis');
    }
  },
);

/**
 * A row-level security refusal (42501) reads as a missing report. It is logged
 * too: the same code also means a broken database grant, which must be seen.
 */
function reportError(res: Response, error: any, action: string, message: string) {
  console.error(`API v1 ${action} error:`, error);
  if (error?.code === '42501') return apiError(res, 404, 'NOT_FOUND', 'Report not found');
  return apiError(res, 500, 'INTERNAL_ERROR', message);
}

// ── GET /reports/:id/status ───────────────────────────────────────────────

router.get(
  '/reports/:id/status',
  requireScope('report:read'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      if (!UUID_REGEX.test(id)) {
        return apiError(res, 400, 'INVALID_ID', 'Invalid report ID format');
      }

      const report = await storage.getAnalysisReportStatus(id, {
        userId: req.account!.ownerId,
        role: req.user!.role,
      });

      // Reports are readable by link, so the RLS-scoped read above can return
      // another user's report. Ownership is checked here, and someone else's
      // report answers exactly like a missing one.
      if (!report || (req.user!.role !== 'admin' && report.userId !== req.account!.ownerId)) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }
      if (!bindingAllowsHost(await resolveBinding(req), hostOf(report.url))) {
        return boundNotFound(res, 'Report not found');
      }

      const finalScores = report.finalScores as any;
      const scope = finalScores?.apiScope || 'full';
      const status =
        report.status === 'complete'
          ? 'completed'
          : report.status === 'processing'
            ? 'analyzing'
            : report.status;

      // Determine steps based on scope
      const currentStage = (report as any).currentStage;
      let steps: Record<string, string> = {};
      if (scope === 'content') {
        steps = {
          fetch: status === 'queued' ? 'pending' : 'completed',
          content_analysis:
            status === 'completed' ? 'completed' : currentStage ? 'in_progress' : 'pending',
        };
      } else if (scope === 'crawlability') {
        steps = {
          fetch: status === 'queued' ? 'pending' : 'completed',
          crawlability_check:
            status === 'completed' ? 'completed' : currentStage ? 'in_progress' : 'pending',
        };
      } else {
        steps = {
          fetch: status === 'queued' ? 'pending' : 'completed',
          content_analysis: status === 'completed' ? 'completed' : 'pending',
          crawlability_check: status === 'completed' ? 'completed' : 'pending',
          ai_analysis: status === 'completed' ? 'completed' : 'pending',
        };
        // Mark in-progress step
        if (currentStage && status === 'analyzing') {
          if (currentStage.toLowerCase().includes('content'))
            steps.content_analysis = 'in_progress';
          else if (currentStage.toLowerCase().includes('crawl'))
            steps.crawlability_check = 'in_progress';
          else if (currentStage.toLowerCase().includes('ai')) steps.ai_analysis = 'in_progress';
        }
      }

      // Rough progress estimate
      const completedSteps = Object.values(steps).filter((s) => s === 'completed').length;
      const totalSteps = Object.keys(steps).length;
      const progress =
        status === 'completed' ? 100 : Math.round((completedSteps / totalSteps) * 100);

      // The place in line is extra: without it the poll still gets the status.
      const queue =
        status === 'queued' && report.createdAt
          ? await getQueuePlace({ id: report.id }).catch(() => undefined)
          : undefined;

      return apiResponse(res, 200, {
        reportId: report.id,
        scope,
        status,
        progress,
        steps,
        ...(queue ? { queue } : {}),
      });
    } catch (error: any) {
      return reportError(res, error, 'report status', 'Failed to fetch report status');
    }
  },
);

// ── GET /reports/:id ──────────────────────────────────────────────────────

router.get(
  '/reports/:id',
  requireScope('report:read'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      if (!UUID_REGEX.test(id)) {
        return apiError(res, 400, 'INVALID_ID', 'Invalid report ID format');
      }

      const report = await storage.getAnalysisReport(id, {
        userId: req.account!.ownerId,
        role: req.user!.role,
      });

      if (!report) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }

      // Check ownership (non-admin)
      if (req.user!.role !== 'admin' && report.userId !== req.account!.ownerId) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }
      if (!bindingAllowsHost(await resolveBinding(req), hostOf(report.url))) {
        return boundNotFound(res, 'Report not found');
      }

      const outcome = reportOutcome(report);
      if (outcome.kind === 'ended') {
        return apiError(res, 422, outcome.code, outcome.message, {
          reportId: report.id,
          status: outcome.status,
        });
      }
      if (outcome.kind === 'pending') {
        const { status } = outcome;
        return apiResponse(res, 202, {
          reportId: report.id,
          status,
          statusUrl: `/api/v1/reports/${report.id}/status`,
        });
      }

      return apiResponse(res, 200, await completeReport(report, req.account!));
    } catch (error: any) {
      return reportError(res, error, 'get report', 'Failed to fetch report');
    }
  },
);

// ── Cancel Report Handler ─────────────────────────────────────────────────

const cancelReportHandler = async (req: ApiKeyAuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!UUID_REGEX.test(id)) {
      return apiError(res, 400, 'INVALID_ID', 'Invalid report ID format');
    }

    // A one-site credential may only stop a scan of its own host.
    const binding = await resolveBinding(req);
    if (binding.domainId) {
      const target = await storage.getAnalysisReportStatus(id, {
        userId: req.account!.ownerId,
        role: req.user!.role,
      });
      if (!target || !bindingAllowsHost(binding, hostOf(target.url))) {
        return boundNotFound(res, 'Report not found');
      }
    }

    // Ownership and the conditional update live in cancelReport: reports are
    // readable by link, so the RLS-scoped read alone let any key holder reach
    // another user's report here.
    const outcome = await cancelReport(id, { id: req.account!.ownerId, role: req.user!.role });
    if (outcome.kind === 'not_found') {
      return apiError(res, 404, 'NOT_FOUND', 'Report not found');
    }
    if (outcome.kind === 'not_cancellable') {
      return apiError(
        res,
        409,
        'NOT_CANCELLABLE',
        `Report cannot be cancelled — status is '${outcome.status}'`,
      );
    }

    return apiResponse(res, 200, {
      reportId: id,
      status: 'cancelled',
      message: 'Analysis cancelled.',
    });
  } catch (error: any) {
    return reportError(res, error, 'cancel report', 'Failed to cancel report');
  }
};

// ── POST /reports/:id/cancel (preferred) and DELETE /reports/:id (deprecated) ──

router.post('/reports/:id/cancel', requireScope('analyze'), cancelReportHandler);

// DELETE is kept as a deprecated alias for existing clients; will be removed in v2
router.delete('/reports/:id', requireScope('analyze'), cancelReportHandler);

// ── GET /reports ──────────────────────────────────────────────────────────

router.get(
  '/reports',
  requireScope('report:list'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
      const offset = (page - 1) * limit;

      // Build filter params for DB query
      const filterParams: { status?: string; since?: Date; urlContains?: string } = {};

      // 'completed' is the word every API response uses. 'complete' (the
      // stored value) stays accepted for clients that learned it from an error.
      const VALID_REPORT_STATUSES = [
        'completed',
        'queued',
        'processing',
        'failed',
        'error',
        'cancelled',
      ] as const;
      const statusFilter = req.query.status as string;
      if (statusFilter) {
        if (statusFilter !== 'complete' && !VALID_REPORT_STATUSES.includes(statusFilter as any)) {
          return apiError(
            res,
            400,
            'INVALID_FILTER',
            `Invalid status filter. Allowed values: ${VALID_REPORT_STATUSES.join(', ')}`,
          );
        }
        filterParams.status = statusFilter;
      }

      const sinceFilter = req.query.since as string;
      if (sinceFilter) {
        const sinceDate = new Date(sinceFilter);
        if (isNaN(sinceDate.getTime())) {
          return apiError(
            res,
            400,
            'INVALID_FILTER',
            'Invalid "since" date format. Use ISO 8601 (e.g., 2025-01-01T00:00:00Z)',
          );
        }
        filterParams.since = sinceDate;
      }

      const urlFilter = req.query.url as string;
      if (urlFilter) {
        filterParams.urlContains = urlFilter;
      }

      // A one-site credential lists its own host only. The host filter runs in
      // SQL, so page counts and totals describe what it can see. Once the
      // bound domain is gone it sees an empty list.
      const binding = await resolveBinding(req);
      const { reports: found, total } =
        binding.domainId && binding.hostname === null
          ? { reports: [], total: 0 }
          : await storage.getUserReports({
              userId: req.account!.ownerId,
              limit,
              offset,
              createdAfter: historyRetentionCutoff(req.account!.plan),
              ...filterParams,
              ...(binding.hostname ? { hostname: binding.hostname } : {}),
            });
      // Belt and braces: the SQL filter is the contract, this is the guard.
      const reports = found.filter((r) => bindingAllowsHost(binding, hostOf(r.url)));

      const totalPages = Math.ceil(total / limit);

      return apiResponse(res, 200, {
        reports: reports.map(transformReportSummary),
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasMore: page < totalPages,
        },
      });
    } catch (error) {
      console.error('API v1 list reports error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to list reports');
    }
  },
);

// ── GET /usage ────────────────────────────────────────────────────────────

router.get(
  '/usage',
  requireScope('usage:read'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const effectivePlan = req.account!.plan;
      const usage = await getFullUsage(effectivePlan, req.account!.ownerId);
      const period = await getMonthPeriod(req.account!.ownerId);

      return apiResponse(res, 200, {
        plan: effectivePlan,
        billingPeriod: {
          start: `${period.periodStart}T00:00:00Z`,
          end: `${period.periodEnd}T23:59:59Z`,
        },
        // Web-UI reports are unlimited under the pivot model; the key is kept
        // for response-shape compatibility (null limit = unlimited, matching
        // the API's existing convention).
        reports: {
          used: 0,
          limit: null,
          remaining: null,
        },
        apiCredits: {
          used: usage.apiCredits.used,
          limit: usage.apiCredits.limit,
          remaining: usage.apiCredits.remaining,
        },
      });
    } catch (error) {
      console.error('API v1 usage error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to fetch usage data');
    }
  },
);

// ── GET /usage/daily ──────────────────────────────────────────────────────

router.get(
  '/usage/daily',
  requireScope('usage:read'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const now = new Date();
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
      const userId = req.account!.ownerId;
      const { db: database } = await import('../db');

      // Single UNION ALL query instead of two separate round-trips
      const result = await database.execute(sql`
        SELECT date(created_at AT TIME ZONE 'UTC') AS date,
               'api_calls' AS source,
               count(*)::int AS count
        FROM api_usage_log
        WHERE user_id = ${userId}
          AND created_at >= ${monthStart}
          AND created_at < ${monthEnd}
        GROUP BY 1
        UNION ALL
        SELECT date(created_at AT TIME ZONE 'UTC') AS date,
               'reports' AS source,
               count(*)::int AS count
        FROM analysis_reports
        WHERE user_id = ${userId}
          AND created_at >= ${monthStart}
          AND created_at < ${monthEnd}
        GROUP BY 1
        ORDER BY date
      `);

      // Merge unified result set
      const dayMap = new Map<string, { apiCalls: number; reports: number }>();
      for (const row of result.rows as any[]) {
        const existing = dayMap.get(row.date) || { apiCalls: 0, reports: 0 };
        if (row.source === 'api_calls') existing.apiCalls = row.count;
        else existing.reports = row.count;
        dayMap.set(row.date, existing);
      }

      const days = Array.from(dayMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, data]) => ({ date, ...data }));

      return apiResponse(res, 200, { days });
    } catch (error) {
      console.error('API v1 daily usage error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to fetch daily usage');
    }
  },
);

// ── Webhook Management Routes ─────────────────────────────────────────────

/**
 * A webhook receives the events of the key that owns it, which for an account
 * key means every site's. A one-site credential therefore manages only the
 * webhooks it created itself: otherwise it could repoint, silence or read the
 * delivery log of an agency key's webhook and so reach other sites' events.
 * Anyone else's webhook reads as missing.
 */
async function webhookOutOfReach(
  req: ApiKeyAuthenticatedRequest,
  webhookId: string,
): Promise<boolean> {
  const binding = await resolveBinding(req);
  if (!binding.domainId) return false;
  const webhook = await getWebhookById(webhookId);
  return !webhook || webhook.userId !== req.account!.actorId || webhook.apiKeyId !== req.apiKey!.id;
}

const webhookEventEnum = z.enum(KNOWN_WEBHOOK_EVENTS);
/** As in routes/webhooks.ts. */
const MAX_EVENTS = 20;
const TOO_MANY_EVENTS = `Pick at most ${MAX_EVENTS} events`;

const webhookCreateSchema = z.object({
  url: z.string().min(1, 'URL is required').max(2048),
  events: limitedList(z.array(webhookEventEnum).min(1), MAX_EVENTS, TOO_MANY_EVENTS).default([
    'report.completed',
  ]),
});

const webhookUpdateSchema = z.object({
  url: z.string().min(1).max(2048).optional(),
  events: limitedList(z.array(webhookEventEnum).min(1), MAX_EVENTS, TOO_MANY_EVENTS).optional(),
  active: z.boolean().optional(),
});

router.post(
  '/webhooks',
  requireScope('analyze'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const parsed = webhookCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        return apiError(
          res,
          400,
          'VALIDATION_ERROR',
          firstIssue?.message || 'Invalid request body',
          zodIssueDetails(parsed.error),
        );
      }

      // A webhook belongs to one api_keys row, and an OAuth token is not one.
      if (req.apiKey!.kind === 'oauth') {
        return apiError(
          res,
          403,
          'FORBIDDEN',
          `Webhooks need an API key. Create one at ${ownAddress()}/api-keys.`,
        );
      }

      const { url, events } = parsed.data;
      const { webhook, secret } = await createWebhook(
        req.apiKey!.id,
        req.account!.actorId,
        url,
        events,
      );

      return apiResponse(res, 201, {
        id: webhook.id,
        apiKeyId: webhook.apiKeyId,
        url: webhook.url,
        secret, // Shown once at creation
        events: webhook.events,
        active: webhook.active,
        createdAt: webhook.createdAt.toISOString(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to create webhook';
      if (
        message.includes('already exists') ||
        message.includes('HTTPS') ||
        message.includes('private') ||
        message.includes('not allowed') ||
        message.includes('Invalid') ||
        message.includes('blocked') ||
        message.includes('resolve')
      ) {
        return apiError(res, 400, 'VALIDATION_ERROR', message);
      }
      console.error('Create webhook error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to create webhook');
    }
  },
);

router.get(
  '/webhooks',
  requireScope('analyze'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const binding = await resolveBinding(req);
      const webhooks = (await listWebhooks(req.account!.actorId)).filter(
        (w) => !binding.domainId || w.apiKeyId === req.apiKey!.id,
      );
      return apiResponse(res, 200, {
        webhooks: webhooks.map((w) => ({
          id: w.id,
          apiKeyId: w.apiKeyId,
          url: w.url,
          secret: 'whsec_****', // Fully masked — secret is shown only at creation
          events: w.events,
          active: w.active,
          failCount: w.failCount,
          lastDeliveryAt: w.lastDeliveryAt?.toISOString() || null,
          lastDeliveryStatus: w.lastDeliveryStatus,
          createdAt: w.createdAt.toISOString(),
          updatedAt: w.updatedAt.toISOString(),
        })),
      });
    } catch (error) {
      console.error('List webhooks error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to list webhooks');
    }
  },
);

router.patch(
  '/webhooks/:id',
  requireScope('analyze'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      if (!UUID_REGEX.test(id)) {
        return apiError(res, 400, 'INVALID_ID', 'Invalid webhook ID format');
      }

      const parsed = webhookUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        return apiError(
          res,
          400,
          'VALIDATION_ERROR',
          firstIssue?.message || 'Invalid request body',
          zodIssueDetails(parsed.error),
        );
      }

      if (await webhookOutOfReach(req, id)) return boundNotFound(res, 'Webhook not found');

      const updated = await updateWebhook(id, req.account!.actorId, parsed.data);

      return apiResponse(res, 200, {
        id: updated.id,
        apiKeyId: updated.apiKeyId,
        url: updated.url,
        secret: 'whsec_****',
        events: updated.events,
        active: updated.active,
        failCount: updated.failCount,
        updatedAt: updated.updatedAt.toISOString(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update webhook';
      if (message.includes('not found')) {
        return apiError(res, 404, 'NOT_FOUND', message);
      }
      if (
        message.includes('HTTPS') ||
        message.includes('Invalid') ||
        message.includes('private') ||
        message.includes('not allowed') ||
        message.includes('blocked') ||
        message.includes('resolve')
      ) {
        return apiError(res, 400, 'VALIDATION_ERROR', message);
      }
      console.error('Update webhook error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to update webhook');
    }
  },
);

router.delete(
  '/webhooks/:id',
  requireScope('analyze'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      if (!UUID_REGEX.test(id)) {
        return apiError(res, 400, 'INVALID_ID', 'Invalid webhook ID format');
      }

      if (await webhookOutOfReach(req, id)) return boundNotFound(res, 'Webhook not found');

      const deleted = await deleteWebhook(id, req.account!.actorId);
      if (!deleted) {
        return apiError(res, 404, 'NOT_FOUND', 'Webhook not found');
      }

      return apiResponse(res, 200, { deleted: true });
    } catch (error) {
      console.error('Delete webhook error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to delete webhook');
    }
  },
);

router.get(
  '/webhooks/:id/deliveries',
  requireScope('analyze'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      if (!UUID_REGEX.test(id)) {
        return apiError(res, 400, 'INVALID_ID', 'Invalid webhook ID format');
      }

      if (await webhookOutOfReach(req, id)) return boundNotFound(res, 'Webhook not found');

      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
      const offset = (page - 1) * limit;

      const { deliveries, total } = await getWebhookDeliveries(
        id,
        req.account!.actorId,
        limit,
        offset,
      );
      const totalPages = Math.ceil(total / limit);

      return apiResponse(res, 200, {
        deliveries: deliveries.map((d) => ({
          id: d.id,
          event: d.event,
          reportId: d.reportId,
          statusCode: d.statusCode,
          responseBody: d.responseBody,
          attempt: d.attempt,
          durationMs: d.durationMs,
          deliveredAt: d.deliveredAt.toISOString(),
        })),
        pagination: { page, limit, total, totalPages },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch deliveries';
      if (message.includes('not found')) {
        return apiError(res, 404, 'NOT_FOUND', message);
      }
      console.error('Get webhook deliveries error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', message);
    }
  },
);

router.post(
  '/webhooks/:id/test',
  requireScope('analyze'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      if (!UUID_REGEX.test(id)) {
        return apiError(res, 400, 'INVALID_ID', 'Invalid webhook ID format');
      }

      if (await webhookOutOfReach(req, id)) return boundNotFound(res, 'Webhook not found');

      const result = await sendTestWebhook(id, req.account!.actorId);

      return apiResponse(res, 200, {
        success: result.success,
        statusCode: result.statusCode,
        durationMs: result.durationMs,
        responseBody: result.responseBody,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to send test webhook';
      if (message.includes('not found')) {
        return apiError(res, 404, 'NOT_FOUND', message);
      }
      console.error('Test webhook error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', message);
    }
  },
);

export default router;
