import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryObserver, type QueryClient } from '@tanstack/react-query';
import { createQueryClient, getQueryFn } from './queryClient';
import { resetCacheAfterSignIn } from './auth-session';

const AUTH_USER_KEY = ['/api/auth/user'];

// The options useAuth() passes (client/src/hooks/use-auth.ts).
const authQueryOptions = {
  queryKey: AUTH_USER_KEY,
  queryFn: getQueryFn<unknown>({ on401: 'returnNull' }),
  retry: false,
  staleTime: 5 * 60 * 1000,
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * What the dashboard's useAuth() sees on its first render, and the redirect
 * decision dashboard-layout.tsx makes from it.
 */
function firstRenderOfNextPage(queryClient: QueryClient) {
  const observer = new QueryObserver(queryClient, authQueryOptions);
  const options = queryClient.defaultQueryOptions(authQueryOptions);
  // useQuery asks for an optimistic first result the same way
  // (@tanstack/react-query useBaseQuery).
  options._optimisticResults = 'optimistic';
  const result = observer.getOptimisticResult(options);
  return {
    observer,
    result,
    redirectsToLogin: !result.isLoading && !result.data,
  };
}

async function settledUser(observer: QueryObserver) {
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
    return observer.getCurrentResult().data;
  } finally {
    unsubscribe();
  }
}

describe('resetCacheAfterSignIn', () => {
  const originalFetch = global.fetch;
  const signedInUser = { id: 'user-b', email: 'b@example.com', role: 'user' };

  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse(200, signedInUser));
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('does not send the user back to the login page after a login from the homepage', async () => {
    const queryClient = createQueryClient();
    // The homepage header cached "signed out". The login page has no
    // observer of this query, so it stays in the cache, inactive.
    queryClient.setQueryData(AUTH_USER_KEY, null);

    await resetCacheAfterSignIn(queryClient);

    const next = firstRenderOfNextPage(queryClient);
    expect(next.result.isLoading).toBe(true);
    expect(next.redirectsToLogin).toBe(false);
    expect(await settledUser(next.observer)).toEqual(signedInUser);
  });

  it('never shows the previous account after signing in as another user', async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(AUTH_USER_KEY, { id: 'user-a', email: 'a@example.com' });

    await resetCacheAfterSignIn(queryClient);

    const next = firstRenderOfNextPage(queryClient);
    expect(next.result.data).toBeUndefined();
    expect(await settledUser(next.observer)).toEqual(signedInUser);
  });

  it('does not show the signed-out plan on the dashboard after a login', async () => {
    const queryClient = createQueryClient();
    // The homepage header cached the signed-out usage ("anonymous", 5 a day).
    queryClient.setQueryData(['/api/usage'], { plan: 'anonymous', dailyCap: 5 });
    queryClient.setQueryData(['/api/my-reports', 'recent-5'], { reports: [], total: 0 });

    await resetCacheAfterSignIn(queryClient);

    expect(queryClient.getQueryData(['/api/usage'])).toBeUndefined();
    expect(queryClient.getQueryData(['/api/my-reports', 'recent-5'])).toBeUndefined();
  });

  it('still ends on the login page when the session did not stick', async () => {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthorized' }));
    const queryClient = createQueryClient();
    queryClient.setQueryData(AUTH_USER_KEY, null);

    await resetCacheAfterSignIn(queryClient);

    const next = firstRenderOfNextPage(queryClient);
    expect(await settledUser(next.observer)).toBeNull();
  });
});
