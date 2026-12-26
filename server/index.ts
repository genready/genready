// First: other modules read the secrets and the address when they load.
import './selfHost/boot';

process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('UNHANDLED REJECTION:', reason);
});

console.log(`[startup] Process starting, NODE_ENV=${process.env.NODE_ENV}, PID=${process.pid}`);

// Work around a PM2 `require-in-the-middle` interaction where iconv-lite's
// internal `require('../encodings')` fails to resolve at runtime. Preload the
// encodings via an explicit subpath require (which uses Node's normal
// resolver) and attach them to the iconv singleton so body-parser never
// triggers the broken relative require on its first request.
import { createRequire as __createRequire } from 'module';
const __preloadRequire = __createRequire(import.meta.url);
try {
  const __iconv = __preloadRequire('iconv-lite');
  if (!__iconv.encodings) {
    __iconv.encodings = __preloadRequire('iconv-lite/encodings');
  }
} catch (err) {
  console.warn('[startup] iconv-lite preload failed:', (err as Error)?.message);
}

// Structured logger — imported after env check so NODE_ENV is set
import { appLogger } from './utils/logger';
import { enforceLoopbackFlagSafety } from './services/oauth/wordpressClient';
import { announceMode, isSelfHosted } from './selfHost/mode';

import express, { type Request, Response, NextFunction } from 'express';
import path from 'path';
import { registerRoutes } from './routes';
import helmet from 'helmet';
import { cspDirectives } from './middleware/csp';
import { noIndexInSelfHost } from './selfHost/noIndex';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import { csrfProtection, csrfMiddleware } from './middleware/csrf';
import { randomBytes } from 'crypto';
import { isHttpsApp, secureCookies } from './utils/ownAddress';
import { trustProxySetting } from './utils/trustProxy';
import { warnAboutHttps } from './selfHost/httpsWarning';

const app = express();

function log(message: string, source = 'express') {
  const formattedTime = new Date().toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}

// Enable trust proxy - configurable per environment
// Set TRUST_PROXY to the address of the proxy, to a name ("loopback", "uniquelocal")
// or to the number of proxies ("1").
app.set(
  'trust proxy',
  trustProxySetting(process.env.TRUST_PROXY, process.env.NODE_ENV === 'production'),
);

// Never in the cloud: its address is https.
if (!isHttpsApp()) app.use(warnAboutHttps());

// Health check endpoint - must be before all security middleware
// Required for Replit autoscale deployments to verify the app is alive
// `/api/health` is an alias so a monitor pointed there gets a real answer now
// that unknown /api paths return 404 instead of the SPA shell.
app.get(['/health', '/api/health'], (_req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});
app.get('/_health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Generate per-request CSP nonce middleware (must run before Helmet)
app.use((_req: any, res: Response, next: NextFunction) => {
  res.locals.cspNonce = randomBytes(16).toString('base64');
  next();
});

app.use(noIndexInSelfHost);

// Security: Enhanced Helmet configuration for production-ready security
app.use(
  helmet({
    contentSecurityPolicy:
      process.env.NODE_ENV === 'production'
        ? {
            directives: cspDirectives(),
          }
        : false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts:
      process.env.NODE_ENV === 'production' && isHttpsApp()
        ? {
            maxAge: 31536000,
            includeSubDomains: true,
            preload: false,
          }
        : false,
    noSniff: true,
    originAgentCluster: true,
    permittedCrossDomainPolicies: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    xssFilter: true,
  }),
);

// Loopback addresses — never rate-limited (internal traffic, prerender, health checks)
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Security: Rate limiting to prevent brute force attacks
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.NODE_ENV === 'production' ? 1000 : 2000, // Generous for legitimate users behind reverse proxy
  skip: (req) => {
    // Don't count lightweight auth/status checks toward the limit
    const skipPaths = ['/api/auth/user', '/api/logo', '/health', '/api/health'];
    if (skipPaths.includes(req.path)) return true;
    // Skip loopback traffic (prerender, internal probes)
    if (req.ip && LOOPBACK_IPS.has(req.ip)) return true;
    return false;
  },
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  // Validate that we're getting real IPs from the proxy
  validate: { trustProxy: false },
});

// Apply rate limiting to all requests
app.use(limiter);

// CORS configuration - Enhanced for production with better handling
const getAllowedOrigins = (): string[] => {
  // Environment variable takes precedence
  if (process.env.ALLOWED_ORIGINS) {
    return process.env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim());
  }

  // Development defaults
  if (process.env.NODE_ENV === 'development') {
    return ['http://localhost:5000', 'http://localhost:5173', 'http://localhost:3000'];
  }

  // Empty array means same-origin only (no CORS)
  return [];
};

