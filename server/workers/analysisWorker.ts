import { storage } from "../storage";
import { performDeterministicAnalysis } from "../services/analysisService";
import { getAiAnalysis } from "../services/llmService";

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
    
    // Update status and save deterministic data
    await storage.updateAnalysisReport(jobId, {
      status: "analyzing_ai",
      deterministicData,
    });
    
    // Stage 2: AI Analysis
    console.log(`Performing AI analysis for ${report.url}`);
    
    // Extract text content for AI analysis
    const response = await fetch(report.url);
    const html = await response.text();
    
    // Simple text extraction - in production you'd use a more sophisticated method
    const textContent = html.replace(/<[^>]*>/g, ' ')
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
  // Calculate weighted scores based on deterministic and AI analysis
  const technicalScore = calculateTechnicalScore(deterministicData);
  const contentScore = llmData.llm_helpful_content_assessment.score;
  const eeatScore = llmData.llm_eeat_assessment.overall_score;
  
  const overallScore = (technicalScore * 0.4) + (contentScore * 0.3) + (eeatScore * 0.3);
  
  return {
    overall_score: Math.round(overallScore * 10) / 10,
    technical_score: Math.round(technicalScore * 10) / 10,
    content_score: Math.round(contentScore * 10) / 10,
    eeat_score: Math.round(eeatScore * 10) / 10,
  };
}

function calculateTechnicalScore(data: any): number {
  let score = 0;
  let maxScore = 0;
  
  // HTTPS (20 points)
  maxScore += 20;
  if (data.technical_trust_signals.https_enabled) score += 20;
  
  // Meta tags (15 points)
  maxScore += 15;
  if (data.technical_trust_signals.meta_description_present) score += 7.5;
  if (data.technical_trust_signals.title_tag_present) score += 7.5;
  
  // Schema markup (25 points)
  maxScore += 25;
  if (data.schema_analysis.structured_data_present) {
    score += Math.min(25, data.schema_analysis.schema_types_found.length * 5);
  }
  
  // Heading structure (20 points)
  maxScore += 20;
  if (data.structural_analysis.heading_structure.proper_hierarchy) score += 10;
  if (data.structural_analysis.heading_structure.h1_count === 1) score += 10;
  
  // Alt text coverage (10 points)
  maxScore += 10;
  score += (data.structural_analysis.multimedia_analysis.alt_text_coverage / 100) * 10;
  
  // Robots.txt and sitemap (10 points)
  maxScore += 10;
  if (data.robots_txt_analysis.accessible) score += 5;
  if (data.sitemap_analysis.xml_sitemap_found) score += 5;
  
  return (score / maxScore) * 10; // Scale to 0-10
}
