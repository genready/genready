/**
 * Confirms a fix without re-running an analysis.
 *
 * One fetch of the raw bytes, then the finding's own assertions. No browser,
 * no model, no credit, which is what makes an iterate-until-green loop
 * affordable. Raw HTML is also exactly what a non-JS AI crawler sees, so this
 * is the honest check rather than a cheap approximation of one.
 *
 * Three outcomes, and the difference between the last two matters:
 *   verified       every assertion passed
 *   still_failing  we looked and the problem is still there
 *   unverifiable   we could not look, or this finding needs a fresh scan
 *
 * A finding is never reported fixed because a fetch failed.
 */
import type { Assertion, Finding } from '@shared/findings/contract';
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { computeContentHash } from '../../workers/analysis/contentHash';
import {
  evaluateAssertion,
  resourceRequests,
  type AssertionOutcome,
  type VerifyResources,
} from './assertions';

export interface FetchedResource {
  status: number;
  finalUrl: string;
  body: string;
  /** True when the body was cut off at the size cap. Missing means false. */
  truncated?: boolean;
}

export type ResourceFetcher = (url: string) => Promise<FetchedResource>;

export interface FindingVerification {
  findingId: string;
  ruleId: string;
  status: 'verified' | 'still_failing' | 'unverifiable';
  checks: AssertionOutcome[];
  verifiedAt: string;
  /** Present when nothing could be proven, saying what would prove it. */
  reason?: string;
}

export interface VerifyOptions {
  fetchResource?: ResourceFetcher;
  /** Hard ceiling on fetches per call, so one request cannot crawl a site. */
  maxResources?: number;
  timeoutMs?: number;
  /**
   * The content hash of the scan these findings came from.
   *
   * With it, a `rescore` finding can be answered without a model: if the page
   * still hashes to this, the content has not changed, so a score derived from
   * that content cannot have changed either.
   */
  baselineHash?: string | null;
  /**
   * Has this exact content already been scored? Returns the rule ids still
   * failing in that analysis, or null when nothing has scored it.
   *
   * Injected so this module keeps its distance from the database and stays
   * testable without one.
   */
  lookupScoredContent?: (url: string, contentHash: string) => Promise<Set<string> | null>;
}

const DEFAULT_MAX_RESOURCES = 20;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const USER_AGENT = 'GenReady-Verifier/1.0 (+https://genready.ai/docs/api)';

/** One read from the body, or a rejection once the call's deadline passes. */
function readBefore(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  const remaining = deadline - Date.now();
  const expired = new Error(`Body read timeout after ${DEFAULT_TIMEOUT_MS}ms`);
  if (remaining <= 0) return Promise.reject(expired);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(expired), remaining);
  });
  return Promise.race([reader.read(), timeout]).finally(() => clearTimeout(timer));
}

/**
 * Reads at most `maxBytes` of the body, decoded as UTF-8, before `deadline`.
 *
 * fetchWithTimeout's timer stops once the headers arrive, so a body that is
 * huge or drips in slowly would otherwise hold the request and its memory
 * open for as long as the remote side likes.
 */
async function readBoundedBody(
  response: Response,
  maxBytes: number,
  deadline: number,
): Promise<{ body: string; truncated: boolean }> {
  if (!response.body) return { body: '', truncated: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let received = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await readBefore(reader, deadline);
      if (done) break;
      const room = maxBytes - received;
      if (value.byteLength > room) {
        body += decoder.decode(value.subarray(0, room), { stream: true });
        // Not awaited, same as the error path: a stalled body may never settle its
        // cancel, and the deadline must still hold.
        void reader.cancel().catch(() => undefined);
        return { body: body + decoder.decode(), truncated: true };
      }
      received += value.byteLength;
      body += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    // Not awaited: a stalled body may never settle its cancel either.
    reader.cancel().catch(() => undefined);
    throw error;
  }
  return { body: body + decoder.decode(), truncated: false };
}

/** Fetches through the SSRF-guarded, IP-pinned helper the analyzer uses. */
export const defaultFetcher: ResourceFetcher = async (url) => {
  const deadline = Date.now() + DEFAULT_TIMEOUT_MS;
  const response = await fetchWithTimeout(
    url,
    { headers: { 'User-Agent': USER_AGENT, Accept: '*/*' } },
    DEFAULT_TIMEOUT_MS,
  );
  const { body, truncated } = await readBoundedBody(response, MAX_BODY_BYTES, deadline);
  return {
    status: response.status,
    finalUrl: response.url || url,
    body,
    truncated,
  };
};

function assertionsOf(finding: Finding): Assertion[] {
  return finding.verify.mode === 'assert' ? finding.verify.assertions : [];
}

/** The page a rescore finding is about, when it names exactly one. */
function rescoreUrl(finding: Finding): string | null {
  if (finding.verify.mode !== 'rescore') return null;
  return finding.scope.urls[0] ?? null;
}

/**
 * Answer a scored finding without paying for a model.
 *
 * Two cases are free and definite. If the page still hashes to what it hashed
 * when the finding was raised, nothing a score depends on has changed, so the
 * problem is still there. If the content HAS changed and something has already
 * scored that exact content, reuse it.
 *
 * Anything else is honestly unverifiable: the page moved and nobody has scored
 * it, and guessing would be worse than saying so.
 */
