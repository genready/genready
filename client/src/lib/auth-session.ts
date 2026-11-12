import type { QueryClient } from '@tanstack/react-query';

/**
 * Forget the cached signed-in user after a login or a registration.
 *
 * A signed-out page such as the homepage (its header calls useAuth) caches
 * `null` for /api/auth/user. The login page has no observer of that query, so
 * invalidateQueries does not refetch it. The dashboard then mounted with the
 * cached `null`, read "not signed in", and sent the user back to /auth/login.
 *
 * resetQueries returns the query to its pending state whether or not anything
 * observes it. The next page renders its loading state and fetches the user.
 */
export function resetAuthUserAfterSignIn(queryClient: QueryClient): Promise<void> {
  return queryClient.resetQueries({ queryKey: ['/api/auth/user'] });
}
