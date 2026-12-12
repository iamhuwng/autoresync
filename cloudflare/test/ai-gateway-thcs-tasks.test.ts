import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createThcsGemmaWorker } from '../thcs-gemma-worker.js';
import {
  TASK_REGISTRY,
  getTask,
  thcsAnswerInferenceTask,
  thcsCompromiseTask,
  thcsRepairTask,
  listeningImportTask,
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
  const uniqueName = `thcs-tasks-test-${Date.now()}-${ledgerSeq}`;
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

describe('Listening import gateway task', () => {
  it('owns bounded input validation and prompt construction', () => {
    expect(listeningImportTask.validateInput({ partNumber: 1, sourceText: 'Questions 1-10' }).ok).toBe(true);
    expect(listeningImportTask.validateInput({ partNumber: 1, sourceText: 'Q1', prompt: 'override' }).ok).toBe(false);
    expect(listeningImportTask.validateInput({ partNumber: 1, sourceText: 'Q1', expectedQuestions: { start: 0, end: 10 } }).ok).toBe(false);
    expect(listeningImportTask.validateInput({ partNumber: 1, sourceText: 'Q1', repairErrors: ['x'.repeat(301)] }).ok).toBe(false);
    expect(listeningImportTask.validateInput({ partNumber: 1, sourceText: 'Q1', repairErrors: ['Fix Q1'] }).ok).toBe(true);

    const valid = listeningImportTask.validateInput({
      partNumber: 2,
      sourceText: 'Part 2: Question 11. The museum opens at ____.',
      answerKeyText: '11. 9 am',
      expectedQuestions: { start: 11, end: 20 },
      previousOutput: '{"schema":"lisv2-import-v1"}',
      repairErrors: ['Missing {{11}}'],
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) throw new Error('expected valid listening import input');
    const rendered = listeningImportTask.buildPrompt(valid.value);
    expect(rendered.system).toContain('SOURCE_EXPECTATIONS:');
    expect(rendered.system).toContain('Questions 11-20');
    expect(rendered.user).toContain('<SOURCE_TEXT>');
    expect(rendered.user).toContain('<TEACHER_ANSWER_KEY>');
    expect(rendered.user).toContain('<PREVIOUS_OUTPUT>');
    expect(rendered.user).toContain('FIX THESE VALIDATION ERRORS');
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('THCS shared task definitions (§5.1 & §8 Step 4)', () => {
  it('registers thcs.repair, thcs.compromise, and thcs.answerInference with expected routes, formats, and roles', () => {
    expect(Object.keys(TASK_REGISTRY)).toEqual(
      expect.arrayContaining([
        'thcs.repair',
        'thcs.compromise',
        'thcs.answerInference',
      ]),
    );

    expect(getTask('thcs.repair')).toBe(thcsRepairTask);
    expect(thcsRepairTask).toMatchObject({
      id: 'thcs.repair',
      route: 'light',
      responseFormat: 'text',
      roles: ['teacher', 'super_admin'],
    });

    expect(getTask('thcs.compromise')).toBe(thcsCompromiseTask);
    expect(thcsCompromiseTask).toMatchObject({
      id: 'thcs.compromise',
      route: 'light',
      responseFormat: 'text',
      roles: ['teacher', 'super_admin'],
    });

    expect(getTask('thcs.answerInference')).toBe(thcsAnswerInferenceTask);
    expect(thcsAnswerInferenceTask).toMatchObject({
      id: 'thcs.answerInference',
      route: 'heavyThenLight',
      responseFormat: 'text',
      roles: ['teacher', 'super_admin'],
    });
  });

  it('validates thcs.repair inputs strictly and matches rendered prompt snapshots for section and document scopes', () => {
    expect(thcsRepairTask.validateInput(null).ok).toBe(false);
    expect(thcsRepairTask.validateInput({ scope: 'other', text: 'x', defects: [{ code: 'C', message: 'M' }] }).ok).toBe(false);
    expect(thcsRepairTask.validateInput({ scope: 'section', text: '   ', defects: [{ code: 'C', message: 'M' }] }).ok).toBe(false);
    expect(thcsRepairTask.validateInput({ scope: 'section', text: 'Part 1', defects: [] }).ok).toBe(false);
    expect(thcsRepairTask.validateInput({ scope: 'section', text: 'Part 1', defects: [{ code: '', message: 'M' }] }).ok).toBe(false);

    const sectionValid = thcsRepairTask.validateInput({
      scope: 'section',
      text: 'PART 1 [TYPE: mcq-grammar]\nQuestion 1. She ______ home.\nA. go\nC. goes',
      defects: [{ code: 'INVALID_OPTION_LABELS', message: 'Option labels are non-contiguous (A, C).' }],
    });
    expect(sectionValid.ok).toBe(true);
    if (!sectionValid.ok) throw new Error('expected valid section repair input');

    expect(thcsRepairTask.buildPrompt(sectionValid.value)).toMatchInlineSnapshot(`
      {
        "system": "You are a strict formatting repair assistant for Vietnamese THCS/THPT English tests. Fix ONLY the structural formatting issues listed without altering content, answers, or [TYPE: ...] tags. Return plain text only.",
        "user": "Repair ONLY the formatting defects in this Vietnamese English test section so it follows Step 0 plain-text grammar.

      === DEFECTS TO FIX ===
      1. [INVALID_OPTION_LABELS] Option labels are non-contiguous (A, C).

      === REQUIRED STEP 0 GRAMMAR ===
      - Keep the exact section header and any [TYPE: ...] tag UNCHANGED (do NOT remove, split, or merge sections).
      - Put reading passage text after a line containing only "PASSAGE:" and before the first "Question N.".
      - Start every question on its own line: "Question N. <question text>" (keep original question numbers and wording verbatim).
      - Put every MCQ option on its own line with contiguous labels: "A. ...", "B. ...", "C. ...", "D. ...".
      - Preserve all markers (**bold**, __underline__, {{braces}}, [WORD BANK: ...], [Figure: ...]) and all Vietnamese diacritics verbatim.
      - Do NOT invent, rewrite, or drop questions, options, or passages; output plain text only with no markdown code fences.

      === SECTION TEXT ===
      PART 1 [TYPE: mcq-grammar]
      Question 1. She ______ home.
      A. go
      C. goes",
      }
    `);

    const docValid = thcsRepairTask.validateInput({
      scope: 'document',
      text: 'TITLE: Demo\nGRADE: 9\nPART 1 [TYPE: mcq-grammar]\nQuestion 1. Hi',
      defects: [{ code: 'MISSING_SOURCE_QUESTIONS', message: 'Question 2 was not parsed.' }],
    });
    expect(docValid.ok).toBe(true);
    if (!docValid.ok) throw new Error('expected valid document repair input');

    expect(thcsRepairTask.buildPrompt(docValid.value)).toMatchInlineSnapshot(`
      {
        "system": "You are a strict formatting repair assistant for Vietnamese THCS/THPT English tests. Fix ONLY the structural formatting issues listed without altering content, answers, or [TYPE: ...] tags. Return plain text only.",
        "user": "Repair ONLY the formatting defects in this Vietnamese English test document so it follows Step 0 plain-text grammar.

      === DEFECTS TO FIX ===
      1. [MISSING_SOURCE_QUESTIONS] Question 2 was not parsed.

      === REQUIRED STEP 0 GRAMMAR ===
      - Keep metadata lines (TITLE:, GRADE:, DURATION:, EXAM TYPE:) and every [TYPE: ...] tag UNCHANGED.
      - Keep the exact same section structure — do NOT add, remove, or reorder sections.
      - Start every reading passage with a standalone "PASSAGE:" line before its questions.
      - Start every question on its own line: "Question N. <text>" (preserve all original question numbers and wording verbatim).
      - Put every MCQ option on its own line with contiguous labels: "A. ...", "B. ...", "C. ...", "D. ...".
      - Do NOT invent or change answers.
      - Preserve all markers (**bold**, __underline__, {{braces}}, [WORD BANK: ...], [Figure: ...]) and all Vietnamese diacritics verbatim.
      - Output plain text only, with no markdown code fences and no commentary.

      === DOCUMENT TEXT ===
      TITLE: Demo
      GRADE: 9
      PART 1 [TYPE: mcq-grammar]
      Question 1. Hi",
      }
    `);
  });

  it('validates thcs.compromise inputs strictly and matches rendered prompt snapshots', () => {
    expect(thcsCompromiseTask.validateInput(null).ok).toBe(false);
    expect(thcsCompromiseTask.validateInput({ route: 'picture-description-open', sectionText: 'x', originalContextLength: 10 }).ok).toBe(false);
    expect(thcsCompromiseTask.validateInput({ route: 'unknown', sectionText: 'x', originalContextLength: 10 }).ok).toBe(false);
    expect(thcsCompromiseTask.validateInput({ route: 'true-false', sectionText: '  ', originalContextLength: 10 }).ok).toBe(false);
    expect(thcsCompromiseTask.validateInput({ route: 'true-false', sectionText: 'Q1', originalContextLength: -1 }).ok).toBe(false);

    const tfValid = thcsCompromiseTask.validateInput({
      route: 'true-false',
      sectionText: 'PART 1\nDecide True or False.\nPASSAGE:\nMinh lives in Hue.\nQuestion 1. Minh lives in Hue.',
      originalContextLength: 140,
    });
    expect(tfValid.ok).toBe(true);
    if (!tfValid.ok) throw new Error('expected valid compromise input');

    expect(thcsCompromiseTask.buildPrompt(tfValid.value)).toMatchInlineSnapshot(`
      {
        "system": "You are an expert at converting Vietnamese THCS English test question types.",
        "user": "Convert this true-false section into reading-comprehension format for a Vietnamese THCS English test.
      Put [TYPE: reading-comprehension] at the end of the section header line.

      === SECTION TO CONVERT ===
      PART 1
      Decide True or False.
      PASSAGE:
      Minh lives in Hue.
      Question 1. Minh lives in Hue.

      === CONVERSION RULES ===
      Convert True/False/Not Given into MCQ. Each statement becomes a question with A. True, B. False, and (only if Not Given applies) C. Not Given.

      === EXAMPLE ===
      Question 1. Minh lives in Hue.
      A. True
      B. False
      C. Not Given

      === CONSTRAINTS ===
      Preserve the original statement verbatim. Do not invent duplicate options.
      Fields to preserve: passage, statements
      Keep original question numbers. Output plain text only (no markdown code blocks).

      === OUTPUT FORMAT ===
      [Converted section text with [TYPE: reading-comprehension] on header]

      --- REASONING ---
      ORIGINAL_TYPE: true-false
      CONVERTED_TYPE: reading-comprehension
      PRESERVED: [what was kept]
      LOST: [what was adapted/dropped]
      CONFIDENCE: [high/medium/low]
      TEACHER_NOTES: [suggestions for teacher review]

      (Original context length: 140 chars)",
      }
    `);

    const altValid = thcsCompromiseTask.validateInput({
      route: 'matching-alt',
      sectionText: 'PART 1\nMatch A with B.\nQuestion 1. Happy\na. sad\nb. glad',
      originalContextLength: 90,
    });
    expect(altValid.ok).toBe(true);
    if (!altValid.ok) throw new Error('expected valid matching-alt input');
    expect(thcsCompromiseTask.buildPrompt(altValid.value).user).toContain('ORIGINAL_TYPE: matching-alt');
    expect(thcsCompromiseTask.buildPrompt(altValid.value).user).toContain('CONVERTED_TYPE: verb-form');
  });

  it('validates thcs.answerInference inputs strictly and matches rendered prompt snapshot (including passage & per-question context)', () => {
    expect(thcsAnswerInferenceTask.validateInput(null).ok).toBe(false);
    expect(thcsAnswerInferenceTask.validateInput({ sections: [] }).ok).toBe(false);
    expect(thcsAnswerInferenceTask.validateInput({
      sections: [{ name: 'P1', questions: [] }],
    }).ok).toBe(false);
    expect(thcsAnswerInferenceTask.validateInput({
      sections: [{ name: 'P1', questions: [{ number: 1, text: 'Q', options: [{ letter: 'A', text: 'Only one' }] }] }],
    }).ok).toBe(false);
    expect(thcsAnswerInferenceTask.validateInput({
      sections: [{ name: 'P1', questions: [{ number: 1, text: 'Q', options: [{ letter: 'Z', text: 'Bad letter' }, { letter: 'B', text: 'Ok' }] }] }],
    }).ok).toBe(false);

    const valid = thcsAnswerInferenceTask.validateInput({
      sections: [
        {
          name: 'READING',
          passageText: 'Water boils at 100 degrees Celsius.',
          questions: [
            {
              number: 1,
              text: 'At what temperature does water boil?',
              options: [
                { letter: 'A', text: '50 degrees' },
                { letter: 'B', text: '100 degrees' },
              ],
            },
          ],
        },
        {
          name: 'SIGNS',
          questions: [
            {
              number: 2,
              text: 'What does the sign mean?',
              passageContext: 'NO PARKING',
              options: [
                { letter: 'A', text: 'Do not park' },
                { letter: 'B', text: 'Park free' },
              ],
            },
          ],
        },
      ],
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) throw new Error('expected valid answerInference input');

    expect(thcsAnswerInferenceTask.buildPrompt(valid.value)).toMatchInlineSnapshot(`
      {
        "system": "You are an expert English teacher grading a Vietnamese THCS/THPT English test. Answer each multiple-choice question accurately.",
        "user": "Below are multiple-choice questions from a Vietnamese THCS/THPT English test.
      For each question, identify the CORRECT answer using ONLY one of the option letters shown for that question.

      Output format — one line per question, nothing else:
        <number>. <letter> [<confidence>]
        confidence = HIGH | MEDIUM | LOW

      RULES:
      - Only answer questions listed below
      - If you cannot determine the answer confidently, output: <number>. ? [LOW]
      - Do NOT add explanations or commentary — only the answer lines

      --- QUESTIONS ---

      [Passage: READING]
      Water boils at 100 degrees Celsius.

      Question 1. At what temperature does water boil?
        A. 50 degrees
        B. 100 degrees

      [Context for Question 2]
      NO PARKING

      Question 2. What does the sign mean?
        A. Do not park
        B. Park free
      ",
      }
    `);

    // Verify 2,500-char context truncation
    const longPassage = 'A'.repeat(3_000);
    const truncated = thcsAnswerInferenceTask.buildPrompt({
      sections: [
        {
          name: 'LONG',
          passageText: longPassage,
          questions: [
            {
              number: 1,
              text: 'Test?',
              options: [
                { letter: 'A', text: 'Yes' },
                { letter: 'B', text: 'No' },
              ],
            },
          ],
        },
      ],
    });
    expect(truncated.user).toContain(`${'A'.repeat(2_500)}...`);
    expect(truncated.user).not.toContain('A'.repeat(2_501));
  });
});

describe('Worker /ai/run dispatch for thcs.* tasks', () => {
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

  it('denies student role, dispatches repair/compromise on light and answerInference on heavyThenLight, and supports exclude + truncated retry', async () => {
    const worker = makeWorker();
    const ledgerBinding = makeIsolatedLedgerBinding();
    const stub = ledgerBinding.stub();

    await stub.createKey({
      provider: 'groq',
      label: 'Groq THCS Key',
      key: 'gsk_thcs_dispatch_test_secret_1234',
      createdBy: 'admin',
    });
    await stub.createKey({
      provider: 'gemini',
      label: 'Gemini THCS Key',
      key: 'AIzaSyThcsDispatchTestSecret12345',
      createdBy: 'admin',
    });

    const workersAiRun = vi.fn(async () => ({
      choices: [{ finish_reason: 'stop', message: { content: 'PART 1 [TYPE: mcq-grammar]\nQuestion 1. Fixed by Gemma\nA. a\nB. b' } }],
    }));

    const workerEnv = {
      FIREBASE_DB_URL: 'https://example.firebaseio.test',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      GEMINI_RELAY_TOKEN: 'relay-token-thcs',
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
      AI: { run: workersAiRun },
    };

    // 1. Student is denied for all three thcs.* tasks
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'student', status: 'active' })));
    for (const [taskId, input] of [
      ['thcs.repair', { scope: 'section', text: 'Part 1', defects: [{ code: 'D', message: 'M' }] }],
      ['thcs.compromise', { route: 'true-false', sectionText: 'Part 1', originalContextLength: 10 }],
      ['thcs.answerInference', { sections: [{ name: 'P1', questions: [{ number: 1, text: 'Q', options: [{ letter: 'A', text: 'a' }, { letter: 'B', text: 'b' }] }] }] }],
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

    // 2. Teacher calls thcs.repair -> Groq truncates (422 truncated), then caller retries with exclude -> Gemma succeeds!
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes('firebase')) {
          return Response.json({ role: 'teacher', status: 'active' });
        }
        if (href.includes('groq.com')) {
          return Response.json({
            choices: [{ finish_reason: 'length', message: { content: 'Partial...' } }],
          });
        }
        return Response.json({
          candidates: [{
            finishReason: 'STOP',
            content: { parts: [{ text: '1. B [HIGH]' }] },
          }],
        });
      }),
    );

    const repairInput = {
      scope: 'section',
      text: 'PART 1 [TYPE: mcq-grammar]\nQuestion 1. She ______ home.',
      defects: [{ code: 'MISSING_OPTIONS', message: 'Missing options' }],
    };

    const truncRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ taskId: 'thcs.repair', input: repairInput }),
      }),
      workerEnv,
    );
    expect(truncRes.status).toBe(422);
    expect(await truncRes.json()).toEqual({
      error: 'truncated',
      meta: { attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'truncated' }] },
    });

    const retryRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          taskId: 'thcs.repair',
          input: repairInput,
          exclude: ['groq/qwen3.8-27b'],
        }),
      }),
      workerEnv,
    );
    expect(retryRes.status).toBe(200);
    expect(await retryRes.json()).toMatchObject({
      text: expect.stringContaining('Fixed by Gemma'),
      meta: {
        provider: 'workers-ai',
        model: 'cf/gemma-4-26b-a4b-it',
      },
    });
    expect(workersAiRun).toHaveBeenCalledOnce();

    // 3. thcs.answerInference routes on heavyThenLight -> Gemini first!
    const inferRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          taskId: 'thcs.answerInference',
          input: {
            sections: [
              {
                name: 'PART 1',
                questions: [
                  {
                    number: 1,
                    text: 'She ______ home.',
                    options: [
                      { letter: 'A', text: 'go' },
                      { letter: 'B', text: 'goes' },
                    ],
                  },
                ],
              },
            ],
          },
        }),
      }),
      workerEnv,
    );
    expect(inferRes.status).toBe(200);
    expect(await inferRes.json()).toMatchObject({
      text: '1. B [HIGH]',
      meta: {
        provider: 'gemini',
        model: 'gemini/gemini-3.5-flash-lite',
      },
    });

    // 4. Exhausted exclude list returns 503 unavailable
    const exhaustedRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          taskId: 'thcs.compromise',
          input: { route: 'true-false', sectionText: 'PART 1\nQuestion 1. Hi', originalContextLength: 20 },
          exclude: ['groq/qwen3.8-27b', 'cf/gemma-4-26b-a4b-it', 'gemini/gemini-3.5-flash-lite'],
        }),
      }),
      workerEnv,
    );
    expect(exhaustedRes.status).toBe(503);
    expect(await exhaustedRes.json()).toEqual({ error: 'unavailable', meta: { attempts: [] } });
  });
});
