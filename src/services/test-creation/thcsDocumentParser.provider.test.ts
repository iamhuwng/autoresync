import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fetchMock = vi.fn();

vi.mock('firebase/auth', () => ({
    getAuth: () => ({
        currentUser: {
            uid: 'teacher-1',
            getIdToken: async () => 'firebase-token',
        },
    }),
}));

import { parseThcsText } from './thcsDocumentParser.service';
import { DEFAULT_MAX_SESSION_AI_CALLS } from './thcs-retry-manager';
import {
    INBOUND_MAX_BYTES,
    thcsAnswerInferenceTask,
    utf8ByteLength,
} from '../../../cloudflare/src/ai-gateway/tasks/index.ts';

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
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

it('makes zero /ai/run calls on clean canonical Step 0 input with an answer key', async () => {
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
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.data.sections).toHaveLength(1);
    expect(result.data.sections[0]?.name).toBe('MULTIPLE CHOICE QUESTIONS');
    expect(result.data.sections[0]?.detectedType).toBe('mcq-grammar');
    expect(result.data.sections[0]?.questions[0]?.correctAnswer).toBe('B');
});

it('dispatches thcs.repair to POST /ai/run (never /thcs/gemma) and retries with cumulative exclude on truncated response', async () => {
    fetchMock
        .mockResolvedValueOnce(
            Response.json(
                {
                    error: 'truncated',
                    meta: { attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'truncated' }] },
                },
                { status: 422 },
            ),
        )
        .mockResolvedValueOnce(
            Response.json({
                text: REPAIRED_SECTION,
                meta: {
                    provider: 'workers-ai',
                    model: 'cf/gemma-4-26b-a4b-it',
                    taskVersion: 1,
                    attempts: [{ model: 'cf/gemma-4-26b-a4b-it', outcome: 'ok' }],
                },
            }),
        );

    const result = await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([url]) => String(url) === 'https://ai-worker.example/ai/run')).toBe(true);

    const call1 = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    const call2 = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(call1).toMatchObject({ taskId: 'thcs.repair', input: { scope: 'section' } });
    expect(call1.exclude).toBeUndefined();
    expect(call2).toMatchObject({
        taskId: 'thcs.repair',
        input: { scope: 'section' },
        exclude: ['groq/qwen3.8-27b'],
    });
    expect(result.data._pipelineDebug?.wasRepaired).toBe(true);
    expect(result.data.sections[0]?.questions[0]?.options).toEqual(['go', 'goes', 'going', 'gone']);
    expect(result.data.answerKey).toEqual({ 1: 'B' });
});

it('retries with cumulative deduplicated exclude when earlier models fail domain validation', async () => {
    fetchMock
        .mockResolvedValueOnce(
            Response.json({
                text: DEFECTIVE_MCQ_SOURCE, // unchanged -> rejected by repair fidelity validator
                meta: {
                    provider: 'groq',
                    model: 'groq/qwen3.8-27b',
                    taskVersion: 1,
                    attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
                },
            }),
        )
        .mockResolvedValueOnce(
            Response.json({
                text: 'not valid structure', // rejected
                meta: {
                    provider: 'workers-ai',
                    model: 'cf/gemma-4-26b-a4b-it',
                    taskVersion: 1,
                    attempts: [
                        { model: 'cf/gemma-4-26b-a4b-it', outcome: 'server' },
                        { model: 'cf/gemma-4-26b-a4b-it', outcome: 'ok' },
                    ],
                },
            }),
        )
        .mockResolvedValueOnce(
            Response.json({
                text: REPAIRED_SECTION,
                meta: {
                    provider: 'gemini',
                    model: 'gemini/gemini-3.5-flash-lite',
                    taskVersion: 1,
                    attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' }],
                },
            }),
        );

    const result = await parseThcsText(DEFECTIVE_MCQ_SOURCE);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).exclude).toEqual(['groq/qwen3.8-27b']);
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)).exclude).toEqual([
        'groq/qwen3.8-27b',
        'cf/gemma-4-26b-a4b-it',
    ]);
    expect(result.data._pipelineDebug?.wasRepaired).toBe(true);
});

it('runs thcs.answerInference via /ai/run only when no answer key is present and filters out-of-range answers', async () => {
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

    fetchMock.mockResolvedValueOnce(
        Response.json({
            text: '1. B [HIGH]\n99. A [HIGH]',
            meta: {
                provider: 'gemini',
                model: 'gemini/gemini-3.5-flash-lite',
                taskVersion: 1,
                attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' }],
            },
        }),
    );

    const result = await parseThcsText(noKeySource);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(fetchMock).toHaveBeenCalledOnce();
    const reqBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(reqBody.taskId).toBe('thcs.answerInference');
    expect(result.data.answerKey).toEqual({ 1: 'B' });
    expect(result.data.answerKey[99]).toBeUndefined();
    expect(result.data._pipelineDebug?.inferredAnswerCount).toBe(1);
});

