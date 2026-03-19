import type { Express } from 'express';
import express from 'express';
import { createServer, type Server } from 'http';
import { storage } from './storage';
import { insertAnalysisReportSchema } from '@shared/schemas/reports';
import { insertArticleSchema, updateArticleSchema } from '@shared/schemas/articles';
import { marked } from 'marked';
import type { InsertAppSetting } from '@shared/schemas/settings';
import { startAnalysisWorker } from './workers/analysisWorker';
import { calculateTotalAIReadinessScore } from '@shared/scoring';
import robotsUrlRouter from './routes/robotsUrl';
import { prerenderArticle } from './utils/prerender';
import securityAdminRouter from './routes/securityAdmin';
import sitemapRouter from './routes/sitemap';
import apiV1Router from './routes/apiV1';
import apiKeysRouter from './routes/apiKeys';
import apiDocsRouter from './routes/apiDocs';
import webhooksRouter from './routes/webhooks';
import mcpRouter from './mcp';
import { aiService, AIProviderConfig } from './services/ai';
import {
  setupAuth,
  authenticateToken,
  optionalAuthenticateToken,
  requireAdmin,
  requireCmsAccess,
  type AuthenticatedRequest,
} from './auth';
import { z } from 'zod';
import { validateURL, logSuspiciousURL } from './utils/urlSecurity';
import rateLimit from 'express-rate-limit';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}
// Import new validation and security middleware
import {
  createRequestValidationStack,
  requestSizeLimit,
  deepValidation,
} from './middleware/requestLimits';
import { createSanitizationMiddleware, securityHeadersMiddleware } from './utils/sanitization';
import { securityLoggingMiddleware, logValidationFailure } from './services/securityLogger';
import { createValidationMiddleware } from './utils/validation';
import {
  createSecurityMiddlewareStack,
  initializeSecurity,
  shutdownSecurity,
  handleRateLimitViolation,
  handleAuthFailure,
  handleAuthSuccess,
  getClientIp,
} from './middleware/securityMiddleware';
import { uploadImage, validateUploadedFile } from './middleware/fileUpload';
import fs from 'fs/promises';
import path from 'path';

// Rate limiters for URL analysis endpoint
// Different limits for anonymous vs authenticated users
const anonymousAnalyzeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: 50, // Limit anonymous users to 50 analysis requests per hour
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: (req) => getClientIp(req), // Use our IP extraction
  handler: async (req, res) => {
    // Handle rate limit violation
    await handleRateLimitViolation(req);
    res.status(429).json({
      message: 'Too many requests from this IP, please try again later.',
    });
  },
});

const authenticatedAnalyzeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: 300, // Limit authenticated users to 300 analysis requests per hour
  message: 'Too many requests from this account, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: (req) => {
    const authReq = req as AuthenticatedRequest;
    // Use userId if authenticated
    if (authReq.user?.id) {
      return `user-${authReq.user.id}`;
    }
    // Use our IP extraction for fallback
    return getClientIp(req);
  },
  handler: async (req, res) => {
    // Handle rate limit violation
    await handleRateLimitViolation(req);
    res.status(429).json({
      message: 'Too many requests from this account, please try again later.',
    });
  },
});

// Combined rate limiter that applies different limits based on auth status
const analyzeLimiter = (req: any, res: any, next: any) => {
  const authReq = req as AuthenticatedRequest;
  if (authReq.user?.id) {
    // User is authenticated, use higher limit
    return authenticatedAnalyzeLimiter(req, res, next);
  } else {
    // Anonymous user, use lower limit
    return anonymousAnalyzeLimiter(req, res, next);
  }
};

