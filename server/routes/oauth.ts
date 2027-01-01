/**
 * OAuth 2.1 for the MCP server: discovery, consent and token exchange.
 *
 *   GET  /.well-known/oauth-protected-resource   who guards /mcp (RFC 9728)
 *   GET  /.well-known/oauth-authorization-server what this AS can do (RFC 8414)
 *   GET  /oauth/authorize                        the consent screen
 *   POST /oauth/authorize                        the user approving it
 *   POST /oauth/token                            code or refresh -> tokens
 *   POST /oauth/revoke                           end a grant (RFC 7009)
 *
 * Two rules shape the error handling, and both follow from a redirect_uri
 * being attacker-controlled until proven otherwise.
 *
 * Nothing redirects until the client and its redirect_uri have been validated
 * against the client's own metadata document. Before that point an error is
 * rendered on our own page, because redirecting to an unvalidated URI is how
 * an authorization code ends up somewhere it should not.
 *
 * After that point errors DO redirect, carrying `error` and `iss`, because a
 * client that never hears back cannot tell a refusal from a hang.
 */
import { Router, type Request, type Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import jwt from 'jsonwebtoken';
import { storage } from '../storage';
import { csrfProtection } from '../middleware/csrf';
import { allowFormActionTo } from '../middleware/csp';
import { trackEvent } from '../services/analyticsService';
import { ensureDomainForUser } from '../services/domainService';
import { resolveAccount, type Account } from '../ee/account';
import { escapeHtml } from '../utils/sanitization';
import {
  ADVERTISED_SCOPES,
  ALL_OAUTH_SCOPES,
  scopeConsentText,
  resolveRequestedScopes,
} from '@shared/oauthScopes';
import { knownClient } from '../services/oauth/knownClient';
import {
  fetchClientMetadata,
  redirectUriAllowed,
  type ClientMetadata,
} from '../services/oauth/clientMetadata';
import {
  WORDPRESS_REFRESH_TTL_MS,
  WORDPRESS_SCOPES,
  isWordPressClient,
  sameOrigin,
  siteHostOf,
} from '../services/oauth/wordpressClient';
import { looksLikeWordPressClientId, wordpressAdminUrl } from '../services/oauth/refusalLinks';
import { helpAddress, ownAddress } from '../utils/ownAddress';
import { pricingHint } from '../utils/pricingHint';
import { isSelfHosted } from '../selfHost/mode';
import { ownText } from '@shared/planSentences';
import { nextPlanUp } from '@shared/plans';
import {
  SUPPORTED_CODE_CHALLENGE_METHODS,
  isValidCodeChallenge,
  verifyCodeChallenge,
} from '../services/oauth/pkce';
import {
  ACCESS_TOKEN_EXPIRES_IN_SECONDS,
  consumeAuthorizationCode,
  consumeRefreshToken,
  issueGrant,
  revokeByToken,
  storeAuthorizationCode,
} from '../services/oauth/tokens';

const router = Router();

/** Where we live. Everything in the metadata documents hangs off this. */
export function issuerUrl(): string {
  if (isSelfHosted()) return ownAddress();
  return (process.env.PUBLIC_ORIGIN || ownAddress()).replace(/\/+$/, '');
}

/**
 * The canonical URI of the MCP server, and therefore the audience every token
 * is bound to. RFC 8707 wants the most specific URI that identifies it.
 */
export function mcpResourceUri(): string {
  return `${issuerUrl()}/mcp`;
}

function consentSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET must be set to sign OAuth consent requests');
  return secret;
}

// ── The consent request ───────────────────────────────────────────────────

/**
 * The approved request, signed and handed to the browser as a hidden field.
 *
 * The POST re-reads its parameters from here rather than from the form, so a
 * user cannot be talked into approving one thing and submitting another, and
 * a forged cross-site POST has nothing valid to send. It is bound to the user
 * who was shown the page.
 */
interface ConsentPayload {
  userId: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string | null;
  scopes: string[];
  state: string | null;
  /** True for the GenReady WordPress plugin: one site, bound at approval. */
  wordpress: boolean;
  softwareVersion: string | null;
  exp: number;
}

export function signConsent(payload: ConsentPayload, secret = consentSecret()): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

