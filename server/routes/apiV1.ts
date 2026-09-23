import { Router } from 'express';
import type { Response, NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import {
  apiKeyAuth,
  requireScope,
  type ApiKeyAuthenticatedRequest,
} from '../middleware/apiKeyAuth';
import { logApiUsage } from '../services/apiKeyService';
import {
  apiResponse,
  apiError,
  generateRequestId,
  zodIssueDetails,
  creditHeaderValues,
} from '../utils/apiResponse';
import { transformReportForApi, transformReportSummary } from '../utils/apiResponseTransformer';
import { storage } from '../storage';
import { startAnalysisWorker } from '../workers/analysisWorker';
import { validateURL } from '../utils/urlSecurity';
import {
  isApiCreditOverLimit,
  getFullUsage,
  getMonthPeriod,
  resolveEffectivePlan,
} from '../services/usageService';
import { getClientIp } from '../middleware/securityMiddleware';
import { apiRateLimitPerMinute } from '../utils/apiRateTiers';
import { PgRateLimitStore } from '../middleware/pgRateLimitStore';
import { calculateTotalAIReadinessScore } from '@shared/scoring';
import { apiUsageLog } from '@shared/schemas/api';
import { analysisReports } from '@shared/schemas/reports';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { gateApiReport } from '../utils/apiResponseGating';
import { createSlotCounter } from '../utils/slotCounter';
import {
  createWebhook,
  updateWebhook,
  deleteWebhook,
  listWebhooks,
  getWebhookDeliveries,
  sendTestWebhook,
  getWebhookById,
} from '../services/webhookService';

import apiV1DomainsRouter from './apiV1Domains';
import { attachState, loadStateForFindings } from '../services/findings/store';
import type { Finding } from '@shared/findings/contract';
import apiV1FindingsRouter from './apiV1Findings';
import apiV1ArtifactsRouter from './apiV1Artifacts';
import { ANALYZE_SYNC_WAIT_MS } from '../config/requestTimeouts';

const router = Router();

// ── Request ID + Usage Logging Middleware ──────────────────────────────────

function apiUsageLogger(req: ApiKeyAuthenticatedRequest, res: Response, next: NextFunction) {
  const requestId = generateRequestId();
  (res as any).__requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startTime = Date.now();

  // Hook into response finish to log usage
  res.on('finish', () => {
    if (req.apiKey && req.user) {
      const responseTimeMs = Date.now() - startTime;
      logApiUsage({
        apiKeyId: req.apiKey.id,
        userId: req.user.id,
        endpoint: req.path,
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
    if (!apiReq.user) return 60;
    const plan = resolveEffectivePlan(
      (apiReq.user as any)?.plan,
      apiReq.user.role,
      getClientIp(req),
    );
    return apiRateLimitPerMinute(plan);
  },
  standardHeaders: true,
  legacyHeaders: false,
  store: new PgRateLimitStore('v1'),
  keyGenerator: (req) => {
    const apiReq = req as ApiKeyAuthenticatedRequest;
    return apiReq.apiKey?.id || getClientIp(req);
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
  keyGenerator: (req) => getClientIp(req),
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

// ── Apply auth + rate limiting to everything below ────────────────────────

router.use(apiKeyAuth);
router.use(apiRateLimiter);

/**
 * Add what we already knew about each finding: whether it is new, was fixed
 * and came back, or was ignored on purpose. One indexed read; a failure here
 * must never stop someone reading their report.
 */
async function withFindingState<T extends { findings?: unknown }>(
  userId: string,
  payload: T,
): Promise<T> {
  const items = payload.findings;
  if (!Array.isArray(items) || items.length === 0) return payload;

  try {
    const rows = await loadStateForFindings(userId, items as Finding[]);
    return { ...payload, findings: attachState(items as Finding[], rows) };
  } catch (error: any) {
    console.warn('[API] Finding state lookup failed:', error?.message || error);
    return payload;
  }
}

// Site-scoped routes (domains, site-analysis fix plans). Mounted here so they
// inherit the credential check, the rate limiter and usage logging above.
router.use(apiV1DomainsRouter);
// Fix verification and generated artifacts, mounted for the same reason.
router.use(apiV1FindingsRouter);
router.use(apiV1ArtifactsRouter);

// ── UUID validation helper ────────────────────────────────────────────────

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── POST /analyze ─────────────────────────────────────────────────────────

const analyzeSchema = z.object({
  url: z.string().min(1, 'URL is required'),
  scope: z.enum(['full', 'content', 'crawlability']).default('full'),
  options: z
    .object({
      waitForCompletion: z.boolean().default(false),
    })
    .default({}),
});

router.post(
  '/analyze',
  requireScope('analyze'),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    try {
      // Parse & validate body
      const parsed = analyzeSchema.safeParse(req.body);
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

      const { url, scope, options } = parsed.data;

      // Validate URL
      const urlValidation = await validateURL(url);
      if (!urlValidation.isValid) {
        return apiError(res, 400, 'INVALID_URL', urlValidation.error || 'Invalid or unsafe URL');
      }

      // Check API credit limits
      const effectivePlan = resolveEffectivePlan(
        (req.user as any)?.plan,
        req.user!.role,
        getClientIp(req),
      );
      const usageLimitCheck = await isApiCreditOverLimit(effectivePlan, req.user!.id);

      if (usageLimitCheck.overLimit) {
        return apiError(res, 402, 'CREDITS_EXHAUSTED', 'API credit limit reached', {
          used: usageLimitCheck.usage.used,
          limit: usageLimitCheck.usage.limit,
        });
      }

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
          url: urlValidation.sanitizedUrl || url,
          userId: req.user!.id,
        },
        { userId: req.user!.id, role: req.user!.role },
      );

      // Store scope + API key ID in finalScores metadata (best-effort — worker defaults to 'full' if missing)
      await storage
        .updateAnalysisReport(
          report.id,
          { finalScores: { apiScope: scope, source: 'api', apiKeyId: req.apiKey!.id } as any },
          { userId: req.user!.id, role: req.user!.role },
        )
        .catch((err) => {
          console.warn(
            `[API] Failed to store scope metadata for report ${report.id}:`,
            err?.message,
          );
        });

      // Start the analysis worker
      startAnalysisWorker(report.id);

      // Synchronous mode: wait for completion (capped concurrency — see syncWaitSlots)
      if (options.waitForCompletion && syncWaitSlots.tryAcquire()) {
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

          while (Date.now() - startTime < maxWaitMs && !clientDisconnected) {
            await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
            pollIntervalMs = Math.min(pollIntervalMs * 2, 2_000); // 500 → 1000 → 2000 → 2000...
            if (clientDisconnected) break;

            const currentReport = await storage.getAnalysisReport(report.id, {
              userId: req.user!.id,
              role: req.user!.role,
            });

            if (!currentReport) {
              return apiError(res, 404, 'NOT_FOUND', 'Report was deleted or access revoked');
            }

            if (currentReport.status === 'complete') {
              // Backfill overall score if missing
              if (!(currentReport.finalScores as any)?.overall) {
                try {
                  const overall = calculateTotalAIReadinessScore(currentReport);
                  const updatedScores = { ...(currentReport.finalScores as any), overall };
                  await storage.updateAnalysisReport(report.id, { finalScores: updatedScores });
                  (currentReport.finalScores as any) = updatedScores;
                } catch {
                  /* non-critical */
                }
              }

              const transformed = transformReportForApi(currentReport, scope);
              const gated = gateApiReport(currentReport, transformed, effectivePlan);
              return apiResponse(res, 200, gated);
            }

            if (currentReport.status === 'failed' || currentReport.status === 'error') {
              return apiError(
                res,
                500,
                'ANALYSIS_FAILED',
                currentReport.errorMessage || 'Analysis failed',
              );
            }
          }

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
          syncWaitSlots.release();
        }
      }

      // Async mode (default), or degraded sync when the concurrent-wait cap is full
      const degradedSync = options.waitForCompletion === true;
      return apiResponse(res, 202, {
        reportId: report.id,
        scope,
        status: 'queued',
        estimatedSeconds: scope === 'full' ? 30 : scope === 'crawlability' ? 12 : 20,
        ...(degradedSync && {
          message:
            'Synchronous capacity is full — analysis started in async mode. Poll the status endpoint.',
        }),
        statusUrl: `/api/v1/reports/${report.id}/status`,
        reportUrl: `/api/v1/reports/${report.id}`,
      });
    } catch (error) {
      console.error('API v1 analyze error:', error);
      if (error instanceof z.ZodError) {
        return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid request data');
      }
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to start analysis');
    }
  },
);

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
        userId: req.user!.id,
        role: req.user!.role,
      });

      if (!report) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }

      // Ownership is enforced by RLS via userContext above.
      // If the report doesn't belong to this user, it won't be returned.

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

      return apiResponse(res, 200, {
        reportId: report.id,
        scope,
        status,
        progress,
        steps,
      });
    } catch (error: any) {
      // RLS violations or permission errors should return NOT_FOUND (not INTERNAL_ERROR)
      if (
        error?.code === '42501' ||
        error?.message?.includes('permission') ||
        error?.message?.includes('policy')
      ) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }
      console.error('API v1 report status error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to fetch report status');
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
        userId: req.user!.id,
        role: req.user!.role,
      });

      if (!report) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }

      // Check ownership (non-admin)
      if (req.user!.role !== 'admin' && report.userId !== req.user!.id) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }

      // If not complete, return 202 with status
      if (report.status !== 'complete') {
        const status = report.status === 'processing' ? 'analyzing' : report.status;
        return apiResponse(res, 202, {
          reportId: report.id,
          status,
          statusUrl: `/api/v1/reports/${report.id}/status`,
        });
      }

      // Backfill overall score if missing
      if (!(report.finalScores as any)?.overall) {
        try {
          const overall = calculateTotalAIReadinessScore(report);
          const updatedScores = { ...(report.finalScores as any), overall };
          await storage.updateAnalysisReport(report.id, { finalScores: updatedScores });
          (report.finalScores as any) = updatedScores;
        } catch {
          /* non-critical */
        }
      }

      const scope = (report.finalScores as any)?.apiScope || 'full';
      const transformed = transformReportForApi(report, scope);
      const effectivePlan = resolveEffectivePlan(
        (req.user as any)?.plan,
        req.user!.role,
        getClientIp(req),
      );
      const gated = gateApiReport(report, transformed, effectivePlan);
      return apiResponse(res, 200, await withFindingState(req.user!.id, gated));
    } catch (error: any) {
      // RLS violations or permission errors should return NOT_FOUND (not INTERNAL_ERROR)
      if (
        error?.code === '42501' ||
        error?.message?.includes('permission') ||
        error?.message?.includes('policy')
      ) {
        return apiError(res, 404, 'NOT_FOUND', 'Report not found');
      }
      console.error('API v1 get report error:', error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to fetch report');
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

    const report = await storage.getAnalysisReport(id, {
      userId: req.user!.id,
      role: req.user!.role,
    });

    if (!report) {
      return apiError(res, 404, 'NOT_FOUND', 'Report not found');
    }

    // Only allow cancellation of in-progress analyses
    const cancellableStatuses = ['queued', 'processing', 'fetching', 'rendering', 'analyzing_ai'];
    if (!cancellableStatuses.includes(report.status)) {
      return apiError(
        res,
        409,
        'NOT_CANCELLABLE',
        `Report cannot be cancelled — status is '${report.status}'`,
      );
    }

    // Atomic conditional update — prevents TOCTOU race where two concurrent
    // cancellations both pass the status check and both report success.
    const { db: database } = await import('../db');
    const cancelResult = await database.execute(
      sql`UPDATE analysis_reports
          SET status = 'cancelled', error_message = 'Cancelled by user via API', updated_at = NOW()
          WHERE id = ${id} AND status = ANY(${cancellableStatuses})
          RETURNING id`,
    );

    if (!cancelResult.rows.length) {
      return apiError(res, 409, 'NOT_CANCELLABLE', 'Report was already cancelled or completed');
    }

    return apiResponse(res, 200, {
      reportId: id,
      status: 'cancelled',
      message: 'Analysis cancelled.',
    });
  } catch (error: any) {
    if (
      error?.code === '42501' ||
      error?.message?.includes('permission') ||
      error?.message?.includes('policy')
    ) {
      return apiError(res, 404, 'NOT_FOUND', 'Report not found');
    }
    console.error('API v1 cancel report error:', error);
    return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to cancel report');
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

      const VALID_REPORT_STATUSES = [
        'queued',
        'processing',
        'complete',
        'failed',
        'error',
        'cancelled',
      ] as const;
      const statusFilter = req.query.status as string;
      if (statusFilter) {
        if (!VALID_REPORT_STATUSES.includes(statusFilter as any)) {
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

      const { reports, total } = await storage.getUserReports({
        userId: req.user!.id,
        limit,
        offset,
        ...filterParams,
      });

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
      const effectivePlan = resolveEffectivePlan(
        (req.user as any)?.plan,
        req.user!.role,
        getClientIp(req),
      );
      const usage = await getFullUsage(effectivePlan, req.user!.id);
      const period = await getMonthPeriod(req.user!.id);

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
      const userId = req.user!.id;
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

const webhookEventEnum = z.enum(['report.completed', 'report.failed']);

const webhookCreateSchema = z.object({
  url: z.string().min(1, 'URL is required').max(2048),
  events: z.array(webhookEventEnum).min(1).default(['report.completed']),
});

const webhookUpdateSchema = z.object({
  url: z.string().min(1).max(2048).optional(),
  events: z.array(webhookEventEnum).min(1).optional(),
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

      const { url, events } = parsed.data;
      const { webhook, secret } = await createWebhook(req.apiKey!.id, req.user!.id, url, events);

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
      const webhooks = await listWebhooks(req.user!.id);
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

      const updated = await updateWebhook(id, req.user!.id, parsed.data);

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

      const deleted = await deleteWebhook(id, req.user!.id);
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

      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
      const offset = (page - 1) * limit;

      const { deliveries, total } = await getWebhookDeliveries(id, req.user!.id, limit, offset);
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

      const result = await sendTestWebhook(id, req.user!.id);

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
