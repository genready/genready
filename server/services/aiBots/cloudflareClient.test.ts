import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AI_BOT_CATALOG } from '@shared/aiBots';

const logged = vi.hoisted(() => [] as unknown[]);
vi.mock('../../utils/logger', () => {
  const write = (...args: unknown[]) => void logged.push(args);
  return { createLogger: () => ({ info: write, warn: write, error: write, debug: write }) };
});

import {
  BROWSER_READ,
  CloudflareApiError,
  CloudflareGrantRevokedError,
  CloudflareTokenEndpointError,
  RETRY_PAUSES,
  buildAuthUrl,
  cloudflareState,
  exchangeCode,
  hostHasTraffic,
  listZones,
  queryBotRows,
  readIdentity,
  readZoneLimits,
  refreshTokens,
  revokeToken,
} from './cloudflareClient';

const CODE = 'auth-code-secret-111';
const REFRESH = 'refresh-secret-abc123';
const ACCESS = 'access-secret-xyz789';
const IP = '192.0.2.77';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;
const ENV_KEYS = [
  'CLOUDFLARE_OAUTH_CLIENT_ID',
  'CLOUDFLARE_OAUTH_CLIENT_SECRET',
  'CLOUDFLARE_TOKEN_KEY',
  'CLOUDFLARE_ANALYTICS_ENABLED',
] as const;
const savedEnv: Record<string, string | undefined> = {};
const savedPauses = { ...RETRY_PAUSES };

beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.CLOUDFLARE_OAUTH_CLIENT_ID = 'cf-client-id';
  process.env.CLOUDFLARE_OAUTH_CLIENT_SECRET = 'cf-client-secret';
  process.env.CLOUDFLARE_TOKEN_KEY = 'a'.repeat(64);
  process.env.CLOUDFLARE_ANALYTICS_ENABLED = '1';
  Object.assign(RETRY_PAUSES, { errorMs: 0, rateLimitMs: 0, maxRetryAfterMs: 0 });
  logged.length = 0;
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  Object.assign(RETRY_PAUSES, savedPauses);
  vi.unstubAllGlobals();
});

function sentBody(call = 0): Record<string, unknown> {
  return JSON.parse(fetchMock.mock.calls[call][1].body as string) as Record<string, unknown>;
}

async function catchError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    return err;
  }
  throw new Error('expected an error');
}

function expectNoLeak(err: unknown): void {
  const text = (err as Error).message;
  for (const secret of [CODE, REFRESH, ACCESS, IP, 'cf-client-secret']) {
    expect(text).not.toContain(secret);
  }
}

describe('cloudflareState', () => {
  it('is enabled when configured and switched on', () => {
    expect(cloudflareState()).toBe('enabled');
  });

  it('is disabled when configured and the switch is not 1', () => {
    process.env.CLOUDFLARE_ANALYTICS_ENABLED = '0';
    expect(cloudflareState()).toBe('disabled');
    delete process.env.CLOUDFLARE_ANALYTICS_ENABLED;
    expect(cloudflareState()).toBe('disabled');
  });

  it('is not_configured when a variable or the key is missing', () => {
    for (const k of [
      'CLOUDFLARE_OAUTH_CLIENT_ID',
      'CLOUDFLARE_OAUTH_CLIENT_SECRET',
      'CLOUDFLARE_TOKEN_KEY',
    ]) {
      const saved = process.env[k];
      delete process.env[k];
      expect(cloudflareState()).toBe('not_configured');
      process.env[k] = saved;
    }
    expect(logged).toEqual([]);
  });

  it('is not_configured with a key that is not 64 hex characters, with one warning', () => {
    for (const key of ['a'.repeat(63), 'a'.repeat(65), 'z'.repeat(64), ` ${'a'.repeat(63)}`]) {
      process.env.CLOUDFLARE_TOKEN_KEY = key;
      expect(cloudflareState()).toBe('not_configured');
      expect(JSON.stringify(logged)).not.toContain(key);
    }
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).toContain('CLOUDFLARE_TOKEN_KEY');
    process.env.CLOUDFLARE_TOKEN_KEY = 'Ab'.repeat(32);
    expect(cloudflareState()).toBe('enabled');
  });
});