async function verifyByRescore(
  finding: Finding,
  page: { status: number; html: string } | undefined,
  options: VerifyOptions,
): Promise<{ status: FindingVerification['status']; reason?: string }> {
  // An error page is not the page. Hashing it would say the content changed,
  // and a stale cache entry could then call a finding fixed on the strength of
  // a 404 body.
  if (!page || page.status < 200 || page.status >= 300) {
    return {
      status: 'unverifiable',
      reason: page
        ? `The page answered ${page.status}, so there was nothing to compare. Check the URL is still live.`
        : 'Could not fetch the page to compare it. Try again once the site responds.',
    };
  }

  const current = computeContentHash(page.html);

  if (options.baselineHash && current === options.baselineHash) {
    return {
      status: 'still_failing',
      reason:
        'The page content has not changed since the scan that raised this, so its score cannot have changed either. Edit the page, then check again.',
    };
  }

  const stillFailing = options.lookupScoredContent
    ? await options.lookupScoredContent(finding.scope.urls[0] ?? '', current)
    : null;

  if (!stillFailing) {
    return {
      status: 'unverifiable',
      reason: `The page has changed, but ${finding.metric} is scored by analysis rather than a single fetch and this version has not been scored yet. Run analyze_website on this URL to confirm the fix (that uses one credit).`,
    };
  }

  return stillFailing.has(finding.ruleId)
    ? {
        status: 'still_failing',
        reason: `This version of the page has been scored and ${finding.metric} is still flagged.`,
      }
    : { status: 'verified' };
}

function unverifiableReason(finding: Finding): string {
  if (finding.verify.mode === 'rescore') {
    return `${finding.metric} is scored by analysis, not by a single fetch. Re-run analyze_website on this URL to confirm the fix (that uses one credit).`;
  }
  if (finding.verify.mode === 'manual') {
    return finding.verify.guidance;
  }
  return 'Nothing could be checked for this finding.';
}

function statusOf(checks: AssertionOutcome[]): FindingVerification['status'] {
  if (checks.length === 0) return 'unverifiable';
  if (checks.every((c) => c.passed)) return 'verified';
  // "Could not fetch" is not evidence of failure, so a finding whose checks all
  // went unproven stays unverifiable rather than looking broken.
  const allUnproven = checks.every((c) => !c.passed && /could not fetch/i.test(c.detail));
  return allUnproven ? 'unverifiable' : 'still_failing';
}

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export async function verifyFindings(
  findings: Finding[],
  options: VerifyOptions = {},
): Promise<FindingVerification[]> {
  const fetchResource = options.fetchResource ?? defaultFetcher;
  const maxResources = options.maxResources ?? DEFAULT_MAX_RESOURCES;

  const checkable = findings.filter((f) => assertionsOf(f).length > 0);
  const allAssertions = checkable.flatMap(assertionsOf);
  const needs = resourceRequests(allAssertions);

  // One budget across the whole call, spent in priority order: the shared
  // files first, then pages, so a long page list cannot starve robots.txt.
  const wanted: Array<{ kind: 'robots' | 'llms' | 'sitemap' | 'page'; url: string }> = [];
  if (needs.robotsTxt) {
    const robotsOrigin =
      originOf(needs.pageUrls[0]) ??
      originOf(needs.sitemapUrls[0]) ??
      originOf(checkable[0]?.scope.urls[0]);
    if (robotsOrigin) wanted.push({ kind: 'robots', url: `${robotsOrigin}/robots.txt` });
  }
  if (needs.llmsTxtUrl) wanted.push({ kind: 'llms', url: needs.llmsTxtUrl });
  for (const url of needs.sitemapUrls) wanted.push({ kind: 'sitemap', url });
  for (const url of needs.pageUrls) wanted.push({ kind: 'page', url });

  // Scored findings carry no assertions, so nothing above asks for their page.
  // They still need it: comparing its hash is what makes them answerable.
  const alreadyWanted = new Set(wanted.map((w) => w.url));
  for (const finding of findings) {
    const url = rescoreUrl(finding);
    if (url && !alreadyWanted.has(url)) {
      alreadyWanted.add(url);
      wanted.push({ kind: 'page', url });
    }
  }

  const resources: VerifyResources = { pages: {}, sitemaps: {} };
  for (const request of wanted.slice(0, maxResources)) {
    try {
      const fetched = await fetchResource(request.url);
      const text = { status: fetched.status, text: fetched.body };
      if (request.kind === 'robots') resources.robotsTxt = text;
      else if (request.kind === 'llms') resources.llmsTxt = text;
      else if (request.kind === 'sitemap') resources.sitemaps![request.url] = text;
      else {
        resources.pages[request.url] = {
          status: fetched.status,
          finalUrl: fetched.finalUrl,
          html: fetched.body,
        };
      }
    } catch {
      // Leave it missing: assertions report it as unproven rather than failed.
    }
  }

  const verifiedAt = new Date().toISOString();

  return Promise.all(
    findings.map(async (finding) => {
      const assertions = assertionsOf(finding);
      if (assertions.length === 0) {
        const url = rescoreUrl(finding);
        if (url) {
          const { status, reason } = await verifyByRescore(finding, resources.pages[url], options);
          return {
            findingId: finding.id,
            ruleId: finding.ruleId,
            status,
            checks: [],
            verifiedAt,
            ...(reason ? { reason } : {}),
          };
        }
        return {
          findingId: finding.id,
          ruleId: finding.ruleId,
          status: 'unverifiable' as const,
          checks: [],
          verifiedAt,
          reason: unverifiableReason(finding),
        };
      }

      const checks = assertions.map((assertion) => evaluateAssertion(assertion, resources));
      const status = statusOf(checks);
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        status,
        checks,
        verifiedAt,
        ...(status === 'unverifiable'
          ? { reason: 'Could not fetch what this check needs. Try again once the site responds.' }
          : {}),
      };
    }),
  );
}
