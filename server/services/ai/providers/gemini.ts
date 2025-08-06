import { GoogleGenAI } from '@google/genai';
import { BaseAIProvider } from './base';
import { AIAnalysisInput, AIAnalysisResult } from '../types';

// DON'T DELETE THIS COMMENT
// Follow these instructions when using this blueprint:
// - Note that the newest Gemini model series is "gemini-2.5-flash" or gemini-2.5-pro"
//   - do not change this unless explicitly requested by the user

export class GeminiProvider extends BaseAIProvider {
  name = 'Google Gemini';
  private client: GoogleGenAI;
  private model: string;
  private temperature: number;
  private apiKey: string;

  constructor(
    apiKey?: string,
    model = 'gemini-2.5-pro',
    temperature = 0.3
  ) {
    super();
    this.model = model;
    this.temperature = temperature;
    this.apiKey = apiKey || process.env.GEMINI_API_KEY || "";
    
    this.client = new GoogleGenAI({
      apiKey: this.apiKey
    });
  }

  isConfigured(): boolean {
    return !!this.apiKey;
  }

  async analyzeContent(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    if (!this.isConfigured()) {
      throw new Error('Gemini API key not configured');
    }

    try {
      const prompt = this.generateAnalysisPrompt(input);

      const response = await this.client.models.generateContent({
        model: this.model,
        config: {
          systemInstruction: "You are an expert SEO and content quality analyst. Analyze website content and provide structured assessments focusing on E-A-T signals, content clarity, and optimization opportunities. Always respond with valid JSON in the exact format requested.",
          responseMimeType: "application/json",
          responseSchema: {
            type: "object",
            properties: {
              llm_inferred_site_type: { type: "string" },
              llm_clarity_assessment: {
                type: "object",
                properties: {
                  score: { type: "number" },
                  explanation: { type: "string" }
                },
                required: ["score", "explanation"]
              },
              llm_eeat_assessment: {
                type: "object",
                properties: {
                  expertise_score: { type: "number" },
                  experience_score: { type: "number" },
                  authoritativeness_score: { type: "number" },
                  trustworthiness_score: { type: "number" },
                  overall_score: { type: "number" },
                  explanation: { type: "string" }
                },
                required: ["expertise_score", "experience_score", "authoritativeness_score", "trustworthiness_score", "overall_score", "explanation"]
              },
              llm_helpful_content_assessment: {
                type: "object",
                properties: {
                  score: { type: "number" },
                  explanation: { type: "string" }
                },
                required: ["score", "explanation"]
              },
              content_optimization_suggestions: {
                type: "array",
                items: { type: "string" }
              }
            },
            required: ["llm_inferred_site_type", "llm_clarity_assessment", "llm_eeat_assessment", "llm_helpful_content_assessment", "content_optimization_suggestions"]
          },
          temperature: this.temperature
        },
        contents: prompt
      });

      const content = response.text;
      if (!content) {
        throw new Error('No response received from Gemini');
      }

      const result = JSON.parse(content);
      return this.validateResult(result);
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`Gemini analysis failed: ${error.message}`);
      }
      throw new Error('Gemini analysis failed with unknown error');
    }
  }

  // Method to update model configuration
  updateConfig(model?: string, temperature?: number) {
    if (model) this.model = model;
    if (temperature !== undefined) this.temperature = temperature;
  }

  async generateCustomAnalysis(textContent: string, prompt: string): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('Gemini API key not configured');
    }

    try {
      // Replace placeholders in the prompt with actual content
      const finalPrompt = prompt.replace('{{content}}', textContent);

      const response = await this.client.models.generateContent({
        model: this.model,
        config: {
          systemInstruction: "You are a helpful AI assistant that analyzes content. Provide a clear, concise response as requested.",
        },
        contents: [
          {
            role: "user",
            parts: [{ text: finalPrompt }]
          }
        ]
      });

      const text = response.text;
      if (!text) {
        throw new Error('No response received from Gemini');
      }

      return text;
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`Gemini custom analysis failed: ${error.message}`);
      }
      throw new Error('Gemini custom analysis failed with unknown error');
    }
  }
}