describe('buildAuthUrl', () => {
  it('asks for read scopes only and not for openid, with the code flow and the state', () => {
    const url = new URL(buildAuthUrl('state-1', 'https://genready.ai/cb'));
    expect(url.origin + url.pathname).toBe('https://dash.cloudflare.com/oauth2/auth');
    expect(url.searchParams.get('scope')).toBe('analytics.read zone.read offline_access');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('client_id')).toBe('cf-client-id');
    expect(url.searchParams.get('redirect_uri')).toBe('https://genready.ai/cb');
    expect(url.searchParams.get('scope')).not.toMatch(/write|edit/);
  });
});

describe('token calls', () => {
  it('exchangeCode sends the code with client_secret_basic and reads the tokens', async () => {
    fetchMock.mockResolvedValue(
      json({
        access_token: ACCESS,
        refresh_token: REFRESH,
        expires_in: 3600,
        scope: 'analytics.read zone.read',
      }),
    );
    const tokens = await exchangeCode(CODE, 'https://genready.ai/cb');
    expect(tokens).toEqual({
      accessToken: ACCESS,
      refreshToken: REFRESH,
      expiresInS: 3600,
      scope: 'analytics.read zone.read',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://dash.cloudflare.com/oauth2/token');
    const basic = Buffer.from('cf-client-id:cf-client-secret').toString('base64');
    expect(init.headers.Authorization).toBe(`Basic ${basic}`);
    const form = new URLSearchParams(init.body as string);
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe(CODE);
    expect(form.get('redirect_uri')).toBe('https://genready.ai/cb');
    expect(form.has('client_secret')).toBe(false);
  });

  it('refreshTokens returns a null refresh token and scope when Cloudflare sends none', async () => {
    fetchMock.mockResolvedValue(json({ access_token: ACCESS, expires_in: 600 }));
    expect(await refreshTokens(REFRESH)).toEqual({
      accessToken: ACCESS,
      refreshToken: null,
      expiresInS: 600,
      scope: null,
    });
    const form = new URLSearchParams(fetchMock.mock.calls[0][1].body as string);
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe(REFRESH);
  });

  it('invalid_grant gives CloudflareGrantRevokedError', async () => {
    fetchMock.mockResolvedValue(json({ error: 'invalid_grant', error_description: REFRESH }, 400));
    const err = await catchError(() => refreshTokens(REFRESH));
    expect(err).toBeInstanceOf(CloudflareGrantRevokedError);
    expectNoLeak(err);
  });

  it('another 400 gives CloudflareTokenEndpointError with the status', async () => {
    fetchMock.mockResolvedValue(json({ error: 'invalid_client', detail: CODE }, 400));
    const err = await catchError(() => exchangeCode(CODE, 'https://genready.ai/cb'));
    expect(err).toBeInstanceOf(CloudflareTokenEndpointError);
    expect((err as CloudflareTokenEndpointError).status).toBe(400);
    expectNoLeak(err);
  });

  it('a 500 gives CloudflareTokenEndpointError without the body', async () => {
    fetchMock.mockResolvedValue(new Response(`boom ${REFRESH} ${IP}`, { status: 500 }));
    const err = await catchError(() => refreshTokens(REFRESH));
    expect(err).toBeInstanceOf(CloudflareTokenEndpointError);
    expect((err as CloudflareTokenEndpointError).status).toBe(500);
    expectNoLeak(err);
  });

  it('a body that is not JSON gives CloudflareTokenEndpointError', async () => {
    fetchMock.mockResolvedValue(new Response(`not json ${ACCESS} ${IP}`, { status: 200 }));
    const err = await catchError(() => refreshTokens(REFRESH));
    expect(err).toBeInstanceOf(CloudflareTokenEndpointError);
    expect((err as CloudflareTokenEndpointError).status).toBe(502);
    expectNoLeak(err);
  });

  it('a body without an access token gives CloudflareTokenEndpointError', async () => {
    fetchMock.mockResolvedValue(json({ refresh_token: REFRESH }));
    const err = await catchError(() => refreshTokens(REFRESH));
    expect(err).toBeInstanceOf(CloudflareTokenEndpointError);
    expectNoLeak(err);
  });

  it('a timeout gives status 0 and hides the original text', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new Error(`timed out ${REFRESH}`), { name: 'TimeoutError' }),
    );
    const err = await catchError(() => refreshTokens(REFRESH));
    expect(err).toBeInstanceOf(CloudflareTokenEndpointError);
    expect((err as CloudflareTokenEndpointError).status).toBe(0);
    expectNoLeak(err);
  });

  it('a network error gives status 0', async () => {
    fetchMock.mockRejectedValue(new Error(`socket ${IP}`));
    const err = await catchError(() => refreshTokens(REFRESH));
    expect((err as CloudflareTokenEndpointError).status).toBe(0);
    expectNoLeak(err);
  });

  it('a refused client is no CloudflareApiError: the 401 is not about the access of the user', async () => {
    fetchMock.mockResolvedValue(json({ error: 'invalid_client' }, 401));
    const err = await catchError(() => refreshTokens(REFRESH));
    expect(err).toBeInstanceOf(CloudflareTokenEndpointError);
    expect(err).not.toBeInstanceOf(CloudflareApiError);
    expect((err as CloudflareTokenEndpointError).status).toBe(401);
  });

  it.each([
    ['a network error', () => Promise.reject(new Error('down'))],
    ['a 429', () => Promise.resolve(json({}, 429))],
    ['a 503', () => Promise.resolve(json({}, 503))],
  ])('never sends a token request twice after %s', async (_case, answer) => {
    fetchMock.mockImplementation(answer);
    await catchError(() => refreshTokens(REFRESH));
    await catchError(() => exchangeCode(CODE, 'https://genready.ai/cb'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('waits 30 seconds for a refresh, whose lost answer ends the connection, and 10 for a code', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    fetchMock.mockImplementation(async () => json({ access_token: ACCESS, expires_in: 600 }));
    await refreshTokens(REFRESH);
    expect(timeout).toHaveBeenLastCalledWith(30_000);
    await exchangeCode(CODE, 'https://genready.ai/cb');
    expect(timeout).toHaveBeenLastCalledWith(10_000);
    timeout.mockRestore();
  });
});

describe('revokeToken and readIdentity', () => {
  it('revokeToken never throws', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    await expect(revokeToken(REFRESH)).resolves.toBeUndefined();
    fetchMock.mockResolvedValue(new Response('', { status: 500 }));
    await expect(revokeToken(REFRESH)).resolves.toBeUndefined();
  });

  it('revokeToken logs the status of a refused answer and no token', async () => {
    fetchMock.mockResolvedValue(new Response(`no ${REFRESH}`, { status: 400 }));
    await revokeToken(REFRESH);
    expect(JSON.stringify(logged)).toContain('"status":400');
    expect(JSON.stringify(logged)).not.toContain(REFRESH);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    logged.length = 0;
    fetchMock.mockResolvedValue(new Response('', { status: 200 }));
    await revokeToken(REFRESH);
    expect(logged).toEqual([]);
  });

  it('revokeToken posts the token to the revoke endpoint', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 200 }));
    await revokeToken(REFRESH);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://dash.cloudflare.com/oauth2/revoke');
    expect(new URLSearchParams(init.body as string).get('token')).toBe(REFRESH);
  });

  it('readIdentity returns the sub from the userinfo endpoint', async () => {
    fetchMock.mockResolvedValue(json({ sub: 'user-1', email: 'x@example.com' }));
    expect(await readIdentity(ACCESS)).toEqual({ sub: 'user-1' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://dash.cloudflare.com/oauth2/userinfo');
    expect(init.headers.Authorization).toBe(`Bearer ${ACCESS}`);
  });

  it('readIdentity fails on a body without sub', async () => {
    fetchMock.mockResolvedValue(json({ email: 'x@example.com' }));
    await expect(readIdentity(ACCESS)).rejects.toBeInstanceOf(CloudflareApiError);
  });
});

