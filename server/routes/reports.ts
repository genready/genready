import { Router, type Request, type Response } from 'express';
import { getQueuePlace } from '../workers/analysis/queuePlace';
import { storage } from '../storage';
import { isReportOfViewer } from '../repositories/reportOwnership';
import { clientNameForDomain } from '../ee/clients';
import { aiPromptPositionsSchema, canEditReport } from '../services/reportPositions';
import { insertAnalysisReportSchema } from '@shared/schemas/reports';
import { calculateTotalAIReadinessScore } from '@shared/scoring';
import { recordedAddress } from '@shared/pageAddress';
import { startAnalysisWorker, captureScreenshot } from '../workers/analysisWorker';
import { aiService } from '../services/ai';
import {
  authenticateToken,
  optionalAuthenticateToken,
  requireAdmin,
  type AuthenticatedRequest,
} from '../auth';
import { z } from 'zod';
import { validateURL, logSuspiciousURL } from '../utils/urlSecurity';
import { onScreenshotReady, emitScreenshotReady } from '../events/reportEvents';
import rateLimit from 'express-rate-limit';
import {
  getMonthPeriod,
  resolveEffectivePlan,
  getFullUsage,
  countTodayNonCachedReports,
} from '../services/usageService';
import { trackEvent } from '../services/analyticsService';
import { visitorOf } from '../services/visitor';
import { handleRateLimitViolation, getClientIp } from '../middleware/securityMiddleware';
import { pdfExportLimiter } from '../middleware/pdfRateLimit';
import { createHash } from 'crypto';
import {
  hasFeature,
  getPlanLimits,
  historyRetentionCutoff,
  ANON_SCANS_PER_DAY_PER_IP,
} from '@shared/plans';
import { decideScanGuardrail, getNextUtcMidnight } from '../services/scanGuardrails';
import { webReportEntitlements } from '../services/entitlementService';
import { serializeReportForViewer } from '../services/reportSerializer';
import { pdfExportFilename } from '../utils/pdfFilename';
import { sweepPdfCache } from '../utils/pdfCache';
import { resolveBranding, brandingAccountId } from '../utils/pdfBranding';
import { buildReportPrintPath } from '../utils/reportPrintPath';
import { renderPdf } from '../services/pdfRender';
import { getDomain } from '../services/domainService';
import {
  fetchPlatformStats,
  emptyStats,
  type PlatformStats,
} from '../services/platformStatsService';
import { getClientIpKey } from '../utils/clientIpKey';
import { withKeyLock } from '../utils/keyedLock';
import { needsSignIn, SIGN_IN_REQUIRED } from '../selfHost/signInRequired';
import { findScreenshotForContent } from '../workers/analysis/contentHashService';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}

const router = Router();

/**
 * Key for the anonymous daily scan count. The IP alone: the User-Agent is
 * chosen by the client, so adding it let each new User-Agent start at zero.
 */
function anonScanKey(ip: string): string {
  return createHash('sha256').update(ip).digest('hex');
}

// Rate limiters for URL analysis endpoint
const anonymousAnalyzeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 50,
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: (req) => getClientIpKey(req),
  handler: async (req, res) => {
    await handleRateLimitViolation(req);
    res.status(429).json({
      message: 'Too many requests from this IP, please try again later.',
    });
  },
});

const authenticatedAnalyzeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 300,
  message: 'Too many requests from this account, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: (req) => {
    const authReq = req as AuthenticatedRequest;
    if (authReq.account?.actorId) {
      return `user-${authReq.account.actorId}`;
    }
    return getClientIpKey(req);
  },
  handler: async (req, res) => {
    await handleRateLimitViolation(req);
    res.status(429).json({
      message: 'Too many requests from this account, please try again later.',
    });
  },
});

const analyzeLimiter = (req: any, res: any, next: any) => {
  // A self-hosted copy scans only for people with an account.
  if (needsSignIn(req)) return res.status(401).json(SIGN_IN_REQUIRED);
  const authReq = req as AuthenticatedRequest;
  if (authReq.account?.actorId) {
    return authenticatedAnalyzeLimiter(req, res, next);
  } else {
    return anonymousAnalyzeLimiter(req, res, next);
  }
};

