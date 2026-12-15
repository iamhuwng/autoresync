import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getTask } from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import { runWritingGrade, runWritingSuggestions, runProgressiveFeedback } from './app-wide';
import { generateFormativeFeedbackSnapshot } from '../formativeFeedback.service';

vi.mock('firebase/auth', () => ({ getAuth: () => ({ currentUser: { getIdToken: async () => 'fixture' } }) }));
const request = vi.fn();
beforeEach(() => {
  request.mockReset();
  vi.stubGlobal('fetch', request);
  vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://fixture.example');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const grade = { studentAnswer: 'visited Paris', modelAnswers: ['went to Paris'], originalSentence: 'He went to Paris.', sentenceStarter: 'He' };
const essay = { taskPrompt: 'Summarise.', scope: 'combined' as const, maxFindings: 2, priorFindingsLedger: [],
  essay: { taskNumber: 1 as const, paragraphs: [{ paragraphIndex: 0, sentences: [{ sentenceIndex: 0, text: 'It rise.' }] }] } };
const narrative = { summary: 'Keep going.', progression: 'Better.', regression: 'Steady.', repetition: 'Check verbs.', advice: 'Read.' };
const progress = { current: { windowStart: 1, windowEnd: 2, testCount: 1, averageScore: 56,
  strongestSkills: [], weakestSkills: [], recurringGaps: [] }, previous: null, positives: [], regressions: [],
  repetitions: [], deterministicNarrative: narrative };
const cases = [
  { id: 'thcs.writing.grade', call: () => runWritingGrade(grade), output: { score: 90, feedback: 'Good.' }, bad: { score: 101, feedback: 'Invalid' }, instruction: 'semantically equivalent' },
  { id: 'writing.suggestions', call: () => runWritingSuggestions(essay), output: { findings: [], hasMorePotential: false },
    bad: { findings: [{}], hasMorePotential: false }, instruction: 'priorFindingsLedger' },
  { id: 'feedback.progressive', call: () => runProgressiveFeedback(progress), output: narrative,
    bad: { ...narrative, advice: ' ' }, instruction: 'academic progress coach' },
];
function success(data: unknown) {
  return Response.json({ text: JSON.stringify(data), meta: { provider: 'workers-ai', model: 'cf/gemma-4-26b-a4b-it',
    taskVersion: 2, attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'rate_limited' }, { model: 'cf/gemma-4-26b-a4b-it', outcome: 'ok' }] } });
}
it.each(cases)('validates $id through the port and task registry', async ({ id, call, output, bad, instruction }) => {
  request.mockResolvedValueOnce(success(output));
  expect(await call()).toMatchObject({ ok: true, data: output });
  const body = JSON.parse(request.mock.calls[0][1].body);
  expect(body.taskId).toBe(id);
  const task = getTask(id)!;
  expect(task.roles.includes('student')).toBe(id !== 'writing.suggestions');
  expect(task.validateInput(body.input).ok).toBe(true);
  expect(task.validateInput({ ...body.input, systemPrompt: 'override' }).ok).toBe(false);
  expect(task.validateInput({}).ok).toBe(false);
  expect(task.buildPrompt(body.input).system).toContain(instruction);
  request.mockResolvedValueOnce(success(bad));
  expect(await call()).toMatchObject({ ok: false, error: 'invalid_output' });
  for (const status of [429, 503, 504]) {
    request.mockResolvedValueOnce(Response.json({}, { status }));
    expect(await call()).toMatchObject({ ok: false, status, error: status === 429 ? 'rate_limited' : 'unavailable' });
  }
  expect(request).toHaveBeenCalledTimes(5);
});

