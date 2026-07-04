import { Router, type Response } from 'express';
import { storage } from '../storage';
import { insertAnalysisReportSchema } from '@shared/schemas/reports';
import { calculateTotalAIReadinessScore } from '@shared/scoring';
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
  isReportOverLimit,
  getMonthPeriod,
  resolveEffectivePlan,
  getFullUsage,
} from '../services/usageService';
import { getBrowser } from '../services/browserRenderer';
import { handleRateLimitViolation, getClientIp } from '../middleware/securityMiddleware';
import { getNextUtcMidnight } from '../services/scanQuota';
import { createHash } from 'crypto';
import { isUnlimitedPlan, getEntitlements, hasFeature } from '@shared/plans';
import { getLockedSections } from '@shared/reportSections';
import { combineEntitlements } from '../services/entitlementService';
import { isUnlockedForUser } from '../services/unlockService';
import { serializeReportForViewer } from '../services/reportSerializer';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Shared gate for the raw content-detail endpoints (extracted-text,
 * readability-markdown, cleaned-html). Same entitlement math as the main
 * GET /api/report/:jobId serializer path: effective plan (admin/whitelisted
 * IP → internal) plus any first-full-report unlock grant for the report's
 * domain. Returns true when 'contentDetail' is locked for this viewer.
 */
async function isContentDetailLocked(
  req: Parameters<typeof getClientIp>[0],
  authReq: AuthenticatedRequest,
  reportUrl: string,
): Promise<boolean> {
  const effectivePlan = resolveEffectivePlan(
    (authReq.user as any)?.plan,
    authReq.user?.role,
    getClientIp(req),
  );
  const unlocked = authReq.user?.id ? await isUnlockedForUser(authReq.user.id, reportUrl) : false;
  const entitlements = combineEntitlements(effectivePlan, unlocked);
  return getLockedSections(entitlements).includes('contentDetail');
}

const CONTENT_DETAIL_LOCKED_RESPONSE = {
  message: 'Full content detail is available on Pro and Agency plans.',
  code: 'FEATURE_LOCKED',
  feature: 'report.recommendations',
} as const;

const router = Router();

// Rate limiters for URL analysis endpoint
const anonymousAnalyzeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 50,
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: (req) => getClientIp(req),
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
    if (authReq.user?.id) {
      return `user-${authReq.user.id}`;
    }
    return getClientIp(req);
  },
  handler: async (req, res) => {
    await handleRateLimitViolation(req);
    res.status(429).json({
      message: 'Too many requests from this account, please try again later.',
    });
  },
});

const analyzeLimiter = (req: any, res: any, next: any) => {
  const authReq = req as AuthenticatedRequest;
  if (authReq.user?.id) {
    return authenticatedAnalyzeLimiter(req, res, next);
  } else {
    return anonymousAnalyzeLimiter(req, res, next);
  }
};

// Public platform stats (cached 5 minutes)
const SCAN_COUNT_OFFSET = 500;
let statsCache: { data: any; expiresAt: number } | null = null;
router.get('/api/stats', async (_req, res) => {
  try {
    if (statsCache && Date.now() < statsCache.expiresAt) {
      return res.json(statsCache.data);
    }
    const { pool } = await import('../db');
    const result = await pool.query(`
      SELECT
        count(*)::int AS total,
        round(avg(extract(epoch from (updated_at - created_at)))::numeric, 1) AS avg_seconds
      FROM analysis_reports
      WHERE status = 'complete'
        AND updated_at > created_at
    `);
    const row = result.rows[0];
    const data = {
      totalScans: (row?.total ?? 0) + SCAN_COUNT_OFFSET,
      avgScanTime: row?.avg_seconds ? parseFloat(row.avg_seconds) : 3.8,
    };
    statsCache = { data, expiresAt: Date.now() + 5 * 60 * 1000 };
    res.json(data);
  } catch {
    res.json({ totalScans: SCAN_COUNT_OFFSET, avgScanTime: 3.8 });
  }
});