const allowedOrigins = getAllowedOrigins();

// Escape every regex metacharacter EXCEPT the wildcard marker itself, so a
// misconfigured ALLOWED_ORIGINS entry (e.g. one containing "+" or
// parentheses) can't be misread as regex syntax instead of a literal origin.
// The previous version only escaped ".", so e.g. "https://a+b.example.com"
// would have matched more than intended.
function originPatternToRegex(allowed: string): RegExp {
  const escaped = allowed.replace(/[.*+?^${}()|[\]\\]/g, (match) =>
    match === '*' ? '\\*' : `\\${match}`,
  );
  const withWildcard = escaped.replace(/\\\*/g, '.*');
  return new RegExp(`^${withWildcard}$`);
}

app.use((req, res, next) => {
  const origin = req.headers.origin;

  // Handle CORS based on environment and configuration
  if (process.env.NODE_ENV === 'development') {
    // More permissive in development
    res.header('Access-Control-Allow-Origin', origin || '*');
  } else if (origin) {
    // Production mode
    const isAllowed =
      allowedOrigins.length === 0
        ? false // No CORS if no origins configured
        : allowedOrigins.some((allowed) => {
            // Support wildcard subdomains (e.g., *.example.com)
            if (allowed.includes('*')) {
              return originPatternToRegex(allowed).test(origin);
            }
            return allowed === origin;
          });

    if (isAllowed) {
      res.header('Access-Control-Allow-Origin', origin);
    }
    // If not allowed, don't set CORS headers (blocks cross-origin requests)
  }

  // Only set CORS headers if origin is allowed
  if (res.getHeader('Access-Control-Allow-Origin')) {
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header(
      'Access-Control-Allow-Headers',
      'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-CSRF-Token',
    );
    res.header('Access-Control-Allow-Credentials', 'true');
    res.header('Access-Control-Max-Age', '86400'); // Cache preflight for 24 hours
  }

  // Handle preflight requests
  if (req.method === 'OPTIONS') {
    res.sendStatus(204); // No Content for preflight
  } else {
    next();
  }
});

// The files of the build go out here, before the sessions and the routers. Every
// other response is compressed.
import { useAssets } from './assets';
import { bodyParseErrorHandler, jsonBodyParser } from './middleware/bodyParseError';
import { createRequestLogger } from './middleware/requestLogger';
useAssets(app, import.meta.dirname);

// Skips the Polar webhook (needs the raw body); the robots merge path has a larger limit.
app.use(jsonBodyParser);
app.use(express.urlencoded({ extended: false }));
// Malformed or oversized bodies get a clean 400/413 here, in the API
// envelope on /api/v1, instead of the parser's text from the global handler.
app.use(bodyParseErrorHandler);

// Cookie parsing for authentication
app.use(cookieParser());

// Session identifier middleware - ensure each client has a unique session ID
const isProduction = process.env.NODE_ENV === 'production';
app.use((req: any, res: Response, next: NextFunction) => {
  if (!req.cookies.sessionId) {
    // Generate a unique session identifier for new clients
    const sessionId = randomBytes(32).toString('hex');
    res.cookie('sessionId', sessionId, {
      httpOnly: true,
      secure: secureCookies(),
      sameSite: isProduction ? ('strict' as const) : ('lax' as const),
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      path: '/',
    });
    req.cookies.sessionId = sessionId; // Set it for immediate use
  }
  next();
});

// CSRF token generation endpoint
app.get('/api/csrf-token', (req: Request, res: Response) => {
  try {
    const token = csrfProtection.generateCsrfToken(req, res);
    res.json({ csrfToken: token });
  } catch (error) {
    console.error('Error generating CSRF token:', error);
    res.status(500).json({ error: 'Failed to generate CSRF token' });
  }
});

// Mount CSRF protection globally - after cookie parsing (needed to read the
// token cookie) and body parsing (needed to read a body-carried token), and
// before registerRoutes so every route it registers is covered by default.
// This used to be applied per-route in server/auth.ts on five routes only;
// everything else was unprotected. csrfMiddleware's own skip list (see
// server/middleware/csrf.ts) carves out the routes that legitimately can't
// carry a CSRF token (webhooks, the external API, MCP, health checks).
app.use(csrfMiddleware);

// Logs each /api request (server/middleware/requestLogger.ts). The token of an
// invite link is masked in the path.
app.use(createRequestLogger((line) => log(line)));

