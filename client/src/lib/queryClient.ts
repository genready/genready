import { QueryClient, QueryFunction } from '@tanstack/react-query';
import { getSessionId } from './session';

interface ApiErrorBody {
  message?: string;
  error?: string;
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
      } else if (body.error) {
        errorMessage = body.error;
      }
    } catch {
      errorMessage = text || res.statusText;
    }

    throw new ApiError(res.status, body, errorMessage);
  }
}

let csrfToken: string | null = null;

async function getCsrfToken(): Promise<string> {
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

export async function apiRequest(
  url: string,
  method: string,
  data?: unknown | undefined,
): Promise<Response> {
  const headers: Record<string, string> = data ? { 'Content-Type': 'application/json' } : {};

  // Always include session ID for tracking unregistered user reports
  headers['X-Session-Id'] = getSessionId();

  if (method !== 'GET' && method !== 'HEAD') {
    const token = await getCsrfToken();
    headers['X-CSRF-Token'] = token;
  }

  const res = await fetch(url, {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    credentials: 'include',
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
  return new QueryClient({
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
}

/**
 * The browser's single client. Never import this on the server: one instance
 * shared across concurrent requests would render one visitor's data into
 * another visitor's HTML. Server renders call createQueryClient() per request.
 */
export const queryClient = createQueryClient();
