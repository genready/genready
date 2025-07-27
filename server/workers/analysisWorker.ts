import { storage } from "../storage";
import { performDeterministicAnalysis } from "../services/analysisService";
import { getAiAnalysis } from "../services/llmService";
import * as cheerio from 'cheerio';

// Simple in-memory job queue for this implementation
// In production, you'd use a proper queue like Bull or Agenda
const activeJobs = new Map<string, boolean>();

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
    
    // Get the extracted text from the readability analysis to store for user reference
    const textResponse = await fetch(report.url);
    const pageHtml = await textResponse.text();
    const $ = cheerio.load(pageHtml);
    
    // Use the same extraction method as in the readability analysis with UI element filtering
    const isWikipedia = $('.mw-content-text, #mw-content-text').length > 0;
    let extractedText = '';
    
    if (isWikipedia) {
      // Remove all Wikipedia UI elements before extracting content
      $('script, style, noscript').remove();
      $('.mw-jump-link, .mw-editsection, .navbox, .infobox, .catlinks').remove();
      $('.navigation-not-searchable, .vector-page-tools, .vector-menu').remove();
      $('.printfooter, .mw-footer, .vector-footer, .mw-footer-container').remove();
      $('#toc, .toc, .toccolours, .toclimit-2, .toclimit-3').remove();
      $('.hatnote, .dablink, .rellink, .ambox').remove();
      $('#p-lang, .vector-menu-content-list, .interlanguage-link').remove();
      $('.mw-portlet, .mw-portlet-lang, #p-tb, .mw-portlet-body').remove();
      $('.authority-control, .navbox-styles, #catlinks').remove();
      $('[class*="navbox"], [id*="navbox"]').remove();
      
      // Get the main Wikipedia content, focusing on the article body
      const wikipediaContent = $('.mw-parser-output, .mw-content-text #mw-content-text');
      if (wikipediaContent.length > 0) {
        // Remove remaining UI elements within the content
        wikipediaContent.find('.mw-editsection, .navbox, .infobox').remove();
        wikipediaContent.find('#toc, .toc').remove();
        wikipediaContent.find('.hatnote, .dablink').remove();
        
        extractedText = wikipediaContent.first().text().trim();
      }
    }
    
    // For non-Wikipedia sites or if Wikipedia extraction failed
    if (!extractedText) {
      $('script, style, noscript').remove();
      
      // Remove navigation elements
      $('nav, .nav, .navbar, .navigation, .menu, .sidebar, header, .header').remove();
      
      // Remove footer elements
      $('footer, .footer').remove();
      
      // Remove breadcrumb elements
      $('nav[aria-label*="breadcrumb"], .breadcrumb, .breadcrumbs, [class*="breadcrumb"]').remove();
      
      // Remove common UI elements that aren't main content
      $('.advertisement, .ads, .social-share, .share-buttons, .comments, .comment-section').remove();
      $('.related-posts, .similar-articles, .sidebar-content, .widget').remove();
      $('.skip-link, .screen-reader-text, .sr-only').remove();
      
      // Try main element first
      let content = $('main').first();
      if (content.length > 0 && content.text().trim().length > 300) {
        extractedText = content.text().trim();
      } else {
        // Try article element
        content = $('article').first();
        if (content.length > 0 && content.text().trim().length > 300) {
          extractedText = content.text().trim();
        } else {
          // Try common content classes
          const contentClasses = ['.content', '.main-content', '.post-content', '.entry-content', '#content'];
          for (const className of contentClasses) {
            const elem = $(className).first();
            if (elem.length > 0 && elem.text().trim().length > 300) {
              extractedText = elem.text().trim();
              break;
            }
          }
          
          // Fallback to paragraphs (after removing UI elements)
          if (!extractedText) {
            const paragraphs = $('p').map((_: any, el: any) => $(el).text().trim()).get();
            const validParagraphs = paragraphs.filter((p: string) => p.length > 30);
            if (validParagraphs.length > 0) {
              extractedText = validParagraphs.join(' ');
            } else {
              extractedText = $('body').text().trim();
            }
          }
        }
      }
    }
    
    // Clean the text
    extractedText = extractedText
      .replace(/&[a-zA-Z0-9#]+;/g, ' ')
      .replace(/https?:\/\/[^\s]+/g, ' ')
      .replace(/[{}[\]<>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    
    // Update status and save deterministic data with extracted text
    await storage.updateAnalysisReport(jobId, {
      status: "analyzing_ai",
      deterministicData,
      extractedText,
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
    
    const llmData = await getAiAnalysis(textContent);
    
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