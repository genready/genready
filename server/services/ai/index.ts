import { AIProviderFactory } from './factory';
import { AIAnalysisInput, AIAnalysisResult, AIProviderConfig, AIProviderType } from './types';

export class AIService {
  private factory: AIProviderFactory;

  constructor() {
    this.factory = AIProviderFactory.getInstance();
    
    // Auto-configure the best available provider on startup
    const configuredProvider = this.factory.autoConfigureBestProvider();
    console.log(`AI Service initialized with provider: ${configuredProvider}`);
  }

  /**
   * Analyze content using the currently configured AI provider
   */
  async analyzeContent(textContent: string, url?: string, metadata?: Record<string, any>): Promise<AIAnalysisResult> {
    const provider = this.factory.getCurrentProvider();
    
    if (!provider.isConfigured()) {
      console.warn(`Provider ${provider.name} is not configured, checking for alternatives...`);
      const bestProvider = this.factory.getBestAvailableProvider();
      if (bestProvider !== provider) {
        console.log(`Switching to ${bestProvider.name} for this analysis`);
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
      console.log(`Starting AI analysis with ${provider.name}...`);
      const result = await provider.analyzeContent(input);
      console.log(`AI analysis completed successfully with ${provider.name}`);
      return result;
    } catch (error) {
      console.error(`AI analysis failed with ${provider.name}:`, error);
      
      // If the current provider fails and it's not the mock provider, fallback to mock
      if (this.factory.getConfig().provider !== 'mock') {
        console.log('Falling back to mock provider...');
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
    console.log(`AI provider configuration updated: ${config.provider}`);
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
}

// Export types for use in other parts of the application
export * from './types';

// Create and export a singleton instance
export const aiService = new AIService();