import robotsParser from 'robots-parser';
import { XMLParser } from 'fast-xml-parser';
import * as cheerio from 'cheerio';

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
  sitemapAnalysis: AnalysisResult & {
    sitemapUrl: string | null;
    isAccessibleAndValid: boolean;
  };
  schemaAnalysis: AnalysisResult & {
    detectedSchemas: { type: string; isValid: boolean }[];
  };
  overallScore: number; // A score from 0 to 100
  summary: string;
}

// Main orchestrator function
export async function analyzeCrawlability(targetUrl: string): Promise<CrawlabilityReport> {
  const perfStart = Date.now();
  
  try {
    const url = new URL(targetUrl);
    
    // 1. Fetch URL content (HTML) and headers with timeout
    let htmlContent = '';
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout
      
      const response = await fetch(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; GenerativeReadiness/1.0; +https://generativereadiness.com/bot)'
        },
        signal: controller.signal
      });
      
      clearTimeout(timeoutId);
      
      if (response.ok) {
        htmlContent = await response.text();
      }
    } catch (error: any) {
      if (error.name === 'AbortError') {
        console.warn('HTML fetch timeout after 10 seconds');
      } else {
        console.warn('Failed to fetch HTML content:', error);
      }
    }

    // 2. Run analyses in parallel for better performance
    const parallelStart = Date.now();
    
    // HTTPS check is synchronous, so we can do it immediately
    const httpsAnalysis = checkHttps(url);
    
    // Run async operations in parallel
    const [robotsResult, robotsContentResult] = await Promise.allSettled([
      analyzeRobotsTxtWithTimeout(url, 5000),
      getRobotsContentWithTimeout(url, 5000)
    ]);
    
    const robotsAnalysis = robotsResult.status === 'fulfilled' 
      ? robotsResult.value 
      : {
          status: 'Fail' as const,
          message: 'Failed to analyze robots.txt',
          recommendation: 'Please check if robots.txt is accessible',
          isAccessible: false,
          blockedGenerativeAgents: [],
          robotsUrl: `${targetUrl.split('/').slice(0, 3).join('/')}/robots.txt`,
        };
    
    const robotsContent = robotsContentResult.status === 'fulfilled' 
      ? robotsContentResult.value 
      : undefined;
    
    // Analyze sitemap and schema in parallel
    const [sitemapResult] = await Promise.allSettled([
      analyzeSitemapWithTimeout(url, robotsContent, 5000)
    ]);
    
    const sitemapAnalysis = sitemapResult.status === 'fulfilled'
      ? sitemapResult.value
      : {
          status: 'Fail' as const,
          message: 'Failed to analyze sitemap',
          recommendation: 'Please check if sitemap.xml is accessible',
          sitemapUrl: null,
          isAccessibleAndValid: false,
        };
    
    // Schema analysis is synchronous on the HTML we already have
    const schemaAnalysis = analyzeSchema(htmlContent);
    
    console.log(`[PERF] Crawlability parallel analyses completed in ${Date.now() - parallelStart}ms`);

    // 3. Assemble report without scores first
    const reportWithoutScores = {
      httpsAnalysis,
      robotsAnalysis,
      sitemapAnalysis,
      schemaAnalysis,
    };

    // 4. Call the scoring function
    const overallScore = calculateCrawlabilityScore(reportWithoutScores);
    
    // 5. Generate summary based on score
    const summary = generateSummary(overallScore);

    console.log(`[PERF] Total crawlability analysis time: ${Date.now() - perfStart}ms`);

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
    const response = await fetch(robotsUrl);
    
    if (response.ok) {
      return await response.text();
    }
  } catch (error) {
    console.warn('Failed to fetch robots.txt:', error);
  }
  
  return null;
}

// Timeout wrapper functions for better performance
async function analyzeRobotsTxtWithTimeout(url: URL, timeoutMs: number): Promise<CrawlabilityReport['robotsAnalysis']> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Robots.txt analysis timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    
    analyzeRobotsTxt(url)
      .then(result => {
        clearTimeout(timeout);
        resolve(result);
      })
      .catch(error => {
        clearTimeout(timeout);
        reject(error);
      });
  });
}

async function getRobotsContentWithTimeout(url: URL, timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      resolve(undefined); // Return undefined on timeout for optional content
    }, timeoutMs);
    
    getRobotsContent(url)
      .then(result => {
        clearTimeout(timeout);
        resolve(result || undefined);
      })
      .catch(() => {
        clearTimeout(timeout);
        resolve(undefined);
      });
  });
}

async function analyzeSitemapWithTimeout(url: URL, robotsContent: string | undefined, timeoutMs: number): Promise<CrawlabilityReport['sitemapAnalysis']> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Sitemap analysis timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    
    analyzeSitemap(url, robotsContent)
      .then(result => {
        clearTimeout(timeout);
        resolve(result);
      })
      .catch(error => {
        clearTimeout(timeout);
        reject(error);
      });
  });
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



