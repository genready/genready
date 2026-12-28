import type { NextFunction, Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { secureCookies } from '../utils/ownAddress';
import { isPublicFile } from './publicFile';

/**
 * Gives each client a unique session ID cookie, and sets it on the request at once.
 * A public file gets none: a cookie would stop shared caches from keeping it.
 */
export function createSessionCookie() {
  const isProduction = process.env.NODE_ENV === 'production';
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isPublicFile(req.path)) return next();
    if (!req.cookies.sessionId) {
      const sessionId = randomBytes(32).toString('hex');
      res.cookie('sessionId', sessionId, {
        httpOnly: true,
        secure: secureCookies(),
        sameSite: isProduction ? ('strict' as const) : ('lax' as const),
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
        path: '/',
      });
      req.cookies.sessionId = sessionId;
    }
    next();
  };
}
