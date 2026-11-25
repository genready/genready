import robotsParser from 'robots-parser';
import { XMLParser } from 'fast-xml-parser';
import { extractableContentDeduction } from '@shared/extractableContent';
import { CRAWLABILITY_SCORING_VERSION } from '@shared/crawlabilityScoring';
import { crawlabilitySummary } from '@shared/scoreBands';
import * as cheerio from 'cheerio';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { readBoundedBody } from '../utils/boundedBody';
import { PAGE_TEXT_MAX_BYTES } from './siteAnalysis/fetchPageText';
import { hostCache } from '../utils/hostCache';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';
import { detectWafBlocking, WafDetectionResult } from './wafDetector';
import { parseRobots, isAllowed } from './siteChecks/robotsEval';
import { AI_BOTS } from './siteChecks/aiAccessMap';
import { AI_SEARCH_BOTS } from '@shared/siteChecks';
import {
  parseLlmsTxt,
  evaluateConformance,
  type LlmsTxtConformanceLevel,
} from './siteChecks/llmsTxtParser';
import { crawlerPageHeaders } from '../utils/crawlerIdentity';

// Data structure interfaces as specified
interface AnalysisResult {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  recommendation: string | null;
}

export interface AiDirectives {
  noai: boolean;
  noimageai: boolean;
  noindex: boolean;
  raw: string[];
}

export interface HtmlSizeAnalysis {
  bytes: number;
  domElements: number;
  status: 'Pass' | 'Warn' | 'Fail';
}

export interface PaywallDetection {
  detected: boolean;
  signals: string[];
  status: 'Pass' | 'Fail';
}

/** The status the site gave GenReadyBot when a browser name got the page. */
export interface BotRefusal {
  status: number;
}

export interface GateResult {
  triggered: boolean;
  level: 'fatal' | 'severe' | 'major' | null;
  cap: number;
  reason: string | null;
}

export interface CrawlabilityReport {
  httpsAnalysis: AnalysisResult;
  robotsAnalysis: AnalysisResult & {
    isAccessible: boolean;
    blockedGenerativeAgents: string[];
    robotsUrl: string;
    /**
     * On a Fail: whether `*` is blocked too (true), or only the AI agents are
     * while search engines still get in (false). Absent on reports from before
     * the AI-only case existed, when every Fail meant all crawlers.
     */
    genericCrawlersBlocked?: boolean;
    /**
     * Training crawlers robots.txt blocks from this page. Information only:
     * `blockedGenerativeAgents` holds the search and assistant bots, which are
     * the ones the score acts on. Absent on reports scored under version 1,
     * where `blockedGenerativeAgents` mixed both kinds.
     */
    blockedTrainingAgents?: string[];
  };
  llmTxtAnalysis: AnalysisResult & {
    isPresent: boolean;
    blocksLLMs: boolean;
    llmTxtUrl: string;
    /**
     * False when the probe could not get an answer. `isPresent: false` then
     * means "unknown", not "absent", and must not be reported as absence.
     */
    checked?: boolean;
    /** Grade against the llms.txt v2 spec. Undefined when no file is present. */
    conformance?: LlmsTxtConformanceLevel;
    /** Human-readable spec findings, for the report and fix plan. */
    findings?: string[];
  };
  sitemapAnalysis: AnalysisResult & {
    /**
     * The URL came from a Sitemap: line in robots.txt, so the file exists and
     * a failure means crawlers can't load it - not that there is no sitemap.
     */
    declared?: boolean;
    sitemapUrl: string | null;
    isAccessibleAndValid: boolean;
  };
  schemaAnalysis: AnalysisResult & {
    detectedSchemas: { type: string; isValid: boolean; format?: string }[];
  };
  // New Phase 1 fields
  wafAnalysis: WafDetectionResult;
  ttfbMs: number;
  aiDirectives: AiDirectives;
  htmlSizeAnalysis: HtmlSizeAnalysis;
  paywallDetection: PaywallDetection;
  altTextScore: number; // 0-3 points
  internalLinkScore: number; // 0 or 2 points
  jsVisibilityGapPercent: number | null; // 0-100, null = unknown
  extractableContentPercent: number | null; // 0-100 of the main text the AI extractor keeps, null = not measured
  /**
   * Set when the site refused GenReadyBot and served the same page to a
   * browser name. A verified block of crawlers the site does not know: it caps
   * the score at 10, and the report's content was read with the browser name.
   */
  botRefusal?: BotRefusal;
  rawScore: number;
  gate: GateResult;
  overallScore: number; // Final score after gate caps (0-100)
  summary: string;
  /** The scoring rules this report was scored under (shared/crawlabilityScoring.ts). Absent on older reports. */
  scoringVersion?: number;
}

/** Extra data passed into analyzeCrawlability from the worker/service layer */
export interface CrawlabilityExtraData {
  responseHeaders?: Headers | Record<string, string>;
  ttfbMs?: number;
  normalStatusCode?: number;
  altTextCoverage?: number; // 0-100 percentage
  internalLinkCount?: number;
  jsVisibilityGapPercent?: number | null; // 0-100 from jsVisibilityGap, null = unknown
  extractableContentPercent?: number | null; // 0-100 from extractableContent, null = not measured
}

// Main orchestrator function
export async function analyzeCrawlability(
  targetUrl: string,
  preloadedHtml?: string,
  extraData?: CrawlabilityExtraData,
): Promise<CrawlabilityReport> {
  try {
    const url = new URL(targetUrl);

    // 1. Use pre-fetched HTML if provided, otherwise fetch it
    let htmlContent = '';
    if (preloadedHtml) {
      htmlContent = preloadedHtml;
      console.log('Using pre-fetched HTML for crawlability analysis');
    } else {
      // Fallback to fetching if not provided (for backward compatibility)
      try {
        const response = await fetchWithTimeout(
          targetUrl,
          {
            headers: crawlerPageHeaders(),
          },
          8000,
        );

        if (response.ok) {
          // Bounded: the fetch timer stops at the headers (security audit run-2).
          ({ body: htmlContent } = await readBoundedBody(
            response,
            PAGE_TEXT_MAX_BYTES,
            Date.now() + 15_000,
          ));
        }
      } catch (error) {
        console.warn('Failed to fetch HTML content:', error);
      }
    }

    // 2. Call each sub-analysis function
    // Run synchronous check first
    const httpsAnalysis = checkHttps(url);

    // Compute HTML-based signals synchronously (cheerio is already loaded)
    const $ = cheerio.load(htmlContent);
    const aiDirectives = analyzeAiDirectives($, extraData?.responseHeaders);
    const htmlSizeAnalysis = analyzeHtmlSize(htmlContent, $);
    const paywallDetection = detectPaywall($);

    // Run ALL independent async operations in parallel for better performance
    const [robotsResult, llmTxtResult, schemaAnalysis, sitemapAnalysis, wafAnalysis] =
      await Promise.all([
        analyzeRobotsTxt(url),
        analyzeLlmTxt(url),
        analyzeSchema(htmlContent, targetUrl),
        analyzeSitemap(url, undefined),
        // The baseline length lets the probe tell a challenge page (which
        // replaces the content) from the real page (which may merely embed a
        // CAPTCHA widget or mention one).
        detectWafBlocking(targetUrl, extraData?.normalStatusCode ?? 200, {
          normalHtmlLength: htmlContent.length || undefined,
        }),
      ]);

    // Extract robots analysis and content from combined result
    const robotsAnalysis = robotsResult.analysis;
    const robotsContent = robotsResult.content;

    // If robots.txt had sitemap directive and initial sitemap analysis failed, retry with robots content
    let finalSitemapAnalysis = sitemapAnalysis;
    if (!sitemapAnalysis.isAccessibleAndValid && robotsContent) {
      const sitemapMatch = robotsContent.match(/Sitemap:\s*(.+)/i);
      if (sitemapMatch && sitemapMatch[1].trim() !== `${url.protocol}//${url.host}/sitemap.xml`) {
        finalSitemapAnalysis = await analyzeSitemap(url, robotsContent);
      }
    }

    // Create llm.txt analysis result
    const llmTxtAnalysis = createLlmTxtAnalysisResult(llmTxtResult);

    // TTFB from extra data (measured in the worker)
    const ttfbMs = extraData?.ttfbMs ?? 0;

    // Alt text & internal link scores from structural analysis
    const altTextScore = computeAltTextScore(extraData?.altTextCoverage ?? 0);
    const internalLinkScore = (extraData?.internalLinkCount ?? 0) > 0 ? 2 : 0;

    // JS visibility gap (may be null if not yet computed — will be patched later)
    const jsVisibilityGapPercent = extraData?.jsVisibilityGapPercent ?? null;
    // Likewise known only after extraction; patched in by the worker.
    const extractableContentPercent = extraData?.extractableContentPercent ?? null;

    // 3. Assemble report without final score
    const reportWithoutScore = {
      httpsAnalysis,
      robotsAnalysis,
      llmTxtAnalysis,
      sitemapAnalysis: finalSitemapAnalysis,
      schemaAnalysis,
      wafAnalysis,
      ttfbMs,
      aiDirectives,
      htmlSizeAnalysis,
      paywallDetection,
      altTextScore,
      internalLinkScore,
      jsVisibilityGapPercent,
      extractableContentPercent,
    };

    // 4. Calculate raw score + gate system
    const { rawScore, gate, finalScore } = calculateCrawlabilityScore(reportWithoutScore);

    // 5. Generate summary based on final score
    const summary = generateSummary(finalScore);

    // 6. Return the final CrawlabilityReport object
    return {
      ...reportWithoutScore,
      rawScore,
      gate,
      overallScore: finalScore,
      summary,
      scoringVersion: CRAWLABILITY_SCORING_VERSION,
    };
  } catch (error) {
    console.error('Error in analyzeCrawlability:', error);

    // Return a basic error report
    const errorResult: AnalysisResult = {
      status: 'Fail',
      message: 'Analysis failed due to an unexpected error.',
      recommendation: 'Please try again or contact support if the issue persists.',
    };

    const defaultWaf: WafDetectionResult = {
      status: 'Pass',
      message: 'Not tested',
      blockedUserAgents: [],
      responseCode: 0,
    };
    const defaultAiDirectives: AiDirectives = {
      noai: false,
      noimageai: false,
      noindex: false,
      raw: [],
    };
    const defaultHtmlSize: HtmlSizeAnalysis = { bytes: 0, domElements: 0, status: 'Pass' };
    const defaultPaywall: PaywallDetection = { detected: false, signals: [], status: 'Pass' };
    const defaultGate: GateResult = { triggered: false, level: null, cap: 100, reason: null };

    return {
      httpsAnalysis: errorResult,
      robotsAnalysis: {
        ...errorResult,
        isAccessible: false,
        blockedGenerativeAgents: [],
        robotsUrl: `${targetUrl.split('/').slice(0, 3).join('/')}/robots.txt`,
      },
      llmTxtAnalysis: {
        ...errorResult,
        isPresent: false,
        blocksLLMs: false,
        llmTxtUrl: `${targetUrl.split('/').slice(0, 3).join('/')}/llms.txt`,
      },
      sitemapAnalysis: {
        ...errorResult,
        sitemapUrl: null,
        isAccessibleAndValid: false,
      },
      schemaAnalysis: {
        ...errorResult,
        detectedSchemas: [],
      },
      wafAnalysis: defaultWaf,
      ttfbMs: 0,
      aiDirectives: defaultAiDirectives,
      htmlSizeAnalysis: defaultHtmlSize,
      paywallDetection: defaultPaywall,
      altTextScore: 0,
      internalLinkScore: 0,
      jsVisibilityGapPercent: null,
      extractableContentPercent: null,
      rawScore: 0,
      gate: defaultGate,
      overallScore: 0,
      summary: 'Analysis could not be completed due to technical errors.',
      scoringVersion: CRAWLABILITY_SCORING_VERSION,
    };
  }
}

