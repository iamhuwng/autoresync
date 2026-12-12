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
