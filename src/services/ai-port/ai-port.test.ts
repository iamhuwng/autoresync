import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aiPort,
  collectExcludedModels,
  getAiGatewayHealth,
  getAiModelSwitches,
  parseStrictJsonOutput,
  reconcileAiKeys,
  run,
  setAiModelSwitch,
} from './index';

const { getIdToken } = vi.hoisted(() => ({ getIdToken: vi.fn<() => Promise<string>>() }));

vi.mock('firebase/auth', () => ({
  getAuth: () => ({
    currentUser: {
      uid: 'admin-1',
      getIdToken,
    },
  }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  getIdToken.mockReset().mockResolvedValue('firebase-id-token');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://worker.example/');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('parseStrictJsonOutput', () => {
  it('preserves valid JSON strings containing brackets and passes leading references to reach the outer value', () => {
    expect(parseStrictJsonOutput('"Start [1]"')).toEqual({ ok: true, value: 'Start [1]' });
    expect(parseStrictJsonOutput('"Start [1]')).toMatchObject({ ok: false, truncatedJson: true });
    expect(parseStrictJsonOutput('The answer follows (see [1]): {"items":[')).toMatchObject({
      ok: false,
      truncatedJson: true,
    });
    expect(parseStrictJsonOutput('See [1] for context. Return [{"id":1}].')).toEqual({
      ok: true,
      value: [{ id: 1 }],
    });
    expect(parseStrictJsonOutput('See [1] for context. Return [2, 3].')).toEqual({ ok: true, value: [2, 3] });
    expect(parseStrictJsonOutput('Result: [1].')).toEqual({ ok: true, value: [1] });
  });

  it('strips code fences, trims outer prose, and parses valid JSON without mutating values', () => {
    const fenced = 'Here is your answer:\n```json\n{"questions":[{"id":1,"text":"a {b} c"}]}\n```\nDone!';
    expect(parseStrictJsonOutput(fenced)).toEqual({
      ok: true,
      value: { questions: [{ id: 1, text: 'a {b} c' }] },
    });

    const outerArray = 'Prefix text [1, 2, {"nested": true}] trailing prose';
    expect(parseStrictJsonOutput(outerArray)).toEqual({
      ok: true,
      value: [1, 2, { nested: true }],
    });
  });

  it('detects structurally truncated JSON (unclosed string, brace, bracket) without repairing', () => {
    const unclosedBrace = '```json\n{"passages":[{"id":1}],"questions":[{"number":1}';
    expect(parseStrictJsonOutput(unclosedBrace)).toMatchObject({
      ok: false,
      truncatedJson: true,
    });

    const unclosedBracket = '{"items": [1, 2, 3';
    expect(parseStrictJsonOutput(unclosedBracket)).toMatchObject({
      ok: false,
      truncatedJson: true,
    });

    const unclosedString = '{"title": "cut off mid-senten';
    expect(parseStrictJsonOutput(unclosedString)).toMatchObject({
      ok: false,
      truncatedJson: true,
    });
  });

  it('marks balanced malformed JSON and non-JSON prose as truncatedJson: false', () => {
    expect(parseStrictJsonOutput('{"broken": }')).toMatchObject({
      ok: false,
      truncatedJson: false,
    });
    expect(parseStrictJsonOutput('{"mismatched": [1, 2}')).toMatchObject({
      ok: false,
      truncatedJson: false,
    });
    expect(parseStrictJsonOutput('Sorry, I cannot process that request.')).toMatchObject({
      ok: false,
      truncatedJson: false,
    });
  });

  it.each([
    'References [1, 2].\n```json\n{"questions":[',
    'References [1, 2].\n```\n{"questions":[',
    'References [1, 2]. Here is the output: {"questions":[',
    'References [1, 2]. Here is the output: [{"number":',
  ])('keeps truncation after a citation in %j', (output) => {
    expect(parseStrictJsonOutput(output)).toMatchObject({ ok: false, truncatedJson: true });
  });

  it('uses a complete fenced payload after bracketed prose', () => {
    expect(parseStrictJsonOutput('References [1, 2].\n```json\n{"questions":[]}\n```\nDone.')).toEqual({
      ok: true,
      value: { questions: [] },
    });
    expect(parseStrictJsonOutput('References [1, 2]. ```json\n[{"id":1}]\n```')).toEqual({
      ok: true,
      value: [{ id: 1 }],
    });
  });
});

describe('aiPort client', () => {
  it('returns a typed failure when Firebase cannot refresh the token', async () => {
    getIdToken.mockRejectedValueOnce(new Error('Token refresh failed'));

    await expect(run('answerKey.parse', { text: 'fixture' })).resolves.toEqual({
      ok: false,
      error: 'unavailable',
      meta: { attempts: [] },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls POST /ai/run with Firebase ID token and returns text mode untouched', async () => {
    const rawText = '  ```markdown\nQuestion 1. Leave untouched\n```  ';
    fetchMock.mockResolvedValue(
      Response.json({
        text: rawText,
        meta: {
          provider: 'groq',
          model: 'groq/qwen3.8-27b',
          taskVersion: 1,
          usage: { totalTokens: 50 },
          attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
        },
      }),
    );

    const result = await run('thcs.repair', { text: 'raw' }, {
      responseFormat: 'text',
      exclude: ['cf/gemma-4-26b-a4b-it'],
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://worker.example/ai/run',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer firebase-id-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          taskId: 'thcs.repair',
          input: { text: 'raw' },
          exclude: ['cf/gemma-4-26b-a4b-it'],
        }),
      }),
    );
    expect(result).toEqual({
      ok: true,
      data: rawText,
      text: rawText,
      meta: {
        provider: 'groq',
        model: 'groq/qwen3.8-27b',
        taskVersion: 1,
        usage: { totalTokens: 50 },
        attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
      },
    });
  });

  it('preserves meta.attempts on invalid_output for both truncated JSON and validator rejection', async () => {
    const attempts = [
      { model: 'groq/qwen3.8-27b', outcome: 'rate_limited' as const },
      { model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' as const },
    ];

    // 1. Truncated JSON -> invalid_output with truncatedJson: true and preserved meta.attempts
    fetchMock.mockResolvedValueOnce(
      Response.json({
        text: '```json\n{"questions":[{"number":1',
        meta: {
          provider: 'gemini',
          model: 'gemini/gemini-3.5-flash-lite',
          taskVersion: 2,
          attempts,
        },
      }),
    );
    const trunc = await aiPort.run('reading.questions', { doc: '...' }, { responseFormat: 'json' });
    expect(trunc).toMatchObject({
      ok: false,
      error: 'invalid_output',
      truncatedJson: true,
      meta: { attempts },
    });

    // 2. Valid JSON rejected by caller validator -> invalid_output with truncatedJson: false and preserved meta.attempts
    fetchMock.mockResolvedValueOnce(
      Response.json({
        text: '{"questions":[]}',
        meta: {
          provider: 'gemini',
          model: 'gemini/gemini-3.5-flash-lite',
          taskVersion: 2,
          attempts,
        },
      }),
    );
    const rejected = await aiPort.run('reading.questions', { doc: '...' }, {
      responseFormat: 'json',
      validate: (parsed) => {
        const arr = (parsed as { questions?: unknown[] })?.questions;
        return Array.isArray(arr) && arr.length > 0
          ? { ok: true, value: arr }
          : { ok: false, message: 'No questions extracted' };
      },
    });
    expect(rejected).toEqual({
      ok: false,
      error: 'invalid_output',
      truncatedJson: false,
      message: 'No questions extracted',
      meta: { attempts },
    });

    expect(collectExcludedModels(attempts, ['cf/gemma-4-26b-a4b-it'])).toEqual([
      'cf/gemma-4-26b-a4b-it',
      'groq/qwen3.8-27b',
      'gemini/gemini-3.5-flash-lite',
    ]);
  });

  it('propagates Worker error envelopes and exposes admin switch, health, and reconcile helpers', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json(
        {
          error: 'rate_limited',
          retryAfter: 60,
          meta: { attempts: [] },
        },
        { status: 429 },
      ),
    );
    const errRes = await run('answerKey.parse', { raw: '1. A' }, { responseFormat: 'json' });
    expect(errRes).toEqual({
      ok: false,
      error: 'rate_limited',
      status: 429,
      retryAfter: 60,
      meta: { attempts: [] },
    });

    fetchMock.mockResolvedValueOnce(
      Response.json({
        switches: {
          'groq/qwen3.8-27b': { disabled: false },
          'cf/gemma-4-26b-a4b-it': { disabled: true },
          'gemini/gemini-3.5-flash-lite': { disabled: false },
        },
      }),
    );
    expect(await getAiModelSwitches()).toMatchObject({
      'cf/gemma-4-26b-a4b-it': { disabled: true },
    });

    fetchMock.mockResolvedValueOnce(
      Response.json({
        switches: {
          'groq/qwen3.8-27b': { disabled: true },
          'cf/gemma-4-26b-a4b-it': { disabled: true },
          'gemini/gemini-3.5-flash-lite': { disabled: false },
        },
      }),
    );
    expect(await setAiModelSwitch('groq/qwen3.8-27b', true)).toMatchObject({
      'groq/qwen3.8-27b': { disabled: true },
    });

    fetchMock.mockResolvedValueOnce(
      Response.json({
        timestamp: 123,
        keys: { gemini: { active: 2, total: 2 }, groq: { active: 1, total: 1 } },
        switches: {
          'groq/qwen3.8-27b': { disabled: false },
          'cf/gemma-4-26b-a4b-it': { disabled: false },
          'gemini/gemini-3.5-flash-lite': { disabled: false },
        },
        pools: [],
      }),
    );
    const health = await getAiGatewayHealth();
    expect(health.keys.gemini.active).toBe(2);

    fetchMock.mockResolvedValueOnce(
      Response.json({ reconciled: true, added: 1, updated: 0, removed: 0, total: 3 }),
    );
    expect(await reconcileAiKeys()).toEqual({
      reconciled: true,
      added: 1,
      updated: 0,
      removed: 0,
      total: 3,
    });
  });
});
