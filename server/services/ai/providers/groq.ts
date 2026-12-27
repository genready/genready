import Groq from 'groq-sdk';
import { AI_TIMEOUT_MS, BaseAIProvider, stripCodeFence } from './base';
import { AIAnalysisInput, AIAnalysisResult } from '../types';
import { noKeyError, toRequestError } from '../unavailable';

export class GroqProvider extends BaseAIProvider {
  name = 'Groq';
  private client: Groq;
  private model: string;
  private temperature: number;
  private maxTokens: number;
  private apiKey: string;

  constructor(
    apiKey?: string,
    model = 'openai/gpt-oss-20b', // Fast and reliable
    temperature = 0.3,
    maxTokens = 2000,
  ) {
    super();
    this.model = model;
    this.temperature = temperature;
    this.maxTokens = maxTokens;
    this.apiKey = (apiKey || process.env.GROQ_API_KEY || '').trim();

    this.client = new Groq({
      apiKey: this.apiKey || 'placeholder-key', // Use placeholder to avoid initialization error
      timeout: AI_TIMEOUT_MS,
    });
  }

  isConfigured(): boolean {
    return !!this.apiKey;
  }

  async analyzeContent(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    if (!this.isConfigured()) {
      throw noKeyError();
    }

    try {
      const prompt = this.generateAnalysisPrompt(input);

      const response = await this.client.chat.completions.create(
        {
          model: this.model,
          messages: [
            {
              role: 'system',
              content:
                'You are an expert SEO and content quality analyst. Analyze website content and provide structured assessments focusing on E-A-T signals, content clarity, and optimization opportunities. Always respond with valid JSON in the exact format requested.',
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          temperature: this.temperature,
          max_tokens: this.maxTokens,
          response_format: { type: 'json_object' },
        },
        { signal: AbortSignal.timeout(AI_TIMEOUT_MS) },
      );

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('No response received from Groq');
      }

      const result = JSON.parse(stripCodeFence(content));
      return this.validateResult(result);
    } catch (error) {
      throw toRequestError(this.name, this.apiKey, error);
    }
  }

  // Method to update model configuration
  updateConfig(model?: string, temperature?: number, maxTokens?: number) {
    if (model) this.model = model;
    if (temperature !== undefined) this.temperature = temperature;
    if (maxTokens !== undefined) this.maxTokens = maxTokens;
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

      // Use JSON mode when the prompt asks for JSON output — prevents markdown fences
      const wantsJson = /return.*json|respond.*json|json.*format|output.*json/i.test(finalPrompt);

      const response = await this.client.chat.completions.create(
        {
          model: this.model,
          messages: [
            {
              role: 'system',
              content: wantsJson
                ? 'You are a helpful AI assistant that analyzes content. Respond with valid JSON only — no markdown, no code fences, no extra text.'
                : 'You are a helpful AI assistant that analyzes content. Provide a clear, concise response as requested.',
            },
            {
              role: 'user',
              content: finalPrompt,
            },
          ],
          temperature: options?.temperature ?? this.temperature,
          max_tokens: 1000,
          ...(wantsJson ? { response_format: { type: 'json_object' as const } } : {}),
        },
        { signal: AbortSignal.timeout(AI_TIMEOUT_MS) },
      );

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('No response received from Groq');
      }

      // Some models ignore response_format and fence the JSON
      return stripCodeFence(content);
    } catch (error) {
      throw toRequestError(this.name, this.apiKey, error);
    }
  }

  // Get available Groq models (updated - July 2026, llama-3.1-8b-instant deprecated)
  static getAvailableModels() {
    return [
      // Production Models (Recommended)
      'openai/gpt-oss-20b', // Fast and reliable (128K context) - DEFAULT
      'gemma2-9b-it', // Google's Gemma 2 (8K context)
      'llama-guard-3-8b', // Content moderation

      // Preview/Experimental Models
      'openai/gpt-oss-120b', // Larger OpenAI OSS model
      'meta-llama/llama-4-scout-17b-16e-instruct', // Vision, tool use, JSON mode
      'meta-llama/llama-4-maverick-17b-128e-instruct', // Vision, tool use, JSON mode
      'qwen/qwen3-32b', // Latest Qwen model

      // Legacy Models (deprecated by Groq)
      'llama3-70b-8192', // Legacy (8K context)
    ];
  }
}
