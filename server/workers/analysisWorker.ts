import { storage } from "../storage";
import { performDeterministicAnalysis } from "../services/analysisService";
import { getAiAnalysis } from "../services/llmService";
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import TurndownService from 'turndown';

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

    // Make request to site-shot.com API
    const response = await fetch('https://api.site-shot.com/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        url: url,
        width: 1200,
        height: 800,
        format: 'png',
        full_page: false,
        wait_time: 3000, // Wait 3 seconds for dynamic content
        timeout: 30000
      })
    });

    if (!response.ok) {
      throw new Error(`Site-shot API error: ${response.status} ${response.statusText}`);
    }

    const result = await response.json();
    
    // Check if the API returned a screenshot URL or base64 data
    if (result.screenshot_url) {
      // Download the screenshot and convert to base64
      const imageResponse = await fetch(result.screenshot_url);
      if (!imageResponse.ok) {
        throw new Error('Failed to download screenshot from URL');
      }
      
      const imageBuffer = await imageResponse.arrayBuffer();
      const base64 = Buffer.from(imageBuffer).toString('base64');
      return `data:image/png;base64,${base64}`;
    } else if (result.screenshot_base64) {
      // Use direct base64 data if provided
      return `data:image/png;base64,${result.screenshot_base64}`;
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

export function startAnalysisWorker(jobId: string) {
  if (activeJobs.has(jobId)) {
    console.log(`Job ${jobId} is already being processed`);
    return;
  }
  
  activeJobs.set(jobId, true);
  processAnalysisJob(jobId).finally(() => {
    activeJobs.delete(jobId);
  });
}

async function processAnalysisJob(jobId: string) {
  try {
    console.log(`Starting analysis job ${jobId}`);
    
    // Get the analysis report
    const report = await storage.getAnalysisReport(jobId);
    if (!report) {
      console.error(`Analysis report ${jobId} not found`);
      return;
    }
    
    // Stage 1: Deterministic Analysis
    console.log(`Performing deterministic analysis for ${report.url}`);
    const deterministicData = await performDeterministicAnalysis(report.url);
    
    // Extract readable text using Mozilla Readability (same technology as Firefox Reader Mode)
    const textResponse = await fetch(report.url);
    const pageHtml = await textResponse.text();
    const extractedText = await extractReadableContent(pageHtml, report.url);
    
    // Convert HTML to markdown for content analysis
    const markdownContent = await convertHtmlToMarkdown(pageHtml);
    
    // Capture screenshot for AI View feature
    console.log(`Capturing screenshot for ${report.url}`);
    const screenshotData = await captureScreenshot(report.url);
    
    // Update status and save deterministic data with extracted text, markdown, and screenshot
    await storage.updateAnalysisReport(jobId, {
      status: "analyzing_ai",
      deterministicData,
      extractedText,
      markdownContent,
      screenshotData,
    });
    
    // Stage 2: AI Analysis
    console.log(`Performing AI analysis for ${report.url}`);
    
    // Extract text content for AI analysis
    const aiResponse = await fetch(report.url);
    const aiHtml = await aiResponse.text();
    
    // Simple text extraction - in production you'd use a more sophisticated method
    const textContent = aiHtml.replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 10000); // Limit to first 10k chars for analysis
    
    const llmData = await getAiAnalysis(textContent, report.url);
    
    // Calculate final scores based on both analyses
    const finalScores = calculateFinalScores(deterministicData, llmData);
    
    // Update status to complete
    await storage.updateAnalysisReport(jobId, {
      status: "complete",
      llmData,
      finalScores,
    });
    
    console.log(`Analysis job ${jobId} completed successfully`);
    
  } catch (error) {
    console.error(`Error processing analysis job ${jobId}:`, error);
    
    // Update status to failed
    await storage.updateAnalysisReport(jobId, {
      status: "failed",
    });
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