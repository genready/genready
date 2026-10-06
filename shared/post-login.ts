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

interface PostLoginInput {
  returnTo?: string | null;
  /** Plan the visitor picked on /pricing before signing in. */
  plan?: string | null;
  role?: string | null;
}

/** A safe returnTo wins; otherwise admins go to /admin and everyone else to the dashboard. */
export function postLoginPath({ returnTo, plan, role }: PostLoginInput): string {
  if (isSafeReturnPath(returnTo)) {
    if (!plan) return returnTo;
    const separator = returnTo.includes('?') ? '&' : '?';
    return `${returnTo}${separator}plan=${encodeURIComponent(plan)}`;
  }
  return role === 'admin' ? '/admin' : DEFAULT_POST_LOGIN_PATH;
}
