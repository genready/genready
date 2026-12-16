/**
 * The only module that talks to Google for Search Console: OAuth token
 * endpoints and the Search Console API.
 *
 * Rules: a token (refresh or access) never appears in an error message or a
 * log line. Error messages carry the HTTP status and Google's own message only.
 */
import { z } from 'zod';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const SITES_URL = 'https://www.googleapis.com/webmasters/v3/sites';
export const WEBMASTERS_READONLY_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const SCOPE = `${WEBMASTERS_READONLY_SCOPE} openid email`;
const TIMEOUT_MS = 10_000;

// The result of scripts/gsc-probe.ts on 2026-12-11 (sc-domain:genready.ai, web type, generativeAi scope):
// date, page, and the page includingRegex filter all answer 200. Update from the probe if Google changes.
export const GSC_CAPABILITIES = {
  dateWithAi: true,
  pageWithAi: true,
  pageFilterWithAi: true,
} as const;

/** Google answered with a non-2xx status, or did not answer (status 0: timeout or network error). */
export class GoogleApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
  }
}

/** The user revoked access or the refresh token expired (`invalid_grant`). */
export class GrantRevokedError extends Error {
  constructor() {
    super('Google grant revoked');
    this.name = 'GrantRevokedError';
  }
}

/**
 * - `not_configured`: a Google variable or the token key is missing (self-host).
 * - `disabled`: configured, but the kill switch SEARCH_CONSOLE_ENABLED is not "1".
 * - `enabled`: configured and switched on.
 */
export type SearchConsoleState = 'enabled' | 'disabled' | 'not_configured';

export function searchConsoleState(): SearchConsoleState {
  const configured = Boolean(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.SEARCH_CONSOLE_TOKEN_KEY,
  );
  if (!configured) return 'not_configured';
  return process.env.SEARCH_CONSOLE_ENABLED === '1' ? 'enabled' : 'disabled';
}

/**
 * True only when Search Console is configured AND switched on. Every route,
 * the sync job, the link refresh and Search Console verification check this.
 */
export function isSearchConsoleConfigured(): boolean {
  return searchConsoleState() === 'enabled';
}

function clientCredentials(): { client_id: string; client_secret: string } {
  const client_id = process.env.GOOGLE_CLIENT_ID;
  const client_secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!client_id || !client_secret) throw new Error('Google OAuth client is not configured');
  return { client_id, client_secret };
}

export function buildAuthUrl(state: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: clientCredentials().client_id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

const errorBodySchema = z
  .object({
    error: z.union([z.string(), z.object({ message: z.string().optional() })]).optional(),
  })
  .passthrough();

async function readErrorBody(res: Response): Promise<{ code?: string; message?: string }> {
  try {
    const parsed = errorBodySchema.safeParse(await res.json());
    if (!parsed.success) return {};
    const { error } = parsed.data;
    if (typeof error === 'string') return { code: error };
    return { message: error?.message };
  } catch {
    return {};
  }
}

/** fetch with a timeout. A network error or timeout becomes GoogleApiError(0). */
async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    // The original error text is dropped on purpose: it could echo request data.
    throw new GoogleApiError(0, timedOut ? 'Google request timed out' : 'Google request failed');
  }
}

async function failure(res: Response): Promise<GoogleApiError> {
  const { code, message } = await readErrorBody(res);
  const detail = message ?? code;
  return new GoogleApiError(
    res.status,
    `Google API error ${res.status}${detail ? `: ${detail}` : ''}`,
  );
}

