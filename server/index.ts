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

import express, { type Request, Response, NextFunction } from 'express';
import path from 'path';
import { registerRoutes } from './routes';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import mongoSanitize from 'express-mongo-sanitize';
import cookieParser from 'cookie-parser';
import * as csrfCsrfPkg from 'csrf-csrf';
const { doubleCsrf } = csrfCsrfPkg;
import { securityConfig } from './security-config';
import { randomBytes } from 'crypto';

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
// Set TRUST_PROXY env var to customize (e.g., "1", "loopback", "uniquelocal", specific IP)
const trustProxy =
  process.env.TRUST_PROXY || (process.env.NODE_ENV === 'production' ? 'loopback' : 1);
app.set('trust proxy', trustProxy);

// Health check endpoint - must be before all security middleware
// Required for Replit autoscale deployments to verify the app is alive
app.get('/health', (_req, res) => {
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

// Security: Enhanced Helmet configuration for production-ready security
app.use(
  helmet({
    contentSecurityPolicy:
      process.env.NODE_ENV === 'production'
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: [
                "'self'",
                ((_req: any, res: any) => `'nonce-${res.locals.cspNonce}'`) as any,
                'https://challenges.cloudflare.com',
                'https://analytics.hdrobots.com',
              ],
              styleSrc: ["'self'", "'unsafe-inline'"], // styles need unsafe-inline for Tailwind/inline styles
              imgSrc: ["'self'", 'data:', 'https:'],
              connectSrc: [
                "'self'",
                'https://challenges.cloudflare.com',
                'https://analytics.hdrobots.com',
              ],
              fontSrc: ["'self'", 'https:', 'data:'],
              objectSrc: ["'none'"],
              mediaSrc: ["'self'"],
              frameSrc: ['https://challenges.cloudflare.com', 'https://polar.sh'],
            },
          }
        : false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts:
      process.env.NODE_ENV === 'production'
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

// Stricter rate limiting for auth endpoints
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.NODE_ENV === 'production' ? 20 : 50, // 20 auth attempts per 15 min (login/register only)
  message: 'Too many authentication attempts, please try again later.',
  skipSuccessfulRequests: true,
  validate: { trustProxy: false },
});

// Security: Sanitize user input to prevent NoSQL injection
app.use(mongoSanitize());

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

// Gzip/deflate compression for all responses
import compression from 'compression';
app.use(compression());

// Skip JSON parsing for Polar webhook endpoint (needs raw body for signature verification)
app.use((req, res, next) => {
  if (req.path === '/api/polar/webhooks') return next();
  express.json()(req, res, next);
});
app.use(express.urlencoded({ extended: false }));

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
      secure: isProduction,
      sameSite: isProduction ? ('strict' as const) : ('lax' as const),
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      path: '/',
    });
    req.cookies.sessionId = sessionId; // Set it for immediate use
  }
  next();
});

// CSRF Protection configuration - Enhanced for production
const csrfProtection = doubleCsrf({
  getSecret: () => securityConfig.csrfSecret,
  getSessionIdentifier: (req: any) => {
    // Use the unique session identifier from the cookie
    // This ensures CSRF tokens are bound to specific sessions
    //
    // Note: the sessionId middleware registered above (search for
    // "Session identifier middleware") runs on every request before this
    // and always sets req.cookies.sessionId — either from an existing
    // cookie or by synthesizing one in-memory for a brand-new client. So
    // the branch below should be unreachable in normal operation; it's
    // defense-in-depth only, kept lenient (rather than throwing) so a
    // future reordering of middleware fails safe instead of 500ing every
    // request for real users.
    if (!req.cookies?.sessionId) {
      // In production, be more lenient to avoid blocking legitimate users
      if (process.env.NODE_ENV === 'production') {
        // Generate a new session ID if missing
        const sessionId = randomBytes(32).toString('hex');
        return sessionId;
      }
      throw new Error('Session identifier not found');
    }
    return req.cookies.sessionId;
  },
  cookieName: 'x-csrf-token',
  cookieOptions: {
    sameSite: isProduction ? 'strict' : 'lax',
    secure: isProduction,
    httpOnly: true,
    path: '/',
  },
  size: 32,
  ignoredMethods: ['GET', 'HEAD', 'OPTIONS'],
  getCsrfTokenFromRequest: (req: any) => {
    // Try to get token from multiple sources
    return req.headers['x-csrf-token'] || req.body?._csrf || req.query?._csrf;
  },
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

// Export CSRF middleware for use in specific routes
export const csrfMiddleware = (req: Request, res: Response, next: NextFunction) => {
  // Skip CSRF only for routes that authenticate via something other than the
  // ambient session cookie (API key, HMAC-signed webhook body, MCP bearer
  // token) — CSRF is a cookie-auth problem, so routes without cookie auth
  // don't need this protection and often can't provide the token anyway.
  //
  // IMPORTANT: '/api/webhooks/' and '/api/keys/' (webhook + API key
  // management) used to be listed here too, but those routes authenticate
  // with authenticateToken (the session cookie) for state-changing actions
  // (create/rotate/delete). Exempting them from CSRF meant a cross-site
  // page could, e.g., silently register a new webhook pointed at an
  // attacker's server, or revoke/rotate a victim's API key, just by getting
  // a logged-in victim's browser to submit a cross-site form/fetch. They
  // need the same CSRF protection as any other cookie-authenticated route.
  const skipPaths = [
    '/auth/google/',
    '/api/webhook/', // Inbound webhook receivers (server-to-server, can't provide CSRF tokens)
    '/api/polar/webhooks', // Polar webhook (server-to-server, signature-verified)
    '/api/v1/', // External API uses API key auth, not CSRF
    '/mcp/', // MCP endpoints use their own bearer-token auth
    '/api/health', // Health checks
    '/api/status', // Status checks
  ];

  if (skipPaths.some((path) => req.path.startsWith(path))) {
    return next();
  }

  // Use the built-in protection
  csrfProtection.doubleCsrfProtection(req, res, next);
};

// Response bodies get logged (truncated to 80 chars) below for quick request
// tracing. Redact known-sensitive keys before stringifying so a future
// change to that truncation limit (or a token landing early in the JSON)
// can't leak it into logs by accident.
const SENSITIVE_RESPONSE_KEYS = new Set([
  'token',
  'csrftoken',
  'password',
  'secret',
  'apikey',
  'authtoken',
  'refreshtoken',
  'accesstoken',
  'sessionid',
  'resettoken',
]);

function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_RESPONSE_KEYS.has(key.toLowerCase())
        ? '[redacted]'
        : redactSensitive(val);
    }
    return out;
  }
  return value;
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on('finish', () => {
    const duration = Date.now() - start;
    if (path.startsWith('/api')) {
      const isNoisyAuthUser401 =
        process.env.NODE_ENV === 'production' &&
        path === '/api/auth/user' &&
        res.statusCode === 401;

      if (isNoisyAuthUser401) {
        return;
      }

      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(redactSensitive(capturedJsonResponse))}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + '…';
      }

      log(logLine);
    }
  });

  next();
});

