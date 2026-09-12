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
  getMonthPeriod,
  resolveEffectivePlan,
  getFullUsage,
  countTodayNonCachedReports,
} from '../services/usageService';
import { getBrowser } from '../services/browserRenderer';
import { handleRateLimitViolation, getClientIp } from '../middleware/securityMiddleware';
import { createHash } from 'crypto';
import {
  getEntitlements,
  hasFeature,
  getPlanLimits,
  ANON_SCANS_PER_DAY_PER_IP,
} from '@shared/plans';
import { decideScanGuardrail, getNextUtcMidnight } from '../services/scanGuardrails';
import { combineEntitlements } from '../services/entitlementService';
import {
  isUnlockedForUser,
  ensureUnlockForScan,
  countGrantsThisMonth,
} from '../services/unlockService';
import { serializeReportForViewer } from '../services/reportSerializer';
import { pdfExportFilename } from '../utils/pdfFilename';
import { readCachedPdf, writeCachedPdf, sweepPdfCache } from '../utils/pdfCache';
import {
  fetchPlatformStats,
  emptyStats,
  type PlatformStats,
} from '../services/platformStatsService';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * History-retention cutoff for a plan. Free retains 30 days; paid/internal
 * plans have `historyDays === null` and get no cutoff (full history).
 * Anonymous users resolve to the 'free' plan, so they inherit the 30-day window.
 */
