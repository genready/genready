import { Request, Response, NextFunction } from 'express';
import { ipBlockService } from '../services/ipBlockService';
import { securityLogger } from '../services/securityLogger';
import { attackDetector } from '../services/attackDetector';
import { alertService } from '../services/alertService';
import { isSelfHosted } from '../selfHost/mode';
import { isPrivateIP } from '../utils/ipSafety';
import { securityLog } from '../utils/logger';

// Static asset extensions and path prefixes that should bypass attack detection
const STATIC_ASSET_EXTENSIONS =
  /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|mjs|woff|woff2|ttf|eot|map|txt|xml|json|webmanifest)$/i;
const STATIC_ASSET_PREFIXES = [
  '/assets/',
  '/attached_assets/',
  '/uploads/',
  '/static/',
  '/fonts/',
  '/_next/',
];

const isStaticAssetPath = (path: string): boolean => {
  // An /api/ route is never a static file, whatever it ends in (audit run-3:
  // /api/v1/reports.json skipped the IP-block check).
  if (path.toLowerCase().startsWith('/api/')) return false;
  if (STATIC_ASSET_EXTENSIONS.test(path)) return true;
  return STATIC_ASSET_PREFIXES.some((prefix) => path.startsWith(prefix));
};

// Paths where 401 responses are normal (auth check endpoints, login attempts)
const AUTH_CHECK_PATHS = ['/api/auth/user', '/api/auth/session', '/api/auth/me', '/api/auth/login'];

// Whitelisted IPs that bypass security checks (Replit health checks, monitoring, etc.)
const getWhitelistedIps = (): Set<string> => {
  const defaultWhitelist = ['127.0.0.1', '::1', 'localhost'];

  // Add IPs from environment variable if present
  if (process.env.WHITELISTED_IPS) {
    const envIps = process.env.WHITELISTED_IPS.split(',').map((ip) => ip.trim());
    return new Set([...defaultWhitelist, ...envIps]);
  }

  return new Set(defaultWhitelist);
};

const WHITELISTED_IPS = getWhitelistedIps();

// Check if IP is whitelisted
const isWhitelistedIp = (ip: string): boolean => {
  return WHITELISTED_IPS.has(ip);
};

// Check if request should bypass security checks (more secure implementation)
const shouldBypassSecurity = (req: Request): boolean => {
  const clientIp = getClientIp(req);

  // 1. Check whitelisted IPs (most secure - based on actual IP)
  if (isWhitelistedIp(clientIp)) {
    return true;
  }

  // 2. Check for special bypass header with token (secure - requires secret)
  // Only bypass if both header and token are present and match
  if (
    req.headers['x-security-bypass'] &&
    process.env.SECURITY_BYPASS_TOKEN &&
    req.headers['x-security-bypass'] === process.env.SECURITY_BYPASS_TOKEN
  ) {
    return true;
  }

  // 3. Health check endpoints ONLY (no user-agent based bypass - too easy to spoof)
  // These paths are safe to bypass as they don't contain sensitive data
  const healthCheckPaths = [
    '/',
    '/health',
    '/api/health',
    '/api/status',
    '/ping',
    '/_health',
    '/robots.txt',
    '/favicon.ico',
    '/sitemap.xml',
  ];

  if (healthCheckPaths.includes(req.path)) {
    return true;
  }

  // 4. Static assets — no attack detection needed for images, CSS, JS, fonts
  if (isStaticAssetPath(req.path)) {
    return true;
  }

  // REMOVED: User-agent based bypass (security vulnerability - easily spoofable)
  // Bot crawlers should either:
  // - Use the bypass token if they're monitoring services
  // - Be whitelisted by IP if they're legitimate crawlers
  // - Go through normal security checks (they can handle it)

  return false;
};

