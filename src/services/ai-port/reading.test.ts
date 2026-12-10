import { afterEach, expect, it, vi } from 'vitest';
import { runReadingPassagesViaPort, runReadingQuestionsViaPort } from './reading';

const gatewaySession = { baseUrl: 'https://gateway.example.test/', token: 'fixture-id-token' };
const model = 'gemini/gemini-3.5-flash-lite';
const meta = { provider: 'gemini', model, taskVersion: 1, attempts: [{ model, outcome: 'ok' }] };

afterEach(() => vi.unstubAllGlobals());

it('preserves passage metadata and question evidence through strict JSON validation', async () => {
  const passageData = {
    passages: [{
      id: 'passage-3',
      title: 'Passage title',
      content: 'A. First paragraph.\n\nB. Second paragraph.',
      type: 'both',
      imageUrl: 'https://example.test/figure.png',
      questionStart: 27,
      questionEnd: 29,
      wordCount: 7,
    }],
    confidence: 96,
  };
  const questionData = {
    questions: [{
      questionNumber: 27,
      questionText: '',
      type: 'summary-completion-list',
      summaryGroupId: 'sc-1',
      sectionInstruction: 'Complete the summary.',
      options: ['first', { label: 'B', text: 'second' }],
      labeledOptions: [{ label: 'A', text: 'first' }, { label: 'B', text: 'second' }],
      optionLabelFormat: 'letter',
      sectionReferences: [{ label: 'B', title: 'Second paragraph', paragraph: 'B' }],
      answer: ['A', 'B'],
      acceptedAnswers: ['A', 'B'],
      originalAIAnswer: 'B',
      passageId: 'passage-3',
      context: { sectionHeading: 'Summary', subsectionLabel: null, contextLines: ['Line 1'], currentLineIndex: 0 },
      confidence: 90,
    }],
    answerKey: { 27: ['A', 'B'], 28: 'C' },
    confidence: 93,
  };
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({
      text: JSON.stringify({
        ...passageData,
        passages: [{ ...passageData.passages[0], questionStart: '27', questionEnd: '29', wordCount: '7' }],
      }),
      meta,
    }))
    .mockResolvedValueOnce(Response.json({ text: ['```json', JSON.stringify(questionData), '```'].join('\n'), meta }));
  vi.stubGlobal('fetch', fetchMock);

  const text = 'Passage source';
  await expect(runReadingPassagesViaPort(text, { gatewaySession })).resolves.toMatchObject({
    ok: true, data: passageData, meta,
  });
  await expect(runReadingQuestionsViaPort(text, { gatewaySession })).resolves.toMatchObject({
    ok: true, data: questionData, meta,
  });
  expect(fetchMock.mock.calls.map(([url, init]) => ({
    url,
    authorization: new Headers(init?.headers).get('Authorization'),
    body: JSON.parse(String(init?.body)),
  }))).toEqual(['reading.passages', 'reading.questions'].map((taskId) => ({
    url: 'https://gateway.example.test/ai/run',
    authorization: 'Bearer fixture-id-token',
    body: { taskId, input: { text } },
  })));
});

it('keeps zero-padded answer keys and tolerates non-numeric ones', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    text: JSON.stringify({
      questions: [{ questionNumber: 1, questionText: 'A question', type: 'short-answer', answer: '' }],
      answerKey: { '01': 'A', '25&26': ['B', 'D'] },
    }),
    meta,
  })));

  await expect(runReadingQuestionsViaPort('Question source', { gatewaySession })).resolves.toMatchObject({
    ok: true, data: { answerKey: { '01': 'A', '25&26': ['B', 'D'] } },
  });
});

it.each([
  { questionNumber: '27' },
  { optionLabelFormat: 'unknown' },
  { labeledOptions: [{ label: 1, text: 'Invalid label' }] },
  { context: { currentLineIndex: '0' } },
])('rejects a complete JSON result with an invalid question field (%j)', async (invalidFields) => {
  const question = { questionNumber: 27, questionText: 'A question', type: 'short-answer', answer: '', ...invalidFields };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    text: JSON.stringify({ questions: [question], answerKey: {} }),
    meta,
  })));

  await expect(runReadingQuestionsViaPort('Question source', { gatewaySession })).resolves.toMatchObject({
    ok: false, error: 'invalid_output', truncatedJson: false, meta: { attempts: meta.attempts },
  });
});
