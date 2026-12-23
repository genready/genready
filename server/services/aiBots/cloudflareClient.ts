/**
 * The only module that talks to Cloudflare for AI bot visits: the OAuth endpoints, the zone
 * list and the GraphQL analytics API. It asks for read scopes only.
 *
 * Rules: a response body, a token, a code, a client secret or an IP address never appears in
 * an error message or a log line. An error holds a fixed text and the HTTP status. The error
 * texts of the GraphQL API can echo the query, so they are dropped.
 */
import { z } from 'zod';
import { AI_BOT_CATALOG } from '@shared/aiBots';
import { createLogger } from '../../utils/logger';
import type { CfRow } from './classify';

const log = createLogger('cloudflareClient');

const AUTH_URL = 'https://dash.cloudflare.com/oauth2/auth';
const TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';
const REVOKE_URL = 'https://dash.cloudflare.com/oauth2/revoke';
const USERINFO_URL = 'https://dash.cloudflare.com/oauth2/userinfo';
const API_URL = 'https://api.cloudflare.com/client/v4';
/**
 * Read scopes only. `offline_access` gives the refresh token. Not `openid`: Cloudflare refuses
 * the whole request with it, and the userinfo endpoint gives `sub` without it (both checked
 * against the live API on 2026-12-23).
 */
const SCOPES = ['analytics.read', 'zone.read', 'offline_access'] as const;
const TIMEOUT_MS = 10_000;
/** Longer than a read: when the answer of a refresh is lost, the customer must reconnect. */
const REFRESH_TIMEOUT_MS = 30_000;
/** A query of up to 10,000 rows takes longer than a token call. */
const GRAPHQL_TIMEOUT_MS = 30_000;
const ZONES_PER_PAGE = 50;
/**
 * The pause before the one repeat of a failed read. A 429 waits as long as Cloudflare asks
 * for in Retry-After, up to the maximum. Tests set all three to 0.
 */
export const RETRY_PAUSES = { errorMs: 2_000, rateLimitMs: 30_000, maxRetryAfterMs: 60_000 };
export interface ReadOptions {
  /** The longest pause before the repeat of a read. A longer one means no repeat. */
  maxPauseMs?: number;
}
/** For a read during a request of a browser: nobody waits a minute for a page. */
export const BROWSER_READ: ReadOptions = { maxPauseMs: 2_000 };
/** Stops a loop when Cloudflare reports an absurd number of pages. */
const MAX_ZONE_PAGES = 100;
const TRAFFIC_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Keeps the start of a window inside what the zone keeps while the request is on its way. */
const RETENTION_MARGIN_MS = 60 * 60 * 1000;

/** Cloudflare answered with an error, or did not answer (status 0: timeout or network error). */
export class CloudflareApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'CloudflareApiError';
    this.status = status;
  }
}

/**
 * The token endpoint failed, but not because of the approval: a changed client secret, a
 * server error or no answer (status 0). No CloudflareApiError on purpose: a 401 here is about
 * our client and must not look like an access that the user ended.
 */
