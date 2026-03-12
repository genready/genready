import { AIProviderFactory } from './factory';
import { AIAnalysisInput, AIAnalysisResult, AIProviderConfig, AIProviderType } from './types';
import { storage } from '../../storage';

export class AIService {
  private factory: AIProviderFactory;
  private initialized: Promise<void>;

  constructor() {
    this.factory = AIProviderFactory.getInstance();
    
    this.initialized = this.initialize();
  }

  private async initialize(): Promise<void> {
    try {
      const setting = await storage.getAppSetting("ai_provider_config");
      if (setting) {
        const config = JSON.parse(setting.value) as AIProviderConfig;
        if (config.provider && ['openai', 'anthropic', 'gemini', 'groq', 'mock'].includes(config.provider)) {
          this.factory.setConfig(config);
          console.log(`AI Service loaded persisted config: provider=${config.provider}`);
          return;
        }
      }
    } catch (error) {
      console.warn("Failed to load persisted AI provider config, using auto-detection:", error);
    }
    
    const configuredProvider = this.factory.autoConfigureBestProvider();
    console.log(`AI Service initialized with provider: ${configuredProvider}`);
  }

  async ensureInitialized(): Promise<void> {
    await this.initialized;
  }

  /**
   * Analyze content using the currently configured AI provider
   */
  async analyzeContent(textContent: string, url?: string, metadata?: Record<string, any>): Promise<AIAnalysisResult> {
    await this.ensureInitialized();
    const provider = this.factory.getCurrentProvider();
    
    if (!provider.isConfigured()) {
      console.warn(`Provider ${provider.name} is not configured, checking for alternatives...`);
      const bestProvider = this.factory.getBestAvailableProvider();
      if (bestProvider !== provider) {
        const providerType = this.getProviderTypeFromInstance(bestProvider);
        this.factory.setConfig({ provider: providerType });
      }
    }

    const input: AIAnalysisInput = {
      textContent,
      url,
      metadata
    };

    try {
      const result = await provider.analyzeContent(input);
      return result;
    } catch (error) {
      console.error(`AI analysis failed with ${provider.name}:`, error);
      
      // If the current provider fails and it's not the mock provider, fallback to mock
      if (this.factory.getConfig().provider !== 'mock') {
        this.factory.setConfig({ provider: 'mock' });
        return this.factory.getCurrentProvider().analyzeContent(input);
      }
      
      throw error;
    }
  }

  /**
   * Get available AI providers and their status
   */
  getAvailableProviders() {
    return this.factory.getAvailableProviders();
  }

  /**
   * Set AI provider configuration
   */
  setProviderConfig(config: AIProviderConfig): void {
    this.factory.setConfig(config);
  }

  /**
   * Get current AI provider configuration
   */
  getProviderConfig(): AIProviderConfig {
    return this.factory.getConfig();
  }

  /**
   * Check if any AI provider is properly configured (excluding mock)
   */
  hasRealAIProvider(): boolean {
    const providers = this.factory.getAvailableProviders();
    return providers.some(p => p.type !== 'mock' && p.configured);
  }

  /**
   * Get the name of the currently active provider
   */
  getCurrentProviderName(): string {
    return this.factory.getCurrentProvider().name;
  }

  private getProviderTypeFromInstance(provider: any): AIProviderType {
    const providers = this.factory.getAvailableProviders();
    const found = providers.find(p => 
      this.factory.getProvider(p.type) === provider
    );
    return found?.type || 'mock';
  }

  /**
   * Perform semantic analysis on content using a custom prompt
   */
  async performSemanticAnalysis(textContent: string, promptName: string = 'semantic_summary', options?: { temperature?: number }): Promise<string> {
    await this.ensureInitialized();
    const promptData = await storage.getAIPrompt(promptName);
    if (!promptData || !promptData.isActive) {
      throw new Error(`Prompt ${promptName} not found or inactive`);
    }

    const provider = this.factory.getCurrentProvider();
    
    if (!provider.isConfigured()) {
      console.warn(`Provider ${provider.name} is not configured, checking for alternatives...`);
      const bestProvider = this.factory.getBestAvailableProvider();
      if (bestProvider !== provider) {
        const providerType = this.getProviderTypeFromInstance(bestProvider);
        this.factory.setConfig({ provider: providerType });
      }
    }

    try {
      // Call the provider with the custom prompt
      const result = await provider.generateCustomAnalysis(textContent, promptData.prompt, options);
      return result;
    } catch (error) {
      console.error(`Semantic analysis failed with ${provider.name}:`, error);
      throw error;
    }
  }

  /**
   * Get all available AI prompts
   */
  async getAIPrompts() {
    return await storage.getAIPrompts();
  }

  /**
   * Update an AI prompt
   */
  async updateAIPrompt(id: string, updates: any) {
    return await storage.updateAIPrompt(id, updates);
  }

  /**
   * Create a new AI prompt
   */
  async createAIPrompt(prompt: any) {
    return await storage.createAIPrompt(prompt);
  }

  /**
   * Delete an AI prompt
   */
  async deleteAIPrompt(id: string) {
    return await storage.deleteAIPrompt(id);
  }
}

// Export types for use in other parts of the application
export * from './types';

// Create and export a singleton instance
export const aiService = new AIService();