/**
 * A consent we signed, whether or not it has expired. Only for choosing the
 * links on a refusal page: an expired consent still names a client we checked.
 */
function readSignedConsent(token: string, secret: string): ConsentPayload | null {
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;

  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString()) as ConsentPayload;
  } catch {
    return null;
  }
}

export function verifyConsent(token: string, secret = consentSecret()): ConsentPayload | null {
  const payload = readSignedConsent(token, secret);
  if (!payload || typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) return null;
  return payload;
}

// ── Discovery ─────────────────────────────────────────────────────────────

router.get('/.well-known/oauth-protected-resource', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'public, max-age=3600').json({
    resource: mcpResourceUri(),
    authorization_servers: [issuerUrl()],
    scopes_supported: ADVERTISED_SCOPES,
    bearer_methods_supported: ['header'],
    resource_documentation: `${issuerUrl()}/docs/mcp`,
  });
});

router.get('/.well-known/oauth-authorization-server', (_req: Request, res: Response) => {
  res.set('Cache-Control', 'public, max-age=3600').json({
    issuer: issuerUrl(),
    authorization_endpoint: `${issuerUrl()}/oauth/authorize`,
    token_endpoint: `${issuerUrl()}/oauth/token`,
    revocation_endpoint: `${issuerUrl()}/oauth/revoke`,
    scopes_supported: ALL_OAUTH_SCOPES,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: [...SUPPORTED_CODE_CHALLENGE_METHODS],
    token_endpoint_auth_methods_supported: ['none'],
    // A client_id may be the URL of its own metadata document, so no
    // registration step is needed. See the CIMD draft.
    client_id_metadata_document_supported: true,
    // We emit `iss` on every authorization response, so a client can detect a
    // mix-up attack. RFC 9207 requires advertising it when we do.
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${issuerUrl()}/docs/mcp`,
  });
});

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * Where a refused WordPress user can go next. Every URL here is either ours or
 * built by wordpressAdminUrl from a validated client_id.
 */
interface RefusalLinks {
  backToSite: string | null;
  help: string;
  pricing: string | null;
}

type HelpTopic = 'connect' | 'domain';

function wordpressRefusalLinks(
  clientId: unknown,
  topic: HelpTopic,
  options: { pricing?: boolean } = {},
): RefusalLinks {
  return {
    backToSite: wordpressAdminUrl(clientId),
    help:
      topic === 'domain'
        ? `${helpAddress(issuerUrl())}/help/adding-and-verifying-your-domain`
        : `${helpAddress(issuerUrl())}/help`,
    pricing: options.pricing && !isSelfHosted() ? `${issuerUrl()}/pricing` : null,
  };
}

function refusalLinksHtml(links: RefusalLinks | undefined): string {
  if (!links) return '';
  const items: Array<[string, string]> = [];
  if (links.backToSite) items.push([links.backToSite, 'Back to your site']);
  items.push([links.help, 'Get help']);
  if (links.pricing) items.push([links.pricing, 'See plans and pricing']);
  return (
    `<p style="display:flex;flex-wrap:wrap;gap:1rem;margin-top:1.5rem">` +
    items
      .map(
        ([href, label]) =>
          `<a href="${escapeHtml(href)}" style="color:#1d4ed8">${escapeHtml(label)}</a>`,
      )
      .join('') +
    `</p>`
  );
}

/** A client user and a paused seat never connect an app: it would act on the owner's data. */
function refuseUnlessMayConnect(res: Response, account: Account, links?: RefusalLinks): boolean {
  if (account.role !== 'client' && !account.off) return false;
  renderError(
    res,
    403,
    'This login cannot connect apps',
    'Ask the account owner to connect the application.',
    links,
  );
  return true;
}

/** An error we cannot safely redirect, so the user sees it on our page. */
function renderError(
  res: Response,
  status: number,
  title: string,
  detail: string,
  links?: RefusalLinks,
): void {
  res
    .status(status)
    .type('html')
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<title>${escapeHtml(title)}</title></head>` +
        `<body style="font-family:system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1rem;color:#0f172a">` +
        `<h1 style="font-size:1.25rem">${escapeHtml(title)}</h1>` +
        `<p style="color:#475569;line-height:1.6">${escapeHtml(detail)}</p>` +
        `<p style="color:#475569;line-height:1.6">Nothing has been shared, and no application was connected.</p>` +
        refusalLinksHtml(links) +
        `</body></html>`,
    );
}

/** After the redirect_uri is trusted, failures go back to the client. */
function redirectError(
  res: Response,
  redirectUri: string,
  error: string,
  description: string,
  state: string | null,
): void {
  const url = new URL(redirectUri);
  url.searchParams.set('error', error);
  url.searchParams.set('error_description', description);
  if (state) url.searchParams.set('state', state);
  // RFC 9207: present on error responses too, so a client can tell which
  // authorization server actually answered.
  url.searchParams.set('iss', issuerUrl());
  res.redirect(302, url.toString());
}

/**
 * The logged-in user and the account behind them, or null. Mirrors
 * authenticateToken without its JSON 401. This page reads the session itself,
 * so it resolves the account itself: the auth middlewares never see it.
 */
async function currentUser(
  req: Request,
): Promise<{ id: string; email: string; account: Account } | null> {
  const token = (req as Request & { cookies?: Record<string, string> }).cookies?.['auth-token'];
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, consentSecret()) as { userId: string };
    const session = await storage.getSession(token);
    if (!session || new Date() > session.expiresAt) return null;
    const user = await storage.getUser(decoded.userId);
    if (!user) return null;
    // Null when the owner row of a team is gone: the same as no user.
    const account = await resolveAccount(user);
    return account ? { id: user.id, email: user.email, account } : null;
  } catch {
    return null;
  }
}

