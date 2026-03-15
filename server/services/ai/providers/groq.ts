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
    model = 'llama-3.1-8b-instant', // Fast and reliable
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

  async generateCustomAnalysis(textContent: string, prompt: string, options?: { temperature?: number }): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('Groq API key not configured');
    }

    try {
      // Replace placeholders in the prompt with actual content
      const finalPrompt = prompt.replace('{{content}}', textContent);

      // Use JSON mode when the prompt asks for JSON output — prevents markdown fences
      const wantsJson = /return.*json|respond.*json|json.*format|output.*json/i.test(finalPrompt);

      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content: wantsJson
              ? "You are a helpful AI assistant that analyzes content. Respond with valid JSON only — no markdown, no code fences, no extra text."
              : "You are a helpful AI assistant that analyzes content. Provide a clear, concise response as requested."
          },
          {
            role: "user",
            content: finalPrompt
          }
        ],
        temperature: options?.temperature ?? this.temperature,
        max_tokens: 1000,
        ...(wantsJson ? { response_format: { type: "json_object" as const } } : {}),
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('No response received from Groq');
      }

      // Strip markdown code fences as a safety net (some models ignore response_format)
      const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
      return cleaned;
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`Groq custom analysis failed: ${error.message}`);
      }
      throw new Error('Groq custom analysis failed with unknown error');
    }
  }

  // Get available Groq models (updated with current production models - January 2025)
  static getAvailableModels() {
    return [
      // Production Models (Recommended)
      'llama-3.3-70b-versatile',   // Latest flagship model (128K context)
      'llama-3.1-8b-instant',      // Fast and reliable (128K context) - DEFAULT
      'gemma2-9b-it',              // Google's Gemma 2 (8K context)
      'llama-guard-3-8b',          // Content moderation
      
      // Preview/Experimental Models
      'meta-llama/llama-4-scout-17b-16e-instruct',    // Vision, tool use, JSON mode
      'meta-llama/llama-4-maverick-17b-128e-instruct', // Vision, tool use, JSON mode
      'qwen/qwen3-32b',            // Latest Qwen model
      
      // Legacy Models (Being deprecated)
      'llama3-70b-8192',           // Legacy (8K context) - use llama-3.3-70b-versatile instead
      'llama3-8b-8192',            // Legacy (8K context) - use llama-3.1-8b-instant instead
    ];
  }
}