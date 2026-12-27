import { XMLParser } from 'fast-xml-parser';
import { extractableContentDeduction } from '@shared/extractableContent';
import { CRAWLABILITY_SCORING_VERSION } from '@shared/crawlabilityScoring';
import { crawlerName } from '@shared/crawlerName';
import { crawlabilitySummary } from '@shared/scoreBands';
import * as cheerio from 'cheerio';
import { readPage } from '../utils/pageTree';
import { textWithout } from '../utils/boundedText';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { readBoundedBody } from '../utils/boundedBody';
import { PAGE_TEXT_MAX_BYTES } from './siteAnalysis/fetchPageText';
import { hostCache } from '../utils/hostCache';
import { fetchRobotsTxt, fetchSitemap, fetchTextResource } from '../utils/crawlFetchers';
import { boundedSitemapXml } from './sitemapParser';
import { detectWafBlocking, WafDetectionResult } from './wafDetector';
import { RobotsLimitError, blockedBots, parseRobots } from './siteChecks/robotsEval';
import { giveTurn, nextTurn, turnIsOver } from '../utils/eventLoopTurns';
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
    /**
     * Bot protection answered in place of robots.txt. The status stays Pass, so
     * no rule is reported as a block, but nothing was checked: half of the points.
     */
    unverified?: true;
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
  /** The address the page was read from, after redirects. Without it the typed address counts. */
  finalUrl?: string;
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
    let finalUrl = extraData?.finalUrl;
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
        finalUrl = response.url;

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
    const httpsAnalysis = checkHttps(url, new URL(finalUrl || targetUrl));

    // Compute HTML-based signals synchronously (cheerio is already loaded)
    const $ = readPage(htmlContent);
    const aiDirectives = analyzeAiDirectives($, extraData?.responseHeaders);
    const htmlSizeAnalysis = analyzeHtmlSize(htmlContent, $);
    await giveTurn();
    const paywallDetection = detectPaywall($);
    await giveTurn();

    // Run ALL independent async operations in parallel for better performance
    const [robotsResult, llmTxtResult, sitemapAnalysis, wafAnalysis] = await Promise.all([
      analyzeRobotsTxt(url),
      analyzeLlmTxt(url),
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
      const declared = declaredSitemapUrl(robotsContent);
      if (declared && declared !== `${url.protocol}//${url.host}/sitemap.xml`) {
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
function checkHttps(typed: URL, final: URL): AnalysisResult {
  if (final.protocol === 'https:') {
    return {
      status: 'Pass',
      message: 'Site uses HTTPS.',
      recommendation: null,
    };
  } else if (typed.protocol === 'https:') {
    return {
      status: 'Fail',
      message: 'The https:// address redirects to http://, so the page is not secure.',
      recommendation: 'Remove the redirect from https:// to http:// on your server.',
    };
  } else {
    return {
      status: 'Fail',
      message: 'Site is not secure (does not use HTTPS).',
      recommendation:
        'Migrate to HTTPS by installing an SSL certificate on your server. HTTPS protects your visitors, and Google uses it as a small ranking signal.',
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
// Real llms.txt files are a few KB to a few hundred KB.
const LLMS_TXT_MAX_BYTES = 1024 * 1024;

const GENERIC_CRAWLER_UA = 'genready-generic-crawler'; // no own group → resolves to the `*` group

/** Throws RobotsLimitError when the rules take too long to check. */
export async function evaluateBlockedAiBots(
  robotsContent: string,
  path: string,
): Promise<{
  blockedAgents: string[];
  genericBlocked: boolean;
}> {
  while (turnIsOver()) await nextTurn();
  const rules = parseRobots(robotsContent);
  const target = path && path.startsWith('/') ? path : '/';
  const [blocked] = await blockedBots(rules, [...AI_BOTS, GENERIC_CRAWLER_UA], [target]);
  return {
    blockedAgents: blocked.filter((bot) => bot !== GENERIC_CRAWLER_UA),
    genericBlocked: blocked.includes(GENERIC_CRAWLER_UA),
  };
}

/** Why we could not check llms.txt, and what the owner can do. */
function uncheckedLlmsTxtAdvice(answer: { botProtection?: boolean; httpStatus?: number }) {
  if (answer.botProtection) {
    return {
      message: 'Bot protection answered instead of your llms.txt, so we could not check it.',
      recommendation:
        'Let every visitor read /llms.txt in the bot settings of your firewall or CDN, then scan again.',
    };
  }
  if (answer.httpStatus) {
    return {
      message: `llms.txt answered HTTP ${answer.httpStatus}, so we could not check it.`,
      recommendation:
        'Make /llms.txt answer 200 with your file, or 404 if you have no file, then scan again.',
    };
  }
  return {
    message: 'Could not reach /llms.txt to check it, so this result is unverified.',
    recommendation: 'Check that /llms.txt responds quickly and reliably.',
  };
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
  botProtection?: boolean;
  httpStatus?: number;
}): CrawlabilityReport['llmTxtAnalysis'] {
  // The probe never got an answer. Report that, rather than asserting the
  // file is missing — sites that publish a perfectly good llms.txt were being
  // told to go and write one because a 3s fetch budget ran out.
  if (llmTxtResult.checked === false) {
    return {
      status: 'Warn',
      ...uncheckedLlmsTxtAdvice(llmTxtResult),
      isPresent: false,
      blocksLLMs: false,
      llmTxtUrl: llmTxtResult.llmTxtUrl,
      checked: false,
    };
  }

  if (!llmTxtResult.isPresent || llmTxtResult.content === null) {
    return {
      status: 'Warn',
      message:
        'No llms.txt file found. Some coding agents and tools read this file. Google Search ignores it, so do this last.',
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
        'llms.txt is present but does not follow the spec, so a tool that reads it may not find your pages.',
      recommendation: messages[0] ?? 'Restructure the file to follow the llms.txt spec.',
    };
  }

  if (level === 'conformant') {
    return {
      ...base,
      status: 'Pass',
      message:
        'llms.txt is present and follows the spec. It is a short index of your site for AI agents.',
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
  botProtection?: boolean;
  httpStatus?: number;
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
      const { content, status, contentType, httpStatus, botProtection } = await fetchTextResource(
        llmTxtUrl,
        LLMS_TXT_MAX_BYTES,
      );

      // A refused or failed probe is not an absent file, and it is not cached:
      // that would repeat this unverified result for every page on the host.
      if (botProtection) return { ...unknown, botProtection };
      if (status === 'error') return { ...unknown, httpStatus };

      if (status !== 'success' || !content) {
        hostCache.set(hostname, 'llms.txt', null, 'not_found');
        return absent;
      }

      if (contentType?.includes('text/html')) {
        console.log(`llm.txt for ${hostname} returned HTML content-type, treating as not found`);
        hostCache.set(hostname, 'llms.txt', null, 'not_found');
        return absent;
      }

      // Catches a wrong or missing content-type header.
      if (looksLikeHtml(content)) {
        console.log(`llm.txt for ${hostname} contains HTML content, treating as not found`);
        hostCache.set(hostname, 'llms.txt', null, 'not_found');
        return absent;
      }

      llmTxtContent = content;
      hostCache.set(hostname, 'llms.txt', llmTxtContent, 'success');
    }

    if (!llmTxtContent) return absent;

    // llms.txt is a content-curation index, not an access-control file: it has
    // no blocking directives in either spec version.
    return { isPresent: true, blocksLLMs: false, llmTxtUrl, content: llmTxtContent, checked: true };
  } catch (error) {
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
  let checkedContent: string | null = null;

  try {
    const {
      content: robotsContent,
      status,
      httpStatus,
      botProtection,
    } = await fetchRobotsTxt(hostname, `${domainUrl.protocol}//${domainUrl.host}`);

    if (botProtection) {
      return {
        analysis: {
          status: 'Pass',
          message:
            'Bot protection answered instead of your robots.txt, so AI crawler access could not be verified.',
          recommendation:
            'Let every visitor read /robots.txt in the bot settings of your firewall or CDN, then scan again.',
          isAccessible: false,
          blockedGenerativeAgents: [],
          robotsUrl,
          unverified: true,
        },
        content: null,
      };
    }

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
    // Crawlers match rules against the path and the query, so `Disallow: /*?` counts.
    const analysedPath = (domainUrl.pathname || '/') + domainUrl.search;
    checkedContent = robotsContent;
    const { blockedAgents, genericBlocked } = await evaluateBlockedAiBots(
      robotsContent,
      analysedPath,
    );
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
          message: `${total} of ${total} AI search and assistant agents are blocked${where}. Search engines can still crawl this page.`,
          recommendation: `Your robots.txt blocks every AI search and assistant agent we check${where}: ${blockedSearch.join(', ')}. OpenAI says that a site that blocks OAI-SearchBot is not shown in ChatGPT search answers. Bots that open a page because a user asks (ChatGPT-User, Perplexity-User) may not follow robots.txt. Remove or narrow the "Disallow" rules for at least the agents you want to reach you, such as OAI-SearchBot, PerplexityBot and Claude-SearchBot.`,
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
          recommendation: `Your robots.txt file is blocking AI search and assistant agents${atRoot ? '' : ` from ${analysedPath}`}. These agents read a page to answer a question or to cite it. Review the "Disallow" directives for these user agents: ${blockedSearch.join(', ')}. ChatGPT-User and Perplexity-User open a page because a user asks, and may not follow robots.txt.`,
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
          message: `AI search and assistant agents can read ${atRoot ? 'this site' : analysedPath}. robots.txt blocks ${blockedTraining.length} training ${blockedTraining.length === 1 ? 'crawler' : 'crawlers'}${where}: ${blockedTraining.join(', ')}. That asks these bots not to use the page for model training. It does not stop AI search from citing it.`,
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
    // Our own limit, so say nothing about who is blocked. Same state as a file we could not fetch.
    if (error instanceof RobotsLimitError) {
      console.warn(`[robots] ${hostname}: the rules take too long to check`);
      return {
        analysis: {
          status: 'Warn',
          message:
            'The rules in robots.txt take too long to check, so AI crawler access could not be verified.',
          recommendation:
            'Make robots.txt shorter, with fewer wildcard rules, so that crawlers can read your access rules.',
          isAccessible: true,
          blockedGenerativeAgents: [],
          robotsUrl,
        },
        content: checkedContent,
      };
    }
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
  const declaredUrl = declaredSitemapUrl(robotsContent);
  const declared = declaredUrl !== null;
  const sitemapUrl = declaredUrl ?? `${domainUrl.protocol}//${domainUrl.host}/sitemap.xml`;
  return { ...(await analyzeSitemapAt(domainUrl, sitemapUrl, declared)), declared };
}

async function analyzeSitemapAt(
  domainUrl: URL,
  sitemapUrl: string,
  declared: boolean,
): Promise<CrawlabilityReport['sitemapAnalysis']> {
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
          'Check that your sitemap responds quickly and reliably. A large sitemap can be slow to generate.',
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
      // The check needs only the root element, so a bounded part is parsed.
      const doc = new XMLParser().parse(boundedSitemapXml(sitemapContent, 256 * 1024));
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

/**
 * Read one comma-separated directive list. A `ua:` scope covers every rule
 * after it, as Google reads `bingbot: noarchive, noindex`.
 * shortcut: Headers.get joins repeated X-Robots-Tag headers with commas, so an
 * unscoped header after a scoped one reads as scoped; split the raw headers if
 * that case shows up.
 */
function applyDirectiveList(value: string, apply: (directive: string) => void): void {
  let scope: string | null = null;
  for (const part of value.split(',')) {
    let token = part.trim();
    const colon = token.indexOf(':');
    if (colon > 0) {
      const prefix = token.slice(0, colon).trim().toLowerCase();
      // A valued directive such as `max-snippet:-1`: not a scope, and not acted on.
      if (VALUED_DIRECTIVES.has(prefix)) continue;
      scope = prefix;
      token = token.slice(colon + 1).trim();
    }
    if (token && (scope === null || scopeAppliesToAi(scope))) apply(token.toLowerCase());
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

/**
 * Types Google reads paywall markup on (its paywalled-content guide), with
 * their subtypes. On an Event or a Place, `isAccessibleForFree: false` means
 * a ticket costs money, not that the page is gated.
 */
const PAYWALLABLE_TYPE =
  /(Article|Page|Posting|^CreativeWork|^Blog|^Comment|^Course|^HowTo|^Message|^Review)$/;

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
  const types = [obj['@type']]
    .flat()
    .map((t) => String(t).replace(/^https?:\/\/schema\.org\//, ''));
  // On other types the flag is ignored, but a nested Article may still declare it.
  const access = types.some((t) => PAYWALLABLE_TYPE.test(t)) ? obj.isAccessibleForFree : undefined;
  if (typeof access === 'boolean') return access;
  if (typeof access === 'string' && /^(true|false)$/i.test(access)) {
    return access.toLowerCase() === 'true';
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
    if ($(el).children().length === 0 && $(el).text().trim().length === 0) return;

    containerFound = true;
    signals.push(`Paywall container: ${hit}`);
  });

  // Withholding copy, read from the main content only. Nav, header, footer
  // and aside carry membership links ("Members Only") on plenty of sites that
  // gate nothing.
  const mainText = textWithout($('body').toArray(), [
    'nav',
    'header',
    'footer',
    'aside',
    'script',
    'style',
    'template',
  ])
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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
    report.robotsAnalysis.unverified === true ||
    (report.robotsAnalysis.status === 'Warn' &&
      report.robotsAnalysis.blockedGenerativeAgents.length === 0);

  if (robotsUnverified) score += 9;
  else if (report.robotsAnalysis.status === 'Pass') score += 18;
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

  const rawScore = Math.min(100, Math.max(0, score));

  // ── Gate System ────────────────────────────────────────────────────────
  let lowestCap = 100;
  let gateLevel: GateResult['level'] = null;
  let gateReason: string | null = null;

  // Fatal (cap at 10): the site refused our own crawler and served a browser name
  if (report.botRefusal) {
    lowestCap = 10;
    gateLevel = 'fatal';
    gateReason = `Site refuses crawlers it does not know: ${crawlerName()} got HTTP ${report.botRefusal.status}, and a browser name got the page. The content in this report was read with a browser name.`;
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
      gateReason = `${Math.round(jsGap)}% of content is missing from the raw HTML (JavaScript rendering required)`;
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
      gateReason = `${Math.round(jsGap)}% of content is missing from the raw HTML (JavaScript rendering required)`;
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
      gateReason = `${Math.round(jsGap)}% of content is missing from the raw HTML (JavaScript rendering required)`;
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
