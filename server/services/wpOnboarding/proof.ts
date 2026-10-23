/**
 * Proof of site control for "Create my free account" (spec section 7).
 *
 * The plugin keeps a secret and sends only its SHA-256. GenReady asks the
 * site's REST API for the secret once, at the host root only: a WordPress in
 * a subfolder must not prove the whole host (7.4). Every fetch goes through
 * the SSRF guard with IP pinning; one 5-second deadline covers both URL
 * forms, every hop and the body.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { fetchSingleHop } from '../../utils/fetchWithTimeout';
import { readBoundedBody } from '../../utils/boundedBody';
import { VERIFIER_USER_AGENT } from '../../utils/verifierUserAgent';
import { loopbackClientsAllowed } from '../oauth/wordpressClient';

export type ProofFailureReason =
  'not_https' | 'unreachable' | 'timeout' | 'not_found' | 'bad_answer' | 'mismatch' | 'redirect';
export type ProofResult = { ok: true } | { ok: false; reason: ProofFailureReason };

export interface ProofInput {
  siteUrl: string;
  proofId: string;
  proofHash: string;
}

export interface ProofDeps {
  fetchHop?: typeof fetchSingleHop;
  plainFetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

export const PROOF_TIMEOUT_MS = 5_000;
export const PROOF_MAX_BYTES = 4_096;
export const PROOF_MAX_REDIRECTS = 2;
const SECRET_RE = /^[a-f0-9]{64}$/;
const HEADERS = { 'User-Agent': VERIFIER_USER_AGENT, Accept: 'application/json' };

type Answer =
  | { kind: 'secret'; secret: string }
  | { kind: 'not_found' }
  | { kind: 'fail'; reason: ProofFailureReason };

type ResolvedDeps = Required<Pick<ProofDeps, 'fetchHop' | 'plainFetch' | 'now'>>;

const fail = (reason: ProofFailureReason): ProofResult => ({ ok: false, reason });
const failAnswer = (reason: ProofFailureReason): Answer => ({ kind: 'fail', reason });

/**
 * The origin to ask: https, default port, no credentials, the exact host
 * (with www. if it has one). Development only: http://127.0.0.1:<port> when
 * loopbackClientsAllowed() is true. Null means not_https.
 */
export function proofTarget(
  siteUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): { origin: string; loopback: boolean } | null {
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && loopbackClientsAllowed(env)) {
    return { origin: url.origin, loopback: true };
  }
  if (url.protocol !== 'https:' || (url.port !== '' && url.port !== '443')) return null;
  return { origin: `https://${url.hostname}`, loopback: false };
}

/**
 * The REST route, then the form for plain permalinks (R3). checkProof asks the
 * second form after any outcome of the first form that is not a secret: a 404,
 * and also a failure, because with plain permalinks /wp-json/ redirects to the
 * home page.
 */
export function proofUrls(origin: string, proofId: string): [string, string] {
  return [
    `${origin}/wp-json/genready/v1/proof/${proofId}`,
    `${origin}/index.php?rest_route=/genready/v1/proof/${proofId}`,
  ];
}

function hashMatches(secret: string, proofHash: string): boolean {
  const got = createHash('sha256').update(secret, 'ascii').digest();
  const want = Buffer.from(proofHash, 'hex');
  return want.length === got.length && timingSafeEqual(got, want);
}

/** A redirect we follow: the same scheme, host and port, and no credentials. */
function sameTarget(next: URL, start: URL): boolean {
  return (
    next.protocol === start.protocol &&
    next.hostname === start.hostname &&
    next.port === start.port &&
    next.username === '' &&
    next.password === ''
  );
}