async function initializeDatabase(): Promise<boolean> {
  try {
    // Test database connection first
    const { testDatabaseConnection } = await import('./db');
    const isConnected = await testDatabaseConnection();

    if (!isConnected) {
      console.warn('Database connection test failed, skipping database initialization');
      return false;
    }

    // Initialize default AI prompts
    const { storage } = await import('./storage');
    const semanticPrompt = await storage.getAIPrompt('semantic_summary');
    if (!semanticPrompt) {
      await storage.createAIPrompt({
        name: 'semantic_summary',
        description: 'Summarizes webpage content in one short, simple sentence',
        prompt:
          'Analyze the following webpage content and provide a single, short, simple sentence that summarizes what this content is about. Be concise and clear.\n\nContent:\n{{content}}\n\nSummary:',
        isActive: true,
      });
      console.log('Created default semantic_summary prompt');
    }

    // Initialize page_description prompt for generating a 1-2 sentence page description
    const pageDescPrompt = await storage.getAIPrompt('page_description');
    if (!pageDescPrompt) {
      await storage.createAIPrompt({
        name: 'page_description',
        description: 'Generates a 1-2 sentence description of what the page is about',
        prompt:
          'Read the following webpage content and generate a concise 1-2 sentence description of what this page is about. Focus on the main topic and purpose of the page. Be clear and informative.\n\nContent:\n{{content}}\n\nPage Description:',
        isActive: true,
      });
      console.log('Created default page_description prompt');
    }

    // Initialize tone_analysis prompt — drives the tone alignment multiplier in readability scoring
    const tonePrompt = await storage.getAIPrompt('tone_analysis');
    if (!tonePrompt) {
      await storage.createAIPrompt({
        name: 'tone_analysis',
        description: 'Assesses whether the page tone and complexity matches its intended audience',
        prompt: `Analyze the tone and audience alignment of the following webpage content. Return a JSON object with this exact structure:
{
  "audience_tone_analysis": {
    "detected_tone": "<formal|conversational|technical|promotional|educational>",
    "target_audience": "<general public|professionals|developers|beginners|experts>",
    "complexity_level": "<simple|moderate|complex>",
    "suitability_assessment": "<excellent|good|fair|poor> — one word only",
    "reasoning": "<one sentence explaining the assessment>"
  }
}

Rules:
- suitability_assessment must be exactly one of: excellent, good, fair, poor
- "excellent" = tone perfectly matches a clear target audience and serves their needs
- "good" = tone is appropriate with minor issues
- "fair" = tone is inconsistent or slightly mismatched
- "poor" = tone is clearly mismatched or confusing for the intended audience

Content:
{{content}}`,
        isActive: true,
      });
      console.log('Created tone_analysis prompt');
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
  const port = parseInt(process.env.PORT || '5000', 10);
  const server = createServer(app);
  httpServer = server;

  server
    .listen(
      {
        port,
        host: '0.0.0.0',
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
    const { cleanupStaleReports } = await import('./workers/analysisWorker');
    await cleanupStaleReports();
  } catch (err) {
    console.warn('[startup] Stale report cleanup failed (non-fatal):', err);
  }

  // Start scheduled cleanup for expired sessions and tokens
  const { startCleanupScheduler } = await import('./cleanup');
  startCleanupScheduler();

  // Start verification recheck for registered domains
  const { startVerificationRecheckSchedule } = await import('./jobs/verificationRecheck');
  startVerificationRecheckSchedule();

  // Start scheduled page scan polling job
  const { startScheduledScansJob } = await import('./jobs/scheduledScans');
  startScheduledScansJob();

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
  try {
    const { createSsrMiddleware } = await import('./ssr/middleware');
    const isDev = app.get('env') === 'development';
    const renderer = isDev
      ? await (await import('./ssr/devRenderer')).createDevRenderer()
      : await (await import('./ssr/prodRenderer')).createProdRenderer();
    app.use(createSsrMiddleware(renderer));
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
      serveStatic(app);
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
