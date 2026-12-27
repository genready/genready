import { AIProvider, AIAnalysisInput, AIAnalysisResult } from '../types';

const FENCE = '```';

/** The language word after an opening fence: a letter, then letters, digits, `_` or `-`. */
function languageWord(text: string): string {
  const isLetter = (c: string) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
  if (!isLetter(text[0] ?? '')) return '';
  let end = 1;
  while (end < text.length && (isLetter(text[end]) || /[0-9_-]/.test(text[end]))) end++;
  return text.slice(0, end);
}

function parses(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Most time for one answer, with all the attempts of the client together. Most
 * answers take a few seconds. The `timeout` of the clients of OpenAI, Anthropic
 * and Groq stops at the headers, so each request also gets a signal: it ends an
 * answer that stops in the middle. The one of Gemini covers the whole answer.
 */
export const AI_TIMEOUT_MS = 90_000;

/**
 * Removes the markdown code fence (```json ... ```) that some models put around
 * an answer, also when the request asked for JSON only. It acts only when the
 * whole answer is one block, with no language or `json`. Any other text comes
 * back unchanged: text before or after a fence, two blocks, and a block of code
 * in another language.
 *
 * No regular expression runs over the answer: the answer comes from a model and
 * can be long, and a pattern with nested white space can take seconds on it.
 * Each step below is linear.
 */
export function stripCodeFence(text: string): string {
  const answer = text.trim();
  if (!answer.startsWith(FENCE)) return text;

  let body = answer.slice(FENCE.length);
  const language = languageWord(body);
  if (language && language.toLowerCase() !== 'json') return text;
  body = body.slice(language.length);

  // JSON is the aim. This reads a fence inside a string value and a missing
  // closing fence, which the inner-text rule below does not.
  const closed = body.endsWith(FENCE);
  const inner = (closed ? body.slice(0, -FENCE.length) : body).trim();
  if (parses(inner)) return inner;

  // Not JSON: a closed block with no other fence inside. Else the text stays.
  return closed && !inner.includes(FENCE) ? inner : text;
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
