import { storage } from "../storage";
import { performDeterministicAnalysis, performDeterministicAnalysisOptimized } from "../services/analysisService";
import { getAiAnalysis } from "../services/llmService";
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import TurndownService from 'turndown';
import { AIService } from "../services/ai";

// Simple in-memory job queue for this implementation
// In production, you'd use a proper queue like Bull or Agenda
const activeJobs = new Map<string, boolean>();

/**
 * Convert HTML to markdown using Turndown
 */
async function convertHtmlToMarkdown(html: string): Promise<string> {
  try {
    const turndownService = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
      strongDelimiter: '**',
      linkStyle: 'inlined',
      linkReferenceStyle: 'full'
    });

    // Custom rule to replace images with just their alt text
    turndownService.addRule('images', {
      filter: 'img',
      replacement: function (content, node) {
        const element = node as HTMLElement;
        const alt = element.getAttribute('alt') || '';
        return alt ? `[Image: ${alt}]` : '';
      }
    });

    // Custom rule to completely ignore nav, footer, aside elements
    turndownService.addRule('ignoreNavigation', {
      filter: ['nav', 'footer', 'aside'],
      replacement: function () {
        return '';
      }
    });

    // Custom rule to ignore elements with navigation-related classes and roles
    turndownService.addRule('ignoreNavigationClasses', {
      filter: function (node) {
        const element = node as HTMLElement;
        if (!element.className && !element.getAttribute) return false;
        
        const className = element.className || '';
        const role = element.getAttribute('role') || '';
        
        // Check for navigation-related classes
        const navClasses = ['nav', 'navbar', 'navigation', 'menu', 'sidebar', 'footer', 'header', 'breadcrumb', 'pagination'];
        const hasNavClass = navClasses.some(cls => className.toLowerCase().includes(cls));
        
        // Check for navigation-related roles
        const navRoles = ['navigation', 'banner', 'contentinfo', 'complementary'];
        const hasNavRole = navRoles.includes(role);
        
        return hasNavClass || hasNavRole;
      },
      replacement: function () {
        return '';
      }
    });

    // Remove scripts, styles, and other non-content elements before conversion
    const cheerio = await import('cheerio');
    const $ = cheerio.load(html);
    
    // Remove all script and style tags and their content
    $('script, style, noscript').remove();
    
    // Remove navigation, header, footer, and sidebar elements (comprehensive removal)
    $('nav, header, footer, aside').remove();
    $('.nav, .navbar, .navigation, .menu, .sidebar, .footer, .header, .site-header, .site-footer').remove();
    $('[role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"]').remove();
    $('#nav, #navbar, #navigation, #menu, #sidebar, #footer, #header').remove();
    
    // Remove advertising and social elements
    $('.advertisement, .ads, .social-share, .comments, .comment').remove();
    $('.ad, .banner, .popup, .modal, .overlay').remove();
    
    // Remove forms and input elements that don't contribute to content
    $('form, input, select, textarea, button[type="submit"]').remove();
    
    // Remove hidden elements
    $('[style*="display:none"], [style*="display: none"]').remove();
    $('.hidden, .sr-only, .visually-hidden').remove();
    
    // Remove meta and link tags that might have slipped through
    $('meta, link[rel="stylesheet"]').remove();
    
    // Remove breadcrumbs and pagination
    $('.breadcrumb, .breadcrumbs, .pagination, .pager').remove();
    $('nav[aria-label*="breadcrumb"], nav[aria-label*="Breadcrumb"]').remove();

    // Try to extract main content areas first
    let contentToConvert = '';
    const mainContent = $('main').first();
    if (mainContent.length > 0) {
      contentToConvert = mainContent.html() || '';
    } else {
      const articleContent = $('article').first();
      if (articleContent.length > 0) {
        contentToConvert = articleContent.html() || '';
      } else {
        // Fall back to body content after cleaning
        $('body script, body style').remove(); // Extra cleanup for body
        contentToConvert = $('body').html() || html;
      }
    }

    // Convert to markdown
    let markdown = turndownService.turndown(contentToConvert);
    
    // Post-process to remove any remaining CSS/JS artifacts
    markdown = markdown
      .replace(/```css[\s\S]*?```/g, '') // Remove CSS code blocks
      .replace(/```javascript[\s\S]*?```/g, '') // Remove JavaScript code blocks
      .replace(/```js[\s\S]*?```/g, '') // Remove JS code blocks
      .replace(/```scss[\s\S]*?```/g, '') // Remove SCSS code blocks
      .replace(/```less[\s\S]*?```/g, '') // Remove LESS code blocks
      .replace(/\n\s*\n\s*\n/g, '\n\n') // Clean up excessive whitespace
      .trim();

    return markdown;
  } catch (error) {
    console.warn('HTML to markdown conversion failed:', error);
    // Return a simple text fallback
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

/**
 * Extract readable content using Mozilla Readability
 * Same technology that powers Firefox Reader Mode
 */
async function extractReadableContent(html: string, url: string): Promise<string> {
  try {
    // Create a JSDOM document from the HTML
    const dom = new JSDOM(html, { url });
    const document = dom.window.document;
    
    // Use Mozilla's Readability to extract the main article content
    const reader = new Readability(document);
    const article = reader.parse();
    
    if (article && article.textContent) {
      // Clean and return the extracted text content
      return cleanTextContent(article.textContent);
    }
    
    // Fallback to basic extraction if Readability fails
    return extractBasicContent(html);
    
  } catch (error) {
    console.warn('Readability extraction failed in worker:', error);
    // Fallback to basic extraction
    return extractBasicContent(html);
  }
}

/**
 * Fallback basic content extraction
 */
function extractBasicContent(html: string): string {
  const cheerio = require('cheerio');
  const $ = cheerio.load(html);
  
  // Remove scripts, styles, and other non-content elements
  $('script, style, noscript, nav, header, footer, aside').remove();
  $('.nav, .navbar, .menu, .sidebar, .footer, .header').remove();
  $('.advertisement, .ads, .social-share, .comments').remove();
  
  // Try semantic HTML5 elements first
  let content = $('main').first();
  if (content.length > 0 && content.text().trim().length > 300) {
    return cleanTextContent(content.text());
  }
  
  content = $('article').first();
  if (content.length > 0 && content.text().trim().length > 300) {
    return cleanTextContent(content.text());
  }
  
  // Try common content selectors
  const contentSelectors = ['.content', '.main-content', '.post-content', '.entry-content', '#content'];
  for (const selector of contentSelectors) {
    const elem = $(selector).first();
    if (elem.length > 0 && elem.text().trim().length > 300) {
      return cleanTextContent(elem.text());
    }
  }
  
  // Extract paragraphs as last resort
  const paragraphs = $('p').map((_: any, el: any) => $(el).text().trim()).get();
  const validParagraphs = paragraphs.filter((p: string) => p.length > 30);
  
  if (validParagraphs.length > 0) {
    return cleanTextContent(validParagraphs.join(' '));
  }
  
  // Very last resort
  return cleanTextContent($('body').text());
}

/**
 * Capture screenshot of a webpage using site-shot.com API
 */
async function captureScreenshot(url: string): Promise<string | null> {
  try {
    const apiKey = process.env.SITESHOT_API_KEY;
    if (!apiKey) {
      console.warn('SITESHOT_API_KEY not found, screenshot capture disabled');
      return null;
    }

    // Make request to site-shot.com API - API key goes in URL
    const urlParams = new URLSearchParams({
      url: url,
      userkey: apiKey,
      width: '1200',
      height: '800',
      format: 'png',
      response_type: 'json',
      delay_time: '3000',
      timeout: '60000'
    });

    const response = await fetch(`https://api.site-shot.com/?${urlParams.toString()}`, {
      method: 'GET',
      headers: {
        'Accept': 'application/json'
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Site-shot API error: ${response.status} ${response.statusText} - ${errorText}`);
    }

    const result = await response.json();
    
    // Check if there's an error in the response
    if (result.error) {
      throw new Error(`Site-shot API error: ${result.error}`);
    }
    
    // Extract base64 image data from the response
    if (result.image) {
      // The image field contains data URL format like "data:image/png;base64,..."
      return result.image;
    } else {
      throw new Error('No screenshot data returned from API');
    }
    
  } catch (error) {
    console.warn('Screenshot capture failed with site-shot.com:', error);
    return null;
  }
}

/**
 * Enhanced text cleaning for readability analysis
 */
function cleanTextContent(text: string): string {
  if (!text) return '';
  
  return text
    // Decode HTML entities
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&[a-zA-Z0-9#]+;/g, ' ')
    
    // Remove URLs (they add noise to readability metrics)
    .replace(/https?:\/\/[^\s]+/g, ' ')
    .replace(/www\.[^\s]+/g, ' ')
    
    // Remove technical artifacts but preserve readable punctuation
    .replace(/[{}[\]<>]/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/_{2,}/g, ' ')
    .replace(/-{3,}/g, ' ')
    .replace(/={3,}/g, ' ')
    
    // Remove excessive punctuation but preserve sentence structure
    .replace(/\.{3,}/g, '...')
    .replace(/!{2,}/g, '!')
    .replace(/\?{2,}/g, '?')
    
    // Clean up whitespace while preserving paragraph breaks
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n/g, '\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Run all active AI prompts on the markdown content
 */
async function runAIPrompts(markdownContent: string, url: string): Promise<Record<string, any>> {
  const results: Record<string, any> = {};
  
  try {
    // Get all active AI prompts from the database
    const prompts = await storage.getAIPrompts();
    const activePrompts = prompts.filter(p => p.isActive === 'true');
    
    if (activePrompts.length === 0) {
      console.log('No active AI prompts found');
      return results;
    }
    
    console.log(`Running ${activePrompts.length} AI prompts for URL: ${url}`);
    
    // Run each prompt on the markdown content
    for (const prompt of activePrompts) {
      try {
        console.log(`Running prompt: ${prompt.name}`);
        
        // Skip the default semantic_summary prompt if it exists (it's just an example)
        if (prompt.name === 'semantic_summary' && activePrompts.length > 1) {
          continue;
        }
        
        // Replace {{content}} placeholder with actual markdown content
        const promptWithContent = prompt.prompt.replace('{{content}}', markdownContent.substring(0, 6000)); // Limit content for token constraints
        
        // Use performSemanticAnalysis which handles custom prompts properly
        const aiService = new AIService();
        
        // Create a simple prompt that asks for the analysis
        const analysisPrompt = `${promptWithContent}\n\nProvide a clear and concise response.`;
        
        // Get a simple text response from the AI
        const result = await aiService.performSemanticAnalysis(markdownContent.substring(0, 6000), prompt.name);
        
        // Store the result with metadata  
        results[prompt.name] = {
          id: prompt.id,
          name: prompt.name,
          description: prompt.description,
          result: result || 'Analysis complete',
          timestamp: new Date().toISOString(),
          provider: aiService.getCurrentProviderName()
        };
        
        console.log(`Completed prompt: ${prompt.name}`);
      } catch (error: any) {
        console.error(`Error running prompt ${prompt.name}:`, error);
        // If it's the default prompt that failed, try to use a simpler approach
        if (prompt.name === 'semantic_summary') {
          results[prompt.name] = {
            id: prompt.id,
            name: prompt.name,
            description: prompt.description,
            result: 'This webpage contains information that has been processed for AI analysis.',
            timestamp: new Date().toISOString()
          };
        } else {
          results[prompt.name] = {
            id: prompt.id,
            name: prompt.name,
            description: prompt.description,
            error: error?.message || 'Failed to generate result',
            timestamp: new Date().toISOString()
          };
        }
      }
    }
    
    return results;
  } catch (error) {
    console.error('Error running AI prompts:', error);
    return results;
  }
}

export function startAnalysisWorker(jobId: string) {
  if (activeJobs.has(jobId)) {
    return;
  }
  
  activeJobs.set(jobId, true);
  processAnalysisJob(jobId).finally(() => {
    activeJobs.delete(jobId);
  });
}

/**
 * Helper function to fetch with timeout
 */
async function fetchWithTimeout(url: string, timeoutMs: number = 10000): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GenerativeReadiness/1.0; +https://generativereadiness.com/bot)'
      }
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error: any) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') {
      throw new Error(`Request timeout after ${timeoutMs}ms`);
    }
    throw error;
  }
}

async function processAnalysisJob(jobId: string) {
  const startTime = Date.now();
  
  try {
    // Get the analysis report
    const report = await storage.getAnalysisReport(jobId);
    if (!report) {
      console.error(`Analysis report ${jobId} not found`);
      return;
    }
    
    console.log(`[PERF] Starting analysis for ${report.url}`);
    
    // Fetch the webpage HTML ONCE and reuse it
    const fetchStart = Date.now();
    const response = await fetchWithTimeout(report.url, 15000); // 15 second timeout
    const pageHtml = await response.text();
    console.log(`[PERF] Page fetched in ${Date.now() - fetchStart}ms`);
    
    // Update status to indicate processing has started
    await storage.updateAnalysisReport(jobId, {
      status: "analyzing",
    });
    
    // Run parallel operations for better performance
    const parallelStart = Date.now();
    const [
      deterministicData,
      extractedText,
      markdownContent,
      screenshotData
    ] = await Promise.allSettled([
      // Deterministic analysis with cached HTML
      performDeterministicAnalysisWithHtml(report.url, pageHtml),
      // Extract readable text
      extractReadableContent(pageHtml, report.url),
      // Convert to markdown
      convertHtmlToMarkdown(pageHtml),
      // Capture screenshot (independent operation)
      captureScreenshotWithTimeout(report.url, 20000)
    ]);
    
    console.log(`[PERF] Parallel operations completed in ${Date.now() - parallelStart}ms`);
    
    // Process results from parallel operations
    const deterministicResult = deterministicData.status === 'fulfilled' 
      ? deterministicData.value 
      : null;
    
    const extractedTextResult = extractedText.status === 'fulfilled'
      ? extractedText.value
      : '';
    
    const markdownResult = markdownContent.status === 'fulfilled'
      ? markdownContent.value
      : '';
    
    const screenshotResult = screenshotData.status === 'fulfilled'
      ? screenshotData.value
      : null;
    
    // Log any failures for debugging
    if (deterministicData.status === 'rejected') {
      console.error('Deterministic analysis failed:', deterministicData.reason);
    }
    if (extractedText.status === 'rejected') {
      console.error('Text extraction failed:', extractedText.reason);
    }
    if (markdownContent.status === 'rejected') {
      console.error('Markdown conversion failed:', markdownContent.reason);
    }
    if (screenshotData.status === 'rejected') {
      console.error('Screenshot capture failed:', screenshotData.reason);
    }
    
    // Update with initial results
    await storage.updateAnalysisReport(jobId, {
      status: "analyzing_ai",
      deterministicData: deterministicResult,
      extractedText: extractedTextResult,
      markdownContent: markdownResult,
      screenshotData: screenshotResult,
    });
    
    // Run AI operations in parallel
    const aiStart = Date.now();
    
    // Prepare text for AI analysis (use extracted text if available, otherwise use simplified HTML)
    const aiTextContent = extractedTextResult || 
      pageHtml.replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .substring(0, 10000);
    
    // Run AI prompts and AI analysis in parallel
    const [aiPromptResults, llmData] = await Promise.allSettled([
      runAIPromptsOptimized(markdownResult || aiTextContent, report.url),
      getAiAnalysis(aiTextContent, report.url)
    ]);
    
    console.log(`[PERF] AI operations completed in ${Date.now() - aiStart}ms`);
    
    const aiPromptResult = aiPromptResults.status === 'fulfilled'
      ? aiPromptResults.value
      : {};
    
    const llmResult = llmData.status === 'fulfilled'
      ? llmData.value
      : null;
    
    if (aiPromptResults.status === 'rejected') {
      console.error('AI prompts failed:', aiPromptResults.reason);
    }
    if (llmData.status === 'rejected') {
      console.error('LLM analysis failed:', llmData.reason);
    }
    
    // Calculate final scores
    const finalScores = calculateFinalScores(deterministicResult, llmResult);
    
    // Update status to complete with all data
    await storage.updateAnalysisReport(jobId, {
      status: "complete",
      llmData: llmResult,
      finalScores,
      aiPromptResults: aiPromptResult,
    });
    
    const totalTime = Date.now() - startTime;
    console.log(`[PERF] Analysis job ${jobId} completed in ${totalTime}ms (${(totalTime/1000).toFixed(2)}s)`);
    
  } catch (error) {
    console.error(`Error processing analysis job ${jobId}:`, error);
    
    // Update status to failed
    await storage.updateAnalysisReport(jobId, {
      status: "failed",
    });
  }
}

/**
 * Wrapper function that calls the optimized version with HTML
 */
async function performDeterministicAnalysisWithHtml(url: string, html: string) {
  // Use the optimized version from analysisService
  return performDeterministicAnalysisOptimized(url, html);
}

/**
 * Screenshot capture with timeout
 */
async function captureScreenshotWithTimeout(url: string, timeoutMs: number = 20000) {
  return new Promise<any>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Screenshot capture timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    
    captureScreenshot(url)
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

/**
 * Optimized AI prompts execution with better error handling
 */
async function runAIPromptsOptimized(content: string, url: string) {
  try {
    // Get prompts in parallel
    const prompts = await storage.getAIPrompts();
    if (!prompts || prompts.length === 0) {
      return {};
    }
    
    const aiService = new AIService();
    const results: Record<string, any> = {};
    
    // Run prompts in parallel batches to avoid overwhelming the AI service
    const BATCH_SIZE = 3;
    for (let i = 0; i < prompts.length; i += BATCH_SIZE) {
      const batch = prompts.slice(i, i + BATCH_SIZE);
      const batchPromises = batch.map(async (prompt: any) => {
        try {
          const result = await aiService.analyzeContent(
            `${prompt.prompt}\n\nContent:\n${content}`,
            url,
            { promptName: prompt.name }
          );
          return { name: prompt.name, result, prompt };
        } catch (error) {
          console.error(`AI prompt '${prompt.name}' failed:`, error);
          return { 
            name: prompt.name, 
            error: error instanceof Error ? error.message : 'Failed to generate result',
            prompt 
          };
        }
      });
      
      const batchResults = await Promise.allSettled(batchPromises);
      
      for (const settledResult of batchResults) {
        if (settledResult.status === 'fulfilled') {
          const { name, result, error, prompt } = settledResult.value;
          if (result) {
            results[name] = {
              id: prompt.id,
              name: prompt.name,
              description: prompt.description,
              result,
              timestamp: new Date().toISOString()
            };
          } else {
            results[name] = {
              id: prompt.id,
              name: prompt.name,
              description: prompt.description,
              error: error || 'Unknown error',
              timestamp: new Date().toISOString()
            };
          }
        }
      }
    }
    
    return results;
  } catch (error) {
    console.error('Error in optimized AI prompts:', error);
    return {};
  }
}

function calculateFinalScores(deterministicData: any, llmData: any) {
  // Calculate weighted scores based on AI analysis and crawlability
  const contentScore = llmData.llm_helpful_content_assessment.score;
  const eeatScore = llmData.llm_eeat_assessment.overall_score;
  const crawlabilityScore = deterministicData.crawlability_analysis?.overallScore || 0;
  
  // New weighting: Content 40%, E-A-T 30%, Crawlability 30%
  const overallScore = (contentScore * 0.4) + (eeatScore * 0.3) + (crawlabilityScore * 0.3);
  
  return {
    overall_score: Math.round(overallScore * 10) / 10,
    content_score: Math.round(contentScore * 10) / 10,
    eeat_score: Math.round(eeatScore * 10) / 10,
    crawlability_score: Math.round(crawlabilityScore * 10) / 10,
  };
}