export class CloudflareTokenEndpointError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Cloudflare token endpoint error ${status}`);
    this.name = 'CloudflareTokenEndpointError';
    this.status = status;
  }
}

/** The user revoked access or the refresh token expired (`invalid_grant`). */
export class CloudflareGrantRevokedError extends Error {
  constructor() {
    super('Cloudflare grant revoked');
    this.name = 'CloudflareGrantRevokedError';
  }
}

/**
 * - `not_configured`: the OAuth client is missing (self-host), or the token key is missing or wrong.
 * - `disabled`: configured, but the kill switch CLOUDFLARE_ANALYTICS_ENABLED is not "1".
 * - `enabled`: configured and switched on.
 */
export type CloudflareState = 'enabled' | 'disabled' | 'not_configured';

let badKeyLogged = false;

/** A wrong key would fail only after the user approved, so it counts as no key. */
function hasTokenKey(): boolean {
  const key = process.env.CLOUDFLARE_TOKEN_KEY;
  if (!key) return false;
  if (/^[0-9a-f]{64}$/i.test(key)) return true;
  if (!badKeyLogged) log.warn('CLOUDFLARE_TOKEN_KEY is not 64 hex characters, Cloudflare is off');
  badKeyLogged = true;
  return false;
}

export function cloudflareState(): CloudflareState {
  const configured =
    Boolean(process.env.CLOUDFLARE_OAUTH_CLIENT_ID && process.env.CLOUDFLARE_OAUTH_CLIENT_SECRET) &&
    hasTokenKey();
  if (!configured) return 'not_configured';
  return process.env.CLOUDFLARE_ANALYTICS_ENABLED === '1' ? 'enabled' : 'disabled';
}

function clientCredentials(): { id: string; secret: string } {
  const id = process.env.CLOUDFLARE_OAUTH_CLIENT_ID;
  const secret = process.env.CLOUDFLARE_OAUTH_CLIENT_SECRET;
  if (!id || !secret) throw new Error('Cloudflare OAuth client is not configured');
  return { id, secret };
}

export function buildAuthUrl(state: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: clientCredentials().id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

/** fetch with a timeout. A network error or timeout becomes CloudflareApiError(0). */
async function send(url: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    // The original error text is dropped on purpose: it could echo request data.
    throw new CloudflareApiError(
      0,
      timedOut ? 'Cloudflare request timed out' : 'Cloudflare request failed',
    );
  }
}

/** The pause after a 429: Retry-After in seconds, or the default. */
function rateLimitPause(res: Response): number {
  const header = res.headers.get('retry-after') ?? '';
  if (!/^\d+$/.test(header)) return RETRY_PAUSES.rateLimitMs;
  const asked = Math.max(Number(header) * 1000, RETRY_PAUSES.errorMs);
  return Math.min(asked, RETRY_PAUSES.maxRetryAfterMs);
}

/**
 * A read, repeated once after a pause when Cloudflare did not answer, limits the rate or has a
 * server error. Never use it for the token endpoint: when the answer to a refresh was lost,
 * the old refresh token is used up, and a second use ends the whole approval.
 */
async function sendRead(
  url: string,
  init: RequestInit,
  { timeoutMs, maxPauseMs = Infinity }: ReadOptions & { timeoutMs?: number } = {},
): Promise<Response> {
  let pauseMs = RETRY_PAUSES.errorMs;
  try {
    const res = await send(url, init, timeoutMs);
    if (res.status !== 429 && res.status < 500) return res;
    if (res.status === 429) pauseMs = rateLimitPause(res);
    if (pauseMs > maxPauseMs) return res;
  } catch {
    // No answer: `send` throws for nothing else.
  }
  await new Promise<void>((resolve) => setTimeout(resolve, pauseMs));
  return send(url, init, timeoutMs);
}

function failure(res: Response): CloudflareApiError {
  return new CloudflareApiError(res.status, `Cloudflare API error ${res.status}`);
}

/** A 2xx body that is not JSON or does not match the schema. No raw body in the message. */
function malformed(): CloudflareApiError {
  return new CloudflareApiError(502, 'Unexpected response from Cloudflare');
}

async function parseBody<S extends z.ZodTypeAny>(res: Response, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    throw malformed();
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw malformed();
  return parsed.data;
}

const oauthErrorSchema = z.object({ error: z.string() });

async function isInvalidGrant(res: Response): Promise<boolean> {
  try {
    const parsed = oauthErrorSchema.safeParse(await res.json());
    return parsed.success && parsed.data.error === 'invalid_grant';
  } catch {
    return false;
  }
}

/** A form post to an OAuth endpoint. The client authenticates with client_secret_basic. */
async function postForm(
  url: string,
  form: Record<string, string>,
  timeoutMs?: number,
): Promise<Response> {
  const { id, secret } = clientCredentials();
  const basic = Buffer.from(`${id}:${secret}`).toString('base64');
  return send(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams(form).toString(),
    },
    timeoutMs,
  );
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresInS: number;
  /** The granted scopes, separated by spaces, or null when Cloudflare does not name them. */
  scope: string | null;
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).nullish(),
  expires_in: z.number().positive(),
  scope: z.string().nullish(),
});

/** One request, never repeated: see `sendRead`. */
async function tokenRequest(form: Record<string, string>, timeoutMs: number): Promise<TokenSet> {
  try {
    const res = await postForm(TOKEN_URL, form, timeoutMs);
    if (!res.ok) {
      if (await isInvalidGrant(res)) throw new CloudflareGrantRevokedError();
      throw failure(res);
    }
    const body = await parseBody(res, tokenResponseSchema);
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? null,
      expiresInS: body.expires_in,
      scope: body.scope ?? null,
    };
  } catch (err) {
    if (err instanceof CloudflareApiError) throw new CloudflareTokenEndpointError(err.status);
    throw err;
  }
}

/** A browser waits for it, and a lost answer costs only a new click. So it gets less time. */
export async function exchangeCode(code: string, redirectUri: string): Promise<TokenSet> {
  const form = { grant_type: 'authorization_code', code, redirect_uri: redirectUri };
  return tokenRequest(form, TIMEOUT_MS);
}

export async function refreshTokens(refreshToken: string): Promise<TokenSet> {
  return tokenRequest(
    { grant_type: 'refresh_token', refresh_token: refreshToken },
    REFRESH_TIMEOUT_MS,
  );
}

/** Best effort. Never throws: a failure is logged with its status, 0 for no answer. */
export async function revokeToken(token: string): Promise<void> {
  try {
    const res = await postForm(REVOKE_URL, { token });
    if (!res.ok) log.warn({ status: res.status }, 'Cloudflare refused to revoke a token');
  } catch (err) {
    const status = err instanceof CloudflareApiError ? err.status : null;
    log.warn({ status }, 'revoking a Cloudflare token failed');
  }
}

function bearer(accessToken: string): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}` };
}

