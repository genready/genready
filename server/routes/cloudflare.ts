/**
 * Cloudflare connection for the AI bot visits: connect, OAuth callback, list, disconnect.
 *
 *   GET    /api/cloudflare/connect?domain=<id>    302 to Cloudflare's consent screen
 *   GET    /api/cloudflare/callback               302 back to the site or the domains page
 *   GET    /api/cloudflare/connections            the account's connections
 *   DELETE /api/cloudflare/connections/:id        disconnect one
 *
 * The state cookie holds `state.domainId.mac`. The mac is an HMAC of the state, the user id and
 * the domain id, so a callback under another signed-in user (a shared browser) or with another
 * domain is refused. The page after the callback is built here, from the signed domain id and
 * fixed words. Nothing from the query gets into it.
 *
 * Every route answers 404 CLOUDFLARE_DISABLED when Cloudflare is not configured or switched
 * off, before the login check. No token, code or error text of Cloudflare gets into a redirect,
 * an answer or a log line.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { hasFeature } from '@shared/plans';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { requireOwner } from '../ee/account';
import { loadNewCloudflareHistory } from '../jobs/cloudflareSync';
import {
  BROWSER_READ,
  buildAuthUrl,
  cloudflareState,
  exchangeCode,
  revokeToken,
  type TokenSet,
} from '../services/aiBots/cloudflareClient';
import {
  disconnectCloudflare,
  isApprovalStored,
  listCloudflareConnections,
  refreshZonesAndLinks,
  saveCloudflareConnection,
} from '../services/aiBots/connections';
import {
  CloudflareConnectionNotFoundError,
  TOKEN_KEY,
  errorLabel,
} from '../services/aiBots/connectionTokens';
import { ownedDomain } from '../services/aiBots/view';
import { trackEvent } from '../services/analyticsService';
import { DomainNotFoundError } from '../services/searchConsole/liveData';
import { apiError, apiRateLimited, API_ERROR_CODES } from '../utils/apiResponse';
import { createLogger } from '../utils/logger';
import { publicAppUrl } from '../utils/publicAppUrl';

// Log lines hold ids and error labels only.
const log = createLogger('cloudflareRoutes');
const router = Router();

const BASE = '/api/cloudflare';
const DOMAINS_PAGE = '/dashboard/domains';
const NEEDED_SCOPES = ['analytics.read', 'zone.read'];
const MAX_CODE_LENGTH = 2048;

// The options of gsc_state in searchConsole.ts. The path covers /connect and /callback.
const STATE_COOKIE = 'cf_state';
const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: BASE,
};
const STATE_MAX_AGE_MS = 10 * 60 * 1000;

type FailReason = 'state' | 'denied' | 'scope' | 'exchange' | 'sync';

// --- Guards, also for the routes of aiBots.ts ---

/** The client hides every AI bot panel on this code. */
export const CLOUDFLARE_DISABLED = 'CLOUDFLARE_DISABLED';

export function cloudflareGuard(_req: Request, res: Response, next: NextFunction): void {
  if (cloudflareState() === 'enabled') return next();
  apiError(res, 404, CLOUDFLARE_DISABLED, 'The Cloudflare connection is turned off.');
}

/** The plan of the account counts, not the plan of the member. Runs after authenticateToken. */
export function requireAiBots(req: Request, res: Response, next: NextFunction): void {
  if (hasFeature(req.account?.plan, 'analytics.aiBots')) return next();
  apiError(res, 403, API_ERROR_CODES.PLAN_REQUIRED, 'AI bot visits are not part of your plan.');
}

/** Both limits are keyed on the user, so they run after authenticateToken. */
const limiter = (limit: number, message: string) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    keyGenerator: (req) => req.account!.actorId,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    validate: { trustProxy: false },
    handler: (req, res) => apiRateLimited(req, res, message, 900),
  });

