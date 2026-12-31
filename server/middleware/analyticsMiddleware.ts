import { type NextFunction, type Response } from 'express';
import type { AuthenticatedRequest } from '../auth';
import { getClientIp } from './securityMiddleware';
import { trackEvent } from '../services/analyticsService';
import { requestSignals } from '../services/traffic';
import { recordedAddress } from '@shared/pageAddress';
import { redactSecretPath } from '@shared/redactSecretPath';
import { isPublicFile } from './publicFile';

const STATIC_EXTENSIONS =
  /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|mjs|woff|woff2|ttf|eot|map|txt|xml|webmanifest)$/i;

function shouldSkipPath(path: string): boolean {
  if (!path.startsWith('/api/')) return true;
  if (path === '/api/events') return true;
  // The request record keeps the address of the caller. A public file is no visit.
  if (isPublicFile(path)) return true;
  if (path === '/health' || path === '/_health' || path === '/api/health') return true;
  if (STATIC_EXTENSIONS.test(path)) return true;
  if (
    path.startsWith('/assets/') ||
    path.startsWith('/uploads/') ||
    path.startsWith('/attached_assets/')
  ) {
    return true;
  }
  return false;
}

export function analyticsRequestMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  // Read now: inside a mounted router, req.path loses the first part.
  const path = req.path;
  if (shouldSkipPath(path)) {
    return next();
  }

  const startedAt = Date.now();

  res.on('finish', () => {
    // page_view and scan_started count a visitor. Of their requests only the
    // refused and the failed ones say something new.
    if (!req.account && res.statusCode < 400) return;
    const responseTimeMs = Date.now() - startedAt;
    const userAgent = req.headers['user-agent'];
    // A page address can hold a token.
    const referer = recordedAddress(req.headers.referer ?? '', req.headers.host ?? '');

    // The x-session-id header some requests carry identifies anonymous report
    // ownership. It is deliberately not recorded here: analytics must not use a
    // browser-stored identifier (see services/analyticsPrivacy.ts).
    trackEvent({
      userId: req.account?.actorId,
      eventType: 'api_request',
      eventData: {
        method: req.method,
        // The token of an invite link is in the path.
        path: redactSecretPath(path),
        statusCode: res.statusCode,
        responseTimeMs,
        referer: redactSecretPath(referer) || undefined,
      },
      ipAddress: getClientIp(req),
      userAgent: Array.isArray(userAgent) ? userAgent[0] : userAgent,
      signals: requestSignals(req),
    }).catch(() => {});
  });

  next();
}