it('grounds formative feedback and rejects invented choices for unanswered questions', async () => {
  const question = { questionNumber: 1, questionText: 'He ___ here since 2020.', type: 'verb-form', correctAnswer: 'has lived' };
  const generate = () => generateFormativeFeedbackSnapshot({
    testId: 'test', studentId: 'student', totalPoints: 0, maxPoints: 1, scaledScore: 0, sectionResults: [],
    questionResults: { 1: { ...question, studentAnswer: '', isCorrect: false } },
  } as never, [{ questions: [question] }] as never, { title: 'Practice', gradeLevel: 8 }, 'result');
  const output = { questionTopics: { 1: { topic: 'present perfect', category: 'Grammar' } },
    feedback: { summary: 'Review tenses.', strengths: '', revision: '', critical: '' }, studyRecommendations: [] };
  const explanation = 'The clue "since 2020" shows that the action started in the past and still continues now, so "has lived" works. Use has/have + past participle when a past starting point is still connected to the present.';
  request.mockResolvedValueOnce(success({ ...output, questionExplanations: { 1: 'You left it blank. ' + explanation } }));
  expect((await generate()).mode).toBe('ai');
  const input = JSON.parse(request.mock.calls[0][1].body).input;
  const task = getTask('feedback.formative')!;
  expect(task.validateInput(input).ok).toBe(true);
  expect(task.validateInput({ ...input, userPrompt: 'override' }).ok).toBe(false);
  expect(task.buildPrompt(input).user).toContain('Answer status: UNANSWERED');
  for (const bad of [{}, { ...output, questionExplanations: { 1: 'You chose A. ' + explanation } }]) {
    request.mockResolvedValueOnce(success(bad));
    expect((await generate()).mode).toBe('deterministic');
  }
});

it('writing.suggestions prompt groups issueFamily by focus and avoids empty replacementText template', () => {
  const task = getTask('writing.suggestions')!;
  const prompt = task.buildPrompt(essay);
  expect(prompt.system).toContain('- grammar: tense, agreement, article, plural, preposition, punctuation, sentence-structure, capitalization, pronoun.');
  expect(prompt.system).toContain('- vocabulary-expression: word-choice, collocation, word-form, spelling, register, awkward-phrase, task1-reporting.');
  expect(prompt.system).toContain('omit replacementText completely');
  expect(prompt.system).not.toContain('"replacementText": ""');
});