// B. Robots.txt / LLM.txt Analysis
async function analyzeRobotsTxt(domainUrl: URL): Promise<CrawlabilityReport['robotsAnalysis']> {
  const generativeAgents = ['Google-Extended', 'PerplexityBot', 'anthropic-ai', 'ChatGPT-User', 'Claude-Web', 'OAI-Device'];
  const robotsUrl = `${domainUrl.protocol}//${domainUrl.host}/robots.txt`;
  
  try {
    const response = await fetch(robotsUrl);
    
    if (!response.ok) {
      // robots.txt not found
      return {
        status: 'Pass',
        message: 'robots.txt not found, which is acceptable. All agents are allowed by default.',
        recommendation: null,
        isAccessible: false,
        blockedGenerativeAgents: [],
        robotsUrl,
      };
    }

    const robotsContent = await response.text();
    
    // Parse robots.txt content manually for accurate analysis
    const blockedAgents = parseRobotsForGenerativeAgents(robotsContent, generativeAgents);

    // Check for universal block first
    if (isUniversallyBlocked(robotsContent)) {
      return {
        status: 'Fail',
        message: 'All crawlers, including AI agents, are blocked by robots.txt.',
        recommendation: 'Remove or modify the "Disallow: /" directive for "User-agent: *" to allow crawlers access.',
        isAccessible: true,
        blockedGenerativeAgents: generativeAgents,
        robotsUrl,
      };
    }

    if (blockedAgents.length > 0) {
      return {
        status: 'Warn',
        message: 'Some generative AI agents are blocked.',
        recommendation: `Your robots.txt file is blocking specific AI agents. To improve readiness, review the "Disallow" directives for these user agents: ${blockedAgents.join(', ')}.`,
        isAccessible: true,
        blockedGenerativeAgents: blockedAgents,
        robotsUrl,
      };
    }

    return {
      status: 'Pass',
      message: 'No blocks detected for major generative AI agents.',
      recommendation: null,
      isAccessible: true,
      blockedGenerativeAgents: [],
      robotsUrl,
    };
  } catch (error) {
    console.error('Error analyzing robots.txt:', error);
    return {
      status: 'Fail',
      message: 'Could not analyze robots.txt due to technical error.',
      recommendation: 'Please ensure your robots.txt file is accessible and properly formatted.',
      isAccessible: false,
      blockedGenerativeAgents: [],
      robotsUrl,
    };
  }
}

// C. Sitemap Availability Analysis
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

  try {
    // Attempt to fetch the sitemap content
    const response = await fetch(sitemapUrl);
    
    if (!response.ok) {
      return {
        status: 'Fail',
        message: 'Sitemap found but could not be accessed (404 or other error).',
        recommendation: 'Ensure your sitemap.xml file exists at the declared location and is accessible to crawlers.',
        sitemapUrl,
        isAccessibleAndValid: false,
      };
    }

    const sitemapContent = await response.text();
    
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
    return {
      status: 'Fail',
      message: 'Could not analyze sitemap due to technical error.',
      recommendation: 'Please ensure your sitemap.xml file is accessible and properly formatted.',
      sitemapUrl,
      isAccessibleAndValid: false,
    };
  }
}

// D. Schema Markup Analysis
function analyzeSchema(htmlContent: string): CrawlabilityReport['schemaAnalysis'] {
  if (!htmlContent) {
    return {
      status: 'Fail',
      message: 'No HTML content available for schema analysis.',
      recommendation: 'Ensure the website is accessible for content analysis.',
      detectedSchemas: [],
    };
  }

  const $ = cheerio.load(htmlContent);
  const detectedSchemas: { type: string; isValid: boolean }[] = [];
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
        });
      });
    } catch (error) {
      detectedSchemas.push({
        type: 'Invalid JSON-LD',
        isValid: false,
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

  // HTTPS (Weight: 30%)
  if (report.httpsAnalysis.status === 'Pass') {
    score += 30;
  }
  // Fail: 0 points (already initialized to 0)

  // Robots.txt (Weight: 30%)
  switch (report.robotsAnalysis.status) {
    case 'Pass':
      score += 30;
      break;
    case 'Warn':
      score += 10;
      break;
    // Fail: 0 points
  }

  // Sitemap (Weight: 20%)
  if (report.sitemapAnalysis.status === 'Pass') {
    score += 20;
  } else if (report.sitemapAnalysis.sitemapUrl) {
    // Give a few points just for trying if a URL was found but invalid
    score += 5;
  }
  // Fail with no URL: 0 points

  // Schema Markup (Weight: 20%)
  switch (report.schemaAnalysis.status) {
    case 'Pass':
      score += 20;
      break;
    case 'Warn':
      score += 10;
      break;
    // Fail: 0 points
  }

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