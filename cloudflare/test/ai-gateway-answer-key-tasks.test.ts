import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createThcsGemmaWorker } from '../thcs-gemma-worker.js';
import {
  TASK_REGISTRY,
  answerKeyInferTask,
  answerKeyParseTask,
  answerKeySuggestAlternativesTask,
  getTask,
} from '../src/ai-gateway/tasks/index.ts';

interface WorkerTestEnv {
  AI_KEYS: {
    list(options?: { prefix?: string; limit?: number }): Promise<{ keys: Array<{ name: string }> }>;
    delete(key: string): Promise<void>;
  };
  AI_QUOTA_LEDGER: {
    idFromName(name: string): unknown;
    get(id: unknown): {
      createKey(input: unknown): Promise<{ created: boolean; key: { id: string } }>;
    };
  };
}

const cfEnv = env as unknown as WorkerTestEnv;

let ledgerSeq = 0;
function makeIsolatedLedgerBinding() {
  ledgerSeq += 1;
  const uniqueName = `answer-key-tasks-test-${Date.now()}-${ledgerSeq}`;
  return {
    idFromName: () => cfEnv.AI_QUOTA_LEDGER.idFromName(uniqueName),
    get: (id: unknown) => cfEnv.AI_QUOTA_LEDGER.get(id),
    stub: () => cfEnv.AI_QUOTA_LEDGER.get(cfEnv.AI_QUOTA_LEDGER.idFromName(uniqueName)),
  };
}

