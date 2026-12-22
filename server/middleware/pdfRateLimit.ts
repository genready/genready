/**
 * Shared rate limit for PDF export renders.
 *
 * Headless-Chromium renders are CPU-heavy (~5-10s each), so both PDF export
 * routes (report and site analysis) share ONE budget per user - otherwise a
 * caller could get double the renders by alternating routes. Cache hits are
 * cheap but count anyway; 10/h is far above legitimate use.
 */
import rateLimit from 'express-rate-limit';
import { type AuthenticatedRequest } from '../auth';
import { getClientIpKey } from '../utils/clientIpKey';

export const pdfExportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  keyGenerator: (req) => (req as AuthenticatedRequest).account?.actorId ?? getClientIpKey(req),
  message: { message: 'PDF export limit reached (10 per hour). Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  validate: { trustProxy: false, keyGeneratorIpFallback: false },
});
