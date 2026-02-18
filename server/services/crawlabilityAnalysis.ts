import robotsParser from 'robots-parser';
import { XMLParser } from 'fast-xml-parser';
import * as cheerio from 'cheerio';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { hostCache } from '../utils/hostCache';

// Data structure interfaces as specified
interface AnalysisResult {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  recommendation: string | null;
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
  overallScore: number; // A score from 0 to 100
  summary: string;
}

// Main orchestrator function
export async function analyzeCrawlability(targetUrl: string, preloadedHtml?: string): Promise<CrawlabilityReport> {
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
        const response = await fetchWithTimeout(targetUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; GenerativeReadiness/1.0; +https://generativereadiness.com/bot)'
          }
        }, 8000);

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
    
    // Run ALL independent async operations in parallel for better performance
    // robots.txt returns both analysis AND content to avoid duplicate fetches
    const [robotsResult, llmTxtResult, schemaAnalysis, sitemapAnalysis] = await Promise.all([
      analyzeRobotsTxt(url),
      analyzeLlmTxt(url),
      analyzeSchema(htmlContent, targetUrl),
      // Start sitemap analysis in parallel - it will use default location if no robots.txt sitemap directive
      analyzeSitemap(url, undefined),
    ]);
    
    // Extract robots analysis and content from combined result
    const robotsAnalysis = robotsResult.analysis;
    const robotsContent = robotsResult.content;
    
    // If robots.txt had sitemap directive and initial sitemap analysis failed, retry with robots content
    // This is a rare edge case - most sites have sitemap at default location
    let finalSitemapAnalysis = sitemapAnalysis;
    if (!sitemapAnalysis.isAccessibleAndValid && robotsContent) {
      // Check if robots.txt has a sitemap directive pointing elsewhere
      const sitemapMatch = robotsContent.match(/Sitemap:\s*(.+)/i);
      if (sitemapMatch && sitemapMatch[1].trim() !== `${url.protocol}//${url.host}/sitemap.xml`) {
        finalSitemapAnalysis = await analyzeSitemap(url, robotsContent);
      }
    }
    
    // Create llm.txt analysis result
    const llmTxtAnalysis = createLlmTxtAnalysisResult(llmTxtResult);

    // 3. Assemble report without scores first
    const reportWithoutScores = {
      httpsAnalysis,
      robotsAnalysis,
      llmTxtAnalysis,
      sitemapAnalysis: finalSitemapAnalysis,
      schemaAnalysis,
    };

    // 4. Call the scoring function
    const overallScore = calculateCrawlabilityScore(reportWithoutScores);

    // 5. Generate summary based on score
    const summary = generateSummary(overallScore);

    // 6. Return the final CrawlabilityReport object
    return {
      ...reportWithoutScores,
      overallScore,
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
      overallScore: 0,
      summary: 'Analysis could not be completed due to technical errors.',
    };
  }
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
      recommendation: 'Migrate to HTTPS by installing an SSL certificate on your server. This is a critical trust signal for both users and AI agents.',
    };
  }
}

// Helper function to get robots.txt content
async function getRobotsContent(domainUrl: URL): Promise<string | null> {
  try {
    const robotsUrl = `${domainUrl.protocol}//${domainUrl.host}/robots.txt`;
    const response = await fetchWithTimeout(robotsUrl, {}, 3000);

    if (response.ok) {
      return await response.text();
    }
  } catch (error) {
    console.warn('Failed to fetch robots.txt:', error);
  }

  return null;
}