/** Self-hosted copies only: brings the tables to this version, or ends the process. */
async function updateSelfHostedDatabase(): Promise<void> {
  const { pool } = await import('./db');
  const { migrateSelfHost } = await import('./selfHost/migrate');
  try {
    await migrateSelfHost(pool);
  } catch (err) {
    // The message tells the user what to do. A stack trace would hide it.
    console.error(`GenReady cannot start. ${(err as Error).message}`);
    process.exit(1);
  }
}

async function initializeDatabase(): Promise<boolean> {
  try {
    // Test database connection first
    const { testDatabaseConnection } = await import('./db');
    const isConnected = await testDatabaseConnection();

    if (!isConnected) {
      console.warn('Database connection test failed, skipping database initialization');
      return false;
    }

    // Create the default AI prompts that this database does not have yet
    const { storage } = await import('./storage');
    const { ensureDefaultPrompts } = await import('./services/ai/defaultPrompts');
    for (const name of await ensureDefaultPrompts(storage)) {
      console.log(`Created default ${name} prompt`);
    }
    return true;
  } catch (error) {
    console.warn('Database initialization failed:', (error as Error).message);
    return false;
  }
}

import { createServer } from 'http';
import type { Server } from 'http';

// Module-level server reference for graceful shutdown
let httpServer: Server | null = null;

async function gracefulShutdown(signal: string): Promise<void> {
  console.log(`[shutdown] Received ${signal}, starting graceful shutdown...`);

  // Stop accepting new connections
  if (httpServer) {
    httpServer.close(() => {
      console.log('[shutdown] HTTP server closed, no new requests accepted');
    });
  }

  try {
    // Wait for active analysis jobs to complete (up to 30 seconds)
    const { hasActiveJobs, waitForJobCompletion } = await import('./workers/analysisWorker');
    if (hasActiveJobs()) {
      console.log('[shutdown] Waiting for active analysis jobs to complete (max 30s)...');
      await waitForJobCompletion(30000);
    } else {
      console.log('[shutdown] No active jobs, proceeding...');
    }
  } catch (err) {
    console.error('[shutdown] Error waiting for jobs:', err);
  }

  try {
    // After the scans, not before: a scan in a render needs the browser.
    const { closeBrowser } = await import('./services/browserRenderer');
    await closeBrowser();
  } catch (err) {
    console.error('[shutdown] Error closing the browser:', err);
  }

  try {
    const { shutdownSecurity } = await import('./middleware/securityMiddleware');
    await shutdownSecurity();
  } catch (err) {
    console.error('[shutdown] Error shutting down security services:', err);
  }

  try {
    const { pool } = await import('./db');
    await pool.end();
    console.log('[shutdown] Database pool closed');
  } catch (err) {
    console.error('[shutdown] Error closing database pool:', err);
  }

  console.log('[shutdown] Graceful shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => {
  gracefulShutdown('SIGTERM').catch(console.error);
});
process.on('SIGINT', () => {
  gracefulShutdown('SIGINT').catch(console.error);
});

