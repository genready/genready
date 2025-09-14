import { storage } from "../storage";
import { performDeterministicAnalysis } from "../services/analysisService";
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
        
        // Check for navigation-related classes (more specific matching)
        const navClasses = ['nav', 'navbar', 'navigation', 'menu', 'sidebar', 'footer', 'header', 'breadcrumb', 'pagination'];
        const lowerClassName = className.toLowerCase();
        
        // Only match if the class is exactly one of these terms or starts/ends with them
        // but exclude content-related classes like "article-*", "content-*", "main-*"
        const isContentClass = /^(article|content|main|post|entry|story|blog)-/.test(lowerClassName) || 
                              /-(article|content|main|post|entry|story|blog)$/.test(lowerClassName) ||
                              /-(article|content|main|post|entry|story|blog)-/.test(lowerClassName);
        
        const hasNavClass = !isContentClass && navClasses.some(cls => {
          // Match exact class names or classes that start/end with nav terms
          return lowerClassName === cls || 
                 lowerClassName.startsWith(cls + '-') || 
                 lowerClassName.endsWith('-' + cls) ||
                 (cls === 'sidebar' && (lowerClassName === 'sidebar' || lowerClassName.startsWith('sidebar-') || lowerClassName.endsWith('-sidebar')));
        });
        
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
    $('.nav, .navbar, .navigation, .menu, .footer, .header, .site-header, .site-footer').remove();
    
    // Remove sidebar elements but preserve content-related ones
    $('.sidebar').not('[class*="article"], [class*="content"], [class*="main"], [class*="post"], [class*="entry"], [class*="story"], [class*="blog"]').remove();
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

    // Try to extract main content areas - collect ALL main content, not just first
    let contentToConvert = '';
    const contentParts: string[] = [];
    
    // First, try to get ALL main elements (not just the first)
    const mainElements = $('main');
    if (mainElements.length > 0) {
      mainElements.each((_, elem) => {
        const html = $(elem).html();
        if (html) contentParts.push(html);
      });
    }
    
    // Also get ALL article elements
    const articleElements = $('article');
    if (articleElements.length > 0) {
      articleElements.each((_, elem) => {
        const html = $(elem).html();
        if (html) contentParts.push(html);
      });
    }
    
    // Look for common content containers if we don't have enough content yet
    if (contentParts.length === 0 || contentParts.join('').length < 500) {
      // Try various content selectors
      const contentSelectors = [
        '.content',
        '.main-content',
        '.post-content',
        '.entry-content',
        '.page-content',
        '.article-content',
        '.story-content',
        '.blog-content',
        '#content',
        '#main',
        '[role="main"]',
        '.container main',
        '.wrapper main',
        'section.content',
        'div.content-wrapper'
      ];
      
      for (const selector of contentSelectors) {
        const elements = $(selector);
        if (elements.length > 0) {
          elements.each((_, elem) => {
            const html = $(elem).html();
            if (html && html.length > 100) { // Only include substantial content
              contentParts.push(html);
            }
          });
        }
      }
    }
    
    // If we have collected content, use it
    if (contentParts.length > 0) {
      // Remove duplicates (in case of nested elements)
      const uniqueParts = Array.from(new Set(contentParts));
      contentToConvert = uniqueParts.join('\n\n');
    } else {
      // Fall back to body content after cleaning
      $('body script, body style').remove(); // Extra cleanup for body
      contentToConvert = $('body').html() || html;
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
 * Returns both text and HTML content
 */
async function extractReadableContent(html: string, url: string): Promise<{ 
  text: string; 
  cleanedHtml: string | null;
  author: string | null;
  publishedDate: string | null;
}> {
  try {
    // Create a JSDOM document from the HTML
    const dom = new JSDOM(html, { url });
    const document = dom.window.document;
    
    // Use Mozilla's Readability to extract the main article content
    const reader = new Readability(document);
    const article = reader.parse();
    
    if (article && article.textContent) {
      // Extract author (byline contains author information)
      const author = article.byline || null;
      
      // Extract publication date from the article object or document metadata
      let publishedDate = article.publishedTime || null;
      
      // Extract last updated/modified date
      let lastUpdatedDate = null;
      
      // If not found, try to extract from meta tags
      if (!publishedDate) {
        const publishedDateSelectors = [
          'meta[property="article:published_time"]',
          'meta[name="publish_date"]',
          'meta[name="publication_date"]',
          'meta[property="article:published"]',
          'time[datetime]',
          'meta[name="date"]',
          'meta[itemprop="datePublished"]'
        ];
        
        for (const selector of publishedDateSelectors) {
          const element = document.querySelector(selector);
          if (element) {
            publishedDate = element.getAttribute('content') || element.getAttribute('datetime') || null;
            if (publishedDate) break;
          }
        }
      }
      
      // Extract last updated date from various meta tags
      const lastUpdatedSelectors = [
        'meta[property="article:modified_time"]',
        'meta[name="last-modified"]',
        'meta[name="updated"]',
        'meta[name="dateModified"]',
        'meta[itemprop="dateModified"]',
        'meta[property="og:updated_time"]',
        'meta[name="article:modified"]',
        'time[datetime][class*="updated"]',
        'time[datetime][class*="modified"]'
      ];
      
      for (const selector of lastUpdatedSelectors) {
        const element = document.querySelector(selector);
        if (element) {
          lastUpdatedDate = element.getAttribute('content') || element.getAttribute('datetime') || null;
          if (lastUpdatedDate) break;
        }
      }
      
      // Build text content with title and author
      let textWithMetadata = '';
      if (article.title) {
        textWithMetadata += `# ${article.title}\n\n`;
      }
      if (article.byline) {
        textWithMetadata += `By: ${article.byline}\n\n`;
      }
      if (publishedDate) {
        textWithMetadata += `Published: ${publishedDate}\n\n`;
      }
      textWithMetadata += article.textContent;
      
      // Build HTML content with title and author
      let htmlWithMetadata = '';
      if (article.content) {
        if (article.title) {
          htmlWithMetadata += `<h1>${article.title}</h1>\n`;
        }
        if (article.byline) {
          htmlWithMetadata += `<p class="byline">By: ${article.byline}</p>\n`;
        }
        if (publishedDate) {
          htmlWithMetadata += `<p class="published-date">Published: ${publishedDate}</p>\n`;
        }
        htmlWithMetadata += article.content;
      }
      
      // Return both text and cleaned HTML content with metadata
      return {
        text: cleanTextContent(textWithMetadata),
        cleanedHtml: htmlWithMetadata || null,
        author,
        publishedDate,
        lastUpdatedDate
      };
    }
    
    // Fallback to basic extraction if Readability fails
    return {
      text: extractBasicContent(html),
      cleanedHtml: null,
      author: null,
      publishedDate: null,
      lastUpdatedDate: null
    };
    
  } catch (error) {
    console.warn('Readability extraction failed in worker:', error);
    // Fallback to basic extraction
    return {
      text: extractBasicContent(html),
      cleanedHtml: null,
      author: null,
      publishedDate: null
    };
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
  
  // Collect all content from semantic HTML5 elements
  const contentParts: string[] = [];
  
  // Get ALL main elements
  $('main').each((_: number, elem: any) => {
    const text = $(elem).text().trim();
    if (text.length > 100) {
      contentParts.push(text);
    }
  });
  
  // Get ALL article elements
  $('article').each((_: number, elem: any) => {
    const text = $(elem).text().trim();
    if (text.length > 100) {
      contentParts.push(text);
    }
  });
  
  // If we don't have enough content, try common content selectors
  if (contentParts.join(' ').length < 500) {
    const contentSelectors = [
      '.content', '.main-content', '.post-content', '.entry-content',
      '.page-content', '.article-content', '.story-content', '.blog-content',
      '#content', '#main', '[role="main"]', 'section.content'
    ];
    
    for (const selector of contentSelectors) {
      $(selector).each((_: number, elem: any) => {
        const text = $(elem).text().trim();
        if (text.length > 100) {
          contentParts.push(text);
        }
      });
    }
  }
  
  // If we have collected content, combine and return it
  if (contentParts.length > 0) {
    // Remove duplicates and combine
    const uniqueContent = Array.from(new Set(contentParts));
    return cleanTextContent(uniqueContent.join(' '));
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
 * Remove all CSS classes, IDs, and style attributes from HTML
 * This provides a clean HTML structure without any styling information
 */
async function removeCSSFromHTML(html: string): Promise<string> {
  if (!html) return '';
  
  try {
    const { load } = await import('cheerio');
    const $ = load(html, {
      decodeEntities: false // Preserve HTML entities
    });
    
    // Remove all class attributes
    $('[class]').removeAttr('class');
    
    // Remove all id attributes (often used for styling)
    $('[id]').removeAttr('id');
    
    // Remove all style attributes
    $('[style]').removeAttr('style');
    
    // Remove all data attributes (often used by JavaScript/CSS frameworks)
    $('*').each((_: number, elem: any) => {
      const attributes = elem.attribs;
      if (attributes) {
        Object.keys(attributes).forEach(attr => {
          if (attr.startsWith('data-')) {
            $(elem).removeAttr(attr);
          }
        });
      }
    });
    
    // Remove <style> tags completely
    $('style').remove();
    
    // Remove <link> tags that reference stylesheets
    $('link[rel="stylesheet"]').remove();
    
    // Get the cleaned HTML
    return $.html();
  } catch (error) {
    console.warn('Error removing CSS from HTML:', error);
    // Return original HTML if processing fails
    return html;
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
async function runAIPrompts(markdownContent: string, url: string, cleanedHtml?: string | null): Promise<Record<string, any>> {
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
        
        // For the topics prompt, use cleaned HTML instead of markdown
        let contentToAnalyze = markdownContent;
        if (prompt.name === 'topics' && cleanedHtml) {
          contentToAnalyze = cleanedHtml;
          console.log('Using cleaned HTML for topics prompt');
        }
        
        // Replace {{content}} placeholder with actual content
        const promptWithContent = prompt.prompt.replace('{{content}}', contentToAnalyze.substring(0, 50000)); // Increased limit for better content coverage
        
        // Use performSemanticAnalysis which handles custom prompts properly
        const aiService = new AIService();
        
        // Create a simple prompt that asks for the analysis
        const analysisPrompt = `${promptWithContent}\n\nProvide a clear and concise response.`;
        
        // Get a simple text response from the AI
        const result = await aiService.performSemanticAnalysis(contentToAnalyze.substring(0, 50000), prompt.name);
        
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

async function processAnalysisJob(jobId: string) {
  try {
    // Get the analysis report
    const report = await storage.getAnalysisReport(jobId);
    if (!report) {
      console.error(`Analysis report ${jobId} not found`);
      return;
    }
    
    // Stage 1: Deterministic Analysis
    const deterministicData = await performDeterministicAnalysis(report.url);
    
    // Extract readable text using Mozilla Readability (same technology as Firefox Reader Mode)
    const textResponse = await fetch(report.url);
    const pageHtml = await textResponse.text();
    const extractedContent = await extractReadableContent(pageHtml, report.url);
    const extractedText = extractedContent.text;
    let cleanedHtml = extractedContent.cleanedHtml;
    const contentAuthor = extractedContent.author;
    const contentPublishedDate = extractedContent.publishedDate;
    const contentLastUpdatedDate = extractedContent.lastUpdatedDate;
    
    // Remove all CSS classes from the cleaned HTML
    if (cleanedHtml) {
      cleanedHtml = await removeCSSFromHTML(cleanedHtml);
      console.log('Cleaned HTML with CSS classes removed');
    }
    
    // Convert cleaned HTML from Readability to markdown if available
    let readabilityMarkdown: string | null = null;
    if (cleanedHtml) {
      readabilityMarkdown = await convertHtmlToMarkdown(cleanedHtml);
    }
    
    // Capture screenshot for AI View feature
    const screenshotData = await captureScreenshot(report.url);
    
    // Run AI prompts on the readability markdown content (or cleaned HTML for specific prompts)
    console.log('Running AI prompts on markdown content...');
    const aiPromptResults = await runAIPrompts(readabilityMarkdown || '', report.url, cleanedHtml);
    
    // Update status and save deterministic data with extracted text, markdown, screenshot, and AI prompt results
    await storage.updateAnalysisReport(jobId, {
      status: "analyzing_ai",
      deterministicData,
      extractedText,
      screenshotData,
      aiPromptResults,
      cleanedHtml,
      readabilityMarkdown,
      contentAuthor,
      contentPublishedDate,
      contentLastUpdatedDate,
    });
    
    // Stage 2: AI Analysis
    
    // Extract text content for AI analysis
    const aiResponse = await fetch(report.url);
    const aiHtml = await aiResponse.text();
    
    // Simple text extraction - in production you'd use a more sophisticated method
    const textContent = aiHtml.replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 50000); // Increased limit for better analysis
    
    const llmData = await getAiAnalysis(textContent, report.url);
    
    // Calculate final scores based on both analyses
    const finalScores = calculateFinalScores(deterministicData, llmData);
    
    // Update status to complete with all data
    await storage.updateAnalysisReport(jobId, {
      status: "complete",
      llmData,
      finalScores,
      aiPromptResults, // Include AI prompt results in final update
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