// Helper function to check if robots.txt blocks all agents universally
function isUniversallyBlocked(robotsContent: string): boolean {
  const lines = robotsContent.split('\n').map(line => line.trim());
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
function parseRobotsForGenerativeAgents(robotsContent: string, generativeAgents: string[]): string[] {
  const blockedAgents: string[] = [];
  const lines = robotsContent.split('\n').map(line => line.trim());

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
function isAgentBlocked(agent: string, userAgentBlocks: { userAgent: string; disallowRules: string[] }[]): boolean {
  const lowerAgent = agent.toLowerCase();

  // Check for specific user-agent block first
  for (const block of userAgentBlocks) {
    if (block.userAgent.toLowerCase() === lowerAgent) {
      // Found specific block for this agent
      return block.disallowRules.some(rule => rule === '/' || rule === '/*');
    }
  }

  // Check for wildcard user-agent block
  for (const block of userAgentBlocks) {
    if (block.userAgent === '*') {
      // Found wildcard block - only blocked if root path is disallowed
      return block.disallowRules.some(rule => rule === '/' || rule === '/*');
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
      recommendation: 'Review your llm.txt file. If you want LLMs to access your content for training or answering questions, consider removing blocking directives.',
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
        if (trimmedCached.startsWith('<!doctype') || 
            trimmedCached.startsWith('<html') || 
            trimmedCached.startsWith('<head') ||
            trimmedCached.includes('</html>')) {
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
      if (trimmedContent.startsWith('<!doctype') || 
          trimmedContent.startsWith('<html') || 
          trimmedContent.startsWith('<head') ||
          trimmedContent.includes('</html>')) {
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

    const blockingPatterns = [
      /^disallow\s*:/mi,
      /^block\s*:/mi,
      /^no[- ]?crawl\s*:/mi,
      /^no[- ]?index\s*:/mi,
      /^forbidden\s*:/mi,
      /^opt[- ]?out\s*:/mi,
      /^access[- ]?denied\s*:/mi,
      /^user-agent\s*:.*\bdisallow\b/mi,
    ];

    const blocksLLMs = blockingPatterns.some(pattern =>
      pattern.test(llmTxtContent!)
    );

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
async function analyzeRobotsTxt(domainUrl: URL): Promise<{ analysis: CrawlabilityReport['robotsAnalysis']; content: string | null }> {
  const generativeAgents = ['Google-Extended', 'PerplexityBot', 'anthropic-ai', 'ChatGPT-User', 'Claude-Web', 'OAI-Device'];
  const robotsUrl = `${domainUrl.protocol}//${domainUrl.host}/robots.txt`;
  const hostname = domainUrl.hostname;

  try {
    // Check cache first to avoid duplicate fetches
    const cached = hostCache.get(hostname, 'robots.txt');
    let robotsContent: string | null = null;
    
    if (cached) {
      console.log(`Using cached robots.txt for ${hostname} (crawlability)`);
      if (cached.status === 'not_found' || cached.status === 'error') {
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
      robotsContent = cached.content;
    } else {
      // Not in cache, fetch it
      const response = await fetchWithTimeout(robotsUrl, {}, 3000);

      if (!response.ok) {
        hostCache.set(hostname, 'robots.txt', null, 'not_found');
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

      robotsContent = await response.text();
      hostCache.set(hostname, 'robots.txt', robotsContent, 'success');
    }
    
    if (!robotsContent) {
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
          recommendation: 'Remove or modify the "Disallow: /" directive for "User-agent: *" to allow crawlers access.',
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
async function analyzeSitemap(domainUrl: URL, robotsContent?: string): Promise<CrawlabilityReport['sitemapAnalysis']> {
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
      recommendation: 'Create and submit a sitemap.xml file. It provides a roadmap of your site, helping AI agents discover all your important content efficiently.',
      sitemapUrl: null,
      isAccessibleAndValid: false,
    };
  }

  // Use full sitemap URL as cache key to support non-default sitemap locations
  // This ensures different sitemap URLs get cached separately
  const cacheKey = `sitemap:${sitemapUrl}`;
  const hostname = domainUrl.hostname;

  try {
    // Check cache first using the full sitemap URL as key
    const cached = hostCache.get(hostname, cacheKey);
    let sitemapContent: string | null = null;
    
    if (cached) {
      console.log(`Using cached sitemap for ${sitemapUrl}`);
      if (cached.status === 'not_found') {
        return {
          status: 'Fail',
          message: 'Sitemap found but could not be accessed (404 or other error).',
          recommendation: 'Ensure your sitemap.xml file exists at the declared location and is accessible to crawlers.',
          sitemapUrl,
          isAccessibleAndValid: false,
        };
      }
      if (cached.status === 'error') {
        return {
          status: 'Fail',
          message: 'Could not analyze sitemap due to technical error.',
          recommendation: 'Please ensure your sitemap.xml file is accessible and properly formatted.',
          sitemapUrl,
          isAccessibleAndValid: false,
        };
      }
      sitemapContent = cached.content;
    } else {
      // Attempt to fetch the sitemap content
      const response = await fetchWithTimeout(sitemapUrl, {}, 3000);

      if (!response.ok) {
        hostCache.set(hostname, cacheKey, null, 'not_found');
        return {
          status: 'Fail',
          message: 'Sitemap found but could not be accessed (404 or other error).',
          recommendation: 'Ensure your sitemap.xml file exists at the declared location and is accessible to crawlers.',
          sitemapUrl,
          isAccessibleAndValid: false,
        };
      }

      sitemapContent = await response.text();
      hostCache.set(hostname, cacheKey, sitemapContent, 'success');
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
        recommendation: 'Validate your sitemap.xml file using an online tool. Common issues include unencoded characters or broken tags. Fixing this ensures crawlers can read it.',
        sitemapUrl,
        isAccessibleAndValid: false,
      };
    }
  } catch (error) {
    console.error('Error analyzing sitemap:', error);
    hostCache.set(hostname, cacheKey, null, 'error');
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
function generateSchemaRecommendation(
  schemaAnalysis: any,
  url: string
): string {
  const recommendations: string[] = [];

  // No schema detected - provide specific implementation examples
  if (schemaAnalysis.total_schemas_count === 0) {
    // Determine page type from URL patterns
    const isHomePage = url === '/' || url === '' || url.endsWith('/index.html');
    const isBlogPost = url.includes('/blog/') || url.includes('/article/') || url.includes('/post/');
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
        '```'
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
        '```'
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
        '```'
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
        '  "url": "' + url + '"\n' +
        '}\n' +
        '</script>\n' +
        '```'
      );
    }

    recommendations.push(
      '\n**Quick Implementation Steps:**\n' +
      '1. Copy the relevant schema above\n' +
      '2. Replace placeholder values with your actual content\n' +
      '3. Add the script tag in your HTML <head> section\n' +
      '4. Validate using: https://validator.schema.org/'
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
          recommendations.push('   → Fix: Add absolute URL for image: "https://yoursite.com/image.jpg"');
        } else if (error.includes('@context')) {
          recommendations.push('   → Fix: Add "@context": "https://schema.org" at the beginning');
        }
      });
    });

    // Add specific missing properties for detected schemas
    if (schemaAnalysis.detailed_schemas.length > 0) {
      const schemasWithMissing = schemaAnalysis.detailed_schemas.filter(
        (s: any) => s.requiredPropertiesMissing && s.requiredPropertiesMissing.length > 0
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

    recommendations.push('\n**Validation Tools:**\n' +
      '• Google Rich Results Test: https://search.google.com/test/rich-results\n' +
      '• Schema.org Validator: https://validator.schema.org/');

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
        recommendations.push(`\n**Enhance your ${schema.type} schema (Current score: ${schema.validationScore}/100):**`);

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

    recommendations.push('\n**Best Practices:**\n' +
      '• Include high-resolution images (1200x630px minimum)\n' +
      '• Add breadcrumb navigation schema\n' +
      '• Link related entities with @id references\n' +
      '• Use Schema.org\'s latest vocabulary updates\n' +
      '• Monitor performance in Google Search Console');

    return recommendations.join('\n');
  }

  // Schema is good - provide optimization tips
  return '✅ **Your schema is well-implemented!**\n\n' +
    '**Next-level optimizations:**\n' +
    '• Consider adding Review or AggregateRating schemas if applicable\n' +
    '• Implement FAQ schema for common questions\n' +
    '• Add Organization schema with social profiles\n' +
    '• Use Schema.org\'s latest vocabulary updates\n' +
    '• Monitor performance in Google Search Console';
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
      publisher: '{"@type": "Organization", "name": "Your Site Name"}'
    },
    Product: {
      name: 'Product Name',
      description: 'Detailed product description',
      image: 'https://yoursite.com/product-image.jpg',
      price: '99.99',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock'
    },
    WebPage: {
      name: 'Page Title',
      description: 'Page description for search engines',
      url: 'https://yoursite.com/page-url'
    }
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
      'thumbnailUrl: Smaller image for previews'
    ],
    Product: [
      'brand: {"@type": "Brand", "name": "Brand Name"}',
      'sku: Product SKU or ID',
      'aggregateRating: Customer ratings if available',
      'review: Individual customer reviews',
      'category: Product category',
      'manufacturer: Manufacturer details'
    ],
    WebPage: [
      'breadcrumb: Navigation path to this page',
      'mainEntity: Primary content of the page',
      'speakable: Key sections for voice assistants',
      'primaryImageOfPage: Main image URL',
      'lastReviewed: Date of last content review'
    ],
    Organization: [
      'logo: Company logo URL',
      'sameAs: Social media profile URLs',
      'contactPoint: Customer service details',
      'address: Physical address',
      'founder: Founder information'
    ]
  };

  const suggested = recommendations[schemaType] || [];
  return suggested.filter(rec => {
    const propName = rec.split(':')[0];
    return !currentProperties.includes(propName);
  });
}

// D. Schema Markup Analysis
async function analyzeSchema(htmlContent: string, url: string = ''): Promise<CrawlabilityReport['schemaAnalysis']> {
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

    const detectedSchemas = schemaAnalysis.detailed_schemas.map(schema => ({
      type: schema.type,
      isValid: schema.valid,
      format: schema.format || 'json-ld' // Default to json-ld if format is not specified by the service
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

      schemaTypes.forEach(type => {
        detectedSchemas.push({
          type: type,
          isValid: true,
          format: 'json-ld'
        });
      });
    } catch (error) {
      detectedSchemas.push({
        type: 'Invalid JSON-LD',
        isValid: false,
        format: 'json-ld'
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
      if (schemaType && !detectedSchemas.some(s => s.type === schemaType)) {
        detectedSchemas.push({
          type: schemaType,
          isValid: true,
          format: 'microdata'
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
      const schemaType = typeofValue.includes('://') ? extractSchemaTypeFromUrl(typeofValue) : typeofValue;
      if (schemaType && !detectedSchemas.some(s => s.type === schemaType)) {
        detectedSchemas.push({
          type: schemaType,
          isValid: true,
          format: 'rdfa'
        });
      }
    }
  });

  // If no schemas found
  if (detectedSchemas.length === 0) {
    return {
      status: 'Fail',
      message: 'No structured data (Schema.org markup) was detected.',
      recommendation: 'Implement Schema markup to describe your content to AI. For a general page, start with "WebPage" schema. For specific content, use "Article", "FAQPage", or "Product" schema.',
      detectedSchemas: [],
    };
  }

  // Check if there are invalid schemas
  if (hasInvalidSchema) {
    return {
      status: 'Warn',
      message: 'Structured data is present but contains errors.',
      recommendation: 'One or more of your schema blocks is not valid JSON. Use Google\'s Rich Results Test to debug the specific syntax errors.',
      detectedSchemas,
    };
  }

  // Success case
  const schemaTypesList = detectedSchemas.map(s => s.type).join(', ');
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
    schemaData.forEach(item => {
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
  Object.values(schemaData).forEach(value => {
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

// 4. Scoring Mechanism
function calculateCrawlabilityScore(report: Omit<CrawlabilityReport, 'overallScore' | 'summary'>): number {
  let score = 0;

  // HTTPS (Weight: 28% - reduced to make room for llm.txt)
  if (report.httpsAnalysis.status === 'Pass') {
    score += 28;
  }
  // Fail: 0 points (already initialized to 0)

  // Robots.txt (Weight: 28% - reduced to make room for llm.txt)
  switch (report.robotsAnalysis.status) {
    case 'Pass':
      score += 28;
      break;
    case 'Warn':
      score += 9;
      break;
    // Fail: 0 points
  }

  // LLM.txt Analysis (Weight: 5% - NEW)
  switch (report.llmTxtAnalysis.status) {
    case 'Pass':
      score += 5;
      break;
    case 'Warn':
      score += 2;
      break;
    // Fail: 0 points
  }

  // Sitemap (Weight: 16% - reduced from 19%)
  if (report.sitemapAnalysis.status === 'Pass') {
    score += 16;
  } else if (report.sitemapAnalysis.sitemapUrl) {
    // Give a few points just for trying if a URL was found but invalid
    score += 4;
  }
  // Fail with no URL: 0 points

  // Schema Markup (Weight: 28% - increased from 25% by taking 3% from sitemap)
  // JSON-LD gets a bonus score
  let schemaScore = 0;
  if (report.schemaAnalysis.status === 'Pass') {
    schemaScore = 28; // Increased from 25
    // Check if JSON-LD is present and contributes to the 'Pass' status
    const hasJsonLd = report.schemaAnalysis.detectedSchemas.some(schema => schema.format === 'json-ld');
    if (hasJsonLd) {
      schemaScore += 2; // Bonus for JSON-LD
    }
  } else if (report.schemaAnalysis.status === 'Warn') {
    schemaScore = 14; // Increased from 12
    const hasJsonLd = report.schemaAnalysis.detectedSchemas.some(schema => schema.format === 'json-ld');
    if (hasJsonLd) {
      schemaScore += 2; // Bonus for JSON-LD in Warn state
    }
  }
  score += schemaScore;

  return Math.min(100, Math.max(0, score));
}

// Generate summary based on score
function generateSummary(score: number): string {
  if (score >= 85) {
    return 'Excellent crawlability! Your site is well-optimized for AI agents and search engines.';
  } else if (score >= 60) {
    return 'Good crawlability with room for improvement. Address the identified issues to enhance AI agent accessibility.';
  } else {
    return 'Needs improvement. Several critical issues are preventing optimal crawlability by AI agents and search engines.';
  }
}