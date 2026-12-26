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
import type { Finding } from '@shared/findings/contract';
import { ownText } from '@shared/planSentences';
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { VERIFIER_USER_AGENT } from '../../utils/verifierUserAgent';
import { nextTurn, turnIsOver } from '../../utils/eventLoopTurns';
import { readBoundedBody } from '../../utils/boundedBody';
import { isBotProtectionAnswer } from '../../utils/botProtection';
import { computeContentHash } from '../../workers/analysis/contentHash';
import {
  evaluateAssertion,
  resourceRequests,
  type AssertionOutcome,
  type FileOrPageAssertion,
  type TextResource,
  type VerifyResources,
} from './assertions';
import { checkRobots, robotsQuestion } from './robotsVerify';

export interface FetchedResource {
  status: number;
  finalUrl: string;
  body: string;
  /** True when the body was cut off at the size cap. Missing means false. */
  truncated?: boolean;
  /** True when a firewall or bot protection answered in place of the site. */
  botProtection?: boolean;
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
  /** Every page of the site run. A robots.txt finding of a site is about all of them. */
  sitePages?: readonly string[];
  /** Hard ceiling on fetches per call, so one request cannot crawl a site. */
  maxResources?: number;
  timeoutMs?: number;
  /** How long to keep starting fetches, in ms. Defaults to 15s. */
  budgetMs?: number;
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
/** Fetches in flight at once. */
const FETCH_CONCURRENCY = 6;
/**
 * Stop starting fetches after this long. A fetch already running can take up
 * to DEFAULT_TIMEOUT_MS more, so the call ends inside the 30s request limit.
 */
const DEFAULT_BUDGET_MS = 15_000;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const USER_AGENT = VERIFIER_USER_AGENT;
/** A new scan has a price only in the cloud. */
const SCAN_PRICE = ownText(' (that uses one credit)', '');

/** Fetches through the SSRF-guarded, IP-pinned helper the analyzer uses. */
export const defaultFetcher: ResourceFetcher = async (url) => {
  const deadline = Date.now() + DEFAULT_TIMEOUT_MS;
  const response = await fetchWithTimeout(
    url,
    { headers: { 'User-Agent': USER_AGENT, Accept: '*/*' } },
    DEFAULT_TIMEOUT_MS,
  );
  const { body, truncated } = await readBoundedBody(response, MAX_BODY_BYTES, deadline);
  const { status, headers } = response;
  return {
    status,
    finalUrl: response.url || url,
    body,
    truncated,
    ...(isBotProtectionAnswer({ status, headers, body }) ? { botProtection: true } : {}),
  };
};

function assertionsOf(finding: Finding): FileOrPageAssertion[] {
  if (finding.verify.mode !== 'assert') return [];
  return finding.verify.assertions.filter(
    (a): a is FileOrPageAssertion => a.check !== 'robots_allows',
  );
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
      reason: `The page has changed, but ${finding.metric} is scored by analysis rather than a single fetch and this version has not been scored yet. Run analyze_website on this URL to confirm the fix${SCAN_PRICE}.`,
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
    return `${finding.metric} is scored by analysis, not by a single fetch. Re-run analyze_website on this URL to confirm the fix${SCAN_PRICE}.`;
  }
  if (finding.verify.mode === 'manual') {
    return finding.verify.guidance;
  }
  return 'Nothing could be checked for this finding.';
}

const COULD_NOT_FETCH = /could not fetch/i;
const ROBOTS_OVER_LIMIT = /^could not check .*robots\.txt/i;

function statusOf(checks: AssertionOutcome[]): FindingVerification['status'] {
  if (checks.length === 0) return 'unverifiable';
  const failed = checks.filter((c) => !c.passed);
  if (failed.length === 0) return 'verified';
  // "Could not fetch" and our own limit are not evidence of failure. The checks
  // that passed do not make them a failure either.
  const unproven = failed.every(
    ({ detail }) => COULD_NOT_FETCH.test(detail) || ROBOTS_OVER_LIMIT.test(detail),
  );
  return unproven ? 'unverifiable' : 'still_failing';
}

export async function verifyFindings(
  findings: Finding[],
  options: VerifyOptions = {},
): Promise<FindingVerification[]> {
  const fetchResource = options.fetchResource ?? defaultFetcher;
  const maxResources = options.maxResources ?? DEFAULT_MAX_RESOURCES;

  const robotsQuestions = findings.map((f) => robotsQuestion(f, options.sitePages));
  const robotsFiles = new Map<string, TextResource>();
  const needs = resourceRequests(findings.flatMap(assertionsOf));

  // One budget across the whole call, spent in priority order: the shared
  // files first, then pages, so a long page list cannot starve robots.txt.
  const wanted: Array<{ kind: 'robots' | 'llms' | 'sitemap' | 'page'; url: string }> = [];
  const robotsOrigins = robotsQuestions.flatMap((q) => [...(q?.pathsByOrigin.keys() ?? [])]);
  for (const origin of new Set(robotsOrigins)) {
    wanted.push({ kind: 'robots', url: `${origin}/robots.txt` });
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
  // Fetch a few at a time, and stop starting new ones when the budget is spent.
  // One at a time, 20 slow pages would run for minutes, past the 30s request
  // limit, and the caller would get a timeout instead of an answer. What was
  // not fetched in time is left missing, so its checks say "unproven".
  const queue = wanted.slice(0, maxResources);
  const budgetEnds = Date.now() + (options.budgetMs ?? DEFAULT_BUDGET_MS);
  const fetchNext = async (): Promise<void> => {
    for (let request = queue.shift(); request; request = queue.shift()) {
      if (Date.now() >= budgetEnds) return;
      try {
        const fetched = await fetchResource(request.url);
        const { status, body, botProtection } = fetched;
        const text: TextResource = { status, text: body, botProtection };
        if (request.kind === 'robots') robotsFiles.set(new URL(request.url).origin, text);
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
  };
  await Promise.all(
    Array.from({ length: Math.min(FETCH_CONCURRENCY, queue.length) }, () => fetchNext()),
  );

  const verifiedAt = new Date().toISOString();

  return Promise.all(
    findings.map(async (finding, i) => {
      const assertions = assertionsOf(finding);
      const robots = robotsQuestions[i];
      if (assertions.length === 0 && !robots) {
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

      while (turnIsOver()) await nextTurn();
      const checks = robots
        ? await checkRobots(robots, robotsFiles)
        : assertions.map((assertion) => evaluateAssertion(assertion, resources));
      const status = statusOf(checks);
      return {
        findingId: finding.id,
        ruleId: finding.ruleId,
        status,
        checks,
        verifiedAt,
        ...(status === 'unverifiable'
          ? {
              reason: checks.some((c) => ROBOTS_OVER_LIMIT.test(c.detail))
                ? 'robots.txt takes too long to check. Make it shorter, with fewer wildcard rules.'
                : 'Could not fetch what this check needs. Try again once the site responds.',
            }
          : {}),
      };
    }),
  );
}