const oauthLimiter = limiter(20, 'Too many Cloudflare connection attempts. Try again later.');
/** One budget for the connections, the bot visits and the blocks. */
export const aiBotsLimiter = limiter(120, 'Too many requests for AI bot visits. Try again later.');

// --- State ---

function stateMac(state: string, userId: string, domainId: string): string {
  // The token key is set whenever these routes run (cloudflareGuard).
  return createHmac('sha256', process.env[TOKEN_KEY] ?? '')
    .update(`cf-oauth-state:${state}:${userId}:${domainId}`)
    .digest('base64url');
}

/** The cf_state cookie. `domainId` is empty without a site. Exported for tests. */
export function stateCookieValue(state: string, userId: string, domainId: string): string {
  return `${state}.${domainId}.${stateMac(state, userId, domainId)}`;
}

function safeEqual(x: string, y: string): boolean {
  const a = Buffer.from(x);
  const b = Buffer.from(y);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The signed domain id ('' without one), or null when the state is not good for this user. */
function signedDomainId(fromQuery: unknown, fromCookie: unknown, userId: string): string | null {
  if (typeof fromQuery !== 'string' || typeof fromCookie !== 'string') return null;
  const [state, domainId, mac, ...rest] = fromCookie.split('.');
  if (!state || domainId === undefined || !mac || rest.length > 0) return null;
  const good = safeEqual(fromQuery, state) && safeEqual(mac, stateMac(state, userId, domainId));
  return good ? domainId : null;
}

/** Reads the state cookie once and clears it, whatever happens next (also a 401). */
function takeStateCookie(req: Request, res: Response, next: NextFunction): void {
  res.locals.cfState = req.cookies?.[STATE_COOKIE];
  res.clearCookie(STATE_COOKIE, STATE_COOKIE_OPTIONS);
  next();
}

/** The id when it is a live site of the owner, else ''. A wrong id never stops the connect. */
async function liveDomainId(ownerId: string, id: unknown): Promise<string> {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) return '';
  try {
    return (await ownedDomain(ownerId, parsed.data)).id;
  } catch (err) {
    if (!(err instanceof DomainNotFoundError)) {
      log.warn({ userId: ownerId, err: errorLabel(err) }, 'site of a Cloudflare connect not read');
    }
    return '';
  }
}

// --- Connect and callback ---

const redirectUri = () => `${publicAppUrl()}${BASE}/callback`;

/** `domainId` comes from the signed cookie, or is ''. */
function goBack(res: Response, domainId: string, params: Record<string, string>): void {
  const page = domainId ? `${DOMAINS_PAGE}/${domainId}` : DOMAINS_PAGE;
  res.redirect(`${page}?${new URLSearchParams(params).toString()}`);
}

/** No scope field means "as requested" (RFC 6749, section 5.1). */
function hasNeededScopes(scope: string | null): boolean {
  if (scope === null) return true;
  const granted = scope.split(/\s+/);
  return NEEDED_SCOPES.every((s) => granted.includes(s));
}

/** Ends an approval that is not stored. This ends no other approval of the same login. */
const revokeApproval = (t: TokenSet) => revokeToken(t.refreshToken ?? t.accessToken);

/**
 * Stores the approval. False when it is not stored: it is then revoked, so it does not stay open
 * at Cloudflare. When nobody can tell if it is stored it stays open, because a revoke could end
 * a stored one.
 */
async function storeApproval(userId: string, t: TokenSet): Promise<boolean> {
  try {
    await saveCloudflareConnection(userId, t);
    return true;
  } catch (err) {
    log.error({ userId, err: errorLabel(err) }, 'saving a Cloudflare connection failed');
  }
  try {
    if (await isApprovalStored(userId, t)) return true;
  } catch (err) {
    log.error({ userId, err: errorLabel(err) }, 'Cloudflare approval not checked, not revoked');
    return false;
  }
  await revokeApproval(t);
  return false;
}

