import { AIProvider, AIAnalysisInput, AIAnalysisResult } from '../types';

/**
 * The whole answer is one fenced block. The language is `json` or none, the
 * block may be on one line, and the inner text holds no other fence.
 */
const FENCED_BLOCK = /^```(?:json(?![\w-])|(?![A-Za-z]))\s*((?:(?!```)[\s\S])*?)\s*```$/i;

/**
 * Removes the markdown code fence (```json ... ```) that some models put around
 * an answer, also when the request asked for JSON only. It acts only when the
 * whole answer is one such block. Any other text comes back unchanged: text
 * before or after a fence, two blocks, and a block of code in another language.
 */
export function stripCodeFence(text: string): string {
  const match = FENCED_BLOCK.exec(text.trim());
  return match ? match[1] : text;
}

export abstract class BaseAIProvider implements AIProvider {
  abstract name: string;

  abstract isConfigured(): boolean;
  abstract analyzeContent(input: AIAnalysisInput): Promise<AIAnalysisResult>;

  /**
   * Validate that the analysis result conforms to the expected structure
   */
  protected validateResult(result: any): AIAnalysisResult {
    // Ensure all required fields are present with proper defaults
    return {
      llm_inferred_site_type: result.llm_inferred_site_type || 'Unknown',
      llm_clarity_assessment: {
        score: Math.max(0, Math.min(10, result.llm_clarity_assessment?.score || 0)),
        explanation: result.llm_clarity_assessment?.explanation || 'No assessment available',
      },
      llm_helpful_content_assessment: {
        score: Math.max(0, Math.min(10, result.llm_helpful_content_assessment?.score || 0)),
        explanation:
          result.llm_helpful_content_assessment?.explanation || 'No assessment available',
      },
      content_optimization_suggestions: Array.isArray(result.content_optimization_suggestions)
        ? result.content_optimization_suggestions
        : [],
    };
  }

  /**
   * Generate a standardized prompt for content analysis
   */
  protected generateAnalysisPrompt(input: AIAnalysisInput): string {
    return `Analyze the following website content and provide a comprehensive assessment in JSON format.

Website URL: ${input.url || 'Not provided'}

Content to analyze:
${input.textContent}

Please provide your analysis in this exact JSON structure:
{
  "llm_inferred_site_type": "Category of the website (e.g., E-commerce, Blog, Business/Professional Services, etc.)",
  "llm_clarity_assessment": {
    "score": number between 0-10,
    "explanation": "Brief explanation of content clarity"
  },
  "llm_helpful_content_assessment": {
    "score": number between 0-10,
    "explanation": "Brief explanation of content helpfulness"
  },
  "content_optimization_suggestions": ["suggestion 1", "suggestion 2", "suggestion 3"]
}

Focus on:
- Content clarity and structure
- User value and helpfulness
- Technical content quality
- Opportunities for improvement`;
  }

  /**
   * Generate a custom analysis using a user-provided prompt
   * Subclasses must implement this to handle custom prompts
   */
  abstract generateCustomAnalysis(
    textContent: string,
    prompt: string,
    options?: { temperature?: number },
  ): Promise<string>;
}
