import Anthropic from '@anthropic-ai/sdk';
import { AI_TIMEOUT_MS, BaseAIProvider, stripCodeFence } from './base';
import { AIAnalysisInput, AIAnalysisResult } from '../types';
import { noKeyError, toRequestError } from '../unavailable';

const DEFAULT_MODEL = 'claude-haiku-5-5';

/**
 * Sent with each request. Without it these models think first, and thinking
 * counts toward `max_tokens`, which is small here. Not every Claude model
 * accepts it: the model lists of the admin screens offer only those that do.
 * Newer models also refuse `temperature`, `top_p` and `top_k`, so none is sent.
 */
const THINKING = { type: 'disabled' } as const;

function readText(response: Anthropic.Message): string {
  // The type of the installed SDK does not know this value yet.
  if ((response.stop_reason as string) === 'refusal') {
    throw new Error('The model refused the request');
  }
  const block = response.content.find((b): b is Anthropic.TextBlock => b.type === 'text');
  if (!block) throw new Error('No text in the answer from Anthropic');
  return block.text;
}

export class AnthropicProvider extends BaseAIProvider {
  name = 'Anthropic Claude';
  private client: Anthropic;
  private model: string;
  private maxTokens: number;
  private apiKey: string;

  constructor(apiKey?: string, model = DEFAULT_MODEL, maxTokens = 2000) {
    super();
    this.model = model;
    this.maxTokens = maxTokens;

    this.apiKey = (apiKey || process.env.ANTHROPIC_API_KEY || '').trim();
    this.client = new Anthropic({
      apiKey: this.apiKey || null,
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

      const response = await this.client.messages.create(
        {
          model: this.model,
          max_tokens: this.maxTokens,
          thinking: THINKING,
          system:
            'You are an expert SEO and content quality analyst. Analyze website content and provide structured assessments focusing on E-A-T signals, content clarity, and optimization opportunities. Always respond with valid JSON in the exact format requested.',
          messages: [
            {
              role: 'user',
              content: prompt,
            },
          ],
        },
        { signal: AbortSignal.timeout(AI_TIMEOUT_MS) },
      );

      const result = JSON.parse(stripCodeFence(readText(response)));
      return this.validateResult(result);
    } catch (error) {
      throw toRequestError(this.name, this.apiKey, error);
    }
  }

  // Method to update model configuration
  updateConfig(model?: string, maxTokens?: number) {
    if (model) this.model = model;
    if (maxTokens !== undefined) this.maxTokens = maxTokens;
  }

  async generateCustomAnalysis(textContent: string, prompt: string): Promise<string> {
    if (!this.isConfigured()) {
      throw noKeyError();
    }

    try {
      // Replace placeholders in the prompt with actual content
      const finalPrompt = prompt.replace('{{content}}', () => textContent);

      const response = await this.client.messages.create(
        {
          model: this.model,
          max_tokens: 500, // Use less tokens for simple summaries
          thinking: THINKING,
          system:
            'You are a helpful AI assistant that analyzes content. Provide a clear, concise response as requested.',
          messages: [
            {
              role: 'user',
              content: finalPrompt,
            },
          ],
        },
        { signal: AbortSignal.timeout(AI_TIMEOUT_MS) },
      );

      return stripCodeFence(readText(response));
    } catch (error) {
      throw toRequestError(this.name, this.apiKey, error);
    }
  }
}