// Create analysis job endpoint
router.post('/api/analyze', optionalAuthenticateToken as any, analyzeLimiter, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const sessionId = req.headers['x-session-id'] as string | undefined;
    const validatedData = insertAnalysisReportSchema.parse(req.body);

    const urlValidation = await validateURL(validatedData.url);

    if (!urlValidation.isValid) {
      const userContext = {
        userId: authReq.user?.id,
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
        userId: authReq.user?.id,
      });
    }

    const clientIp = getClientIp(req);

    // Anonymous scan gate: 1 scan per calendar month (UTC) for
    // unauthenticated users. Registered free users get 5/month.
    if (!authReq.user) {
      const userAgent = req.headers['user-agent'] || '';
      const fingerprintHash = createHash('sha256')
        .update(clientIp + userAgent)
        .digest('hex');
      const anonCount = await storage.getAnonymousScanCount(fingerprintHash);
      if (anonCount >= 1) {
        return res.status(403).json({
          message:
            "You've used your free scan for this month. Create an account to get 5 free scans every month!",
          code: 'ANONYMOUS_LIMIT_REACHED',
        });
      }
      // Increment anonymous scan count (monthly-scoped in storage layer)
      await storage.incrementAnonymousScan(fingerprintHash);
    }

    const effectivePlan = resolveEffectivePlan(
      (authReq.user as any)?.plan,
      authReq.user?.role,
      clientIp,
    );
    const usageLimitCheck = await isReportOverLimit(
      effectivePlan,
      authReq.user?.id,
      authReq.user?.id ? undefined : sessionId,
    );

    if (usageLimitCheck.overLimit) {
      if (usageLimitCheck.reason === 'daily_exhausted') {
        console.log('[quota] free user hit daily wall', {
          userId: authReq.user?.id,
          event: 'free_user_hit_daily_wall',
          resetAt: usageLimitCheck.resetAt,
        });
        return res.status(429).json({
          message:
            "You've used today's free scan. Upgrade to scan without limits, or come back tomorrow.",
          code: 'DAILY_LIMIT_REACHED',
          reason: 'daily_exhausted',
          resetAt: usageLimitCheck.resetAt,
          plan: effectivePlan,
        });
      }
      return res.status(403).json({
        message: `You've used all ${usageLimitCheck.usage.limit} scans for this billing period. Upgrade your plan for more.`,
        code: 'SCAN_LIMIT_REACHED',
        reason: usageLimitCheck.reason ?? 'monthly_exhausted',
        used: usageLimitCheck.usage.used,
        limit: usageLimitCheck.usage.limit,
        plan: effectivePlan,
      });
    }

    // If the scan is allowed by consuming the welcome bucket, decrement it
    // BEFORE kicking off the analysis. Matches existing semantics where
    // failed scans still count against quota.
    if (usageLimitCheck.bucket === 'welcome' && authReq.user?.id) {
      const consumeResult = await storage.consumeWelcomeCredit(authReq.user.id);
      if (!consumeResult.consumed) {
        // Race: someone else drained the balance between check and consume.
        console.log('[quota] free user hit daily wall', {
          userId: authReq.user?.id,
          event: 'free_user_hit_daily_wall',
          reason: 'race_on_welcome_consume',
        });
        return res.status(429).json({
          message:
            "You've used today's free scan. Upgrade to scan without limits, or come back tomorrow.",
          code: 'DAILY_LIMIT_REACHED',
          reason: 'daily_exhausted',
          resetAt: getNextUtcMidnight().toISOString(),
          plan: effectivePlan,
        });
      }
      console.log('[quota] welcome credit consumed', {
        userId: authReq.user.id,
        event: 'welcome_credit_consumed',
      });
    }

    const reportData = {
      ...validatedData,
      url: urlValidation.sanitizedUrl || validatedData.url,
      userId: authReq.user?.id,
      sessionId: authReq.user?.id ? undefined : sessionId,
    };

    const userContext = authReq.user
      ? {
          userId: authReq.user.id,
          role: authReq.user.role,
        }
      : undefined;

    const report = await storage.createAnalysisReport(reportData, userContext);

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
          userId: authReq.user.id,
          role: authReq.user.role,
        }
      : undefined;

    const report = await storage.getAnalysisReportStatus(jobId, userContext);

    if (!report) {
      return res.status(404).json({ message: 'Analysis report not found' });
    }

    res.json(report);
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
          userId: authReq.user.id,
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

    const effectivePlan = resolveEffectivePlan(
      (authReq.user as any)?.plan,
      authReq.user?.role,
      getClientIp(req),
    );
    const unlocked = authReq.user?.id
      ? await isUnlockedForUser(authReq.user.id, report.url)
      : false;
    const entitlements = combineEntitlements(effectivePlan, unlocked);
    const fullReportGrant =
      unlocked && !getEntitlements(effectivePlan).has('report.recommendations');

    return res.json(serializeReportForViewer(lightReport, entitlements, { fullReportGrant }));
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
      ? { userId: authReq.user.id, role: authReq.user.role }
      : undefined;
    const report = await storage.getAnalysisReport(jobId, userContext);
    if (!report) return res.status(404).json({ message: 'Report not found' });
    if (report.screenshotUrl) {
      return res.json({ screenshotUrl: report.screenshotUrl, cached: true });
    }

    const screenshotUrl = await captureScreenshot(report.url, jobId);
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