beforeEach(async () => {
  const list = await cfEnv.AI_KEYS.list({ prefix: 'ai-key:', limit: 100 });
  for (const item of list.keys) {
    await cfEnv.AI_KEYS.delete(item.name);
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Answer-key shared task definitions (§5.1 & §8 Step 3)', () => {
  it('registers all three answerKey.* tasks in TASK_REGISTRY with expected routes, formats, and roles', () => {
    expect(Object.keys(TASK_REGISTRY)).toEqual(
      expect.arrayContaining([
        'answerKey.parse',
        'answerKey.infer',
        'answerKey.suggestAlternatives',
      ]),
    );

    expect(getTask('answerKey.parse')).toBe(answerKeyParseTask);
    expect(answerKeyParseTask).toMatchObject({
      id: 'answerKey.parse',
      route: 'light',
      responseFormat: 'json',
      roles: ['teacher', 'super_admin'],
    });

    expect(getTask('answerKey.infer')).toBe(answerKeyInferTask);
    expect(answerKeyInferTask).toMatchObject({
      id: 'answerKey.infer',
      route: 'heavyThenLight',
      responseFormat: 'json',
      roles: ['teacher', 'super_admin'],
    });

    expect(getTask('answerKey.suggestAlternatives')).toBe(answerKeySuggestAlternativesTask);
    expect(answerKeySuggestAlternativesTask).toMatchObject({
      id: 'answerKey.suggestAlternatives',
      route: 'light',
      responseFormat: 'json',
      roles: ['teacher', 'super_admin'],
    });
  });

  it('validates answerKey.parse inputs strictly and renders bounded prompt', () => {
    expect(answerKeyParseTask.validateInput(null).ok).toBe(false);
    expect(answerKeyParseTask.validateInput({ answerKeyText: '   ', startQuestion: 1, endQuestion: 5 }).ok).toBe(false);
    expect(answerKeyParseTask.validateInput({ answerKeyText: '1. A', startQuestion: 0, endQuestion: 5 }).ok).toBe(false);
    expect(answerKeyParseTask.validateInput({ answerKeyText: '1. A', startQuestion: 1.5, endQuestion: 5 }).ok).toBe(false);
    expect(answerKeyParseTask.validateInput({ answerKeyText: '1. A', startQuestion: 6, endQuestion: 5 }).ok).toBe(false);

    const valid = answerKeyParseTask.validateInput({
      answerKeyText: '  20. A\n21. TRUE\n22. B and D  ',
      startQuestion: 20,
      endQuestion: 22,
    });
    expect(valid).toEqual({
      ok: true,
      value: {
        answerKeyText: '20. A\n21. TRUE\n22. B and D',
        startQuestion: 20,
        endQuestion: 22,
      },
    });

    if (!valid.ok) throw new Error('expected valid input');
    expect(answerKeyParseTask.buildPrompt(valid.value)).toMatchInlineSnapshot(`
      {
        "system": "You are an answer key parser. Extract question-number-to-answer mappings and return only a valid JSON object with no markdown fences or commentary.",
        "user": "Extract the answer key for Questions 20-22 from the text below.

      ANSWER KEY (Questions 20-22):
      """
      20. A
      21. TRUE
      22. B and D
      """

      INSTRUCTIONS:
      1. Map each question number in the range 20 to 22 to its exact answer.
      2. Support numbered formats (1. A, Q1: TRUE, 1-A, | 1 | A |), line-by-line lists, and comma-separated lists (assign unnumbered sequential answers starting from 20).
      3. Preserve exact answer text and casing where meaningful (e.g. TRUE, FALSE, NOT GIVEN, exact completion words).
      4. Ignore any question numbers outside 20-22.
      5. If no answers are found, return an empty "answerKey" object.
      6. For a question with multiple correct selections, preserve them as an array of strings (e.g. ["B", "D"]). Use a string for a single answer.

      OUTPUT (JSON object only, no markdown):
      {
        "answerKey": {
          "20": "A"
        },
        "confidence": 95
      }",
      }
    `);
  });

  it('validates answerKey.infer inputs strictly and preserves passagesText, questions, options, and labeledOptions', () => {
    expect(answerKeyInferTask.validateInput(null).ok).toBe(false);
    expect(answerKeyInferTask.validateInput({ passagesText: '', questions: [{ number: 1, questionText: 'Q' }] }).ok).toBe(false);
    expect(answerKeyInferTask.validateInput({ passagesText: 'Passage', questions: [] }).ok).toBe(false);
    expect(answerKeyInferTask.validateInput({
      passagesText: 'Passage',
      questions: [{ number: 0, questionText: 'Bad number' }],
    }).ok).toBe(false);
    expect(answerKeyInferTask.validateInput({
      passagesText: 'Passage',
      questions: [{ number: 1, questionText: 'Bad options', options: [123] }],
    }).ok).toBe(false);
    expect(answerKeyInferTask.validateInput({
      passagesText: 'Passage',
      questions: [{ number: 1, questionText: 'Bad labeled', labeledOptions: { A: 42 } }],
    }).ok).toBe(false);
    for (const option of ['   ', { label: 'A' }, { label: 1, text: 'Nile' }, { label: 'A', text: 1 }]) {
      expect(answerKeyInferTask.validateInput({
        passagesText: 'Passage',
        questions: [{ number: 1, questionText: 'Bad option', options: [option] }],
      }).ok).toBe(false);
    }

    const valid = answerKeyInferTask.validateInput({
      passagesText: 'The Nile is the longest river in Africa.',
      questions: [
        {
          number: 1,
          questionText: 'Which river is mentioned?',
          type: 'multiple-choice',
          options: [{ label: ' X ', text: ' Amazon ' }, 'Nile', { label: 'B', text: 'Danube' }],
        },
        {
          number: 2,
          questionText: 'Choose the correct continent.',
          labeledOptions: { A: 'Asia', B: 'Africa' },
        },
        {
          number: 3,
          questionText: 'Legacy labeledOptions array shape',
          labeledOptions: [{ label: 'X', text: 'River' }],
        },
      ],
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) throw new Error('expected valid input');

    expect(valid.value.questions[0]?.options).toEqual([
      { label: 'X', text: 'Amazon' }, 'Nile', { label: 'B', text: 'Danube' },
    ]);
    expect(answerKeyInferTask.buildPrompt(valid.value)).toMatchInlineSnapshot(`
      {
        "system": "You are an expert test answer generator. Solve each question using the provided passage content and return only a valid JSON object with no markdown fences or commentary.",
        "user": "Based on the passage content below, determine the CORRECT answers for each question.

      **PASSAGE CONTENT:**
      """
      The Nile is the longest river in Africa.
      """

      **QUESTIONS TO ANSWER:**
      Q1: Which river is mentioned? [Type: multiple-choice]
         Options: X. Amazon | Nile | B. Danube

      Q2: Choose the correct continent.
         Options: A. Asia | B. Africa

      Q3: Legacy labeledOptions array shape
         Options: X. River

      **INSTRUCTIONS:**
      1. Read the passage carefully
      2. For each question, find the correct answer based on the passage content
      3. For multiple-choice: Choose the best option (A, B, C, D, etc.)
      4. For True/False/Not Given: Answer "TRUE", "FALSE", or "NOT GIVEN" based on passage
      5. For Yes/No/Not Given: Answer "YES", "NO", or "NOT GIVEN" based on passage
      6. For completion: Provide the exact word(s) from the passage that fill the blank
      7. For matching: Provide the correct option letter/number
      8. Be precise - use exact wording from passage where applicable

      **OUTPUT (JSON object only, no markdown):**
      {
        "answerKey": {
          "1": "A",
          "2": "TRUE",
          "3": "rivers"
        },
        "confidence": 85
      }

      Generate answers for ALL 3 questions listed above.",
      }
    `);
  });

  it('validates answerKey.suggestAlternatives inputs strictly and preserves sentenceTemplate, sentenceStarter, and keyword', () => {
    expect(answerKeySuggestAlternativesTask.validateInput(null).ok).toBe(false);
    expect(answerKeySuggestAlternativesTask.validateInput({
      originalSentence: '   ',
      existingAnswers: ['went'],
      questionType: 'fill-in',
    }).ok).toBe(false);
    expect(answerKeySuggestAlternativesTask.validateInput({
      originalSentence: 'She ___ to school.',
      existingAnswers: [123],
      questionType: 'fill-in',
    }).ok).toBe(false);
    expect(answerKeySuggestAlternativesTask.validateInput({
      originalSentence: 'She ___ to school.',
      existingAnswers: ['went'],
      questionType: '',
    }).ok).toBe(false);
    expect(answerKeySuggestAlternativesTask.validateInput({
      originalSentence: 'She ___ to school.',
      existingAnswers: ['went'],
      questionType: 'fill-in',
      context: { keyword: 123 },
    }).ok).toBe(false);

    const valid = answerKeySuggestAlternativesTask.validateInput({
      originalSentence: 'Although it rained, they played football.',
      existingAnswers: ['Despite the rain, they played football.'],
      questionType: 'writing',
      context: {
        sentenceTemplate: 'In spite of ___, they played football.',
        sentenceStarter: 'In spite of',
        keyword: 'SPITE',
      },
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) throw new Error('expected valid input');

    expect(answerKeySuggestAlternativesTask.buildPrompt(valid.value)).toMatchInlineSnapshot(`
      {
        "system": "You are an English teacher. Suggest grammatically correct, semantically equivalent alternative answers and return only a valid JSON object with no markdown fences or commentary.",
        "user": "Given this sentence: "Although it rained, they played football."
      And these existing correct answers: "Despite the rain, they played football."
      Sentence template: "In spite of ___, they played football.".
      Sentence starter: "In spite of".
      Keyword to use: "SPITE".

      Suggest 2-3 additional plausible correct answers for a writing English grammar question.
      Only suggest answers that are grammatically correct, semantically equivalent, and not duplicates of the existing answers.

      Respond with a JSON object only (no markdown):
      {
        "suggestions": [
          {"answer": "suggested answer", "confidence": 85}
        ]
      }",
      }
    `);
  });
});

describe('Worker /ai/run dispatch for answerKey.* tasks', () => {
  const makeWorker = () =>
    createThcsGemmaWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: async (header: string | null) =>
          header === 'Bearer valid-token' ? { valid: true, uid: 'user-1' } : { valid: false },
      },
    });

  const baseHeaders = {
    Origin: 'http://localhost:5173',
    Authorization: 'Bearer valid-token',
    'Content-Type': 'application/json',
  };

  it('denies student role and dispatches answerKey.parse (light -> Groq), answerKey.infer (heavyThenLight -> Gemini), and answerKey.suggestAlternatives (light -> Groq)', async () => {
    const worker = makeWorker();
    const ledgerBinding = makeIsolatedLedgerBinding();
    const stub = ledgerBinding.stub();

    await stub.createKey({
      provider: 'groq',
      label: 'Groq Key',
      key: 'gsk_answer_key_dispatch_test_1234',
      createdBy: 'admin',
    });
    await stub.createKey({
      provider: 'gemini',
      label: 'Gemini Key',
      key: 'AIzaSyAnswerKeyDispatchTest12345',
      createdBy: 'admin',
    });

    const workerEnv = {
      FIREBASE_DB_URL: 'https://example.firebaseio.test',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      GEMINI_RELAY_TOKEN: 'relay-token-abc',
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
    };

    // 1. Student is denied for all three answerKey.* tasks
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'student', status: 'active' })));
    for (const [taskId, input] of [
      ['answerKey.parse', { answerKeyText: '1. A', startQuestion: 1, endQuestion: 1 }],
      ['answerKey.infer', { passagesText: 'Text', questions: [{ number: 1, questionText: 'Q?' }] }],
      ['answerKey.suggestAlternatives', { originalSentence: 'He ___', existingAnswers: ['ran'], questionType: 'fill-in' }],
    ] as const) {
      const denied = await worker.fetch(
        new Request('https://worker.example/ai/run', {
          method: 'POST',
          headers: baseHeaders,
          body: JSON.stringify({ taskId, input }),
        }),
        workerEnv,
      );
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: 'denied', meta: { attempts: [] } });
    }

    // 2. Teacher succeeds on all three tasks with expected primary provider routes
    const providerUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes('firebase')) {
          return Response.json({ role: 'teacher', status: 'active' });
        }
        providerUrls.push(href);
        if (href.includes('groq.com')) {
          return Response.json({
            choices: [{
              finish_reason: 'stop',
              message: { content: JSON.stringify({ answerKey: { '1': 'A' }, confidence: 95, suggestions: [{ answer: 'walked', confidence: 90 }] }) },
            }],
          });
        }
        return Response.json({
          candidates: [{
            finishReason: 'STOP',
            content: { parts: [{ text: JSON.stringify({ answerKey: { '1': 'Nile' }, confidence: 92 }) }] },
          }],
        });
      }),
    );

    const parseRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          taskId: 'answerKey.parse',
          input: { answerKeyText: '1. A', startQuestion: 1, endQuestion: 1 },
        }),
      }),
      workerEnv,
    );
    expect(parseRes.status).toBe(200);
    expect((await parseRes.json() as { meta: { model: string } }).meta.model).toBe('groq/qwen3.8-27b');

    const inferRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          taskId: 'answerKey.infer',
          input: {
            passagesText: 'The Nile flows north.',
            questions: [{ number: 1, questionText: 'Which river flows north?' }],
          },
        }),
      }),
      workerEnv,
    );
    expect(inferRes.status).toBe(200);
    expect((await inferRes.json() as { meta: { model: string } }).meta.model).toBe('gemini/gemini-3.5-flash-lite');

    const suggestRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          taskId: 'answerKey.suggestAlternatives',
          input: {
            originalSentence: 'She ___ home.',
            existingAnswers: ['went'],
            questionType: 'fill-in',
          },
        }),
      }),
      workerEnv,
    );
    expect(suggestRes.status).toBe(200);
    expect((await suggestRes.json() as { meta: { model: string } }).meta.model).toBe('groq/qwen3.8-27b');

    expect(providerUrls[0]).toContain('groq.com');
    expect(providerUrls[1]).toContain('luyentap-gemini-relay.vercel.app');
    expect(providerUrls[2]).toContain('groq.com');
  });
});
