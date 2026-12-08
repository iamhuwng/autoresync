// @ts-nocheck
import type { Chunk } from '../../types/document.types';
import type { Result } from '../../types/result.types';
import type {
  IAIService,
  AIParseResult,
  ProviderStatus,
  AIStructuredGenerationOptions,
  WritingSuggestionBatchRequest,
  WritingSuggestionBatchResponse,
} from './ai.service';
import { geminiProvider } from './gemini.provider';
import { groqProvider } from './groq.provider';

/**
 * Provider selection strategy
 */
type ProviderStrategy = 'gemini-first' | 'groq-first' | 'gemini-only' | 'groq-only';

/**
 * Router configuration
 */
interface RouterConfig {
  strategy: ProviderStrategy;
  enableFallback: boolean;
  retryAttempts: number;
  retryDelay: number; // ms
}

/**
 * AI Router Service
 * Routes requests to available providers with automatic fallback
 */
class AIRouterService implements IAIService {
  private config: RouterConfig = {
    strategy: 'gemini-first',
    enableFallback: true,
    retryAttempts: 1,  // Reduced from 2 to minimize RPM usage (each retry = additional API request)
    retryDelay: 500,   // Reduced from 1000ms since we only retry once
  };

  private providers = {
    gemini: geminiProvider,
    groq: groqProvider,
  };

  /**
   * Parse passages only (2-call split parsing - Call 1)
   */
  async parsePassagesOnly(text: string): Promise<Result<{ passages: AIParseResult['passages']; confidence: number; }>> {
    const providerOrder = this.getProviderOrder();

    for (const providerName of providerOrder) {
      const provider = this.providers[providerName];
      const result = await provider.parsePassagesOnly(text);

      if (result.success) {
        console.log(`✅ Passages parsed with ${providerName}`);
        return {
          ...result,
          data: {
            ...result.data,
            provider: providerName,
          },
        };
      }

      console.error(`❌ ${providerName} passages parsing failed: ${result.error}`);

      if (!this.config.enableFallback) {
        return result;
      }
    }

    return {
      success: false,
      error: 'All AI providers failed to parse passages',
    };
  }

  /**
   * Parse questions and answers (2-call split parsing - Call 2)
   */
  async parseQuestionsAndAnswers(text: string): Promise<Result<{ questions: AIParseResult['questions']; answerKey: AIParseResult['answerKey']; confidence: number; }>> {
    const providerOrder = this.getProviderOrder();
    const providerFailures: string[] = [];

    for (const providerName of providerOrder) {
      const provider = this.providers[providerName];
      const result = await provider.parseQuestionsAndAnswers(text);

      if (result.success) {
        console.log(`✅ Questions+Answers parsed with ${providerName}`);
        return {
          ...result,
          data: {
            ...result.data,
            provider: providerName,
          },
        };
      }

      console.error(`❌ ${providerName} questions+answers parsing failed: ${result.error}`);

      providerFailures.push(`${providerName}: ${result.error.slice(0, 500)}`);

      if (!this.config.enableFallback) {
        return result;
      }
    }

    return {
      success: false,
      error: `All AI providers failed to parse questions and answers. ${providerFailures.join(' | ')}`,
    };
  }

  /**
   * Parse chunk with automatic provider selection and fallback
   */
  async parseChunk(chunk: Chunk): Promise<Result<AIParseResult>> {
    const providerOrder = this.getProviderOrder();

    for (const providerName of providerOrder) {
      const provider = this.providers[providerName];

      // Attempt with retry (providers will initialize on first use)
      const result = await this.attemptWithRetry(provider, chunk);

      if (result.success) {
        console.log(`✅ Successfully parsed with ${providerName}`);
        return result;
      }

      // Log failure and continue to next provider (if fallback enabled)
      console.error(`❌ ${providerName} failed: ${result.error}`);

      // If initialization failed (no API key), skip to next provider
      if (result.error?.includes('No') && result.error?.includes('API key')) {
        console.warn(`⚠️ ${providerName} not configured, skipping...`);
        if (!this.config.enableFallback) {
          return result;
        }
        continue;
      }

      if (!this.config.enableFallback) {
        return result;
      }
    }

    return {
      success: false,
      error: 'All AI providers failed',
    };
  }

  /**
   * Attempt parsing with retry logic
   */
  private async attemptWithRetry(
    provider: IAIService,
    chunk: Chunk
  ): Promise<Result<AIParseResult>> {
    for (let attempt = 1; attempt <= this.config.retryAttempts; attempt++) {
      const result = await provider.parseChunk(chunk);

      if (result.success) {
        return result;
      }

      // Check if it's a retryable error
      const isRetryable = this.isRetryableError(result.error || '');

      if (!isRetryable || attempt === this.config.retryAttempts) {
        return result;
      }

      // Wait before retry
      console.log(`🔄 Retrying (attempt ${attempt + 1}/${this.config.retryAttempts})...`);
      await this.delay(this.config.retryDelay);
    }

    return {
      success: false,
      error: 'Max retry attempts reached',
    };
  }

