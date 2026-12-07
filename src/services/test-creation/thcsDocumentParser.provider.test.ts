import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => ({
    create: vi.fn(),
    gemini: vi.fn(),
    cloudflareFetch: vi.fn(),
    bench: vi.fn(),
    keys: [] as string[],
}));

vi.mock('../ai/browser-provider-clients', () => ({
    default: class {
        chat = { completions: { create: probe.create } };
        constructor(options: { apiKey: string }) { probe.keys.push(options.apiKey); }
    },
}));
vi.mock('../../config/env.config', () => ({ getEnv: () => ({}) }));
vi.mock('../api-keys.service', () => ({ getActiveKeyIds: async () => ['groq-one', 'groq-two'] }));
vi.mock('../key-cooldown.service', () => ({
    benchKey: probe.bench,
    filterBenchedKeys: (keys: string[]) => keys,
    shouldBenchGeminiKeyError: () => false,
}));
vi.mock('../ai/gemini-key-rotation.service', () => ({ executeGeminiWithKeyRotation: probe.gemini }));
vi.mock('firebase/auth', () => ({ getAuth: () => ({ currentUser: { getIdToken: async () => 'firebase-token' } }) }));

import { parseThcsText } from './thcsDocumentParser.service';

// Defective Step 0 input (MCQ question missing options) that triggers targeted AI repair
const DEFECTIVE_MCQ_SOURCE = [
    'TITLE: English Test',
    'GRADE: 8',
    'Part A [TYPE: mcq-grammar]',
    'Choose the best answer.',
    'Question 1. She ______ to school every day.',
    'ANSWER KEY',
    '1. B',
].join('\n');

const REPAIRED_SECTION = [
    'Part A [TYPE: mcq-grammar]',
    'Choose the best answer.',
    'Question 1. She ______ to school every day.',
    'A. go',
    'B. goes',
    'C. going',
    'D. gone',
].join('\n');