/**
 * Recalculate crawlability score with the JS visibility gap factored in.
 * Called from the worker after jsVisibilityGap is computed (which happens
 * after the initial crawlability analysis).
 */
export function recalculateCrawlabilityWithJsGap(
  report: CrawlabilityReport,
  jsVisibilityGapPercent: number | null,
): CrawlabilityReport {
  if (jsVisibilityGapPercent === report.jsVisibilityGapPercent) {
    return report; // no change
  }
  return rescore({ ...report, jsVisibilityGapPercent });
}

/**
 * Recalculate crawlability score with extractable content factored in: the
 * share of the page's main text the AI extractor keeps. Called from the worker
 * once extraction has run, which is after the initial crawlability analysis.
 */
export function recalculateCrawlabilityWithExtractableContent(
  report: CrawlabilityReport,
  extractableContentPercent: number | null,
): CrawlabilityReport {
  if (extractableContentPercent === report.extractableContentPercent) {
    return report; // no change
  }
  return rescore({ ...report, extractableContentPercent });
}

/**
 * Recalculate crawlability for a site that refused GenReadyBot and served a
 * browser name. Unlike the firewall check, which sends other crawlers' names,
 * this is our own crawler being turned away, so it is a fact about the site.
 */
export function recalculateCrawlabilityWithBotRefusal(
  report: CrawlabilityReport,
  botRefusal: BotRefusal,
): CrawlabilityReport {
  return rescore({ ...report, botRefusal });
}

function rescore(updated: CrawlabilityReport): CrawlabilityReport {
  const { rawScore, gate, finalScore } = calculateCrawlabilityScore(updated);
  return {
    ...updated,
    rawScore,
    gate,
    overallScore: finalScore,
    summary: generateSummary(finalScore),
    // Scored again now, under the rules of now.
    scoringVersion: CRAWLABILITY_SCORING_VERSION,
  };
}

// A. HTTPS Analysis
function checkHttps(url: URL): AnalysisResult {
  if (url.protocol === 'https:') {
    return {
      status: 'Pass',
      message: 'Site uses HTTPS.',
      recommendation: null,
    };
  } else {
    return {
      status: 'Fail',
      message: 'Site is not secure (does not use HTTPS).',
      recommendation:
        'Migrate to HTTPS by installing an SSL certificate on your server. This is a critical trust signal for both users and AI agents.',
    };
  }
}

/**
 * Evaluate which AI crawlers a robots.txt blocks for a given path, using the
 * RFC 9309 evaluator (`robotsEval`) shared with the site-health AI-access map:
 * per-agent groups, `Allow` overrides, longest-prefix matching, `*`/`$`
 * wildcards.
 *
 * The path matters. This used to ask about the site root `/` no matter which
 * page was being analysed, which got both directions wrong. The common
 * allowlist shape —
 *
 *     User-agent: *
 *     Disallow: /
 *     Allow: /blog/
 *
 * — reads as a total block at `/`, so every page on such a site was reported
 * as blocked to all crawlers and gated to a crawlability score of 10,
 * including the pages the same file explicitly allows. In the other
 * direction, `Disallow: /blog/` scoped to GPTBot leaves the root open, so a
 * page that genuinely was blocked got reported as fully accessible.
 */
/** Fetch budget for /llms.txt, matching the other host-level resources. */
const LLMS_TXT_TIMEOUT_MS = 8000;
// Real llms.txt files are a few KB to a few hundred KB.
const LLMS_TXT_MAX_BYTES = 1024 * 1024;

const GENERIC_CRAWLER_UA = 'genready-generic-crawler'; // no own group → resolves to the `*` group

export function evaluateBlockedAiBots(
  robotsContent: string,
  path: string,
): {
  blockedAgents: string[];
  genericBlocked: boolean;
} {
  const rules = parseRobots(robotsContent);
  const target = path && path.startsWith('/') ? path : '/';
  const blockedAgents = AI_BOTS.filter((bot) => !isAllowed(rules, bot, target));
  const genericBlocked = !isAllowed(rules, GENERIC_CRAWLER_UA, target);
  return { blockedAgents, genericBlocked };
}

// Helper function to create llm.txt analysis result
//
// Graded against the llms.txt v2 spec (https://llmstxt.org/): presence alone
// says little, since a file with no H1 and no file lists gives an agent nothing
// to work with. The grade drives both the score and the recommendation.
function createLlmTxtAnalysisResult(llmTxtResult: {
  isPresent: boolean;
  blocksLLMs: boolean;
  llmTxtUrl: string;
  content: string | null;
  checked?: boolean;
}): CrawlabilityReport['llmTxtAnalysis'] {
  // The probe never got an answer. Report that, rather than asserting the
  // file is missing — sites that publish a perfectly good llms.txt were being
  // told to go and write one because a 3s fetch budget ran out.
  if (llmTxtResult.checked === false) {
    return {
      status: 'Warn',
      message: 'Could not reach /llms.txt to check it, so this result is unverified.',
      recommendation:
        'Check that /llms.txt responds quickly and reliably, so AI agents reading it do not time out either.',
      isPresent: false,
      blocksLLMs: false,
      llmTxtUrl: llmTxtResult.llmTxtUrl,
      checked: false,
    };
  }

  if (!llmTxtResult.isPresent || llmTxtResult.content === null) {
    return {
      status: 'Warn',
      message: 'No llms.txt file found, so AI agents have no curated map of your content.',
      recommendation:
        'Publish /llms.txt: an H1 with your site name, a blockquote summary, then H2 sections listing your key pages as [name](url): description. Point the links at markdown versions of those pages where you can.',
      isPresent: false,
      checked: true,
      blocksLLMs: false,
      llmTxtUrl: llmTxtResult.llmTxtUrl,
    };
  }

  // llms.txt is a content-curation standard (a curated index of pages for LLMs);
  // it has no blocking semantics, in either spec version.
  const { level, findings } = evaluateConformance(parseLlmsTxt(llmTxtResult.content));
  const messages = findings.map((f) => f.message);

  const base = {
    isPresent: true,
    blocksLLMs: false,
    llmTxtUrl: llmTxtResult.llmTxtUrl,
    conformance: level,
    findings: messages,
  };

  if (level === 'malformed') {
    return {
      ...base,
      status: 'Warn',
      message:
        'llms.txt is present but does not follow the spec, so agents may not be able to read it.',
      recommendation: messages[0] ?? 'Restructure the file to follow the llms.txt spec.',
    };
  }

  if (level === 'conformant') {
    return {
      ...base,
      status: 'Pass',
      message: 'llms.txt is present and follows the spec — a curated content index for LLMs.',
      recommendation: messages[0] ?? null,
    };
  }

  return {
    ...base,
    status: 'Pass',
    message:
      'llms.txt is present, follows the spec, and points agents at markdown versions of your pages.',
    recommendation: null,
  };
}