function cancel(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

/**
 * One hop. Production always goes through the SSRF guard with IP pinning; the
 * plain fetch is only for the development loopback target.
 */
function fetchOnce(
  url: URL,
  hop: number,
  loopback: boolean,
  remaining: number,
  deps: ResolvedDeps,
): Promise<Response> {
  if (loopback) {
    return deps.plainFetch(url.toString(), {
      headers: HEADERS,
      redirect: 'manual',
      signal: AbortSignal.timeout(remaining),
    });
  }
  return deps.fetchHop(
    url.toString(),
    { headers: HEADERS },
    remaining,
    hop === 0 ? 'initial' : 'redirect',
  );
}

/** The next URL of a 3xx answer, or null when we must not follow it. */
function redirectTarget(response: Response, current: URL, first: URL, hop: number): URL | null {
  cancel(response);
  const location = response.headers.get('location');
  if (!location || hop >= PROOF_MAX_REDIRECTS) return null;
  let next: URL;
  try {
    next = new URL(location, current);
  } catch {
    return null;
  }
  return sameTarget(next, first) ? next : null;
}

/** Reads `{ secret }` from a 200 answer: at most 4 KB, JSON, 64 lower-case hex. */
async function readSecret(response: Response, deadline: number): Promise<Answer> {
  const { body, truncated } = await readBoundedBody(response, PROOF_MAX_BYTES, deadline);
  if (truncated) return failAnswer('bad_answer');
  let secret: unknown;
  try {
    secret = (JSON.parse(body) as { secret?: unknown } | null)?.secret;
  } catch {
    return failAnswer('bad_answer');
  }
  if (typeof secret !== 'string' || !SECRET_RE.test(secret)) return failAnswer('bad_answer');
  return { kind: 'secret', secret };
}

/** Asks one URL form, following at most PROOF_MAX_REDIRECTS same-target redirects. */
async function fetchAnswer(
  start: string,
  loopback: boolean,
  deadline: number,
  deps: ResolvedDeps,
): Promise<Answer> {
  const first = new URL(start);
  let url = first;
  for (let hop = 0; ; hop++) {
    const remaining = deadline - deps.now();
    if (remaining <= 0) throw new Error('Proof timeout');
    const response = await fetchOnce(url, hop, loopback, remaining, deps);
    if (response.status >= 300 && response.status < 400) {
      const next = redirectTarget(response, url, first, hop);
      if (!next) return failAnswer('redirect');
      url = next;
      continue;
    }
    if (response.status === 200) return readSecret(response, deadline);
    cancel(response);
    return response.status === 404 ? { kind: 'not_found' } : failAnswer('bad_answer');
  }
}

/**
 * Asks the URL forms of proofUrls() in order under one deadline. A secret
 * decides the result (ok or mismatch) and ends the check. Any other answer
 * moves to the next form. When no form gives a secret, the reason is the last
 * form's reason, but a 404 of the last form keeps an earlier form's failure
 * reason (it is more informative). A thrown fetch error ends the check.
 */
export async function checkProof(input: ProofInput, deps: ProofDeps = {}): Promise<ProofResult> {
  const target = proofTarget(input.siteUrl, deps.env ?? process.env);
  if (!target) return fail('not_https');
  const now = deps.now ?? Date.now;
  const resolved: ResolvedDeps = {
    fetchHop: deps.fetchHop ?? fetchSingleHop,
    plainFetch: deps.plainFetch ?? fetch,
    now,
  };
  const deadline = now() + PROOF_TIMEOUT_MS;
  try {
    let reason: ProofFailureReason = 'not_found';
    for (const url of proofUrls(target.origin, input.proofId)) {
      const answer = await fetchAnswer(url, target.loopback, deadline, resolved);
      if (answer.kind === 'not_found') continue;
      if (answer.kind === 'fail') {
        reason = answer.reason;
        continue;
      }
      return hashMatches(answer.secret, input.proofHash) ? { ok: true } : fail('mismatch');
    }
    return fail(reason);
  } catch (error) {
    const name = error instanceof Error ? error.name : typeof error;
    const message = error instanceof Error ? error.message : '';
    // The fetch errors name the URL and the network cause, never the secret
    // or the proof hash.
    console.warn(`[wp] proof fetch failed: ${name}: ${message.slice(0, 200)}`);
    return fail(/timeout/i.test(message) || now() >= deadline ? 'timeout' : 'unreachable');
  }
}
