import { selfHost } from './selfHost';

/**
 * Where a user lands after signing in. Shared by the password login form
 * (client) and the Google OAuth callback (server) so both follow one rule.
 *
 * The homepage stays public for signed-in users, so the default is the
 * dashboard itself, not "/".
 */
export const DEFAULT_POST_LOGIN_PATH = '/dashboard';

/**
 * True when `path` stays on our own origin.
 *
 * The candidate is resolved against a fixed dummy origin and the parsed
 * origin must stay unchanged - this matches browser URL normalization, which
 * a regex does not. A regex like /^\/(?!\/)/ blocks "//evil.com" but lets
 * "/\evil.com" through: browsers normalize the backslash, turning it into
 * the protocol-relative "//evil.com".
 */
export function isSafeReturnPath(path: unknown): path is string {
  // An absolute URL on the dummy origin itself would also pass the check below.
  if (typeof path !== 'string' || !path.startsWith('/')) return false;
  try {
    return new URL(path, 'http://internal.invalid').origin === 'http://internal.invalid';
  } catch {
    return false;
  }
}

/**
 * True when `path` is answered by the server, not by a client-side route.
 *
 * wouter's setLocation only changes the URL with history.pushState. A path
 * such as /oauth/authorize has no SPA route, so the app would render "Page not
 * found". These paths need a full page load (window.location.assign).
 */
export function needsFullPageLoad(path: string): boolean {
  return path.startsWith('/oauth/');
}

interface PostLoginInput {
  returnTo?: string | null;
  /** Plan the visitor picked on /pricing before signing in. */
  plan?: string | null;
  role?: string | null;
}

/**
 * A safe returnTo wins; otherwise admins go to /admin and everyone else to the
 * dashboard. The admin of a self-hosted copy is the person who scans.
 */
export function postLoginPath({ returnTo, plan, role }: PostLoginInput): string {
  if (isSafeReturnPath(returnTo)) {
    if (!plan) return returnTo;
    // The hash is the end of an address, so the plan goes before it.
    const hashAt = returnTo.indexOf('#');
    const page = hashAt < 0 ? returnTo : returnTo.slice(0, hashAt);
    const separator = page.includes('?') ? '&' : '?';
    return `${page}${separator}plan=${encodeURIComponent(plan)}${returnTo.slice(page.length)}`;
  }
  return role === 'admin' && !selfHost() ? '/admin' : DEFAULT_POST_LOGIN_PATH;
}

/**
 * The browser session of the scans that a person made before the sign-in with
 * Google. The client sets it (client/src/lib/google-sign-in.ts), the callback
 * reads it once and moves those scans to the account.
 */
export const GOOGLE_SESSION_COOKIE = 'g-session';

/**
 * The Google sign-in link. Google OAuth leaves the site and comes back to
 * /auth/google/callback, so the return path travels in a `returnTo` query
 * that the server keeps in a short-lived cookie. Without it, a visitor who
 * picked a plan on /pricing and chose Google landed on the dashboard instead
 * of checkout.
 *
 * `marketing: true` adds `marketing=1`: the visitor ticked the marketing
 * consent box. The server uses it only for a new Google user.
 */
export function googleAuthPath({
  returnTo,
  plan,
  marketing,
}: Omit<PostLoginInput, 'role'> & { marketing?: boolean }): string {
  const params: string[] = [];
  if (isSafeReturnPath(returnTo)) {
    params.push(`returnTo=${encodeURIComponent(postLoginPath({ returnTo, plan }))}`);
  }
  if (marketing) params.push('marketing=1');
  return params.length ? `/auth/google?${params.join('&')}` : '/auth/google';
}
