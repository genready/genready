/**
 * The production Content-Security-Policy, and the one per-response exception
 * to it.
 *
 * helmet merges these directives over its defaults, which include
 * `form-action 'self'`. That is right for every page but an OAuth consent
 * page: its form posts to /oauth/authorize, which answers with a redirect to
 * the client, and browsers check form-action against redirects that follow a
 * form submission. So the consent page widens form-action to the origin of
 * its own, already validated, redirect_uri, and nothing else.
 */
import type { Response } from 'express';
import type { HelmetOptions } from 'helmet';
import { isSelfHosted } from '../selfHost/mode';
import { isHttpsApp } from '../utils/ownAddress';

type CspOptions = Exclude<HelmetOptions['contentSecurityPolicy'], boolean | undefined>;

export const CSP_DIRECTIVES: NonNullable<CspOptions['directives']> = {
  defaultSrc: ["'self'"],
  scriptSrc: [
    "'self'",
    (_req, res) => `'nonce-${(res as Response).locals.cspNonce}'`,
    'https://challenges.cloudflare.com',
    'https://analytics.hdrobots.com',
  ],
  styleSrc: ["'self'", "'unsafe-inline'"], // styles need unsafe-inline for Tailwind/inline styles
  imgSrc: ["'self'", 'data:', 'https:'],
  connectSrc: ["'self'", 'https://challenges.cloudflare.com', 'https://analytics.hdrobots.com'],
  fontSrc: ["'self'", 'https:', 'data:'],
  objectSrc: ["'none'"],
  mediaSrc: ["'self'"],
  frameSrc: ['https://challenges.cloudflare.com', 'https://polar.sh'],
};

/** The analytics and the payment of the cloud. A self-hosted copy has neither. */
const CLOUD_HOSTS = new Set<unknown>(['https://analytics.hdrobots.com', 'https://polar.sh']);

function withoutCloudHosts(directives: typeof CSP_DIRECTIVES): typeof CSP_DIRECTIVES {
  return Object.fromEntries(
    Object.entries(directives).map(([name, sources]) => [
      name,
      Array.isArray(sources) ? sources.filter((source) => !CLOUD_HOSTS.has(source)) : sources,
    ]),
  );
}

/**
 * The directives for this copy. A self-hosted copy on http must not have the
 * `upgrade-insecure-requests` of helmet: the browser would ask for every script
 * over https, where nothing answers.
 */
export function cspDirectives(): typeof CSP_DIRECTIVES {
  if (!isSelfHosted()) return CSP_DIRECTIVES;
  const own = withoutCloudHosts(CSP_DIRECTIVES);
  return isHttpsApp() ? own : { ...own, upgradeInsecureRequests: null };
}

/**
 * An origin that is safe to write into a CSP source list: http or https, a
 * plain host name or IPv4 address, an optional port. Anything else (an IPv6
 * literal, 'null', a stray quote or semicolon) is refused.
 */
const CSP_SAFE_ORIGIN = /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/;

/**
 * Let this response's forms be sent on to `redirectUri`'s origin.
 *
 * `redirectUri` must already have passed redirectUriAllowed for the client.
 * Only the form-action directive changes; with no CSP header on the response
 * (not production) this does nothing.
 */
export function allowFormActionTo(res: Response, redirectUri: string): void {
  const header = res.getHeader('Content-Security-Policy');
  if (typeof header !== 'string') return;

  let origin: string;
  try {
    origin = new URL(redirectUri).origin;
  } catch {
    return;
  }
  if (!CSP_SAFE_ORIGIN.test(origin)) return;

  const widened = header
    .split(';')
    .map((directive) =>
      directive.trim().split(/\s+/)[0]?.toLowerCase() === 'form-action'
        ? `form-action 'self' ${origin}`
        : directive,
    )
    .join(';');
  res.setHeader('Content-Security-Policy', widened);
}