/** Points out of 4 for llms.txt, by spec conformance. */
export function scoreLlmsTxt(analysis: CrawlabilityReport['llmTxtAnalysis']): number {
  // Unverified, not absent: score in the middle. Zero would charge the site
  // for our failed request, and full marks would invent a file.
  if (analysis.checked === false) return 2;
  if (!analysis.isPresent) return 0;
  switch (analysis.conformance) {
    case 'exemplary':
      return 4;
    case 'conformant':
      return 3;
    case 'malformed':
      return 1;
    default:
      // Report predates conformance grading: fall back to presence.
      return 3;
  }
}

// Helper function to check llm.txt file (with caching)
//
// Returns the raw file so the caller can grade it against the spec. The cache
// stores the content verbatim: a lower-cased copy is fine for sniffing HTML
// but destroys the titles and URLs the parser needs.
async function analyzeLlmTxt(domainUrl: URL): Promise<{
  isPresent: boolean;
  blocksLLMs: boolean;
  llmTxtUrl: string;
  content: string | null;
  checked: boolean;
}> {
  const llmTxtUrl = `${domainUrl.protocol}//${domainUrl.host}/llms.txt`;
  const hostname = domainUrl.hostname;
  /** The server answered, and there is no llms.txt. */
  const absent = { isPresent: false, blocksLLMs: false, llmTxtUrl, content: null, checked: true };
  /** We never got an answer. Not the same thing, and not reported as absence. */
  const unknown = { isPresent: false, blocksLLMs: false, llmTxtUrl, content: null, checked: false };

  /** A server that answers /llms.txt with a page is answering a soft 404. */
  const looksLikeHtml = (content: string): boolean => {
    const t = content.trim().toLowerCase();
    return (
      t.startsWith('<!doctype') ||
      t.startsWith('<html') ||
      t.startsWith('<head') ||
      t.includes('</html>')
    );
  };

  try {
    const cached = hostCache.get(hostname, 'llms.txt');
    let llmTxtContent: string | null = null;

    if (cached) {
      console.log(`Using cached llm.txt for ${hostname}`);
      if (cached.status === 'error') return unknown;
      if (cached.status === 'not_found') return absent;

      // Guards against entries cached before this validation existed.
      const cachedContent = cached.content || null;
      if (cachedContent && looksLikeHtml(cachedContent)) {
        console.log(`Cached llm.txt for ${hostname} contains HTML, invalidating cache`);
        hostCache.set(hostname, 'llms.txt', null, 'not_found');
        return absent;
      }
      llmTxtContent = cachedContent;
    } else {
      // Same budget as the other host-level files: 3s left nothing for the
      // server once DNS, TLS and any redirect hop had been paid for.
      const response = await fetchWithTimeout(llmTxtUrl, {}, LLMS_TXT_TIMEOUT_MS);

      if (!response.ok) {
        hostCache.set(hostname, 'llms.txt', null, 'not_found');
        return absent;
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        console.log(`llm.txt for ${hostname} returned HTML content-type, treating as not found`);
        hostCache.set(hostname, 'llms.txt', null, 'not_found');
        return absent;
      }

      // Bounded in bytes and time, and so is the copy kept in hostCache: a site
      // could serve a small gzip that expands to gigabytes (security audit run-2).
      const { body: rawContent } = await readBoundedBody(
        response,
        LLMS_TXT_MAX_BYTES,
        Date.now() + LLMS_TXT_TIMEOUT_MS,
      );

      // Catches a wrong or missing content-type header.
      if (looksLikeHtml(rawContent)) {
        console.log(`llm.txt for ${hostname} contains HTML content, treating as not found`);
        hostCache.set(hostname, 'llms.txt', null, 'not_found');
        return absent;
      }

      llmTxtContent = rawContent;
      hostCache.set(hostname, 'llms.txt', llmTxtContent, 'success');
    }

    if (!llmTxtContent) return absent;

    // llms.txt is a content-curation index, not an access-control file: it has
    // no blocking directives in either spec version.
    return { isPresent: true, blocksLLMs: false, llmTxtUrl, content: llmTxtContent, checked: true };
  } catch (error) {
    // A failed probe is not an absent file, and it is not cached: caching it
    // would repeat this unverified result for every page on the host.
    console.warn('Error checking llm.txt:', error);
    return unknown;
  }
}

// B. Robots.txt / LLM.txt Analysis
// Returns both the analysis result AND the raw content to avoid duplicate fetches
async function analyzeRobotsTxt(
  domainUrl: URL,
): Promise<{ analysis: CrawlabilityReport['robotsAnalysis']; content: string | null }> {
  const robotsUrl = `${domainUrl.protocol}//${domainUrl.host}/robots.txt`;
  const hostname = domainUrl.hostname;

  try {
    const {
      content: robotsContent,
      status,
      httpStatus,
    } = await fetchRobotsTxt(hostname, `${domainUrl.protocol}//${domainUrl.host}`);

    // C5: a transient fetch failure is ambiguous — do NOT award full open-access
    // credit as if robots.txt were confirmed permissive. Signal uncertainty.
    if (status === 'error') {
      return {
        analysis: {
          status: 'Warn',
          message: httpStatus
            ? `robots.txt answered HTTP ${httpStatus}, so AI crawler access could not be verified.`
            : 'Could not fetch robots.txt to verify AI crawler access.',
          recommendation: httpStatus
            ? `Your robots.txt answers HTTP ${httpStatus}. Crawlers read a server error on robots.txt as a full disallow and stay away until it works again. Make it answer 200 with your rules, or 404 if you have no rules.`
            : 'robots.txt could not be retrieved (timeout or server error). Ensure it is reliably accessible so AI crawlers can read your access rules.',
          isAccessible: false,
          blockedGenerativeAgents: [],
          robotsUrl,
        },
        content: null,
      };
    }

    if (status !== 'success' || !robotsContent) {
      return {
        analysis: {
          status: 'Pass',
          message: 'robots.txt not found, which is acceptable. All agents are allowed by default.',
          recommendation: null,
          isAccessible: false,
          blockedGenerativeAgents: [],
          robotsUrl,
        },
        content: null,
      };
    }

    // RFC 9309 evaluation against the page actually being analysed, not the
    // site root: an allowlist robots.txt blocks `/` while permitting the very
    // page in front of us, and a section-scoped Disallow does the reverse.
    const analysedPath = domainUrl.pathname || '/';
    const { blockedAgents, genericBlocked } = evaluateBlockedAiBots(robotsContent, analysedPath);
    const atRoot = analysedPath === '/';
    // Only search and assistant bots decide the result: a page they cannot
    // read cannot be cited. Blocked training crawlers are reported, not scored.
    const isSearchBot = (bot: string) => (AI_SEARCH_BOTS as readonly string[]).includes(bot);
    const blockedSearch = blockedAgents.filter(isSearchBot);
    const blockedTraining = blockedAgents.filter((bot) => !isSearchBot(bot));

    // Total block (Fail) only when generic crawlers AND every AI bot are
    // blocked from this page. A site that blocks `*` but explicitly allows
    // named AI bots is NOT universally blocked (C2).
    if (genericBlocked && blockedAgents.length === AI_BOTS.length) {
      return {
        analysis: {
          status: 'Fail',
          message: atRoot
            ? 'All crawlers, including AI agents, are blocked by robots.txt.'
            : `All crawlers, including AI agents, are blocked from ${analysedPath} by robots.txt.`,
          recommendation: atRoot
            ? 'Remove or modify the "Disallow: /" directive for "User-agent: *" to allow crawlers access.'
            : `Your robots.txt disallows ${analysedPath} for every crawler. Add an "Allow" rule for this path, or narrow the "Disallow" directive that covers it.`,
          isAccessible: true,
          blockedGenerativeAgents: [...AI_SEARCH_BOTS],
          blockedTrainingAgents: blockedTraining,
          robotsUrl,
          genericCrawlersBlocked: true,
        },
        content: robotsContent,
      };
    }

    const where = atRoot ? '' : ` from ${analysedPath}`;
    const total = AI_SEARCH_BOTS.length;

    // Every AI agent blocked, search engines still allowed. No AI crawler can
    // read the page, so this fails (and gates at 10) like a full block.
    if (blockedSearch.length === total) {
      return {
        analysis: {
          status: 'Fail',
          message: `${total} of ${total} AI search and assistant agents are blocked${where}. Search engines can still crawl this page, but no AI search or assistant bot we check can read it.`,
          recommendation: `Your robots.txt blocks every AI search and assistant agent we check${where}: ${blockedSearch.join(', ')}. To be cited by AI search and assistants, remove or narrow the "Disallow" rules for at least the agents you want to reach you, such as OAI-SearchBot, PerplexityBot and Claude-SearchBot.`,
          isAccessible: true,
          blockedGenerativeAgents: blockedSearch,
          blockedTrainingAgents: blockedTraining,
          robotsUrl,
          genericCrawlersBlocked: false,
        },
        content: robotsContent,
      };
    }

    if (blockedSearch.length > 0) {
      return {
        analysis: {
          status: 'Warn',
          message: `${blockedSearch.length} of ${total} AI search and assistant agents ${blockedSearch.length === 1 ? 'is' : 'are'} blocked${where}.`,
          recommendation: `Your robots.txt file is blocking AI search and assistant agents${atRoot ? '' : ` from ${analysedPath}`}. These agents read a page to answer a question or to cite it. To improve readiness, review the "Disallow" directives for these user agents: ${blockedSearch.join(', ')}.`,
          isAccessible: true,
          blockedGenerativeAgents: blockedSearch,
          blockedTrainingAgents: blockedTraining,
          robotsUrl,
        },
        content: robotsContent,
      };
    }

    // Training crawlers only. A choice about model training, not a readiness
    // problem: every bot that could cite the page can still read it.
    if (blockedTraining.length > 0) {
      return {
        analysis: {
          status: 'Pass',
          message: `AI search and assistant agents can read ${atRoot ? 'this site' : analysedPath}. robots.txt blocks ${blockedTraining.length} training ${blockedTraining.length === 1 ? 'crawler' : 'crawlers'}${where}: ${blockedTraining.join(', ')}. That limits use of the page for model training and does not stop it from being cited.`,
          recommendation: null,
          isAccessible: true,
          blockedGenerativeAgents: [],
          blockedTrainingAgents: blockedTraining,
          robotsUrl,
        },
        content: robotsContent,
      };
    }

    return {
      analysis: {
        status: 'Pass',
        message: atRoot
          ? 'No blocks detected for major generative AI agents.'
          : `No blocks detected for major generative AI agents on ${analysedPath}.`,
        recommendation: null,
        isAccessible: true,
        blockedGenerativeAgents: [],
        robotsUrl,
      },
      content: robotsContent,
    };
  } catch (error) {
    console.error('Error analyzing robots.txt:', error);
    return {
      analysis: {
        status: 'Fail',
        message: 'Could not analyze robots.txt due to technical error.',
        recommendation: 'Please ensure your robots.txt file is accessible and properly formatted.',
        isAccessible: false,
        blockedGenerativeAgents: [],
        robotsUrl,
      },
      content: null,
    };
  }
}