  /**
   * Check if error is retryable (network issues, timeouts)
   */
  private isRetryableError(error: string): boolean {
    const retryablePatterns = [
      'timeout',
      'network',
      'ECONNRESET',
      'ETIMEDOUT',
      'fetch failed',
    ];

    return retryablePatterns.some(pattern =>
      error.toLowerCase().includes(pattern.toLowerCase())
    );
  }

  /**
   * Get provider order based on strategy
   */
  private getProviderOrder(): Array<'gemini' | 'groq'> {
    switch (this.config.strategy) {
      case 'gemini-first':
        return ['gemini', 'groq'];
      case 'groq-first':
        return ['groq', 'gemini'];
      case 'gemini-only':
        return ['gemini'];
      case 'groq-only':
        return ['groq'];
      default:
        return ['gemini', 'groq'];
    }
  }

  /**
   * Delay helper
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Grade a writing answer with provider fallback (Phase 2 — Task 6.4)
   */
  async gradeWritingAnswer(
    studentAnswer: string,
    modelAnswers: string[],
    originalSentence: string,
    context?: { sentenceStarter?: string; keyword?: string }
  ): Promise<Result<{ score: number; confidence: number; feedback: string }>> {
    const providerOrder = this.getProviderOrder();

    for (const providerName of providerOrder) {
      const provider = this.providers[providerName];
      const result = await provider.gradeWritingAnswer(studentAnswer, modelAnswers, originalSentence, context);

      if (result.success) {
        console.log(`✅ Writing graded with ${providerName}`);
        return result;
      }

      console.error(`❌ ${providerName} writing grading failed: ${result.error}`);

      if (!this.config.enableFallback) {
        return result;
      }
    }

    return {
      success: false,
      error: 'All AI providers failed to grade writing answer',
    };
  }

  async generateStructuredJson(
    prompt: string,
    options?: AIStructuredGenerationOptions
  ): Promise<Result<unknown>> {
    const providerOrder = this.getProviderOrder();

    for (const providerName of providerOrder) {
      const provider = this.providers[providerName];
      const result = await provider.generateStructuredJson(prompt, options);

      if (result.success) {
        console.log(`✅ Structured JSON generated with ${providerName}`);
        return result;
      }

      console.error(`❌ ${providerName} structured generation failed: ${result.error}`);

      if (!this.config.enableFallback) {
        return result;
      }
    }

    return {
      success: false,
      error: 'All AI providers failed to generate structured JSON',
    };
  }

  async generateWritingSuggestionBatch(
    request: WritingSuggestionBatchRequest,
    options?: AIStructuredGenerationOptions & {
      preferredKeyIndex?: number;
      keyLeaseId?: string | null;
    }
  ): Promise<Result<WritingSuggestionBatchResponse>> {
    const providerOrder = this.getProviderOrder();

    for (const providerName of providerOrder) {
      const provider = this.providers[providerName];
      const result = await provider.generateWritingSuggestionBatch(request, options);

      if (result.success) {
        console.log(`✅ Writing suggestion batch generated with ${providerName}`);
        return result;
      }

      console.error(`❌ ${providerName} writing suggestion batch failed: ${result.error}`);

      if (!this.config.enableFallback) {
        return result;
      }
    }

    return {
      success: false,
      error: 'All AI providers failed to generate writing suggestion batch',
    };
  }

  /**
   * Get status of all providers
   */
  getStatus(): ProviderStatus {
    // Return primary provider status
    const primary = this.config.strategy.startsWith('gemini') ? 'gemini' : 'groq';
    return this.providers[primary].getStatus();
  }

  /**
   * Get all provider statuses
   */
  getAllStatuses(): Record<string, ProviderStatus> {
    return {
      gemini: this.providers.gemini.getStatus(),
      groq: this.providers.groq.getStatus(),
    };
  }

  /**
   * Test connection for all providers
   */
  async testConnection(): Promise<Result> {
    const results = await Promise.all([
      this.providers.gemini.testConnection(),
      this.providers.groq.testConnection(),
    ]);

    const allSuccess = results.every(r => r.success);
    const anySuccess = results.some(r => r.success);

    if (allSuccess) {
      return {
        success: true,
        data: 'All providers connected',
      };
    }

    if (anySuccess) {
      return {
        success: true,
        data: 'At least one provider connected',
      };
    }

    return {
      success: false,
      error: 'No providers available',
    };
  }

  /**
   * Reset all providers
   */
  reset(): void {
    this.providers.gemini.reset();
    this.providers.groq.reset();
  }

  /**
   * Update router configuration
   */
  setConfig(config: Partial<RouterConfig>): void {
    this.config = { ...this.config, ...config };
    console.log('🔧 Router config updated:', this.config);
  }

  /**
   * Get current configuration
   */
  getConfig(): RouterConfig {
    return { ...this.config };
  }
}

/**
 * Singleton instance
 */
export const aiService = new AIRouterService();
