import type { QueryClient } from '@tanstack/react-query';

/**
 * Forget everything cached while signed out, after a login or a registration.
 *
 * Signed-out pages cache answers for the anonymous viewer: `null` for
 * /api/auth/user, plan "anonymous" for /api/usage, session-keyed reports.
 * Queries use staleTime: Infinity, so the next page would show those answers.
 * The dashboard bounced back to /auth/login on the cached `null` user, and
 * showed "Free plan, 0 / 5 scans" to paid users until the 60 s usage refetch.
 *
 * resetQueries returns every query to its pending state whether or not anything
 * observes it. The next page renders its loading state and fetches as the new
 * user. Logout does the same with queryClient.clear().
 */
export function resetCacheAfterSignIn(queryClient: QueryClient): Promise<void> {
  return queryClient.resetQueries();
}