// C. Sitemap Availability Analysis (with caching by full URL)
function declaredSitemapUrl(robotsContent?: string): string | null {
  for (const line of (robotsContent ?? '').split('\n')) {
    const trimmed = line.trim();
    if (trimmed.toLowerCase().startsWith('sitemap:')) return trimmed.substring(8).trim() || null;
  }
  return null;
}

async function analyzeSitemap(
  domainUrl: URL,
  robotsContent?: string,
): Promise<CrawlabilityReport['sitemapAnalysis']> {
  const declared = declaredSitemapUrl(robotsContent) !== null;
  return { ...(await analyzeSitemapAt(domainUrl, robotsContent, declared)), declared };
}

async function analyzeSitemapAt(
  domainUrl: URL,
  robotsContent: string | undefined,
  declared: boolean,
): Promise<CrawlabilityReport['sitemapAnalysis']> {
  let sitemapUrl: string | null = null;

  // First, check the robotsContent for a Sitemap: directive
  if (robotsContent) {
    const lines = robotsContent.split('\n');
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (trimmedLine.toLowerCase().startsWith('sitemap:')) {
        sitemapUrl = trimmedLine.substring(8).trim();
        break;
      }
    }
  }

  // If not found in robots.txt, try the default location
  if (!sitemapUrl) {
    sitemapUrl = `${domainUrl.protocol}//${domainUrl.host}/sitemap.xml`;
  }

  if (!sitemapUrl) {
    return {
      status: 'Fail',
      message: 'No sitemap.xml found or declared.',
      recommendation:
        'Create and submit a sitemap.xml file. It provides a roadmap of your site, helping AI agents discover all your important content efficiently.',
      sitemapUrl: null,
      isAccessibleAndValid: false,
    };
  }

  const hostname = domainUrl.hostname;

  try {
    const { content: sitemapContent, status, truncated } = await fetchSitemap(hostname, sitemapUrl);

    // Over the protocol's 50 MB cap: we have an answer, and it isn't
    // "unreachable" or "malformed". Search engines reject a file that size.
    if (truncated) {
      return {
        status: 'Warn',
        message: 'Your sitemap is over 50 MB, the limit for a single sitemap.',
        recommendation:
          'Split it into several smaller sitemaps and list them in a sitemap index file. Search engines reject sitemaps over 50 MB.',
        sitemapUrl,
        isAccessibleAndValid: false,
      };
    }

    if (status === 'not_found') {
      if (declared) {
        return {
          status: 'Fail',
          message: `Your robots.txt points to a sitemap at ${sitemapUrl}, but it did not load for our crawler.`,
          recommendation:
            'Make sure the declared sitemap URL loads for crawlers: check that it exists and that bot protection or access rules do not block it.',
          sitemapUrl,
          isAccessibleAndValid: false,
        };
      }
      return {
        status: 'Fail',
        message: 'Sitemap found but could not be accessed (404 or other error).',
        recommendation:
          'Ensure your sitemap.xml file exists at the declared location and is accessible to crawlers.',
        sitemapUrl,
        isAccessibleAndValid: false,
      };
    }
    // We failed to get an answer — that is not the same as the file being
    // absent, so it must not be reported as absence. Warn, and score it in
    // the middle rather than at the bottom.
    if (status === 'error') {
      return {
        status: 'Warn',
        message: 'Could not reach your sitemap to check it, so this result is unverified.',
        recommendation:
          'Check that your sitemap responds quickly and reliably. Large sitemaps that are slow to generate can time out for crawlers too.',
        sitemapUrl,
        isAccessibleAndValid: false,
      };
    }

    if (!sitemapContent) {
      return {
        status: 'Fail',
        message: 'Sitemap content is empty.',
        recommendation: 'Ensure your sitemap.xml file contains valid URL entries.',
        sitemapUrl,
        isAccessibleAndValid: false,
      };
    }

    // Try to parse the content as XML
    try {
      const doc = new XMLParser().parse(sitemapContent);
      // The parser does not validate: an SPA's HTML shell, served with 200 for
      // every path, parses too. Only these two roots are a sitemap.
      if (!doc?.urlset && !doc?.sitemapindex) {
        return {
          status: 'Fail',
          message: `${sitemapUrl} answers with something that is not a sitemap (no <urlset> or <sitemapindex>).`,
          recommendation:
            'Serve a sitemap XML file at this URL. On a single-page app, make sure the server does not answer /sitemap.xml with the app page.',
          sitemapUrl,
          isAccessibleAndValid: false,
        };
      }

      return {
        status: 'Pass',
        message: 'A valid sitemap was found and is accessible.',
        recommendation: null,
        sitemapUrl,
        isAccessibleAndValid: true,
      };
    } catch (parseError) {
      return {
        status: 'Fail',
        message: 'Sitemap found but it is malformed or not valid XML.',
        recommendation:
          'Validate your sitemap.xml file using an online tool. Common issues include unencoded characters or broken tags. Fixing this ensures crawlers can read it.',
        sitemapUrl,
        isAccessibleAndValid: false,
      };
    }
  } catch (error) {
    console.error('Error analyzing sitemap:', error);
    return {
      status: 'Fail',
      message: 'Could not analyze sitemap due to technical error.',
      recommendation: 'Please ensure your sitemap.xml file is accessible and properly formatted.',
      sitemapUrl,
      isAccessibleAndValid: false,
    };
  }
}

