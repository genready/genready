import OpenAI from 'openai';
import { BaseAIProvider } from './base';
import { AIAnalysisInput, AIAnalysisResult } from '../types';

export class OpenAIProvider extends BaseAIProvider {
  name = 'OpenAI GPT';
  private client: OpenAI;
  private model: string;
  private temperature: number;
  private maxTokens: number;

  constructor(
    apiKey?: string, 
    model = 'gpt-4o', // the newest OpenAI model is "gpt-4o" which was released May 13, 2024. do not change this unless explicitly requested by the user
    temperature = 0.3,
    maxTokens = 2000
  ) {
    super();
    this.model = model;
    this.temperature = temperature;
    this.maxTokens = maxTokens;
    
    const finalApiKey = apiKey || process.env.OPENAI_API_KEY || '';
    this.client = new OpenAI({
      apiKey: finalApiKey || 'placeholder-key' // Use placeholder to avoid initialization error
    });
  }

  isConfigured(): boolean {
    return !!(process.env.OPENAI_API_KEY || this.client.apiKey);
  }

  async analyzeContent(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    if (!this.isConfigured()) {
      throw new Error('OpenAI API key not configured');
    }

    try {
      const prompt = this.generateAnalysisPrompt(input);

      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: "You are an expert SEO and content quality analyst. Analyze website content and provide structured assessments focusing on E-A-T signals, content clarity, and optimization opportunities. Always respond with valid JSON."
          },
          {
            role: "user",
            content: prompt
          }
        ],
        temperature: this.temperature,
        max_tokens: this.maxTokens,
        response_format: { type: "json_object" }
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('No response received from OpenAI');
      }

      const result = JSON.parse(content);
      return this.validateResult(result);
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`OpenAI analysis failed: ${error.message}`);
      }
      throw new Error('OpenAI analysis failed with unknown error');
    }
  }

  // Method to update model configuration
  updateConfig(model?: string, temperature?: number, maxTokens?: number) {
    if (model) this.model = model;
    if (temperature !== undefined) this.temperature = temperature;
    if (maxTokens !== undefined) this.maxTokens = maxTokens;
  }

  async generateCustomAnalysis(textContent: string, prompt: string, options?: { temperature?: number }): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('OpenAI API key not configured');
    }

    try {
      // Replace placeholders in the prompt with actual content
      const finalPrompt = prompt.replace('{{content}}', textContent);

      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: "You are a helpful AI assistant that analyzes content. Provide a clear, concise response as requested."
          },
          {
            role: "user",
            content: finalPrompt
          }
        ],
        temperature: options?.temperature ?? this.temperature,
        max_tokens: 500 // Use less tokens for simple summaries
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('No response received from OpenAI');
      }

      return content;
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`OpenAI custom analysis failed: ${error.message}`);
      }
      throw new Error('OpenAI custom analysis failed with unknown error');
    }
  }
}