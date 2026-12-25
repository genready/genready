/**
 * Google Search Console connection: connect, OAuth callback, list, disconnect.
 *
 *   GET    /api/search-console/connect            302 to Google's consent screen
 *   GET    /api/search-console/callback           302 back to the domains page
 *   GET    /api/search-console/connections        the user's connections
 *   DELETE /api/search-console/connections/:id    disconnect one
 *   GET    /api/domains/:id/search-console/summary    the 28-day view of one domain
 *   GET    /api/domains/:id/search-console/daily      daily series and fix markers (paid)
 *   GET    /api/domains/:id/search-console/fixes/:findingId   before/after of one fix (paid)
 *
 * The state cookie carries `state.mac`, where mac is an HMAC of the state and
 * the user id: a callback finished under another signed-in user (a shared
 * browser) is refused and stores nothing.
 *
 * Every route answers 404 when Search Console is not configured (self-host)
 * or switched off (SEARCH_CONSOLE_ENABLED is not "1", code
 * SEARCH_CONSOLE_DISABLED), checked before auth so the feature does not show
 * to anyone. The OAuth
 * state lives in a short-lived cookie of the browser that started, the same
 * pattern as Google sign-in in server/auth.ts, so a callback link from
 * anyone else is refused. No token and no Google error text ever goes into
 * a redirect URL or a log line.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { requireOwner } from '../ee/account';
import { apiError, apiRateLimited, API_ERROR_CODES } from '../utils/apiResponse';
import { publicAppUrl } from '../utils/publicAppUrl';
import { secureCookies } from '../utils/ownAddress';
import { pricingHint } from '../utils/pricingHint';
import { trackEvent } from '../services/analyticsService';
import {
  GoogleApiError,
  WEBMASTERS_READONLY_SCOPE,
  buildAuthUrl,
  exchangeCode,
  revokeToken,
  searchConsoleState,
} from '../services/searchConsole/googleClient';
import {
  ConnectionNotFoundError,
  disconnect,
  hasActiveGrant,
  listConnections,
  refreshProperties,
  saveConnection,
} from '../services/searchConsole/connections';
import { DomainNotFoundError, getSummary, summaryRange } from '../services/searchConsole/liveData';
import {
  FindingNotFoundError,
  assertDomainOwned,
  getDailyHistory,
  getFixImpact,
  wholePropertyNote,
  type FixImpact,
} from '../services/searchConsole/history';
import { hasFeature } from '@shared/plans';
import { loadNewHistory } from '../jobs/searchConsoleSync';

const router = Router();

const BASE = '/api/search-console';
const SUMMARY_PATH = '/api/domains/:id/search-console/summary';
const DAILY_PATH = '/api/domains/:id/search-console/daily';
const FIX_PATH = '/api/domains/:id/search-console/fixes/:findingId';
const DOMAINS_PAGE = '/dashboard/domains';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same options as GOOGLE_STATE_COOKIE_OPTIONS in server/auth.ts. The path
// covers /connect and /callback.
const STATE_COOKIE = 'gsc_state';
const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: secureCookies(),
  sameSite: 'lax' as const,
  path: BASE,
};
const STATE_MAX_AGE_MS = 10 * 60 * 1000;

type FailReason = 'state' | 'scope' | 'denied' | 'exchange' | 'sync';

/** Keyed on the user, so it runs after authenticateToken. */
const oauthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => req.account!.actorId,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (req, res) =>
    apiRateLimited(req, res, 'Too many Search Console connection attempts. Try again later.', 900),
});

/**
 * The data routes (connections, summary, daily, fix): keyed on the user, so
 * it runs after authenticateToken. A dashboard load makes a handful of
 * requests, so 120 in 15 minutes is far above normal use.
 */
const dataLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  keyGenerator: (req) => req.account!.actorId,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (req, res) =>
    apiRateLimited(req, res, 'Too many Search Console requests. Try again later.', 900),
});

function redirectUri(): string {
  return `${publicAppUrl()}${BASE}/callback`;
}

function stateMac(state: string, userId: string): string {
  // The token key is set whenever these routes run (notConfiguredGuard).
  const key = process.env.SEARCH_CONSOLE_TOKEN_KEY ?? '';
  return createHmac('sha256', key).update(`gsc-oauth-state:${state}:${userId}`).digest('base64url');
}

/** The gsc_state cookie value: the state bound to the user who started. Exported for tests. */
export function stateCookieValue(state: string, userId: string): string {
  return `${state}.${stateMac(state, userId)}`;
}