// Public platform stats (cached 5 minutes). Query + shaping live in
// server/services/platformStatsService.ts; this handler only caches and serves.
const STATS_TTL_MS = 5 * 60 * 1000;
let statsCache: { data: PlatformStats; expiresAt: number } | null = null;
router.get('/api/stats', async (_req, res) => {
  try {
    if (statsCache && Date.now() < statsCache.expiresAt) {
      return res.json(statsCache.data);
    }
    const { pool } = await import('../db');
    const data = await fetchPlatformStats(pool);
    statsCache = { data, expiresAt: Date.now() + STATS_TTL_MS };
    res.json(data);
  } catch {
    res.json(emptyStats());
  }
});

// Create analysis job endpoint
/** The page of our site that sent the request, as a route. Nothing for another site. */
function pageOf(req: Request): { page?: string } {
  const host = req.headers.host ?? '';
  const address = recordedAddress(req.headers.referer ?? '', host);
  if (!address) return {};
  const url = new URL(address);
  return url.host === host ? { page: url.pathname } : {};
}

router.post('/api/analyze', optionalAuthenticateToken as any, analyzeLimiter, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const sessionId = req.headers['x-session-id'] as string | undefined;
    const validatedData = insertAnalysisReportSchema.parse(req.body);

    const urlValidation = await validateURL(validatedData.url);

    if (!urlValidation.isValid) {
      const userContext = {
        userId: authReq.account?.actorId,
        ip: req.ip || req.connection.remoteAddress || 'unknown',
      };
      logSuspiciousURL(validatedData.url, urlValidation.error || 'Failed validation', userContext);

      return res.status(400).json({
        message: urlValidation.error || 'Invalid or potentially unsafe URL',
        details:
          "The URL provided does not meet our security requirements. Please ensure you're using a public HTTP/HTTPS URL.",
      });
    }

    if (urlValidation.warnings && urlValidation.warnings.length > 0) {
      console.warn('URL validation warnings:', {
        url: urlValidation.sanitizedUrl,
        warnings: urlValidation.warnings,
        userId: authReq.account?.actorId,
      });
    }

    const clientIp = getClientIpKey(req);
    const effectivePlan = authReq.account?.plan ?? 'free';
    const limits = getPlanLimits(effectivePlan);

    // Count, check and insert under one lock per user, or parallel requests
    // all read the same count and all pass the daily cap (audit run-3). One
    // process (PM2 fork) runs the server, so an in-process lock is enough.
    const admit = async () => {
      let anonScansToday = 0;
      let userScansToday = 0;
      if (!authReq.user) {
        // Count first, then check. Reading the count before writing it let
        // parallel requests all see the same count and all pass.
        anonScansToday = (await storage.incrementAnonymousScan(anonScanKey(clientIp))) - 1;
      } else if (limits.scansPerDayPerUser !== null) {
        userScansToday = await countTodayNonCachedReports(authReq.account!.ownerId);
      }

      const guardrail = decideScanGuardrail({
        isAuthenticated: Boolean(authReq.user),
        anonScansToday,
        userScansToday,
        dailyCap: limits.scansPerDayPerUser,
      });
      if (!guardrail.allowed) {
        res.status(429).json({
          message:
            guardrail.reason === 'anon_daily_cap'
              ? 'Daily scan limit reached for anonymous scans. Create a free account to keep scanning.'
              : "You've hit today's fair-use scan limit. It resets at midnight UTC.",
          code: 'SCAN_GUARDRAIL_REACHED',
          reason: guardrail.reason,
          resetAt: getNextUtcMidnight().toISOString(),
          plan: effectivePlan,
        });
        return null;
      }

      const reportData = {
        ...validatedData,
        url: urlValidation.sanitizedUrl || validatedData.url,
        userId: authReq.account?.ownerId,
        sessionId: authReq.user ? undefined : sessionId,
      };

      const userContext = authReq.user
        ? {
            userId: authReq.account!.ownerId,
            role: authReq.user.role,
          }
        : undefined;

      const report = await storage.createAnalysisReport(reportData, userContext);
      return { report };
    };
    const capKey =
      authReq.user && limits.scansPerDayPerUser !== null
        ? `scan-cap:${authReq.account!.ownerId}`
        : null;
    const admitted = capKey ? await withKeyLock(capKey, admit) : await admit();
    if (!admitted) return;
    const { report } = admitted;
    trackEvent({
      userId: authReq.account?.actorId,
      eventType: 'scan_started',
      eventData: pageOf(req),
      ...visitorOf(req),
    }).catch(() => {});

    startAnalysisWorker(report.id);

    res.json({ jobId: report.id });
  } catch (error) {
    console.error('Error creating analysis job:', error);

    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: 'Invalid request data format' });
    }

    res.status(500).json({ message: 'Failed to create analysis job' });
  }
});

