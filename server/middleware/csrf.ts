import type { Request, Response, NextFunction } from 'express';
import * as csrfCsrfPkg from 'csrf-csrf';
const { doubleCsrf } = csrfCsrfPkg;
import { securityConfig } from '../security-config';
import { randomBytes } from 'crypto';
import { CSRF_ERROR_CODE, CSRF_ERROR_MESSAGE } from '@shared/csrf';
import { secureCookies } from '../utils/ownAddress';
import { isPublicFile } from './publicFile';

// Kept as its own module (no server/index.ts import) so it can be unit and
// route-tested without booting the whole app - importing server/index.ts
// runs its top-level `app.listen()`, which collides with the PM2 process
// already on :5000 and would take down the live production server.

const isProduction = process.env.NODE_ENV === 'production';

// CSRF Protection configuration - Enhanced for production
export const csrfProtection = doubleCsrf({
  getSecret: () => securityConfig.csrfSecret,
  getSessionIdentifier: (req: any) => {
    // Use the unique session identifier from the cookie
    // This ensures CSRF tokens are bound to specific sessions
    //
    // Note: the sessionId middleware registered in server/index.ts (search
    // for "Session identifier middleware") runs on every request before
    // this and always sets req.cookies.sessionId - either from an existing
    // cookie or by synthesizing one in-memory for a brand-new client. So
    // the branch below should be unreachable in normal operation; it's
    // defense-in-depth only, kept lenient (rather than throwing) so a
    // future reordering of middleware fails safe instead of 500ing every
    // request for real users.
    if (!req.cookies?.sessionId) {
      // In production, be more lenient to avoid blocking legitimate users
      if (process.env.NODE_ENV === 'production') {
        // Generate a new session ID if missing
        const sessionId = randomBytes(32).toString('hex');
        return sessionId;
      }
      throw new Error('Session identifier not found');
    }
    return req.cookies.sessionId;
  },
  cookieName: 'x-csrf-token',
  cookieOptions: {
    sameSite: isProduction ? 'strict' : 'lax',
    secure: secureCookies(),
    httpOnly: true,
    path: '/',
  },
  size: 32,
  ignoredMethods: ['GET', 'HEAD', 'OPTIONS'],
  getCsrfTokenFromRequest: (req: any) => {
    // Try to get token from multiple sources
    return req.headers['x-csrf-token'] || req.body?._csrf || req.query?._csrf;
  },
});

// Paths exempt from CSRF enforcement. CSRF is a cookie-auth problem, so
// routes that authenticate via something other than the ambient session
// cookie (API key, HMAC-signed webhook body, MCP bearer token) don't need
// this protection and often can't provide the token anyway.
//
// IMPORTANT: '/api/webhooks/' and '/api/keys/' (webhook + API key
// management) used to be listed here too, but those routes authenticate
// with authenticateToken (the session cookie) for state-changing actions
// (create/rotate/delete). Exempting them from CSRF meant a cross-site page
// could, e.g., silently register a new webhook pointed at an attacker's
// server, or revoke/rotate a victim's API key, just by getting a logged-in
// victim's browser to submit a cross-site form/fetch. They need the same
// CSRF protection as any other cookie-authenticated route.
const CSRF_SKIP_PATHS = [
  '/auth/google/',
  '/api/webhook/', // Inbound webhook receivers (server-to-server, can't provide CSRF tokens)
  '/api/polar/webhooks', // Polar webhook (server-to-server, signature-verified)
  '/api/v1/', // External API uses API key auth, not CSRF
  '/mcp/', // MCP endpoints use their own bearer-token auth
  // Den -> GenReady publishing. Server-to-server with a Bearer INTERNAL_API_KEY
  // and no cookie, so it cannot carry a token. Exempt this exact route only:
  // the rest of /api/cms/articles is cookie-authenticated and stays protected.
  '/api/cms/articles/publish-from-den',
  // The OAuth token endpoint is called server-to-server by the client, with
  // no cookie and no way to carry a token. It is authenticated by the
  // authorization code and its PKCE verifier instead. POST /oauth/authorize is
  // deliberately NOT here: that one is a cookie-authenticated form submission
  // and needs the same protection as any other.
  '/oauth/token',
  // Server-to-server like /oauth/token: no cookie, and it only ends a grant
  // the caller holds a token for.
  '/oauth/revoke',
  // Mail clients post RFC 8058 one-click with no cookie or token; the HMAC in
  // the URL is the protection.
  '/api/email/regression-alerts/unsubscribe',
  '/api/health', // Health checks
  '/api/status', // Status checks
  '/api/events', // Fire-and-forget analytics beacon: a forged event gains an
  // attacker no state, and it fires on every page view, so a token
  // round-trip would sit on a hot path for no security benefit.
  '/api/client-errors', // Error beacon: it may fire from a page whose state
  // is already broken, so it cannot rely on a token, and a forged report
  // stores one capped, scrubbed row and changes nothing else.
];

/**
 * Pure prefix check backing csrfMiddleware's exemption list. Split out so it
 * can be unit-tested without spinning up an Express request.
 */
export function shouldSkipCsrf(path: string): boolean {
  // A public file has no session cookie, so there is no token to check.
  if (isPublicFile(path)) return true;
  return CSRF_SKIP_PATHS.some((skipPath) => {
    // Match the mount point itself as well as everything under it. A plain
    // startsWith('/mcp/') misses a bare POST /mcp - which is exactly how
    // server/routes.ts mounts the MCP router, and MCP clients authenticate
    // with a bearer token and cannot supply a CSRF token, so missing it
    // would 403 every agent call.
    //
    // Comparing at the segment boundary rather than on the raw string also
    // stops '/api/polar/webhooksX' matching '/api/polar/webhooks'.
    const base = skipPath.endsWith('/') ? skipPath.slice(0, -1) : skipPath;
    return path === base || path.startsWith(`${base}/`);
  });
}

// Applied globally in server/index.ts. Do not mount this per-route -
// server/auth.ts used to do that on five routes and nothing else, which is
// what made every other mutating route unprotected.
export const csrfMiddleware = (req: Request, res: Response, next: NextFunction) => {
  if (shouldSkipCsrf(req.path)) {
    return next();
  }

  // Answer rejections here rather than forwarding the library's error to the
  // app error handler. The client retries once on a CSRF failure and has to
  // recognise it precisely; letting `csrf-csrf`'s default message text define
  // that contract would mean a library wording change silently disables the
  // retry, with a status-only route test and a mocked client test both still
  // green. csrf-csrf only ever calls next() or next(invalidCsrfTokenError)
  // (dist/index.cjs:145-149) and never responds itself, so intercepting here
  // is safe and owns the shape both sides agree on in shared/csrf.ts.
  csrfProtection.doubleCsrfProtection(req, res, (err?: unknown) => {
    if (err) {
      return res.status(403).json({ message: CSRF_ERROR_MESSAGE, code: CSRF_ERROR_CODE });
    }
    next();
  });
};