/** A 2xx body that is not JSON or does not match the schema. No raw body in the message. */
function malformed(): GoogleApiError {
  return new GoogleApiError(502, 'Unexpected response from Google');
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

async function postForm(url: string, form: Record<string, string>): Promise<Response> {
  return send(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
}

const idTokenPayloadSchema = z.object({ sub: z.string(), email: z.string() });

const exchangeResponseSchema = z.object({
  refresh_token: z.string().optional(),
  id_token: z.string().optional(),
  /** Space-separated scopes the user actually granted. A user can untick one. */
  scope: z.string().optional(),
});

function decodeIdToken(idToken: string): { sub: string; email: string } {
  const segment = idToken.split('.')[1];
  if (!segment) throw malformed();
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    throw malformed();
  }
  const parsed = idTokenPayloadSchema.safeParse(payload);
  if (!parsed.success) throw malformed();
  return parsed.data;
}

export async function exchangeCode(
  code: string,
  redirectUri: string,
): Promise<{ refreshToken: string; sub: string; email: string; scope?: string }> {
  const res = await postForm(TOKEN_URL, {
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    ...clientCredentials(),
  });
  if (!res.ok) throw await failure(res);
  const body = await parseBody(res, exchangeResponseSchema);
  if (!body.refresh_token) throw new Error('Google returned no refresh token');
  // The id_token comes straight from Google's token endpoint over TLS, so the
  // signature is not checked here.
  if (!body.id_token) throw malformed();
  const { sub, email } = decodeIdToken(body.id_token);
  return { refreshToken: body.refresh_token, sub, email, scope: body.scope };
}

const accessTokenResponseSchema = z.object({ access_token: z.string() });

export async function getAccessToken(refreshToken: string): Promise<string> {
  const res = await postForm(TOKEN_URL, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    ...clientCredentials(),
  });
  if (!res.ok) {
    const { code } = await readErrorBody(res.clone());
    if (code === 'invalid_grant') throw new GrantRevokedError();
    throw await failure(res);
  }
  return (await parseBody(res, accessTokenResponseSchema)).access_token;
}

const sitesResponseSchema = z.object({
  siteEntry: z.array(z.object({ siteUrl: z.string(), permissionLevel: z.string() })).optional(),
});

export async function listSites(
  accessToken: string,
): Promise<{ siteUrl: string; permissionLevel: string }[]> {
  const res = await send(SITES_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw await failure(res);
  const body = await parseBody(res, sitesResponseSchema);
  return (body.siteEntry ?? []).map(({ siteUrl, permissionLevel }) => ({
    siteUrl,
    permissionLevel,
  }));
}

export interface AnalyticsQuery {
  startDate: string;
  endDate: string;
  scope: 'overall' | 'generativeAi';
  dimensions?: ('date' | 'page' | 'query' | 'country')[];
  pageRegex?: string;
  pageEquals?: string;
  rowLimit?: number;
}

const analyticsResponseSchema = z.object({
  rows: z
    .array(
      z.object({
        keys: z.array(z.string()).default([]),
        clicks: z.number(),
        impressions: z.number(),
      }),
    )
    .optional(),
});

function pageFilter(
  q: AnalyticsQuery,
): { dimension: 'page'; operator: string; expression: string } | null {
  if (q.pageRegex)
    return { dimension: 'page', operator: 'includingRegex', expression: q.pageRegex };
  if (q.pageEquals) return { dimension: 'page', operator: 'equals', expression: q.pageEquals };
  return null;
}

export async function queryAnalytics(
  accessToken: string,
  siteUrl: string,
  q: AnalyticsQuery,
): Promise<{ keys: string[]; clicks: number; impressions: number }[]> {
  const filter = pageFilter(q);
  const body = {
    startDate: q.startDate,
    endDate: q.endDate,
    type: 'web',
    dataState: 'final',
    scope: q.scope,
    ...(q.dimensions ? { dimensions: q.dimensions } : {}),
    ...(q.rowLimit !== undefined ? { rowLimit: q.rowLimit } : {}),
    ...(filter ? { dimensionFilterGroups: [{ filters: [filter] }] } : {}),
  };
  const res = await send(`${SITES_URL}/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await failure(res);
  const parsed = await parseBody(res, analyticsResponseSchema);
  return (parsed.rows ?? []).map(({ keys, clicks, impressions }) => ({
    keys,
    clicks,
    impressions,
  }));
}

/** Best effort. Never throws. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await postForm(REVOKE_URL, { token });
  } catch {
    // Revoking is best effort: the connection is removed locally either way.
  }
}