// Lightweight status endpoint for polling during analysis
router.get('/api/report/:jobId/status', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { jobId } = req.params;
    if (!isValidUUID(jobId)) {
      return res.status(400).json({ message: 'Invalid report ID format' });
    }

    const userContext = authReq.user
      ? {
          userId: authReq.account!.ownerId,
          role: authReq.user.role,
        }
      : undefined;

    const report = await storage.getAnalysisReportStatus(jobId, userContext);

    if (!report) {
      return res.status(404).json({ message: 'Analysis report not found' });
    }

    // Anyone with the link may poll; the ids of the owner and of the browser
    // session are for server checks only.
    const { userId, sessionId, ...rest } = report;
    const isOwner = isReportOfViewer(
      { userId, sessionId },
      {
        ownerId: authReq.account?.ownerId,
        sessionId: req.headers['x-session-id'] as string | undefined,
      },
    );
    const status = { ...rest, isOwner };
    if (report.status !== 'queued' || !report.createdAt) return res.json(status);
    // The place in line is extra: without it the poll still gets the status.
    const queue = await getQueuePlace({ id: report.id }).catch((err) => {
      console.warn('Could not read the queue place:', err?.message);
      return undefined;
    });
    res.json(queue ? { ...status, queue } : status);
  } catch (error) {
    console.error('Error fetching report status:', error);
    res.status(500).json({ message: 'Failed to fetch report status' });
  }
});

// Get analysis report status and results
router.get('/api/report/:jobId', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { jobId } = req.params;
    if (!isValidUUID(jobId)) {
      return res.status(400).json({ message: 'Invalid report ID format' });
    }

    const userContext = authReq.user
      ? {
          userId: authReq.account!.ownerId,
          role: authReq.user.role,
        }
      : undefined;

    const report = await storage.getAnalysisReport(jobId, userContext);

    if (!report) {
      return res.status(404).json({ message: 'Analysis report not found' });
    }

    // Lazily backfill finalScores.overall for older reports
    if (report.status === 'complete' && (report.finalScores as any)?.overall === undefined) {
      try {
        const overall = calculateTotalAIReadinessScore(report);
        const updatedScores = { ...((report.finalScores as any) ?? {}), overall };
        await storage.updateAnalysisReport(jobId, { finalScores: updatedScores });
        (report.finalScores as any) = updatedScores;
      } catch {
        // Non-critical
      }
    }

    const { cleanedHtml, ...lightReport } = report as any;

    const effectivePlan = authReq.account?.plan ?? 'free';
    const entitlements = webReportEntitlements(effectivePlan);

    let ownerPaid = false;
    if (report.userId) {
      try {
        const owner = await storage.getUser(report.userId);
        ownerPaid = owner ? resolveEffectivePlan(owner.plan, owner.role) !== 'free' : false;
      } catch (ownerError) {
        // The report must still load. Fail closed: if we cannot tell, treat the
        // owner as paid, so a paying customer's readers never see the panel.
        ownerPaid = true;
        console.error('Error resolving report owner plan:', ownerError);
      }
    }

    return res.json(serializeReportForViewer(lightReport, entitlements, { ownerPaid }));
  } catch (error) {
    console.error('Error fetching analysis report:', error);
    res.status(500).json({ message: 'Failed to fetch analysis report' });
  }
});