// Helper function to generate specific, actionable schema recommendations
function generateSchemaRecommendation(schemaAnalysis: any, url: string): string {
  const recommendations: string[] = [];

  // No schema detected - provide specific implementation examples
  if (schemaAnalysis.total_schemas_count === 0) {
    // Determine page type from URL patterns
    const isHomePage = url === '/' || url === '' || url.endsWith('/index.html');
    const isBlogPost =
      url.includes('/blog/') || url.includes('/article/') || url.includes('/post/');
    const isProduct = url.includes('/product/') || url.includes('/shop/') || url.includes('/item/');
    const isFAQ = url.includes('/faq') || url.includes('/help') || url.includes('/support');

    if (isHomePage) {
      recommendations.push(
        '🏠 **Homepage Schema Implementation:**\n' +
          'Add this JSON-LD script before </head>:\n' +
          '```json\n' +
          '<script type="application/ld+json">\n' +
          '{\n' +
          '  "@context": "https://schema.org",\n' +
          '  "@type": "WebSite",\n' +
          '  "name": "Your Site Name",\n' +
          '  "url": "https://yoursite.com",\n' +
          '  "description": "Brief site description",\n' +
          '  "potentialAction": {\n' +
          '    "@type": "SearchAction",\n' +
          '    "target": "https://yoursite.com/search?q={search_term_string}",\n' +
          '    "query-input": "required name=search_term_string"\n' +
          '  }\n' +
          '}\n' +
          '</script>\n' +
          '```',
      );
    } else if (isBlogPost) {
      recommendations.push(
        '📝 **Article Schema Implementation:**\n' +
          'Add this JSON-LD for blog posts:\n' +
          '```json\n' +
          '<script type="application/ld+json">\n' +
          '{\n' +
          '  "@context": "https://schema.org",\n' +
          '  "@type": "Article",\n' +
          '  "headline": "Your Article Title",\n' +
          '  "author": {\n' +
          '    "@type": "Person",\n' +
          '    "name": "Author Name"\n' +
          '  },\n' +
          '  "datePublished": "2024-01-01",\n' +
          '  "dateModified": "2024-01-02",\n' +
          '  "description": "Article summary",\n' +
          '  "image": "https://yoursite.com/image.jpg"\n' +
          '}\n' +
          '</script>\n' +
          '```',
      );
    } else if (isProduct) {
      recommendations.push(
        '🛍️ **Product Schema Implementation:**\n' +
          'Add this JSON-LD for product pages:\n' +
          '```json\n' +
          '<script type="application/ld+json">\n' +
          '{\n' +
          '  "@context": "https://schema.org",\n' +
          '  "@type": "Product",\n' +
          '  "name": "Product Name",\n' +
          '  "description": "Product description",\n' +
          '  "image": "https://yoursite.com/product-image.jpg",\n' +
          '  "offers": {\n' +
          '    "@type": "Offer",\n' +
          '    "price": "99.99",\n' +
          '    "priceCurrency": "USD",\n' +
          '    "availability": "https://schema.org/InStock"\n' +
          '  }\n' +
          '}\n' +
          '</script>\n' +
          '```',
      );
    } else {
      recommendations.push(
        '📄 **General Page Schema Implementation:**\n' +
          'Add this basic WebPage schema:\n' +
          '```json\n' +
          '<script type="application/ld+json">\n' +
          '{\n' +
          '  "@context": "https://schema.org",\n' +
          '  "@type": "WebPage",\n' +
          '  "name": "Page Title",\n' +
          '  "description": "Page description",\n' +
          '  "url": "' +
          url +
          '"\n' +
          '}\n' +
          '</script>\n' +
          '```',
      );
    }

    recommendations.push(
      '\n**Quick Implementation Steps:**\n' +
        '1. Copy the relevant schema above\n' +
        '2. Replace placeholder values with your actual content\n' +
        '3. Add the script tag in your HTML <head> section\n' +
        '4. Validate using: https://validator.schema.org/',
    );

    return recommendations.join('\n');
  }

  // Schema has errors - provide specific fixes
  if (schemaAnalysis.schema_errors.length > 0) {
    recommendations.push('🔴 **Critical Issues to Fix:**\n');

    // Group errors by type for better organization
    const errorGroups: { [key: string]: string[] } = {};
    schemaAnalysis.schema_errors.forEach((error: string) => {
      if (error.includes('JSON')) {
        if (!errorGroups['JSON Syntax']) errorGroups['JSON Syntax'] = [];
        errorGroups['JSON Syntax'].push(error);
      } else if (error.includes('required') || error.includes('missing')) {
        if (!errorGroups['Missing Properties']) errorGroups['Missing Properties'] = [];
        errorGroups['Missing Properties'].push(error);
      } else if (error.includes('invalid') || error.includes('Invalid')) {
        if (!errorGroups['Invalid Values']) errorGroups['Invalid Values'] = [];
        errorGroups['Invalid Values'].push(error);
      } else {
        if (!errorGroups['Other Issues']) errorGroups['Other Issues'] = [];
        errorGroups['Other Issues'].push(error);
      }
    });

    // Provide specific fixes for each error group
    Object.entries(errorGroups).forEach(([group, errors]) => {
      recommendations.push(`\n**${group}:**`);
      errors.forEach((error, index) => {
        recommendations.push(`${index + 1}. ${error}`);

        // Add specific fix suggestions based on error type
        if (error.includes('JSON')) {
          recommendations.push('   → Fix: Validate JSON syntax at jsonlint.com');
        } else if (error.includes('datePublished')) {
          recommendations.push('   → Fix: Use ISO 8601 format: "2024-01-01T10:00:00Z"');
        } else if (error.includes('image')) {
          recommendations.push(
            '   → Fix: Add absolute URL for image: "https://yoursite.com/image.jpg"',
          );
        } else if (error.includes('@context')) {
          recommendations.push('   → Fix: Add "@context": "https://schema.org" at the beginning');
        }
      });
    });

    // Add specific missing properties for detected schemas
    if (schemaAnalysis.detailed_schemas.length > 0) {
      const schemasWithMissing = schemaAnalysis.detailed_schemas.filter(
        (s: any) => s.requiredPropertiesMissing && s.requiredPropertiesMissing.length > 0,
      );

      if (schemasWithMissing.length > 0) {
        recommendations.push('\n**Required Properties to Add:**');
        schemasWithMissing.forEach((schema: any) => {
          recommendations.push(`\nFor ${schema.type} schema, add these properties:`);
          schema.requiredPropertiesMissing.forEach((prop: string) => {
            recommendations.push(`• "${prop}": "${getPropertyExample(schema.type, prop)}"`);
          });
        });
      }
    }

    recommendations.push(
      '\n**Validation Tools:**\n' +
        '• Google Rich Results Test: https://search.google.com/test/rich-results\n' +
        '• Schema.org Validator: https://validator.schema.org/',
    );

    return recommendations.join('\n');
  }

  // Schema has warnings or low score - provide improvement suggestions
  if (schemaAnalysis.schema_warnings.length > 0 || schemaAnalysis.average_validation_score < 80) {
    recommendations.push('⚠️ **Improvements to Boost AI Understanding:**\n');

    // List specific warnings
    if (schemaAnalysis.schema_warnings.length > 0) {
      recommendations.push('**Current Issues:**');
      schemaAnalysis.schema_warnings.forEach((warning: string, index: number) => {
        recommendations.push(`${index + 1}. ${warning}`);
      });
    }

    // Provide schema-specific enhancements
    schemaAnalysis.detailed_schemas.forEach((schema: any) => {
      if (schema.validationScore < 80) {
        recommendations.push(
          `\n**Enhance your ${schema.type} schema (Current score: ${schema.validationScore}/100):**`,
        );

        // Suggest additional properties based on schema type
        const enhancements = getSchemaEnhancements(schema.type, schema.properties);
        if (enhancements.length > 0) {
          recommendations.push('Add these recommended properties:');
          enhancements.forEach((enhancement: string) => {
            recommendations.push(`• ${enhancement}`);
          });
        }
      }
    });

    recommendations.push(
      '\n**Best Practices:**\n' +
        '• Include high-resolution images (1200x630px minimum)\n' +
        '• Add breadcrumb navigation schema\n' +
        '• Link related entities with @id references\n' +
        "• Use Schema.org's latest vocabulary updates\n" +
        '• Monitor performance in Google Search Console',
    );

    return recommendations.join('\n');
  }

  // Schema is good - provide optimization tips
  return (
    '✅ **Your schema is well-implemented!**\n\n' +
    '**Next-level optimizations:**\n' +
    '• Consider adding Review or AggregateRating schemas if applicable\n' +
    '• Implement FAQ schema for common questions\n' +
    '• Add Organization schema with social profiles\n' +
    "• Use Schema.org's latest vocabulary updates\n" +
    '• Monitor performance in Google Search Console'
  );
}

// Helper function to get property examples
function getPropertyExample(schemaType: string, property: string): string {
  const examples: { [key: string]: { [key: string]: string } } = {
    Article: {
      headline: 'Your Article Title Here',
      author: '{"@type": "Person", "name": "Author Name"}',
      datePublished: '2024-01-01T10:00:00Z',
      dateModified: '2024-01-02T15:30:00Z',
      image: 'https://yoursite.com/article-image.jpg',
      publisher: '{"@type": "Organization", "name": "Your Site Name"}',
    },
    Product: {
      name: 'Product Name',
      description: 'Detailed product description',
      image: 'https://yoursite.com/product-image.jpg',
      price: '99.99',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
    },
    WebPage: {
      name: 'Page Title',
      description: 'Page description for search engines',
      url: 'https://yoursite.com/page-url',
    },
  };

  return examples[schemaType]?.[property] || 'Your value here';
}

// Helper function to get schema enhancement suggestions
function getSchemaEnhancements(schemaType: string, currentProperties: string[]): string[] {
  const recommendations: { [key: string]: string[] } = {
    Article: [
      'wordCount: Number of words in the article',
      'articleBody: Full text content',
      'keywords: Relevant keywords as comma-separated list',
      'articleSection: Category or section name',
      'thumbnailUrl: Smaller image for previews',
    ],
    Product: [
      'brand: {"@type": "Brand", "name": "Brand Name"}',
      'sku: Product SKU or ID',
      'aggregateRating: Customer ratings if available',
      'review: Individual customer reviews',
      'category: Product category',
      'manufacturer: Manufacturer details',
    ],
    WebPage: [
      'breadcrumb: Navigation path to this page',
      'mainEntity: Primary content of the page',
      'speakable: Key sections for voice assistants',
      'primaryImageOfPage: Main image URL',
      'lastReviewed: Date of last content review',
    ],
    Organization: [
      'logo: Company logo URL',
      'sameAs: Social media profile URLs',
      'contactPoint: Customer service details',
      'address: Physical address',
      'founder: Founder information',
    ],
  };

  const suggested = recommendations[schemaType] || [];
  return suggested.filter((rec) => {
    const propName = rec.split(':')[0];
    return !currentProperties.includes(propName);
  });
}