it('keeps shared passage context small on the wire and submits questions numbered zero', async () => {
    const passage = `Birds build nests in trees. ${'They collect twigs and grass. '.repeat(320).trim()}`;
    const source = [
        'TITLE: Reading Test',
        'GRADE: 9',
        'PART 1 [TYPE: reading-comprehension]',
        'Read the following passage and choose the best answer.',
        'PASSAGE:',
        passage,
        ...Array.from({ length: 21 }, (_, number) => `Question ${number}. Where do birds build nests?\nA. In water\nB. In trees`),
    ].join('\n');

    fetchMock.mockResolvedValueOnce(Response.json({
        text: '0. B [HIGH]\n1. B [HIGH]',
        meta: { provider: 'gemini', model: 'gemini/gemini-3.5-flash-lite', taskVersion: 1, attempts: [] },
    }));

    const result = await parseThcsText(source);
    expect(result.success && result.data.answerKey).toEqual({ 0: 'B', 1: 'B' });
    expect(fetchMock).toHaveBeenCalledOnce();
    const body = String(fetchMock.mock.calls[0]?.[1]?.body);
    expect(utf8ByteLength(body)).toBeLessThan(INBOUND_MAX_BYTES);
    expect(body.match(/Birds build nests in trees/g)).toHaveLength(1);
    const { taskId, input } = JSON.parse(body);
    expect(taskId).toBe('thcs.answerInference');
    const validated = thcsAnswerInferenceTask.validateInput(input);
    if (!validated.ok) throw new Error(validated.message);
    const { user } = thcsAnswerInferenceTask.buildPrompt(validated.value);
    expect(user.match(/\[Context for Question \d+\]/g)).toEqual(['[Context for Question 0]']);
    expect(user).toContain(`${passage.slice(0, 2_500)}...`);
    expect(user).toContain('Question 20. Where do birds build nests?');
});

it('bounds total /ai/run calls across compromise, repair, and answer inference to DEFAULT_MAX_SESSION_AI_CALLS (12)', async () => {
    const multiSection = [
        'TITLE: Heavy Multi Defect Test',
        'GRADE: 9',
        'PART 1',
        'Decide whether the statements are True or False.',
        'PASSAGE:',
        'Fish live in water.',
        'Question 1. Fish can swim.',
        ...Array.from({ length: 3 }, (_, idx) => [
            `PART ${idx + 2} [TYPE: mcq-grammar]`,
            'Choose the best answer.',
            `Question ${idx + 2}. She ______ every day.`,
        ].join('\n')),
        'PART 5 [TYPE: mcq-grammar]',
        'Choose the best answer.',
        'Question 5. They ______ home.',
        'A. go', 'B. goes', 'C. going', 'D. gone',
    ].join('\n');

    const lightModels = ['groq/qwen3.8-27b', 'cf/gemma-4-26b-a4b-it', 'gemini/gemini-3.5-flash-lite'];
    const taskIds: string[] = [];
    fetchMock.mockImplementation(async (_url, init) => {
        const { taskId, input, exclude = [] } = JSON.parse(String(init.body));
        taskIds.push(taskId);
        if (taskId === 'thcs.compromise') {
            const model = lightModels[0];
            return Response.json({
                text: 'PART 1 [TYPE: reading-comprehension]\nPASSAGE:\nFish live in water.\nQuestion 1. Fish can swim.\nA. True\nB. False',
                meta: { provider: 'groq', model, taskVersion: 1, attempts: [{ model, outcome: 'ok' }] },
            });
        }

        const candidates = taskId === 'thcs.answerInference' ? [...lightModels].reverse() : lightModels;
        const model = candidates.find(candidate => !exclude.includes(candidate));
        if (!model || (taskId === 'thcs.repair' && input.text.includes('Question 4.') && exclude.length > 0)) {
            return Response.json({ error: 'unavailable', meta: { attempts: [] } }, { status: 503 });
        }
        return Response.json({
            error: 'truncated', meta: { attempts: [{ model, outcome: 'truncated' }] },
        }, { status: 422 });
    });

    const result = await parseThcsText(multiSection);
    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(DEFAULT_MAX_SESSION_AI_CALLS);
    expect(taskIds).toEqual(['thcs.compromise', ...Array(10).fill('thcs.repair'), 'thcs.answerInference']);
});