export async function readIdentity(
  accessToken: string,
  options?: ReadOptions,
): Promise<{ sub: string }> {
  const res = await sendRead(USERINFO_URL, { headers: bearer(accessToken) }, options);
  if (!res.ok) throw failure(res);
  const { sub } = await parseBody(res, z.object({ sub: z.string().min(1) }));
  return { sub };
}

export interface CfZone {
  zoneId: string;
  name: string;
  plan: string | null;
  accountId: string;
  accountName: string;
}

const zonesResponseSchema = z.object({
  success: z.boolean().optional(),
  result: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      status: z.string(),
      plan: z.object({ name: z.string() }).nullish(),
      account: z.object({ id: z.string(), name: z.string() }),
    }),
  ),
  // An account without zones answers 0 pages.
  result_info: z.object({ total_pages: z.number().int().nonnegative() }).partial().optional(),
});

/** The active zones of the user, all pages of 50. */
export async function listZones(accessToken: string, options?: ReadOptions): Promise<CfZone[]> {
  const zones: CfZone[] = [];
  let totalPages = 1;
  for (let page = 1; page <= Math.min(totalPages, MAX_ZONE_PAGES); page++) {
    const query = new URLSearchParams({
      status: 'active',
      per_page: String(ZONES_PER_PAGE),
      page: String(page),
    });
    const res = await sendRead(
      `${API_URL}/zones?${query.toString()}`,
      { headers: bearer(accessToken) },
      options,
    );
    if (!res.ok) throw failure(res);
    const body = await parseBody(res, zonesResponseSchema);
    if (body.success === false) throw new CloudflareApiError(res.status, 'Cloudflare API error');
    totalPages = body.result_info?.total_pages ?? 1;
    for (const z of body.result) {
      if (z.status !== 'active') continue;
      zones.push({
        zoneId: z.id,
        name: z.name,
        plan: z.plan?.name ?? null,
        accountId: z.account.id,
        accountName: z.account.name,
      });
    }
  }
  return zones;
}