function safeEqual(x: string, y: string): boolean {
  const a = Buffer.from(x);
  const b = Buffer.from(y);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Timing-safe, as googleStateMatches in server/auth.ts. The query state must
 * equal the cookie's state, and the cookie's mac must be the one for the
 * user who is signed in now.
 */
function stateMatches(fromQuery: unknown, fromCookie: unknown, userId: string): boolean {
  if (typeof fromQuery !== 'string' || typeof fromCookie !== 'string' || !fromCookie) return false;
  const dot = fromCookie.lastIndexOf('.');
  if (dot <= 0) return false;
  const state = fromCookie.slice(0, dot);
  const mac = fromCookie.slice(dot + 1);
  return safeEqual(fromQuery, state) && safeEqual(mac, stateMac(state, userId));
}

function fail(res: Response, reason?: FailReason): void {
  const params = new URLSearchParams({ gsc: 'error', ...(reason ? { reason } : {}) });
  res.redirect(`${DOMAINS_PAGE}?${params.toString()}`);
}

function hasSearchConsoleScope(scope: string | undefined): boolean {
  return (scope ?? '').split(/\s+/).includes(WEBMASTERS_READONLY_SCOPE);
}

/** Error class and Google status only. A message could echo request data. */
function errorLabel(err: unknown): string {
  return err instanceof GoogleApiError ? `GoogleApiError ${err.status}` : (err as Error)?.name;
}

/** The 404 code when Search Console is configured but SEARCH_CONSOLE_ENABLED is not "1". */
export const SEARCH_CONSOLE_DISABLED = 'SEARCH_CONSOLE_DISABLED';

function notConfiguredGuard(_req: Request, res: Response, next: NextFunction) {
  const state = searchConsoleState();
  if (state === 'enabled') return next();
  if (state === 'disabled') {
    // The client hides every Search Console panel on this code.
    return apiError(res, 404, SEARCH_CONSOLE_DISABLED, 'Search Console is turned off.');
  }
  return apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'There is no API endpoint at this path.');
}

router.use(BASE, notConfiguredGuard);

router.get(
  `${BASE}/connect`,
  authenticateToken as never,
  requireOwner,
  oauthLimiter,
  (req: AuthenticatedRequest, res: Response) => {
    const state = randomBytes(32).toString('base64url');
    res.cookie(STATE_COOKIE, stateCookieValue(state, req.account!.actorId), {
      ...STATE_COOKIE_OPTIONS,
      maxAge: STATE_MAX_AGE_MS,
    });
    res.redirect(buildAuthUrl(state, redirectUri()));
  },
);

/** Read the state cookie once and clear it, whatever happens next (also a 401). */
function takeStateCookie(req: Request, res: Response, next: NextFunction): void {
  res.locals.gscState = req.cookies?.[STATE_COOKIE];
  res.clearCookie(STATE_COOKIE, STATE_COOKIE_OPTIONS);
  next();
}

router.get(
  `${BASE}/callback`,
  takeStateCookie,
  authenticateToken as never,
  requireOwner,
  oauthLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!stateMatches(req.query.state, res.locals.gscState, req.account!.actorId)) {
      return fail(res, 'state');
    }
    // The user pressed Cancel, or Google refused. Its error text stays out of the URL.
    if (req.query.error !== undefined) return fail(res, 'denied');
    const code = req.query.code;
    if (typeof code !== 'string' || !code || code.length > 2048) return fail(res, 'exchange');

    let grant: Awaited<ReturnType<typeof exchangeCode>>;
    try {
      grant = await exchangeCode(code, redirectUri());
    } catch (err) {
      console.warn(`[search-console] code exchange failed: ${errorLabel(err)}`);
      return fail(res, 'exchange');
    }

    // Google's consent screen lets the user untick the Search Console scope.
    // Revoking ends the whole grant for this Google account, so keep it when
    // an active connection (this user's or another's) still relies on it.
    if (!hasSearchConsoleScope(grant.scope)) {
      try {
        if (!(await hasActiveGrant(grant.sub))) await revokeToken(grant.refreshToken);
      } catch (err) {
        console.warn(`[search-console] scope-rejection revoke check failed: ${errorLabel(err)}`);
      }
      return fail(res, 'scope');
    }

    const userId = req.account!.ownerId;
    try {
      await saveConnection(userId, grant);
    } catch (err) {
      console.error(`[search-console] saving the connection failed: ${errorLabel(err)}`);
      return fail(res);
    }

    try {
      const result = await refreshProperties(userId);
      trackEvent({
        userId,
        eventType: 'search_console_connected',
        eventData: { properties: result.properties, linked: result.linked },
      }).catch((err) =>
        console.warn(`[search-console] trackEvent failed: ${(err as Error)?.name}`),
      );
      // The chart needs the stored history. Load it now in the background,
      // not at the next 04:00 UTC run. loadNewHistory never throws.
      void loadNewHistory(userId);
      const params = new URLSearchParams({
        gsc: 'connected',
        linked: String(result.linked),
        verified: String(result.verified),
      });
      return res.redirect(`${DOMAINS_PAGE}?${params.toString()}`);
    } catch (err) {
      // The connection is stored; the properties load at the next refresh.
      console.error(`[search-console] property refresh failed: ${errorLabel(err)}`);
      return fail(res, 'sync');
    }
  },
);

