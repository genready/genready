import Groq from 'groq-sdk';
import { BaseAIProvider } from './base';
import { AIAnalysisInput, AIAnalysisResult } from '../types';

export class GroqProvider extends BaseAIProvider {
  name = 'Groq';
  private client: Groq;
  private model: string;
  private temperature: number;
  private maxTokens: number;
  private apiKey: string;

  constructor(
    apiKey?: string,
    model = 'llama-3.1-70b-versatile', // Good balance of speed and quality
    temperature = 0.3,
    maxTokens = 2000
  ) {
    super();
    this.model = model;
    this.temperature = temperature;
    this.maxTokens = maxTokens;
    this.apiKey = apiKey || process.env.GROQ_API_KEY || '';
    
    this.client = new Groq({
      apiKey: this.apiKey || 'placeholder-key' // Use placeholder to avoid initialization error
    });
  }

  isConfigured(): boolean {
    return !!this.apiKey;
  }

  async analyzeContent(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    if (!this.isConfigured()) {
      throw new Error('Groq API key not configured');
    }

    try {
      const prompt = this.generateAnalysisPrompt(input);

      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: "You are an expert SEO and content quality analyst. Analyze website content and provide structured assessments focusing on E-A-T signals, content clarity, and optimization opportunities. Always respond with valid JSON in the exact format requested."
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
        throw new Error('No response received from Groq');
      }

      const result = JSON.parse(content);
      return this.validateResult(result);
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`Groq analysis failed: ${error.message}`);
      }
      throw new Error('Groq analysis failed with unknown error');
    }
  }

  // Method to update model configuration
  updateConfig(model?: string, temperature?: number, maxTokens?: number) {
    if (model) this.model = model;
    if (temperature !== undefined) this.temperature = temperature;
    if (maxTokens !== undefined) this.maxTokens = maxTokens;
  }

  // Get available Groq models
  static getAvailableModels() {
    return [
      'llama-3.1-70b-versatile',  // Recommended for general use
      'llama-3.1-8b-instant',     // Fastest
      'llama-3.2-90b-text-preview', // Most capable
      'llama-3.2-11b-text-preview',
      'llama-3.2-3b-preview',
      'llama-3.2-1b-preview',
      'mixtral-8x7b-32768',       // Good for longer contexts
      'gemma-7b-it',              // Alternative option
      'gemma2-9b-it'              // Updated Gemma model
    ];
  }
}