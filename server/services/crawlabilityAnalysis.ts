import robotsParser from 'robots-parser';
import { XMLParser } from 'fast-xml-parser';
import * as cheerio from 'cheerio';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { hostCache } from '../utils/hostCache';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';
import { detectWafBlocking, WafDetectionResult } from './wafDetector';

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
  };
  llmTxtAnalysis: AnalysisResult & {
    isPresent: boolean;
    blocksLLMs: boolean;
    llmTxtUrl: string;
  };
  sitemapAnalysis: AnalysisResult & {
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
  rawScore: number;
  gate: GateResult;
  overallScore: number; // Final score after gate caps (0-100)
  summary: string;
}

/** Extra data passed into analyzeCrawlability from the worker/service layer */
export interface CrawlabilityExtraData {
  responseHeaders?: Headers | Record<string, string>;
  ttfbMs?: number;
  normalStatusCode?: number;
  altTextCoverage?: number; // 0-100 percentage
  internalLinkCount?: number;
  jsVisibilityGapPercent?: number | null; // 0-100 from jsVisibilityGap, null = unknown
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
            headers: {
              'User-Agent':
                'Mozilla/5.0 (compatible; GenerativeReadiness/1.0; +https://generativereadiness.com/bot)',
            },
          },
          8000,
        );

        if (response.ok) {
          htmlContent = await response.text();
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
        detectWafBlocking(targetUrl, extraData?.normalStatusCode ?? 200),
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
        llmTxtUrl: `${targetUrl.split('/').slice(0, 3).join('/')}/llm.txt`,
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
      rawScore: 0,
      gate: defaultGate,
      overallScore: 0,
      summary: 'Analysis could not be completed due to technical errors.',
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

  const updated = { ...report, jsVisibilityGapPercent };
  const { rawScore, gate, finalScore } = calculateCrawlabilityScore(updated);
  const summary = generateSummary(finalScore);

  return {
    ...updated,
    rawScore,
    gate,
    overallScore: finalScore,
    summary,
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

// Helper function to check if robots.txt blocks all agents universally
function isUniversallyBlocked(robotsContent: string): boolean {
  const lines = robotsContent.split('\n').map((line) => line.trim());
  let foundUserAgentWildcard = false;

  for (const line of lines) {
    const lowerLine = line.toLowerCase();

    if (lowerLine === 'user-agent: *') {
      foundUserAgentWildcard = true;
      continue;
    }

    if (foundUserAgentWildcard && lowerLine === 'disallow: /') {
      return true;
    }

    // Reset if we encounter a different user-agent or empty line
    if (foundUserAgentWildcard && (lowerLine.startsWith('user-agent:') || lowerLine === '')) {
      foundUserAgentWildcard = false;
    }
  }

  return false;
}

// Helper function to parse robots.txt for specific generative agents
function parseRobotsForGenerativeAgents(
  robotsContent: string,
  generativeAgents: string[],
): string[] {
  const blockedAgents: string[] = [];
  const lines = robotsContent.split('\n').map((line) => line.trim());

  // Parse all user-agent blocks
  const userAgentBlocks: { userAgent: string; disallowRules: string[] }[] = [];
  let currentUserAgent = '';
  let disallowRules: string[] = [];

  for (const line of lines) {
    const lowerLine = line.toLowerCase();

    if (lowerLine.startsWith('user-agent:')) {
      // Save previous block
      if (currentUserAgent) {
        userAgentBlocks.push({ userAgent: currentUserAgent, disallowRules });
      }

      // Start new user-agent block
      currentUserAgent = line.substring(11).trim();
      disallowRules = [];
    } else if (lowerLine.startsWith('disallow:') && currentUserAgent) {
      const path = line.substring(9).trim();
      if (path) {
        disallowRules.push(path);
      }
    }
  }

  // Save final block
  if (currentUserAgent) {
    userAgentBlocks.push({ userAgent: currentUserAgent, disallowRules });
  }

  // Check each generative agent against the blocks
  for (const agent of generativeAgents) {
    if (isAgentBlocked(agent, userAgentBlocks)) {
      blockedAgents.push(agent);
    }
  }

  return blockedAgents;
}

// Helper function to check if a specific agent is blocked
function isAgentBlocked(
  agent: string,
  userAgentBlocks: { userAgent: string; disallowRules: string[] }[],
): boolean {
  const lowerAgent = agent.toLowerCase();

  // Check for specific user-agent block first
  for (const block of userAgentBlocks) {
    if (block.userAgent.toLowerCase() === lowerAgent) {
      // Found specific block for this agent
      return block.disallowRules.some((rule) => rule === '/' || rule === '/*');
    }
  }

  // Check for wildcard user-agent block
  for (const block of userAgentBlocks) {
    if (block.userAgent === '*') {
      // Found wildcard block - only blocked if root path is disallowed
      return block.disallowRules.some((rule) => rule === '/' || rule === '/*');
    }
  }

  // If no applicable blocks found, agent is not blocked
  return false;
}

// Helper function to create llm.txt analysis result
function createLlmTxtAnalysisResult(llmTxtResult: {
  isPresent: boolean;
  blocksLLMs: boolean;
  llmTxtUrl: string;
}): CrawlabilityReport['llmTxtAnalysis'] {
  if (!llmTxtResult.isPresent) {
    return {
      status: 'Pass',
      message: 'No llm.txt file found, which is acceptable. LLMs can access content by default.',
      recommendation: null,
      isPresent: false,
      blocksLLMs: false,
      llmTxtUrl: llmTxtResult.llmTxtUrl,
    };
  }

  if (llmTxtResult.blocksLLMs) {
    return {
      status: 'Fail',
      message: 'llm.txt file is present and blocks LLM crawlers.',
      recommendation:
        'Review your llm.txt file. If you want LLMs to access your content for training or answering questions, consider removing blocking directives.',
      isPresent: true,
      blocksLLMs: true,
      llmTxtUrl: llmTxtResult.llmTxtUrl,
    };
  }

  return {
    status: 'Pass',
    message: 'llm.txt file is present but does not block LLM crawlers.',
    recommendation: null,
    isPresent: true,
    blocksLLMs: false,
    llmTxtUrl: llmTxtResult.llmTxtUrl,
  };
}

// Helper function to check llm.txt file (with caching)
async function analyzeLlmTxt(domainUrl: URL): Promise<{
  isPresent: boolean;
  blocksLLMs: boolean;
  llmTxtUrl: string;
}> {
  const llmTxtUrl = `${domainUrl.protocol}//${domainUrl.host}/llm.txt`;
  const hostname = domainUrl.hostname;

  try {
    // Check cache first
    const cached = hostCache.get(hostname, 'llm.txt');
    let llmTxtContent: string | null = null;

    if (cached) {
      console.log(`Using cached llm.txt for ${hostname}`);
      if (cached.status === 'not_found' || cached.status === 'error') {
        return {
          isPresent: false,
          blocksLLMs: false,
          llmTxtUrl,
        };
      }
      // Validate cached content is not HTML (in case of old cached data before validation was added)
      const cachedContent = cached.content?.toLowerCase() || null;
      if (cachedContent) {
        const trimmedCached = cachedContent.trim();
        if (
          trimmedCached.startsWith('<!doctype') ||
          trimmedCached.startsWith('<html') ||
          trimmedCached.startsWith('<head') ||
          trimmedCached.includes('</html>')
        ) {
          console.log(`Cached llm.txt for ${hostname} contains HTML, invalidating cache`);
          hostCache.set(hostname, 'llm.txt', null, 'not_found');
          return {
            isPresent: false,
            blocksLLMs: false,
            llmTxtUrl,
          };
        }
      }
      llmTxtContent = cachedContent;
    } else {
      const response = await fetchWithTimeout(llmTxtUrl, {}, 3000);

      if (!response.ok) {
        hostCache.set(hostname, 'llm.txt', null, 'not_found');
        return {
          isPresent: false,
          blocksLLMs: false,
          llmTxtUrl,
        };
      }

      // Check content-type to avoid soft-404 HTML pages
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        // Server returned an HTML page instead of a text file (soft 404)
        console.log(`llm.txt for ${hostname} returned HTML content-type, treating as not found`);
        hostCache.set(hostname, 'llm.txt', null, 'not_found');
        return {
          isPresent: false,
          blocksLLMs: false,
          llmTxtUrl,
        };
      }

      const rawContent = await response.text();

      // Additional check: if the content looks like HTML, treat as not found
      // This catches cases where content-type header is wrong or missing
      const trimmedContent = rawContent.trim().toLowerCase();
      if (
        trimmedContent.startsWith('<!doctype') ||
        trimmedContent.startsWith('<html') ||
        trimmedContent.startsWith('<head') ||
        trimmedContent.includes('</html>')
      ) {
        console.log(`llm.txt for ${hostname} contains HTML content, treating as not found`);
        hostCache.set(hostname, 'llm.txt', null, 'not_found');
        return {
          isPresent: false,
          blocksLLMs: false,
          llmTxtUrl,
        };
      }

      llmTxtContent = rawContent.toLowerCase();
      hostCache.set(hostname, 'llm.txt', llmTxtContent, 'success');
    }

    if (!llmTxtContent) {
      return {
        isPresent: false,
        blocksLLMs: false,
        llmTxtUrl,
      };
    }

    const disallowBlocksAll = llmTxtContent
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^disallow\s*:/i.test(line))
      .some((line) => {
        const value = line.replace(/^disallow\s*:/i, '').trim();
        return value === '/';
      });

    const blockingPatterns = [
      /^block\s*:/im,
      /^no[- ]?crawl\s*:/im,
      /^no[- ]?index\s*:/im,
      /^forbidden\s*:/im,
      /^opt[- ]?out\s*:/im,
      /^access[- ]?denied\s*:/im,
      /^user-agent\s*:.*\bdisallow\b/im,
    ];

    const blocksLLMs =
      disallowBlocksAll || blockingPatterns.some((pattern) => pattern.test(llmTxtContent!));

    return {
      isPresent: true,
      blocksLLMs,
      llmTxtUrl,
    };
  } catch (error) {
    console.warn('Error checking llm.txt:', error);
    hostCache.set(hostname, 'llm.txt', null, 'error');
    return {
      isPresent: false,
      blocksLLMs: false,
      llmTxtUrl,
    };
  }
}