// Generate PDF export of a completed analysis report
// Lazy screenshot capture. Site-analysis bulk runs skip screenshots so we
// don't burn N credits on a 2000-page crawl — this endpoint is called from
// the report page on first open when `screenshotUrl` is null.
router.post('/api/report/:jobId/screenshot', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { jobId } = req.params;
    if (!isValidUUID(jobId)) {
      return res.status(400).json({ message: 'Invalid report ID format' });
    }

    const userContext = authReq.user
      ? { userId: authReq.account!.ownerId, role: authReq.user.role }
      : undefined;
    const report = await storage.getAnalysisReport(jobId, userContext);
    if (!report) return res.status(404).json({ message: 'Report not found' });
    if (report.screenshotUrl) {
      return res.json({ screenshotUrl: report.screenshotUrl, cached: true });
    }

    // A failed scan has no page to show, and its site may have refused us.
    if (report.status !== 'complete') return res.json({ screenshotUrl: null, cached: false });

    // Reports of the same unchanged page share one screenshot and one paid
    // capture. A cached clone is a new report id, and each one used to pay
    // (security audit run-3). A changed page has a new hash, so it is captured.
    const shared = report.contentHash
      ? await findScreenshotForContent(report.url, report.contentHash)
      : null;
    if (shared) {
      await storage.updateAnalysisReport(jobId, { screenshotUrl: shared });
      emitScreenshotReady(jobId, shared);
      return res.json({ screenshotUrl: shared, cached: true });
    }

    if (needsSignIn(req)) return res.status(401).json(SIGN_IN_REQUIRED);
    const screenshotUrl = await captureScreenshot(
      report.url,
      jobId,
      report.contentHash ? `${report.url}|${report.contentHash}` : jobId,
    );
    if (screenshotUrl) {
      await storage.updateAnalysisReport(jobId, { screenshotUrl });
      emitScreenshotReady(jobId, screenshotUrl);
    }
    return res.json({ screenshotUrl, cached: false });
  } catch (error) {
    console.error('Lazy screenshot capture error:', error);
    return res.status(500).json({ message: 'Failed to capture screenshot' });
  }
});

// Expired PDF cache entries are swept once per process start.
void sweepPdfCache();

