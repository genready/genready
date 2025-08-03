import { aiService, AIAnalysisResult } from './ai';

// Re-export the interface for backward compatibility
export interface LLMAnalysisResult extends AIAnalysisResult {}

/**
 * Get AI analysis using the configured AI provider
 * @param textContent The text content to analyze
 * @param url Optional URL being analyzed
 * @param metadata Optional metadata about the content
 */
export async function getAiAnalysis(
  textContent: string, 
  url?: string, 
  metadata?: Record<string, any>
): Promise<LLMAnalysisResult> {
  return aiService.analyzeContent(textContent, url, metadata);
}
