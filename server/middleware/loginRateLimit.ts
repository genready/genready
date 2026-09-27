/**
 * Brute-force limit for POST /api/auth/login.
 *
 * Only wrong credentials (401) count: 5 per IP per 15 minutes, and the 6th
 * attempt is refused even with the right password. Successful logins and
 * CAPTCHA/validation errors don't count; the broader authLimiter in
 * server/index.ts still caps those.
 *
 * Keyed on req.ip (the X-Forwarded-For hop Caddy sets, trust proxy = 1),
 * never on getClientIp(): that helper reads client-settable headers such as
 * cf-connecting-ip, so a new fake value per request would dodge the limit.
 *
 * In-memory store: production is a single PM2 fork process. A restart
 * clears the counters, which only ever hands out a few extra attempts.
 */
import type { Request } from 'express';
import rateLimit, { type RateLimitInfo, type RateLimitRequestHandler } from 'express-rate-limit';

export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;

export function loginLockoutMessage(resetTime: Date | undefined, now = Date.now()): string {
  const minutes = resetTime
    ? Math.max(1, Math.ceil((resetTime.getTime() - now) / 60_000))
    : LOGIN_FAILURE_WINDOW_MS / 60_000;
  return `Too many failed login attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

export function createLoginFailureLimiter(): RateLimitRequestHandler {
  return rateLimit({
    windowMs: LOGIN_FAILURE_WINDOW_MS,
    limit: LOGIN_FAILURE_LIMIT,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res, _next, options) => {
      const info = (req as Request & { rateLimit?: RateLimitInfo }).rateLimit;
      res.status(options.statusCode).json({ message: loginLockoutMessage(info?.resetTime) });
    },
  });
}