const authorizeSchema = z.object({
  response_type: z.string(),
  client_id: z.string(),
  redirect_uri: z.string(),
  code_challenge: z.string(),
  code_challenge_method: z.string().optional(),
  scope: z.string().optional(),
  state: z.string().max(2048).optional(),
  resource: z.string().optional(),
  login_hint: z.string().max(320).optional(),
});

const BUTTON_APPROVE =
  'background:#1d4ed8;color:#fff;border:0;border-radius:.5rem;padding:.6rem 1.1rem;font-size:.95rem;cursor:pointer';
const BUTTON_CANCEL =
  'background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:.5rem;padding:.6rem 1.1rem;font-size:.95rem;cursor:pointer';

/**
 * One list item per scope: the plain text a person reads, with the scope id
 * small underneath for the developer who chose it.
 */
function scopeRows(scopes: readonly string[]): string {
  return scopes
    .map(
      (scope) =>
        `<li style="margin:0 0 .75rem">${escapeHtml(scopeConsentText(scope))}<br>` +
        `<span style="color:#64748b;font-family:ui-monospace,monospace;font-size:.75rem">${escapeHtml(scope)}</span></li>`,
    )
    .join('');
}

/**
 * What a person can ask after "Allow". The agent gets the person back at once,
 * so no later page of ours can say it. Short, because it moves the buttons down.
 */
function firstQuestion(scopes: readonly string[]): string {
  if (!scopes.includes('analyze')) return '';
  return (
    `<p style="line-height:1.6">After you allow it, start a new chat and ask about your own page: ` +
    `<em>"Check example.com with GenReady and tell me what to fix first."</em></p>`
  );
}

function consentPage(params: {
  client: ClientMetadata;
  scopes: string[];
  consent: string;
  userEmail: string;
  csrfToken: string;
}): string {
  const rows = scopeRows(params.scopes);

  // The client's name and id come from a document it hosts, so both are
  // escaped and neither is made clickable.
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>Connect ${escapeHtml(params.client.clientName)}</title></head>` +
    `<body style="font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#0f172a">` +
    `<h1 style="font-size:1.35rem;margin-bottom:.25rem">Connect ${escapeHtml(params.client.clientName)} to GenReady?</h1>` +
    `<p style="color:#475569">Signed in as ${escapeHtml(params.userEmail)}.</p>` +
    `<p style="color:#475569;line-height:1.6">This application is asking to:</p>` +
    `<ul style="line-height:1.5;padding-left:1.1rem">${rows}</ul>` +
    `<p style="color:#64748b;font-size:.85rem;line-height:1.6">It identifies itself as ` +
    `<span style="font-family:ui-monospace,monospace">${escapeHtml(params.client.clientId)}</span>. ` +
    `Only continue if you started this.</p>` +
    firstQuestion(params.scopes) +
    `<form method="post" action="/oauth/authorize" style="display:flex;gap:.75rem;margin-top:1.5rem">` +
    `<input type="hidden" name="consent" value="${escapeHtml(params.consent)}">` +
    // This POST is cookie-authenticated, so it keeps the app's CSRF
    // protection rather than relying on the signed consent alone.
    `<input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">` +
    `<button type="submit" name="approve" value="yes" style="${BUTTON_APPROVE}">Allow</button>` +
    `<button type="submit" name="approve" value="no" style="${BUTTON_CANCEL}">Cancel</button>` +
    `</form></body></html>`
  );
}

