import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertValidReadingV2CanonicalDocument } from './readingV2ContractGuards.service';
import {
  generateReadingV2AutoImportCandidate,
  type ReadingV2AutoV4Extractor,
} from './readingV2AutoImport.service';
import type { AiRunMetaSuccess } from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import { normalizeReadingV2ImportCandidate } from './readingV2ImportNormalization.service';
import { generateReadingV2StudentSafeProjection } from './readingV2Projection.service';
import { validateReadingV2Draft } from './readingV2Validation.service';
import { publishReadingV2StudioDraft, resolveReadingV2StudioWorkflowContext } from './readingV2StudioWorkflow.service';

vi.mock('../firebase', () => ({ database: {} }));
vi.mock('firebase/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('firebase/auth')>(),
  getAuth: () => ({ currentUser: { getIdToken: async () => 'fixture-id-token' } }),
}));

const rawSourceWithAnswerKey = [
  'READING PASSAGE 1',
  'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
  'It has a second sentence to avoid being too tiny for guardrails.',
  '',
  'Questions 1-2',
  'Do the following statements agree with the information given in Reading Passage 1?',
  '1 The first statement is supported by the passage.',
  '2 The second statement is contradicted by the passage.',
  '',
  'Answers',
  '1 TRUE',
  '2 FALSE',
].join('\n');

const rawSourceWithBookStyleAnswerKey = [
  'READING PASSAGE 3',
  'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
  'It has a second sentence to avoid being too tiny for guardrails.',
  '',
  '31 Jefferson taught at the University of Virginia.',
  '32 By today standards, Monticello appears quite a small house for a famous person.',
  '',
  'Questions 33-39',
  'Complete the table below.',
  'Write NO MORE THAN TWO WORDS OR A DATE for each answer.',
  '1768 The mountaintop 33 ... to prepare for the building of Monticello.',
  '39 ... The death of Jefferson.',
  '',
  'Question 40',
  'Which plan shows the stages in which Monticello was built?',
  '',
  'Reading Test 66',
  'Reading Test 68',
  '',
  'Answer Reading Test 67',
  '',
  'Passage 1',
  '1. D',
  '2. B',
  '',
  'Passage 2',
  '23. YES',
  '24. NOT GIVEN',
  '',
  'Passage 3',
  '31. NOT GIVEN',
  '32. TRUE',
  '33. was level(led)',
  '34. bricks',
  '35. South Pavilion (capitals optional)',
  '36. 1796',
  '37. doors',
  '38. roof',
  '39. 1826',
  '40. A',
].join('\n');

const rawSourceWithUnheadedAnswerKey = [
  'READING PASSAGE 1',
  'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
  'It has a second sentence to avoid being too tiny for guardrails.',
  '',
  'Questions 1-10',
  'Choose the correct letter, A, B, C or D.',
  '1 Which option is correct?',
  '2 Which option is correct?',
  '3 Which option is correct?',
  '4 Which option is correct?',
  '5 Which option is correct?',
  '6 Which option is correct?',
  '7 Which option is correct?',
  '8 Which option is correct?',
  '9 Which option is correct?',
  '10 Which option is correct?',
  '',
  '1 D',
  '2 B',
  '3 TRUE',
  '4 NOT GIVEN',
  '5 was levelled',
  '6 bricks',
  '7 South Pavilion',
  '8 1796',
  '9 roof',
  '10 A',
].join('\n');

const rawSourceWithNumberedQuestionsOnly = [
  'READING PASSAGE 3',
  'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
  'It has a second sentence to avoid being too tiny for guardrails.',
  '',
  'Answers must be written in boxes on your answer sheet.',
  '31 Jefferson taught at the University of Virginia.',
  '32 By today standards, Monticello appears quite a small house for a famous person.',
  '33 The mountaintop .......... to prepare for the building of Monticello.',
  '34 .......... were made by Jefferson slaves.',
  '35 Jefferson began to live in the .......... .',
  '36 .......... -1807',
  '37 automatic .......... , and delivery systems.',
  '38 The .......... was covered with long-lasting material.',
  '39 ..........',
  '40 Which plan shows the stages in which Monticello was built?',
].join('\n');

const syntheticPassageText = (passageNumber: number): string => [
  `READING PASSAGE ${passageNumber}`,
  `Synthetic passage ${passageNumber} paragraph A has enough teacher source text for Auto import ledger validation.`,
  `Synthetic passage ${passageNumber} paragraph B preserves a source-only fixture without copyrighted reading content.`,
].join('\n');

const syntheticQuestions = (start: number, end: number): string => [
  `Questions ${start}-${end}`,
  'Complete the synthetic IELTS Reading task.',
  ...Array.from({ length: end - start + 1 }, (_, index) => `${start + index} Synthetic question ${start + index} ___.`),
].join('\n');

const syntheticAnswers = (start: number, end: number): string =>
  Array.from({ length: end - start + 1 }, (_, index) => `${start + index} TRUE`).join('\n');

const rawThreePassageSourceWithAnswerKey = [
  syntheticPassageText(1),
  syntheticQuestions(1, 13),
  syntheticPassageText(2),
  syntheticQuestions(14, 26),
  syntheticPassageText(3),
  syntheticQuestions(27, 40),
  'Answers',
  syntheticAnswers(1, 40),
].join('\n\n');

const readingStageMeta: AiRunMetaSuccess = {
  provider: 'gemini',
  model: 'gemini/gemini-3.5-flash-lite',
  taskVersion: 1,
  attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' }],
};

const fullTestRanges = [
  { passage: 1, start: 1, end: 13 },
  { passage: 2, start: 14, end: 26 },
  { passage: 3, start: 27, end: 40 },
];

const gatewayReply = (text: string): Response => Response.json({ text, meta: readingStageMeta });

async function successfulStageReply(stage: ReadingV2AutoV4Extractor[keyof ReadingV2AutoV4Extractor]) {
  const result = await stage('');
  if (!result.ok) throw new Error('Expected a successful staged extraction fixture.');
  return gatewayReply(JSON.stringify(result.data));
}

const rangeExtractorFor = (
  ranges: readonly { passage: number; start: number; end: number }[],
): ReadingV2AutoV4Extractor => ({
  parsePassagesOnly: vi.fn().mockResolvedValue({
    ok: true,
    meta: readingStageMeta,
    text: '',
    data: {
      passages: ranges.map(({ passage, start, end }) => ({
        id: 'passage-' + passage,
        title: 'Synthetic passage ' + passage,
        content: 'Synthetic passage content for Studio review.',
        type: 'text',
        questionStart: start,
        questionEnd: end,
        wordCount: 6,
      })),
      confidence: 95,
    },
  }),
  parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
    ok: true,
    meta: readingStageMeta,
    text: '',
    data: {
      questions: ranges.flatMap(({ passage, start, end }) =>
        Array.from({ length: end - start + 1 }, (_, index) => ({
          questionNumber: start + index,
          questionText: 'Synthetic question ' + (start + index) + ' ___.',
          type: 'sentence-completion',
          answer: '',
          passageId: 'passage-' + passage,
          confidence: 95,
        })),
      ),
      answerKey: {},
      confidence: 95,
    },
  }),
});

const v4ExtractorFor = (overrides: {
  readonly answerKey?: Record<number, string | string[]>;
  readonly passageContent?: string;
  readonly passageTitle?: string;
} = {}): ReadingV2AutoV4Extractor => ({
  parsePassagesOnly: vi.fn().mockResolvedValue({
    ok: true,
    meta: readingStageMeta,
    text: '',
    data: {
      passages: [{
        id: 'passage-1',
        title: overrides.passageTitle ?? 'Auto passage',
        content: overrides.passageContent ?? [
          'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
          'It has a second sentence to avoid being too tiny for guardrails.',
        ].join('\n'),
        type: 'text',
        imageUrl: null,
        questionStart: 1,
        questionEnd: 2,
        wordCount: 23,
      }],
      confidence: 0.95,
    },
  }),
  parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
    ok: true,
    meta: readingStageMeta,
    text: '',
    data: {
      questions: [
        {
          questionNumber: 1,
          questionText: '1 The first statement is supported by the passage.',
          type: 'true-false-not-given',
          answer: 'TRUE',
          passageId: 'passage-1',
          confidence: 0.95,
          sectionInstruction: 'Do the following statements agree with the information given in Reading Passage 1?',
        },
        {
          questionNumber: 2,
          questionText: '2 The second statement is contradicted by the passage.',
          type: 'true-false-not-given',
          answer: 'FALSE',
          passageId: 'passage-1',
          confidence: 0.95,
          sectionInstruction: 'Do the following statements agree with the information given in Reading Passage 1?',
        },
      ],
      answerKey: overrides.answerKey ?? { 1: 'TRUE', 2: 'FALSE' },
      confidence: 0.95,
    },
  }),
});

