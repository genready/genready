import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  GSC_CAPABILITIES,
  GoogleApiError,
  GrantRevokedError,
  buildAuthUrl,
  exchangeCode,
  getAccessToken,
  isSearchConsoleConfigured,
  searchConsoleState,
  listSites,
  queryAnalytics,
  revokeToken,
} from './googleClient';

const REFRESH = 'refresh-secret-abc123';
const ACCESS = 'access-secret-xyz789';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function idToken(payload: unknown): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  return `${b64({ alg: 'RS256' })}.${b64(payload)}.sig`;
}

function expectMalformed(err: unknown, secret?: string): void {
  expect(err).toBeInstanceOf(GoogleApiError);
  expect((err as GoogleApiError).status).toBe(502);
  expect((err as GoogleApiError).message).toBe('Unexpected response from Google');
  if (secret) expect((err as GoogleApiError).message).not.toContain(secret);
}

let fetchMock: ReturnType<typeof vi.fn>;
const ENV_KEYS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SEARCH_CONSOLE_TOKEN_KEY'] as const;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of [...ENV_KEYS, 'SEARCH_CONSOLE_ENABLED']) savedEnv[k] = process.env[k];
  process.env.SEARCH_CONSOLE_ENABLED = '1';
  process.env.GOOGLE_CLIENT_ID = 'client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
  process.env.SEARCH_CONSOLE_TOKEN_KEY = 'token-key';
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  for (const k of [...ENV_KEYS, 'SEARCH_CONSOLE_ENABLED']) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.unstubAllGlobals();
});

describe('isSearchConsoleConfigured', () => {
  it('is true when all three variables are set and SEARCH_CONSOLE_ENABLED is 1', () => {
    expect(isSearchConsoleConfigured()).toBe(true);
    expect(searchConsoleState()).toBe('enabled');
  });

  it.each(ENV_KEYS)('is false when %s is missing', (key) => {
    delete process.env[key];
    expect(isSearchConsoleConfigured()).toBe(false);
    expect(searchConsoleState()).toBe('not_configured');
  });

  it.each([undefined, '', '0', 'true', 'yes'])(
    'is false (disabled) when SEARCH_CONSOLE_ENABLED is %s',
    (value) => {
      if (value === undefined) delete process.env.SEARCH_CONSOLE_ENABLED;
      else process.env.SEARCH_CONSOLE_ENABLED = value;
      expect(isSearchConsoleConfigured()).toBe(false);
      expect(searchConsoleState()).toBe('disabled');
    },
  );

  it('is not_configured, not disabled, when config is missing and the switch is off', () => {
    delete process.env.SEARCH_CONSOLE_ENABLED;
    delete process.env.GOOGLE_CLIENT_ID;
    expect(searchConsoleState()).toBe('not_configured');
  });
});

describe('GSC_CAPABILITIES', () => {
  it('has the three capability flags', () => {
    expect(Object.keys(GSC_CAPABILITIES).sort()).toEqual([
      'dateWithAi',
      'pageFilterWithAi',
      'pageWithAi',
    ]);
  });

  it('holds the result of the 2026-12-11 probe on sc-domain:genready.ai', () => {
    expect(GSC_CAPABILITIES).toEqual({
      dateWithAi: true,
      pageWithAi: true,
      pageFilterWithAi: true,
    });
  });
});