// The client IP for rate limits, IP blocks and logs.
//
// genready.ai is not behind a CDN (security audit run-1), so CF-Connecting-IP,
// True-Client-IP, X-Real-IP and Fastly-Client-IP come straight from the client
// and are never read. Caddy replaces any client X-Forwarded-For with the real
// peer address, and `trust proxy` (TRUST_PROXY=loopback) makes req.ip read
// that entry. If a CDN is ever added, configure Caddy `trusted_proxies` for it;
// do not read CDN headers here.
export const getClientIp = (req: Request): string => {
  const ip = (req.ip ?? req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');
  if (!ip || ip === '::1' || ip === '127.0.0.1') return 'unknown';
  return ip;
};

/**
 * True for a visitor of a self-hosted copy whose private address is the one of
 * the connection itself, not one that a proxy names. Through a published port
 * of Docker that is the gateway, the same for everyone, so a block of it would
 * lock out the owner too. A proxy that TRUST_PROXY does not name is the same case.
 */
const isNeverBlocked = (req: Request): boolean => {
  const peer = req.socket?.remoteAddress;
  return isSelfHosted() && !!peer && req.ip === peer && isPrivateIP(peer);
};

// IP blocking middleware
export const ipBlockingMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Disable IP blocking entirely in development mode or if DISABLE_IP_BLOCKING env var is set
    if (process.env.NODE_ENV === 'development' || process.env.DISABLE_IP_BLOCKING === 'true') {
      return next();
    }

    // Check if request should bypass all security checks
    if (shouldBypassSecurity(req)) {
      return next();
    }

    // Also an old block of such an address does not count.
    if (isNeverBlocked(req)) return next();

    const clientIp = getClientIp(req);

    // Check if IP is blocked
    const blockStatus = await ipBlockService.checkIpBlocked(clientIp);

    if (blockStatus.isBlocked) {
      // Log the blocked request
      await securityLogger.log({
        eventType: 'forbidden_access',
        severity: 'warning',
        ipAddress: clientIp,
        userAgent: req.headers['user-agent'] as string,
        requestMethod: req.method,
        requestPath: req.path,
        metadata: {
          reason: blockStatus.reason,
          blockedUntil: blockStatus.blockedUntil,
        },
      });

      // Return 403 Forbidden
      return res.status(403).json({
        message: 'Access denied',
        reason: blockStatus.reason,
        blockedUntil: blockStatus.blockedUntil,
      });
    }

    next();
  } catch (error) {
    console.error('Error in IP blocking middleware:', error);
    // Don't block on error (fail open)
    next();
  }
};

// Attack detection middleware
export const attackDetectionMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    // Disable attack detection entirely in development mode
    if (process.env.NODE_ENV === 'development') {
      return next();
    }

    // Check if request should bypass all security checks
    if (shouldBypassSecurity(req)) {
      return next();
    }

    const clientIp = getClientIp(req);

    // Prepare request data for attack detection
    const requestData = {
      path: req.path,
      query: req.query,
      body: req.body,
      headers: {
        ...req.headers,
        method: req.method,
      },
      cookies: req.headers.cookie,
      userAgent: req.headers['user-agent'] as string,
    };

    // Detect potential attacks
    const detection = await attackDetector.detectAttack(requestData);

    if (detection.detected) {
      // Process detected attack
      await attackDetector.processDetectedAttack(detection, {
        ipAddress: clientIp,
        userId: (req as any).account?.actorId,
        userAgent: req.headers['user-agent'] as string,
        requestMethod: req.method,
        requestPath: req.path,
        neverBlock: isNeverBlocked(req),
      });

      // Take action based on recommendation
      if (detection.recommendedAction === 'block') {
        // Log the blocked attack
        await securityLogger.log({
          eventType: 'suspicious_activity',
          severity: 'critical',
          ipAddress: clientIp,
          userAgent: req.headers['user-agent'] as string,
          requestMethod: req.method,
          requestPath: req.path,
          attackPattern: detection.patterns.map((p) => p.name).join(', '),
          threatScore: detection.totalThreatScore,
          metadata: {
            detectedPatterns: detection.patterns,
            action: 'blocked',
          },
        });

        return res.status(403).json({
          message: 'Request blocked due to suspicious activity',
          code: 'ATTACK_DETECTED',
        });
      } else if (detection.recommendedAction === 'monitor') {
        // Add warning header
        res.setHeader('X-Security-Warning', 'Suspicious activity detected');
      }
    }

    next();
  } catch (error) {
    console.error('Error in attack detection middleware:', error);
    // Don't block on error (fail open)
    next();
  }
};