/**
 * The consent screen for the WordPress plugin.
 *
 * The site shown comes from the client_id URL, which the plugin cannot make
 * say anything else, and never from client_name, which is the plugin's own
 * text. The scopes are fixed for this client, so the page describes them in
 * two plain lines and never names them.
 */
function wordpressConsentPage(params: {
  clientId: string;
  consent: string;
  userEmail: string;
  csrfToken: string;
  originalUrl: string;
}): string {
  const site = escapeHtml(siteHostOf(params.clientId));
  const switchAccount = `/auth/login?returnTo=${encodeURIComponent(params.originalUrl)}`;

  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>Connect ${site} to GenReady</title></head>` +
    `<body style="font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#0f172a">` +
    `<h1 style="font-size:1.35rem;margin-bottom:.25rem">Connect ${site} to GenReady?</h1>` +
    `<p style="color:#475569">Signed in as ${escapeHtml(params.userEmail)}. ` +
    `<a href="${escapeHtml(switchAccount)}" style="color:#1d4ed8">Use another account</a></p>` +
    `<p style="color:#475569;line-height:1.6">The GenReady plugin on this site can:</p>` +
    `<ul style="line-height:1.5;padding-left:1.1rem">` +
    `<li style="margin:0 0 .75rem">Scan ${site} and show its AI readiness score.${ownText(' Each scan uses one scan credit from your plan.', '')}</li>` +
    `<li style="margin:0 0 .75rem">Add ${site} to your GenReady account and apply the fixes you approve.</li>` +
    `</ul>` +
    `<p style="color:#475569;line-height:1.6">It cannot see the other sites in your account.</p>` +
    `<form method="post" action="/oauth/authorize" style="display:flex;gap:.75rem;margin-top:1.5rem">` +
    `<input type="hidden" name="consent" value="${escapeHtml(params.consent)}">` +
    `<input type="hidden" name="_csrf" value="${escapeHtml(params.csrfToken)}">` +
    `<button type="submit" name="approve" value="yes" style="${BUTTON_APPROVE}">Approve</button>` +
    `<button type="submit" name="approve" value="no" style="${BUTTON_CANCEL}">Cancel</button>` +
    `</form></body></html>`
  );
}

// ── Authorization ─────────────────────────────────────────────────────────

router.get('/oauth/authorize', async (req: Request, res: Response) => {
  const parsed = authorizeSchema.safeParse(req.query);
  if (!parsed.success) {
    const rawClientId = req.query.client_id;
    return renderError(
      res,
      400,
      'That request was incomplete',
      'Some required details were missing, so nothing was connected.',
      looksLikeWordPressClientId(rawClientId)
        ? wordpressRefusalLinks(rawClientId, 'connect')
        : undefined,
    );
  }
  const q = parsed.data;

  // /auth/login is the sign-in page; it reads `returnTo` and sends the user
  // back here, and its Google button carries the same return path.
  const toSignIn = () => {
    const login = new URLSearchParams({ returnTo: req.originalUrl });
    if (q.login_hint) login.set('email', q.login_hint);
    res.redirect(302, `/auth/login?${login.toString()}`);
  };
  // The next step loads an address that the visitor chose. In a self-hosted
  // copy only someone with an account can make the server do that.
  if (isSelfHosted() && !(await currentUser(req))) return toSignIn();

  // Everything up to here is unvalidated, so no redirect can happen yet.
  const client = await fetchClientMetadata(q.client_id);
  if (!client.ok) {
    return renderError(
      res,
      400,
      'That application could not be identified',
      `Its client_id did not check out: ${client.reason}.`,
      looksLikeWordPressClientId(q.client_id)
        ? wordpressRefusalLinks(q.client_id, 'connect')
        : undefined,
    );
  }

  const wordpress = isWordPressClient(client.metadata);
  const wordpressLinks = wordpress
    ? wordpressRefusalLinks(client.metadata.clientId, 'connect')
    : undefined;
  if (!redirectUriAllowed(q.redirect_uri, client.metadata.redirectUris)) {
    return renderError(
      res,
      400,
      'That application asked to be sent somewhere it has not registered',
      'The redirect address is not listed in the application own metadata, so the request was refused.',
      wordpressLinks,
    );
  }

  // A WordPress site can only connect itself, so its redirect has to stay on
  // the origin its client_id names.
  if (wordpress && !sameOrigin(client.metadata.clientId, q.redirect_uri)) {
    return renderError(
      res,
      400,
      'That plugin asked to be sent to a different site',
      'A WordPress site can only connect itself. Start again from the GenReady page in that site.',
      wordpressLinks,
    );
  }

  // The redirect_uri is trusted from here on, so errors can go back to it.
  const state = q.state ?? null;
  if (q.response_type !== 'code') {
    return redirectError(
      res,
      q.redirect_uri,
      'unsupported_response_type',
      'Only the authorization code flow is supported.',
      state,
    );
  }
  if ((q.code_challenge_method ?? 'plain') !== 'S256' || !isValidCodeChallenge(q.code_challenge)) {
    return redirectError(
      res,
      q.redirect_uri,
      'invalid_request',
      'A PKCE code_challenge using S256 is required.',
      state,
    );
  }

  const resource = q.resource ?? null;
  if (resource && resource !== mcpResourceUri()) {
    return redirectError(
      res,
      q.redirect_uri,
      'invalid_target',
      'This authorization server issues tokens for its own MCP server only.',
      state,
    );
  }

  const scopes = wordpress ? [...WORDPRESS_SCOPES] : resolveRequestedScopes(q.scope);
  if (scopes.length === 0) {
    return redirectError(
      res,
      q.redirect_uri,
      'invalid_scope',
      'None of the requested scopes can be granted.',
      state,
    );
  }

  const user = await currentUser(req);
  if (!user) return toSignIn();
  if (
    refuseUnlessMayConnect(
      res,
      user.account,
      wordpress ? wordpressRefusalLinks(client.metadata.clientId, 'connect') : undefined,
    )
  ) {
    return;
  }

  const consent = signConsent({
    userId: user.id,
    clientId: client.metadata.clientId,
    clientName: client.metadata.clientName,
    redirectUri: q.redirect_uri,
    codeChallenge: q.code_challenge,
    resource,
    scopes,
    state,
    wordpress,
    softwareVersion: wordpress ? (client.metadata.softwareVersion ?? null) : null,
    exp: Math.floor(Date.now() / 1000) + 600,
  });

  // Both buttons post to /oauth/authorize, which redirects to the client.
  // The browser checks that redirect against this page's form-action.
  allowFormActionTo(res, q.redirect_uri);
  res
    .status(200)
    .type('html')
    .set('Cache-Control', 'no-store')
    .send(
      wordpress
        ? wordpressConsentPage({
            clientId: client.metadata.clientId,
            consent,
            userEmail: user.email,
            csrfToken: csrfProtection.generateCsrfToken(req, res),
            originalUrl: req.originalUrl,
          })
        : consentPage({
            client: client.metadata,
            scopes,
            consent,
            userEmail: user.email,
            csrfToken: csrfProtection.generateCsrfToken(req, res),
          }),
    );
});

router.post('/oauth/authorize', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const payload = typeof body.consent === 'string' ? verifyConsent(body.consent) : null;
  if (!payload) {
    // An expired consent we signed still names a client we checked, so it may
    // offer the way back. A forged one gets no links.
    const stale =
      typeof body.consent === 'string' ? readSignedConsent(body.consent, consentSecret()) : null;
    return renderError(
      res,
      400,
      'That approval has expired',
      'Start the connection again from the application.',
      stale?.wordpress ? wordpressRefusalLinks(stale.clientId, 'connect') : undefined,
    );
  }

  // The signature proves we issued it, but the session still has to be the
  // same person it was issued to.
  const user = await currentUser(req);
  if (!user || user.id !== payload.userId) {
    return renderError(
      res,
      401,
      'Please sign in again',
      'This approval belongs to a different session.',
      payload.wordpress ? wordpressRefusalLinks(payload.clientId, 'connect') : undefined,
    );
  }

  if (
    refuseUnlessMayConnect(
      res,
      user.account,
      payload.wordpress ? wordpressRefusalLinks(payload.clientId, 'connect') : undefined,
    )
  ) {
    return;
  }

  if (body.approve !== 'yes') {
    return redirectError(
      res,
      payload.redirectUri,
      'access_denied',
      'The request was declined.',
      payload.state,
    );
  }

  let domainId: string | null = null;
  if (payload.wordpress) {
    // The site belongs to the account, not to the person who approves: a
    // member's site goes on the owner row. The grant below keeps the actor.
    const { account } = user;
    const plan = account.plan;
    const ensured = await ensureDomainForUser({
      userId: account.ownerId,
      plan,
      trialEndsAt: account.owner.trialEndsAt ?? null,
      hostname: siteHostOf(payload.clientId),
      connectedVia: 'wordpress',
      pluginVersion: payload.softwareVersion,
    });
    if (!ensured.ok) {
      if (ensured.reason === 'verified_elsewhere') {
        return renderError(
          res,
          409,
          'This site is connected to another GenReady account',
          'Sign in with that account, or ask its owner to remove the site.',
          wordpressRefusalLinks(payload.clientId, 'domain'),
        );
      }
      if (ensured.reason === 'limit_reached') {
        const next = nextPlanUp(plan)
          ? `or${pricingHint('upgrade at')}`
          : 'or contact us at support@genready.ai for more sites.';
        return renderError(
          res,
          402,
          'Your plan has no free site slot',
          `Remove a site in GenReady, ${next}`,
          wordpressRefusalLinks(payload.clientId, 'domain', { pricing: true }),
        );
      }
      return renderError(
        res,
        400,
        'That site address is not valid',
        'Check the WordPress site address and try again.',
        wordpressRefusalLinks(payload.clientId, 'domain'),
      );
    }
    domainId = ensured.domain.id;
  }

  const { code } = await storeAuthorizationCode({
    userId: payload.userId,
    clientId: payload.clientId,
    clientName: payload.clientName,
    redirectUri: payload.redirectUri,
    codeChallenge: payload.codeChallenge,
    resource: payload.resource,
    scopes: payload.scopes,
    domainId,
  });

  const url = new URL(payload.redirectUri);
  url.searchParams.set('code', code);
  if (payload.state) url.searchParams.set('state', payload.state);
  url.searchParams.set('iss', issuerUrl());
  res.redirect(302, url.toString());
});

// ── Token ─────────────────────────────────────────────────────────────────

function tokenError(res: Response, status: number, error: string, description: string): void {
  res
    .status(status)
    .set('Cache-Control', 'no-store')
    .json({ error, error_description: description });
}

/**
 * A grant bound to one site keeps that binding on every token, and its refresh
 * token lives a year, renewed each time it is used. Other grants get neither.
 */
function boundGrantFields(domainId: string | null | undefined): {
  domainId: string | null;
  refreshTtlMs?: number;
} {
  return domainId ? { domainId, refreshTtlMs: WORDPRESS_REFRESH_TTL_MS } : { domainId: null };
}

router.post('/oauth/token', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const grantType = typeof body.grant_type === 'string' ? body.grant_type : '';

  if (grantType === 'authorization_code') {
    const code = typeof body.code === 'string' ? body.code : '';
    const verifier = typeof body.code_verifier === 'string' ? body.code_verifier : '';
    const clientId = typeof body.client_id === 'string' ? body.client_id : '';
    const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri : '';

    if (!code || !verifier || !clientId) {
      return tokenError(
        res,
        400,
        'invalid_request',
        'code, code_verifier and client_id are required.',
      );
    }

    const claimed = await consumeAuthorizationCode(code);
    if (!claimed.ok) {
      return tokenError(res, 400, 'invalid_grant', 'That authorization code is not usable.');
    }
    const row = claimed.row;

    // Every one of these was fixed when the user approved. A mismatch means
    // the exchange is not the request that was approved.
    if (row.clientId !== clientId) {
      return tokenError(res, 400, 'invalid_grant', 'That code was issued to a different client.');
    }
    if (redirectUri && redirectUri !== row.redirectUri) {
      return tokenError(
        res,
        400,
        'invalid_grant',
        'The redirect_uri does not match the one the code was issued for.',
      );
    }
    if (!verifyCodeChallenge(verifier, row.codeChallenge)) {
      return tokenError(res, 400, 'invalid_grant', 'The code_verifier does not match.');
    }

    const requestedResource = typeof body.resource === 'string' ? body.resource : null;
    if (requestedResource && row.resource && requestedResource !== row.resource) {
      return tokenError(
        res,
        400,
        'invalid_target',
        'The resource does not match the one authorized.',
      );
    }

    const grant = await issueGrant({
      userId: row.userId,
      clientId: row.clientId,
      clientName: row.clientName,
      scopes: (row.scopes as string[]) ?? [],
      audience: row.resource ?? mcpResourceUri(),
      ...boundGrantFields(row.domainId),
    });
    // The WordPress plugin is no agent: its grant belongs to a site.
    if (!row.domainId) {
      trackEvent({
        eventType: 'agent_connected',
        userId: row.userId,
        eventData: { client: knownClient(row.clientName) },
      }).catch(() => {});
    }

    return res
      .status(200)
      .set('Cache-Control', 'no-store')
      .json({
        access_token: grant.accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
        refresh_token: grant.refreshToken,
        scope: grant.scopes.join(' '),
        ...(row.domainId ? { domain_id: row.domainId } : {}),
      });
  }

  if (grantType === 'refresh_token') {
    const presented = typeof body.refresh_token === 'string' ? body.refresh_token : '';
    const clientId = typeof body.client_id === 'string' ? body.client_id : '';
    if (!presented || !clientId) {
      return tokenError(res, 400, 'invalid_request', 'refresh_token and client_id are required.');
    }

    const consumed = await consumeRefreshToken(presented);
    if (!consumed.ok) {
      return tokenError(res, 400, 'invalid_grant', 'That refresh token is not usable.');
    }
    if (consumed.row.clientId !== clientId) {
      return tokenError(
        res,
        400,
        'invalid_grant',
        'That refresh token was issued to a different client.',
      );
    }

    const grant = await issueGrant({
      userId: consumed.row.userId,
      clientId: consumed.row.clientId,
      clientName: consumed.row.clientName,
      scopes: (consumed.row.scopes as string[]) ?? [],
      audience: consumed.row.audience,
      grantId: consumed.row.grantId,
      ...boundGrantFields(consumed.row.domainId),
    });

    return res
      .status(200)
      .set('Cache-Control', 'no-store')
      .json({
        access_token: grant.accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
        refresh_token: grant.refreshToken,
        scope: grant.scopes.join(' '),
        ...(consumed.row.domainId ? { domain_id: consumed.row.domainId } : {}),
      });
  }

  return tokenError(res, 400, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
});

// ── Revoke ────────────────────────────────────────────────────────────────

router.post('/oauth/revoke', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const token = typeof body.token === 'string' ? body.token : '';
  const clientId = typeof body.client_id === 'string' ? body.client_id : '';
  if (!token || !clientId) {
    return tokenError(res, 400, 'invalid_request', 'token and client_id are required.');
  }
  // RFC 7009: the same answer whether or not the token existed, so this
  // endpoint cannot be used to test tokens.
  try {
    await revokeByToken(token, clientId);
  } catch (error) {
    // The message of a failed query can carry its parameters, so only the
    // error's kind is logged, never the token or anything derived from it.
    const kind = error instanceof Error ? error.name : typeof error;
    const code = (error as { code?: unknown } | null)?.code;
    console.error('OAuth revoke failed:', kind, typeof code === 'string' ? code : '');
    return tokenError(
      res,
      500,
      'server_error',
      'GenReady could not end this connection. Try again.',
    );
  }
  return res.status(200).set('Cache-Control', 'no-store').json({});
});

export default router;
