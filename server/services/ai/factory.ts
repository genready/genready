import { AIProvider, AIProviderType, AIProviderConfig } from './types';
import { MockAIProvider } from './providers/mock';
import { OpenAIProvider } from './providers/openai';
import { AnthropicProvider } from './providers/anthropic';
import { GeminiProvider } from './providers/gemini';
import { GroqProvider } from './providers/groq';

export class AIProviderFactory {
  private static instance: AIProviderFactory;
  private providers: Map<AIProviderType, AIProvider> = new Map();
  private currentConfig: AIProviderConfig = {
    provider: 'mock' // Default to mock provider
  };

  private constructor() {
    this.initializeProviders();
  }

  static getInstance(): AIProviderFactory {
    if (!AIProviderFactory.instance) {
      AIProviderFactory.instance = new AIProviderFactory();
    }
    return AIProviderFactory.instance;
  }

  private initializeProviders(): void {
    // Initialize all providers
    this.providers.set('mock', new MockAIProvider());
    this.providers.set('openai', new OpenAIProvider());
    this.providers.set('anthropic', new AnthropicProvider());
    this.providers.set('gemini', new GeminiProvider());
    this.providers.set('groq', new GroqProvider());
  }

  /**
   * Get the currently configured AI provider
   */
  getCurrentProvider(): AIProvider {
    const provider = this.providers.get(this.currentConfig.provider);
    if (!provider) {
      console.warn(`Provider ${this.currentConfig.provider} not found, falling back to mock`);
      return this.providers.get('mock')!;
    }
    return provider;
  }

  /**
   * Get a specific provider by type
   */
  getProvider(type: AIProviderType): AIProvider | undefined {
    return this.providers.get(type);
  }

  /**
   * Get all available providers with their configuration status
   */
  getAvailableProviders(): Array<{ type: AIProviderType; name: string; configured: boolean }> {
    return Array.from(this.providers.entries()).map(([type, provider]) => ({
      type,
      name: provider.name,
      configured: provider.isConfigured()
    }));
  }

  /**
   * Set the active provider configuration
   */
  setConfig(config: AIProviderConfig): void {
    const provider = this.providers.get(config.provider);
    if (!provider) {
      throw new Error(`Unknown provider: ${config.provider}`);
    }

    // Update provider-specific configurations
    if (config.provider === 'openai' && provider instanceof OpenAIProvider) {
      provider.updateConfig(config.model, config.temperature, config.maxTokens);
    } else if (config.provider === 'anthropic' && provider instanceof AnthropicProvider) {
      provider.updateConfig(config.model, config.maxTokens);
    } else if (config.provider === 'gemini' && provider instanceof GeminiProvider) {
      provider.updateConfig(config.model, config.temperature);
    } else if (config.provider === 'groq' && provider instanceof GroqProvider) {
      provider.updateConfig(config.model, config.temperature, config.maxTokens);
    }

    this.currentConfig = config;
  }

  /**
   * Get current configuration
   */
  getConfig(): AIProviderConfig {
    return { ...this.currentConfig };
  }

  /**
   * Get the best available provider (first configured provider, fallback to mock)
   */
  getBestAvailableProvider(): AIProvider {
    // Priority order: OpenAI, Anthropic, Groq, Gemini, Mock
    const priorityOrder: AIProviderType[] = ['openai', 'anthropic', 'groq', 'gemini', 'mock'];
    
    for (const providerType of priorityOrder) {
      const provider = this.providers.get(providerType);
      if (provider && provider.isConfigured()) {
        return provider;
      }
    }

    // Fallback to mock (always configured)
    return this.providers.get('mock')!;
  }

  /**
   * Auto-configure to use the best available provider
   */
  autoConfigureBestProvider(): AIProviderType {
    const bestProvider = this.getBestAvailableProvider();
    const providerType = Array.from(this.providers.entries())
      .find(([, provider]) => provider === bestProvider)?.[0] || 'mock';
    
    this.setConfig({ provider: providerType });
    return providerType;
  }
}