// D. Schema Markup Analysis
async function analyzeSchema(
  htmlContent: string,
  url: string = '',
): Promise<CrawlabilityReport['schemaAnalysis']> {
  if (!htmlContent) {
    return {
      status: 'Fail',
      message: 'No HTML content available for schema analysis.',
      recommendation: 'Ensure the website is accessible for content analysis.',
      detectedSchemas: [],
    };
  }

  try {
    // Use the enhanced schema service for comprehensive validation
    const { analyzeSchemaMarkup } = await import('./schemaService');
    const schemaAnalysis = await analyzeSchemaMarkup(url, htmlContent);

    const detectedSchemas = schemaAnalysis.detailed_schemas.map((schema) => ({
      type: schema.type,
      isValid: schema.valid,
      format: schema.format || 'json-ld', // Default to json-ld if format is not specified by the service
    }));

    const hasErrors = schemaAnalysis.schema_errors.length > 0;
    const hasWarnings = schemaAnalysis.schema_warnings.length > 0;

    // Generate specific, actionable recommendations
    const recommendation = generateSchemaRecommendation(schemaAnalysis, url);

    if (schemaAnalysis.total_schemas_count === 0) {
      return {
        status: 'Fail',
        message: 'No structured data (Schema.org markup) was detected.',
        recommendation,
        detectedSchemas: [],
      };
    }

    if (hasErrors) {
      return {
        status: 'Fail',
        message: `Schema markup contains validation errors. ${schemaAnalysis.validation_summary}`,
        recommendation,
        detectedSchemas,
      };
    }

    if (hasWarnings || schemaAnalysis.average_validation_score < 80) {
      return {
        status: 'Warn',
        message: `Schema markup present but could be improved. ${schemaAnalysis.validation_summary}`,
        recommendation,
        detectedSchemas,
      };
    }

    return {
      status: 'Pass',
      message: `Excellent schema implementation. ${schemaAnalysis.validation_summary}`,
      recommendation,
      detectedSchemas,
    };
  } catch (error) {
    console.error('Enhanced schema analysis failed, falling back to basic analysis:', error);
    // Fallback to original basic analysis
    return analyzeSchemaBasic(htmlContent);
  }
}

function analyzeSchemaBasic(htmlContent: string): CrawlabilityReport['schemaAnalysis'] {
  const $ = cheerio.load(htmlContent);
  const detectedSchemas: { type: string; isValid: boolean; format?: string }[] = [];
  let hasInvalidSchema = false;

  // 1. JSON-LD Schema (most common and recommended)
  const jsonLdScripts = $('script[type="application/ld+json"]');
  jsonLdScripts.each((_, element) => {
    const scriptContent = $(element).html();
    if (!scriptContent) return;

    try {
      const schemaData = JSON.parse(scriptContent);
      const schemaTypes = extractSchemaTypes(schemaData);

      schemaTypes.forEach((type) => {
        detectedSchemas.push({
          type: type,
          isValid: true,
          format: 'json-ld',
        });
      });
    } catch (error) {
      detectedSchemas.push({
        type: 'Invalid JSON-LD',
        isValid: false,
        format: 'json-ld',
      });
      hasInvalidSchema = true;
    }
  });

  // 2. Microdata Schema (itemtype attribute)
  const microdataElements = $('[itemtype]');
  microdataElements.each((_, element) => {
    const itemtype = $(element).attr('itemtype');
    if (itemtype) {
      const schemaType = extractSchemaTypeFromUrl(itemtype);
      if (schemaType && !detectedSchemas.some((s) => s.type === schemaType)) {
        detectedSchemas.push({
          type: schemaType,
          isValid: true,
          format: 'microdata',
        });
      }
    }
  });

  // 3. RDFa Schema (typeof attribute)
  const rdfaElements = $('[typeof]');
  rdfaElements.each((_, element) => {
    const typeofValue = $(element).attr('typeof');
    if (typeofValue) {
      // Handle both full URLs and short forms
      const schemaType = typeofValue.includes('://')
        ? extractSchemaTypeFromUrl(typeofValue)
        : typeofValue;
      if (schemaType && !detectedSchemas.some((s) => s.type === schemaType)) {
        detectedSchemas.push({
          type: schemaType,
          isValid: true,
          format: 'rdfa',
        });
      }
    }
  });

  // If no schemas found
  if (detectedSchemas.length === 0) {
    return {
      status: 'Fail',
      message: 'No structured data (Schema.org markup) was detected.',
      recommendation:
        'Implement Schema markup to describe your content to AI. For a general page, start with "WebPage" schema. For specific content, use "Article", "FAQPage", or "Product" schema.',
      detectedSchemas: [],
    };
  }

  // Check if there are invalid schemas
  if (hasInvalidSchema) {
    return {
      status: 'Warn',
      message: 'Structured data is present but contains errors.',
      recommendation:
        "One or more of your schema blocks is not valid JSON. Use Google's Rich Results Test to debug the specific syntax errors.",
      detectedSchemas,
    };
  }

  // Success case
  const schemaTypesList = detectedSchemas.map((s) => s.type).join(', ');
  return {
    status: 'Pass',
    message: `Valid structured data detected: ${schemaTypesList}`,
    recommendation: null,
    detectedSchemas,
  };
}

// Helper function to extract schema types from JSON-LD data
function extractSchemaTypes(schemaData: any): string[] {
  const types: string[] = [];

  if (!schemaData) return types;

  // Handle single object
  if (schemaData['@type']) {
    const typeValue = schemaData['@type'];
    if (Array.isArray(typeValue)) {
      types.push(...typeValue);
    } else {
      types.push(typeValue);
    }
  }

  // Handle array of objects
  if (Array.isArray(schemaData)) {
    schemaData.forEach((item) => {
      types.push(...extractSchemaTypes(item));
    });
  }

  // Handle @graph structure (used by some frameworks like Yoast)
  if (schemaData['@graph'] && Array.isArray(schemaData['@graph'])) {
    schemaData['@graph'].forEach((item: any) => {
      types.push(...extractSchemaTypes(item));
    });
  }

  // Recursively check nested objects for additional schema types
  Object.values(schemaData).forEach((value) => {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      types.push(...extractSchemaTypes(value));
    }
  });

  return Array.from(new Set(types)); // Remove duplicates
}

// Helper function to extract schema type from schema.org URLs
function extractSchemaTypeFromUrl(url: string): string | null {
  const match = url.match(/schema\.org\/(.+)$/);
  return match ? match[1] : null;
}

// ── New signal analysis functions ─────────────────────────────────────────────

/** Step 1.3 - AI Meta Directives */
/**
 * Directives that take a value after a colon. Without this list they look
 * exactly like a `user-agent: directive` scope, and `unavailable_after: 25 Jun
 * 2026` would parse as a crawler named "unavailable_after".
 */
const VALUED_DIRECTIVES = new Set([
  'unavailable_after',
  'max-snippet',
  'max-image-preview',
  'max-video-preview',
]);

/** Crawlers whose directives affect AI readiness, lower-cased. */
const AI_UA_TOKENS = new Set([...AI_BOTS.map((b) => b.toLowerCase()), 'ai', '*']);

/**
 * Does a `user-agent: directives` scope apply to the AI crawlers we score for?
 * `googlebot: noindex` does not — it names one search crawler and says nothing
 * about GPTBot, ClaudeBot or PerplexityBot. Treating it as a site-wide noindex
 * triggered a severe gate (crawlability capped at 30) on pages that are fully
 * open to every AI crawler.
 */
function scopeAppliesToAi(ua: string): boolean {
  return AI_UA_TOKENS.has(ua.trim().toLowerCase());
}

/** Read one comma-separated directive list, honouring any `ua:` scope. */
function applyDirectiveList(value: string, apply: (directive: string) => void): void {
  for (const part of value.split(',')) {
    const token = part.trim();
    if (!token) continue;

    const colon = token.indexOf(':');
    if (colon > 0) {
      const prefix = token.slice(0, colon).trim().toLowerCase();
      if (!VALUED_DIRECTIVES.has(prefix)) {
        // A user-agent scope. Only apply it when it names an AI crawler.
        if (scopeAppliesToAi(prefix))
          apply(
            token
              .slice(colon + 1)
              .trim()
              .toLowerCase(),
          );
        continue;
      }
      // A valued directive such as `max-snippet:-1` — not a scope, and not
      // one of the directives we act on.
      continue;
    }

    apply(token.toLowerCase());
  }
}

