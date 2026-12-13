/**
 * §10 Item 2 Acceptance Tests:
 * Verifies BOTH legacy 429 codes on the retained legacy client paths:
 *   - browser-provider-clients.ts
 *   - key-cooldown.service.ts
 *   - gemini.provider.ts (looping callers + single-shot generateWritingSuggestionBatch)
 *   - groq.provider.ts (looping callers + generateWritingSuggestionBatch)
 *   - gemini-key-rotation.service.ts
 *
 * Contract:
 *   - 429 { error: 'key_rate_limited' } benches the key and rotates on looping callers
 *     (and benches the selected key on single-shot Gemini generateWritingSuggestionBatch).
 *   - 429 { error: 'rate_limited' } maps to 'user_rate_limited' and NEVER benches or rotates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Groq, { GoogleGenerativeAI } from './browser-provider-clients';
import { isKeyBenched, shouldBenchGeminiKeyError } from '../key-cooldown.service';
import { generateFormativeFeedbackSnapshot } from '../formativeFeedback.service';
import { executeGeminiWithKeyRotation } from './gemini-key-rotation.service';
import { GeminiProvider } from './gemini.provider';
import { GroqProvider } from './groq.provider';
import type { Chunk } from '../../types/document.types';
import type { WritingSuggestionBatchRequest } from './ai.service';

vi.mock('firebase/auth', () => ({
  getAuth: () => ({
    currentUser: {
      uid: 'teacher-1',
      getIdToken: async () => 'firebase-token',
    },
  }),
}));

const mockActiveKeys = vi.fn<() => Promise<string[]>>();

vi.mock('../../config/env.config', () => ({
  loadAllGeminiApiKeys: () => mockActiveKeys(),
  getEnv: () => ({}),
}));

vi.mock('../api-keys.service', () => ({
  getActiveKeyIds: () => mockActiveKeys(),
}));

const fetchMock = vi.fn();

const sampleChunk: Chunk = {
  id: 'chunk-1',
  number: 1,
  text: 'Question 1. Choose the best answer. A. cat B. dog',
  isLast: true,
  startIndex: 0,
  endIndex: 48,
  wordCount: 10,
};

const sampleWritingRequest: WritingSuggestionBatchRequest = {
  taskPrompt: 'Discuss technology in education.',
  essay: {
    taskNumber: 2,
    paragraphs: [
      {
        paragraphIndex: 0,
        sentences: [{ sentenceIndex: 0, text: 'Technology are helpful in class.' }],
      },
    ],
  },
  scope: 'grammar-correction',
  maxFindings: 5,
  priorFindingsLedger: [],
};

beforeEach(() => {
  fetchMock.mockReset();
  mockActiveKeys.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://worker.example');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('§10 Item 2: Legacy 429 key_rate_limited vs user_rate_limited acceptance', () => {
  it.each([
    [429, 'rate_limited'], [401, 'Unauthorized'], [403, 'account_disabled'],
    [429, 'key_rate_limited'], [503, 'unavailable'], [504, 'unavailable'],
  ] as const)('uses deterministic formative feedback on %s %s without browser key selection', async (status, error) => {
    fetchMock.mockResolvedValueOnce(Response.json({ error }, { status }));
    const feedback = await generateFormativeFeedbackSnapshot({
      testId: 'test', studentId: 'student', totalPoints: 0, maxPoints: 1, scaledScore: 0,
      sectionResults: [], questionResults: {}, gradedAt: 0, gradingStatus: 'fully-graded',
    }, [], { title: 'Practice', gradeLevel: 8 }, 'result');

    expect(feedback.mode).toBe('deterministic');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('https://worker.example/ai/run');
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request).toEqual({ taskId: 'feedback.formative', input: expect.objectContaining({ title: 'Practice' }) });
    expect(request.input).not.toHaveProperty('systemPrompt');
    expect(request.input).not.toHaveProperty('userPrompt');
    expect(mockActiveKeys).not.toHaveBeenCalled();
  });

  it.each([
    [429, 'rate_limited', 'user_rate_limited'],
    [401, 'Unauthorized', 'user_unauthorized'],
    [403, 'account_disabled', 'user_account_disabled'],
  ])('stops Gemini writing suggestions on %s %s without benching or rotating', async (status, error, mapped) => {
    const keys = [`structured-${mapped}-a`, `structured-${mapped}-b`];
    mockActiveKeys.mockResolvedValue(keys);
    fetchMock.mockImplementation(async () => Response.json({ error }, { status }));

    const provider = new GeminiProvider();
    const result = await provider.generateWritingSuggestionBatch(sampleWritingRequest, { preferredKeyIndex: 0 });

    expect(result).toEqual({ success: false, error: expect.stringContaining(mapped) });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(keys.map((key) => isKeyBenched(key))).toEqual([false, false]);
  });

  it('browser-provider-clients.ts maps rate_limited -> user_rate_limited while preserving key_rate_limited', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: 'key_rate_limited', retryAfter: 30 }, { status: 429 }),
    );
    await expect(
      new GoogleGenerativeAI('k-1').getGenerativeModel({ model: 'gemini-2.5-flash' }).generateContent('hi'),
    ).rejects.toThrow('429 key_rate_limited');

    fetchMock.mockResolvedValueOnce(
      Response.json({ error: 'rate_limited' }, { status: 429 }),
    );
    await expect(
      new GoogleGenerativeAI('k-1').getGenerativeModel({ model: 'gemini-2.5-flash' }).generateContent('hi'),
    ).rejects.toThrow('429 user_rate_limited');

    fetchMock.mockResolvedValueOnce(
      Response.json({ error: 'key_rate_limited', retryAfter: 20 }, { status: 429 }),
    );
    await expect(
      new Groq({ apiKey: 'k-2' }).chat.completions.create({
        model: 'qwen/qwen3.8-27b',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toThrow('429 key_rate_limited');

    fetchMock.mockResolvedValueOnce(
      Response.json({ error: 'rate_limited' }, { status: 429 }),
    );
    await expect(
      new Groq({ apiKey: 'k-2' }).chat.completions.create({
        model: 'qwen/qwen3.8-27b',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toThrow('429 user_rate_limited');
  });

  it('key-cooldown.service.ts benches 429 key_rate_limited and refuses to bench 429 user_rate_limited', () => {
    expect(shouldBenchGeminiKeyError('429 key_rate_limited')).toBe(true);
    expect(shouldBenchGeminiKeyError('429 user_rate_limited')).toBe(false);
  });

  it('gemini-key-rotation.service.ts benches & rotates on 429 key_rate_limited, but stops without benching or rotating on 429 rate_limited', async () => {
    const suffix = `${Date.now()}-${Math.random()}`;
    const keyA = `rot-a-${suffix}`;
    const keyB = `rot-b-${suffix}`;

    // 1. 429 key_rate_limited -> benches keyA and rotates to keyB
    fetchMock
      .mockResolvedValueOnce(Response.json({ error: 'key_rate_limited', retryAfter: 45 }, { status: 429 }))
      .mockResolvedValueOnce(
        Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'OK-B' }] } }] }),
      );

    const attempted1: string[] = [];
    const res1 = await executeGeminiWithKeyRotation({
      callerName: 'accept-key-rl',
      allKeys: [keyA, keyB],
      attempt: async ({ key, GoogleGenerativeAI: Client }) => {
        attempted1.push(key);
        const out = await new Client(key).getGenerativeModel({ model: 'gemini-2.5-flash' }).generateContent('hi');
        return { status: 'success', value: out.response.text() };
      },
    });
    expect(res1.success).toBe(true);
    expect(res1.value).toBe('OK-B');
    expect(attempted1).toEqual([keyA, keyB]);
    expect(isKeyBenched(keyA)).toBe(true);
    expect(isKeyBenched(keyB)).toBe(false);

    // 2. 429 rate_limited -> user_rate_limited -> MUST NOT bench and MUST NOT rotate!
    const keyC = `rot-c-${suffix}`;
    const keyD = `rot-d-${suffix}`;
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'rate_limited' }, { status: 429 }));

    const attempted2: string[] = [];
    const res2 = await executeGeminiWithKeyRotation({
      callerName: 'accept-user-rl',
      allKeys: [keyC, keyD],
      attempt: async ({ key, GoogleGenerativeAI: Client }) => {
        attempted2.push(key);
        const out = await new Client(key).getGenerativeModel({ model: 'gemini-2.5-flash' }).generateContent('hi');
        return { status: 'success', value: out.response.text() };
      },
    });
    expect(res2.success).toBe(false);
    expect(res2.error).toContain('user_rate_limited');
    expect(attempted2).toEqual([keyC]);
    expect(isKeyBenched(keyC)).toBe(false);
    expect(isKeyBenched(keyD)).toBe(false);
  });

  it('gemini.provider.ts benches & rotates on 429 key_rate_limited for looping callers, benches single-shot writing suggestions, and does not bench/rotate on 429 rate_limited', async () => {
    const suffix = `${Date.now()}-${Math.random()}`;
    const gKey1 = `gem-loop-1-${suffix}`;
    const gKey2 = `gem-loop-2-${suffix}`;
    mockActiveKeys.mockResolvedValue([gKey1, gKey2]);

    const validParsePayload = JSON.stringify({
      passages: [],
      questions: [{ questionNumber: 1, questionText: 'Choose', type: 'multiple-choice', options: ['cat', 'dog'], answer: 'A', confidence: 95 }],
      answerKey: { '1': 'A' },
      confidence: 95,
    });

    // Looping parseChunk with 429 key_rate_limited -> benches first key & rotates to second!
    fetchMock
      .mockResolvedValueOnce(Response.json({ error: 'key_rate_limited', retryAfter: 30 }, { status: 429 }))
      .mockResolvedValueOnce(
        Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: validParsePayload }] } }] }),
      );

    const provider1 = new GeminiProvider();
    const parseRes = await provider1.parseChunk(sampleChunk);
    expect(parseRes.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstKeyCalled = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).keyId;
    const secondKeyCalled = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).keyId;
    expect(firstKeyCalled).not.toBe(secondKeyCalled);
    expect(isKeyBenched(firstKeyCalled)).toBe(true);

    // Looping parseChunk with 429 rate_limited -> maps to user_rate_limited, does NOT bench or rotate!
    const gKey3 = `gem-user-3-${suffix}`;
    const gKey4 = `gem-user-4-${suffix}`;
    mockActiveKeys.mockResolvedValue([gKey3, gKey4]);
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'rate_limited' }, { status: 429 }));

    const provider2 = new GeminiProvider();
    const userRlRes = await provider2.parseChunk(sampleChunk);
    expect(userRlRes.success).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isKeyBenched(gKey3)).toBe(false);
    expect(isKeyBenched(gKey4)).toBe(false);

    // Single-shot Gemini generateWritingSuggestionBatch:
    // On 429 key_rate_limited -> benches selected key and returns failure without rotating.
    const wsKey1 = `gem-ws-1-${suffix}`;
    const wsKey2 = `gem-ws-2-${suffix}`;
    mockActiveKeys.mockResolvedValue([wsKey1, wsKey2]);
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'key_rate_limited', retryAfter: 30 }, { status: 429 }));

    const provider3 = new GeminiProvider();
    const wsKeyRl = await provider3.generateWritingSuggestionBatch(sampleWritingRequest, { preferredKeyIndex: 0 });
    expect(wsKeyRl.success).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isKeyBenched(wsKey1)).toBe(true);
    expect(isKeyBenched(wsKey2)).toBe(false);

    // On 429 rate_limited -> does NOT bench wsKey2!
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'rate_limited' }, { status: 429 }));
    const wsUserRl = await provider3.generateWritingSuggestionBatch(sampleWritingRequest, { preferredKeyIndex: 1 });
    expect(wsUserRl.success).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isKeyBenched(wsKey2)).toBe(false);
  });

  it('groq.provider.ts benches & rotates on 429 key_rate_limited (including writing suggestions), and does not bench/rotate on 429 rate_limited', async () => {
    const suffix = `${Date.now()}-${Math.random()}`;
    const qKey1 = `groq-ws-1-${suffix}`;
    const qKey2 = `groq-ws-2-${suffix}`;
    mockActiveKeys.mockResolvedValue([qKey1, qKey2]);

    // Groq generateWritingSuggestionBatch rotates on 429 key_rate_limited!
    fetchMock
      .mockResolvedValueOnce(Response.json({ error: 'key_rate_limited', retryAfter: 25 }, { status: 429 }))
      .mockResolvedValueOnce(
        Response.json({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({ findings: [], hasMorePotential: false }),
            },
          }],
        }),
      );

    const groq1 = new GroqProvider();
    const wsRes = await groq1.generateWritingSuggestionBatch(sampleWritingRequest, { preferredKeyIndex: 0 });
    expect(wsRes.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(isKeyBenched(qKey1)).toBe(true);
    expect(isKeyBenched(qKey2)).toBe(false);

    // Groq generateWritingSuggestionBatch does NOT bench or rotate on 429 rate_limited!
    const qKey3 = `groq-user-3-${suffix}`;
    const qKey4 = `groq-user-4-${suffix}`;
    mockActiveKeys.mockResolvedValue([qKey3, qKey4]);
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'rate_limited' }, { status: 429 }));

    const groq2 = new GroqProvider();
    const userRl = await groq2.generateWritingSuggestionBatch(sampleWritingRequest, { preferredKeyIndex: 0 });
    expect(userRl.success).toBe(false);
    expect(userRl.error).toContain('user_rate_limited');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isKeyBenched(qKey3)).toBe(false);
    expect(isKeyBenched(qKey4)).toBe(false);
  });
});