function historyRetentionCutoff(plan: string): Date | undefined {
  const historyDays = getPlanLimits(plan).historyDays;
  return historyDays !== null ? new Date(Date.now() - historyDays * 86400000) : undefined;
}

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
    const effectivePlan = resolveEffectivePlan(
      (authReq.user as any)?.plan,
      authReq.user?.role,
      clientIp,
    );
    const limits = getPlanLimits(effectivePlan);

    // NOTE: the per-user monthly_scan_limit override (admin support tool,
    // storage.getUserMonthlyScanLimit) is deliberately NOT applied to the
    // daily guardrail: the users column carries a legacy DEFAULT 10, so
    // treating it as a daily-cap override would clamp everyone (including
    // paid plans) to 10 scans/day. Kept present-but-unused pending a data
    // cleanup migration (see Task 9 report).

    let anonScansToday = 0;
    let userScansToday = 0;
    let fingerprintHash: string | undefined;
    if (!authReq.user) {
      const userAgent = req.headers['user-agent'] || '';
      fingerprintHash = createHash('sha256')
        .update(clientIp + userAgent)
        .digest('hex');
      anonScansToday = await storage.getAnonymousScanCount(fingerprintHash);
    } else if (limits.scansPerDayPerUser !== null) {
      userScansToday = await countTodayNonCachedReports(authReq.user.id);
    }

    const guardrail = decideScanGuardrail({
      isAuthenticated: Boolean(authReq.user),
      anonScansToday,
      userScansToday,
      dailyCap: limits.scansPerDayPerUser,
    });
    if (!guardrail.allowed) {
      return res.status(429).json({
        message:
          guardrail.reason === 'anon_daily_cap'
            ? 'Daily scan limit reached for anonymous scans. Create a free account to keep scanning.'
            : "You've hit today's fair-use scan limit. It resets at midnight UTC.",
        code: 'SCAN_GUARDRAIL_REACHED',
        reason: guardrail.reason,
        resetAt: getNextUtcMidnight().toISOString(),
        plan: effectivePlan,
      });
    }
    if (fingerprintHash) await storage.incrementAnonymousScan(fingerprintHash);

    // First-full-report grant (spec §3): signed-in users only, web only.
    let unlockResult = { unlocked: false, granted: false };
    if (authReq.user?.id) {
      unlockResult = await ensureUnlockForScan(
        authReq.user.id,
        urlValidation.sanitizedUrl || validatedData.url,
        effectivePlan,
      );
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

    res.json({ jobId: report.id, fullReportGrant: unlockResult.granted });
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
    const fullReportGrant = unlocked && !getEntitlements(effectivePlan).has('report.fixArtifacts');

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

// Expired PDF cache entries are swept once per process start.
void sweepPdfCache();

// Headless-Chromium renders are CPU-heavy (~5-10s each); cap exports per
// user so a paid key can't exhaust the render pool. Cache hits are cheap
// but count anyway - 10/h is far above legitimate use.
const pdfExportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  keyGenerator: (req) => (req as AuthenticatedRequest).user?.id ?? getClientIp(req) ?? 'unknown',
  message: { message: 'PDF export limit reached (10 per hour). Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  validate: { trustProxy: false, keyGeneratorIpFallback: false },
});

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

      // Agency (and internal) exports are white-label: no GenReady branding,
      // the agency's own name/logo in the header/footer and on the cover page.
      // Brand name falls back to the account name when no custom brand is set.
      const whiteLabel = hasFeature(pdfPlan, 'report.whiteLabel');
      const brandUser = authReq.user as any;
      const brandName = whiteLabel ? brandUser?.brandName || brandUser?.name || '' : '';
      const brandLogo = whiteLabel ? brandUser?.brandLogo || '' : '';

      // Bust cached white-label PDFs when the brand name/logo changes.
      const brandTag = whiteLabel
        ? createHash('sha1').update(`${brandName}|${brandLogo}`).digest('hex').slice(0, 8)
        : undefined;

      // TODO(task 7): pass the resolved branding's filenameSlug instead of
      // this hardcoded stopgap once this route is rewritten to use
      // resolveBranding.
      const downloadFilename = pdfExportFilename('genready', report.url, report.createdAt);

      // Reports are immutable once complete; serve a cached render when we
      // have one for this (report, user, variant). The user is part of the
      // key because the score-history page and branding are user-scoped.
      const cachedPdf = await readCachedPdf({
        kind: 'report',
        id: jobId,
        userId: authReq.user?.id,
        whiteLabel,
        brandTag,
      });
      if (cachedPdf) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
        res.setHeader('X-PDF-Cache', 'hit');
        return res.send(cachedPdf);
      }

      const port = parseInt(process.env.PORT || '5000', 10);
      const wlParams = whiteLabel
        ? `&wl=1&brand=${encodeURIComponent(brandName)}${
            brandLogo ? `&logo=${encodeURIComponent(brandLogo)}` : ''
          }`
        : '';
      const reportUrl = `http://localhost:${port}/report/${jobId}?print=true${wlParams}`;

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
        : new Date().toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          });

      const escapeHtml = (value: string) =>
        value
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      const headerBrand = whiteLabel ? escapeHtml(brandName).toUpperCase() : 'GENREADY';
      const footerBrand = whiteLabel ? escapeHtml(brandName) : 'Analyzed by GenReady — genready.ai';

      const headerTemplate = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; width: 100%; font-size: 8px; color: #94a3b8; padding: 0 15mm; display: flex; justify-content: space-between; align-items: center;">
        <span style="font-weight: 600; color: #64748b; letter-spacing: 0.5px;">${headerBrand}</span>
        <span>${reportDomain}</span>
      </div>`;

      const footerTemplate = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; width: 100%; font-size: 8px; color: #94a3b8; padding: 0 15mm; display: flex; justify-content: space-between; align-items: center;">
        <span>${footerBrand}</span>
        <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
        <span>${reportDate}</span>
      </div>`;

      let page: any = null;
      try {
        const browser = await getBrowser();
        page = await browser.newPage();

        const authToken = (req as any).cookies?.['auth-token'];
        if (authToken) {
          await page.context().addCookies([
            {
              name: 'auth-token',
              value: authToken,
              domain: 'localhost',
              path: '/',
              httpOnly: true,
              sameSite: 'Lax',
            },
          ]);
        }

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

        const pdf = Buffer.from(pdfBuffer);
        await writeCachedPdf(
          { kind: 'report', id: jobId, userId: authReq.user?.id, whiteLabel, brandTag },
          pdf,
        );

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
        res.setHeader('X-PDF-Cache', 'miss');
        res.send(pdf);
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
  },
);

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
      createdAfter: historyRetentionCutoff(
        resolveEffectivePlan((authReq.user as any)?.plan, authReq.user?.role, getClientIp(req)),
      ),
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

    const reports = await storage.getReportsByUrl(
      url,
      authReq.user?.id,
      sessionId,
      historyRetentionCutoff(
        resolveEffectivePlan((authReq.user as any)?.plan, authReq.user?.role, getClientIp(req)),
      ),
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
    const limits = getPlanLimits(effectivePlan);
    const resetAt = getNextUtcMidnight().toISOString();

    // Anonymous usage: track by fingerprint
    if (!authReq.user) {
      const userAgent = req.headers['user-agent'] || '';
      const fingerprintHash = createHash('sha256')
        .update(clientIp + userAgent)
        .digest('hex');
      const anonUsed = await storage.getAnonymousScanCount(fingerprintHash);
      const anonLimit = ANON_SCANS_PER_DAY_PER_IP;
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
        fullReportGrants: { usedThisMonth: 0, cap: 0 },
      });
    }

    const userScansToday = await countTodayNonCachedReports(authReq.user.id);
    const fullReportGrantsUsedThisMonth = await countGrantsThisMonth(authReq.user.id);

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
    const subscriptionPlan = (authReq.user as any)?.plan || 'free';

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
      fullReportGrants: {
        usedThisMonth: fullReportGrantsUsedThisMonth,
        cap: limits.fullReportGrantsPerMonth,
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