/**
 * The domain dashboard reads this, so it never answers 500: a failure is a
 * 503 JSON error envelope, which the client shows as "Could not load".
 */
router.get(
  `${BASE}/connections`,
  authenticateToken as never,
  dataLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const data = await listConnections(req.account!.ownerId);
      return res.json({ success: true, data });
    } catch (err) {
      console.error(`[search-console] listing connections failed: ${errorLabel(err)}`);
      return apiError(
        res,
        503,
        'SERVICE_UNAVAILABLE',
        'Could not load connections. Try again later.',
      );
    }
  },
);

router.delete(
  `${BASE}/connections/:id`,
  authenticateToken as never,
  requireOwner,
  dataLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    // Also the answer for another user's connection: a 403 would confirm the id exists.
    const notFound = () =>
      apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such Search Console connection.');
    if (!UUID_REGEX.test(id)) return notFound();
    try {
      await disconnect(req.account!.ownerId, id);
      return res.json({ success: true });
    } catch (err) {
      if (err instanceof ConnectionNotFoundError) return notFound();
      console.error(`[search-console] disconnect failed: ${errorLabel(err)}`);
      return apiError(res, 500, API_ERROR_CODES.INTERNAL_ERROR, 'Could not disconnect.');
    }
  },
);

/**
 * Mounted after the domains router in server/routes.ts. It owns only this one
 * longer path, which no domains route matches, so neither shadows the other.
 * Always answers 200 with a status, except 404 for a domain that is not the
 * caller's: a Google or database failure is `status: 'error'`, never a 500.
 */
router.get(
  SUMMARY_PATH,
  notConfiguredGuard,
  authenticateToken as never,
  dataLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const notFound = () => apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such domain.');
    if (!z.string().uuid().safeParse(req.params.id).success) return notFound();
    try {
      const data = await getSummary(req.account!.ownerId, req.params.id);
      return res.json({ success: true, data });
    } catch (err) {
      if (err instanceof DomainNotFoundError) return notFound();
      console.warn(`[search-console] summary route failed: ${errorLabel(err)}`);
      return res.json({ success: true, data: { status: 'error', range: summaryRange() } });
    }
  },
);

const rangeSchema = z.enum(['28d', '3m', '16m']).default('28d');

/** Paid plans only: the stored history is a `searchConsole.history` feature. */
function hasHistory(req: AuthenticatedRequest): boolean {
  return hasFeature(req.account!.plan, 'searchConsole.history');
}

function planRequired(res: Response): void {
  return apiError(
    res,
    403,
    'PLAN_REQUIRED',
    `The Search Console history is part of the paid plans.${pricingHint('See')}`,
  );
}

/** The daily series and the days fixes were verified. A paid view. */
router.get(
  DAILY_PATH,
  notConfiguredGuard,
  authenticateToken as never,
  dataLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const notFound = () => apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such domain.');
    if (!z.string().uuid().safeParse(req.params.id).success) return notFound();
    const range = rangeSchema.safeParse(req.query.range);
    if (!range.success) {
      return apiError(
        res,
        400,
        API_ERROR_CODES.VALIDATION_ERROR,
        'range must be one of 28d, 3m, 16m.',
      );
    }
    try {
      const target = await assertDomainOwned(req.account!.ownerId, req.params.id);
      if (!hasHistory(req)) return planRequired(res);
      const data = await getDailyHistory(req.params.id, range.data);
      return res.json({
        success: true,
        data: { status: 'ok', ...data, ...wholePropertyNote(target) },
      });
    } catch (err) {
      if (err instanceof DomainNotFoundError) return notFound();
      console.error(`[search-console] daily route failed: ${errorLabel(err)}`);
      return res.json({ success: true, data: { status: 'error', series: [], markers: [] } });
    }
  },
);

/** Before/after of one fix. A paid view. Google and database failures are `status: 'error'`. */
router.get(
  FIX_PATH,
  notConfiguredGuard,
  authenticateToken as never,
  dataLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const ids = z
      .object({ id: z.string().uuid(), findingId: z.string().uuid() })
      .safeParse(req.params);
    if (!ids.success) return apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such domain.');
    const { id, findingId } = ids.data;
    try {
      await assertDomainOwned(req.account!.ownerId, id);
      if (!hasHistory(req)) return planRequired(res);
      const data = await getFixImpact(req.account!.ownerId, id, findingId, new Date());
      return res.json({ success: true, data });
    } catch (err) {
      if (err instanceof DomainNotFoundError) {
        return apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such domain.');
      }
      if (err instanceof FindingNotFoundError) {
        return apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such fix.');
      }
      console.warn(`[search-console] fix route failed: ${errorLabel(err)}`);
      const data: FixImpact = {
        status: 'error',
        level: 'site',
        daysAfter: 0,
        before: { ai: null, web: null },
        after: { ai: null, web: null },
      };
      return res.json({ success: true, data });
    }
  },
);

export default router;