router.get(
  '/api/report/:jobId/pdf',
  optionalAuthenticateToken as any,
  pdfExportLimiter,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { jobId } = req.params;

      if (!isValidUUID(jobId)) {
        return res.status(400).json({ message: 'Invalid report ID format' });
      }

      const userContext = authReq.user
        ? {
            userId: authReq.account!.ownerId,
            role: authReq.user.role,
          }
        : undefined;

      const report = await storage.getAnalysisReport(jobId, userContext);
      if (!report) {
        return res.status(404).json({ message: 'Analysis report not found' });
      }
      if (report.status !== 'complete') {
        return res.status(400).json({ message: 'Report is not complete yet' });
      }

      const pdfPlan = authReq.account?.plan ?? 'free';
      if (!hasFeature(pdfPlan, 'report.pdfExport')) {
        return res.status(403).json({
          message: 'PDF export is available on paid plans.',
          code: 'FEATURE_LOCKED',
          feature: 'report.pdfExport',
        });
      }

      // report.domainId is intrinsic column data on the report row this
      // route already loaded through storage.getAnalysisReport's own
      // authorization path above (RLS-scoped for a signed-in user, the
      // same anonymous lookup every other field on `report` goes through
      // otherwise) - not a user-supplied id. Reading the domain it points
      // at is exactly as safe as the sibling site-analysis PDF route
      // (server/routes/domains.ts) trusting sa.domainId off an
      // already-authorized site-analysis row. getDomain() itself performs
      // no ownership check, so this reasoning is what makes the read safe,
      // not the function.
      // Only the report owner's own domain: rows cloned from another tenant's
      // cached report before the audit run-3 fix carry that tenant's domain_id.
      const linked = report.domainId ? await getDomain(report.domainId) : null;
      const domain = linked && linked.userId === report.userId ? linked : null;
      const branding = resolveBranding({
        plan: pdfPlan,
        user: authReq.account?.owner ?? {},
        // The client of the site first, then the free-text client name, then
        // the domain's display name. When none is set, the "Prepared by ...
        // for ..." line is left out (see resolveBranding's own `|| null`). A
        // report with no domainId keeps clientName null, so behaviour for
        // reports outside a site analysis is unchanged.
        clientName:
          (domain ? await clientNameForDomain(domain.id) : null) ??
          domain?.clientName ??
          domain?.displayName ??
          null,
      });
      const filename = pdfExportFilename(branding.filenameSlug, report.url, report.createdAt);
      const printPath = buildReportPrintPath(jobId, branding);

      let reportDomain = 'unknown';
      try {
        reportDomain = new URL(report.url).hostname;
      } catch {}
      const reportDate = report.createdAt
        ? new Date(report.createdAt).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          })
        : new Date().toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          });

      let pdf: Buffer;
      let cached: boolean;
      try {
        ({ pdf, cached } = await renderPdf({
          printPath,
          branding,
          cache: {
            kind: 'report',
            id: jobId,
            userId: brandingAccountId({ id: authReq.account?.ownerId }),
          },
          documentDomain: reportDomain,
          documentDate: reportDate,
          authToken: (req as any).cookies?.['auth-token'],
        }));
      } catch (err: any) {
        console.error(
          `[PDF Export] Failed to generate PDF for ${jobId}:`,
          err?.message?.slice(0, 200),
        );
        return res.status(500).json({ message: 'Failed to generate PDF. Please try again.' });
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-PDF-Cache', cached ? 'hit' : 'miss');
      res.send(pdf);
    } catch (error) {
      console.error('Error generating PDF export:', error);
      res.status(500).json({ message: 'Failed to generate PDF export' });
    }
  },
);

// Get user's analysis reports with pagination
router.get('/api/my-reports', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const sessionId = req.headers['x-session-id'] as string | undefined;
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = Math.max(0, parseInt(req.query.offset as string) || 0);

    if (!authReq.user && !sessionId) {
      return res.status(400).json({ message: 'Authentication or session ID required' });
    }

    const result = await storage.getUserReports({
      userId: authReq.account?.ownerId,
      sessionId,
      limit,
      offset,
      createdAfter: historyRetentionCutoff(authReq.account?.plan ?? 'free'),
    });

    res.json(result);
  } catch (error) {
    console.error('Error fetching user reports:', error);
    res.status(500).json({ message: 'Failed to fetch reports' });
  }
});

// Get score history for a URL
router.get('/api/history', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const sessionId = req.headers['x-session-id'] as string | undefined;
    const url = req.query.url as string | undefined;

    if (!url) {
      return res.status(400).json({ message: 'url query parameter is required' });
    }

    if (!authReq.user && !sessionId) {
      return res.status(400).json({ message: 'Authentication or session ID required' });
    }

    const reports = await storage.getReportsByUrl(
      url,
      authReq.account?.ownerId,
      sessionId,
      historyRetentionCutoff(authReq.account?.plan ?? 'free'),
    );
    res.json(reports);
  } catch (error) {
    console.error('Error fetching URL history:', error);
    res.status(500).json({ message: 'Failed to fetch history' });
  }
});

