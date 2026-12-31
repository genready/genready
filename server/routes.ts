import type { Express } from 'express';
import express from 'express';
import { createServer, type Server } from 'http';
import robotsUrlRouter from './routes/robotsUrl';
import securityAdminRouter from './routes/securityAdmin';
import sitemapRouter from './routes/sitemap';
import apiV1Router from './routes/apiV1';
import apiKeysRouter from './routes/apiKeys';
import apiDocsRouter from './routes/apiDocs';
import webhooksRouter from './routes/webhooks';
import reportsRouter from './routes/reports';
import fixFilesRouter from './routes/fixFiles';
import domainsRouter from './routes/domains';
import searchConsoleRouter from './routes/searchConsole';
import cloudflareRouter from './routes/cloudflare';
import aiBotsRouter from './routes/aiBots';
import botListsRouter from './routes/botLists';
import aiSnapshotOfferRouter from './routes/aiSnapshotOffer';
import aiVisibilityRouter from './routes/aiVisibility';
import aiGapsRouter from './routes/aiGaps';
import settingsRouter from './routes/settings';
import articlesRouter from './routes/articles';
import blogSubcategoriesRouter from './routes/blogSubcategories';
import profileRouter from './routes/profile';
import accountRouter from './routes/account';
import { eeRouter } from './ee/router';
import emailPreferencesRouter from './routes/emailPreferences';
import supportRouter from './routes/support';
import adminUsersRouter from './routes/adminUsers';
import adminDomainsRouter from './routes/adminDomains';
import adminRateLimitsRouter from './routes/adminRateLimits';
import scheduledScansRouter from './routes/scheduledScans';
import analyticsRouter from './routes/analytics';
import internalBrowserRouter from './routes/internalBrowser';
import clientErrorsRouter from './routes/clientErrors';
import polarRouter from './routes/polar';
import sitePickRouter from './routes/sitePick';
import mcpRouter from './mcp/router';
import oauthRouter from './routes/oauth';
import oauthConnectionsRouter from './routes/oauthConnections';
import { setupAuth } from './auth';
import { createRequestValidationStack } from './middleware/requestLimits';
import { REQUEST_TIMEOUT_OVERRIDES } from './config/requestTimeouts';
import { securityHeadersMiddleware } from './utils/sanitization';
import {
  createSecurityMiddlewareStack,
  initializeSecurity,
  shutdownSecurity,
} from './middleware/securityMiddleware';
import { installErrorNotes, serverErrorMiddleware } from './middleware/serverErrors';
import { analyticsRequestMiddleware } from './middleware/analyticsMiddleware';
import fs from 'fs/promises';
import path from 'path';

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
      timeoutOverrides: REQUEST_TIMEOUT_OVERRIDES, // long-poll routes, see config/requestTimeouts.ts
      enableDeepValidation: true,
    }),
  );

  // Ensure uploads directories exist at startup
  // Avatars + logos → attached_assets/uploads/ (served at /attached_assets/uploads)
  // Screenshots    → uploads/screenshots/      (served at /uploads by index.ts)
  const uploadsPath = path.join(process.cwd(), 'attached_assets', 'uploads');
  const avatarsPath = path.join(uploadsPath, 'avatars');
  const logosPath = path.join(uploadsPath, 'logos');
  const screenshotsPath = path.join(process.cwd(), 'uploads', 'screenshots');
  await fs.mkdir(uploadsPath, { recursive: true });
  await fs.mkdir(avatarsPath, { recursive: true });
  await fs.mkdir(logosPath, { recursive: true });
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

  // Before the first route: setupAuth has the routes of the sign-in and the sign-up.
  installErrorNotes();
  app.use(serverErrorMiddleware);

  // Setup authentication
  setupAuth(app);

  // Passive API analytics logging (non-blocking, logs after response)
  app.use(analyticsRequestMiddleware);

  // Mount API sub-routers (prefixed)
  app.use('/api/v1', apiV1Router);
  app.use('/api/keys', apiKeysRouter);
  app.use('/api/docs', apiDocsRouter);
  app.use('/api/webhooks', webhooksRouter);
  app.use('/api/polar', polarRouter);
  app.use('/api/sites', sitePickRouter);
  app.use('/mcp', mcpRouter);
  // OAuth discovery, consent and token exchange. Mounted at the root because
  // RFC 9728 and RFC 8414 fix the .well-known paths, and before the SPA
  // fallback so they are not answered with the app shell.
  app.use(oauthRouter);
  // Managing those connections is a signed-in, browser-side concern.
  app.use(oauthConnectionsRouter);

  // Mount modular route files (define their own full paths)
  app.use(fixFilesRouter);
  app.use(reportsRouter);
  app.use(domainsRouter);
  app.use(searchConsoleRouter);
  app.use(cloudflareRouter);
  app.use(aiBotsRouter);
  app.use(botListsRouter);
  app.use(aiVisibilityRouter);
  app.use(aiSnapshotOfferRouter);
  app.use(aiGapsRouter);
  app.use(settingsRouter);
  app.use(articlesRouter);
  app.use(blogSubcategoriesRouter);
  app.use(profileRouter);
  app.use(accountRouter);
  app.use(eeRouter);
  app.use(emailPreferencesRouter);
  app.use(supportRouter);
  app.use(adminUsersRouter);
  app.use(adminDomainsRouter);
  app.use(adminRateLimitsRouter);
  app.use(scheduledScansRouter);
  app.use(analyticsRouter);
  app.use(internalBrowserRouter);
  app.use(clientErrorsRouter);

  // Sitemap and robots.txt (must be before static file serving)
  app.use(sitemapRouter);

  // Add robots.txt URL utility endpoint
  app.use('/api', robotsUrlRouter);

  // Mount security admin routes
  app.use('/api/security', securityAdminRouter);

  const httpServer = existingServer || createServer(app);
  return httpServer;
}
