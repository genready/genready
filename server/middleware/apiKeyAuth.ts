import type { Request, Response, NextFunction } from 'express';
import { validateApiKey, type ValidatedApiKey } from '../services/apiKeyService';
import { storage } from '../storage';
import type { User } from '@shared/schemas/auth';
import { getClientIp } from './securityMiddleware';
import { apiError, generateRequestId } from '../utils/apiResponse';

// Brute-force protection: track failed attempts per IP
interface FailedAttempt {
  count: number;
  blockedUntil: number | null;
  lastAttempt: number;
}

const failedAttempts = new Map<string, FailedAttempt>();
const MAX_FAILURES = 5;
const BLOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const STALE_ENTRY_MS = 15 * 60 * 1000; // 15 minutes — remove stale unblocked entries

// Clean up old entries every 5 minutes (covers both expired blocks and stale low-count entries)
const failedAttemptsCleanupInterval = setInterval(
  () => {
    const now = Date.now();
    failedAttempts.forEach((attempt, ip) => {
      // Remove expired blocks
      if (attempt.blockedUntil && attempt.blockedUntil < now) {
        failedAttempts.delete(ip);
        return;
      }
      // Remove stale entries that never reached the block threshold
      if (!attempt.blockedUntil && now - attempt.lastAttempt > STALE_ENTRY_MS) {
        failedAttempts.delete(ip);
      }
    });
  },
  5 * 60 * 1000,
);

// Allow graceful shutdown without the interval keeping the process alive
failedAttemptsCleanupInterval.unref();

function recordFailure(ip: string): void {
  const existing = failedAttempts.get(ip);
  const count = (existing?.count ?? 0) + 1;
  const now = Date.now();

  if (count >= MAX_FAILURES) {
    failedAttempts.set(ip, {
      count,
      blockedUntil: now + BLOCK_DURATION_MS,
      lastAttempt: now,
    });
  } else {
    failedAttempts.set(ip, { count, blockedUntil: null, lastAttempt: now });
  }
}

function isBlocked(ip: string): boolean {
  const attempt = failedAttempts.get(ip);
  if (!attempt?.blockedUntil) return false;
  if (Date.now() > attempt.blockedUntil) {
    failedAttempts.delete(ip);
    return false;
  }
  return true;
}

function clearFailures(ip: string): void {
  failedAttempts.delete(ip);
}

// Extend Express Request to carry API key info
export interface ApiKeyAuthenticatedRequest extends Request {
  user?: User;
  apiKey?: ValidatedApiKey;
}

/**
 * Middleware that authenticates requests using API key Bearer tokens.
 * Checks Authorization: Bearer gr_live_xxx or gr_test_xxx header.
 */
export async function apiKeyAuth(
  req: ApiKeyAuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  const authHeader = req.headers.authorization;

  // Ensure envelope-style errors have a request ID
  if (!(res as any).__requestId) {
    const requestId = generateRequestId();
    (res as any).__requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return apiError(
      res,
      401,
      'UNAUTHORIZED',
      'Missing or invalid Authorization header. Expected: Bearer <api_key>',
    );
  }

  const key = authHeader.slice(7); // Remove "Bearer "

  // Only process keys with our prefix
  if (!key.startsWith('gr_live_') && !key.startsWith('gr_test_')) {
    return apiError(res, 401, 'UNAUTHORIZED', 'Invalid API key format');
  }

  const ip = getClientIp(req);

  // Check brute-force block
  if (isBlocked(ip)) {
    const attempt = failedAttempts.get(ip);
    const retryAfterSec = attempt?.blockedUntil
      ? Math.ceil((attempt.blockedUntil - Date.now()) / 1000)
      : 900;
    res.setHeader('Retry-After', String(retryAfterSec));
    return apiError(
      res,
      429,
      'TOO_MANY_REQUESTS',
      'Too many failed authentication attempts. Please try again later.',
    );
  }

  try {
    const validatedKey = await validateApiKey(key, ip);

    if (!validatedKey) {
      recordFailure(ip);
      return apiError(res, 401, 'UNAUTHORIZED', 'Invalid or expired API key');
    }

    // Look up the user
    const user = await storage.getUser(validatedKey.userId);
    if (!user) {
      return apiError(res, 401, 'UNAUTHORIZED', 'API key owner not found');
    }

    // Clear failures on success
    clearFailures(ip);

    // Attach to request
    req.user = user;
    req.apiKey = validatedKey;
    next();
  } catch (err) {
    console.error('API key auth error:', err);
    return apiError(res, 500, 'INTERNAL_ERROR', 'Authentication failed');
  }
}

/**
 * Middleware to check if the API key has a specific scope.
 */
export function requireScope(scope: string) {
  return (req: ApiKeyAuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.apiKey) {
      return apiError(res, 401, 'UNAUTHORIZED', 'API key required');
    }

    if (!req.apiKey.scopes.includes(scope)) {
      return apiError(res, 403, 'FORBIDDEN', `API key does not have the required scope: ${scope}`);
    }

    next();
  };
}