function track(userId: string, eventType: string, eventData: Record<string, number>): void {
  trackEvent({ userId, eventType, eventData }).catch((err) =>
    log.warn({ userId, err: errorLabel(err) }, 'tracking a Cloudflare event failed'),
  );
}

router.use(BASE, cloudflareGuard);

router.get(
  `${BASE}/connect`,
  authenticateToken as never,
  requireOwner,
  requireAiBots,
  oauthLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const { ownerId, actorId } = req.account!;
    const domainId = await liveDomainId(ownerId, req.query.domain);
    const state = randomBytes(32).toString('base64url');
    res.cookie(STATE_COOKIE, stateCookieValue(state, actorId, domainId), {
      ...STATE_COOKIE_OPTIONS,
      maxAge: STATE_MAX_AGE_MS,
    });
    res.redirect(buildAuthUrl(state, redirectUri()));
  },
);

router.get(
  `${BASE}/callback`,
  takeStateCookie,
  authenticateToken as never,
  requireOwner,
  requireAiBots,
  oauthLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const { ownerId, actorId } = req.account!;
    const domainId = signedDomainId(req.query.state, res.locals.cfState, actorId);
    const fail = (reason: FailReason) => goBack(res, domainId ?? '', { cf: 'error', reason });
    if (domainId === null) return fail('state');
    // The user pressed Cancel, or Cloudflare refused. Its error text is not used.
    if (req.query.error !== undefined) return fail('denied');
    const { code } = req.query;
    if (typeof code !== 'string' || !code || code.length > MAX_CODE_LENGTH) return fail('exchange');

    let tokens: TokenSet;
    try {
      tokens = await exchangeCode(code, redirectUri());
    } catch (err) {
      log.warn({ userId: ownerId, err: errorLabel(err) }, 'Cloudflare code exchange failed');
      return fail('exchange');
    }
    if (!hasNeededScopes(tokens.scope)) {
      await revokeApproval(tokens);
      return fail('scope');
    }
    if (!(await storeApproval(ownerId, tokens))) return fail('exchange');

    try {
      const { zones, linked } = await refreshZonesAndLinks(ownerId, BROWSER_READ);
      track(ownerId, 'cloudflare_connected', { zones, linked });
      if (linked > 0) track(ownerId, 'cloudflare_zone_matched', { linked });
      // After the refresh: it loads only sites with a link. It never throws.
      void loadNewCloudflareHistory(ownerId);
      return goBack(res, domainId, { cf: 'connected', linked: String(linked) });
    } catch (err) {
      // The connection is stored. The nightly run links the sites.
      log.error({ userId: ownerId, err: errorLabel(err) }, 'linking Cloudflare zones failed');
      return fail('sync');
    }
  },
);

// --- Connections ---

// No feature check here and on the disconnect: a user who left the plan can still disconnect.
router.get(
  `${BASE}/connections`,
  authenticateToken as never,
  aiBotsLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const { ownerId } = req.account!;
    try {
      return res.json({ success: true, data: await listCloudflareConnections(ownerId) });
    } catch (err) {
      log.error({ userId: ownerId, err: errorLabel(err) }, 'listing Cloudflare connections failed');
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
  aiBotsLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    const { ownerId } = req.account!;
    const { id } = req.params;
    // Also for the connection of another user: a 403 would confirm that the id exists.
    const notFound = () =>
      apiError(res, 404, API_ERROR_CODES.NOT_FOUND, 'No such Cloudflare connection.');
    if (!z.string().uuid().safeParse(id).success) return notFound();
    try {
      await disconnectCloudflare(ownerId, id);
      return res.json({ success: true });
    } catch (err) {
      if (err instanceof CloudflareConnectionNotFoundError) return notFound();
      log.error({ connectionId: id, err: errorLabel(err) }, 'Cloudflare disconnect failed');
      return apiError(res, 500, API_ERROR_CODES.INTERNAL_ERROR, 'Could not disconnect.');
    }
  },
);

export default router;