(async () => {
  enforceLoopbackFlagSafety();
  announceMode(log);
  // Before the port opens and before any job: nothing may read a table that
  // does not exist yet.
  if (isSelfHosted()) await updateSelfHostedDatabase();
  const port = parseInt(process.env.PORT || '5000', 10);
  const server = createServer(app);
  httpServer = server;

  server
    .listen(
      {
        port,
        // Loopback by default: the app runs behind a reverse proxy (Caddy).
        // The Docker image sets HOST=0.0.0.0.
        host: process.env.HOST || '127.0.0.1',
      },
      () => {
        appLogger.info({ port }, `Server listening on port ${port}, initializing...`);
        log(`Server listening on port ${port}, initializing...`);
      },
    )
    .on('error', (err: any) => {
      appLogger.error({ err: err.message }, 'Server failed to start');
      console.error('Server failed to start:', err);
      process.exit(1);
    });

  // Initialize database
  const dbInitialized = await initializeDatabase();
  if (!dbInitialized) {
    console.warn('Database initialization incomplete, but continuing...');
  }

  // Clean up stale reports stuck in 'processing' from a previous crashed instance
  try {
    const { cleanupStaleReports, startQueuedAnalyses } = await import('./workers/analysisWorker');
    await cleanupStaleReports();
    // Scans queued before a restart used to wait until some other job ended.
    void startQueuedAnalyses();
  } catch (err) {
    console.warn('[startup] Stale report cleanup failed (non-fatal):', err);
  }

  // Start scheduled cleanup for expired sessions and tokens
  const { startCleanupScheduler } = await import('./cleanup');
  startCleanupScheduler();

  // Start verification recheck for registered domains
  const { startVerificationRecheckSchedule } = await import('./jobs/verificationRecheck');
  startVerificationRecheckSchedule();

  // Delete plugin-made accounts that nobody claimed in 30 days. Runs whether
  // or not the WordPress onboarding routes are on: the email promises it.
  const { startUnclaimedAccountCleanupSchedule } = await import('./jobs/unclaimedAccountCleanup');
  startUnclaimedAccountCleanupSchedule();

  // Start scheduled page scan polling job
  const { startScheduledScansJob } = await import('./jobs/scheduledScans');
  startScheduledScansJob();

  // Daily Search Console history for paid plans (does nothing when Google is not configured)
  const { startSearchConsoleSyncJob } = await import('./jobs/searchConsoleSync');
  startSearchConsoleSyncJob();

  // Nightly AI bot visits from Cloudflare (does nothing unless the OAuth client is set and CLOUDFLARE_ANALYTICS_ENABLED=1)
  const { startCloudflareSyncJob } = await import('./jobs/cloudflareSync');
  startCloudflareSyncJob();

  // AI visibility tracking (does nothing unless AI_TRACKING_ENABLED=1, CLORO_API_KEY is set and AI_TRACKING_WORKER is inline)
  const { startAiTrackingJob } = await import('./jobs/aiTracking');
  startAiTrackingJob();

  // Resume site analyses orphaned by a previous process restart (PM2 fork
  // mode, single instance, so this runs exactly once per boot).
  try {
    const { startResumeInterruptedAnalyses } = await import('./jobs/resumeInterruptedAnalyses');
    startResumeInterruptedAnalyses();
  } catch (err) {
    console.warn('[startup] Resume interrupted analyses failed to start (non-fatal):', err);
  }

  // Start the webhook retry processor (uses FOR UPDATE SKIP LOCKED —
  // safe to run on every pm2 cluster instance)
  const { startRetryProcessor } = await import('./services/webhookService');
  startRetryProcessor();

  // Serve uploaded files (screenshots, etc.) from /uploads/
  const uploadsDir = path.join(process.cwd(), 'uploads');
  app.use(
    '/uploads',
    express.static(uploadsDir, {
      maxAge: '1m',
      etag: true,
    }),
  );

  // Register routes (passes existing server)
  try {
    await registerRoutes(app, server);
    console.log('Routes registered successfully');
  } catch (error) {
    console.error('Error registering routes:', error);
    process.exit(1);
  }

  // Error handling middleware
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || 'Internal Server Error';

    console.error('Error:', err);
    res.status(status).json({ message });
  });

  // SSR for allowlisted public routes. Any miss or failure calls next(), so
  // this can never make a page worse than it is today.
  let reportShellMarkup: string | undefined;
  try {
    const { createSsrMiddleware } = await import('./ssr/middleware');
    const isDev = app.get('env') === 'development';
    const renderer = isDev
      ? await (await import('./ssr/devRenderer')).createDevRenderer()
      : await (await import('./ssr/prodRenderer')).createProdRenderer();
    // Agents that ask for text/markdown get the markdown version of the same
    // public pages; everyone else falls through to the SSR HTML.
    const { createMarkdownMiddleware } = await import('./ssr/markdown');
    app.use(createMarkdownMiddleware(renderer));
    app.use(createSsrMiddleware(renderer));
    // Production only: the dev server serves Vite's own index.html.
    reportShellMarkup = (renderer as { reportShellMarkup?: string }).reportShellMarkup;
    console.log(`SSR middleware mounted (SSR_ROUTES=${process.env.SSR_ROUTES || 'off'})`);
  } catch (error) {
    console.error('SSR setup failed, continuing with SPA only:', error);
  }

  // Setup Vite or static serving
  try {
    if (app.get('env') === 'development') {
      const { setupVite } = await import('./vite');
      await setupVite(app, server);
      console.log('Vite development server configured');
    } else {
      const { serveStatic } = await import('./static');
      serveStatic(app, undefined, { reportShellMarkup });
      console.log('Static file serving configured');
    }
  } catch (error) {
    console.error('Error setting up frontend serving:', error);
    process.exit(1);
  }

  log(`Server fully initialized on port ${port}`);

  // Signal PM2 (wait_ready) that startup completed and the port is bound.
  // If a boot hangs before this point, PM2's listen_timeout fires and
  // restarts us instead of leaving a half-dead process reported as "online".
  if (process.send) {
    process.send('ready');
  }
})();