router.get('/api/report/:jobId/pdf', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { jobId } = req.params;

    if (!isValidUUID(jobId)) {
      return res.status(400).json({ message: 'Invalid report ID format' });
    }

    const userContext = authReq.user
      ? {
          userId: authReq.user.id,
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

    const pdfPlan = resolveEffectivePlan(
      (authReq.user as any)?.plan,
      authReq.user?.role,
      getClientIp(req),
    );
    if (!hasFeature(pdfPlan, 'report.pdfExport')) {
      return res.status(403).json({
        message: 'PDF export is available on Pro and Agency plans.',
        code: 'FEATURE_LOCKED',
        feature: 'report.pdfExport',
      });
    }

    const port = parseInt(process.env.PORT || '5000', 10);
    const reportUrl = `http://localhost:${port}/report/${jobId}?print=true`;

    // Build header/footer templates for the PDF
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
      : new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

    const headerTemplate = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; width: 100%; font-size: 8px; color: #94a3b8; padding: 0 15mm; display: flex; justify-content: space-between; align-items: center;">
        <span style="font-weight: 600; color: #64748b; letter-spacing: 0.5px;">GENREADY</span>
        <span>${reportDomain}</span>
      </div>`;

    const footerTemplate = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; width: 100%; font-size: 8px; color: #94a3b8; padding: 0 15mm; display: flex; justify-content: space-between; align-items: center;">
        <span>Analyzed by GenReady — genready.ai</span>
        <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
        <span>${reportDate}</span>
      </div>`;

    let page: any = null;
    try {
      const browser = await getBrowser();
      page = await browser.newPage();

      await page.setViewportSize({ width: 1280, height: 900 });

      await page.goto(reportUrl, {
        waitUntil: 'networkidle',
        timeout: 25000,
      });

      try {
        await page.waitForSelector('[data-print-ready="true"]', { timeout: 15000 });
      } catch {
        await page.waitForTimeout(3000);
      }

      const pdfBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate,
        footerTemplate,
        margin: { top: '25mm', bottom: '25mm', left: '15mm', right: '15mm' },
      });

      let domain = 'unknown';
      try {
        domain = new URL(report.url).hostname.replace(/[^a-zA-Z0-9.-]/g, '_');
      } catch {}

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="genready-report-${domain}.pdf"`);
      res.send(Buffer.from(pdfBuffer));
    } catch (err: any) {
      console.error(
        `[PDF Export] Failed to generate PDF for ${jobId}:`,
        err?.message?.slice(0, 200),
      );
      return res.status(500).json({ message: 'Failed to generate PDF. Please try again.' });
    } finally {
      if (page) {
        try {
          await page.close();
        } catch {}
      }
    }
  } catch (error) {
    console.error('Error generating PDF export:', error);
    res.status(500).json({ message: 'Failed to generate PDF export' });
  }
});

// Get user's analysis reports with pagination
router.get('/api/my-reports', optionalAuthenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const sessionId = req.headers['x-session-id'] as string | undefined;
    const limit = parseInt(req.query.limit as string) || 20;
    const offset = parseInt(req.query.offset as string) || 0;

    if (!authReq.user?.id && !sessionId) {
      return res.status(400).json({ message: 'Authentication or session ID required' });
    }

    const result = await storage.getUserReports({
      userId: authReq.user?.id,
      sessionId,
      limit,
      offset,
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

    if (!authReq.user?.id && !sessionId) {
      return res.status(400).json({ message: 'Authentication or session ID required' });
    }

    const reports = await storage.getReportsByUrl(url, authReq.user?.id, sessionId);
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
    const clientIp = getClientIp(req);

    const effectivePlan = resolveEffectivePlan(
      (authReq.user as any)?.plan,
      authReq.user?.role,
      clientIp,
    );

    const usage = await getFullUsage(
      effectivePlan,
      authReq.user?.id,
      authReq.user?.id ? undefined : sessionId,
    );
    const period = await getMonthPeriod(authReq.user?.id);

    // Include bonus credit info for free plan users
    let bonusCredits = 0;
    if (effectivePlan === 'free' && authReq.user?.id) {
      bonusCredits = await storage.getUserBonusCreditBalance(authReq.user.id);
    }

    // Anonymous usage: track by fingerprint
    if (!authReq.user) {
      const userAgent = req.headers['user-agent'] || '';
      const fingerprintHash = createHash('sha256')
        .update(clientIp + userAgent)
        .digest('hex');
      const anonUsed = await storage.getAnonymousScanCount(fingerprintHash);
      const anonLimit = 1;
      return res.json({
        used: anonUsed,
        limit: anonLimit,
        remaining: Math.max(0, anonLimit - anonUsed),
        isUnlimited: false,
        subscribed: false,
        plan: 'anonymous',
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        bonusCredits: 0,
      });
    }

    // Derive isUnlimited from the plan, not from a single bucket.
    // Free plan has reportsPerMonth=null but reportsPerDay=1 — the bucket-level
    // isUnlimited flag would incorrectly flag free users as unlimited.
    const planIsUnlimited = isUnlimitedPlan(effectivePlan);

    // For daily-throttled plans (currently only free), the top-level
    // used/limit/remaining fields mirror the daily bucket so existing UI
    // (dashboard card, etc.) shows sensible numbers.
    const isDailyThrottled = usage.dailyReports != null;

    const topUsed = isDailyThrottled ? usage.dailyReports!.used : usage.reports.used;
    const topLimit = planIsUnlimited
      ? null
      : isDailyThrottled
        ? usage.dailyReports!.limit
        : (usage.reports.limit ?? 0) + bonusCredits;
    const topRemaining = planIsUnlimited ? null : Math.max(0, (topLimit ?? 0) - topUsed);

    // The user's actual subscription plan (for profile display)
    const subscriptionPlan = (authReq.user as any)?.plan || 'free';

    res.json({
      used: topUsed,
      limit: topLimit,
      remaining: topRemaining,
      isUnlimited: planIsUnlimited,
      subscribed: planIsUnlimited,
      plan: effectivePlan,
      subscriptionPlan,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      bonusCredits,
      dailyReports: usage.dailyReports ?? null,
      welcomeCreditsRemaining: usage.welcomeCreditsRemaining ?? null,
      nextResetAt: usage.nextResetAt ?? null,
      apiCredits: {
        used: usage.apiCredits.used,
        limit: usage.apiCredits.limit,
        remaining: usage.apiCredits.remaining,
        isUnlimited: usage.apiCredits.isUnlimited,
      },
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

    if (!authReq.user?.id && !sessionId) {
      return res.status(400).json({ message: 'Authentication or session ID required' });
    }

    const deleted = await storage.deleteReport(jobId, {
      userId: authReq.user?.id,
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
            userId: authReq.user.id,
            role: authReq.user.role,
          }
        : undefined;

      const report = await storage.getAnalysisReport(jobId, userContext);

      if (!report) {
        return res.status(404).json({ message: 'Analysis report not found' });
      }

      if (await isContentDetailLocked(req, authReq, report.url)) {
        return res.status(403).json(CONTENT_DETAIL_LOCKED_RESPONSE);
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
            userId: authReq.user.id,
            role: authReq.user.role,
          }
        : undefined;

      const report = await storage.getAnalysisReport(jobId, userContext);

      if (!report) {
        return res.status(404).json({ message: 'Analysis report not found' });
      }

      if (await isContentDetailLocked(req, authReq, report.url)) {
        return res.status(403).json(CONTENT_DETAIL_LOCKED_RESPONSE);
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

// Get cleaned HTML from Readability
router.get('/api/report/:jobId/cleaned-html', authenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { jobId } = req.params;
    if (!isValidUUID(jobId)) {
      return res.status(400).json({ message: 'Invalid report ID format' });
    }

    const userContext = authReq.user
      ? {
          userId: authReq.user.id,
          role: authReq.user.role,
        }
      : undefined;

    const report = await storage.getAnalysisReport(jobId, userContext);

    if (!report) {
      return res.status(404).json({ message: 'Analysis report not found' });
    }

    if (await isContentDetailLocked(req, authReq, report.url)) {
      return res.status(403).json(CONTENT_DETAIL_LOCKED_RESPONSE);
    }

    if (!report.cleanedHtml) {
      return res.status(404).json({ message: 'Cleaned HTML not available' });
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(report.cleanedHtml);
  } catch (error) {
    console.error('Error fetching cleaned HTML:', error);
    res.status(500).json({ message: 'Failed to fetch cleaned HTML' });
  }
});

// Update AI prompt positions for a report
router.patch('/api/report/:jobId/positions', authenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { jobId } = req.params;
    if (!isValidUUID(jobId)) {
      return res.status(400).json({ message: 'Invalid report ID format' });
    }
    const positions = req.body;

    const userContext = authReq.user
      ? {
          userId: authReq.user.id,
          role: authReq.user.role,
        }
      : undefined;

    const report = await storage.getAnalysisReport(jobId, userContext);

    if (!report) {
      return res.status(404).json({ message: 'Analysis report not found' });
    }

    await storage.updateAnalysisReport(
      jobId,
      {
        aiPromptPositions: positions,
      },
      userContext,
    );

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
      const userAgent = (req.headers['user-agent'] as string) || '';
      const fingerprintHash = createHash('sha256')
        .update(targetIp + userAgent)
        .digest('hex');

      // Clear DB-tracked anonymous monthly usage for this fingerprint
      const anonymousDeleted = await storage.resetAnonymousScan(fingerprintHash);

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
      if (authReq.user?.id) {
        try {
          authenticatedAnalyzeLimiter.resetKey(`user-${authReq.user.id}`);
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
            userId: authReq.user.id,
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
router.post('/api/analyze/semantic', authenticateToken as any, async (req, res) => {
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
            userId: authReq.user.id,
            role: authReq.user.role,
          }
        : undefined;

      const report = await storage.getAnalysisReport(jobId, userContext);
      if (!report) {
        return res.status(404).json({ message: 'Analysis report not found' });
      }
      if (await isContentDetailLocked(req, authReq, report.url)) {
        return res.status(403).json(CONTENT_DETAIL_LOCKED_RESPONSE);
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
});

// SSE endpoint for real-time screenshot URL push
router.get('/api/report/:jobId/events', optionalAuthenticateToken as any, async (req, res) => {
  const jobId = req.params.jobId;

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
