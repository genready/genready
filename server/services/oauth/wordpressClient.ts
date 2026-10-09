/**
 * The GenReady WordPress plugin as an OAuth client.
 *
 * Each site hosts its own client document, so the client_id names the site.
 * The rules here are stricter than for other clients: the redirect must stay
 * on the same origin, and the grant covers that one site only.
 */
import type { ClientMetadata } from './clientMetadata';

export const WORDPRESS_SOFTWARE_ID = 'genready-wordpress';
export const WORDPRESS_REFRESH_TTL_MS = 365 * 24 * 60 * 60 * 1000;
export const WORDPRESS_SCOPES = [
  'analyze',
  'report:read',
  'report:list',
  'usage:read',
  'domain:read',
  'domain:write',
];

export function isWordPressClient(m: ClientMetadata): boolean {
  return m.softwareId === WORDPRESS_SOFTWARE_ID;
}

export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

export function siteHostOf(clientId: string): string {
  return new URL(clientId).hostname;
}

export function loopbackClientsAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.OAUTH_ALLOW_LOOPBACK_CLIENTS === '1' && env.NODE_ENV !== 'production';
}

/** Local plugin tests need http://127.0.0.1 clients. Production must never accept them. */
export function assertLoopbackFlagSafe(env: NodeJS.ProcessEnv = process.env): void {
  if (env.OAUTH_ALLOW_LOOPBACK_CLIENTS === '1' && env.NODE_ENV === 'production') {
    throw new Error('OAUTH_ALLOW_LOOPBACK_CLIENTS must not be set in production');
  }
}
