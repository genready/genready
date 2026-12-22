import { MutationCache, QueryCache, QueryClient, QueryFunction } from '@tanstack/react-query';
import { createAccountRefusalHandler } from './account-refusal';
import { getSessionId } from './session';
import { CSRF_ERROR_CODE } from '@shared/csrf';

interface ApiErrorBody {
  message?: string;
  /** A plain string, or the `{ code, message }` envelope apiError() sends. */
  error?: string | { code?: string; message?: string };
  code?: string;
  reason?: string;
  resetAt?: string | null;
  used?: number;
  limit?: number | null;
  plan?: string;
  [key: string]: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody;

  constructor(status: number, body: ApiErrorBody, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    let body: ApiErrorBody = {};
    let errorMessage = text;

    try {
      body = JSON.parse(text) as ApiErrorBody;
      if (body.message) {
        errorMessage = body.message;
      } else if (typeof body.error === 'string') {
        errorMessage = body.error;
      } else if (body.error?.message) {
        errorMessage = body.error.message;
      }
    } catch {
      errorMessage = text || res.statusText;
    }

    throw new ApiError(res.status, body, errorMessage);
  }
}

let csrfToken: string | null = null;

/**
 * Exported so the few callers that can't go through apiRequest - multipart
 * uploads, since apiRequest JSON-stringifies its body - can still attach a
 * valid token instead of hand-rolling their own fetch to /api/csrf-token.
 */
export async function getCsrfToken(): Promise<string> {
  if (csrfToken) {
    return csrfToken;
  }

  const res = await fetch('/api/csrf-token', {
    credentials: 'include',
  });

  if (!res.ok) {
    throw new Error('Failed to fetch CSRF token');
  }

  const data = await res.json();
  csrfToken = data.csrfToken;
  return csrfToken as string;
}

async function buildRequestHeaders(
  method: string,
  data?: unknown,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = data ? { 'Content-Type': 'application/json' } : {};

  // Always include session ID for tracking unregistered user reports
  headers['X-Session-Id'] = getSessionId();

  if (method !== 'GET' && method !== 'HEAD') {
    headers['X-CSRF-Token'] = await getCsrfToken();
  }

  return headers;
}

/**
 * True only for a server-confirmed CSRF rejection: HTTP 403 with the
 * `csrf-csrf` library's default error message ("invalid csrf token"),
 * which is what server/index.ts's error handler forwards verbatim as
 * `{ message }` when csrfMiddleware calls next(invalidCsrfTokenError).
 * Checked by message text (not the library's EBADCSRFTOKEN `code`, which
 * the error handler drops) and scoped to 403 so an unrelated 403 - e.g.
 * "Admin access required" - is never mistaken for a stale token.
 */
async function isCsrfFailure(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  try {
    const body = await res.clone().json();
    if (body?.code === CSRF_ERROR_CODE) return true;
    // Fallback, deliberately kept: during a rolling deploy this browser can
    // still be talking to an older instance that forwards the csrf-csrf
    // library's "invalid csrf token" message with no code. Once every
    // instance answers with the code this can go.
    return typeof body?.message === 'string' && body.message.toLowerCase().includes('csrf');
  } catch {
    return false;
  }
}

/**
 * Send a request, and on a CSRF rejection clear the cached token, fetch a
 * fresh one and retry exactly once. A second failure surfaces to the caller
 * like any other error.
 *
 * `send` must build its own headers on each call - picking up a freshly
 * fetched token is the entire point. Shared by apiRequest and fetchWithCsrf
 * so the two retry paths cannot drift apart.
 */
async function withCsrfRetry(send: () => Promise<Response>): Promise<Response> {
  const res = await send();
  if (res.ok || !(await isCsrfFailure(res))) return res;

  // The cached token is bound to a session that has since rotated (e.g. a
  // login just after page load).
  csrfToken = null;
  return send();
}

/**
 * For requests apiRequest cannot carry: it JSON-stringifies its body, so
 * multipart uploads (avatar, brand logo, admin logo) need their own path.
 * Same token handling and same one-shot retry - without this they would fail
 * on a rotated session until the user reloaded the page, which is a poor
 * answer for someone who just picked a file.
 *
 * Deliberately does not set Content-Type: the browser must set the multipart
 * boundary itself.
 */
export async function fetchWithCsrf(url: string, init: RequestInit = {}): Promise<Response> {
  return withCsrfRetry(async () => {
    const token = await getCsrfToken();
    return fetch(url, {
      ...init,
      headers: { ...((init.headers as Record<string, string>) ?? {}), 'X-CSRF-Token': token },
      credentials: 'include',
    });
  });
}

/** A verb, not a string: a swapped apiRequest('DELETE', url) must not compile. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function apiRequest(
  url: string,
  method: HttpMethod,
  data?: unknown | undefined,
): Promise<Response> {
  const body = data ? JSON.stringify(data) : undefined;

  const res = await withCsrfRetry(async () => {
    const headers = await buildRequestHeaders(method, data);
    return fetch(url, {
      method,
      headers,
      body,
      credentials: 'include',
    });
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = 'returnNull' | 'throw';
export const getQueryFn: <T>(options: { on401: UnauthorizedBehavior }) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const res = await fetch(queryKey.join('/') as string, {
      credentials: 'include',
      headers: {
        'X-Session-Id': getSessionId(),
      },
    });

    if (unauthorizedBehavior === 'returnNull' && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export function createQueryClient(): QueryClient {
  const refreshAccount = createAccountRefusalHandler(() => client);
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => refreshAccount(error, query.queryKey),
    }),
    mutationCache: new MutationCache({ onError: (error) => refreshAccount(error) }),
    defaultOptions: {
      queries: {
        queryFn: getQueryFn({ on401: 'throw' }),
        refetchInterval: false,
        refetchOnWindowFocus: false,
        staleTime: Infinity,
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
  return client;
}

/**
 * The browser's single client. Never import this on the server: one instance
 * shared across concurrent requests would render one visitor's data into
 * another visitor's HTML. Server renders call createQueryClient() per request.
 */
export const queryClient = createQueryClient();
