import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GroqProvider } from './groq.provider';
import type { Chunk } from '../../types/document.types';
import { getEnv } from '../../config/env.config';
import { getActiveKeyIds } from '../api-keys.service';

// Mock Groq SDK
vi.mock('./browser-provider-clients', () => ({
  default: vi.fn().mockImplementation(() => ({
    chat: {
      completions: {
        create: vi.fn(),
      },
    },
  })),
}));

// Mock env config
vi.mock('../../config/env.config', () => ({
  getEnv: vi.fn(() => ({ VITE_GROQ_API_KEY: 'test-groq-key' })),
}));

vi.mock('../api-keys.service', () => ({
  getActiveKeyIds: vi.fn().mockResolvedValue(['test-key-1']),
}));

// Mock response validator
vi.mock('./response.validator', () => ({
  validateAIResponse: vi.fn((data) => ({ success: true, data })),
  validatePassagesOnly: vi.fn((data) => ({ success: true, data })),
  validateQuestionsAndAnswers: vi.fn((data) => ({ success: true, data })),
  normalizeQuestionType: vi.fn((type) => type),
  normalizeAnswer: vi.fn((answer) => answer),
}));

describe('Groq Provider', () => {
  let provider: GroqProvider;
  const mockChunk: Chunk = {
    id: 'chunk-1',
    number: 1,
    text: 'Test content',
    isLast: false,
    startIndex: 0,
    endIndex: 100,
    wordCount: 20,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEnv).mockReturnValue({ VITE_GROQ_API_KEY: 'test-groq-key' });
    vi.mocked(getActiveKeyIds).mockResolvedValue(['test-key-1']);
    provider = new GroqProvider();
  });

  describe('Initialization', () => {
    it('recovers after the Worker key inventory is initially unavailable', async () => {
      vi.mocked(getActiveKeyIds).mockRejectedValueOnce(new Error('503 AI gateway unavailable'));
      expect((await provider.testConnection()).success).toBe(false);
      expect((await provider.testConnection()).success).toBe(true);
      expect(getActiveKeyIds).toHaveBeenCalledTimes(2);
    });

    it('should initialize lazily when a client call is made', async () => {
      await provider.testConnection();

      const status = provider.getStatus();
      expect(status.available).toBe(true);
      expect(status.name).toBe('groq');
    });

    it('should handle missing API key', () => {
      vi.mocked(getEnv).mockReturnValue({});

      const newProvider = new GroqProvider();
      const status = newProvider.getStatus();

      expect(status.available).toBe(false);
    });
  });

  describe('Parse Chunk', () => {
    it.each([
      ['401', '401 Authentication failed'],
      ['403', '403 Forbidden'],
      ['429', '429 quota exhausted'],
    ])('rotates parseChunk after a %s key error', async (_status, failure) => {
      const parsed = { passages: [], questions: [], answerKey: {}, confidence: 90 };
      const suffix = `${Date.now()}-${Math.random()}`;
      const clientsByKey = new Map<string, { chat: { completions: { create: ReturnType<typeof vi.fn> } } }>();
      const failedKey = `parse-rotation-failed-${suffix}`;
      const healthyKey = `parse-rotation-healthy-${suffix}`;
      clientsByKey.set(healthyKey, { chat: { completions: { create: vi.fn().mockResolvedValue({ choices: [{ message: { content: JSON.stringify(parsed) } }] }) } } });
      clientsByKey.set(failedKey, { chat: { completions: { create: vi.fn().mockRejectedValue(new Error(failure)) } } });
      vi.mocked(getActiveKeyIds).mockResolvedValue([healthyKey, failedKey]);
      const Groq = (await import('./browser-provider-clients')).default;
      vi.mocked(Groq).mockImplementation((options: { apiKey: string }) => clientsByKey.get(options.apiKey) as any);
      provider = new GroqProvider();

      const result = await provider.parseChunk(mockChunk);

      expect(result.success).toBe(true);
      expect(clientsByKey.get(failedKey)?.chat.completions.create).toHaveBeenCalledTimes(1);
      expect(clientsByKey.get(healthyKey)?.chat.completions.create).toHaveBeenCalledTimes(1);
    });

    it('should successfully parse chunk', async () => {
      const mockResponse = {
        choices: [{
          message: {
            content: JSON.stringify({
              passages: [],
              questions: [
                {
                  questionNumber: 1,
                  questionText: 'Test?',
                  type: 'completion',
                  answer: 'test',
                  confidence: 90,
                },
              ],
              answerKey: {},
              confidence: 90,
            }),
          },
        }],
      };

      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockResolvedValue(mockResponse),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      const result = await provider.parseChunk(mockChunk);

      expect(result.success).toBe(true);
    });

    it('should handle API errors', async () => {
      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockRejectedValue(new Error('API Error')),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      const result = await provider.parseChunk(mockChunk);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toContain('API Error');
      }
    });

    it('should extract JSON from response', async () => {
      const mockResponse = {
        choices: [{
          message: {
            content: '```json\n{"passages":[],"questions":[],"answerKey":{},"confidence":90}\n```',
          },
        }],
      };

      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockResolvedValue(mockResponse),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      const result = await provider.parseChunk(mockChunk);

      expect(result.success).toBe(true);
    });

    it('should handle invalid JSON', async () => {
      const mockResponse = {
        choices: [{
          message: {
            content: 'Invalid JSON',
          },
        }],
      };

      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockResolvedValue(mockResponse),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      const result = await provider.parseChunk(mockChunk);

      expect(result.success).toBe(false);
    });

    it('should fail when client not initialized', async () => {
      vi.mocked(getActiveKeyIds).mockResolvedValue([]);

      const newProvider = new GroqProvider();
      const result = await newProvider.parseChunk(mockChunk);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toContain('not initialized');
      }
    });

  });

  describe('Status Management', () => {
    it('should return provider status', () => {
      const status = provider.getStatus();

      expect(status).toHaveProperty('name');
      expect(status).toHaveProperty('available');
      expect(status).toHaveProperty('lastError');
      expect(status).toHaveProperty('requestCount');
      expect(status).toHaveProperty('lastRequestTime');
    });

    it('should update request count', async () => {
      const mockResponse = {
        choices: [{
          message: {
            content: JSON.stringify({
              passages: [],
              questions: [],
              answerKey: {},
              confidence: 90,
            }),
          },
        }],
      };

      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockResolvedValue(mockResponse),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      const initialCount = provider.getStatus().requestCount;
      await provider.parseChunk(mockChunk);
      const newCount = provider.getStatus().requestCount;

      expect(newCount).toBeGreaterThan(initialCount);
    });

    it('should track last error', async () => {
      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockRejectedValue(new Error('Test error')),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      await provider.parseChunk(mockChunk);

      const status = provider.getStatus();
      expect(status.lastError).toContain('Test error');
    });
  });

  it('continues writing grading on the next Groq key after a rejected key', async () => {
    const suffix = `${Date.now()}-${Math.random()}`;
    const healthyKey = `grading-healthy-${suffix}`;
    const rejectedKey = `grading-rejected-${suffix}`;
    const healthyCreate = vi.fn().mockResolvedValue({ choices: [{ message: { content: '{"score":85,"confidence":90,"feedback":"Good"}' } }] });
    const rejectedCreate = vi.fn().mockRejectedValue(new Error('401 Authentication failed'));
    vi.mocked(getActiveKeyIds).mockResolvedValue([healthyKey, rejectedKey]);
    const Groq = (await import('./browser-provider-clients')).default;
    vi.mocked(Groq).mockImplementation((options: { apiKey: string }) => ({
      chat: { completions: { create: options.apiKey === healthyKey ? healthyCreate : rejectedCreate } },
    }) as any);
    provider = new GroqProvider();

    const result = await provider.gradeWritingAnswer('I have gone', ['I have gone'], 'I went');

    expect(result).toEqual({ success: true, data: { score: 85, confidence: 90, feedback: 'Good' } });
    expect(rejectedCreate).toHaveBeenCalledTimes(1);
    expect(healthyCreate).toHaveBeenCalledTimes(1);
  });

  describe('Connection Test', () => {
    it('should test connection successfully', async () => {
      const mockResponse = {
        choices: [{
          message: {
            content: 'test',
          },
        }],
      };

      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockResolvedValue(mockResponse),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      const result = await provider.testConnection();

      expect(result.success).toBe(true);
    });

    it('should handle connection test failure', async () => {
      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockRejectedValue(new Error('Connection failed')),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      const result = await provider.testConnection();

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toContain('Connection failed');
      }
    });
  });

  describe('Reset', () => {
    it('should reset error state', async () => {
      const Groq = (await import('./browser-provider-clients')).default;
      const mockClient = {
        chat: {
          completions: {
            create: vi.fn().mockRejectedValue(new Error('Test error')),
          },
        },
      };

      vi.mocked(Groq).mockImplementation(() => mockClient as any);
      provider = new GroqProvider();

      await provider.parseChunk(mockChunk);
      expect(provider.getStatus().lastError).toBeTruthy();

      provider.reset();
      expect(provider.getStatus().lastError).toBeNull();
    });
  });
});
