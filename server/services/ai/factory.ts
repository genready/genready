import { AIProvider, AIProviderType, AIProviderConfig } from './types';
import { MockAIProvider } from './providers/mock';
import { OpenAIProvider } from './providers/openai';
import { AnthropicProvider } from './providers/anthropic';
import { GeminiProvider } from './providers/gemini';
import { GroqProvider } from './providers/groq';

export class AIProviderFactory {
  private static instance: AIProviderFactory;
  private providers: Map<AIProviderType, AIProvider> = new Map();
  /** Null until a provider is chosen, and when no provider has a key. */
  private currentConfig: AIProviderConfig | null = null;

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
    // The mock invents text, so it exists only in tests, and only by name.
    if (process.env.NODE_ENV === 'test') {
      this.providers.set('mock', new MockAIProvider());
    }
    this.providers.set('openai', new OpenAIProvider());
    this.providers.set('anthropic', new AnthropicProvider());
    this.providers.set('gemini', new GeminiProvider());
    this.providers.set('groq', new GroqProvider());
  }

  /**
   * Get the provider that is set, or null. It can be one without a key.
   */
  getCurrentProvider(): AIProvider | null {
    return (this.currentConfig && this.providers.get(this.currentConfig.provider)) ?? null;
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
      configured: provider.isConfigured(),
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
  getConfig(): AIProviderConfig | null {
    return this.currentConfig && { ...this.currentConfig };
  }

  /**
   * Get the first provider that has a key, or null when none has one
   */
  getBestAvailableProvider(): AIProvider | null {
    const priorityOrder: AIProviderType[] = ['groq', 'openai', 'anthropic', 'gemini'];

    for (const providerType of priorityOrder) {
      const provider = this.providers.get(providerType);
      if (provider && provider.isConfigured()) {
        return provider;
      }
    }

    return null;
  }

  /**
   * Auto-configure to use the best available provider. Returns null when no provider has a key.
   */
  autoConfigureBestProvider(): AIProviderType | null {
    const bestProvider = this.getBestAvailableProvider();
    const providerType =
      Array.from(this.providers.entries()).find(([, provider]) => provider === bestProvider)?.[0] ??
      null;

    if (providerType) this.setConfig({ provider: providerType });
    return providerType;
  }
}
