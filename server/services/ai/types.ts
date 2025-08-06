// Base interfaces for AI analysis
export interface AIAnalysisInput {
  textContent: string;
  url?: string;
  metadata?: Record<string, any>;
}

export interface AIAnalysisResult {
  llm_inferred_site_type: string;
  llm_clarity_assessment: {
    score: number;
    explanation: string;
  };
  llm_eeat_assessment: {
    expertise_score: number;
    experience_score: number;
    authoritativeness_score: number;
    trustworthiness_score: number;
    overall_score: number;
    explanation: string;
  };
  llm_helpful_content_assessment: {
    score: number;
    explanation: string;
  };
  content_optimization_suggestions: string[];
}

export interface AIProvider {
  name: string;
  isConfigured(): boolean;
  analyzeContent(input: AIAnalysisInput): Promise<AIAnalysisResult>;
  generateCustomAnalysis(textContent: string, prompt: string): Promise<string>;
}

export type AIProviderType = 'openai' | 'anthropic' | 'gemini' | 'groq' | 'mock';

export interface AIProviderConfig {
  provider: AIProviderType;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  customPrompt?: string;
}