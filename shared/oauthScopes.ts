/**
 * What an OAuth-connected client is allowed to do.
 *
 * OAuth grants are expressed with the same scope ids as API keys
 * (shared/apiScopes.ts), so one authorization check serves both. What differs
 * is which scopes a connection starts with.
 *
 * Connecting gets you everything except starting a whole-site scan. A page
 * scan costs one credit and is a bounded, familiar amount to spend. A site run
 * costs one credit per page and can reach the plan's cap in a single call,
 * which is not something to hand over in the same click as "connect this app".
 * That one is asked for separately, when the agent first needs it.
 */
import { API_SCOPE_IDS } from './apiScopes';

/** Granted when a client first connects, without asking for anything more. */
export const DEFAULT_OAUTH_SCOPES = [
  'analyze',
  'report:read',
  'report:list',
  'usage:read',
  'domain:read',
] as const;

/**
 * Never in the default grant. The client has to come back and ask, which is
 * the step-up flow in the MCP authorization spec.
 */
export const STEP_UP_OAUTH_SCOPES = ['site:analyze'] as const;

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
    'Scan a whole site on its own. One credit per page, up to your plan limit, without asking again.',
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
