import type { Request, Response, NextFunction } from 'express';
import { validateApiKey, type ValidatedApiKey } from '../services/apiKeyService';
import { validateAccessToken, touchToken } from '../services/oauth/tokens';
import { mcpResourceUri } from '../routes/oauth';
import { storage } from '../storage';
import type { User } from '@shared/schemas/auth';
import { getClientIp } from './securityMiddleware';
import { getClientIpKey } from '../utils/clientIpKey';
import { apiError, generateRequestId, API_ERROR_CODES } from '../utils/apiResponse';
import { db } from '../db';
import { ipBlocks } from '@shared/schemas/security';
import { eq, sql } from 'drizzle-orm';
import { attachAccount, startMembershipRead } from '../ee/account';

// ── Brute-force protection ──────────────────────────────────────────────────
// Hybrid: in-memory cache for fast lookups, backed by ipBlocks table for
// persistence across restarts and multi-instance deployments.

interface FailedAttempt {
  count: number;
  blockedUntil: number | null;
  lastAttempt: number;
}

const failedAttempts = new Map<string, FailedAttempt>();
const MAX_FAILURES = 5;
const BLOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const STALE_ENTRY_MS = 15 * 60 * 1000;

// Clean up old in-memory entries every 5 minutes
const failedAttemptsCleanupInterval = setInterval(
  () => {
    const now = Date.now();
    failedAttempts.forEach((attempt, ip) => {
      if (attempt.blockedUntil && attempt.blockedUntil < now) {
        failedAttempts.delete(ip);
        return;
      }
      if (!attempt.blockedUntil && now - attempt.lastAttempt > STALE_ENTRY_MS) {
        failedAttempts.delete(ip);
      }
    });
  },
  5 * 60 * 1000,
);
failedAttemptsCleanupInterval.unref();

/** Record a failed auth attempt in memory and persist to DB. */
function recordFailure(ip: string): void {
  const existing = failedAttempts.get(ip);
  const count = (existing?.count ?? 0) + 1;
  const now = Date.now();
  const blocked = count >= MAX_FAILURES;

  failedAttempts.set(ip, {
    count,
    blockedUntil: blocked ? now + BLOCK_DURATION_MS : null,
    lastAttempt: now,
  });

  // Persist to DB (fire-and-forget)
  const blockedUntilDate = blocked ? new Date(now + BLOCK_DURATION_MS) : null;
  // ip_blocks also holds the admin's site-wide bans: never lower a block
  // another control set, and keep a permanent (NULL until) ban permanent.
  db.execute(
    sql`
    INSERT INTO ip_blocks (ip_address, violation_count, is_blocked, blocked_until, blocked_reason, last_violation_at, first_violation_at)
    VALUES (${ip}, ${count}, ${blocked}, ${blockedUntilDate}, ${blocked ? 'API key brute force' : null}, NOW(), NOW())
    ON CONFLICT (ip_address) DO UPDATE SET
      violation_count = ip_blocks.violation_count + 1,
      is_blocked = ip_blocks.is_blocked OR ${blocked},
      blocked_until = CASE WHEN ip_blocks.is_blocked AND ip_blocks.blocked_until IS NULL THEN NULL
        ELSE GREATEST(${blockedUntilDate}::timestamptz, ip_blocks.blocked_until) END,
      blocked_reason = CASE WHEN ip_blocks.is_blocked THEN ip_blocks.blocked_reason
        ELSE COALESCE(${blocked ? 'API key brute force' : null}, ip_blocks.blocked_reason) END,
      blocked_at = ${blocked ? sql`NOW()` : sql`ip_blocks.blocked_at`},
      last_violation_at = NOW(),
      updated_at = NOW()
  `,
  ).catch((err) => console.error('Failed to persist brute-force record:', err));
}

/** Check if an IP is blocked. Checks memory first, falls back to DB on miss. */
async function isBlocked(ip: string): Promise<{ blocked: boolean; retryAfterSec: number }> {
  // Fast path: check in-memory cache
  const cached = failedAttempts.get(ip);
  if (cached?.blockedUntil) {
    if (Date.now() > cached.blockedUntil) {
      failedAttempts.delete(ip);
      return { blocked: false, retryAfterSec: 0 };
    }
    return {
      blocked: true,
      retryAfterSec: Math.ceil((cached.blockedUntil - Date.now()) / 1000),
    };
  }

  // Slow path: check DB (handles restarts and other instances)
  try {
    const [row] = await db
      .select({ blockedUntil: ipBlocks.blockedUntil, isBlocked: ipBlocks.isBlocked })
      .from(ipBlocks)
      .where(eq(ipBlocks.ipAddress, ip))
      .limit(1);

    if (row?.isBlocked && row.blockedUntil && new Date() < row.blockedUntil) {
      // Hydrate in-memory cache from DB
      const blockedUntilMs = row.blockedUntil.getTime();
      failedAttempts.set(ip, {
        count: MAX_FAILURES,
        blockedUntil: blockedUntilMs,
        lastAttempt: Date.now(),
      });
      return {
        blocked: true,
        retryAfterSec: Math.ceil((blockedUntilMs - Date.now()) / 1000),
      };
    }
  } catch {
    // DB unavailable — fall through to allow request (fail open)
  }

  return { blocked: false, retryAfterSec: 0 };
}

