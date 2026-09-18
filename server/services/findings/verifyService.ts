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
}

const DEFAULT_MAX_RESOURCES = 20;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const USER_AGENT = 'GenReady-Verifier/1.0 (+https://genready.ai/docs/api)';

/** Fetches through the SSRF-guarded, IP-pinned helper the analyzer uses. */
export const defaultFetcher: ResourceFetcher = async (url) => {
  const response = await fetchWithTimeout(
    url,
    { headers: { 'User-Agent': USER_AGENT, Accept: '*/*' } },
    DEFAULT_TIMEOUT_MS,
  );
  const text = await response.text();
  return {
    status: response.status,
    finalUrl: response.url || url,
    body: text.slice(0, MAX_BODY_BYTES),
  };
};

function assertionsOf(finding: Finding): Assertion[] {
  return finding.verify.mode === 'assert' ? finding.verify.assertions : [];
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

  return findings.map((finding) => {
    const assertions = assertionsOf(finding);
    if (assertions.length === 0) {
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
  });
}
