import { Request, Response, NextFunction } from 'express';
import { ipBlockService } from '../services/ipBlockService';
import { securityLogger } from '../services/securityLogger';
import { attackDetector } from '../services/attackDetector';
import { alertService } from '../services/alertService';
import { securityLog } from '../utils/logger';

// Static asset extensions and path prefixes that should bypass attack detection
const STATIC_ASSET_EXTENSIONS = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|mjs|woff|woff2|ttf|eot|map|txt|xml|json|webmanifest)$/i;
const STATIC_ASSET_PREFIXES = ['/assets/', '/attached_assets/', '/uploads/', '/static/', '/fonts/', '/_next/'];

const isStaticAssetPath = (path: string): boolean => {
  if (STATIC_ASSET_EXTENSIONS.test(path)) return true;
  return STATIC_ASSET_PREFIXES.some(prefix => path.startsWith(prefix));
};

// Paths where 401 responses are normal (auth check endpoints, login attempts)
const AUTH_CHECK_PATHS = ['/api/auth/user', '/api/auth/session', '/api/auth/me', '/api/auth/login'];

// Whitelisted IPs that bypass security checks (Replit health checks, monitoring, etc.)
const getWhitelistedIps = (): Set<string> => {
  const defaultWhitelist = [
    '127.0.0.1',
    '::1', 
    'localhost'
  ];
  
  // Add IPs from environment variable if present
  if (process.env.WHITELISTED_IPS) {
    const envIps = process.env.WHITELISTED_IPS.split(',').map(ip => ip.trim());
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
  if (req.headers['x-security-bypass'] && 
      process.env.SECURITY_BYPASS_TOKEN && 
      req.headers['x-security-bypass'] === process.env.SECURITY_BYPASS_TOKEN) {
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
    '/sitemap.xml'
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

// Helper function to check if IP is private/local
const isPrivateIp = (ip: string): boolean => {
  // Check for IPv4 private ranges
  const privateRanges = [
    /^127\./,              // Loopback
    /^10\./,               // Private Class A
    /^172\.(1[6-9]|2\d|3[01])\./,  // Private Class B
    /^192\.168\./,         // Private Class C
    /^169\.254\./,         // Link-local
    /^::1$/,               // IPv6 loopback
    /^fe80::/,             // IPv6 link-local
    /^fc00::/,             // IPv6 unique local
    /^fd00::/              // IPv6 unique local
  ];
  
  return privateRanges.some(range => range.test(ip));
};

// Extract real IP address considering proxies and CDNs
export const getClientIp = (req: Request): string => {
  // All header-derived client IPs are spoofable unless the reverse proxy
  // explicitly strips them. Caddy (our current proxy) passes client headers
  // through unchanged, so an attacker can set e.g. `cf-connecting-ip: 127.0.0.1`
  // and bypass any loopback-aware logic downstream.
  //
  // Defence: treat any private/loopback value in a spoofable header as invalid
  // and fall through to the next resolution step. Legitimate CDNs (Cloudflare,
  // Fastly) never populate these headers with private IPs.
  const safeHeader = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (isPrivateIp(trimmed)) return null;
    return trimmed;
  };

  // Priority order for IP detection to handle various CDN/proxy setups
  // 1. Cloudflare (most specific)
  const cfConnectingIp = safeHeader(req.headers['cf-connecting-ip']);
  if (cfConnectingIp) {
    return cfConnectingIp;
  }

  // 2. True-Client-IP (used by some CDNs like Cloudflare Enterprise)
  const trueClientIp = safeHeader(req.headers['true-client-ip']);
  if (trueClientIp) {
    return trueClientIp;
  }

  // 3. X-Real-IP (nginx and other proxies)
  const realIp = safeHeader(req.headers['x-real-ip']);
  if (realIp) {
    return realIp;
  }

  // 4. X-Forwarded-For (standard proxy header)
  const forwardedFor = req.headers['x-forwarded-for'];
  if (forwardedFor && typeof forwardedFor === 'string') {
    // X-Forwarded-For can contain multiple IPs: client, proxy1, proxy2, ...
    // The leftmost (first) IP is the original client
    const ips = forwardedFor.split(',').map(ip => ip.trim());
    // Filter out private/local IPs to get the real client IP
    const publicIp = ips.find(ip => !isPrivateIp(ip));
    if (publicIp) return publicIp;
    // Deliberately NO fallback to ips[0] — if the only entries are private,
    // the header is untrusted (could be fully spoofed).
  }

  // 5. Fastly CDN header
  const fastlyClientIp = safeHeader(req.headers['fastly-client-ip']);
  if (fastlyClientIp) {
    return fastlyClientIp;
  }
  
  // 6. Fall back to req.ip (Express's IP detection)
  if (req.ip && req.ip !== '::1' && req.ip !== '127.0.0.1') {
    return req.ip;
  }
  
  // 7. Last resort - socket address
  const remoteAddress = req.connection?.remoteAddress || req.socket?.remoteAddress;
  if (remoteAddress && remoteAddress !== '::1' && remoteAddress !== '127.0.0.1') {
    return remoteAddress;
  }
  
  return 'unknown';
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
          blockedUntil: blockStatus.blockedUntil
        }
      });
      
      // Return 403 Forbidden
      return res.status(403).json({
        message: 'Access denied',
        reason: blockStatus.reason,
        blockedUntil: blockStatus.blockedUntil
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
export const attackDetectionMiddleware = async (req: Request, res: Response, next: NextFunction) => {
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
        method: req.method
      },
      cookies: req.headers.cookie,
      userAgent: req.headers['user-agent'] as string
    };
    
    // Detect potential attacks
    const detection = await attackDetector.detectAttack(requestData);
    
    if (detection.detected) {
      // Process detected attack
      await attackDetector.processDetectedAttack(detection, {
        ipAddress: clientIp,
        userId: (req as any).user?.id,
        userAgent: req.headers['user-agent'] as string,
        requestMethod: req.method,
        requestPath: req.path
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
          attackPattern: detection.patterns.map(p => p.name).join(', '),
          threatScore: detection.totalThreatScore,
          metadata: {
            detectedPatterns: detection.patterns,
            action: 'blocked'
          }
        });
        
        return res.status(403).json({
          message: 'Request blocked due to suspicious activity',
          code: 'ATTACK_DETECTED'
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
export const securityLoggingMiddleware = async (req: Request, res: Response, next: NextFunction) => {
  const startTime = Date.now();
  const clientIp = getClientIp(req);
  
  // Log response after it's sent
  const originalSend = res.send;
  res.send = function(data) {
    res.send = originalSend;
    
    const responseTime = Date.now() - startTime;
    
    // Log suspicious status codes (skip expected auth check 401s and static asset 404s)
    if (res.statusCode >= 400) {
      // Skip 401 on auth check endpoints — this is normal "not logged in" behavior
      if (res.statusCode === 401 && AUTH_CHECK_PATHS.includes(req.path)) {
        return originalSend.call(this, data);
      }
      
      // Skip 404 on static assets — missing images/files are not security events
      if (res.statusCode === 404 && isStaticAssetPath(req.path)) {
        return originalSend.call(this, data);
      }
      
      const severity = res.statusCode >= 500 ? 'error' : 'warning';
      
      securityLogger.log({
        eventType: res.statusCode === 401 ? 'unauthorized_access' : 
                  res.statusCode === 403 ? 'forbidden_access' : 
                  res.statusCode === 429 ? 'rate_limit' : 
                  'malformed_request',
        severity,
        ipAddress: clientIp,
        userAgent: req.headers['user-agent'] as string,
        requestMethod: req.method,
        requestPath: req.path,
        responseStatus: res.statusCode,
        metadata: {
          responseTime,
          userId: (req as any).user?.id
        }
      }).catch(console.error);
    }
    
    return originalSend.call(this, data);
  };
  
  next();
};

// Rate limiting violation handler
export const handleRateLimitViolation = async (req: Request) => {
  const clientIp = getClientIp(req);
  
  // Record violation
  await ipBlockService.recordViolation(
    clientIp,
    'rate_limit_exceeded',
    'medium',
    {
      path: req.path,
      method: req.method
    }
  );
  
  // Log rate limit violation
  await securityLogger.logRateLimit({
    ipAddress: clientIp,
    userAgent: req.headers['user-agent'] as string,
    requestMethod: req.method,
    requestPath: req.path,
    metadata: {
      userId: (req as any).user?.id
    }
  });
};

// Authentication failure handler
export const handleAuthFailure = async (
  req: Request,
  reason: string = 'Invalid credentials'
) => {
  const clientIp = getClientIp(req);
  
  // Record violation
  await ipBlockService.recordViolation(
    clientIp,
    'authentication_failure',
    'low',
    {
      reason,
      username: req.body?.username
    }
  );
  
  // Log authentication failure
  await securityLogger.logLoginFailure({
    ipAddress: clientIp,
    userAgent: req.headers['user-agent'] as string,
    requestMethod: req.method,
    requestPath: req.path,
    errorMessage: reason,
    metadata: {
      username: req.body?.username
    }
  });
};

// Authentication success handler
export const handleAuthSuccess = async (
  req: Request,
  userId: string
) => {
  const clientIp = getClientIp(req);
  
  // Log successful authentication
  await securityLogger.logLoginSuccess({
    ipAddress: clientIp,
    userId,
    userAgent: req.headers['user-agent'] as string,
    requestMethod: req.method,
    requestPath: req.path
  });
};

// Suspicious activity reporter
export const reportSuspiciousActivity = async (
  req: Request,
  reason: string,
  severity: 'low' | 'medium' | 'high' | 'critical' = 'medium'
) => {
  const clientIp = getClientIp(req);
  
  // Record violation based on severity
  await ipBlockService.recordViolation(
    clientIp,
    'suspicious_activity',
    severity,
    { reason }
  );
  
  // Log suspicious activity
  await securityLogger.logSuspiciousActivity({
    ipAddress: clientIp,
    userId: (req as any).user?.id,
    userAgent: req.headers['user-agent'] as string,
    requestMethod: req.method,
    requestPath: req.path,
    reason
  });
};

// Create comprehensive security middleware stack
export const createSecurityMiddlewareStack = () => {
  return [
    ipBlockingMiddleware,
    attackDetectionMiddleware,
    securityLoggingMiddleware
  ];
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