/** Clear failures on successful auth. */
function clearFailures(ip: string): void {
  if (!failedAttempts.has(ip)) return;
  failedAttempts.delete(ip);

  // Clear in DB (fire-and-forget). ip_blocks also holds the admin's
  // site-wide bans: clear only this lockout's own block (audit run-3).
  db.execute(
    sql`UPDATE ip_blocks SET violation_count = 0, is_blocked = false, blocked_until = NULL, updated_at = NOW()
      WHERE ip_address = ${ip} AND (is_blocked = false OR blocked_reason = 'API key brute force')`,
  ).catch(() => {});
}

// ── Express types ───────────────────────────────────────────────────────────

export interface ApiKeyAuthenticatedRequest extends Request {
  user?: User;
  apiKey?: ValidatedApiKey;
}

/**
 * Resolve an OAuth access token to the same shape an API key produces.
 *
 * The token is only accepted if it was issued for this MCP server: the
 * audience check is what stops a token minted elsewhere being replayed here.
 * A failure returns null rather than throwing, so the caller answers 401
 * without leaking which part failed.
 */
async function authenticateOAuthToken(
  token: string,
): Promise<{ user: User; asApiKey: ValidatedApiKey } | null> {
  const checked = await validateAccessToken(token, mcpResourceUri());
  if (!checked.ok) return null;

  const user = await storage.getUser(checked.token.userId);
  if (!user) return null;

  // Recording use is useful and never worth failing a request over.
  void touchToken(checked.token.id, checked.token.domainId);

  return {
    user,
    asApiKey: {
      id: checked.token.id,
      userId: checked.token.userId,
      scopes: checked.scopes,
      name: `OAuth: ${checked.token.clientId}`,
      domainId: checked.token.domainId ?? null,
      kind: 'oauth' as const,
    },
  };
}

/**
 * Middleware that authenticates requests using API key Bearer tokens.
 * Checks Authorization: Bearer gr_live_xxx header.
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
      API_ERROR_CODES.UNAUTHORIZED,
      'Missing or invalid Authorization header. Expected: Bearer <api_key>',
    );
  }

  const key = authHeader.slice(7); // Remove "Bearer "

  // Two kinds of credential arrive here. An API key is pasted by a person and
  // carries our prefix; an OAuth access token was issued to an application the
  // account holder connected, and is opaque. Both end up as a user plus a set
  // of scopes, so everything downstream stays identical.
  if (!key.startsWith('gr_live_')) {
    const oauth = await authenticateOAuthToken(key);
    if (!oauth) {
      return apiError(
        res,
        401,
        API_ERROR_CODES.UNAUTHORIZED,
        'Invalid credential. Send an API key, or an access token from the OAuth flow.',
      );
    }
    req.apiKey = oauth.asApiKey;
    req.user = oauth.user;
    // This branch has no catch of its own: a failed read must answer, not call next().
    try {
      if (!(await attachAccount(req, res, 'api'))) return;
    } catch (err) {
      console.error('API key auth error:', err);
      return apiError(res, 500, API_ERROR_CODES.INTERNAL_ERROR, 'Authentication failed');
    }
    return next();
  }

  const ip = getClientIp(req);
  // getClientIp returns 'unknown' for loopback. The hosted MCP server calls
  // this API over loopback for every user, after it has already checked the
  // credential at /mcp against the real client IP. Counting failures under
  // the shared 'unknown' bucket would let one user lock out every API-key MCP
  // user (security audit run-2), so the lockout applies to real client IPs
  // only. ipBlockService exempts 'unknown' for the same reason.
  const lockoutApplies = ip !== 'unknown';
  // Failures count per IPv6 /64, so one host cannot rotate addresses.
  const lockKey = getClientIpKey(req);

  // Check brute-force block
  const blockStatus = lockoutApplies
    ? await isBlocked(lockKey)
    : { blocked: false, retryAfterSec: 0 };
  if (blockStatus.blocked) {
    res.setHeader('Retry-After', String(blockStatus.retryAfterSec));
    return apiError(
      res,
      429,
      API_ERROR_CODES.RATE_LIMITED,
      'Too many failed authentication attempts. Please try again later.',
    );
  }

  try {
    const validatedKey = await validateApiKey(key, ip);

    if (!validatedKey) {
      if (lockoutApplies) recordFailure(lockKey);
      return apiError(res, 401, API_ERROR_CODES.UNAUTHORIZED, 'Invalid or expired API key');
    }

    // Look up the user. The membership read runs in parallel, for the same id.
    const membership = startMembershipRead(validatedKey.userId);
    const user = await storage.getUser(validatedKey.userId);
    if (!user) {
      return apiError(res, 401, API_ERROR_CODES.UNAUTHORIZED, 'API key owner not found');
    }

    // Clear failures on success
    if (lockoutApplies) clearFailures(lockKey);

    // Attach to request
    req.user = user;
    req.apiKey = validatedKey;
    // A refusal is answered there. A failed read throws to the catch below (500).
    if (!(await attachAccount(req, res, 'api', membership))) return;
    next();
  } catch (err) {
    console.error('API key auth error:', err);
    return apiError(res, 500, API_ERROR_CODES.INTERNAL_ERROR, 'Authentication failed');
  }
}

/**
 * Middleware to check if the API key has a specific scope.
 */
export function requireScope(scope: string) {
  return (req: ApiKeyAuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.apiKey) {
      return apiError(res, 401, API_ERROR_CODES.UNAUTHORIZED, 'API key required');
    }

    if (!req.apiKey.scopes.includes(scope)) {
      return apiError(
        res,
        403,
        API_ERROR_CODES.FORBIDDEN,
        `API key does not have the required scope: ${scope}`,
      );
    }

    next();
  };
}
