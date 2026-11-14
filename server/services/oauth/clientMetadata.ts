/**
 * Client ID Metadata Documents: how a client we have never met identifies
 * itself.
 *
 * The client_id IS an HTTPS URL, and we fetch it to learn who is asking. That
 * means an unauthenticated caller can make this server issue an outbound
 * request to a URL of their choosing, so every fetch goes through the same
 * SSRF-guarded, IP-pinned fetcher the site scanner uses. A plain fetch here
 * would be a hole straight into the private network.
 *
 * The other thing that matters is redirect_uris. They come from the fetched
 * document and never from the authorization request, because a redirect_uri we
 * accept on a client's say-so is an open redirect that hands out authorization
 * codes.
 */
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { readBoundedBody } from '../../utils/boundedBody';
import { loopbackClientsAllowed } from './wordpressClient';

export interface ClientMetadata {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  clientUri?: string;
  logoUri?: string;
  /** Which software this client is, e.g. the WordPress plugin. */
  softwareId?: string;
  softwareVersion?: string;
}

/** Documents are small. Anything larger is not one, and we stop reading. */
const MAX_DOCUMENT_BYTES = 64 * 1024;
const FETCH_TIMEOUT_MS = 5000;
const DEFAULT_CACHE_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map<string, { metadata: ClientMetadata; expiresAt: number }>();

function isLoopbackHost(url: URL): boolean {
  return url.hostname === '127.0.0.1' || url.hostname === 'localhost';
}

/** Development only: a local WordPress runs on http://127.0.0.1. Never true in production. */
function isAllowedLoopbackClient(url: URL): boolean {
  return url.protocol === 'http:' && isLoopbackHost(url) && loopbackClientsAllowed();
}

/**
 * A client_id must be an https URL with a path, per the CIMD draft. The path
 * requirement is what stops a bare origin being used as an identity.
 */
export function isValidClientIdUrl(clientId: unknown): clientId is string {
  if (typeof clientId !== 'string' || clientId.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(clientId);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && !isAllowedLoopbackClient(parsed)) return false;
  if (parsed.hash !== '') return false;
  return parsed.pathname.length > 1;
}

/**
 * Loopback redirects may use any port.
 *
 * A native client binds whatever port the OS gives it, so pinning the port
 * would break every desktop client. OAuth 2.1 calls for this accommodation,
 * and it is limited to loopback hosts, where the port cannot point somewhere
 * else on the internet.
 */
function isLoopbackUri(url: URL): boolean {
  return url.hostname === '127.0.0.1' || url.hostname === '::1' || url.hostname === 'localhost';
}

function sameIgnoringPort(a: URL, b: URL): boolean {
  return a.protocol === b.protocol && a.hostname === b.hostname && a.pathname === b.pathname;
}

/** Is the redirect_uri from this authorization request one the client declared? */
export function redirectUriAllowed(requested: string, allowed: string[]): boolean {
  let target: URL;
  try {
    target = new URL(requested);
  } catch {
    return false;
  }
  // A fragment in a redirect target is never legitimate here.
  if (target.hash !== '') return false;
  // Anything not loopback has to be https: an http redirect leaks the code.
  if (target.protocol !== 'https:' && !isLoopbackUri(target)) return false;

  return allowed.some((candidate) => {
    let known: URL;
    try {
      known = new URL(candidate);
    } catch {
      return false;
    }
    if (requested === candidate) return true;
    return isLoopbackUri(known) && isLoopbackUri(target) && sameIgnoringPort(known, target);
  });
}

/**
 * Turn a fetched document into metadata we trust, or explain why not.
 *
 * The client_id inside the document must equal the URL it came from. Without
 * that check, anyone could host a document claiming to be somebody else.
 */
export function parseClientMetadata(
  raw: unknown,
  clientId: string,
): { ok: true; metadata: ClientMetadata } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'not a JSON object' };
  const doc = raw as Record<string, unknown>;

  if (doc.client_id !== clientId) {
    return { ok: false, reason: 'client_id in the document does not match its URL' };
  }

  const name = typeof doc.client_name === 'string' ? doc.client_name.trim() : '';
  if (!name) return { ok: false, reason: 'client_name is missing' };

  const uris = Array.isArray(doc.redirect_uris)
    ? doc.redirect_uris.filter((u): u is string => typeof u === 'string' && u.length <= 2048)
    : [];
  if (uris.length === 0) return { ok: false, reason: 'redirect_uris is missing or empty' };

  return {
    ok: true,
    metadata: {
      clientId,
      // Shown on a consent screen, so it is somebody else's text on our page.
      clientName: name.slice(0, 120),
      redirectUris: uris.slice(0, 20),
      clientUri: typeof doc.client_uri === 'string' ? doc.client_uri.slice(0, 2048) : undefined,
      logoUri: typeof doc.logo_uri === 'string' ? doc.logo_uri.slice(0, 2048) : undefined,
      softwareId: typeof doc.software_id === 'string' ? doc.software_id.slice(0, 64) : undefined,
      softwareVersion:
        typeof doc.software_version === 'string' ? doc.software_version.slice(0, 32) : undefined,
    },
  };
}

/** How long to trust a cached document, honouring the server's own max-age. */
export function cacheLifetimeMs(cacheControl: string | null): number {
  const match = /max-age\s*=\s*(\d+)/i.exec(cacheControl ?? '');
  if (!match) return DEFAULT_CACHE_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CACHE_MS;
  // Between a minute and a day, so a client cannot pin a stale document for
  // ever or force us to refetch on every authorization.
  return Math.min(Math.max(seconds, 60) * 1000, 24 * 60 * 60 * 1000);
}

export async function fetchClientMetadata(
  clientId: string,
): Promise<{ ok: true; metadata: ClientMetadata } | { ok: false; reason: string }> {
  if (!isValidClientIdUrl(clientId)) {
    return { ok: false, reason: 'client_id must be an https URL with a path' };
  }

  const cached = cache.get(clientId);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, metadata: cached.metadata };
  }

  // One budget for headers and body together.
  const deadline = Date.now() + FETCH_TIMEOUT_MS;
  let response: Response;
  try {
    // The SSRF guard refuses loopback by design, so a local development
    // client skips it. isAllowedLoopbackClient is false in production.
    response = isAllowedLoopbackClient(new URL(clientId))
      ? await fetch(clientId, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        })
      : await fetchWithTimeout(
          clientId,
          { headers: { Accept: 'application/json' } },
          FETCH_TIMEOUT_MS,
          2,
        );
  } catch {
    // Includes the SSRF guard refusing a private address.
    return { ok: false, reason: 'the client_id URL could not be fetched' };
  }

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: `the client_id URL returned ${response.status}` };
  }

  // Stop reading at the cap and at the deadline. This route is reachable
  // without login, and fetchWithTimeout's timer stops at the headers, so a
  // slow or gzip-bombed document used to be read in full (security audit run-2).
  let body: string;
  try {
    const read = await readBoundedBody(response, MAX_DOCUMENT_BYTES, deadline);
    if (read.truncated) {
      return { ok: false, reason: 'the client metadata document is too large' };
    }
    body = read.body;
  } catch {
    return { ok: false, reason: 'the client_id URL could not be fetched' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, reason: 'the client metadata document is not valid JSON' };
  }

  const result = parseClientMetadata(parsed, clientId);
  if (!result.ok) return result;

  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(clientId, {
    metadata: result.metadata,
    expiresAt: Date.now() + cacheLifetimeMs(response.headers.get('cache-control')),
  });

  return result;
}

/** Tests and the rare operational need to force a refetch. */
export function clearClientMetadataCache(): void {
  cache.clear();
}