const buildSharedInlineSummaryFixture = () => {
  const sharedSummaryLine = [
    'Psychologists have traditionally believed that a personality **14** .......... was impossible',
    'and that by a **15** .......... the easiest qualities to acquire is **16** .......... around',
    'different **17** .......... and feel some **18** .......... .',
  ].join(' ');
  const raw = [
    'READING PASSAGE 2',
    'Synthetic passage body.',
    '',
    'Questions 14-18',
    'Complete the summary below.',
    'Choose ONE WORD ONLY from the passage for each answer.',
    sharedSummaryLine,
    '',
    'Answers',
    '14 type',
    '15 change',
    '16 openness',
    '17 situations',
    '18 empathy',
  ].join('\n');
  const sourceLines = raw.split('\n');
  const lineNumberOf = (lineText: string): number => {
    const index = sourceLines.findIndex((line) => line === lineText);
    if (index < 0) {
      throw new Error(`Missing source line: ${lineText}`);
    }
    return index + 1;
  };

  return {
    raw,
    sharedSummaryLine,
    lineNumberOf,
    markerData: {
      packages: [{
        passageNumber: 2,
        passageTitleLines: {
          startLine: lineNumberOf('READING PASSAGE 2'),
          endLine: lineNumberOf('READING PASSAGE 2'),
        },
        passageBodyLines: {
          startLine: lineNumberOf('READING PASSAGE 2'),
          endLine: lineNumberOf('Synthetic passage body.'),
        },
        questionAreaLines: {
          startLine: lineNumberOf('Questions 14-18'),
          endLine: lineNumberOf(sharedSummaryLine),
        },
        expectedQuestionRange: { start: 14, end: 18 },
        groups: [{
          questionRange: { start: 14, end: 18 },
          lines: {
            startLine: lineNumberOf('Questions 14-18'),
            endLine: lineNumberOf(sharedSummaryLine),
          },
          taskTypeHint: 'summary-completion',
        }],
        referenceBankLineSpans: [],
        excludedLineSpans: [],
        uncertaintyDiagnostics: [],
      }],
      answerKeyRows: [
        { questionNumber: 14, answer: 'type', sourceLine: lineNumberOf('14 type') },
        { questionNumber: 15, answer: 'change', sourceLine: lineNumberOf('15 change') },
        { questionNumber: 16, answer: 'openness', sourceLine: lineNumberOf('16 openness') },
        { questionNumber: 17, answer: 'situations', sourceLine: lineNumberOf('17 situations') },
        { questionNumber: 18, answer: 'empathy', sourceLine: lineNumberOf('18 empathy') },
      ],
      diagnostics: [],
    },
  };
};

describe('Auto V4 through the authenticated AI port', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const endpoint = 'https://gateway.example.test/ai/run';
  const request = { rawTestText: rawThreePassageSourceWithAnswerKey };
  const options = { waitBetweenChunksMs: 0 };
  const calls = () => fetchMock.mock.calls.map(([url, init]) => {
    expect(url).toBe(endpoint);
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-id-token');
    return JSON.parse(String(init?.body));
  });

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://gateway.example.test');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('builds the normal review candidate after two ordered full-source calls', async () => {
    const extractor = v4ExtractorFor();
    fetchMock.mockResolvedValueOnce(await successfulStageReply(extractor.parsePassagesOnly));
    fetchMock.mockResolvedValueOnce(await successfulStageReply(extractor.parseQuestionsAndAnswers));

    const result = await generateReadingV2AutoImportCandidate({ rawTestText: rawSourceWithAnswerKey });
    expect(result).toMatchObject({
      success: true,
      provider: 'gemini',
      model: readingStageMeta.model,
      candidate: { sourceKind: 'auto-gemini', answerKeyText: '1 TRUE\n2 FALSE' },
      sourceArtifact: { rawTextOriginal: rawSourceWithAnswerKey },
    });
    expect(calls()).toEqual(['reading.passages', 'reading.questions'].map((taskId) => ({
      taskId,
      input: { text: rawSourceWithAnswerKey },
    })));
  });

  it.each([
    { status: 413, error: 'too_large', message: /too large/i },
    { status: 422, error: 'truncated', message: /output limit/i },
  ])('ends the import after the full passage request reports $error', async ({ status, error, message }) => {
    fetchMock.mockResolvedValueOnce(Response.json({ error, meta: { attempts: [] } }, { status }));
    const result = await generateReadingV2AutoImportCandidate(request, options);
    expect(result).toMatchObject({
      success: false,
      error: expect.stringMatching(message),
      sourceArtifact: { rawTextOriginal: request.rawTestText },
      diagnostics: [{ code: 'gemini-request-failed' }],
    });
    expect(calls()).toEqual([{ taskId: 'reading.passages', input: { text: request.rawTestText } }]);
  });

  it('rejects invalid passage output before running the question stage', async () => {
    const invalidPassage = { content: 'A passage', questionStart: 'unknown' };
    fetchMock.mockResolvedValueOnce(gatewayReply(JSON.stringify({ passages: [invalidPassage] })));
    const result = await generateReadingV2AutoImportCandidate(request, options);
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(/invalid Reading response/) });
    expect(calls()).toHaveLength(1);
  });

  it('calls the same question task with fresh exclusions for each disjoint chunk after structurally truncated JSON', async () => {
    const extractor = rangeExtractorFor(fullTestRanges);
    fetchMock.mockResolvedValueOnce(await successfulStageReply(extractor.parsePassagesOnly));
    fetchMock.mockResolvedValueOnce(gatewayReply('{"questions":[{"questionNumber":1'));
    for (const range of fullTestRanges) {
      const chunkExtractor = rangeExtractorFor([range]);
      fetchMock.mockResolvedValueOnce(await successfulStageReply(chunkExtractor.parseQuestionsAndAnswers));
    }

    const result = await generateReadingV2AutoImportCandidate(request, options);
    expect(result).toMatchObject({
      success: true,
      questionCount: 40,
      passageCount: 3,
      answerKeyText: syntheticAnswers(1, 40),
      provider: 'gemini',
      model: readingStageMeta.model,
    });
    const requests = calls();
    expect(requests.slice(0, 2)).toEqual([
      { taskId: 'reading.passages', input: { text: request.rawTestText } },
      { taskId: 'reading.questions', input: { text: request.rawTestText } },
    ]);
    expect(requests.slice(2)).toEqual(fullTestRanges.map(({ passage }) => ({
      taskId: 'reading.questions',
      input: { text: expect.stringMatching(new RegExp('^READING PASSAGE ' + passage)) },
    })));
  });

  it.each([
    {
      name: 'balanced malformed JSON',
      source: rawThreePassageSourceWithAnswerKey,
      text: '{"questions":[,]}',
    },
    {
      name: 'valid JSON with an invalid question shape',
      source: rawThreePassageSourceWithAnswerKey,
      text: '{"questions":[{"questionNumber":"1"}]}',
    },
    {
      name: 'structurally truncated JSON when source chunks share question ownership',
      source: rawThreePassageSourceWithAnswerKey.replace('14 Synthetic question 14', '13 Synthetic question 14'),
      text: '{"questions":[',
    },
    {
      name: 'structurally truncated JSON for a single source chunk',
      source: rawSourceWithAnswerKey,
      text: '{"questions":[',
    },
  ])('ends the import on $name', async ({ source, text }) => {
    const extractor = rangeExtractorFor(fullTestRanges);
    fetchMock.mockResolvedValueOnce(await successfulStageReply(extractor.parsePassagesOnly));
    fetchMock.mockResolvedValueOnce(gatewayReply(text));
    const result = await generateReadingV2AutoImportCandidate({ rawTestText: source }, options);
    expect(result.success).toBe(false);
    expect(calls().map(({ taskId }) => taskId)).toEqual(['reading.passages', 'reading.questions']);
  });

  it('fails closed when a recovery chunk returns duplicate question numbers', async () => {
    const extractor = rangeExtractorFor(fullTestRanges);
    fetchMock.mockResolvedValueOnce(await successfulStageReply(extractor.parsePassagesOnly));
    fetchMock.mockResolvedValueOnce(Response.json({
      error: 'truncated', meta: { attempts: [{ model: readingStageMeta.model, outcome: 'truncated' }] },
    }, { status: 422 }));
    const chunk = await rangeExtractorFor(fullTestRanges.slice(0, 1)).parseQuestionsAndAnswers('');
    if (!chunk.ok) throw new Error('Expected a successful recovery fixture.');
    fetchMock.mockResolvedValueOnce(gatewayReply(JSON.stringify({
      ...chunk.data,
      questions: [...chunk.data.questions, chunk.data.questions[0]],
    })));

    const result = await generateReadingV2AutoImportCandidate(request, options);
    expect(result).toMatchObject({
      success: false,
      error: expect.stringMatching(/Passage 1.*ownership/),
      diagnostics: [{ code: 'gemini-request-failed', passageNumber: 1 }],
    });
    expect(calls()).toHaveLength(3);
  });

  it('retains a recovery chunk’s provider-quota outcome alongside its passage number', async () => {
    const extractor = rangeExtractorFor(fullTestRanges);
    fetchMock.mockResolvedValueOnce(await successfulStageReply(extractor.parsePassagesOnly));
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'too_large', meta: { attempts: [] } }, { status: 413 }));
    fetchMock.mockResolvedValueOnce(Response.json({
      error: 'rate_limited', meta: { attempts: [{ model: readingStageMeta.model, outcome: 'daily_exhausted' }] },
    }, { status: 429 }));

    const result = await generateReadingV2AutoImportCandidate(request, options);
    expect(result).toMatchObject({
      success: false,
      error: expect.stringMatching(/Passage 1.*quota/),
      diagnostics: [
        { code: 'provider-quota-exhausted' },
        { code: 'gemini-request-failed', passageNumber: 1 },
      ],
    });
    expect(calls()).toHaveLength(3);
  });

  it.each([
    { stage: 'passages', status: 429, error: 'rate_limited', outcomes: ['daily_exhausted'], message: /quota is exhausted/i },
    { stage: 'questions', status: 429, error: 'rate_limited', outcomes: ['rate_limited'], message: /quota is exhausted/i },
    { stage: 'questions', status: 429, error: 'rate_limited', outcomes: [], message: /wait 60 seconds/i },
    { stage: 'questions', status: 503, error: 'unavailable', outcomes: ['rate_limited', 'server'], message: /unavailable/i },
    { stage: 'questions', status: 504, error: 'unavailable', outcomes: ['timeout'], message: /unavailable/i },
  ])('distinguishes $stage stage $error from quota and per-user waits ($outcomes)', async ({
    stage, status, error, outcomes, message,
  }) => {
    if (stage === 'questions') {
      const extractor = rangeExtractorFor(fullTestRanges);
      fetchMock.mockResolvedValueOnce(await successfulStageReply(extractor.parsePassagesOnly));
    }
    fetchMock.mockResolvedValueOnce(Response.json({
      error,
      ...(status === 429 ? { retryAfter: 60 } : {}),
      meta: { attempts: outcomes.map((outcome) => ({ model: readingStageMeta.model, outcome })) },
    }, { status }));

    const result = await generateReadingV2AutoImportCandidate(request, options);
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(message) });
    expect(result.diagnostics.map(({ code }) => code)).toEqual(
      status === 429 && outcomes.length
        ? ['provider-quota-exhausted', 'gemini-request-failed']
        : ['gemini-request-failed'],
    );
    expect(calls()).toHaveLength(stage === 'questions' ? 2 : 1);
  });

  it('emits structured stage, HTTP status, gateway error, and attempt outcomes when a gateway stage fails', async () => {
    const events: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const extractor = rangeExtractorFor(fullTestRanges);
    fetchMock.mockResolvedValueOnce(await successfulStageReply(extractor.parsePassagesOnly));
    fetchMock.mockResolvedValueOnce(Response.json({
      error: 'unavailable',
      meta: {
        attempts: [
          { model: readingStageMeta.model, outcome: 'server' },
          { model: readingStageMeta.model, outcome: 'server' },
          { model: readingStageMeta.model, outcome: 'server' },
        ],
      },
    }, { status: 503 }));

    const result = await generateReadingV2AutoImportCandidate(request, {
      ...options,
      onDiagnosticEvent: (event, payload) => events.push({ event, payload }),
    });

    expect(result.success).toBe(false);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'gemini-request-failed',
        stage: 'auto-v4-questions',
        providerResult: 'failure',
      }),
    ]);
    expect(events).toContainEqual({
      event: 'auto_v4_provider_stage_failed',
      payload: {
        stage: 'auto-v4-questions',
        gatewayError: 'unavailable',
        httpStatus: 503,
        attempts: [
          { model: readingStageMeta.model, outcome: 'server' },
          { model: readingStageMeta.model, outcome: 'server' },
          { model: readingStageMeta.model, outcome: 'server' },
        ],
      },
    });
  });
});

