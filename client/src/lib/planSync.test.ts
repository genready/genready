import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryObserver } from '@tanstack/react-query';
import { createQueryClient } from './queryClient';
import { refreshPlanQueries } from './planSync';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** What a component sees when it mounts and reads the query, as useQuery does. */
async function readOnMount(queryClient: ReturnType<typeof createQueryClient>, key: string) {
  const observer = new QueryObserver(queryClient, { queryKey: [key] });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
    return observer.getCurrentResult().data as { plan: string };
  } finally {
    unsubscribe();
  }
}

describe('refreshPlanQueries', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  // The profile overview, header and domain limits read the plan from
  // /api/usage, not from the user. With staleTime: Infinity, a usage response
  // cached before checkout kept saying "free" for minutes after the upgrade.
  it.each(['/api/auth/user', '/api/usage'])(
    'makes %s show the new plan after an upgrade',
    async (key) => {
      const queryClient = createQueryClient();
      queryClient.setQueryData([key], { plan: 'free' });
      global.fetch = vi.fn().mockResolvedValue(jsonResponse({ plan: 'pro' }));

      await refreshPlanQueries(queryClient);

      expect((await readOnMount(queryClient, key)).plan).toBe('pro');
    },
  );
});
