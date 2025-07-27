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