// Get current month usage
router.get('/api/usage', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const sessionId = req.headers['x-session-id'] as string | undefined;
    const clientIp = getClientIpKey(req);

    const effectivePlan = authReq.account?.plan ?? 'free';

    const usage = await getFullUsage(
      effectivePlan,
      authReq.account?.ownerId,
      authReq.user ? undefined : sessionId,
    );
    const period = await getMonthPeriod(authReq.account?.ownerId);
    const limits = getPlanLimits(effectivePlan);
    const resetAt = getNextUtcMidnight().toISOString();

    // Anonymous usage: track by fingerprint
    if (!authReq.user) {
      const anonLimit = ANON_SCANS_PER_DAY_PER_IP;
      // Refused requests also count, so the stored count can pass the limit.
      const anonUsed = Math.min(
        anonLimit,
        await storage.getAnonymousScanCount(anonScanKey(clientIp)),
      );
      return res.json({
        // Legacy shape (kept for existing client consumers until Task 10/12).
        used: anonUsed,
        limit: anonLimit,
        remaining: Math.max(0, anonLimit - anonUsed),
        isUnlimited: false,
        subscribed: false,
        plan: 'anonymous',
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        bonusCredits: 0,
        // New guardrail-era shape.
        scansToday: anonUsed,
        dailyCap: anonLimit,
        resetAt,
      });
    }

    const userScansToday = await countTodayNonCachedReports(authReq.account!.ownerId);

    // Daily fair-use cap comes straight from the plan (the per-user
    // monthly_scan_limit override is intentionally unwired — see the note in
    // POST /api/analyze).
    const dailyCap = limits.scansPerDayPerUser;

    // Web-UI scans are unlimited in the pivot model; "unlimited" here means the
    // user has no daily fair-use guardrail (paid/internal).
    const planIsUnlimited = dailyCap === null;

    // Top-level used/limit/remaining mirror the daily guardrail bucket so the
    // existing dashboard/header UI keeps showing sensible numbers.
    const topUsed = userScansToday;
    const topLimit = planIsUnlimited ? null : dailyCap;
    const topRemaining = planIsUnlimited ? null : Math.max(0, (dailyCap ?? 0) - userScansToday);

    // The user's actual subscription plan (for profile display)
    const subscriptionPlan = authReq.account?.owner.plan || 'free';

    res.json({
      // Legacy shape (kept for existing client consumers until Task 10/12).
      used: topUsed,
      limit: topLimit,
      remaining: topRemaining,
      isUnlimited: planIsUnlimited,
      subscribed: planIsUnlimited,
      plan: effectivePlan,
      subscriptionPlan,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      // Welcome/bonus scan credits were retired in the pricing pivot; these
      // legacy fields are retained (as null/0) so the current client keeps
      // compiling until the Task 10/12 client rewrite.
      bonusCredits: 0,
      dailyReports: null,
      welcomeCreditsRemaining: null,
      nextResetAt: resetAt,
      apiCredits: {
        used: usage.apiCredits.used,
        limit: usage.apiCredits.limit,
        remaining: usage.apiCredits.remaining,
        isUnlimited: usage.apiCredits.isUnlimited,
      },
      // New guardrail-era shape (spec §7).
      scansToday: userScansToday,
      dailyCap,
      resetAt,
    });
  } catch (error) {
    console.error('Error fetching usage:', error);
    res.status(500).json({ message: 'Failed to fetch usage' });
  }
});

// Delete an analysis report
router.delete('/api/report/:jobId', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { jobId } = req.params;
    if (!isValidUUID(jobId)) {
      return res.status(400).json({ message: 'Invalid report ID format' });
    }
    const sessionId = req.headers['x-session-id'] as string | undefined;

    if (!authReq.user && !sessionId) {
      return res.status(400).json({ message: 'Authentication or session ID required' });
    }

    const deleted = await storage.deleteReport(jobId, {
      userId: authReq.account?.ownerId,
      sessionId,
    });

    if (!deleted) {
      return res
        .status(404)
        .json({ message: "Report not found or you don't have permission to delete it" });
    }

    res.json({ message: 'Report deleted successfully' });
  } catch (error) {
    console.error('Error deleting report:', error);
    res.status(500).json({ message: 'Failed to delete report' });
  }
});

