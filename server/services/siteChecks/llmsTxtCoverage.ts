import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { fetchTextResource } from '../../utils/crawlFetchers';
import { readBoundedBody } from '../../utils/boundedBody';
import { isBotProtectionAnswer } from '../../utils/botProtection';
import { PAGE_TEXT_MAX_BYTES } from '../siteAnalysis/fetchPageText';
import type { LlmsTxtCoverageResult } from '@shared/siteChecks';
import { parseLlmsTxt, evaluateConformance } from './llmsTxtParser';
import { detectLlmsTxtDiscovery } from './llmsTxtDiscovery';

const FETCH_TIMEOUT_MS = 6000;
const LLMS_TXT_MAX_BYTES = 1024 * 1024;
const LIST_CAP = 20;

/**
 * How many candidate stale entries we will actually check.
 *
 * Calling a URL stale is a claim that it is dead, so it gets verified rather
 * than inferred from absence. Verification costs one request each, so it is
 * bounded; anything past the budget is reported as unverified, never as a
 * finding.
 */
const STALE_VERIFY_LIMIT = 10;
/** Page types whose absence from llms.txt is worth flagging. */
const TOP_PAGE_TYPES = new Set(['homepage', 'landing', 'product']);

export interface FetchedResource {
  text: string;
  /** Lower-cased header names. */
  headers: Record<string, string>;
}

export interface LlmsTxtCoverageInput {
  hostname: string;
  discovered: Array<{ url: string; pageType: string }>;
  /** Null means there is no such file. Throwing means "could not tell", and the check gives no answer. */
  fetchText?: (url: string) => Promise<string | null>;
  /** Fetches the homepage so v2 link relations can be read. Null means it could not be read. */
  fetchPage?: (url: string) => Promise<FetchedResource | null>;
  /**
   * Does this URL resolve? Used to verify a candidate stale entry before
   * reporting it. Throwing means "could not tell", which reads as unverified.
   */
  checkUrl?: (url: string) => Promise<boolean>;
}

async function defaultFetchText(url: string): Promise<string | null> {
  const { content, status, contentType, botProtection } = await fetchTextResource(
    url,
    LLMS_TXT_MAX_BYTES,
  );
  if (status === 'error' || botProtection) throw new Error(`Could not read ${url}`);
  // SPA catch-all defense: an HTML 200 for llms.txt is not an llms.txt.
  return contentType?.includes('text/html') ? null : content;
}

/**
 * HEAD the URL, falling back to GET for servers that reject HEAD. Any thrown
 * error propagates, so the caller can record the candidate as unverified
 * rather than guessing.
 */
async function defaultCheckUrl(url: string): Promise<boolean> {
  const resp = await fetchWithTimeout(url, { method: 'HEAD' }, FETCH_TIMEOUT_MS);
  if (resp.status === 405 || resp.status === 501) {
    const viaGet = await fetchWithTimeout(url, {}, FETCH_TIMEOUT_MS);
    // Only the status matters; release the socket instead of leaving the body open.
    void viaGet.body?.cancel().catch(() => undefined);
    return viaGet.ok;
  }
  return resp.ok;
}

async function defaultFetchPage(url: string): Promise<FetchedResource | null> {
  try {
    const deadline = Date.now() + FETCH_TIMEOUT_MS;
    const resp = await fetchWithTimeout(url, {}, FETCH_TIMEOUT_MS);
    if (!resp.ok) {
      void resp.body?.cancel().catch(() => undefined);
      return null;
    }
    const headers: Record<string, string> = {};
    resp.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    // Bounded: the fetch timer stops at the headers (security audit run-2).
    const { body } = await readBoundedBody(resp, PAGE_TEXT_MAX_BYTES, deadline);
    const { status } = resp;
    if (isBotProtectionAnswer({ status, headers: resp.headers, body })) return null;
    return { text: body, headers };
  } catch {
    return null;
  }
}

/** Normalize for comparison: lowercase host, strip trailing slash and hash. */
function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    u.hash = '';
    let path = u.pathname;
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    return `${u.protocol}//${u.hostname.toLowerCase()}${path}${u.search}`;
  } catch {
    return null;
  }
}

/** `www.` is not a different site. */
function registrableHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

function isSameSite(rawUrl: string, siteHost: string): boolean {
  try {
    return registrableHost(new URL(rawUrl).hostname) === registrableHost(siteHost);
  } catch {
    return false;
  }
}

