import { type NextFunction, type Response } from 'express';
import type { AuthenticatedRequest } from '../auth';
import { getClientIp } from './securityMiddleware';
import { trackEvent } from '../services/analyticsService';

const STATIC_EXTENSIONS = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|mjs|woff|woff2|ttf|eot|map|txt|xml|webmanifest)$/i;

function shouldSkipPath(path: string): boolean {
  if (!path.startsWith('/api/')) return true;
  if (path === '/api/events') return true;
  if (path === '/health' || path === '/_health' || path === '/api/health') return true;
  if (STATIC_EXTENSIONS.test(path)) return true;
  if (path.startsWith('/assets/') || path.startsWith('/uploads/') || path.startsWith('/attached_assets/')) {
    return true;
  }
  return false;
}

export function analyticsRequestMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (shouldSkipPath(req.path)) {
    return next();
  }

  const startedAt = Date.now();

  res.on('finish', () => {
    const responseTimeMs = Date.now() - startedAt;
    const userAgent = req.headers['user-agent'];
    const referer = req.headers.referer;
    const sessionHeader = req.headers['x-session-id'];

    trackEvent({
      userId: req.user?.id,
      sessionId: Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader,
      eventType: 'api_request',
      eventData: {
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        responseTimeMs,
        referer: Array.isArray(referer) ? referer[0] : referer,
      },
      ipAddress: getClientIp(req),
      userAgent: Array.isArray(userAgent) ? userAgent[0] : userAgent,
    }).catch(() => {});
  });

  next();
}