beforeEach(() => {
    vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://ai-worker.example');
    probe.create.mockReset();
    probe.gemini.mockReset();
    probe.cloudflareFetch.mockReset();
    probe.cloudflareFetch.mockResolvedValue({ ok: false, status: 503 });
    vi.stubGlobal('fetch', probe.cloudflareFetch);
    probe.bench.mockReset();
    probe.keys.length = 0;
    probe.gemini.mockResolvedValue({ success: true, value: REPAIRED_SECTION });
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('makes zero AI calls on clean canonical Step 0 input with an answer key', async () => {
    const clean = [
        'TITLE: English Test',
        'GRADE: 8',
        'I. MULTIPLE CHOICE QUESTIONS',
        '',
        'Choose the correct answer. [TYPE: mcq-grammar]',
        'Question 1. She ______ to school every day.',
        'A. go',
        'B. goes',
        'C. going',
        'D. gone',
        'II. ANSWER KEY',
        '1. B',
    ].join('\n');

    const result = await parseThcsText(clean);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(probe.create).not.toHaveBeenCalled();
    expect(probe.cloudflareFetch).not.toHaveBeenCalled();
    expect(probe.gemini).not.toHaveBeenCalled();
    expect(result.data.sections).toHaveLength(1);
    expect(result.data.sections[0]?.name).toBe('MULTIPLE CHOICE QUESTIONS');
    expect(result.data.sections[0]?.detectedType).toBe('mcq-grammar');
    expect(result.data.sections[0]?.questions[0]?.correctAnswer).toBe('B');
});

it('does not try every Groq key when the model is unavailable and falls back Groq -> Cloudflare -> Gemini', async () => {
    probe.create.mockRejectedValue(new Error('404 {"error":{"message":"The model does not exist or you do not have access to it.","code":"model_not_found"}}'));

    const result = await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(result.success).toBe(true);
    expect(probe.create).toHaveBeenCalledOnce();
    expect(probe.create.mock.calls[0]?.[0].model).toBe('qwen/qwen3.8-27b');
    expect(probe.create.mock.calls[0]?.[0].reasoning_effort).toBe('none');
    expect(probe.cloudflareFetch).toHaveBeenCalledOnce();
    expect(probe.gemini).toHaveBeenCalledOnce();
    expect(probe.bench).not.toHaveBeenCalled();
    expect(result.success && result.data.sections[0]?.questions[0]?.options).toEqual(['go', 'goes', 'going', 'gone']);
});

it('uses Cloudflare Gemma after Groq fails, before Gemini', async () => {
    probe.create.mockRejectedValue(new Error('413 Request too large on input tokens per minute (ITPM): Limit 7000, Requested 8940'));
    probe.cloudflareFetch.mockResolvedValue({ ok: true, json: async () => ({ text: REPAIRED_SECTION }) });

    const result = await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(result.success).toBe(true);
    expect(probe.create).toHaveBeenCalledOnce();
    expect(probe.cloudflareFetch).toHaveBeenCalledOnce();
    expect(probe.cloudflareFetch.mock.calls[0]?.[0]).toContain('/thcs/gemma');
    expect(probe.gemini).not.toHaveBeenCalled();
    expect(result.success && result.data._pipelineDebug?.wasRepaired).toBe(true);
});

it('continues to the next key when only one Groq key is invalid', async () => {
    probe.create
        .mockRejectedValueOnce(new Error('401 {"error":{"code":"invalid_api_key"}}'))
        .mockResolvedValueOnce({ choices: [{ message: { content: REPAIRED_SECTION } }] });

    const result = await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(result.success).toBe(true);
    expect(probe.create).toHaveBeenCalledTimes(2);
    expect(probe.gemini).not.toHaveBeenCalled();
});

it('reduces an oversized Groq request on the same key before rotating', async () => {
    probe.create
        .mockRejectedValueOnce(new Error('429 tokens per minute (TPM): Limit 8000, Used 0, Requested 9000'))
        .mockResolvedValueOnce({ choices: [{ message: { content: REPAIRED_SECTION } }] });

    await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(probe.create).toHaveBeenCalledTimes(2);
    expect(probe.keys).toEqual(['groq-one']);
    expect(probe.create.mock.calls[1]?.[0].max_tokens).toBeLessThan(probe.create.mock.calls[0]?.[0].max_tokens);
    expect(probe.bench).not.toHaveBeenCalled();
    expect(probe.gemini).not.toHaveBeenCalled();
});

it('falls back after one input-token 413 instead of retrying output budgets', async () => {
    probe.create.mockRejectedValue(new Error('413 Request too large on input tokens per minute (ITPM): Limit 7000, Requested 8940'));

    await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(probe.create).toHaveBeenCalledOnce();
    expect(probe.keys).toEqual(['groq-one']);
    expect(probe.gemini).toHaveBeenCalledOnce();
    expect(probe.bench).not.toHaveBeenCalled();
});

it('rotates keys when a Groq rate limit is temporary', async () => {
    probe.create
        .mockRejectedValueOnce(new Error('429 tokens per minute (TPM): Limit 8000, Used 7900, Requested 1000'))
        .mockResolvedValueOnce({ choices: [{ message: { content: REPAIRED_SECTION } }] });

    await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(probe.create).toHaveBeenCalledTimes(2);
    expect(probe.keys).toEqual(['groq-one', 'groq-two']);
    expect(probe.bench).toHaveBeenCalledOnce();
    expect(probe.gemini).not.toHaveBeenCalled();
});

it('falls back instead of accepting a truncated Groq repair', async () => {
    probe.create.mockResolvedValue({
        choices: [{ finish_reason: 'length', message: { content: 'Question 1. Partial output...' } }],
    });

    const result = await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(result.success).toBe(true);
    expect(probe.create).toHaveBeenCalledOnce();
    expect(probe.gemini).toHaveBeenCalledOnce();
    expect(result.success && result.data._pipelineDebug?.wasRepaired).toBe(true);
});

it('restores original answers even when AI repair rewrites the section', async () => {
    probe.create.mockResolvedValue({ choices: [{ message: { content: REPAIRED_SECTION } }] });

    const result = await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.answerKey).toEqual({ 1: 'B' });
    expect(result.data.sections[0]?.questions[0]?.correctAnswer).toBe('B');
});

it('runs AI answer inference only when no answer key is present', async () => {
    const noKeySource = [
        'TITLE: English Test',
        'GRADE: 8',
        'PART 1 [TYPE: mcq-grammar]',
        'Choose the best answer.',
        'Question 1. She ______ to school every day.',
        'A. go',
        'B. goes',
        'C. going',
        'D. gone',
    ].join('\n');
    probe.gemini.mockResolvedValue({ success: true, value: '1. B [HIGH]\n99. A [HIGH]' });

    const result = await parseThcsText(noKeySource);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(probe.gemini).toHaveBeenCalledOnce();
    expect(result.data.answerKey).toEqual({ 1: 'B' });
    expect(result.data.answerKey[99]).toBeUndefined();
    expect(result.data._pipelineDebug?.inferredAnswerCount).toBe(1);
});