function zone(id: string, status = 'active'): unknown {
  return {
    id,
    name: `${id}.example`,
    status,
    plan: { name: 'Free Website' },
    account: { id: 'acc-1', name: 'Acme' },
  };
}

describe('listZones', () => {
  it('accepts zero pages: an account without zones', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ success: true, result: [], result_info: { total_pages: 0 } }),
    );
    await expect(listZones(ACCESS)).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads two pages of 50 and drops a zone that is not active', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          success: true,
          result: [zone('z1'), zone('z2', 'pending')],
          result_info: { total_pages: 2 },
        }),
      )
      .mockResolvedValueOnce(
        json({
          success: true,
          result: [{ ...(zone('z3') as object), plan: null }],
          result_info: { total_pages: 2 },
        }),
      );
    const zones = await listZones(ACCESS);
    expect(zones).toEqual([
      {
        zoneId: 'z1',
        name: 'z1.example',
        plan: 'Free Website',
        accountId: 'acc-1',
        accountName: 'Acme',
      },
      { zoneId: 'z3', name: 'z3.example', plan: null, accountId: 'acc-1', accountName: 'Acme' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = new URL(fetchMock.mock.calls[0][0] as string);
    expect(first.origin + first.pathname).toBe('https://api.cloudflare.com/client/v4/zones');
    expect(first.searchParams.get('status')).toBe('active');
    expect(first.searchParams.get('per_page')).toBe('50');
    expect(first.searchParams.get('page')).toBe('1');
    expect(new URL(fetchMock.mock.calls[1][0] as string).searchParams.get('page')).toBe('2');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${ACCESS}`);
  });

  it('a 200 with success false is a CloudflareApiError without the text', async () => {
    fetchMock.mockResolvedValue(
      json({ success: false, errors: [{ message: `bad ${IP} ${ACCESS}` }], result: [] }),
    );
    const err = await catchError(() => listZones(ACCESS));
    expect(err).toBeInstanceOf(CloudflareApiError);
    expectNoLeak(err);
  });

  it('a 403 keeps the status', async () => {
    fetchMock.mockResolvedValue(json({ errors: [{ message: IP }] }, 403));
    const err = await catchError(() => listZones(ACCESS));
    expect((err as CloudflareApiError).status).toBe(403);
    expectNoLeak(err);
  });
});

const LIMITS = { enabled: true, notOlderThan: 2678400, maxPageSize: 10000, maxDuration: 86400 };

function limitsResponse(settings: unknown, zones: unknown[] | null = null): Response {
  return json({
    data: { viewer: { zones: zones ?? [{ settings: { httpRequestsAdaptiveGroups: settings } }] } },
    errors: null,
  });
}

describe('readZoneLimits', () => {
  it('returns the limits of the zone', async () => {
    fetchMock.mockResolvedValue(limitsResponse(LIMITS));
    expect(await readZoneLimits(ACCESS, 'z1')).toEqual({
      notOlderThanS: 2678400,
      maxPageSize: 10000,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.cloudflare.com/client/v4/graphql');
    expect(init.method).toBe('POST');
    expect(sentBody().variables).toEqual({ z: 'z1' });
  });

  it('enabled false is a CloudflareApiError', async () => {
    fetchMock.mockResolvedValue(limitsResponse({ ...LIMITS, enabled: false }));
    await expect(readZoneLimits(ACCESS, 'z1')).rejects.toBeInstanceOf(CloudflareApiError);
  });

  it('an empty zones list is a CloudflareApiError', async () => {
    fetchMock.mockResolvedValue(limitsResponse(LIMITS, []));
    await expect(readZoneLimits(ACCESS, 'z1')).rejects.toBeInstanceOf(CloudflareApiError);
  });
});

describe('retry of a read', () => {
  const noZones = () => json({ success: true, result: [] });
  /** The pauses, as the timers that were set. */
  const pausesOf = async (run: () => Promise<unknown>): Promise<number[]> => {
    const timer = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((fn: () => void) => (fn(), 0)) as never);
    try {
      await run();
      return timer.mock.calls.map((c) => c[1] as number);
    } finally {
      timer.mockRestore();
    }
  };

  it.each([
    ['a network error', () => Promise.reject(new Error('down'))],
    ['a 429', () => Promise.resolve(json({}, 429))],
    ['a 500', () => Promise.resolve(json({}, 500))],
    ['a 503', () => Promise.resolve(json({}, 503))],
  ])('reads once more after %s: zones, GraphQL and userinfo', async (_case, failed) => {
    fetchMock.mockImplementationOnce(failed).mockResolvedValueOnce(noZones());
    await expect(listZones(ACCESS)).resolves.toEqual([]);
    fetchMock.mockImplementationOnce(failed).mockResolvedValueOnce(limitsResponse(LIMITS));
    await expect(readZoneLimits(ACCESS, 'z1')).resolves.toMatchObject({ maxPageSize: 10000 });
    fetchMock.mockImplementationOnce(failed).mockResolvedValueOnce(json({ sub: 'user-1' }));
    await expect(readIdentity(ACCESS)).resolves.toEqual({ sub: 'user-1' });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('gives up after the second failure, with its status', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 500)).mockResolvedValueOnce(json({}, 503));
    const err = await catchError(() => listZones(ACCESS));
    expect((err as CloudflareApiError).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([400, 401, 403, 404])('does not repeat a %i', async (status) => {
    fetchMock.mockResolvedValue(json({}, status));
    await catchError(() => listZones(ACCESS));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a 500', json({}, 500), 2_000],
    ['a 429', json({}, 429), 30_000],
    ['a 429 with Retry-After', json({}, 429, { 'retry-after': '12' }), 12_000],
    ['a 429 with a long Retry-After', json({}, 429, { 'retry-after': '300' }), 60_000],
    ['a 429 with Retry-After 0', json({}, 429, { 'retry-after': '0' }), 2_000],
    ['a 429 with an unknown Retry-After', json({}, 429, { 'retry-after': 'soon' }), 30_000],
  ])('pauses after %s', async (_case, failed, pause) => {
    Object.assign(RETRY_PAUSES, savedPauses);
    fetchMock.mockResolvedValueOnce(failed).mockResolvedValueOnce(noZones());
    expect(await pausesOf(() => listZones(ACCESS))).toEqual([pause]);
  });

  describe('while a browser waits', () => {
    beforeEach(() => void Object.assign(RETRY_PAUSES, savedPauses));

    it.each([
      ['listZones', () => listZones(ACCESS, BROWSER_READ)],
      ['readIdentity', () => readIdentity(ACCESS, BROWSER_READ)],
    ])('%s gives up at once on a pause of more than 2 seconds', async (_name, read) => {
      fetchMock.mockResolvedValue(json({}, 429, { 'retry-after': '3' }));
      let err: unknown;
      const pauses = await pausesOf(async () => {
        err = await catchError(read);
      });
      expect(pauses).toEqual([]);
      expect((err as CloudflareApiError).status).toBe(429);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('repeats a read after a pause of 2 seconds', async () => {
      fetchMock
        .mockResolvedValueOnce(json({}, 429, { 'retry-after': '1' }))
        .mockResolvedValueOnce(noZones());
      expect(await pausesOf(() => listZones(ACCESS, BROWSER_READ))).toEqual([2_000]);
    });
  });
});

describe('graphql errors', () => {
  it('a 200 with errors gives CloudflareApiError with a fixed text', async () => {
    fetchMock.mockResolvedValue(
      json({ data: null, errors: [{ message: `query { ${IP} } with ${ACCESS}` }] }),
    );
    const err = await catchError(() => readZoneLimits(ACCESS, 'z1'));
    expect(err).toBeInstanceOf(CloudflareApiError);
    expect((err as CloudflareApiError).status).toBe(200);
    expectNoLeak(err);
  });

  it('a 500 gives CloudflareApiError', async () => {
    fetchMock.mockResolvedValue(new Response(`${IP}`, { status: 500 }));
    const err = await catchError(() => readZoneLimits(ACCESS, 'z1'));
    expect((err as CloudflareApiError).status).toBe(500);
    expectNoLeak(err);
  });
});

function dataRows(rows: unknown[]): Response {
  return json({ data: { viewer: { zones: [{ g: rows }] } }, errors: null });
}

const FROM = new Date('2026-12-22T00:00:00Z');
const TO = new Date('2026-12-23T00:00:00Z');

describe('queryBotRows', () => {
  it('sends exactly the filter of the checked query', async () => {
    fetchMock.mockResolvedValue(dataRows([]));
    await queryBotRows(ACCESS, {
      zoneId: 'z1',
      hosts: ['hdrobots.com', 'www.hdrobots.com'],
      from: FROM,
      to: TO,
      limit: 10000,
    });
    const body = sentBody();
    expect(body.variables).toEqual({
      z: 'z1',
      l: 10000,
      f: {
        datetime_geq: '2026-12-22T00:00:00Z',
        datetime_lt: '2026-12-23T00:00:00Z',
        requestSource: 'eyeball',
        clientRequestHTTPMethodName: 'GET',
        clientRequestHTTPHost_in: ['hdrobots.com', 'www.hdrobots.com'],
        OR: AI_BOT_CATALOG.map((b) => ({ userAgent_like: `%${b.id}%` })),
      },
    });
    const query = String(body.query);
    for (const field of [
      'httpRequestsAdaptiveGroups(limit: $l, filter: $f)',
      'avg { sampleInterval }',
      'clientRequestPath',
      'userAgent',
      'clientIP',
      'verifiedBotCategory',
      'edgeResponseStatus',
      'originResponseStatus',
      'edgeResponseContentTypeName',
      'securitySource',
    ]) {
      expect(query).toContain(field);
    }
  });

  it('maps a row, keeps count unscaled and fills missing fields', async () => {
    fetchMock.mockResolvedValue(
      dataRows([
        {
          count: 12,
          avg: { sampleInterval: 4 },
          dimensions: {
            clientRequestPath: '/a',
            userAgent: 'GPTBot/1.2',
            clientIP: '192.0.2.10',
            verifiedBotCategory: '',
            edgeResponseStatus: 200,
            originResponseStatus: 200,
            edgeResponseContentTypeName: 'html',
            securitySource: 'unknown',
          },
        },
        {
          count: 2,
          avg: null,
          dimensions: {
            clientRequestPath: '/b',
            userAgent: 'GPTBot/1.2',
            clientIP: null,
            verifiedBotCategory: null,
            edgeResponseStatus: 403,
            originResponseStatus: null,
            edgeResponseContentTypeName: null,
            securitySource: null,
          },
        },
      ]),
    );
    const rows = await queryBotRows(ACCESS, {
      zoneId: 'z1',
      hosts: ['a.com'],
      from: FROM,
      to: TO,
      limit: 5,
    });
    expect(rows[0]).toEqual({
      path: '/a',
      userAgent: 'GPTBot/1.2',
      clientIp: '192.0.2.10',
      botCategory: '',
      status: 200,
      originStatus: 200,
      contentType: 'html',
      securitySource: 'unknown',
      count: 12,
      sampleInterval: 4,
    });
    expect(rows[1]).toEqual({
      path: '/b',
      userAgent: 'GPTBot/1.2',
      clientIp: '',
      botCategory: '',
      status: 403,
      originStatus: 0,
      contentType: '',
      securitySource: '',
      count: 2,
      sampleInterval: 1,
    });
  });

  it('a body of the wrong shape is a CloudflareApiError', async () => {
    fetchMock.mockResolvedValue(json({ data: { viewer: { zones: [{ g: [{ count: 'x' }] }] } } }));
    await expect(
      queryBotRows(ACCESS, { zoneId: 'z1', hosts: ['a.com'], from: FROM, to: TO, limit: 5 }),
    ).rejects.toBeInstanceOf(CloudflareApiError);
  });

  it('an empty zones list gives no rows', async () => {
    fetchMock.mockResolvedValue(json({ data: { viewer: { zones: [] } }, errors: null }));
    expect(
      await queryBotRows(ACCESS, { zoneId: 'z1', hosts: ['a.com'], from: FROM, to: TO, limit: 5 }),
    ).toEqual([]);
  });
});

describe('hostHasTraffic', () => {
  const now = new Date('2026-12-23T12:00:00Z');
  const KEEPS_31_DAYS = 2_678_400;

  it('asks for any request of the hosts in the last 7 days, limit 1', async () => {
    fetchMock.mockResolvedValue(dataRows([{ count: 5 }]));
    expect(await hostHasTraffic(ACCESS, 'z1', ['a.com'], now, KEEPS_31_DAYS)).toBe(true);
    const vars = sentBody().variables as { l: number; f: Record<string, unknown> };
    expect(vars.l).toBe(1);
    expect(vars.f).toEqual({
      datetime_geq: '2026-12-16T12:00:00Z',
      datetime_lt: '2026-12-23T12:00:00Z',
      clientRequestHTTPHost_in: ['a.com'],
    });
  });

  it('is false when there is no row', async () => {
    fetchMock.mockResolvedValue(dataRows([]));
    expect(await hostHasTraffic(ACCESS, 'z1', ['a.com'], now, KEEPS_31_DAYS)).toBe(false);
  });

  it('asks for less than the zone keeps when that is under 7 days', async () => {
    fetchMock.mockResolvedValue(dataRows([]));
    await hostHasTraffic(ACCESS, 'z1', ['a.com'], now, 3 * 86_400);
    const { f } = sentBody().variables as { f: Record<string, unknown> };
    // One hour less than 3 days: the start must still be inside when the request arrives.
    expect(f.datetime_geq).toBe('2026-12-20T13:00:00Z');
    expect(f.datetime_lt).toBe('2026-12-23T12:00:00Z');
  });
});