export function analyzeAiDirectives(
  $: cheerio.CheerioAPI,
  responseHeaders?: Headers | Record<string, string>,
): AiDirectives {
  const raw: string[] = [];
  let noai = false;
  let noimageai = false;
  let noindex = false;

  // `noimageai` contains no `noai` substring, but compare on whole tokens
  // anyway so a future directive cannot smuggle one in.
  const apply = (directive: string) => {
    if (directive === 'noai') noai = true;
    if (directive === 'noimageai') noimageai = true;
    if (directive === 'noindex') noindex = true;
  };

  // <meta name="robots"> is global; <meta name="googlebot"> and friends are
  // scoped to that crawler, so only the AI ones count here.
  $('meta[name]').each((_, el) => {
    const name = ($(el).attr('name') || '').trim().toLowerCase();
    if (name !== 'robots' && !scopeAppliesToAi(name)) return;
    const content = $(el).attr('content') || '';
    raw.push(`meta ${name}: ${content}`);
    applyDirectiveList(content, apply);
  });

  // X-Robots-Tag HTTP response header.
  if (responseHeaders) {
    let xRobotsTag: string | null = null;
    if (typeof (responseHeaders as Headers).get === 'function') {
      xRobotsTag = (responseHeaders as Headers).get('x-robots-tag');
    } else if (typeof responseHeaders === 'object') {
      xRobotsTag = (responseHeaders as Record<string, string>)['x-robots-tag'] ?? null;
    }
    if (xRobotsTag) {
      raw.push(`X-Robots-Tag: ${xRobotsTag}`);
      applyDirectiveList(xRobotsTag, apply);
    }
  }

  return { noai, noimageai, noindex, raw };
}

/** Step 1.4 - HTML Payload Size / DOM Bloat */
function analyzeHtmlSize(html: string, $: cheerio.CheerioAPI): HtmlSizeAnalysis {
  const bytes = Buffer.byteLength(html, 'utf8');
  const domElements = $('*').length;
  const kb = bytes / 1024;

  let status: 'Pass' | 'Warn' | 'Fail';
  if (kb < 150) {
    status = 'Pass';
  } else if (kb < 300) {
    status = 'Warn';
  } else {
    status = 'Fail';
  }

  return { bytes, domElements, status };
}

/**
 * A class or id token that names a paywall, e.g. `paywall`, `paywall-overlay`,
 * `subscribe-wall`, `regwall`. Matched on token boundaries so `paywalled-post`
 * counts but `displaywall` does not.
 */
const PAYWALL_TOKEN =
  /(^|[-_\s])(paywall|pay-wall|paywalled|subscribe-?wall|subscription-?wall|premium-?wall|meter(?:ed)?-?wall|reg-?wall|subscriber-?only|login-?required)([-_\s]|$)/i;

/**
 * The same token, negated. Sites ship these to mark content as *not* gated —
 * `paywall-disabled`, `no-paywall`, `paywall-free` — and matching them as
 * paywalls was the single most expensive false positive in the product: a
 * severe gate capping crawlability at 30 on a page anyone can read.
 */
const PAYWALL_NEGATION =
  /(^|[-_\s])(no|not|non|never|without|off|free|open|public|unlocked?|disabled?|hidden|inactive|removed?|bypass(?:ed)?|dismissed?|closed?)([-_\s]|$)/i;

/**
 * Classes a CMS derives from the page's own slug or taxonomy. MediaWiki puts
 * `page-Paywall rootpage-Paywall` on the body of its article *about* paywalls,
 * and WordPress `post_class()` does the same with categories and slugs. These
 * describe what the page is about, never what it is doing to the reader.
 */
const SLUG_DERIVED_PREFIX =
  /^(page|rootpage|postid|post-name|post|single|archive|category|tag|term|slug|body|node|type)[-_]/i;

/** Decide whether one class or id token names a live paywall. */
function isPaywallToken(token: string): boolean {
  if (!token) return false;
  if (!PAYWALL_TOKEN.test(token)) return false;
  if (PAYWALL_NEGATION.test(token)) return false;
  if (SLUG_DERIVED_PREFIX.test(token)) return false;
  return true;
}

/**
 * Above this many words of readable main content, nothing was withheld, so
 * nothing is gated. A gated page has had its article removed; an article
 * explaining gating still has its article.
 */
const PAYWALL_PROSE_CEILING = 200;

/** Copy a page shows in place of content it is withholding. */
const TRUNCATION_PATTERNS = [
  'subscribe to continue',
  'subscribe to read',
  'sign in to read',
  'log in to continue reading',
  'this content is for subscribers',
  'premium subscribers only',
  'unlock this article',
  'become a member to read',
  'to continue reading',
  'rest of this story',
  'rest of this article',
];

/** Walk any JSON-LD shape looking for an explicit access declaration. */
function findsAccessDeclaration(node: unknown, seen = new Set<unknown>()): boolean | null {
  if (!node || typeof node !== 'object' || seen.has(node)) return null;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findsAccessDeclaration(item, seen);
      if (found !== null) return found;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.isAccessibleForFree === 'boolean') return obj.isAccessibleForFree;
  if (typeof obj.isAccessibleForFree === 'string') {
    const v = obj.isAccessibleForFree.toLowerCase();
    if (v === 'false' || v === 'true') return v === 'true';
  }
  for (const value of Object.values(obj)) {
    const found = findsAccessDeclaration(value, seen);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Step 1.5 - Paywall Detection.
 *
 * Weighed rather than additive, because the verdict drives a severe gate that
 * caps crawlability at 30. One stray class name or one phrase in a footer is
 * not enough to tell a reader their public article is gated:
 *
 *   - `isAccessibleForFree: false` is the publisher stating it outright, and
 *     is decisive on its own. So is `true`, in the other direction.
 *   - Otherwise: a paywall is only a paywall if the content is actually
 *     missing. A paywall marker — a container element or withholding copy —
 *     counts only on a page that has little left to read.
 *
 * That second rule is the one doing the work, and it is deliberately about
 * the content rather than the markup. Chasing markup alone is unwinnable:
 * `paywall-disabled` and `no-paywall` mean the opposite of what they contain,
 * MediaWiki writes `page-Paywall` on its article *about* paywalls, and its
 * table of contents produces `toc-Cookie_paywall` from a section heading.
 * Every one of those was an observed false positive. A reader looking at
 * 2,000 words of article is not looking at a paywall, whatever the stylesheet
 * calls things.
 *
 * The cost is missing a paywall that shows a long teaser and declares nothing
 * in schema. Publishers using Google's paywalled-content feature do declare
 * it, which is the decisive path above.
 */
export function detectPaywall($: cheerio.CheerioAPI): PaywallDetection {
  const signals: string[] = [];

  // Decisive: the publisher's own declaration.
  let declaredAccess: boolean | null = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (declaredAccess !== null) return;
    try {
      declaredAccess = findsAccessDeclaration(JSON.parse($(el).html() || ''));
    } catch {
      /* invalid JSON-LD */
    }
  });

  if (declaredAccess === false) {
    signals.push('Schema.org isAccessibleForFree: false');
    return { detected: true, signals, status: 'Fail' };
  }
  if (declaredAccess === true) {
    return {
      detected: false,
      signals: ['Schema.org isAccessibleForFree: true'],
      status: 'Pass',
    };
  }

  // A paywall container: named like one, not negated, actually rendered, and
  // carrying something. An empty div is template scaffolding, not a wall.
  let containerFound = false;
  $('[class],[id]').each((_, el) => {
    if (containerFound) return;

    // `body` and `html` carry page-level bookkeeping classes, not components.
    const tag = (el as { tagName?: string }).tagName?.toLowerCase();
    if (tag === 'body' || tag === 'html') return;

    // Test tokens one at a time: an unrelated `no-js` sitting beside
    // `paywall-overlay` must not read as a negation of it.
    const tokens = [
      ...($(el).attr('class') ?? '').split(/\s+/),
      ...($(el).attr('id') ?? '').split(/\s+/),
    ].filter(Boolean);
    const hit = tokens.find(isPaywallToken);
    if (!hit) return;

    if ($(el).attr('hidden') !== undefined) return;
    if ($(el).attr('aria-hidden') === 'true') return;
    if (/display\s*:\s*none/i.test($(el).attr('style') ?? '')) return;
    if ($(el).text().trim().length === 0 && $(el).children().length === 0) return;

    containerFound = true;
    signals.push(`Paywall container: ${hit}`);
  });

  // Withholding copy, read from the main content only. Nav, header, footer
  // and aside carry membership links ("Members Only") on plenty of sites that
  // gate nothing.
  const $main = $('body').clone();
  $main.find('nav, header, footer, aside, script, style, template').remove();
  const mainText = $main.text().toLowerCase().replace(/\s+/g, ' ').trim();
  const mainWordCount = mainText ? mainText.split(' ').length : 0;

  const truncationHit = TRUNCATION_PATTERNS.find((p) => mainText.includes(p));
  if (truncationHit) signals.push(`Content truncation text: "${truncationHit}"`);

  // A marker only means a paywall if there is nothing left to read. Above the
  // ceiling the page is discussing paywalls, or merely styled by a CMS that
  // names things after the page's own subject.
  const contentWithheld = mainWordCount < PAYWALL_PROSE_CEILING;
  const detected = (containerFound || truncationHit !== undefined) && contentWithheld;

  return { detected, signals, status: detected ? 'Fail' : 'Pass' };
}