// Request logging middleware
export const securityLoggingMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const startTime = Date.now();
  const clientIp = getClientIp(req);
  // Read now: when the answer goes out, Express can have cut it to a part.
  const { path } = req;

  // Log response after it's sent
  const originalSend = res.send;
  res.send = function (data) {
    res.send = originalSend;

    const responseTime = Date.now() - startTime;

    // Log suspicious status codes (skip expected auth check 401s and static asset 404s)
    if (res.statusCode >= 400) {
      // Skip 401 on auth check endpoints — this is normal "not logged in" behavior
      if (res.statusCode === 401 && AUTH_CHECK_PATHS.includes(path)) {
        return originalSend.call(this, data);
      }

      // Skip 404 on static assets — missing images/files are not security events
      if (res.statusCode === 404 && isStaticAssetPath(path)) {
        return originalSend.call(this, data);
      }

      const severity = res.statusCode >= 500 ? 'error' : 'warning';

      securityLogger
        .log({
          eventType:
            res.statusCode === 401
              ? 'unauthorized_access'
              : res.statusCode === 403
                ? 'forbidden_access'
                : res.statusCode === 429
                  ? 'rate_limit'
                  : 'malformed_request',
          severity,
          ipAddress: clientIp,
          userAgent: req.headers['user-agent'] as string,
          requestMethod: req.method,
          requestPath: path,
          responseStatus: res.statusCode,
          metadata: {
            responseTime,
            userId: (req as any).account?.actorId,
          },
        })
        .catch(console.error);
    }

    return originalSend.call(this, data);
  };

  next();
};

/** For a handler inside a router: there, req.path has no mount path. */
const wholePath = (req: Request): string => `${req.baseUrl ?? ''}${req.path}`;

/** Counts for a block of the address of this visitor, if it can be blocked. */
const recordViolation = async (
  req: Request,
  type: string,
  severity: 'low' | 'medium' | 'high' | 'critical',
  details: object,
): Promise<void> => {
  if (isNeverBlocked(req)) return;
  await ipBlockService.recordViolation(getClientIp(req), type, severity, details);
};

// Rate limiting violation handler
export const handleRateLimitViolation = async (req: Request) => {
  const clientIp = getClientIp(req);

  // Record violation
  await recordViolation(req, 'rate_limit_exceeded', 'medium', {
    path: wholePath(req),
    method: req.method,
  });

  // Log rate limit violation
  await securityLogger.logRateLimit({
    ipAddress: clientIp,
    userAgent: req.headers['user-agent'] as string,
    requestMethod: req.method,
    requestPath: wholePath(req),
    metadata: {
      userId: (req as any).account?.actorId,
    },
  });
};

// Authentication failure handler
export const handleAuthFailure = async (req: Request, reason: string = 'Invalid credentials') => {
  const clientIp = getClientIp(req);

  // Record violation
  await recordViolation(req, 'authentication_failure', 'low', {
    reason,
    username: req.body?.username,
  });

  // Log authentication failure
  await securityLogger.logLoginFailure({
    ipAddress: clientIp,
    userAgent: req.headers['user-agent'] as string,
    requestMethod: req.method,
    requestPath: wholePath(req),
    errorMessage: reason,
    metadata: {
      username: req.body?.username,
    },
  });
};

// Authentication success handler
export const handleAuthSuccess = async (req: Request, userId: string) => {
  const clientIp = getClientIp(req);

  // Log successful authentication
  await securityLogger.logLoginSuccess({
    ipAddress: clientIp,
    userId,
    userAgent: req.headers['user-agent'] as string,
    requestMethod: req.method,
    requestPath: wholePath(req),
  });
};

// Suspicious activity reporter
export const reportSuspiciousActivity = async (
  req: Request,
  reason: string,
  severity: 'low' | 'medium' | 'high' | 'critical' = 'medium',
) => {
  const clientIp = getClientIp(req);

  // Record violation based on severity
  await recordViolation(req, 'suspicious_activity', severity, { reason });

  // Log suspicious activity
  await securityLogger.logSuspiciousActivity({
    ipAddress: clientIp,
    userId: (req as any).account?.actorId,
    userAgent: req.headers['user-agent'] as string,
    requestMethod: req.method,
    requestPath: wholePath(req),
    reason,
  });
};

// Create comprehensive security middleware stack
export const createSecurityMiddlewareStack = () => {
  return [ipBlockingMiddleware, attackDetectionMiddleware, securityLoggingMiddleware];
};

// Initialize security services
export const initializeSecurity = async () => {
  try {
    securityLog.info('Initializing security services...');

    // Attack patterns are initialized in-memory on startup (no DB needed)

    // Alert service initializes itself

    securityLog.info('Security services initialized successfully');
  } catch (error) {
    securityLog.error({ err: (error as any)?.message }, 'Error initializing security services');
  }
};

// Cleanup function for graceful shutdown
export const shutdownSecurity = async () => {
  try {
    securityLog.info('Shutting down security services...');

    // Flush security logs
    await securityLogger.shutdown();

    // Stop alert monitoring
    await alertService.shutdown();

    securityLog.info('Security services shut down successfully');
  } catch (error) {
    securityLog.error({ err: (error as any)?.message }, 'Error shutting down security services');
  }
};
