import { AIProviderFactory } from './factory';
import { AIAnalysisInput, AIAnalysisResult, AIProvider, AIProviderConfig } from './types';
import { noKeyError } from './unavailable';
import { storage } from '../../storage';
import { isSelfHosted } from '../../selfHost/mode';

export class AIService {
  private factory: AIProviderFactory;
  private initialized: Promise<void> | null = null;

  constructor() {
    this.factory = AIProviderFactory.getInstance();

    // In a self-hosted copy the tables may not exist yet when this module
    // loads: server/index.ts starts it after the migration.
    if (!isSelfHosted()) this.initialized = this.initialize();
  }

  private async initialize(): Promise<void> {
    try {
      const setting = await storage.getAppSetting('ai_provider_config');
      if (setting) {
        const config = JSON.parse(setting.value) as AIProviderConfig;
        // A stored 'mock' does not exist outside tests, so auto-detection takes over.
        if (this.factory.getProvider(config.provider)) {
          this.factory.setConfig(config);
          console.log(`AI Service loaded persisted config: provider=${config.provider}`);
          return;
        }
      }
    } catch (error) {
      console.warn('Failed to load persisted AI provider config, using auto-detection:', error);
    }

    const configuredProvider = this.factory.autoConfigureBestProvider();
    console.log(
      `AI Service initialized with provider: ${configuredProvider ?? 'none (no key is set)'}`,
    );
  }

  async ensureInitialized(): Promise<void> {
    this.initialized ??= this.initialize();
    await this.initialized;
  }

  /**
   * The provider that answers: the one in `config`, else the current one, else
   * the first with a key. One without a key is skipped. Null when none has a key.
   * Does NOT mutate the singleton — safe for concurrent use.
   */
  private resolveProvider(config?: AIProviderConfig): AIProvider | null {
    const wanted = [
      config && this.factory.getProvider(config.provider),
      this.factory.getCurrentProvider(),
    ];
    return (
      wanted.find((provider) => provider?.isConfigured()) ?? this.factory.getBestAvailableProvider()
    );
  }

  /**
   * Analyze content using the specified (or default) AI provider.
   * Pass `config` to avoid mutating the shared singleton — safe for concurrent jobs.
   */
  async analyzeContent(
    textContent: string,
    url?: string,
    metadata?: Record<string, any>,
    config?: AIProviderConfig,
  ): Promise<AIAnalysisResult> {
    await this.ensureInitialized();
    const provider = this.resolveProvider(config);
    if (!provider) throw noKeyError();

    const input: AIAnalysisInput = {
      textContent,
      url,
      metadata,
    };

    try {
      const result = await provider.analyzeContent(input);
      return result;
    } catch (error) {
      console.error(`AI analysis failed with ${provider.name}:`, error);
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
  getProviderConfig(): AIProviderConfig | null {
    return this.factory.getConfig();
  }

  /**
   * Check if any AI provider is properly configured (excluding mock)
   */
  hasRealAIProvider(): boolean {
    const providers = this.factory.getAvailableProviders();
    return providers.some((p) => p.type !== 'mock' && p.configured);
  }

  /**
   * Get the name of the provider that answers a call with this config, or null when none has a key
   */
  getCurrentProviderName(config?: AIProviderConfig): string | null {
    return this.resolveProvider(config)?.name ?? null;
  }

  /**
   * Perform semantic analysis on content using a custom prompt.
   * Pass `config` to select a provider without mutating the shared singleton.
   */
  async performSemanticAnalysis(
    textContent: string,
    promptName: string = 'semantic_summary',
    options?: { temperature?: number },
    config?: AIProviderConfig,
  ): Promise<string> {
    await this.ensureInitialized();
    const provider = this.resolveProvider(config);
    if (!provider) throw noKeyError();

    const promptData = await storage.getAIPrompt(promptName);
    if (!promptData || !promptData.isActive) {
      throw new Error(`Prompt ${promptName} not found or inactive`);
    }

    try {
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
export * from './unavailable';

// Create and export a singleton instance
export const aiService = new AIService();
