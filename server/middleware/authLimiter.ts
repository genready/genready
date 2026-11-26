import rateLimit from 'express-rate-limit';

/**
 * Stricter rate limit for the login, register and password reset routes.
 * Its own module, not server/index.ts: importing server/index.ts starts the
 * app, and server/auth.ts (which route tests import) needs this limiter.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.NODE_ENV === 'production' ? 20 : 50, // 20 auth attempts per 15 min (login/register only)
  message: 'Too many authentication attempts, please try again later.',
  skipSuccessfulRequests: true,
  validate: { trustProxy: false },
});