describe('buildAuthUrl', () => {
  it('builds the Google consent URL with the exact parameters', () => {
    const url = new URL(buildAuthUrl('state-123', 'https://genready.ai/cb'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    const p = url.searchParams;
    expect(p.get('client_id')).toBe('client-id');
    expect(p.get('redirect_uri')).toBe('https://genready.ai/cb');
    expect(p.get('response_type')).toBe('code');
    expect(p.get('scope')).toBe('https://www.googleapis.com/auth/webmasters.readonly openid email');
    expect(p.get('access_type')).toBe('offline');
    expect(p.get('prompt')).toBe('consent');
    expect(p.get('include_granted_scopes')).toBe('false');
    expect(p.get('state')).toBe('state-123');
  });
});

describe('exchangeCode', () => {
  it('returns refresh token, sub and email from the id_token', async () => {
    fetchMock.mockResolvedValue(
      json({
        access_token: ACCESS,
        refresh_token: REFRESH,
        id_token: idToken({ sub: 'google-sub-1', email: 'a@example.com', extra: 1 }),
      }),
    );
    const out = await exchangeCode('the-code', 'https://genready.ai/cb');
    expect(out).toEqual({
      refreshToken: REFRESH,
      sub: 'google-sub-1',
      email: 'a@example.com',
      scope: undefined,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(init.method).toBe('POST');
    const body = new URLSearchParams(init.body as string);
    expect(body.get('code')).toBe('the-code');
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('redirect_uri')).toBe('https://genready.ai/cb');
    expect(body.get('client_id')).toBe('client-id');
    expect(body.get('client_secret')).toBe('client-secret');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns the granted scope string so the caller can check it', async () => {
    const scope = 'openid https://www.googleapis.com/auth/webmasters.readonly email';
    fetchMock.mockResolvedValue(
      json({
        refresh_token: REFRESH,
        scope,
        id_token: idToken({ sub: 's', email: 'a@example.com' }),
      }),
    );
    const out = await exchangeCode('c', 'https://x/cb');
    expect(out.scope).toBe(scope);
  });

  it('throws a plain Error when Google returns no refresh token', async () => {
    fetchMock.mockResolvedValue(
      json({ access_token: ACCESS, id_token: idToken({ sub: 's', email: 'a@example.com' }) }),
    );
    const err = await exchangeCode('c', 'https://x/cb').catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(GoogleApiError);
    expect(err.message).toBe('Google returned no refresh token');
  });

  it('rejects an id_token without an email', async () => {
    fetchMock.mockResolvedValue(json({ refresh_token: REFRESH, id_token: idToken({ sub: 's' }) }));
    const err = await exchangeCode('c', 'https://x/cb').catch((e) => e);
    expectMalformed(err, REFRESH);
  });

  it('rejects a malformed id_token', async () => {
    fetchMock.mockResolvedValue(json({ refresh_token: REFRESH, id_token: 'not-a-jwt' }));
    const err = await exchangeCode('c', 'https://x/cb').catch((e) => e);
    expectMalformed(err, REFRESH);
  });

  it('throws GoogleApiError 502 when the response has no id_token', async () => {
    fetchMock.mockResolvedValue(json({ refresh_token: REFRESH }));
    const err = await exchangeCode('c', 'https://x/cb').catch((e) => e);
    expectMalformed(err, REFRESH);
  });

  it('throws GoogleApiError 502 when a 2xx body is not JSON', async () => {
    fetchMock.mockResolvedValue(new Response('<html>oops</html>', { status: 200 }));
    const err = await exchangeCode('c', 'https://x/cb').catch((e) => e);
    expectMalformed(err);
  });

  it('throws GoogleApiError with the status on a failed exchange', async () => {
    fetchMock.mockResolvedValue(json({ error: 'invalid_client' }, 401));
    const err = await exchangeCode('c', 'https://x/cb').catch((e) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err.status).toBe(401);
  });
});

describe('getAccessToken', () => {
  it('returns the access token', async () => {
    fetchMock.mockResolvedValue(json({ access_token: ACCESS, expires_in: 3599 }));
    await expect(getAccessToken(REFRESH)).resolves.toBe(ACCESS);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    const body = new URLSearchParams(init.body as string);
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe(REFRESH);
  });

  it('throws GoogleApiError 502 when access_token is missing', async () => {
    fetchMock.mockResolvedValue(json({ expires_in: 3599 }));
    const err = await getAccessToken(REFRESH).catch((e) => e);
    expectMalformed(err, REFRESH);
  });

  it('throws GrantRevokedError on invalid_grant', async () => {
    fetchMock.mockResolvedValue(
      json(
        { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' },
        400,
      ),
    );
    const err = await getAccessToken(REFRESH).catch((e) => e);
    expect(err).toBeInstanceOf(GrantRevokedError);
    expect(err).not.toBeInstanceOf(GoogleApiError);
    expect(err.message).not.toContain(REFRESH);
  });

  it('throws GoogleApiError on other failures and never leaks the refresh token', async () => {
    fetchMock.mockResolvedValue(
      json({ error: 'server_error', error_description: `bad ${REFRESH}` }, 500),
    );
    const err = await getAccessToken(REFRESH).catch((e) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err.status).toBe(500);
    expect(err.message).not.toContain(REFRESH);
  });

  it('throws GoogleApiError with status 0 when the request times out', async () => {
    fetchMock.mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));
    const err = await getAccessToken(REFRESH).catch((e) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err.status).toBe(0);
    expect(err.message).not.toContain(REFRESH);
  });

  it('throws GoogleApiError with status 0 on a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError(`fetch failed for ${REFRESH}`));
    const err = await getAccessToken(REFRESH).catch((e) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err.status).toBe(0);
    expect(err.message).not.toContain(REFRESH);
  });
});

describe('listSites', () => {
  it('returns siteUrl and permissionLevel for each entry', async () => {
    fetchMock.mockResolvedValue(
      json({
        siteEntry: [
          { siteUrl: 'sc-domain:genready.ai', permissionLevel: 'siteOwner' },
          { siteUrl: 'https://a.com/', permissionLevel: 'siteRestrictedUser' },
        ],
      }),
    );
    await expect(listSites(ACCESS)).resolves.toEqual([
      { siteUrl: 'sc-domain:genready.ai', permissionLevel: 'siteOwner' },
      { siteUrl: 'https://a.com/', permissionLevel: 'siteRestrictedUser' },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://www.googleapis.com/webmasters/v3/sites');
    expect(init.headers.Authorization).toBe(`Bearer ${ACCESS}`);
  });

  it('throws GoogleApiError 502 on a malformed 2xx body', async () => {
    fetchMock.mockResolvedValue(json({ siteEntry: [{ siteUrl: 42 }] }));
    const err = await listSites(ACCESS).catch((e) => e);
    expectMalformed(err, ACCESS);
  });

  it('returns [] when siteEntry is missing', async () => {
    fetchMock.mockResolvedValue(json({}));
    await expect(listSites(ACCESS)).resolves.toEqual([]);
  });

  it('throws GoogleApiError with the Google message and no token', async () => {
    fetchMock.mockResolvedValue(json({ error: { code: 403, message: 'Forbidden thing' } }, 403));
    const err = await listSites(ACCESS).catch((e) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err.status).toBe(403);
    expect(err.message).toContain('403');
    expect(err.message).toContain('Forbidden thing');
    expect(err.message).not.toContain(ACCESS);
  });
});

describe('queryAnalytics', () => {
  const base = { startDate: '2026-11-01', endDate: '2026-11-28', scope: 'overall' as const };

  function sentBody(): any {
    return JSON.parse(fetchMock.mock.calls[0][1].body as string);
  }

  it('returns [] when Google returns no rows', async () => {
    fetchMock.mockResolvedValue(json({ responseAggregationType: 'auto' }));
    await expect(queryAnalytics(ACCESS, 'sc-domain:genready.ai', base)).resolves.toEqual([]);
  });

  it('returns only keys, clicks and impressions, defaulting keys to []', async () => {
    fetchMock.mockResolvedValue(
      json({
        rows: [
          { keys: ['2026-11-01'], clicks: 3, impressions: 40, ctr: 0.075, position: 4.2 },
          { clicks: 5, impressions: 60, ctr: 0.08 },
        ],
      }),
    );
    await expect(
      queryAnalytics(ACCESS, 'sc-domain:genready.ai', { ...base, dimensions: ['date'] }),
    ).resolves.toEqual([
      { keys: ['2026-11-01'], clicks: 3, impressions: 40 },
      { keys: [], clicks: 5, impressions: 60 },
    ]);
  });

  it('posts to the encoded site URL with the fixed fields', async () => {
    fetchMock.mockResolvedValue(json({}));
    await queryAnalytics(ACCESS, 'https://a.com/', { ...base, scope: 'generativeAi' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent('https://a.com/')}/searchAnalytics/query`,
    );
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${ACCESS}`);
    expect(sentBody()).toEqual({
      startDate: '2026-11-01',
      endDate: '2026-11-28',
      type: 'web',
      dataState: 'final',
      scope: 'generativeAi',
    });
  });

  it('sends dimensions and rowLimit only when set', async () => {
    fetchMock.mockResolvedValue(json({}));
    await queryAnalytics(ACCESS, 's', { ...base, dimensions: ['date', 'page'], rowLimit: 500 });
    expect(sentBody().dimensions).toEqual(['date', 'page']);
    expect(sentBody().rowLimit).toBe(500);
  });

  it('sends includingRegex when pageRegex is set', async () => {
    fetchMock.mockResolvedValue(json({}));
    await queryAnalytics(ACCESS, 's', { ...base, pageRegex: '^https://a\\.com/blog/' });
    expect(sentBody().dimensionFilterGroups).toEqual([
      {
        filters: [
          { dimension: 'page', operator: 'includingRegex', expression: '^https://a\\.com/blog/' },
        ],
      },
    ]);
  });

  it('sends equals when pageEquals is set', async () => {
    fetchMock.mockResolvedValue(json({}));
    await queryAnalytics(ACCESS, 's', { ...base, pageEquals: 'https://a.com/x' });
    expect(sentBody().dimensionFilterGroups).toEqual([
      { filters: [{ dimension: 'page', operator: 'equals', expression: 'https://a.com/x' }] },
    ]);
  });

  it('throws GoogleApiError 502 on a malformed 2xx body', async () => {
    fetchMock.mockResolvedValue(json({ rows: [{ keys: ['x'], clicks: 'many', impressions: 1 }] }));
    const err = await queryAnalytics(ACCESS, 's', base).catch((e) => e);
    expectMalformed(err, ACCESS);
  });

  it('throws GoogleApiError with status 429', async () => {
    fetchMock.mockResolvedValue(json({ error: { message: 'Quota exceeded' } }, 429));
    const err = await queryAnalytics(ACCESS, 's', base).catch((e) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err.status).toBe(429);
    expect(err.message).toContain('Quota exceeded');
    expect(err.message).not.toContain(ACCESS);
  });

  it('throws GoogleApiError with status 0 on timeout', async () => {
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    const err = await queryAnalytics(ACCESS, 's', base).catch((e) => e);
    expect(err).toBeInstanceOf(GoogleApiError);
    expect(err.status).toBe(0);
  });
});

describe('revokeToken', () => {
  it('posts the token form-encoded', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    await expect(revokeToken(REFRESH)).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/revoke');
    expect(init.method).toBe('POST');
    expect(new URLSearchParams(init.body as string).get('token')).toBe(REFRESH);
  });

  it('swallows a network error', async () => {
    fetchMock.mockRejectedValue(new Error('boom'));
    await expect(revokeToken(REFRESH)).resolves.toBeUndefined();
  });

  it('swallows a non-2xx response', async () => {
    fetchMock.mockResolvedValue(json({ error: 'invalid_token' }, 400));
    await expect(revokeToken(REFRESH)).resolves.toBeUndefined();
  });
});
