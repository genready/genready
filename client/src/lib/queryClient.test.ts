import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createQueryClient } from './queryClient';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('apiRequest CSRF stale-token retry', () => {
  const originalFetch = global.fetch;

  // apiRequest caches its fetched CSRF token in a module-level variable, by
  // design (that's the whole bug this suite exercises). Reset the module
  // registry per test and re-import so each test starts from a clean,
  // uncached module instance instead of leaking the previous test's token.
  beforeEach(() => {
    vi.resetModules();
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('retries exactly once on a CSRF failure and succeeds with a fresh token', async () => {
    const { apiRequest } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      // 1. initial GET /api/csrf-token (cache empty)
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'stale-token' }))
      // 2. the mutating request, rejected as a stale CSRF token
      .mockResolvedValueOnce(jsonResponse(403, { message: 'invalid csrf token' }))
      // 3. the retry's GET /api/csrf-token (cache was cleared)
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'fresh-token' }))
      // 4. the retried mutating request, now accepted
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));

    const res = await apiRequest('/api/widgets', 'POST', { name: 'thing' });
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // The retried mutating request must carry the fresh token, not the stale one.
    const retriedCall = fetchMock.mock.calls[3];
    expect(retriedCall[1]?.headers?.['X-CSRF-Token']).toBe('fresh-token');
  });

  it('surfaces the error if the retry also fails as a CSRF failure', async () => {
    const { apiRequest, ApiError } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'stale-token' }))
      .mockResolvedValueOnce(jsonResponse(403, { message: 'invalid csrf token' }))
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'still-bad-token' }))
      .mockResolvedValueOnce(jsonResponse(403, { message: 'invalid csrf token' }));

    await expect(apiRequest('/api/widgets', 'POST', { name: 'thing' })).rejects.toThrow(ApiError);
    // Exactly one retry: two csrf-token fetches + two mutating attempts, no more.
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('does not retry a non-CSRF failure', async () => {
    const { apiRequest } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'a-token' }))
      .mockResolvedValueOnce(jsonResponse(400, { message: 'Invalid plan name' }));

    await expect(apiRequest('/api/widgets', 'POST', { name: 'thing' })).rejects.toThrow(
      'Invalid plan name',
    );
    // Just the token fetch plus the single failed attempt - no retry.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not treat an unrelated 403 (e.g. admin gating) as a stale token', async () => {
    const { apiRequest } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'a-token' }))
      .mockResolvedValueOnce(jsonResponse(403, { message: 'Admin access required' }));

    await expect(apiRequest('/api/admin/settings', 'POST', {})).rejects.toThrow(
      'Admin access required',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// connected-apps.tsx called apiRequest('DELETE', url): the arguments were
// swapped and `method: string` let it compile, so Disconnect sent a request
// to the path "DELETE" and never revoked anything. The method is now a list
// of HTTP verbs, so a swapped call fails `npm run check:tests`.
describe('apiRequest argument order', () => {
  it('rejects a swapped (method, url) call at compile time', async () => {
    const { apiRequest } = await import('./queryClient');
    const typeOnly = () => {
      // @ts-expect-error the method goes second: apiRequest(url, method)
      void apiRequest('DELETE', '/api/oauth/connections/x');
    };
    expect(typeof typeOnly).toBe('function');
  });
});

describe('createQueryClient', () => {
  it('returns a fresh instance every call', () => {
    expect(createQueryClient()).not.toBe(createQueryClient());
  });

  it('does not share cached data between instances', () => {
    const a = createQueryClient();
    const b = createQueryClient();
    a.setQueryData(['/api/articles', 'blog'], { articles: [{ slug: 'secret' }] });
    expect(b.getQueryData(['/api/articles', 'blog'])).toBeUndefined();
  });

  it('keeps the existing default options', () => {
    const defaults = createQueryClient().getDefaultOptions().queries;
    expect(defaults?.staleTime).toBe(Infinity);
    expect(defaults?.retry).toBe(false);
    expect(defaults?.refetchOnWindowFocus).toBe(false);
  });
});

describe('fetchWithCsrf (multipart uploads)', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.resetModules();
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('retries exactly once on a CSRF failure and carries the fresh token', async () => {
    const { fetchWithCsrf } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'stale-token' }))
      .mockResolvedValueOnce(
        jsonResponse(403, { code: 'CSRF_INVALID', message: 'Invalid CSRF token' }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'fresh-token' }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));

    const res = await fetchWithCsrf('/api/profile/avatar', {
      method: 'POST',
      body: new FormData(),
    });

    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3][1]?.headers?.['X-CSRF-Token']).toBe('fresh-token');
  });

  it('never sets Content-Type, so the browser can set the multipart boundary', async () => {
    const { fetchWithCsrf } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'token' }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));

    await fetchWithCsrf('/api/profile/avatar', { method: 'POST', body: new FormData() });

    const headers = (fetchMock.mock.calls[1][1]?.headers ?? {}) as Record<string, string>;
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain('content-type');
  });

  it('does not retry a non-CSRF failure', async () => {
    const { fetchWithCsrf } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'token' }))
      .mockResolvedValueOnce(jsonResponse(413, { message: 'File too large' }));

    const res = await fetchWithCsrf('/api/profile/avatar', {
      method: 'POST',
      body: new FormData(),
    });

    expect(res.status).toBe(413);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('CSRF failure detection', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.resetModules();
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  // The point of the shared code: detection must not depend on the wording of
  // the message, which belongs to the csrf-csrf library rather than to us.
  it('detects a rejection by code even when the message never says "csrf"', async () => {
    const { apiRequest } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'stale-token' }))
      .mockResolvedValueOnce(jsonResponse(403, { code: 'CSRF_INVALID', message: 'Forbidden' }))
      .mockResolvedValueOnce(jsonResponse(200, { csrfToken: 'fresh-token' }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));

    const res = await apiRequest('/api/widgets', 'POST', { name: 'thing' });
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe('apiRequest error messages', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.resetModules();
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('reads the message out of the { error: { code, message } } envelope', async () => {
    const { apiRequest } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValueOnce(
      jsonResponse(404, {
        error: { code: 'NOT_FOUND', message: 'There is no API endpoint at this path.' },
        meta: { requestId: 'req_1' },
      }),
    );

    await expect(apiRequest('/api/nowhere', 'GET')).rejects.toThrow(
      'There is no API endpoint at this path.',
    );
  });

  it('still reads a plain string error', async () => {
    const { apiRequest } = await import('./queryClient');
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { error: 'Bad thing' }));

    await expect(apiRequest('/api/x', 'GET')).rejects.toThrow('Bad thing');
  });
});
