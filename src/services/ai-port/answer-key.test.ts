import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatAnswerKeyPortError,
  inferAnswerKeyViaPort,
  parseAnswerKeyViaPort,
  suggestAlternativesViaPort,
  validateInferredAnswerKey,
  validateParsedAnswerKey,
  validateSuggestedAlternatives,
} from './index';

vi.mock('firebase/auth', () => ({
  getAuth: () => ({
    currentUser: {
      uid: 'teacher-1',
      getIdToken: async () => 'firebase-id-token',
    },
  }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://worker.example');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('answer-key output validators', () => {
  it('validates parsed answer keys within [startQuestion, endQuestion] and accepts answers alias', () => {
    expect(
      validateParsedAnswerKey(
        {
          answerKey: { '1': ' A ', '2': 'TRUE', '3': 1998, '99': 'out-of-bounds' },
          confidence: 91.6,
        },
        { startQuestion: 1, endQuestion: 3 },
      ),
    ).toEqual({
      ok: true,
      value: {
        answerKey: { 1: 'A', 2: 'TRUE', 3: '1998' },
        confidence: 92,
      },
    });

    expect(
      validateParsedAnswerKey(
        { answers: { '5': 'B' } },
        { startQuestion: 5, endQuestion: 6 },
      ),
    ).toEqual({
      ok: true,
      value: {
        answerKey: { 5: 'B' },
        confidence: 80,
      },
    });

    // Rejects all-out-of-bounds or invalid value shapes
    expect(
      validateParsedAnswerKey(
        { answerKey: { '10': 'A' } },
        { startQuestion: 1, endQuestion: 5 },
      ).ok,
    ).toBe(false);
    expect(
      validateParsedAnswerKey(
        { answerKey: { '1': { bad: true } } },
        { startQuestion: 1, endQuestion: 5 },
      ).ok,
    ).toBe(false);
  });

  it('validates inferred answer keys and filters to requested question numbers', () => {
    expect(
      validateInferredAnswerKey(
        { answerKey: { '2': 'FALSE', '4': 'rivers', '7': 'extra' }, confidence: 88 },
        [2, 4],
      ),
    ).toEqual({
      ok: true,
      value: {
        answerKey: { 2: 'FALSE', 4: 'rivers' },
        confidence: 88,
      },
    });

    expect(
      validateInferredAnswerKey({ answerKey: { '9': 'A' }, confidence: 80 }, [1, 2]).ok,
    ).toBe(false);
    expect(validateInferredAnswerKey({ confidence: 80 }).ok).toBe(false);
  });

  it('accepts Q-prefixed keys in validateInferredAnswerKey and validateParsedAnswerKey while ignoring unrelated keys', () => {
    expect(
      validateInferredAnswerKey(
        {
          answerKey: {
            Q1: 'photovoltaic cells',
            'q. 2': 'FALSE',
            'Q 3': 'B',
            q99: 'out-of-scope',
            Q0: 'invalid-zero',
            Q1a: 'unrelated',
            notes: 'ignored metadata',
          },
        },
        [1, 2, 3],
      ),
    ).toEqual({
      ok: true,
      value: {
        answerKey: {
          1: 'photovoltaic cells',
          2: 'FALSE',
          3: 'B',
        },
        confidence: 80,
      },
    });

    expect(
      validateInferredAnswerKey({ answerKey: { Q9: 'A', notes: 'none' } }, [1, 2]).ok,
    ).toBe(false);

    expect(
      validateParsedAnswerKey(
        {
          answerKey: {
            Q1: ' TRUE ',
            'q. 2': [' B ', 'D'],
            'Q 3': 1998,
            Q4: 'out-of-bounds',
            summary: 'ignored',
          },
          confidence: 95,
        },
        { startQuestion: 1, endQuestion: 3 },
      ),
    ).toEqual({
      ok: true,
      value: {
        answerKey: {
          1: 'TRUE',
          2: ['B', 'D'],
          3: '1998',
        },
        confidence: 95,
      },
    });

    expect(
      validateParsedAnswerKey({ answerKey: { Q10: 'A' } }, { startQuestion: 1, endQuestion: 5 }).ok,
    ).toBe(false);
  });

  it.each([{ answers: [] }, { answers: ['B', ' '] }, { answers: ['B', 4] }])('rejects malformed multi-select answer $answers', ({ answers }) => {
    expect(
      validateParsedAnswerKey({ answerKey: { '1': 'TRUE', '2': answers } }, { startQuestion: 1, endQuestion: 2 }),
    ).toMatchObject({ ok: false, message: 'Invalid answer value for key "2"' });
  });

  it('validates suggested alternatives from object or array while deduplicating against existing answers', () => {
    expect(
      validateSuggestedAlternatives(
        {
          suggestions: [
            { answer: ' has been teaching ', confidence: 92 },
            { answer: 'Has Been Teaching', confidence: 85 },
            { answer: 'has taught', confidence: 90 },
            { answer: '  ', confidence: 50 },
            { answer: 'taught', confidence: 70 },
          ],
        },
        ['has taught'],
      ),
    ).toEqual({
      ok: true,
      value: [
        { answer: 'has been teaching', confidence: 92 },
        { answer: 'taught', confidence: 70 },
      ],
    });

    // Also supports bare array response
    expect(
      validateSuggestedAlternatives([{ answer: 'Although it rained', confidence: 84.5 }], []),
    ).toEqual({
      ok: true,
      value: [{ answer: 'Although it rained', confidence: 84.5 }],
    });

    expect(validateSuggestedAlternatives({ nope: [] }).ok).toBe(false);
    expect(validateSuggestedAlternatives([{ answer: 123 }]).ok).toBe(false);
  });

  it.each([undefined, '80', NaN, Infinity, 150, -5])('rejects invalid suggestion confidence %s', (confidence) => {
    expect(validateSuggestedAlternatives([{ answer: 'has been teaching', confidence }])).toEqual({
      ok: false,
      message: 'Each suggestion must have a finite confidence between 0 and 100',
    });
  });
});

describe('answer-key port helpers (single-shot, no automatic retry loop per §6)', () => {
  it('calls answerKey.parse once and returns validated answers', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        text: '```json\n{"answerKey":{"1":"TRUE","2":[" B ","D"]},"confidence":94}\n```',
        meta: {
          provider: 'groq',
          model: 'groq/qwen3.8-27b',
          taskVersion: 1,
          attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
        },
      }),
    );

    const result = await parseAnswerKeyViaPort({
      answerKeyText: '1. TRUE\n2. B and D',
      startQuestion: 1,
      endQuestion: 2,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      taskId: 'answerKey.parse',
      input: {
        answerKeyText: '1. TRUE\n2. B and D',
        startQuestion: 1,
        endQuestion: 2,
      },
    });
    expect(result).toMatchObject({
      ok: true,
      data: {
        answerKey: { 1: 'TRUE', 2: ['B', 'D'] },
        confidence: 94,
      },
    });
  });

  it('calls answerKey.infer once and returns validated answers', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        text: JSON.stringify({ answerKey: { '1': 'B' }, confidence: 87 }),
        meta: {
          provider: 'gemini',
          model: 'gemini/gemini-3.5-flash-lite',
          taskVersion: 1,
          attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' }],
        },
      }),
    );

    const result = await inferAnswerKeyViaPort({
      passagesText: 'Paris is the capital of France.',
      questions: [
        {
          number: 1,
          questionText: 'What is the capital of France?',
          labeledOptions: { A: 'Rome', B: 'Paris' },
        },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: true,
      data: { answerKey: { 1: 'B' }, confidence: 87 },
    });
  });

  it('accepts Gemini Q1/Q2/Q3 keys end-to-end in inferAnswerKeyViaPort', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        text: JSON.stringify({
          answerKey: { Q1: 'photovoltaic cells', Q2: 'FALSE', Q3: 'B' },
        }),
        meta: {
          provider: 'gemini',
          model: 'gemini/gemini-3.5-flash-lite',
          taskVersion: 1,
          attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' }],
        },
      }),
    );

    const result = await inferAnswerKeyViaPort({
      passagesText: 'Solar panels use photovoltaic cells.',
      questions: [
        { number: 1, questionText: 'What do solar panels use?' },
        { number: 2, questionText: 'Solar panels only work at night.' },
        { number: 3, questionText: 'Choose the best title.' },
      ],
    });

    expect(result).toMatchObject({
      ok: true,
      data: {
        answerKey: { 1: 'photovoltaic cells', 2: 'FALSE', 3: 'B' },
        confidence: 80,
      },
    });
  });

  it('calls answerKey.suggestAlternatives once and does not retry on truncated or invalid_output', async () => {
    // 1. Truncated 422 -> single call, no retry
    fetchMock.mockResolvedValueOnce(
      Response.json(
        {
          error: 'truncated',
          meta: { attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'truncated' }] },
        },
        { status: 422 },
      ),
    );
    const trunc = await suggestAlternativesViaPort({
      originalSentence: 'She ___ (teach) for 5 years.',
      existingAnswers: ['has taught'],
      questionType: 'fill-in',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(trunc).toMatchObject({ ok: false, error: 'truncated' });
    if (!trunc.ok) {
      expect(formatAnswerKeyPortError(trunc)).toContain('manually');
    }

    // 2. Truncated JSON in 200 -> invalid_output without repair and without retry
    fetchMock.mockResolvedValueOnce(
      Response.json({
        text: '{"suggestions":[{"answer":"has been teaching"',
        meta: {
          provider: 'groq',
          model: 'groq/qwen3.8-27b',
          taskVersion: 1,
          attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
        },
      }),
    );
    const badJson = await suggestAlternativesViaPort({
      originalSentence: 'She ___ (teach) for 5 years.',
      existingAnswers: ['has taught'],
      questionType: 'fill-in',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(badJson).toMatchObject({
      ok: false,
      error: 'invalid_output',
      truncatedJson: true,
    });
  });

  it('uses the manual fallback when a JSON suggestion has invalid confidence', async () => {
    const attempts = [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }];
    fetchMock.mockResolvedValueOnce(
      Response.json({ text: '[{"answer":"has been teaching","confidence":150}]', meta: { attempts } }),
    );
    const result = await suggestAlternativesViaPort({
      originalSentence: 'She ___ (teach) for 5 years.',
      existingAnswers: ['has taught'],
      questionType: 'fill-in',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ ok: false, error: 'invalid_output', truncatedJson: false, meta: { attempts } });
    if (!result.ok) expect(formatAnswerKeyPortError(result)).toContain('manually');
  });
});