// B. Robots.txt / LLM.txt Analysis
// Returns both the analysis result AND the raw content to avoid duplicate fetches
async function analyzeRobotsTxt(
  domainUrl: URL,
): Promise<{ analysis: CrawlabilityReport['robotsAnalysis']; content: string | null }> {
  const generativeAgents = [
    'Google-Extended',
    'PerplexityBot',
    'anthropic-ai',
    'ChatGPT-User',
    'Claude-Web',
    'OAI-Device',
  ];
  const robotsUrl = `${domainUrl.protocol}//${domainUrl.host}/robots.txt`;
  const hostname = domainUrl.hostname;

  try {
    const { content: robotsContent, status } = await fetchRobotsTxt(
      hostname,
      `${domainUrl.protocol}//${domainUrl.host}`,
    );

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

    // Parse robots.txt content manually for accurate analysis
    const blockedAgents = parseRobotsForGenerativeAgents(robotsContent, generativeAgents);

    // Check for universal block first
    if (isUniversallyBlocked(robotsContent)) {
      return {
        analysis: {
          status: 'Fail',
          message: 'All crawlers, including AI agents, are blocked by robots.txt.',
          recommendation:
            'Remove or modify the "Disallow: /" directive for "User-agent: *" to allow crawlers access.',
          isAccessible: true,
          blockedGenerativeAgents: generativeAgents,
          robotsUrl,
        },
        content: robotsContent,
      };
    }

    if (blockedAgents.length > 0) {
      return {
        analysis: {
          status: 'Warn',
          message: 'Some generative AI agents are blocked.',
          recommendation: `Your robots.txt file is blocking specific AI agents. To improve readiness, review the "Disallow" directives for these user agents: ${blockedAgents.join(', ')}.`,
          isAccessible: true,
          blockedGenerativeAgents: blockedAgents,
          robotsUrl,
        },
        content: robotsContent,
      };
    }

    return {
      analysis: {
        status: 'Pass',
        message: 'No blocks detected for major generative AI agents.',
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
async function analyzeSitemap(
  domainUrl: URL,
  robotsContent?: string,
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
    const { content: sitemapContent, status } = await fetchSitemap(hostname, sitemapUrl);

    if (status === 'not_found') {
      return {
        status: 'Fail',
        message: 'Sitemap found but could not be accessed (404 or other error).',
        recommendation:
          'Ensure your sitemap.xml file exists at the declared location and is accessible to crawlers.',
        sitemapUrl,
        isAccessibleAndValid: false,
      };
    }
    if (status === 'error') {
      return {
        status: 'Fail',
        message: 'Could not analyze sitemap due to technical error.',
        recommendation: 'Please ensure your sitemap.xml file is accessible and properly formatted.',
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
      const parser = new XMLParser();
      parser.parse(sitemapContent);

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
function analyzeAiDirectives(
  $: cheerio.CheerioAPI,
  responseHeaders?: Headers | Record<string, string>,
): AiDirectives {
  const raw: string[] = [];
  let noai = false;
  let noimageai = false;
  let noindex = false;

  // Check <meta name="robots"> tags
  $('meta[name="robots"]').each((_, el) => {
    const content = $(el).attr('content') || '';
    raw.push(`meta robots: ${content}`);
    const lower = content.toLowerCase();
    if (lower.includes('noai')) noai = true;
    if (lower.includes('noimageai')) noimageai = true;
    if (lower.includes('noindex')) noindex = true;
  });

  // Check X-Robots-Tag HTTP response header
  if (responseHeaders) {
    let xRobotsTag: string | null = null;
    if (responseHeaders instanceof Headers) {
      xRobotsTag = responseHeaders.get('x-robots-tag');
    } else if (typeof responseHeaders === 'object') {
      xRobotsTag = (responseHeaders as Record<string, string>)['x-robots-tag'] ?? null;
    }
    if (xRobotsTag) {
      raw.push(`X-Robots-Tag: ${xRobotsTag}`);
      const lower = xRobotsTag.toLowerCase();
      if (lower.includes('noai')) noai = true;
      if (lower.includes('noimageai')) noimageai = true;
      if (lower.includes('noindex')) noindex = true;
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

/** Step 1.5 - Paywall Detection */
function detectPaywall($: cheerio.CheerioAPI): PaywallDetection {
  const signals: string[] = [];

  // CSS classes/IDs containing paywall-related terms
  const paywallSelectors = [
    '[class*="paywall"]',
    '[id*="paywall"]',
    '[class*="subscribe-wall"]',
    '[id*="subscribe-wall"]',
    '[class*="login-required"]',
    '[id*="login-required"]',
    '[class*="subscriber-only"]',
    '[id*="subscriber-only"]',
  ];
  for (const sel of paywallSelectors) {
    if ($(sel).length > 0) {
      signals.push(`Found element matching: ${sel}`);
    }
  }

  // Schema.org isAccessibleForFree: false
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).html() || '');
      const checkObj = (obj: any) => {
        if (obj && obj.isAccessibleForFree === false) {
          signals.push('Schema.org isAccessibleForFree: false');
        }
      };
      if (Array.isArray(data)) data.forEach(checkObj);
      else checkObj(data);
      if (data?.['@graph']) (data['@graph'] as any[]).forEach(checkObj);
    } catch {
      /* invalid JSON-LD */
    }
  });

  // Content truncation patterns
  const bodyText = $('body').text().toLowerCase();
  const truncationPatterns = [
    'subscribe to continue',
    'sign in to read',
    'members only',
    'subscribe to read',
    'log in to continue reading',
    'this content is for subscribers',
    'premium subscribers only',
    'unlock this article',
    'become a member to read',
  ];
  for (const pattern of truncationPatterns) {
    if (bodyText.includes(pattern)) {
      signals.push(`Content truncation text: "${pattern}"`);
    }
  }

  const detected = signals.length > 0;
  return {
    detected,
    signals,
    status: detected ? 'Fail' : 'Pass',
  };
}

/** Step 1.6 - Alt text coverage → score (0-3 pts) */
function computeAltTextScore(coveragePercent: number): number {
  if (coveragePercent >= 90) return 3;
  if (coveragePercent >= 60) return 2;
  if (coveragePercent >= 30) return 1;
  return 0;
}

// ── Scoring Mechanism (Phase 1 redesign) ─────────────────────────────────────

type ScoreableReport = Omit<CrawlabilityReport, 'overallScore' | 'summary' | 'rawScore' | 'gate'>;

function calculateCrawlabilityScore(report: ScoreableReport): {
  rawScore: number;
  gate: GateResult;
  finalScore: number;
} {
  let score = 0;

  // HTTPS - 18 pts
  if (report.httpsAnalysis.status === 'Pass') score += 18;

  // robots.txt (AI agent access) - 18 pts
  if (report.robotsAnalysis.status === 'Pass') score += 18;
  else if (report.robotsAnalysis.status === 'Warn') score += 6;

  // WAF / Bot Blocking - 15 pts
  if (report.wafAnalysis.status === 'Pass') score += 15;
  else if (report.wafAnalysis.status === 'Warn') score += 7;

  // TTFB / Latency - 10 pts
  const ttfb = report.ttfbMs;
  if (ttfb === 0) score += 5;
  else if (ttfb > 0 && ttfb < 500) score += 10;
  else if (ttfb >= 500 && ttfb < 1000) score += 7;
  else if (ttfb >= 1000 && ttfb < 1500) score += 4;
  // >1500ms → 0 pts; 0 (unknown) → 5 pts neutral

  // XML Sitemap - 10 pts
  if (report.sitemapAnalysis.status === 'Pass') score += 10;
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

  // llm.txt - 4 pts
  if (report.llmTxtAnalysis.status === 'Pass') score += 4;
  else if (report.llmTxtAnalysis.status === 'Warn') score += 2;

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

  // NOTE: Schema Markup is NOT scored here (moving to Content pillar in Phase 2)

  const rawScore = Math.min(100, Math.max(0, score));

  // ── Gate System ────────────────────────────────────────────────────────
  let lowestCap = 100;
  let gateLevel: GateResult['level'] = null;
  let gateReason: string | null = null;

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
      gateReason = 'robots.txt blocks all crawlers';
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
      gateReason = `robots.txt blocks some AI agents: ${report.robotsAnalysis.blockedGenerativeAgents.join(', ')}`;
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

// Generate summary based on score
function generateSummary(score: number): string {
  if (score >= 85) {
    return 'Excellent crawlability! Your site is well-optimized for AI agents and search engines.';
  } else if (score >= 60) {
    return 'Good crawlability with room for improvement. Address the identified issues to enhance AI agent accessibility.';
  } else if (score >= 30) {
    return 'Significant crawlability issues detected. AI agents may have difficulty accessing your content.';
  } else {
    return 'Critical crawlability failures. AI agents are likely blocked from accessing your content.';
  }
}
