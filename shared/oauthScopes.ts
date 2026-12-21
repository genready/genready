/**
 * What an OAuth-connected client is allowed to do.
 *
 * OAuth grants are expressed with the same scope ids as API keys
 * (shared/apiScopes.ts), so one authorization check serves both. What differs
 * is which scopes a connection starts with.
 *
 * A new connection gets every scope, including starting a whole-site scan.
 * That scan uses no credits and the site's weekly analysis, the same as a run
 * from the dashboard, so it gets the plan's page cap. We used to hold the
 * scope back for a step-up request, but directory clients such as Claude
 * never make one, which left the tool permanently unusable for them.
 */
import { API_SCOPE_IDS } from './apiScopes';

/**
 * Granted when a client first connects, without asking for anything more.
 * Adding a scope here changes new grants only. A grant keeps the scopes it was
 * stored with, so an older connection has to be made again to get `content:write`.
 */
export const DEFAULT_OAUTH_SCOPES = [
  'analyze',
  'report:read',
  'report:list',
  'usage:read',
  'domain:read',
  'site:analyze',
  'content:write',
] as const;

/**
 * Scopes held back from the default grant. The client has to come back and
 * ask, which is the step-up flow in the MCP authorization spec. None today.
 */
export const STEP_UP_OAUTH_SCOPES: readonly string[] = [];

/** Everything a token may carry. */
export const ALL_OAUTH_SCOPES: string[] = [...DEFAULT_OAUTH_SCOPES, ...STEP_UP_OAUTH_SCOPES];

/**
 * What we advertise as the minimum for basic functionality. The spec says this
 * should be the small set, with more requested incrementally, so it is the
 * default grant rather than everything.
 */
export const ADVERTISED_SCOPES: string[] = [...DEFAULT_OAUTH_SCOPES];

/** One line per scope, shown on the consent screen. Written for a person. */
export const SCOPE_CONSENT_TEXT: Record<string, string> = {
  analyze: 'Scan a page for AI readiness. Each scan uses one scan credit from your plan.',
  'report:read': 'Read reports it has generated, including the fix checklist.',
  'report:list': 'List the reports on your account.',
  'usage:read': 'See your plan and how many credits are left.',
  'domain:read': 'Read your monitored domains and their site-wide fix plans.',
  'domain:write': 'Add this site to your account and verify it.',
  'site:analyze':
    'Scan a whole site on its own, once a week for each site, up to your plan limit, without asking again.',
  'content:write':
    'Make content plans for your sites and mark them done. Each plan uses one of your monthly plans.',
};

/**
 * Drop anything we do not issue.
 *
 * A request for an unknown scope is not an error: OAuth 2.1 lets a server
 * narrow the grant, and failing the whole authorization because a client asked
 * for one thing too many is a worse experience than granting what it may have.
 */
export function filterGrantableScopes(requested: string[]): string[] {
  const seen = new Set<string>();
  return requested.filter((scope) => {
    if (seen.has(scope) || !ALL_OAUTH_SCOPES.includes(scope)) return false;
    seen.add(scope);
    return true;
  });
}

/**
 * The scopes to grant for a request, defaulting to the initial set when the
 * client asks for nothing in particular.
 */
export function resolveRequestedScopes(rawScope: string | undefined | null): string[] {
  const requested = (rawScope ?? '').split(/\s+/).filter(Boolean);
  if (requested.length === 0) return [...DEFAULT_OAUTH_SCOPES];
  return filterGrantableScopes(requested);
}

/** Does this token cover the scope an operation needs? */
export function hasScope(granted: string[], required: string): boolean {
  return granted.includes(required);
}

/** Every scope id used here must exist as a real API scope. */
export function unknownScopes(): string[] {
  return ALL_OAUTH_SCOPES.filter((scope) => !API_SCOPE_IDS.includes(scope));
}