/** Step 1.6 - Alt text coverage → score (0-3 pts) */
function computeAltTextScore(coveragePercent: number): number {
  if (coveragePercent >= 90) return 3;
  if (coveragePercent >= 60) return 2;
  if (coveragePercent >= 30) return 1;
  return 0;
}

// ── Scoring Mechanism (Phase 1 redesign) ─────────────────────────────────────

type ScoreableReport = Omit<
  CrawlabilityReport,
  'overallScore' | 'summary' | 'rawScore' | 'gate' | 'scoringVersion'
>;

function calculateCrawlabilityScore(report: ScoreableReport): {
  rawScore: number;
  gate: GateResult;
  finalScore: number;
} {
  let score = 0;

  // HTTPS - 18 pts
  if (report.httpsAnalysis.status === 'Pass') score += 18;

  // robots.txt (AI agent access) - 18 pts
  //
  // `Warn` covers two different findings, and they are not worth the same.
  // "Some AI agents are blocked" is a real problem the site owns. "We could
  // not fetch robots.txt" is our failure to check, and charging 12 of 18
  // points for it made the score swing on network luck. An unverified check
  // scores in the middle: we withhold the benefit of the doubt, but we do not
  // treat it as evidence of blocking.
  const robotsUnverified =
    report.robotsAnalysis.status === 'Warn' &&
    report.robotsAnalysis.blockedGenerativeAgents.length === 0;

  if (report.robotsAnalysis.status === 'Pass') score += 18;
  else if (robotsUnverified) score += 9;
  else if (report.robotsAnalysis.status === 'Warn') score += 6;

  // WAF / Bot Blocking - 15 pts. None when the site refused our own crawler.
  if (report.botRefusal) score += 0;
  else if (report.wafAnalysis.status === 'Pass') score += 15;
  else if (report.wafAnalysis.status === 'Warn') score += 7;

  // TTFB / Latency - 10 pts
  const ttfb = report.ttfbMs;
  if (ttfb === 0) score += 5;
  else if (ttfb > 0 && ttfb < 500) score += 10;
  else if (ttfb >= 500 && ttfb < 1000) score += 7;
  else if (ttfb >= 1000 && ttfb < 1500) score += 4;
  // >1500ms → 0 pts; 0 (unknown) → 5 pts neutral

  // XML Sitemap - 10 pts. `Warn` means we could not reach it to check, which
  // scores in the middle rather than as an absent sitemap.
  if (report.sitemapAnalysis.status === 'Pass') score += 10;
  else if (report.sitemapAnalysis.status === 'Warn') score += 5;
  else if (report.sitemapAnalysis.sitemapUrl) score += 3;

  // AI Meta Directives - 8 pts
  if (!report.aiDirectives.noai && !report.aiDirectives.noimageai && !report.aiDirectives.noindex) {
    score += 8;
  } else if (
    report.aiDirectives.noimageai &&
    !report.aiDirectives.noai &&
    !report.aiDirectives.noindex
  ) {
    score += 4; // noimageai only → partial
  }
  // noai or noindex → 0

  // HTML Payload Size - 7 pts (continuous formula)
  const kb = report.htmlSizeAnalysis.bytes / 1024;
  let htmlSizeScore: number;
  if (kb < 150) {
    htmlSizeScore = 100;
  } else if (kb <= 600) {
    htmlSizeScore = 100 - (kb - 150) * (40 / 450);
  } else {
    htmlSizeScore = 60 - (kb - 600) * 0.15;
  }
  htmlSizeScore = Math.max(0, htmlSizeScore);
  // Map 0-100 → 0-7 pts
  score += Math.round((htmlSizeScore / 100) * 7 * 100) / 100;

  // Paywall Detection - 5 pts
  if (report.paywallDetection.status === 'Pass') score += 5;

  // llms.txt - 4 pts, graded on conformance to the llms.txt v2 spec.
  // Presence alone earns nothing: a file an agent cannot parse is no better
  // than no file, and only links to markdown versions earn full marks.
  score += scoreLlmsTxt(report.llmTxtAnalysis);

  // Alt Text Coverage - 0-3 pts
  score += report.altTextScore;

  // Internal Link Presence - 2 pts
  score += report.internalLinkScore;

  // JS Visibility Gap — penalise when most content requires JS to render
  // This is the most impactful crawlability signal: if AI crawlers can't see
  // the content, nothing else matters much.
  // Weight: up to -15 pts deduction (scaled linearly from 30-100% gap)
  const jsGap = report.jsVisibilityGapPercent;
  if (jsGap != null && jsGap >= 30) {
    // 30% gap → 0 pt deduction, 100% gap → 15 pt deduction
    const deduction = Math.min(15, ((jsGap - 30) / 70) * 15);
    score -= deduction;
  }

  // Extractable content: AI text extractors keep under 20% of the main text,
  // so most of what the page says never reaches them. Up to -10 pts.
  score -= extractableContentDeduction(report.extractableContentPercent);

  // NOTE: Schema Markup is NOT scored here (moving to Content pillar in Phase 2)

  const rawScore = Math.min(100, Math.max(0, score));

  // ── Gate System ────────────────────────────────────────────────────────
  let lowestCap = 100;
  let gateLevel: GateResult['level'] = null;
  let gateReason: string | null = null;

  // Fatal (cap at 10): the site refused our own crawler and served a browser name
  if (report.botRefusal) {
    lowestCap = 10;
    gateLevel = 'fatal';
    gateReason = `Site refuses crawlers it does not know: GenReadyBot got HTTP ${report.botRefusal.status}, and a browser name got the page. The content in this report was read with a browser name.`;
  }

  // Fatal (cap at 10): WAF blocks AI bots OR robots.txt blocks ALL crawlers
  if (report.wafAnalysis.status === 'Fail') {
    if (lowestCap > 10) {
      lowestCap = 10;
      gateLevel = 'fatal';
      gateReason = 'WAF blocks all tested AI bots';
    }
  }
  if (report.robotsAnalysis.status === 'Fail') {
    if (lowestCap > 10) {
      lowestCap = 10;
      gateLevel = 'fatal';
      const blocked = report.robotsAnalysis.blockedGenerativeAgents;
      gateReason =
        report.robotsAnalysis.genericCrawlersBlocked === false
          ? `robots.txt blocks all ${blocked.length} AI agents: ${blocked.join(', ')}`
          : 'robots.txt blocks all crawlers';
    }
  }

  // Fatal (cap at 15): JS visibility gap ≥ 90% — virtually no content visible
  if (jsGap != null && jsGap >= 90) {
    if (lowestCap > 15) {
      lowestCap = 15;
      gateLevel = 'fatal';
      gateReason = `${Math.round(jsGap)}% of content invisible to AI crawlers (JavaScript rendering required)`;
    }
  }

  // Severe (cap at 30): AI meta noai/noindex, paywall detected, HTTPS missing
  if (report.aiDirectives.noai || report.aiDirectives.noindex) {
    if (lowestCap > 30) {
      lowestCap = 30;
      gateLevel = 'severe';
      gateReason = report.aiDirectives.noai
        ? 'AI meta directive: noai'
        : 'AI meta directive: noindex';
    }
  }
  if (report.paywallDetection.detected) {
    if (lowestCap > 30) {
      lowestCap = 30;
      gateLevel = 'severe';
      gateReason = 'Paywall detected';
    }
  }
  if (report.httpsAnalysis.status === 'Fail') {
    if (lowestCap > 30) {
      lowestCap = 30;
      gateLevel = 'severe';
      gateReason = 'HTTPS missing';
    }
  }

  // Severe (cap at 35): JS visibility gap 50-89%
  if (jsGap != null && jsGap >= 50 && jsGap < 90) {
    if (lowestCap > 35) {
      lowestCap = 35;
      gateLevel = 'severe';
      gateReason = `${Math.round(jsGap)}% of content invisible to AI crawlers (JavaScript rendering required)`;
    }
  }

  // Major (cap at 50): robots.txt blocks SOME AI agents
  if (
    report.robotsAnalysis.status === 'Warn' &&
    report.robotsAnalysis.blockedGenerativeAgents.length > 0
  ) {
    if (lowestCap > 50) {
      lowestCap = 50;
      gateLevel = 'major';
      const blocked = report.robotsAnalysis.blockedGenerativeAgents;
      gateReason = `robots.txt blocks ${blocked.length} of ${AI_SEARCH_BOTS.length} AI search and assistant agents: ${blocked.join(', ')}`;
    }
  }

  // Major (cap at 55): JS visibility gap 30-49%
  if (jsGap != null && jsGap >= 30 && jsGap < 50) {
    if (lowestCap > 55) {
      lowestCap = 55;
      gateLevel = 'major';
      gateReason = `${Math.round(jsGap)}% of content invisible to AI crawlers (JavaScript rendering required)`;
    }
  }

  const gate: GateResult = {
    triggered: lowestCap < 100,
    level: gateLevel,
    cap: lowestCap,
    reason: gateReason,
  };

  const finalScore = Math.min(rawScore, lowestCap);

  return { rawScore, gate, finalScore };
}

// The sentence uses the same Pass/Fair/Fail bands as the ring and the label.
function generateSummary(score: number): string {
  return crawlabilitySummary(score);
}
