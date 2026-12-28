import { GoogleGenAI, type GenerateContentParameters } from '@google/genai';
import { AI_TIMEOUT_MS, BaseAIProvider, stripCodeFence } from './base';
import { withRetries } from './geminiRetry';
import { AIAnalysisInput, AIAnalysisResult } from '../types';
import { noKeyError, toRequestError } from '../unavailable';

/**
 * `GEMINI_MODEL` overrides it. A flash-lite model, because the free plan gives
 * the bigger models only a few requests per day.
 */
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
}

export class GeminiProvider extends BaseAIProvider {
  name = 'Google Gemini';
  private client: GoogleGenAI;
  private model: string;
  private temperature: number;
  private apiKey: string;

  constructor(apiKey?: string, model = geminiModel(), temperature = 0.3) {
    super();
    this.model = model;
    this.temperature = temperature;
    this.apiKey = (apiKey || process.env.GEMINI_API_KEY || '').trim();

    this.client = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: { timeout: AI_TIMEOUT_MS },
    });
  }

  isConfigured(): boolean {
    return !!this.apiKey;
  }

  private generate(request: GenerateContentParameters) {
    return withRetries(({ timeout, abortSignal }) =>
      this.client.models.generateContent({
        ...request,
        config: { ...request.config, httpOptions: { timeout }, abortSignal },
      }),
    );
  }

  async analyzeContent(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    if (!this.isConfigured()) {
      throw noKeyError();
    }

    try {
      const prompt = this.generateAnalysisPrompt(input);

      const response = await this.generate({
        model: this.model,
        config: {
          systemInstruction:
            'You are an expert SEO and content quality analyst. Analyze website content and provide structured assessments focusing on content clarity, helpfulness, and optimization opportunities. Always respond with valid JSON in the exact format requested.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'object',
            properties: {
              llm_inferred_site_type: { type: 'string' },
              llm_clarity_assessment: {
                type: 'object',
                properties: {
                  score: { type: 'number' },
                  explanation: { type: 'string' },
                },
                required: ['score', 'explanation'],
              },
              llm_helpful_content_assessment: {
                type: 'object',
                properties: {
                  score: { type: 'number' },
                  explanation: { type: 'string' },
                },
                required: ['score', 'explanation'],
              },
              content_optimization_suggestions: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: [
              'llm_inferred_site_type',
              'llm_clarity_assessment',
              'llm_helpful_content_assessment',
              'content_optimization_suggestions',
            ],
          },
          temperature: this.temperature,
        },
        contents: prompt,
      });

      const content = response.text;
      if (!content) {
        throw new Error('No response received from Gemini');
      }

      const result = JSON.parse(stripCodeFence(content));
      return this.validateResult(result);
    } catch (error) {
      throw toRequestError(this.name, this.apiKey, error);
    }
  }

  // Method to update model configuration
  updateConfig(model?: string, temperature?: number) {
    if (model) this.model = model;
    if (temperature !== undefined) this.temperature = temperature;
  }

  async generateCustomAnalysis(
    textContent: string,
    prompt: string,
    options?: { temperature?: number },
  ): Promise<string> {
    if (!this.isConfigured()) {
      throw noKeyError();
    }

    try {
      // Replace placeholders in the prompt with actual content
      const finalPrompt = prompt.replace('{{content}}', () => textContent);

      const response = await this.generate({
        model: this.model,
        config: {
          systemInstruction:
            'You are a helpful AI assistant that analyzes content. Provide a clear, concise response as requested.',
          temperature: options?.temperature ?? this.temperature,
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: finalPrompt }],
          },
        ],
      });

      const text = response.text;
      if (!text) {
        throw new Error('No response received from Gemini');
      }

      return stripCodeFence(text);
    } catch (error) {
      throw toRequestError(this.name, this.apiKey, error);
    }
  }
}