// Get extracted text for readability analysis
router.get(
  '/api/report/:jobId/extracted-text',
  optionalAuthenticateToken as any,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { jobId } = req.params;
      if (!isValidUUID(jobId)) {
        return res.status(400).json({ message: 'Invalid report ID format' });
      }

      const userContext = authReq.user
        ? {
            userId: authReq.account!.ownerId,
            role: authReq.user.role,
          }
        : undefined;

      const report = await storage.getAnalysisReport(jobId, userContext);

      if (!report) {
        return res.status(404).json({ message: 'Analysis report not found' });
      }

      if (!report.extractedText) {
        return res.status(404).json({ message: 'Extracted text not available' });
      }

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(report.extractedText);
    } catch (error) {
      console.error('Error fetching extracted text:', error);
      res.status(500).json({ message: 'Failed to fetch extracted text' });
    }
  },
);

// Get markdown from Readability's cleaned HTML
router.get(
  '/api/report/:jobId/readability-markdown',
  optionalAuthenticateToken as any,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { jobId } = req.params;
      if (!isValidUUID(jobId)) {
        return res.status(400).json({ message: 'Invalid report ID format' });
      }

      const userContext = authReq.user
        ? {
            userId: authReq.account!.ownerId,
            role: authReq.user.role,
          }
        : undefined;

      const report = await storage.getAnalysisReport(jobId, userContext);

      if (!report) {
        return res.status(404).json({ message: 'Analysis report not found' });
      }

      if (!report.readabilityMarkdown) {
        return res.status(404).json({ message: 'Readability markdown not available' });
      }

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(report.readabilityMarkdown);
    } catch (error) {
      console.error('Error fetching readability markdown:', error);
      res.status(500).json({ message: 'Failed to fetch readability markdown' });
    }
  },
);

// No route serves cleanedHtml: it is a scanned page's unsanitized markup, and
// serving it as text/html on this origin let that page run script (audit run-3).

// Update AI prompt positions for a report
router.patch('/api/report/:jobId/positions', authenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { jobId } = req.params;
    if (!isValidUUID(jobId)) {
      return res.status(400).json({ message: 'Invalid report ID format' });
    }
    const parsed = aiPromptPositionsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid positions' });
    }

    const report = await storage.getAnalysisReport(jobId, {
      userId: authReq.account!.ownerId,
      role: authReq.user!.role,
    });

    // Reports are readable by link, so loading one is not ownership.
    if (
      !report ||
      !canEditReport(report, { id: authReq.account!.ownerId, role: authReq.user!.role })
    ) {
      return res.status(404).json({ message: 'Analysis report not found' });
    }

    // Ownership is settled above. The RLS-context update path only writes an
    // allowlist of columns that never included aiPromptPositions, so it built
    // "SET , updated_at" and every save failed with a syntax error.
    await storage.updateAnalysisReport(jobId, { aiPromptPositions: parsed.data });

    res.json({ message: 'Positions updated successfully' });
  } catch (error) {
    console.error('Error updating AI prompt positions:', error);
    res.status(500).json({ message: 'Failed to update positions' });
  }
});

// Admin: reset anonymous scan counts + rate-limit buckets for an IP (defaults to requester)
router.post(
  '/api/admin/reset-ip-counts',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const targetIp =
        (typeof req.body?.ipAddress === 'string' && req.body.ipAddress.trim()) || getClientIp(req);
      // Clear the DB-tracked anonymous daily count for this IP. The key was
      // IP + the admin's own User-Agent, so a reset for another IP missed.
      const anonymousDeleted = await storage.resetAnonymousScan(anonScanKey(targetIp));

      // Clear in-memory express-rate-limit buckets for this IP
      let rateLimitersCleared = 0;
      try {
        anonymousAnalyzeLimiter.resetKey(targetIp);
        rateLimitersCleared++;
      } catch (e) {
        console.warn('Failed to reset anonymous limiter key:', e);
      }
      try {
        authenticatedAnalyzeLimiter.resetKey(targetIp);
        rateLimitersCleared++;
      } catch (e) {
        console.warn('Failed to reset authenticated limiter key (ip):', e);
      }
      // The authenticated limiter keys by `user-<id>` when a user is logged in
      const authReq = req as AuthenticatedRequest;
      if (authReq.account?.actorId) {
        try {
          authenticatedAnalyzeLimiter.resetKey(`user-${authReq.account.actorId}`);
          rateLimitersCleared++;
        } catch (e) {
          console.warn('Failed to reset authenticated limiter key (user):', e);
        }
      }

      res.json({
        message: 'IP counts reset',
        ipAddress: targetIp,
        anonymousScansDeleted: anonymousDeleted,
        rateLimitersCleared,
      });
    } catch (error) {
      console.error('Error resetting IP counts:', error);
      res.status(500).json({ message: 'Failed to reset IP counts' });
    }
  },
);