/** The data of a GraphQL answer. Cloudflare answers HTTP 200 also for an error. */
async function graphql<S extends z.ZodTypeAny>(
  accessToken: string,
  query: string,
  variables: Record<string, unknown>,
  schema: S,
): Promise<z.infer<S>> {
  const res = await sendRead(
    `${API_URL}/graphql`,
    {
      method: 'POST',
      headers: { ...bearer(accessToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    },
    { timeoutMs: GRAPHQL_TIMEOUT_MS },
  );
  if (!res.ok) throw failure(res);
  const envelope = await parseBody(
    res,
    z.object({ data: z.unknown().nullish(), errors: z.array(z.unknown()).nullish() }),
  );
  // The error texts are dropped: they can echo the query.
  if (envelope.errors && envelope.errors.length > 0) {
    throw new CloudflareApiError(res.status, 'Cloudflare GraphQL error');
  }
  const parsed = schema.safeParse(envelope.data);
  if (!parsed.success) throw malformed();
  return parsed.data;
}

export interface ZoneLimits {
  notOlderThanS: number;
  maxPageSize: number;
}

const LIMITS_QUERY = `query ($z: String!) {
  viewer { zones(filter: { zoneTag: $z }) {
    settings { httpRequestsAdaptiveGroups { enabled notOlderThan maxPageSize maxDuration } }
  } }
}`;

const limitsSchema = z.object({
  viewer: z.object({
    zones: z.array(
      z.object({
        settings: z.object({
          httpRequestsAdaptiveGroups: z.object({
            enabled: z.boolean(),
            notOlderThan: z.number(),
            maxPageSize: z.number(),
            maxDuration: z.number().nullish(),
          }),
        }),
      }),
    ),
  }),
});

/** What the plan of the zone allows. Throws when the zone is not visible or has no analytics. */
export async function readZoneLimits(accessToken: string, zoneId: string): Promise<ZoneLimits> {
  const data = await graphql(accessToken, LIMITS_QUERY, { z: zoneId }, limitsSchema);
  const zone = data.viewer.zones[0];
  if (!zone) throw new CloudflareApiError(200, 'Cloudflare zone not found');
  const limits = zone.settings.httpRequestsAdaptiveGroups;
  if (!limits.enabled) throw new CloudflareApiError(200, 'Cloudflare analytics is not enabled');
  return { notOlderThanS: limits.notOlderThan, maxPageSize: limits.maxPageSize };
}

const ROWS_QUERY = `query ($z: String!, $f: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!, $l: Int!) {
  viewer { zones(filter: { zoneTag: $z }) {
    g: httpRequestsAdaptiveGroups(limit: $l, filter: $f) {
      count avg { sampleInterval }
      dimensions { clientRequestPath userAgent clientIP verifiedBotCategory edgeResponseStatus originResponseStatus edgeResponseContentTypeName securitySource }
    } } }
}`;

const text = z
  .string()
  .nullish()
  .transform((v) => v ?? '');
const num = (fallback: number) =>
  z
    .number()
    .nullish()
    .transform((v) => v ?? fallback);

const rowsSchema = z.object({
  viewer: z.object({
    zones: z.array(
      z.object({
        g: z.array(
          z.object({
            count: z.number(),
            avg: z.object({ sampleInterval: num(1) }).nullish(),
            dimensions: z.object({
              clientRequestPath: text,
              userAgent: text,
              clientIP: text,
              verifiedBotCategory: text,
              edgeResponseStatus: num(0),
              originResponseStatus: num(0),
              edgeResponseContentTypeName: text,
              securitySource: text,
            }),
          }),
        ),
      }),
    ),
  }),
});

/** Whole seconds: Cloudflare takes an RFC 3339 time. */
function isoSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export interface BotRowQuery {
  zoneId: string;
  hosts: string[];
  from: Date;
  to: Date;
  limit: number;
}

/**
 * The GET requests of the known bots to the hosts in a window, grouped by the fields of CfRow.
 * `count` is already scaled up for sampling by Cloudflare: it is not multiplied again.
 */
export async function queryBotRows(accessToken: string, q: BotRowQuery): Promise<CfRow[]> {
  const filter = {
    datetime_geq: isoSeconds(q.from),
    datetime_lt: isoSeconds(q.to),
    requestSource: 'eyeball',
    clientRequestHTTPMethodName: 'GET',
    clientRequestHTTPHost_in: q.hosts,
    OR: AI_BOT_CATALOG.map((b) => ({ userAgent_like: `%${b.id}%` })),
  };
  const data = await graphql(
    accessToken,
    ROWS_QUERY,
    { z: q.zoneId, f: filter, l: q.limit },
    rowsSchema,
  );
  return (data.viewer.zones[0]?.g ?? []).map((r) => ({
    path: r.dimensions.clientRequestPath,
    userAgent: r.dimensions.userAgent,
    clientIp: r.dimensions.clientIP,
    botCategory: r.dimensions.verifiedBotCategory,
    status: r.dimensions.edgeResponseStatus,
    originStatus: r.dimensions.originResponseStatus,
    contentType: r.dimensions.edgeResponseContentTypeName,
    securitySource: r.dimensions.securitySource,
    count: r.count,
    sampleInterval: r.avg?.sampleInterval ?? 1,
  }));
}

const TRAFFIC_QUERY = `query ($z: String!, $f: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!, $l: Int!) {
  viewer { zones(filter: { zoneTag: $z }) {
    g: httpRequestsAdaptiveGroups(limit: $l, filter: $f) { count }
  } }
}`;

const trafficSchema = z.object({
  viewer: z.object({ zones: z.array(z.object({ g: z.array(z.object({ count: z.number() })) })) }),
});

/**
 * True when the hosts had any request, from anyone, in the last 7 days, or in the time that
 * the zone keeps when that is shorter: Cloudflare refuses an older start.
 */
export async function hostHasTraffic(
  accessToken: string,
  zoneId: string,
  hosts: string[],
  now: Date,
  notOlderThanS: number,
): Promise<boolean> {
  const windowMs = Math.min(TRAFFIC_WINDOW_MS, notOlderThanS * 1000 - RETENTION_MARGIN_MS);
  const filter = {
    datetime_geq: isoSeconds(new Date(now.getTime() - windowMs)),
    datetime_lt: isoSeconds(now),
    clientRequestHTTPHost_in: hosts,
  };
  const data = await graphql(
    accessToken,
    TRAFFIC_QUERY,
    { z: zoneId, f: filter, l: 1 },
    trafficSchema,
  );
  return (data.viewer.zones[0]?.g.length ?? 0) > 0;
}