it('resiliently normalizes live groq/gemma writing.suggestions batches without all-or-nothing rejection', async () => {
  const liveBatch = {
    findings: [
      // Live Defect 1.1: groq/qwen3.8-27b emits focus="grammar" with vocabulary families + benign extra keys
      {
        focus: 'grammar',
        kind: 'correction',
        sentenceIndex: 0,
        anchorText: 'It rise.',
        issueFamily: 'spelling',
        title: 'Spelling error',
        reason: 'Fix spelling.',
        replacementText: 'It rises.',
        confidence: 92.6,
        severity: 'high',
      },
      {
        focus: 'grammar',
        kind: 'comment',
        sentenceIndex: 0,
        anchorText: 'rise',
        issueFamily: 'word-choice',
        title: 'Word choice',
        reason: 'Use a more precise verb.',
        replacementText: '',
        confidence: 140,
      },
      {
        focus: 'grammar',
        kind: 'comment',
        sentenceIndex: 0,
        anchorText: 'It',
        issueFamily: 'word-form',
        title: 'Word form',
        reason: 'Check form.',
        replacementText: '   ',
        confidence: -10,
      },
      // Live Defect 1.2: cf/gemma-4-26b-a4b-it emits focus="vocabulary-expression" with grammar families + unknown "grammar"
      {
        focus: 'vocabulary-expression',
        kind: 'correction',
        sentenceIndex: 0,
        anchorText: 'rise',
        issueFamily: 'agreement',
        title: 'Subject-verb agreement',
        reason: 'Singular subject requires singular verb.',
        replacementText: 'rises',
        confidence: undefined,
      },
      {
        focus: 'vocabulary-expression',
        kind: 'comment',
        sentenceIndex: 0,
        anchorText: 'It rise.',
        issueFamily: 'article',
        title: 'Article usage',
        reason: 'Check article.',
        replacementText: null,
        confidence: 'high',
      },
      {
        focus: 'vocabulary-expression',
        kind: 'comment',
        sentenceIndex: 0,
        anchorText: 'It rise.',
        issueFamily: 'sentence-structure',
        title: 'Sentence structure',
        reason: 'Expand sentence.',
        confidence: 80,
      },
      // Dropped: unknown issueFamily ("grammar")
      {
        focus: 'vocabulary-expression',
        kind: 'comment',
        sentenceIndex: 0,
        anchorText: 'It rise.',
        issueFamily: 'grammar',
        title: 'Unknown family',
        reason: 'Should drop only this item.',
        confidence: 70,
      },
      // Live Defect 1.3: dropped correction missing replacementText
      {
        focus: 'grammar',
        kind: 'correction',
        sentenceIndex: 0,
        anchorText: 'rise',
        issueFamily: 'tense',
        title: 'Missing replacement',
        reason: 'Correction without replacement must drop.',
        replacementText: '   ',
        confidence: 88,
      },
      // Dropped: invalid sentenceIndex
      {
        focus: 'grammar',
        kind: 'comment',
        sentenceIndex: -1,
        anchorText: 'rise',
        issueFamily: 'tense',
        title: 'Bad index',
        reason: 'Negative index.',
        confidence: 80,
      },
    ],
    hasMorePotential: true,
  };

  request.mockResolvedValueOnce(success(liveBatch));
  const result = await runWritingSuggestions({ ...essay, maxFindings: 10 });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('expected ok result');

  expect(result.data.hasMorePotential).toBe(true);
  expect(result.data.findings).toEqual([
    {
      focus: 'vocabulary-expression',
      kind: 'correction',
      sentenceIndex: 0,
      anchorText: 'It rise.',
      issueFamily: 'spelling',
      title: 'Spelling error',
      reason: 'Fix spelling.',
      replacementText: 'It rises.',
      confidence: 93,
    },
    {
      focus: 'vocabulary-expression',
      kind: 'comment',
      sentenceIndex: 0,
      anchorText: 'rise',
      issueFamily: 'word-choice',
      title: 'Word choice',
      reason: 'Use a more precise verb.',
      confidence: 100,
    },
    {
      focus: 'vocabulary-expression',
      kind: 'comment',
      sentenceIndex: 0,
      anchorText: 'It',
      issueFamily: 'word-form',
      title: 'Word form',
      reason: 'Check form.',
      confidence: 0,
    },
    {
      focus: 'grammar',
      kind: 'correction',
      sentenceIndex: 0,
      anchorText: 'rise',
      issueFamily: 'agreement',
      title: 'Subject-verb agreement',
      reason: 'Singular subject requires singular verb.',
      replacementText: 'rises',
      confidence: 50,
    },
    {
      focus: 'grammar',
      kind: 'comment',
      sentenceIndex: 0,
      anchorText: 'It rise.',
      issueFamily: 'article',
      title: 'Article usage',
      reason: 'Check article.',
      confidence: 50,
    },
    {
      focus: 'grammar',
      kind: 'comment',
      sentenceIndex: 0,
      anchorText: 'It rise.',
      issueFamily: 'sentence-structure',
      title: 'Sentence structure',
      reason: 'Expand sentence.',
      confidence: 80,
    },
  ]);

  // Slicing to input.maxFindings instead of failing the batch
  request.mockResolvedValueOnce(success(liveBatch));
  const sliced = await runWritingSuggestions({ ...essay, maxFindings: 2 });
  expect(sliced.ok).toBe(true);
  if (!sliced.ok) throw new Error('expected sliced result');
  expect(sliced.data.findings).toHaveLength(2);
  expect(sliced.data.findings[0]?.issueFamily).toBe('spelling');
  expect(sliced.data.findings[1]?.issueFamily).toBe('word-choice');

  // Total-garbage batches still return invalid_output so fallback triggers
  for (const garbage of [
    [],
    { notFindings: [] },
    { findings: 'none' },
    {
      findings: [
        {
          focus: 'grammar',
          kind: 'correction',
          sentenceIndex: 0,
          anchorText: 'rise',
          issueFamily: 'tense',
          title: 'Missing replacement',
          reason: 'No replacement.',
          confidence: 80,
        },
        {
          focus: 'vocabulary-expression',
          kind: 'comment',
          sentenceIndex: 0,
          anchorText: 'rise',
          issueFamily: 'grammar',
          title: 'Unknown family',
          reason: 'Invalid family.',
          confidence: 80,
        },
      ],
      hasMorePotential: false,
    },
  ]) {
    request.mockResolvedValueOnce(success(garbage));
    expect(await runWritingSuggestions(essay)).toMatchObject({ ok: false, error: 'invalid_output' });
  }
});