// Get recent analysis reports for admin use
router.get(
  '/api/admin/recent-analyses',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;

      const userContext = authReq.user
        ? {
            userId: authReq.account!.ownerId,
            role: authReq.user.role,
          }
        : undefined;

      const reports = await storage.getRecentAnalysisReports(20, userContext);

      const recentReports = reports
        .filter((report) => report.extractedText)
        .map((report) => ({
          id: report.id,
          url: report.url,
          createdAt: report.createdAt,
          status: report.status,
          title: 'Analysis Report',
        }));

      res.json(recentReports);
    } catch (error) {
      console.error('Error fetching recent analyses:', error);
      res.status(500).json({ message: 'Failed to fetch recent analyses' });
    }
  },
);

// Perform semantic analysis on content
// Admin only: it spends the operator's LLM quota on caller-supplied content,
// and only the admin page uses it (security audit run-1).
router.post(
  '/api/analyze/semantic',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { content, jobId, promptName = 'semantic_summary' } = req.body;

      let analysisContent = content;

      if (jobId) {
        if (typeof jobId !== 'string' || !isValidUUID(jobId)) {
          return res.status(400).json({ message: 'Invalid report ID format' });
        }
        const userContext = authReq.user
          ? {
              userId: authReq.account!.ownerId,
              role: authReq.user.role,
            }
          : undefined;

        const report = await storage.getAnalysisReport(jobId, userContext);
        if (!report) {
          return res.status(404).json({ message: 'Analysis report not found' });
        }
        if (!report.extractedText) {
          return res
            .status(400)
            .json({ message: 'No extracted content available for this analysis' });
        }
        analysisContent = report.extractedText;
      } else if (!content) {
        return res.status(400).json({
          message: 'Either content or jobId is required for semantic analysis',
        });
      }

      const result = await aiService.performSemanticAnalysis(analysisContent, promptName);

      res.json({
        analysis: result,
        promptUsed: promptName,
        sourceType: jobId ? 'analyzed_url' : 'raw_content',
        jobId: jobId || null,
      });
    } catch (error) {
      console.error('Error performing semantic analysis:', error);
      res.status(500).json({
        message: 'Failed to perform semantic analysis',
      });
    }
  },
);

// SSE endpoint for real-time screenshot URL push
router.get('/api/report/:jobId/events', optionalAuthenticateToken as any, async (req, res) => {
  const jobId = req.params.jobId;

  if (!isValidUUID(jobId)) {
    res.status(400).json({ message: 'Invalid report ID format' });
    return;
  }
  // Check if report exists and whether screenshot is already available
  const report = await storage.getAnalysisReport(jobId);
  if (!report) {
    res.status(404).json({ message: 'Report not found' });
    return;
  }

  // If screenshot already available, send it immediately and close
  if (report.screenshotUrl) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.write(
      `data: ${JSON.stringify({ type: 'screenshot', screenshotUrl: report.screenshotUrl })}\n\n`,
    );
    res.end();
    return;
  }

  // Set up SSE
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Send keepalive comment immediately
  res.write(': connected\n\n');

  // Listen for screenshot event
  const cleanup = onScreenshotReady(jobId, (screenshotUrl) => {
    res.write(`data: ${JSON.stringify({ type: 'screenshot', screenshotUrl })}\n\n`);
    res.end();
  });

  // Timeout after 60s — screenshot should be done by then
  const timeout = setTimeout(() => {
    cleanup();
    res.end();
  }, 60000);

  // Clean up on client disconnect
  req.on('close', () => {
    cleanup();
    clearTimeout(timeout);
  });
});

export default router;