describe('readingV2AutoImport.service', () => {
  it('creates a canonical-safe candidate from the staged Auto V4 results', async () => {
    const v4Extractor = v4ExtractorFor();
    const events: Array<{ event: string; payload: Record<string, unknown> }> = [];

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawSourceWithAnswerKey, sourceName: 'Auto V4 fixture' },
      {
        v4Extractor,
        waitBetweenChunksMs: 0,
        minInputChars: 10,
        onDiagnosticEvent: (event, payload) => events.push({ event, payload }),
      },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.success).toBe(true);
    expect(result.provider).toBe('gemini');
    expect(result.model).toBe(readingStageMeta.model);
    expect(v4Extractor.parsePassagesOnly).toHaveBeenCalledTimes(1);
    expect(v4Extractor.parseQuestionsAndAnswers).toHaveBeenCalledTimes(1);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'auto-pipeline-lane-selected', severity: 'info' }),
      expect.objectContaining({ code: 'auto-v4-staged-parser-used', severity: 'info' }),
      expect.objectContaining({ code: 'answer-key-extracted', severity: 'info' }),
    ]));
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        event: 'auto_pipeline_lane_selected',
        payload: expect.objectContaining({ pipelineLane: 'v4-full-doc' }),
      }),
      expect.objectContaining({
        event: 'auto_v4_preflight_complete',
        payload: expect.objectContaining({
          pipelineLane: 'v4-full-doc',
          stageShape: 'full-document',
        }),
      }),
    ]));
    expect(result.candidate.rawText).toContain('"type":"true-false-not-given"');
    expect(result.candidate.rawText).toContain('"answer":"TRUE"');
    expect(result.answerKeyText).toBe('1 TRUE\n2 FALSE');
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    assertValidReadingV2CanonicalDocument(normalized.document);
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it.each([
    { error: 'truncated' },
    { error: 'too_large' },
    { error: 'invalid_output', truncatedJson: true },
  ] as const)('recovers questions by passage chunk after full-document $error', async (failure) => {
    const questionsForRange = (passageNumber: number, start: number, end: number) =>
      Array.from({ length: end - start + 1 }, (_, index) => {
        const questionNumber = start + index;
        return {
          questionNumber,
          questionText: `${questionNumber} Synthetic question ${questionNumber} ___.`,
          type: 'sentence-completion',
          answer: 'TRUE',
          passageId: 'passage-1',
          confidence: 0.9,
          sectionInstruction: 'Complete the synthetic IELTS Reading task.',
        };
      });
    const chunkResults = [
      { passageNumber: 1, start: 1, end: 13 },
      { passageNumber: 2, start: 14, end: 26 },
      { passageNumber: 3, start: 27, end: 40 },
    ];
    let questionCall = 0;
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: chunkResults.map(({ passageNumber, start, end }) => ({
            id: `passage-${passageNumber}`,
            title: `Synthetic passage ${passageNumber}`,
            content: `Synthetic passage ${passageNumber} provider content.`,
            type: 'text',
            imageUrl: null,
            questionStart: start,
            questionEnd: end,
            wordCount: 5,
          })),
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockImplementation(() => {
        questionCall += 1;
        if (questionCall === 1) {
          return Promise.resolve({
            ok: false,
            ...failure,
            meta: { attempts: [{ model: readingStageMeta.model, outcome: 'ok' }] },
          });
        }
        const chunk = chunkResults[questionCall - 2]!;
        return Promise.resolve({
          ok: true,
          meta: readingStageMeta,
          text: '',
          data: {
            questions: questionsForRange(chunk.passageNumber, chunk.start, chunk.end),
            answerKey: Object.fromEntries(
              Array.from({ length: chunk.end - chunk.start + 1 }, (_, index) => [chunk.start + index, 'WRONG']),
            ),
            confidence: 0.9,
          },
        });
      }),
    };
    const events: Array<{ event: string; payload: Record<string, unknown> }> = [];

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawThreePassageSourceWithAnswerKey, sourceName: 'Auto V4 chunk recovery fixture' },
      {
        v4Extractor,
        waitBetweenChunksMs: 0,
        minInputChars: 10,
        onDiagnosticEvent: (event, payload) => events.push({ event, payload }),
      },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.success).toBe(true);
    expect(v4Extractor.parseQuestionsAndAnswers).toHaveBeenCalledTimes(4);
    expect(result.questionCount).toBe(40);
    expect(result.answerKeyText).toContain('1 TRUE');
    expect(result.answerKeyText).not.toContain('WRONG');
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    expect(normalized.document.sectionIds.map((sectionId) =>
      normalized.document.sections[sectionId]?.taskGroupIds.reduce((count, taskGroupId) =>
        count + (normalized.document.taskGroups[taskGroupId]?.interactionIds.length ?? 0), 0),
    )).toEqual([13, 13, 14]);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'auto-v4-question-chunk-recovery',
        severity: 'warning',
        providerResult: 'success',
      }),
    ]));
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        event: 'auto_v4_question_chunk_recovery_completed',
        payload: expect.objectContaining({
          outcome: 'success',
          chunkCount: 3,
          recoveredQuestionCount: 40,
        }),
      }),
    ]));
  });

  it('fails closed when any Auto V4 question recovery chunk fails', async () => {
    let questionCall = 0;
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [
            { id: 'passage-1', title: 'Synthetic passage 1', content: 'Provider passage 1.', type: 'text', imageUrl: null, questionStart: 1, questionEnd: 13, wordCount: 3 },
            { id: 'passage-2', title: 'Synthetic passage 2', content: 'Provider passage 2.', type: 'text', imageUrl: null, questionStart: 14, questionEnd: 26, wordCount: 3 },
            { id: 'passage-3', title: 'Synthetic passage 3', content: 'Provider passage 3.', type: 'text', imageUrl: null, questionStart: 27, questionEnd: 40, wordCount: 3 },
          ],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockImplementation(() => {
        questionCall += 1;
        if (questionCall === 2) {
          return Promise.resolve({
            ok: true,
            meta: readingStageMeta,
            text: '',
            data: {
              questions: Array.from({ length: 13 }, (_, index) => ({
                questionNumber: index + 1,
                questionText: `${index + 1} Synthetic question ${index + 1} ___.`,
                type: 'sentence-completion',
                answer: 'TRUE',
                passageId: 'passage-1',
                confidence: 0.9,
                sectionInstruction: 'Complete the synthetic IELTS Reading task.',
              })),
              answerKey: Object.fromEntries(Array.from({ length: 13 }, (_, index) => [index + 1, 'TRUE'])),
              confidence: 0.9,
            },
          });
        }
        return Promise.resolve({
          ok: false,
          error: questionCall === 3 ? 'unavailable' : 'truncated',
          meta: { attempts: [] },
        });
      }),
    };
    const events: Array<{ event: string; payload: Record<string, unknown> }> = [];

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawThreePassageSourceWithAnswerKey, sourceName: 'Auto V4 chunk recovery failure fixture' },
      {
        v4Extractor,
        waitBetweenChunksMs: 0,
        minInputChars: 10,
        onDiagnosticEvent: (event, payload) => events.push({ event, payload }),
      },
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toContain('Passage 2');
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'gemini-request-failed',
        severity: 'error',
        passageNumber: 2,
      }),
    ]));
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        event: 'auto_v4_question_chunk_recovery_failed',
        payload: expect.objectContaining({
          outcome: 'failure',
          passageNumber: 2,
        }),
      }),
    ]));
  });

  it('uses visible passage question labels for Auto V4 chunk recovery when a source heading has the wrong range', async () => {
    const rawWithBadPassageTwoHeading = rawThreePassageSourceWithAnswerKey.replace('Questions 14-26', 'Questions 1-8');
    let questionCall = 0;
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [
            { id: 'passage-1', title: 'Synthetic passage 1', content: 'Provider passage 1.', type: 'text', imageUrl: null, questionStart: 1, questionEnd: 13, wordCount: 3 },
            { id: 'passage-2', title: 'Synthetic passage 2', content: 'Provider passage 2.', type: 'text', imageUrl: null, questionStart: 14, questionEnd: 26, wordCount: 3 },
            { id: 'passage-3', title: 'Synthetic passage 3', content: 'Provider passage 3.', type: 'text', imageUrl: null, questionStart: 27, questionEnd: 40, wordCount: 3 },
          ],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockImplementation(() => {
        questionCall += 1;
        if (questionCall === 1) {
          return Promise.resolve({
            ok: false,
            error: 'truncated',
            meta: { attempts: [] },
          });
        }
        const ranges = [
          { passageNumber: 1, start: 1, end: 13 },
          { passageNumber: 2, start: 14, end: 26 },
          { passageNumber: 3, start: 27, end: 40 },
        ];
        const range = ranges[questionCall - 2]!;
        return Promise.resolve({
          ok: true,
          meta: readingStageMeta,
          text: '',
          data: {
            questions: Array.from({ length: range.end - range.start + 1 }, (_, index) => {
              const questionNumber = range.start + index;
              return {
                questionNumber,
                questionText: `${questionNumber} Synthetic question ${questionNumber} ___.`,
                type: 'sentence-completion',
                answer: 'TRUE',
                passageId: null,
                confidence: 0.9,
                sectionInstruction: 'Complete the synthetic IELTS Reading task.',
              };
            }),
            answerKey: {},
            confidence: 0.9,
          },
        });
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawWithBadPassageTwoHeading, sourceName: 'Auto V4 bad range fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.questionCount).toBe(40);
  });

  it('does not chunk-recover Auto V4 questions after a non-recoverable provider failure', async () => {
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [
            { id: 'passage-1', title: 'Synthetic passage 1', content: 'Provider passage 1.', type: 'text', imageUrl: null, questionStart: 1, questionEnd: 13, wordCount: 3 },
            { id: 'passage-2', title: 'Synthetic passage 2', content: 'Provider passage 2.', type: 'text', imageUrl: null, questionStart: 14, questionEnd: 26, wordCount: 3 },
            { id: 'passage-3', title: 'Synthetic passage 3', content: 'Provider passage 3.', type: 'text', imageUrl: null, questionStart: 27, questionEnd: 40, wordCount: 3 },
          ],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: false,
        error: 'denied',
        meta: { attempts: [] },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawThreePassageSourceWithAnswerKey, sourceName: 'Auto V4 non-recoverable failure fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(false);
    expect(v4Extractor.parseQuestionsAndAnswers).toHaveBeenCalledTimes(1);
  });

  it('anchors Auto V4 table rows only to explicit blank cells when trailing columns contain context', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-2',
      'Complete the table below.',
      'Write ONE WORD ONLY from the passage for each answer.',
      'First row | 1 _____ | trailing context',
      'Second row | trailing context | 2 _____',
      '',
      'Answers',
      '1 alpha',
      '2 beta',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Table source',
            content: 'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 2,
            wordCount: 14,
          }],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [
            {
              questionNumber: 1,
              questionText: 'First row | _____ | trailing context',
              type: 'table-completion',
              answer: 'alpha',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the table below. Write ONE WORD ONLY from the passage for each answer.',
            },
            {
              questionNumber: 2,
              questionText: 'Second row | trailing context | _____',
              type: 'table-completion',
              answer: 'beta',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the table below. Write ONE WORD ONLY from the passage for each answer.',
            },
          ],
          answerKey: { 1: 'alpha', 2: 'beta' },
          confidence: 0.95,
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 table trailing context fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.success).toBe(true);
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const tableStimulus = Object.values(normalized.document.stimuli).find(
      (stimulus) => stimulus.content.kind === 'table-content',
    );
    if (!tableStimulus || tableStimulus.content.kind !== 'table-content') {
      throw new Error('Expected Auto V4 table-completion output to create a table stimulus.');
    }

    expect(tableStimulus.content.rows[0]?.[1]?.anchorIds).toHaveLength(1);
    expect(tableStimulus.content.rows[0]?.[2]?.anchorIds).toBeUndefined();
    expect(tableStimulus.content.rows[1]?.[2]?.anchorIds).toHaveLength(1);
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it('anchors Auto V4 table rows to one answer cell when parser repeats numeric markers in prompt and answer columns', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-1',
      'Complete the table below.',
      'Write ONE WORD ONLY from the passage for each answer.',
      'Question prompt [1] | Answer [1]',
      '',
      'Answers',
      '1 gamma',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Table marker source',
            content: 'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 1,
            wordCount: 14,
          }],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [{
            questionNumber: 1,
            questionText: 'Question prompt [1] | Answer [1]',
            type: 'table-completion',
            answer: 'gamma',
            passageId: 'passage-1',
            confidence: 0.95,
            sectionInstruction: 'TABLE_HEADERS: Prompt | Answer. Complete the table below. Write ONE WORD ONLY from the passage for each answer.',
          }],
          answerKey: { 1: 'gamma' },
          confidence: 0.95,
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 repeated table marker fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.success).toBe(true);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain('duplicate-structured-layout-question');
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const tableStimulus = Object.values(normalized.document.stimuli).find(
      (stimulus) => stimulus.content.kind === 'table-content',
    );
    if (!tableStimulus || tableStimulus.content.kind !== 'table-content') {
      throw new Error('Expected Auto V4 table-completion output to create a table stimulus.');
    }

    expect(tableStimulus.content.rows[0]?.[0]?.anchorIds).toBeUndefined();
    expect(tableStimulus.content.rows[0]?.[1]?.anchorIds).toHaveLength(1);
    expect(tableStimulus.anchorIds).toEqual(Array.from(new Set(tableStimulus.anchorIds)));
    assertValidReadingV2CanonicalDocument(normalized.document);
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it('prefers source markdown table rows over degraded Auto V4 table row reconstruction', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-2',
      'Complete the table below.',
      'Write ONE WORD ONLY from the passage for each answer.',
      '| Name | Feature | Notes |',
      '| ---- | ------- | ----- |',
      '| Surya Kund | Steps on **1** ..... produce a pattern. | Looks more like a **2** ..... than a well. |',
      '',
      'Answers',
      '1 sides',
      '2 tank',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Source table passage',
            content: 'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 2,
            wordCount: 14,
          }],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [
            {
              questionNumber: 1,
              questionText: 'Surya Kund | Steps on 1 _____ produce a pattern. | Looks more like a 2 _____ than a well.',
              type: 'table-completion',
              answer: 'sides',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the table below. Write ONE WORD ONLY from the passage for each answer.',
            },
            {
              questionNumber: 2,
              questionText: 'Surya Kund | Steps on 1 2 produce a pattern. | Looks more like a _____ than a well.',
              type: 'table-completion',
              answer: 'tank',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the table below. Write ONE WORD ONLY from the passage for each answer.',
            },
          ],
          answerKey: { 1: 'sides', 2: 'tank' },
          confidence: 0.95,
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Source markdown table fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }

    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const tableStimulus = Object.values(normalized.document.stimuli).find(
      (stimulus) => stimulus.content.kind === 'table-content',
    );
    if (!tableStimulus || tableStimulus.content.kind !== 'table-content') {
      throw new Error('Expected Auto V4 table-completion output to create a table stimulus.');
    }

    expect(tableStimulus.content.rows).toHaveLength(2);
    expect(tableStimulus.content.rows[1]?.[1]?.text).toBe('Steps on ___ produce a pattern.');
    expect(tableStimulus.content.rows[1]?.[1]?.anchorIds).toHaveLength(1);
    expect(tableStimulus.content.rows[1]?.[2]?.text).toBe('Looks more like a ___ than a well.');
    expect(tableStimulus.content.rows[1]?.[2]?.anchorIds).toHaveLength(1);
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it('dedupes equivalent local and Auto V4 copied answer-key rows before publish validation', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-2',
      'Complete the notes below.',
      'Choose NO MORE THAN TWO WORDS AND/OR A NUMBER from the passage for each answer.',
      '1 Frequency was _____.',
      '2 Homes were _____.',
      '',
      'Answers',
      '1 10/ ten times',
      '2 homes/ housing',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Slash answer passage',
            content: 'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 2,
            wordCount: 18,
          }],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [
            {
              questionNumber: 1,
              questionText: '1 Frequency was _____.',
              type: 'sentence-completion',
              answer: '10/ten times',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the notes below.',
            },
            {
              questionNumber: 2,
              questionText: '2 Homes were _____.',
              type: 'sentence-completion',
              answer: 'homes/housing',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the notes below.',
            },
          ],
          answerKey: { 1: '10/ten times', 2: 'homes/housing' },
          confidence: 0.95,
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Slash answer Auto V4 fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.answerKeyText?.split(/\r?\n/)).toEqual([
      '1 10/ ten times',
      '2 homes/ housing',
    ]);
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const validation = validateReadingV2Draft(normalized.document);
    expect(validation.blockingIssues.map((issue) => issue.message)).not.toEqual(expect.arrayContaining([
      expect.stringContaining('appears more than once in the teacher answer key'),
      expect.stringContaining('missing a publishable answer key'),
    ]));
  });

  it('prefers complete raw source answer-key rows over duplicate Auto V4 copied rows', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-2',
      'Complete the notes below.',
      'Choose NO MORE THAN TWO WORDS AND/OR A NUMBER from the passage for each answer.',
      '1 Frequency was _____.',
      '2 Homes were _____.',
      '',
      'Answers',
      '1 10/ ten times',
      '2 homes/ housing',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Source answer key passage',
            content: 'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 2,
            wordCount: 18,
          }],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [
            {
              questionNumber: 1,
              questionText: '1 Frequency was _____.',
              type: 'sentence-completion',
              answer: '10/ten times',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the notes below.',
            },
            {
              questionNumber: 2,
              questionText: '2 Homes were _____.',
              type: 'sentence-completion',
              answer: 'homes/housing',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the notes below.',
            },
          ],
          answerKey: { 1: '10/ten times', '01': '10', 2: 'homes/housing', '02': 'homes' },
          confidence: 0.95,
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Source answer key authority fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.answerKeyText?.split(/\r?\n/)).toEqual([
      '1 10/ ten times',
      '2 homes/ housing',
    ]);
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const blockingIssues = validateReadingV2Draft(normalized.document).blockingIssues;
    expect(blockingIssues).toEqual([
      expect.objectContaining({ code: 'instruction-response-rule-mismatch' }),
    ]);
  });

  it.each([false, true])('keeps Auto V4 ranged multiple-choice groups and paired multiple-select semantics (Markdown: %s)', async (markdown) => {
    const plainSource = [
      'READING PASSAGE 1',
      'This passage has enough source text for grouped choice import verification.',
      'It keeps a second sentence so guardrails treat it as a real passage.',
      '',
      'Questions 1-4',
      'Reading Passage 1 has seven paragraphs, A-G.',
      'Choose the correct letter, A, B, C or D.',
      '1 First choice question?',
      'A One',
      'B Two',
      'C Three',
      'D Four',
      '2 Second choice question?',
      'A One',
      'B Two',
      'C Three',
      'D Four',
      '3 Third choice question?',
      'A One',
      'B Two',
      'C Three',
      'D Four',
      '4 Fourth choice question?',
      'A One',
      'B Two',
      'C Three',
      'D Four',
      '',
      'Questions 5 and 6',
      'Choose TWO letters, A-E.',
      'Which TWO options are correct?',
      'A First option',
      'B Second option',
      'C Third option',
      'D Fourth option',
      'E Fifth option',
      '',
      'Answers',
      '1 A',
      '2 B',
      '3 C',
      '4 D',
      '5 B',
      '6 D',
    ].join('\n');
    const raw = markdown
      ? plainSource
        .replace('Questions 1-4', '### *Questions 1 – 4*')
        .replace('Questions 5 and 6', '### *Questions 5 and 6*')
        .replace('Answers\n1 A\n2 B\n3 C\n4 D\n5 B\n6 D', '**Answer Key**\n- **1.** A\n- **2.** B\n- **3.** C\n- **4.** D\n- **5 & 6.** B, D *(in either order)*')
      : plainSource;
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Grouped choice source',
            content: 'This passage has enough source text for grouped choice import verification.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 6,
            wordCount: 12,
          }],
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [
            ...[1, 2, 3, 4].map((questionNumber) => ({
              questionNumber,
              questionText: `${questionNumber} Choice question ${questionNumber}?`,
              type: 'multiple-choice',
              answer: ['A', 'B', 'C', 'D'][questionNumber - 1],
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Choose the correct letter, A, B, C or D. Write the correct letter in boxes 1-4.',
              labeledOptions: [
                { label: 'A', text: 'One' },
                { label: 'B', text: 'Two' },
                { label: 'C', text: 'Three' },
                { label: 'D', text: 'Four' },
              ],
            })),
            {
              questionNumber: 5,
              questionText: 'Which TWO options are correct?',
              type: 'multiple-select',
              answer: markdown ? ['B', 'D'] : 'B',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Choose TWO letters, A-E. Write the correct letters in boxes 5 and 6.',
              labeledOptions: [
                { label: 'A', text: 'First option' },
                { label: 'B', text: 'Second option' },
                { label: 'C', text: 'Third option' },
                { label: 'D', text: 'Fourth option' },
                { label: 'E', text: 'Fifth option' },
              ],
            },
            {
              questionNumber: 6,
              questionText: '',
              type: 'multiple-select',
              answer: 'D',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Choose TWO letters, A-E. Write the correct letters in boxes 5 and 6.',
            },
          ].filter((question) => !markdown || question.questionNumber !== 6),
          answerKey: { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'WRONG', 6: 'WRONG' },
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 grouped choice fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.answerKeyText).toBe('1 A\n2 B\n3 C\n4 D\n5 B\n6 D');
    expect(result.diagnostics.map(({ code }) => code)).not.toContain('passage-count-mismatch');
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const groups = Object.values(normalized.document.taskGroups);
    const choiceGroup = groups.find((group) => group.groupTitle === 'Questions 1-4');
    const multiGroup = groups.find((group) => group.groupTitle === 'Questions 5-6');
    const multiInteractions = (multiGroup?.interactionIds ?? []).map((interactionId) => normalized.document.interactions[interactionId]!);

    expect(choiceGroup?.officialTaskType).toBe('multiple-choice');
    expect(choiceGroup?.interactionIds).toHaveLength(4);
    expect(multiGroup?.answerRule.responseShape).toMatchObject({ kind: 'multi-select', selectionLimit: 2 });
    expect(multiInteractions).toHaveLength(1);
    expect(multiInteractions[0]).toMatchObject({
      promptText: 'Which TWO options are correct?',
      scoringRule: { maxScore: 2, acceptableAnswers: ['B', 'D'], orderMatters: false },
      reviewLabel: { displayNumber: 5, answerSlotCount: 2 },
    });
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'auto-v4-provider-stage', stage: 'auto-v4-passages' }),
      expect.objectContaining({ code: 'auto-v4-provider-stage', stage: 'auto-v4-questions' }),
    ]));
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it('preserves Auto V4 diagram source images from the raw question block', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This passage has enough source text for imported diagram verification.',
      'It keeps a second sentence so guardrails treat it as a real passage.',
      '',
      'Questions 1-2',
      'Label the diagram below.',
      'Choose ONE WORD ONLY from the passage for each answer.',
      '![](https://example.test/source-diagram.png)',
      '![](https://example.test/source-diagram-2.png)',
      '1 first label',
      '2 second label',
      '',
      'Answers',
      '1 wall',
      '2 roof',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Diagram source',
            content: 'This passage has enough source text for imported diagram verification.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 2,
            wordCount: 12,
          }],
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [
            {
              questionNumber: 1,
              questionText: 'first label',
              type: 'diagram-labeling',
              answer: 'wall',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Label the diagram below. Choose ONE WORD ONLY from the passage for each answer.',
            },
            {
              questionNumber: 2,
              questionText: 'second label',
              type: 'diagram-labeling',
              answer: 'roof',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Label the diagram below. Choose ONE WORD ONLY from the passage for each answer.',
            },
          ],
          answerKey: { 1: 'wall', 2: 'roof' },
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 diagram image fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const diagramStimuli = Object.values(normalized.document.stimuli).filter((stimulus) =>
      stimulus.content.kind === 'diagram-content',
    );
    const mediaStimuli = Object.values(normalized.document.stimuli).filter((stimulus) =>
      stimulus.content.kind === 'media-content',
    );
    const diagramStimulus = diagramStimuli[0];

    expect(diagramStimulus?.content.kind).toBe('diagram-content');
    if (!diagramStimulus || diagramStimulus.content.kind !== 'diagram-content') return;
    expect(diagramStimuli).toHaveLength(1);
    expect(mediaStimuli).toHaveLength(1);
    expect(diagramStimulus.content.imageUrl).toBe('https://example.test/source-diagram.png');
    expect(mediaStimuli[0]?.content.kind === 'media-content' ? mediaStimuli[0].content.mediaUrl : undefined)
      .toBe('https://example.test/source-diagram-2.png');
    expect(diagramStimulus.content.hotspots.map((hotspot) => hotspot.label)).toEqual(['Question 1', 'Question 2']);
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it('uses source-ledger passage titles instead of Auto V4 timing instruction titles', async () => {
    const raw = [
      'READING PASSAGE 1',
      '',
      'You should spend about 20 minutes on Questions 1-2, which are based on Reading Passage 1 below.',
      '',
      '## Real source passage title',
      '',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-2',
      'Do the following statements agree with the information given in Reading Passage 1?',
      '1 The first statement is supported by the passage.',
      '2 The second statement is contradicted by the passage.',
      '',
      'Answers',
      '1 TRUE',
      '2 FALSE',
    ].join('\n');
    const v4Extractor = v4ExtractorFor({
      passageTitle: 'You should spend about 20 minutes on Questions 1-2, which are based on Reading Passage 1 below.',
    });

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 title fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const section = normalized.document.sections[normalized.document.sectionIds[0]!]!;
    const stimulus = normalized.document.stimuli[section.stimulusIds[0]!]!;

    expect(stimulus.title).toBe('Real source passage title');
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it.each([
    ['matching text with ambiguous source breaks', '\n', '', false, true],
    ['matching text after source title and instructions', '\n', '', true, true],
    ['source already has paragraph breaks', '\n\n', '', false, false],
    ['provider text differs', '\n', ' changed', false, false],
  ])('flags %s for Studio review only when needed', async (_case, separator, suffix, withTitle, expected) => {
    const first = 'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.';
    const second = 'It has a second sentence to avoid being too tiny for guardrails.';
    const raw = rawSourceWithAnswerKey
      .replace(`${first}\n${second}`, `${first}${separator}${second}`)
      .replace('READING PASSAGE 1\n', withTitle ? 'READING PASSAGE 1\nYou should spend about 20 minutes on Questions 1-2.\nAuto passage\n\n' : 'READING PASSAGE 1\n');
    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Paragraph ambiguity fixture' },
      { v4Extractor: v4ExtractorFor({ passageContent: `${first}\n\n${second}${suffix}` }), waitBetweenChunksMs: 0, minInputChars: 10 },
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    const warning = result.candidate.autoImportDiagnostics?.find((item) => item.code === 'auto-v4-source-passage-structure-ambiguous');
    expect(Boolean(warning)).toBe(expected);
    if (expected) {
      expect(warning).toMatchObject({ severity: 'warning', passageNumber: 1 });
      expect(result.candidate.uncertaintyMarkers).toEqual(expect.arrayContaining([expect.stringContaining('may need paragraph breaks')]));
    }
  });

  it('copies Auto V4 passage body from raw source when provider passage prose drifts', async () => {
    const raw = [
      'READING PASSAGE 1',
      'The archive opened in 1998 under Alice Morgan.',
      'A second source sentence keeps the passage substantial for Studio import.',
      '',
      'Questions 1-1',
      'Do the following statements agree with the information given in Reading Passage 1?',
      '1 The archive opened in 1998.',
      '',
      'Answers',
      '1 TRUE',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Archive passage',
            content: 'The archive opened in 1988 under Alice Morgan.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 1,
            wordCount: 9,
          }],
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [{
            questionNumber: 1,
            questionText: 'The archive opened in 1998.',
            type: 'true-false-not-given',
            answer: 'TRUE',
            passageId: 'passage-1',
            confidence: 0.95,
            sectionInstruction: 'Do the following statements agree with the information given in Reading Passage 1?',
          }],
          answerKey: { 1: 'TRUE' },
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 source drift fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.reviewStatus).toBe('needs_review');
    expect(result.candidate.rawText).toContain('The archive opened in 1998 under Alice Morgan.');
    expect(result.candidate.rawText).not.toContain('The archive opened in 1988 under Alice Morgan.');
    expect(result.sourceArtifact?.rawTextOriginal).toBe(raw);
    expect(result.candidate.importSourceArtifact?.rawTextSha256).toBe(result.sourceArtifact?.rawTextSha256);
    expect(result.groupQualityRecords?.length).toBeGreaterThan(0);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'auto-v4-source-authoritative-passage', severity: 'info' }),
      expect.objectContaining({ code: 'auto-v4-source-passage-drift', severity: 'warning' }),
    ]));
  });

  it('removes clipped sibling-test headings from Auto V4 source-backed passage text', async () => {
    const raw = [
      'READING PASSAGE 1',
      'The archive opened in 1998 under Alice Morgan.',
      'The advertisement changed how visitors interpreted the museum display.',
      'A second source sentence keeps the passage substantial for Studio import.',
      'Advertisements',
      '### Cam 13 ReadingTest 04',
      '### Practice Cam 14 Reading Test 02',
      '',
      'Questions 1-1',
      'Do the following statements agree with the information given in Reading Passage 1?',
      '1 The archive opened in 1998.',
      '',
      'Answers',
      '1 TRUE',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Archive passage',
            content: 'Provider passage drift should be replaced by source-backed text.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 1,
            wordCount: 9,
          }],
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [{
            questionNumber: 1,
            questionText: 'The archive opened in 1998.',
            type: 'true-false-not-given',
            answer: 'TRUE',
            passageId: 'passage-1',
            confidence: 0.95,
            sectionInstruction: 'Do the following statements agree with the information given in Reading Passage 1?',
          }],
          answerKey: { 1: 'TRUE' },
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 clipped pollution fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.candidate.rawText).toContain('The archive opened in 1998 under Alice Morgan.');
    expect(result.candidate.rawText).toContain('The advertisement changed how visitors interpreted the museum display.');
    expect(result.candidate.rawText).toContain('A second source sentence keeps the passage substantial for Studio import.');
    expect(result.candidate.rawText).not.toContain('Advertisements');
    expect(result.candidate.rawText).not.toContain('Cam 13 ReadingTest 04');
    expect(result.candidate.rawText).not.toContain('Practice Cam 14 Reading Test 02');
    expect(result.sourceArtifact?.rawTextOriginal).toContain('Cam 13 ReadingTest 04');
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'auto-v4-source-authoritative-passage', severity: 'info' }),
    ]));
  });

  it('marks under-represented Auto V4 question groups for teacher review without failing import', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This passage has enough source text for note completion verification.',
      'The second sentence keeps the fixture stable for guardrails.',
      '',
      'Questions 1-2',
      'Complete the notes below.',
      'Safety notes',
      '1 Use ___ in the workshop.',
      '2 Keep ___ away from heat.',
      '',
      'Answers',
      '1 gloves',
      '2 solvent',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Safety passage',
            content: 'This passage has enough source text for note completion verification.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 2,
            wordCount: 10,
          }],
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [
            {
              questionNumber: 1,
              questionText: 'Use ___ in the workshop.',
              type: 'note-completion',
              answer: 'gloves',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the notes below.',
            },
            {
              questionNumber: 2,
              questionText: 'Keep ___ away from heat.',
              type: 'note-completion',
              answer: 'solvent',
              passageId: 'passage-1',
              confidence: 0.95,
              sectionInstruction: 'Complete the notes below.',
            },
          ],
          answerKey: { 1: 'gloves', 2: 'solvent' },
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 group verifier fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.reviewStatus).toBe('needs_review');
    expect(result.groupQualityRecords).toEqual(expect.arrayContaining([
      expect.objectContaining({
        questionRange: { start: 1, end: 2 },
        status: 'weak',
        reasonCodes: expect.arrayContaining(['group-source-underrepresented', 'note-heading-missing']),
        coverage: expect.objectContaining({
          missingFields: expect.arrayContaining([
            expect.objectContaining({ fieldId: 'question:line-0007', fieldKind: 'question' }),
          ]),
        }),
        recommendedAction: 'teacher-groq-repair',
      }),
    ]));
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'group-source-underrepresented', severity: 'warning' }),
      expect.objectContaining({ code: 'note-heading-missing', severity: 'warning' }),
    ]));
    expect(result.candidate.publishBlockingPlaceholders).not.toEqual(expect.arrayContaining([
      expect.stringContaining('group-source-underrepresented'),
      expect.stringContaining('note-heading-missing'),
    ]));
  });

  it('does not mark source-equivalent mojibake punctuation as group under-representation', async () => {
    const mojibakeApostrophe = '\u00e2\u20ac\u2122';
    const raw = [
      'READING PASSAGE 1',
      `Scientists${mojibakeApostrophe} theories about microbes changed after the archive study.`,
      '',
      'Questions 1-1',
      'Choose the correct letter, A, B, C or D.',
      '1 What did the archive study compare?',
      `A comparing scientists${mojibakeApostrophe} theories about microbes`,
      'B comparing rainfall totals',
      'C mapping old buildings',
      'D checking classroom results',
      '',
      'Answers',
      '1 A',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Archive passage',
            content: "Scientists' theories about microbes changed after the archive study.",
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 1,
            wordCount: 9,
          }],
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [{
            questionNumber: 1,
            questionText: 'What did the archive study compare?',
            type: 'multiple-choice',
            answer: 'A',
            passageId: 'passage-1',
            confidence: 0.95,
            sectionInstruction: 'Choose the correct letter, A, B, C or D.',
            options: [
              "A comparing scientists' theories about microbes",
              'B comparing rainfall totals',
              'C mapping old buildings',
              'D checking classroom results',
            ],
          }],
          answerKey: { 1: 'A' },
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 mojibake equivalent fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.groupQualityRecords).toEqual(expect.arrayContaining([
      expect.objectContaining({
        questionRange: { start: 1, end: 1 },
        status: 'ready',
        reasonCodes: expect.arrayContaining(['source-encoding-artifact-preserved']),
        coverage: expect.objectContaining({
          missingFields: [],
          missingLineIds: [],
        }),
      }),
    ]));
    expect(result.diagnostics).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'group-source-underrepresented' }),
      expect.objectContaining({ code: 'question-text-changed' }),
    ]));
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'source-encoding-artifact-preserved', severity: 'info' }),
    ]));
  });

  it('keeps simple Auto V4 choice groups ready when only canonical instruction wording is shortened', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This passage has enough source text for simple choice instruction tolerance.',
      'It keeps a second sentence so guardrails treat it as a real passage.',
      '',
      'Questions 1-1',
      'Choose the correct letter, A, B, C or D. Write the correct letter in box 1 on your answer sheet.',
      '1 Which result was recorded?',
      'A A stable reading',
      'B A missing entry',
      'C A repeated heading',
      'D A damaged table',
      '',
      'Answers',
      '1 A',
    ].join('\n');
    const labeledOptions = [
      { label: 'A', text: 'A stable reading' },
      { label: 'B', text: 'A missing entry' },
      { label: 'C', text: 'A repeated heading' },
      { label: 'D', text: 'A damaged table' },
    ];
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Choice passage',
            content: 'This passage has enough source text for simple choice instruction tolerance.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 1,
            wordCount: 11,
          }],
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [{
            questionNumber: 1,
            questionText: 'Which result was recorded?',
            type: 'multiple-choice',
            answer: 'A',
            passageId: 'passage-1',
            confidence: 0.95,
            sectionInstruction: 'Choose the correct letter.',
            labeledOptions,
          }],
          answerKey: { 1: 'A' },
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 simple choice instruction fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.groupQualityRecords).toEqual(expect.arrayContaining([
      expect.objectContaining({
        questionRange: { start: 1, end: 1 },
        status: 'ready',
      }),
    ]));
    expect(result.diagnostics).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'instruction-shortened' }),
      expect.objectContaining({ code: 'group-source-underrepresented' }),
    ]));
  });

  it('keeps the raw source artifact when Auto V4 blocks before provider calls', async () => {
    const raw = [
      'READING PASSAGE 1',
      'Short source still needs draft-scoped artifact retention.',
      'Questions 1-1',
      '1 Short question.',
      'Answers',
      '1 TRUE',
    ].join('\n');
    const v4Extractor = v4ExtractorFor();

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 failed source artifact fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 500 },
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(v4Extractor.parsePassagesOnly).not.toHaveBeenCalled();
    expect(result.sourceArtifact?.rawTextOriginal).toBe(raw);
    expect(result.sourceArtifact?.lineIndex.map((line) => line.lineId)).toContain('line-0001');
    expect(result.sourceArtifact?.retention).toMatchObject({
      scope: 'draft-author-only',
      includeInStudentProjection: false,
      includeInSessionProjection: false,
      includeInPublicPayload: false,
    });
  });

  it('reconstructs Auto V4 summary-completion-text as one source summary layout', async () => {
    const fixture = buildSharedInlineSummaryFixture();
    const summaryQuestions = Array.from({ length: 5 }, (_, index) => {
      const questionNumber = 14 + index;
      return {
        questionNumber,
        questionText: fixture.sharedSummaryLine,
        type: 'summary-completion-text',
        answer: '',
        passageId: 'passage-2',
        confidence: 0.95,
        sectionInstruction: 'Complete the summary below. Choose ONE WORD ONLY from the passage for each answer.',
      };
    });
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-2',
            title: 'Summary source passage',
            content: 'Synthetic passage body has enough source text for the Auto V4 summary layout test.',
            type: 'text',
            imageUrl: null,
            questionStart: 14,
            questionEnd: 18,
            wordCount: 14,
          }],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: summaryQuestions,
          answerKey: {
            14: 'type',
            15: 'change',
            16: 'openness',
            17: 'situations',
            18: 'empathy',
          },
          confidence: 0.95,
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: fixture.raw, sourceName: 'Auto V4 summary fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const taskGroup = Object.values(normalized.document.taskGroups).find(
      (candidate) => candidate.officialTaskType === 'summary-completion-text',
    )!;
    const layout = JSON.parse(taskGroup.layoutHint ?? '{}') as { kind?: string; segments?: readonly string[] };

    expect(layout.kind).toBe('summary-text');
    expect(layout.segments).toHaveLength(6);
    expect(layout.segments?.join(' ')).toContain('Psychologists have traditionally believed');
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it('reconstructs Auto V4 summary-completion-list blanks from mojibake source ellipses', async () => {
    const mojibakeEllipsis = '\u00e2\u20ac\u00a6';
    const blank = mojibakeEllipsis.repeat(6);
    const sharedSummaryLine = [
      `There were ${blank} trends in the data.`,
      `Students found the order ${blank} to recall.`,
      `They read ${blank} words to save time.`,
    ].join(' ');
    const raw = [
      'READING PASSAGE 1',
      'This passage has enough source text for summary list import verification.',
      'It keeps a second sentence so guardrails treat it as a real passage.',
      '',
      'Questions 1-3',
      'Complete the summary using the list of words, A-D, below.',
      sharedSummaryLine
        .replace(blank, `**1** ${blank}`)
        .replace(blank, `**2** ${blank}`)
        .replace(blank, `**3** ${blank}`),
      'A fast B hard C worrying D isolated',
      '',
      'Answers',
      '1 C',
      '2 B',
      '3 A',
    ].join('\n');
    const labeledOptions = [
      { label: 'A', text: 'fast' },
      { label: 'B', text: 'hard' },
      { label: 'C', text: 'worrying' },
      { label: 'D', text: 'isolated' },
    ];
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [{
            id: 'passage-1',
            title: 'Summary list source',
            content: 'This passage has enough source text for summary list import verification.',
            type: 'text',
            imageUrl: null,
            questionStart: 1,
            questionEnd: 3,
            wordCount: 12,
          }],
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [1, 2, 3].map((questionNumber) => ({
            questionNumber,
            questionText: sharedSummaryLine,
            type: 'summary-completion-list',
            answer: ['C', 'B', 'A'][questionNumber - 1],
            passageId: 'passage-1',
            confidence: 0.95,
            sectionInstruction: 'Complete the summary using the list of words, A-D, below.',
            labeledOptions,
          })),
          answerKey: { 1: 'C', 2: 'B', 3: 'A' },
          confidence: 0.95,
          provider: 'gemini',
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 summary list fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    const taskGroup = Object.values(normalized.document.taskGroups).find(
      (candidate) => candidate.officialTaskType === 'summary-completion-list',
    )!;
    const layout = JSON.parse(taskGroup.layoutHint ?? '{}') as { kind?: string; segments?: readonly string[] };
    const prompts = taskGroup.interactionIds.map((interactionId) =>
      normalized.document.interactions[interactionId]?.promptText,
    );

    expect(layout).toMatchObject({ kind: 'summary-list' });
    expect(layout.segments?.join(' ')).not.toContain('A fast B hard C worrying D isolated');
    expect(prompts).toEqual([
      expect.stringContaining('___'),
      expect.stringContaining('___'),
      expect.stringContaining('___'),
    ]);
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it('does not bind Auto V4 parser answers when the raw source has no visible answer key', async () => {
    const v4Extractor = v4ExtractorFor({ answerKey: { 1: 'TRUE', 2: 'FALSE' } });

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawSourceWithAnswerKey.replace(/\nAnswers[\s\S]+$/, ''), sourceName: 'Auto V4 no key fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.answerKeyText).toBeUndefined();
    expect(result.candidate.answerKeyText).toBeUndefined();
    expect(result.candidate.rawText).toContain('"answer":""');
    expect(result.candidate.rawText).not.toContain('"answer":"TRUE"');
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'auto-v4-staged-parser-used', severity: 'info' }),
      expect.objectContaining({ code: 'answer-key-missing', severity: 'warning' }),
    ]));
  });

  it('prefers Auto V4 copied answer-key rows over partial local source extraction', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-2',
      'Do the following statements agree with the information given in Reading Passage 1?',
      '1 The first statement is supported by the passage.',
      '2 The second statement is contradicted by the passage.',
      '',
      'Answers',
      '1 TRUE',
      'This explanatory line is not a key row, but the AI-copied answer key still includes the rest.',
      '2 FALSE',
    ].join('\n');
    const v4Extractor = v4ExtractorFor({ answerKey: { 1: 'TRUE', 2: 'FALSE' } });

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 partial local key fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.answerKeyText).toBe('1 TRUE\n2 FALSE');
    expect(result.candidate.answerKeyText).toBe('1 TRUE\n2 FALSE');
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    expect(validateReadingV2Draft(normalized.document).blockingIssues).toEqual([]);
  });

  it.each([true, false])('keeps missing Auto V4 source questions blocked through Studio hydration (complete key: %s)', async (completeKey) => {
    const raw = [
      'READING PASSAGE 1',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-4',
      'Do the following statements agree with the information given in Reading Passage 1?',
      'TRUE if the statement agrees with the information',
      'FALSE if the statement contradicts the information',
      'NOT GIVEN if there is no information on this',
      '1 The first statement is supported by the passage.',
      '2 The second statement is contradicted by the passage.',
      '3 The third statement needs teacher repair.',
      '4 The fourth statement needs teacher repair.',
      '',
      'Answers',
      '1 TRUE',
      '2 FALSE',
      ...(completeKey ? ['3 TRUE', '4 FALSE'] : []),
    ].join('\n');
    const v4Extractor = v4ExtractorFor();

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Auto V4 binding drift fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.reviewStatus).toBe('needs_review');
    expect(result.questionCount).toBe(2);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'source-question-missing', severity: 'warning' }),
      ...(completeKey ? [expect.objectContaining({ code: 'source-answer-row-unbound', severity: 'warning' })] : []),
    ]));
    expect(result.diagnostics).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'error' }),
    ]));
    expect(result.candidate.publishBlockingPlaceholders).toEqual(expect.arrayContaining([
      expect.stringContaining('Source ledger detected questions 3-4'),
      ...(completeKey ? [expect.stringContaining('Source answer-key rows cannot bind to generated questions: 3-4')] : []),
    ]));
    expect(result.candidate.uncertaintyMarkers).toEqual(expect.arrayContaining([
      ...(completeKey ? [expect.stringContaining('Source answer-key rows cannot bind to generated questions: 3-4')] : []),
    ]));
    const normalized = normalizeReadingV2ImportCandidate(result.candidate);
    assertValidReadingV2CanonicalDocument(normalized.document);
    const context = resolveReadingV2StudioWorkflowContext({
      mode: 'create-from-auto',
      draftId: `missing-source-questions-${completeKey}`,
      materialId: `missing-source-material-${completeKey}`,
      ownerId: 'teacher-1',
      initialImportCandidate: result.candidate,
    });
    const commitAdapter = vi.fn();
    await expect(publishReadingV2StudioDraft({
      draftId: context.draftId,
      materialId: context.materialId,
      document: context.document,
      metadata: context.metadata,
      revision: context.revision,
    }, commitAdapter)).rejects.toThrow();
    expect(commitAdapter).not.toHaveBeenCalled();
    const resumed = resolveReadingV2StudioWorkflowContext({
      mode: 'resume-draft', draftId: context.draftId, ownerId: 'teacher-1',
    });
    expect(validateReadingV2Draft(resumed.document).blockingIssues).toEqual([]);
  });

  it('extracts escaped markdown answer-key rows from pasted source', async () => {
    const v4Extractor = v4ExtractorFor();

    const result = await generateReadingV2AutoImportCandidate(
      {
        rawTestText: rawSourceWithAnswerKey.replace('1 TRUE\n2 FALSE', '1\\. TRUE\n2\\. FALSE'),
        sourceName: 'Escaped key fixture',
      },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.success).toBe(true);
    expect(result.answerKeyText).toBe('1 TRUE\n2 FALSE');
    expect(result.candidate.answerKeyText).toBe('1 TRUE\n2 FALSE');
  });

  it('extracts book-style answer-key headings with reading test page labels', async () => {
    const v4Extractor = rangeExtractorFor([{ passage: 3, start: 31, end: 40 }]);

    const result = await generateReadingV2AutoImportCandidate(
      {
        rawTestText: rawSourceWithBookStyleAnswerKey,
        sourceName: 'Book-style key fixture',
      },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.answerKeyText).not.toContain('1 D');
    expect(result.answerKeyText).not.toContain('23 YES');
    expect(result.answerKeyText).toContain('31 NOT GIVEN');
    expect(result.answerKeyText).toContain('40 A');
    expect(result.answerKeyText).not.toContain('Passage 1');
    expect(result.candidate.answerKeyText).toBe(result.answerKeyText);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'answer-key-extracted', severity: 'info' }),
    ]));
  });

  it('extracts answer-key rows across markdown passage subheadings', async () => {
    const raw = [
      'READING PASSAGE 1',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 1-2',
      'Complete the synthetic IELTS Reading task.',
      '1 Synthetic question 1 ___.',
      '2 Synthetic question 2 ___.',
      '',
      'READING PASSAGE 2',
      'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.',
      'It has a second sentence to avoid being too tiny for guardrails.',
      '',
      'Questions 14-15',
      'Complete the synthetic IELTS Reading task.',
      '14 Synthetic question 14 ___.',
      '15 Synthetic question 15 ___.',
      '',
      '## Answer Cam 10 Reading Test 01',
      '##### Passage 1',
      '1\\. TRUE',
      '2\\. FALSE',
      '##### Passage 2',
      '14\\. viii',
      '15\\. iii',
    ].join('\n');
    const v4Extractor: ReadingV2AutoV4Extractor = {
      parsePassagesOnly: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          passages: [
            { id: 'passage-1', title: 'Passage 1', content: 'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.', type: 'text', imageUrl: null, questionStart: 1, questionEnd: 2, wordCount: 12 },
            { id: 'passage-2', title: 'Passage 2', content: 'This raw teacher source contains enough passage text for Auto Gemini import and Studio review.', type: 'text', imageUrl: null, questionStart: 14, questionEnd: 15, wordCount: 12 },
          ],
          confidence: 0.95,
        },
      }),
      parseQuestionsAndAnswers: vi.fn().mockResolvedValue({
        ok: true,
        meta: readingStageMeta,
        text: '',
        data: {
          questions: [
            { questionNumber: 1, questionText: '1 Synthetic question 1 ___.', type: 'sentence-completion', answer: 'TRUE', passageId: 'passage-1', confidence: 0.95, sectionInstruction: 'Complete the synthetic IELTS Reading task.' },
            { questionNumber: 2, questionText: '2 Synthetic question 2 ___.', type: 'sentence-completion', answer: 'FALSE', passageId: 'passage-1', confidence: 0.95, sectionInstruction: 'Complete the synthetic IELTS Reading task.' },
            { questionNumber: 14, questionText: '14 Synthetic question 14 ___.', type: 'sentence-completion', answer: 'viii', passageId: 'passage-2', confidence: 0.95, sectionInstruction: 'Complete the synthetic IELTS Reading task.' },
            { questionNumber: 15, questionText: '15 Synthetic question 15 ___.', type: 'sentence-completion', answer: 'iii', passageId: 'passage-2', confidence: 0.95, sectionInstruction: 'Complete the synthetic IELTS Reading task.' },
          ],
          answerKey: {},
          confidence: 0.95,
        },
      }),
    };

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Markdown answer-key headings fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    if (!result.success) {
      throw new Error(JSON.stringify(result, null, 2));
    }
    expect(result.answerKeyText?.split(/\r?\n/)).toEqual([
      '1 TRUE',
      '2 FALSE',
      '14 viii',
      '15 iii',
    ]);
  });

  it('extracts dense unheaded answer-key blocks near the end without adding heading exceptions', async () => {
    const v4Extractor = rangeExtractorFor([{ passage: 1, start: 1, end: 10 }]);

    const result = await generateReadingV2AutoImportCandidate(
      {
        rawTestText: rawSourceWithUnheadedAnswerKey,
        sourceName: 'Unheaded key fixture',
      },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.answerKeyText).toBe([
      '1 D',
      '2 B',
      '3 TRUE',
      '4 NOT GIVEN',
      '5 was levelled',
      '6 bricks',
      '7 South Pavilion',
      '8 1796',
      '9 roof',
      '10 A',
    ].join('\n'));
  });

  it('does not treat trailing numbered question text as an answer key', async () => {
    const v4Extractor = rangeExtractorFor([{ passage: 3, start: 31, end: 40 }]);

    const result = await generateReadingV2AutoImportCandidate(
      {
        rawTestText: rawSourceWithNumberedQuestionsOnly,
        sourceName: 'Numbered questions only fixture',
      },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.answerKeyText).toBeUndefined();
    expect(result.candidate.answerKeyText).toBeUndefined();
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'answer-key-missing', severity: 'warning' }),
    ]));
  });

  it('stops extracted answer-key rows before trailing explanation prose', async () => {
    const v4Extractor = v4ExtractorFor();

    const result = await generateReadingV2AutoImportCandidate(
      {
        rawTestText: [
          rawSourceWithAnswerKey,
          '',
          'Explanation: question 1 is supported by paragraph A.',
          'Next material starts here.',
        ].join('\n'),
        sourceName: 'Trailing explanation fixture',
      },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.answerKeyText).toBe('1 TRUE\n2 FALSE');
    expect(result.answerKeyText).not.toContain('Explanation');
  });

  it('strips Gemini answers when the raw source has no visible answer key', async () => {
    const v4Extractor = v4ExtractorFor();
    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawSourceWithAnswerKey.replace(/\nAnswers[\s\S]+$/, ''), sourceName: 'No key fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.answerKeyText).toBeUndefined();
    expect(result.candidate.answerKeyText).toBeUndefined();
    expect(result.candidate.rawText).toContain('"answer":""');
    expect(result.candidate.rawText).not.toContain('"answer":"TRUE"');
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'answer-key-missing', severity: 'warning' }),
    ]));
  });

  it('keeps an inferred extra material actionable when the prose boundary is uncertain', async () => {
    const v4Extractor = rangeExtractorFor([{ passage: 1, start: 1, end: 2 }, { passage: 2, start: 3, end: 4 }]);
    const raw = [
      'READING PASSAGE 1',
      'This source has one strict passage heading and enough text for Auto import.',
      'This loose sentence says Reading Passage 2 has six paragraphs, but it is not a heading.',
      '',
      'Questions 1-2',
      'Complete the sentence below.',
      '1 Synthetic question ___.',
      '2 Synthetic question ___.',
      '',
      'Answers',
      '1 first',
      '2 second',
    ].join('\n');

    const result = await generateReadingV2AutoImportCandidate(
      { rawTestText: raw, sourceName: 'Loose prose extra material fixture' },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.passageCount).toBe(2);
    expect(result.questionCount).toBe(4);
  });

  it('keeps canonical IDs stable when provider passage titles differ', async () => {
    const first = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawSourceWithAnswerKey, sourceName: 'Stable local source name.md' },
      { v4Extractor: v4ExtractorFor({ passageTitle: 'Provider title' }), waitBetweenChunksMs: 0, minInputChars: 10 },
    );
    const second = await generateReadingV2AutoImportCandidate(
      { rawTestText: rawSourceWithAnswerKey, sourceName: 'Stable local source name.md' },
      { v4Extractor: v4ExtractorFor({ passageTitle: 'Different provider title' }), waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    if (!first.success || !second.success) return;

    const firstDocument = normalizeReadingV2ImportCandidate(first.candidate).document;
    const secondDocument = normalizeReadingV2ImportCandidate(second.candidate).document;

    expect(firstDocument.documentId).toBe(secondDocument.documentId);
    expect(firstDocument.sectionIds).toEqual(secondDocument.sectionIds);
    expect(Object.keys(firstDocument.taskGroups)).toEqual(Object.keys(secondDocument.taskGroups));
    expect(Object.keys(firstDocument.interactions)).toEqual(Object.keys(secondDocument.interactions));
    expect(firstDocument.documentId).toContain('stable-local-source-name');
  });

  it('carries canonical validation blockers into the Auto Studio candidate when answers are not source-visible', async () => {
    const v4Extractor = v4ExtractorFor();

    const result = await generateReadingV2AutoImportCandidate(
      {
        rawTestText: rawSourceWithAnswerKey.split('\n').slice(0, 8).join('\n'),
        sourceName: 'No visible answer key fixture',
      },
      { v4Extractor, waitBetweenChunksMs: 0, minInputChars: 10 },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'canonical-validation-blocked', severity: 'warning' }),
    ]));
    expect(result.candidate.publishBlockingPlaceholders).toEqual(expect.arrayContaining([
      expect.stringContaining('Draft validation: Interaction'),
    ]));
    expect(result.candidate.answerKeyText).toBeUndefined();
  });

});
