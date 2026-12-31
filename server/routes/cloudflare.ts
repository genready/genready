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
import { z } from 'zod';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { ServerEvent } from '@shared/analyticsEvents';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { requireOwner } from '../ee/account';
import { loadNewCloudflareHistory } from '../jobs/cloudflareSync';
import {
  BROWSER_READ,
  buildAuthUrl,
  exchangeCode,
  revokeToken,
  type TokenSet,
} from '../services/aiBots/cloudflareClient';
import {
  connectionSites,
  disconnectCloudflare,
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
import { apiError, API_ERROR_CODES } from '../utils/apiResponse';
import { createLogger } from '../utils/logger';
import { publicAppUrl } from '../utils/publicAppUrl';
import { secureCookies } from '../utils/ownAddress';
import { aiBotsLimiter, cloudflareGuard, oauthLimiter, requireAiBots, sendOk } from './aiBotGuards';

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
  secure: secureCookies(),
  sameSite: 'lax' as const,
  path: BASE,
};
const STATE_MAX_AGE_MS = 10 * 60 * 1000;

/** The callback answers in this time. The global request timeout answers after 30 seconds. */
const CALLBACK_BUDGET_MS = 20_000;

type FailReason = 'state' | 'denied' | 'scope' | 'exchange' | 'sync';
/**
 * What the page after the callback shows. The numbers are of the account that was approved now.
 * No `linked`: the sites are not linked yet. `already`: no site is linked through this account,
 * but it covers so many sites that another connected account links. `paused`: the same, and the
 * only sites that it covers are paused.
 */
type Result =
  | { cf: 'connected'; linked?: string; already?: string; paused?: string }
  | { cf: 'error'; reason: FailReason };

// --- State ---
// A copy of the state cookie code in searchConsole.ts: make a security fix in both files.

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
function goBack(res: Response, domainId: string, params: Result): void {
  // The request timeout can have answered already.
  if (res.headersSent) return;
  const page = domainId ? `${DOMAINS_PAGE}/${domainId}` : DOMAINS_PAGE;
  res.redirect(`${page}?${new URLSearchParams(params).toString()}`);
}

/** No scope field means "as requested" (RFC 6749, section 5.1). */
function hasNeededScopes(scope: string | null): boolean {
  if (scope === null) return true;
  const granted = scope.split(/\s+/);
  return NEEDED_SCOPES.every((s) => granted.includes(s));
}

function track(userId: string, eventType: ServerEvent, eventData: Record<string, number>): void {
  trackEvent({ userId, eventType, eventData }).catch((err) =>
    log.warn({ userId, err: errorLabel(err) }, 'tracking a Cloudflare event failed'),
  );
}

/** Links the sites of a stored approval and starts the first load. Never throws. */
async function linkSites(userId: string, connectionId: string): Promise<Result> {
  try {
    await refreshZonesAndLinks(userId, BROWSER_READ);
  } catch (err) {
    // The connection is stored. The nightly run links the sites.
    log.error({ userId, err: errorLabel(err) }, 'linking Cloudflare zones failed');
    return { cf: 'error', reason: 'sync' };
  }
  // After the refresh: it loads only sites with a link. It never throws.
  void loadNewCloudflareHistory(userId);
  try {
    const { zones, linked, already, paused } = await connectionSites(userId, connectionId);
    track(userId, 'cloudflare_connected', { zones, linked });
    if (linked > 0) track(userId, 'cloudflare_zone_matched', { linked });
    const result = { cf: 'connected', linked: String(linked) } as const;
    if (linked > 0) return result;
    if (already > 0) return { ...result, already: String(already) };
    return paused > 0 ? { ...result, paused: String(paused) } : result;
  } catch (err) {
    log.error({ userId, err: errorLabel(err) }, 'counting the linked sites failed');
    return { cf: 'connected' };
  }
}

/**
 * Everything after the state check. It goes on in the background when the callback answered
 * already, so it never throws. `onStored` runs as soon as the approval is stored.
 */
async function finishConnect(userId: string, code: string, onStored: () => void): Promise<Result> {
  let tokens: TokenSet;
  try {
    tokens = await exchangeCode(code, redirectUri());
  } catch (err) {
    log.warn({ userId, err: errorLabel(err) }, 'Cloudflare code exchange failed');
    return { cf: 'error', reason: 'exchange' };
  }
  if (!hasNeededScopes(tokens.scope)) {
    // Not awaited: the browser waits. It never throws, and it ends only this approval.
    void revokeToken(tokens.refreshToken ?? tokens.accessToken);
    return { cf: 'error', reason: 'scope' };
  }
  let connectionId: string;
  try {
    connectionId = await saveCloudflareConnection(userId, tokens);
  } catch (err) {
    log.error({ userId, err: errorLabel(err) }, 'saving a Cloudflare connection failed');
    return { cf: 'error', reason: 'exchange' };
  }
  onStored();
  return linkSites(userId, connectionId);
}

/** The result of `work`, or of `late` when the budget of the callback ends first. */
async function withinBudget(work: Promise<Result>, late: () => Result): Promise<Result> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<Result>((resolve) => {
    timer = setTimeout(() => resolve(late()), CALLBACK_BUDGET_MS);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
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
    // The request timeout can have answered already.
    if (res.headersSent) return;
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

    let stored = false;
    const work = finishConnect(ownerId, code, () => {
      stored = true;
    });
    const result = await withinBudget(work, () =>
      stored ? { cf: 'connected' } : { cf: 'error', reason: 'exchange' },
    );
    goBack(res, domainId, result);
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
      return sendOk(res, await listCloudflareConnections(ownerId));
    } catch (err) {
      log.error({ userId: ownerId, err: errorLabel(err) }, 'listing Cloudflare connections failed');
      if (res.headersSent) return;
      return apiError(
        res,
        503,
        API_ERROR_CODES.SERVICE_UNAVAILABLE,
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
      return sendOk(res);
    } catch (err) {
      const unknown = err instanceof CloudflareConnectionNotFoundError;
      if (!unknown) {
        log.error({ connectionId: id, err: errorLabel(err) }, 'Cloudflare disconnect failed');
      }
      if (res.headersSent) return;
      if (unknown) return notFound();
      return apiError(res, 500, API_ERROR_CODES.INTERNAL_ERROR, 'Could not disconnect.');
    }
  },
);

export default router;