export async function registerRoutes(app: Express, existingServer?: Server): Promise<Server> {
  // Initialize security services
  await initializeSecurity();

  // Apply global security middleware
  app.use(securityHeadersMiddleware);

  // Apply comprehensive security middleware stack
  app.use(...createSecurityMiddlewareStack());

  // Apply request validation stack globally with reasonable defaults
  app.use(
    ...createRequestValidationStack({
      jsonLimit: 1 * 1024 * 1024, // 1MB for JSON
      timeout: 30000, // 30 second timeout
      enableDeepValidation: true,
    }),
  );

  // Ensure uploads directories exist at startup
  // Avatars + logos → attached_assets/uploads/ (served at /attached_assets/uploads)
  // Screenshots    → uploads/screenshots/      (served at /uploads by index.ts)
  const uploadsPath = path.join(process.cwd(), 'attached_assets', 'uploads');
  const avatarsPath = path.join(uploadsPath, 'avatars');
  const screenshotsPath = path.join(process.cwd(), 'uploads', 'screenshots');
  await fs.mkdir(uploadsPath, { recursive: true });
  await fs.mkdir(avatarsPath, { recursive: true });
  await fs.mkdir(screenshotsPath, { recursive: true });

  // Serve static files from uploads directory with proper cache headers
  app.use(
    '/attached_assets/uploads',
    express.static(uploadsPath, {
      maxAge: '1h',
      etag: true,
      lastModified: true,
      setHeaders: (res, filePath) => {
        // Set proper content type for images
        if (filePath.endsWith('.png')) {
          res.setHeader('Content-Type', 'image/png');
        } else if (filePath.endsWith('.jpg') || filePath.endsWith('.jpeg')) {
          res.setHeader('Content-Type', 'image/jpeg');
        } else if (filePath.endsWith('.gif')) {
          res.setHeader('Content-Type', 'image/gif');
        } else if (filePath.endsWith('.webp')) {
          res.setHeader('Content-Type', 'image/webp');
        }
      },
    }),
  );

  // Setup authentication
  setupAuth(app);

  // Mount API sub-routers
  app.use('/api/v1', apiV1Router);
  app.use('/api/keys', apiKeysRouter);
  app.use('/api/docs', apiDocsRouter);
  app.use('/api/webhooks', webhooksRouter);
  app.use('/mcp', mcpRouter);

  // Create analysis job endpoint (optional authentication - works for both logged in and anonymous users)
  // Note: optionalAuthenticateToken must come BEFORE analyzeLimiter to determine which rate limit to apply
  app.post('/api/analyze', optionalAuthenticateToken as any, analyzeLimiter, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const sessionId = req.headers['x-session-id'] as string | undefined;
      const validatedData = insertAnalysisReportSchema.parse(req.body);

      // Enhanced URL security validation
      const urlValidation = await validateURL(validatedData.url);

      if (!urlValidation.isValid) {
        // Log suspicious URL attempts
        const userContext = {
          userId: authReq.user?.id,
          ip: req.ip || req.connection.remoteAddress || 'unknown',
        };
        logSuspiciousURL(
          validatedData.url,
          urlValidation.error || 'Failed validation',
          userContext,
        );

        return res.status(400).json({
          message: urlValidation.error || 'Invalid or potentially unsafe URL',
          details:
            "The URL provided does not meet our security requirements. Please ensure you're using a public HTTP/HTTPS URL.",
        });
      }

      // Log warnings if any (but still proceed)
      if (urlValidation.warnings && urlValidation.warnings.length > 0) {
        console.warn('URL validation warnings:', {
          url: urlValidation.sanitizedUrl,
          warnings: urlValidation.warnings,
          userId: authReq.user?.id,
        });
      }

      // Add userId from authenticated user to the report data (undefined for anonymous users)
      // For unregistered users, store sessionId to track their reports
      const reportData = {
        ...validatedData,
        url: urlValidation.sanitizedUrl || validatedData.url, // Use sanitized URL
        userId: authReq.user?.id,
        sessionId: authReq.user?.id ? undefined : sessionId, // Only store sessionId if not logged in
      };

      // Create analysis report record with user context
      const userContext = authReq.user
        ? {
            userId: authReq.user.id,
            role: authReq.user.role,
          }
        : undefined;

      const report = await storage.createAnalysisReport(reportData, userContext);

      // Start background worker
      startAnalysisWorker(report.id);

      res.json({ jobId: report.id });
    } catch (error) {
      console.error('Error creating analysis job:', error);

      // Don't reveal internal errors to potential attackers
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid request data format' });
      }

      res.status(500).json({ message: 'Failed to create analysis job' });
    }
  });

  // Lightweight status endpoint for polling during analysis (avoids fetching huge text columns)
  app.get('/api/report/:jobId/status', optionalAuthenticateToken as any, async (req, res) => {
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

  // Get analysis report status and results (optional authentication - allows viewing public reports)
  app.get('/api/report/:jobId', optionalAuthenticateToken as any, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { jobId } = req.params;
      if (!isValidUUID(jobId)) {
        return res.status(400).json({ message: 'Invalid report ID format' });
      }

      // Pass user context for RLS (undefined for anonymous users)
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

      // Lazily backfill finalScores.overall for older reports that don't have it yet.
      // This ensures the sidebar can display the correct score without re-running analysis.
      if (report.status === 'complete' && (report.finalScores as any)?.overall === undefined) {
        try {
          const overall = calculateTotalAIReadinessScore(report);
          const updatedScores = { ...((report.finalScores as any) ?? {}), overall };
          await storage.updateAnalysisReport(jobId, { finalScores: updatedScores });
          (report.finalScores as any) = updatedScores;
        } catch {
          // Non-critical: score backfill failure should not break the response
        }
      }

      // Strip heavy legacy fields from the response to save bandwidth
      // Keep readabilityMarkdown — needed by the "How AI sees your site" section
      const { cleanedHtml, ...lightReport } = report as any;
      res.json(lightReport);
    } catch (error) {
      console.error('Error fetching analysis report:', error);
      res.status(500).json({ message: 'Failed to fetch analysis report' });
    }
  });

  // Get user's analysis reports with pagination (supports both authenticated and session-based users)
  app.get('/api/my-reports', optionalAuthenticateToken as any, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const sessionId = req.headers['x-session-id'] as string | undefined;
      const limit = parseInt(req.query.limit as string) || 20;
      const offset = parseInt(req.query.offset as string) || 0;

      // Must have either a logged-in user or a session ID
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

  // Get score history for a URL scoped to the current user/session
  app.get('/api/history', optionalAuthenticateToken as any, async (req, res) => {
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

  // Delete an analysis report (must own the report)
  app.delete('/api/report/:jobId', optionalAuthenticateToken as any, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { jobId } = req.params;
      if (!isValidUUID(jobId)) {
        return res.status(400).json({ message: 'Invalid report ID format' });
      }
      const sessionId = req.headers['x-session-id'] as string | undefined;

      // Must have either a logged-in user or a session ID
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

  // Get extracted text for readability analysis (optional authentication)
  app.get(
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

        // Return as plain text for easy viewing
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.send(report.extractedText);
      } catch (error) {
        console.error('Error fetching extracted text:', error);
        res.status(500).json({ message: 'Failed to fetch extracted text' });
      }
    },
  );

  // Get markdown converted from Readability's cleaned HTML (optional authentication)
  app.get(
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

        // Return as plain text for easy viewing
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.send(report.readabilityMarkdown);
      } catch (error) {
        console.error('Error fetching readability markdown:', error);
        res.status(500).json({ message: 'Failed to fetch readability markdown' });
      }
    },
  );

  // Get cleaned HTML from Readability with all CSS classes removed (requires authentication)
  app.get('/api/report/:jobId/cleaned-html', authenticateToken as any, async (req, res) => {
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

      // Return as HTML for easy viewing
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(report.cleanedHtml);
    } catch (error) {
      console.error('Error fetching cleaned HTML:', error);
      res.status(500).json({ message: 'Failed to fetch cleaned HTML' });
    }
  });
  // Update AI prompt positions for a report (requires authentication)
  app.patch('/api/report/:jobId/positions', authenticateToken as any, async (req, res) => {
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

      // Update the positions in the report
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

  // AI Provider Management Routes

  // Get available AI providers and their status
  app.get('/api/ai/providers', async (req, res) => {
    try {
      const providers = aiService.getAvailableProviders();
      const currentConfig = aiService.getProviderConfig();
      const currentProviderName = aiService.getCurrentProviderName();

      res.json({
        available: providers,
        current: currentConfig,
        currentProviderName,
        hasRealProvider: aiService.hasRealAIProvider(),
      });
    } catch (error) {
      console.error('Error fetching AI providers:', error);
      res.status(500).json({ message: 'Failed to fetch AI providers' });
    }
  });

  // Get available models for a specific AI provider
  app.get('/api/ai/models/:provider', async (req, res) => {
    try {
      const { provider } = req.params;

      let models: string[] = [];

      switch (provider) {
        case 'groq':
          // Import GroqProvider to access static method
          const { GroqProvider } = await import('./services/ai/providers/groq');
          models = GroqProvider.getAvailableModels();
          break;
        case 'openai':
          models = ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-4', 'gpt-3.5-turbo'];
          break;
        case 'anthropic':
          models = [
            'claude-3-5-sonnet-20241022',
            'claude-3-5-haiku-20241022',
            'claude-3-opus-20240229',
            'claude-3-sonnet-20240229',
            'claude-3-haiku-20240307',
          ];
          break;
        case 'gemini':
          models = ['gemini-2.0-flash-exp', 'gemini-1.5-pro', 'gemini-1.5-flash', 'gemini-1.0-pro'];
          break;
        default:
          return res.status(400).json({ message: 'Unknown provider' });
      }

      res.json({ provider, models });
    } catch (error) {
      console.error(`Error fetching models for ${req.params.provider}:`, error);
      res.status(500).json({ message: 'Failed to fetch models' });
    }
  });

  // Set AI provider configuration (admin only)
  const providerConfigSchema = z.object({
    provider: z.enum(['openai', 'anthropic', 'gemini', 'groq', 'mock']),
    model: z.string().optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxTokens: z.number().min(1).max(4000).optional(),
    customPrompt: z.string().optional(),
  });

  app.post(
    '/api/ai/providers/config',
    authenticateToken as any,
    requireAdmin as any,
    async (req, res) => {
      try {
        const config = providerConfigSchema.parse(req.body);

        aiService.setProviderConfig(config);

        await storage.upsertAppSetting({
          id: 'ai_provider_config',
          value: JSON.stringify(config),
          description: 'AI provider configuration (provider, model, temperature, etc.)',
        });

        res.json({
          message: 'AI provider configuration updated successfully',
          config: aiService.getProviderConfig(),
          providerName: aiService.getCurrentProviderName(),
        });
      } catch (error) {
        if (error instanceof z.ZodError) {
          return res.status(400).json({
            message: 'Invalid configuration',
            errors: error.errors,
          });
        }

        console.error('Error updating AI provider config:', error);
        res.status(500).json({ message: 'Failed to update AI provider configuration' });
      }
    },
  );

  // Test AI provider endpoint (admin only)
  app.post('/api/ai/test', authenticateToken as any, requireAdmin as any, async (req, res) => {
    try {
      const { text } = req.body;

      if (!text || typeof text !== 'string') {
        return res.status(400).json({ message: 'Text content is required' });
      }

      const result = await aiService.analyzeContent(text.substring(0, 1000)); // Limit test text

      res.json({
        provider: aiService.getCurrentProviderName(),
        result,
      });
    } catch (error) {
      console.error('Error testing AI provider:', error);
      res.status(500).json({
        message: 'AI provider test failed',
        provider: aiService.getCurrentProviderName(),
      });
    }
  });

  // App Settings Routes (admin only)

  // Get all app settings
  app.get(
    '/api/admin/settings',
    authenticateToken as any,
    requireAdmin as any,
    async (req, res) => {
      try {
        const settings = await storage.getAllAppSettings();
        res.json(settings);
      } catch (error) {
        console.error('Error fetching app settings:', error);
        res.status(500).json({ message: 'Failed to fetch app settings' });
      }
    },
  );

  // Get a specific app setting
  app.get(
    '/api/admin/settings/:id',
    authenticateToken as any,
    requireAdmin as any,
    async (req, res) => {
      try {
        const { id } = req.params;
        const setting = await storage.getAppSetting(id);

        if (!setting) {
          return res.status(404).json({ message: 'Setting not found' });
        }

        res.json(setting);
      } catch (error) {
        console.error('Error fetching app setting:', error);
        res.status(500).json({ message: 'Failed to fetch app setting' });
      }
    },
  );

  // Create or update an app setting
  app.post(
    '/api/admin/settings',
    authenticateToken as any,
    requireAdmin as any,
    async (req, res) => {
      try {
        const { id, value, description } = req.body;
        if (!id || !value)
          throw new z.ZodError([
            { code: 'custom', path: ['id'], message: 'id and value required' },
          ]);
        const setting: InsertAppSetting = { id, value, description };

        const upsertedSetting = await storage.upsertAppSetting(setting);

        res.json({
          message: 'App setting updated successfully',
          setting: upsertedSetting,
        });
      } catch (error) {
        if (error instanceof z.ZodError) {
          return res.status(400).json({
            message: 'Invalid app setting',
            errors: error.errors,
          });
        }

        console.error('Error updating app setting:', error);
        res.status(500).json({ message: 'Failed to update app setting' });
      }
    },
  );

  // Logo Upload Routes (admin only)

  // Upload a new logo
  app.post(
    '/api/admin/logo/upload',
    authenticateToken as any,
    requireAdmin as any,
    uploadImage,
    validateUploadedFile,
    async (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ message: 'No file uploaded' });
        }

        const uploadsDir = path.join(process.cwd(), 'attached_assets', 'uploads');
        await fs.mkdir(uploadsDir, { recursive: true });

        const filePath = path.join(uploadsDir, req.file.filename);
        await fs.writeFile(filePath, req.file.buffer);

        // Add timestamp for cache-busting
        const logoUrl = `/attached_assets/uploads/${req.file.filename}?t=${Date.now()}`;

        await storage.upsertAppSetting({
          id: 'logo_url',
          value: logoUrl,
          description: 'Custom logo URL',
        });

        res.json({
          message: 'Logo uploaded successfully',
          logoUrl,
        });
      } catch (error) {
        console.error('Error uploading logo:', error);
        res.status(500).json({ message: 'Failed to upload logo' });
      }
    },
  );

  // Get current logo URL
  app.get('/api/logo', async (req, res) => {
    try {
      const setting = await storage.getAppSetting('logo_url');

      if (!setting) {
        return res.json({ logoUrl: null });
      }

      res.json({ logoUrl: setting.value });
    } catch (error) {
      console.error('Error fetching logo:', error);
      res.status(500).json({ message: 'Failed to fetch logo' });
    }
  });

  // AI Prompts Management Routes (admin only)

  // Get all AI prompts
  app.get('/api/admin/prompts', authenticateToken as any, requireAdmin as any, async (req, res) => {
    try {
      const prompts = await aiService.getAIPrompts();
      res.json(prompts);
    } catch (error) {
      console.error('Error fetching AI prompts:', error);
      res.status(500).json({ message: 'Failed to fetch AI prompts' });
    }
  });

  // Create a new AI prompt
  app.post(
    '/api/admin/prompts',
    authenticateToken as any,
    requireAdmin as any,
    async (req, res) => {
      try {
        const { name, description, prompt, isActive } = req.body;

        if (!name || !description || !prompt) {
          return res.status(400).json({
            message: 'Name, description, and prompt are required',
          });
        }

        const newPrompt = await aiService.createAIPrompt({
          name,
          description,
          prompt,
          isActive: isActive !== undefined ? isActive : true,
        });

        res.json({
          message: 'AI prompt created successfully',
          prompt: newPrompt,
        });
      } catch (error) {
        console.error('Error creating AI prompt:', error);
        res.status(500).json({ message: 'Failed to create AI prompt' });
      }
    },
  );

  // Update an AI prompt
  app.put(
    '/api/admin/prompts/:id',
    authenticateToken as any,
    requireAdmin as any,
    async (req, res) => {
      try {
        const { id } = req.params;
        if (!isValidUUID(id)) {
          return res.status(400).json({ message: 'Invalid prompt ID format' });
        }
        const updates = req.body;

        const updatedPrompt = await aiService.updateAIPrompt(id, updates);

        res.json({
          message: 'AI prompt updated successfully',
          prompt: updatedPrompt,
        });
      } catch (error) {
        console.error('Error updating AI prompt:', error);
        res.status(500).json({ message: 'Failed to update AI prompt' });
      }
    },
  );

  // Delete an AI prompt
  app.delete(
    '/api/admin/prompts/:id',
    authenticateToken as any,
    requireAdmin as any,
    async (req, res) => {
      try {
        const { id } = req.params;
        if (!isValidUUID(id)) {
          return res.status(400).json({ message: 'Invalid prompt ID format' });
        }

        await aiService.deleteAIPrompt(id);

        res.json({ message: 'AI prompt deleted successfully' });
      } catch (error) {
        console.error('Error deleting AI prompt:', error);
        res.status(500).json({ message: 'Failed to delete AI prompt' });
      }
    },
  );

  // Get recent analysis reports for admin use
  app.get(
    '/api/admin/recent-analyses',
    authenticateToken as any,
    requireAdmin as any,
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;

        // Admin context - admins can see all reports
        const userContext = authReq.user
          ? {
              userId: authReq.user.id,
              role: authReq.user.role,
            }
          : undefined;

        const reports = await storage.getRecentAnalysisReports(20, userContext); // Get last 20 reports

        // Return minimal info needed for selection
        const recentReports = reports
          .filter((report) => report.extractedText) // Only reports with extracted content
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

  // Perform semantic analysis on content (requires authentication for jobId)
  app.post('/api/analyze/semantic', authenticateToken as any, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { content, jobId, promptName = 'semantic_summary' } = req.body;

      let analysisContent = content;

      // If jobId is provided, fetch content from existing analysis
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

  // Sitemap and robots.txt (must be before static file serving)
  app.use(sitemapRouter);

  // Add robots.txt URL utility endpoint
  app.use('/api', robotsUrlRouter);

  // Mount security admin routes
  app.use('/api/security', securityAdminRouter);

  // Profile Routes

  // Upload avatar
  app.post(
    '/api/profile/avatar',
    authenticateToken as any,
    uploadImage,
    validateUploadedFile,
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        if (!req.file) {
          return res.status(400).json({ message: 'No file uploaded' });
        }

        const uploadsDir = path.join(process.cwd(), 'attached_assets', 'uploads', 'avatars');
        await fs.mkdir(uploadsDir, { recursive: true });

        const filePath = path.join(uploadsDir, req.file.filename);
        await fs.writeFile(filePath, req.file.buffer);

        // Add timestamp for cache-busting
        const avatarUrl = `/attached_assets/uploads/avatars/${req.file.filename}?t=${Date.now()}`;

        // Update user avatar
        const updatedUser = await storage.updateUser(authReq.user!.id, { avatar: avatarUrl });

        // Return user without password but with hasPassword flag
        const { password, ...userResponse } = updatedUser;
        res.json({
          message: 'Avatar uploaded successfully',
          user: {
            ...userResponse,
            hasPassword: !!password,
          },
        });
      } catch (error) {
        console.error('Error uploading avatar:', error);
        res.status(500).json({ message: 'Failed to upload avatar' });
      }
    },
  );

  // Change password (for password-based users only)
  const changePasswordSchema = z.object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128, 'Password cannot exceed 128 characters')
      .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
      .regex(/[0-9]/, 'Password must contain at least one number')
      .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
  });

  app.post('/api/profile/change-password', authenticateToken as any, async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.user!.id;

      // Fetch fresh user data with password from storage
      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }

      // Check if user has a password (not OAuth-only)
      if (!user.password) {
        return res.status(400).json({
          message: 'Password change is not available for accounts that signed up with Google',
        });
      }

      const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);

      // Verify current password
      const bcrypt = await import('bcrypt');
      const isValidPassword = await bcrypt.compare(currentPassword, user.password);

      if (!isValidPassword) {
        return res.status(400).json({ message: 'Current password is incorrect' });
      }

      // Check that new password is different from current
      const isSamePassword = await bcrypt.compare(newPassword, user.password);
      if (isSamePassword) {
        return res
          .status(400)
          .json({ message: 'New password must be different from current password' });
      }

      // Hash new password
      const hashedPassword = await bcrypt.hash(newPassword, 10);

      // Update password
      await storage.updateUser(userId, { password: hashedPassword });

      res.json({ message: 'Password changed successfully' });
    } catch (error) {
      console.error('Error changing password:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          message: error.errors[0]?.message || 'Invalid password format',
        });
      }
      res.status(500).json({ message: 'Failed to change password' });
    }
  });

  // CMS Articles Routes

  // Internal key middleware for Den → GenReady pipeline
  const requireInternalKey = (req: any, res: any, next: any) => {
    const key = req.headers.authorization?.replace('Bearer ', '');
    if (!key || key !== process.env.INTERNAL_API_KEY) {
      return res.status(401).json({ message: 'Unauthorized' });
    }
    next();
  };

  // Publish article from Den (internal endpoint, not user JWT)
  app.post('/api/cms/articles/publish-from-den', requireInternalKey, async (req, res) => {
    try {
      const { denId, title, content, excerpt, tags, coverImage, subcategory, genreadyId } =
        req.body;

      if (!title || !content) {
        return res.status(400).json({ message: 'title and content are required' });
      }

      // Sync article images from Den to GenReady uploads
      try {
        const fs = await import('fs');
        const path = await import('path');
        const denUploads = '/home/petko/den/public/uploads/articles';
        const genreadyUploads = path.join(process.cwd(), 'uploads', 'articles');
        fs.mkdirSync(genreadyUploads, { recursive: true });
        // Copy any images referenced in the content
        const imgRefs = content.match(/\/uploads\/articles\/[^\s"')]+/g) || [];
        for (const ref of imgRefs) {
          const filename = path.basename(ref);
          const src = path.join(denUploads, filename);
          const dest = path.join(genreadyUploads, filename);
          if (fs.existsSync(src) && !fs.existsSync(dest)) {
            fs.copyFileSync(src, dest);
          }
        }
      } catch (syncErr) {
        console.warn('Image sync from Den failed (non-fatal):', syncErr);
      }

      // Convert Markdown to HTML
      const htmlContent = await marked(content);

      // Generate unique slug from title
      const baseSlug = title
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');
      const slug = await storage.generateUniqueSlug(baseSlug);

      // Build article payload
      const articlePayload = {
        title,
        slug,
        content: htmlContent,
        excerpt: excerpt || '',
        category: 'blog' as const,
        status: 'published' as const,
        featuredImage: coverImage || null,
        metaTitle: title,
        // Store subcategory and tags in metaDescription as structured info
        metaDescription: JSON.stringify({
          subcategory: subcategory || '',
          tags: tags || [],
          denId,
        }),
        publishedAt: new Date(),
        authorId: null,
      };

      let article;
      if (genreadyId) {
        // Update existing article (don't regenerate slug to avoid breaking URLs)
        const existing = await storage.getArticle(genreadyId);
        if (!existing) {
          return res.status(404).json({ message: 'Article not found' });
        }
        article = await storage.updateArticle(genreadyId, {
          title,
          content: htmlContent,
          excerpt: excerpt || '',
          featuredImage: coverImage || null,
          metaTitle: title,
          metaDescription: JSON.stringify({
            subcategory: subcategory || '',
            tags: tags || [],
            denId,
          }),
          status: 'published',
          publishedAt: new Date(),
        });
      } else {
        article = await storage.createArticle(articlePayload);
      }

      // Prerender the newly published article
      if (article) {
        prerenderArticle(article.category || 'blog', article.slug);
      }

      return res.json({
        success: true,
        article: {
          id: article.id,
          slug: article.slug,
          url: '/blog/' + article.slug,
        },
      });
    } catch (error) {
      console.error('Error in publish-from-den:', error);
      return res.status(500).json({ message: 'Failed to publish article' });
    }
  });

  // Get all articles (admin/editor - includes drafts)
  app.get(
    '/api/cms/articles',
    authenticateToken as any,
    requireCmsAccess as any,
    async (req, res) => {
      try {
        const { category, status, limit, offset } = req.query;

        const result = await storage.getArticles({
          category: typeof category === 'string' ? category : undefined,
          status: typeof status === 'string' ? status : undefined,
          limit: limit ? parseInt(limit as string) : 20,
          offset: offset ? parseInt(offset as string) : 0,
        });

        res.json(result);
      } catch (error) {
        console.error('Error fetching articles:', error);
        res.status(500).json({ message: 'Failed to fetch articles' });
      }
    },
  );

  // Get a single article by ID (admin/editor)
  app.get(
    '/api/cms/articles/:id',
    authenticateToken as any,
    requireCmsAccess as any,
    async (req, res) => {
      try {
        const { id } = req.params;
        if (!isValidUUID(id)) {
          return res.status(400).json({ message: 'Invalid article ID format' });
        }
        const article = await storage.getArticle(id);

        if (!article) {
          return res.status(404).json({ message: 'Article not found' });
        }

        res.json(article);
      } catch (error) {
        console.error('Error fetching article:', error);
        res.status(500).json({ message: 'Failed to fetch article' });
      }
    },
  );

  // Generate a unique slug from title
  app.post(
    '/api/cms/articles/generate-slug',
    authenticateToken as any,
    requireCmsAccess as any,
    async (req, res) => {
      try {
        const { title } = req.body;

        if (!title || typeof title !== 'string') {
          return res.status(400).json({ message: 'Title is required' });
        }

        const slug = await storage.generateUniqueSlug(title);
        res.json({ slug });
      } catch (error) {
        console.error('Error generating slug:', error);
        res.status(500).json({ message: 'Failed to generate slug' });
      }
    },
  );

  // Create a new article (admin/editor)
  app.post(
    '/api/cms/articles',
    authenticateToken as any,
    requireCmsAccess as any,
    async (req, res) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const articleData = insertArticleSchema.parse(req.body);

        // Set the author to the current user
        const article = await storage.createArticle({
          ...articleData,
          authorId: authReq.user!.id,
          publishedAt: articleData.status === 'published' ? new Date() : null,
        });

        // Prerender if published immediately
        if (article.status === 'published') {
          prerenderArticle(article.category, article.slug);
        }

        res.json({
          message: 'Article created successfully',
          article,
        });
      } catch (error) {
        if (error instanceof z.ZodError) {
          return res.status(400).json({
            message: 'Invalid article data',
            errors: error.errors,
          });
        }

        console.error('Error creating article:', error);
        res.status(500).json({ message: 'Failed to create article' });
      }
    },
  );

  // Update an article (admin/editor)
  app.patch(
    '/api/cms/articles/:id',
    authenticateToken as any,
    requireCmsAccess as any,
    async (req, res) => {
      try {
        const { id } = req.params;
        if (!isValidUUID(id)) {
          return res.status(400).json({ message: 'Invalid article ID format' });
        }
        const updates = updateArticleSchema.parse(req.body);

        // Check if article exists
        const existingArticle = await storage.getArticle(id);
        if (!existingArticle) {
          return res.status(404).json({ message: 'Article not found' });
        }

        // Set publishedAt when transitioning to published
        const isNewlyPublished =
          updates.status === 'published' && existingArticle.status !== 'published';
        if (isNewlyPublished) {
          updates.publishedAt = new Date();
        }

        const article = await storage.updateArticle(id, updates);

        // Prerender only when first published (not on edits)
        if (isNewlyPublished && article) {
          prerenderArticle(article.category, article.slug);
        }

        res.json({
          message: 'Article updated successfully',
          article,
        });
      } catch (error) {
        if (error instanceof z.ZodError) {
          return res.status(400).json({
            message: 'Invalid article data',
            errors: error.errors,
          });
        }

        console.error('Error updating article:', error);
        res.status(500).json({ message: 'Failed to update article' });
      }
    },
  );

  // Delete an article (admin/editor)
  app.delete(
    '/api/cms/articles/:id',
    authenticateToken as any,
    requireCmsAccess as any,
    async (req, res) => {
      try {
        const { id } = req.params;
        if (!isValidUUID(id)) {
          return res.status(400).json({ message: 'Invalid article ID format' });
        }

        // Check if article exists
        const article = await storage.getArticle(id);
        if (!article) {
          return res.status(404).json({ message: 'Article not found' });
        }

        await storage.deleteArticle(id);

        res.json({ message: 'Article deleted successfully' });
      } catch (error) {
        console.error('Error deleting article:', error);
        res.status(500).json({ message: 'Failed to delete article' });
      }
    },
  );

  // Public article routes (no auth required)

  // Get published articles for public display
  app.get('/api/articles', async (req, res) => {
    try {
      const { category, limit, offset } = req.query;

      const result = await storage.getArticles({
        category: typeof category === 'string' ? category : undefined,
        status: 'published', // Only return published articles
        limit: limit ? parseInt(limit as string) : 20,
        offset: offset ? parseInt(offset as string) : 0,
      });

      res.json(result);
    } catch (error) {
      console.error('Error fetching public articles:', error);
      res.status(500).json({ message: 'Failed to fetch articles' });
    }
  });

  // Get a published article by category and slug
  app.get('/api/articles/:category/:slug', async (req, res) => {
    try {
      const { category, slug } = req.params;

      if (!['blog', 'help'].includes(category)) {
        return res.status(400).json({ message: 'Invalid category' });
      }

      const article = await storage.getArticleBySlug(category, slug);

      if (!article) {
        return res.status(404).json({ message: 'Article not found' });
      }

      // Only return published articles to public
      if (article.status !== 'published') {
        return res.status(404).json({ message: 'Article not found' });
      }

      res.json(article);
    } catch (error) {
      console.error('Error fetching article by slug:', error);
      res.status(500).json({ message: 'Failed to fetch article' });
    }
  });

  // Get a published help article by its metric key (for sidebar help panel)
  app.get('/api/help/:metricKey', async (req, res) => {
    try {
      const { metricKey } = req.params;
      const article = await storage.getArticleByMetricKey(metricKey);

      if (!article) {
        return res.status(404).json({ message: 'Help article not found' });
      }

      // Return only what the sidebar needs — cache-friendly
      res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
      res.json({
        title: article.title,
        slug: article.slug,
        content: article.content,
        excerpt: article.excerpt,
      });
    } catch (error) {
      console.error('Error fetching help by metric key:', error);
      res.status(500).json({ message: 'Failed to fetch help article' });
    }
  });

  // ── Support ticket ────────────────────────────────────────────────────────
  app.post('/api/support', async (req, res) => {
    try {
      const { name, email, subject, message } = req.body;

      if (!name?.trim() || !email?.trim() || !subject?.trim() || !message?.trim()) {
        return res.status(400).json({ message: 'All fields are required.' });
      }

      // Basic email validation
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ message: 'Please enter a valid email address.' });
      }

      if (message.trim().length < 20) {
        return res.status(400).json({ message: 'Message must be at least 20 characters.' });
      }

      const resendApiKey = process.env.RESEND_API_KEY;
      const fromEmail = process.env.MAIL_FROM || 'no-reply@genready.ai';

      if (!resendApiKey) {
        console.error('Support ticket: RESEND_API_KEY not configured');
        return res.status(500).json({
          message: 'Email service is not configured. Please email kris@genready.ai directly.',
        });
      }

      const html = `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
          <h2 style="margin-bottom: 4px; color: #1e40af;">New Support Ticket — GenReady</h2>
          <p style="margin: 0 0 20px; color: #6b7280; font-size: 14px;">Submitted via genready.ai/support</p>
          <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
            <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; width: 100px; border: 1px solid #e2e8f0;">Name</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;">${name}</td></tr>
            <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; border: 1px solid #e2e8f0;">Email</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;"><a href="mailto:${email}" style="color: #1e40af;">${email}</a></td></tr>
            <tr><td style="padding: 8px 12px; background: #f8fafc; font-weight: 600; border: 1px solid #e2e8f0;">Subject</td><td style="padding: 8px 12px; border: 1px solid #e2e8f0;">${subject}</td></tr>
          </table>
          <div style="margin-top: 16px; padding: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
            <p style="margin: 0 0 8px; font-weight: 600; font-size: 14px;">Message</p>
            <p style="margin: 0; white-space: pre-wrap; font-size: 14px;">${message.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>
          </div>
          <p style="margin-top: 20px; font-size: 12px; color: #9ca3af;">Reply directly to this email to respond to the user.</p>
        </div>
      `;

      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: ['kris@genready.ai'],
          reply_to: email,
          subject: `[Support] ${subject}`,
          html,
          text: `Name: ${name}\nEmail: ${email}\nSubject: ${subject}\n\nMessage:\n${message}`,
        }),
      });

      if (!response.ok) {
        const err = await response.text();
        console.error('Resend error:', err);
        return res.status(500).json({
          message:
            'Failed to send your message. Please try again or email kris@genready.ai directly.',
        });
      }

      res.json({
        message: "Your support ticket has been submitted. We'll get back to you shortly!",
      });
    } catch (error) {
      console.error('Support ticket error:', error);
      res
        .status(500)
        .json({ message: 'An unexpected error occurred. Please email kris@genready.ai directly.' });
    }
  });

  const httpServer = existingServer || createServer(app);
  return httpServer;
}