/** Strip a trailing slash so paths compare consistently. */
function pathOf(rawUrl: string): string | null {
  try {
    const path = new URL(rawUrl).pathname;
    return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  } catch {
    return null;
  }
}

/**
 * Extract absolute http(s) URLs from markdown links and bare URLs.
 * Fallback for files too malformed to parse into sections — coverage is still
 * worth reporting even when the structure is not conformant.
 */
export function extractLlmsTxtUrls(content: string): string[] {
  const out = new Set<string>();
  const mdLinks = Array.from(content.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g));
  for (const m of mdLinks) out.add(m[1]);
  const bare = Array.from(content.matchAll(/(?<![(\]])\bhttps?:\/\/[^\s)\]]+/g));
  for (const m of bare) out.add(m[0]);
  return Array.from(out);
}

const NO_DISCOVERY = { describedByLink: false, markdownAlternateLink: false };

/**
 * Read the site's llms.txt and measure it two ways: conformance to the
 * llms.txt v2 spec (https://llmstxt.org/), and coverage of the pages we
 * actually found on the site.
 */
export async function computeLlmsTxtCoverage(
  input: LlmsTxtCoverageInput,
): Promise<LlmsTxtCoverageResult> {
  const fetchText = input.fetchText ?? defaultFetchText;
  const fetchPage = input.fetchPage ?? defaultFetchPage;
  const checkUrl = input.checkUrl ?? defaultCheckUrl;
  const base = `https://${input.hostname}`;

  // v2 discovery: the homepage may declare where its llms.txt lives, which is
  // the only reliable way to find one published at a subpath.
  let describedByUrl: string | null = null;
  let discovery = { ...NO_DISCOVERY };
  let homepageRead = false;
  try {
    const home = await fetchPage(`${base}/`);
    if (home) {
      homepageRead = true;
      const found = detectLlmsTxtDiscovery({
        html: home.text || null,
        linkHeader: home.headers['link'] ?? null,
        baseUrl: `${base}/`,
      });
      describedByUrl = found.describedByUrl;
      discovery = {
        describedByLink: found.describedByUrl !== null,
        markdownAlternateLink: found.markdownAlternateUrl !== null,
      };
    }
  } catch {
    // A file at the root is an answer without the homepage. Without one, see below.
  }

  const rootUrl = `${base}/llms.txt`;
  const [rootContent, fullContent] = await Promise.all([
    fetchText(rootUrl),
    // Optional, and no finding depends on it, so a failed read must not stop the check.
    fetchText(`${base}/llms-full.txt`).catch(() => null),
  ]);

  let content = rootContent;
  let sourceUrl = rootUrl;
  if (content === null && describedByUrl && describedByUrl !== rootUrl) {
    content = await fetchText(describedByUrl);
    if (content !== null) sourceUrl = describedByUrl;
  }

  // The homepage can name another address for the file, so without it "not at
  // /llms.txt" is not a full answer.
  if (content === null && !homepageRead) {
    throw new Error(`No llms.txt at ${rootUrl}, and the homepage could not be read`);
  }

  if (content === null) {
    return {
      status: 'fail',
      present: false,
      fullVariantPresent: fullContent !== null,
      listedCount: 0,
      matchedCount: 0,
      topPagesMissing: [],
      staleEntries: [],
      externalLinkCount: 0,
      discovery,
    };
  }

  const doc = parseLlmsTxt(content);
  const { level, findings, structure } = evaluateConformance(doc);

  // Prefer URLs parsed out of proper file lists. A file too malformed to have
  // any still deserves a coverage reading, so fall back to raw extraction.
  const parsedUrls = doc.sections.flatMap((s) => s.links.map((l) => l.url));
  // A relative link resolves against the file, as in any markdown document.
  const listedRaw = (parsedUrls.length > 0 ? parsedUrls : extractLlmsTxtUrls(content)).map((u) =>
    URL.canParse(u, sourceUrl) ? new URL(u, sourceUrl).toString() : u,
  );

  // Map normalizedUrl -> first raw form seen, deduping on normalized form.
  const listedByNormalized = new Map<string, string>();
  const unparseableRaw: string[] = [];
  for (const raw of listedRaw) {
    const n = normalizeUrl(raw);
    if (n === null) {
      unparseableRaw.push(raw);
    } else if (!listedByNormalized.has(n)) {
      listedByNormalized.set(n, raw);
    }
  }

  const listedCount = listedByNormalized.size + unparseableRaw.length;

  // Index discovered pages by path, so www/apex differences and the markdown
  // variant of a page still count as covering it.
  const discoveredByPath = new Map<string, { url: string; pageType: string }>();
  for (const d of input.discovered) {
    const path = pathOf(d.url);
    if (path !== null) discoveredByPath.set(path, d);
  }

  // Casing differences between a listed URL and the discovered one are almost
  // always the same page, and treating them as different produced a dead-link
  // report for a page sitting right there in the sitemap.
  const discoveredByLowerPath = new Map<string, string>();
  for (const path of Array.from(discoveredByPath.keys())) {
    if (!discoveredByLowerPath.has(path.toLowerCase())) {
      discoveredByLowerPath.set(path.toLowerCase(), path);
    }
  }

  /** The discovered path a listed URL covers, or null if it covers none. */
  function coveredPath(raw: string): string | null {
    const path = pathOf(raw);
    if (path === null) return null;

    const match = (candidate: string): string | null => {
      if (discoveredByPath.has(candidate)) return candidate;
      return discoveredByLowerPath.get(candidate.toLowerCase()) ?? null;
    };

    const direct = match(path);
    if (direct !== null) return direct;

    // A link to the markdown version covers the page it mirrors, in either
    // v2 form: `page.md` (extension replaced) or `page.html.md` (appended).
    const withoutMd = path.replace(/\.(md|markdown)$/i, '');
    const mirrored = match(withoutMd);
    if (mirrored !== null) return mirrored;

    if ((withoutMd === '/index' || withoutMd === '/index.html') && discoveredByPath.has('/')) {
      return '/';
    }
    return null;
  }

  let matchedCount = 0;
  let externalLinkCount = 0;
  const staleEntries: string[] = [];
  const unverifiedEntries: string[] = [];
  const staleCandidates: string[] = [];
  const coveredPaths = new Set<string>();

  for (const raw of Array.from(listedByNormalized.values())) {
    if (!isSameSite(raw, input.hostname)) {
      // Off-site links are legitimate: the spec names them as a reason
      // llms.txt is more useful than sitemap.xml. Never stale, never fetched.
      externalLinkCount++;
      continue;
    }

    const path = coveredPath(raw);
    if (path !== null) {
      matchedCount++;
      coveredPaths.add(path);
      continue;
    }

    // Not matched to a page we discovered. That is not evidence it is dead:
    // discovery may not have reached it, or it may be a markdown-only
    // companion with no HTML twin to match. Verify before reporting.
    staleCandidates.push(raw);
  }

  // An entry that is not a parseable URL is broken by inspection — no request
  // needed, and none possible.
  for (const raw of unparseableRaw) {
    if (staleEntries.length < LIST_CAP) staleEntries.push(raw);
  }

  const toVerify = staleCandidates.slice(0, STALE_VERIFY_LIMIT);
  const verdicts = await Promise.all(
    toVerify.map(async (url) => {
      try {
        return { url, resolves: await checkUrl(url) };
      } catch {
        return { url, resolves: null as boolean | null };
      }
    }),
  );

  for (const { url, resolves } of verdicts) {
    if (resolves === true) continue; // live: nothing to report
    if (resolves === false) {
      if (staleEntries.length < LIST_CAP) staleEntries.push(url);
    } else if (unverifiedEntries.length < LIST_CAP) {
      unverifiedEntries.push(url);
    }
  }

  // Beyond the budget we simply do not know.
  for (const url of staleCandidates.slice(STALE_VERIFY_LIMIT)) {
    if (unverifiedEntries.length < LIST_CAP) unverifiedEntries.push(url);
  }

  const topPagesMissing: string[] = [];
  for (const d of input.discovered) {
    if (!TOP_PAGE_TYPES.has(d.pageType)) continue;
    const path = pathOf(d.url);
    if (path !== null && !coveredPaths.has(path) && topPagesMissing.length < LIST_CAP) {
      topPagesMissing.push(d.url);
    }
  }

  return {
    // A malformed file is no more usable to an agent than a missing one.
    status:
      level === 'malformed'
        ? 'fail'
        : topPagesMissing.length > 0 || staleEntries.length > 0
          ? 'warn'
          : 'pass',
    present: true,
    fullVariantPresent: fullContent !== null,
    listedCount,
    matchedCount,
    topPagesMissing,
    staleEntries,
    unverifiedEntries,
    sourceUrl,
    conformance: {
      level,
      findings: findings.map((f) => ({
        code: f.code,
        severity: f.severity,
        message: f.message,
      })),
    },
    structure,
    externalLinkCount,
    discovery,
  };
}
