import type { Request } from 'express';
import rateLimit from 'express-rate-limit';

/** Loopback addresses are never limited: internal traffic, prerender, health checks. */
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/** Small checks for the sign-in and the health of the app. */
const FREE_PATHS = new Set(['/api/auth/user', '/api/logo', '/health', '/api/health']);

const isAssetRead = ({ method, originalUrl }: Request): boolean =>
  (method === 'GET' || method === 'HEAD') && originalUrl.startsWith('/assets/');

/**
 * One page view loads about 50 files of the build, so they do not count. The
 * limiter runs a second time behind them, under '/assets', and counts there
 * the reads that found no file and go on to the app.
 */
function isFree(req: Request): boolean {
  const isBehindTheFiles = req.baseUrl !== '';
  if (isAssetRead(req) !== isBehindTheFiles) return true;
  if (!isBehindTheFiles && FREE_PATHS.has(req.path)) return true;
  return LOOPBACK_IPS.has(req.ip ?? '');
}

/** The limit for all requests of one address in 15 minutes. */
export function createGeneralLimiter(max: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    skip: isFree,
    message: 'Too many requests from this IP, please try again later.',
    standardHeaders: true,
    legacyHeaders: false,
    // Validate that we're getting real IPs from the proxy
    validate: { trustProxy: false },
  });
}
