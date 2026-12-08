import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MassAnswerImportPanel from './MassAnswerImportPanel';
import { MissingAnswerKeyDialog } from './modals/MissingAnswerKeyDialog';
import THCSFillInBlock from './thcs-editor/THCSFillInBlock';
import THCSWritingBlock from './thcs-editor/THCSWritingBlock';
import { ToastContainer, toast } from './modern';
import type { THCSQuestion } from '../types/thcs-test.types';

const {
  parseAnswerKeyViaPortMock,
  inferAnswerKeyViaPortMock,
  suggestAlternativesViaPortMock,
} = vi.hoisted(() => ({
  parseAnswerKeyViaPortMock: vi.fn(),
  inferAnswerKeyViaPortMock: vi.fn(),
  suggestAlternativesViaPortMock: vi.fn(),
}));

vi.mock('../services/ai-port', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/ai-port')>();
  return {
    ...actual,
    parseAnswerKeyViaPort: parseAnswerKeyViaPortMock,
    inferAnswerKeyViaPort: inferAnswerKeyViaPortMock,
    suggestAlternativesViaPort: suggestAlternativesViaPortMock,
  };
});

beforeEach(() => {
  parseAnswerKeyViaPortMock.mockReset();
  inferAnswerKeyViaPortMock.mockReset();
  suggestAlternativesViaPortMock.mockReset();
  toast.clear();
});

describe('Migrated Answer-Key Callers (Slice 3)', () => {
  it('MassAnswerImportPanel parses via answerKey.parse and surfaces failure without retrying', async () => {
    const onApplyAnswers = vi.fn();
    const onClose = vi.fn();

    parseAnswerKeyViaPortMock.mockResolvedValueOnce({
      ok: false,
      error: 'truncated',
      status: 422,
      meta: { attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'truncated' }] },
    });

    render(
      <MassAnswerImportPanel
        questions={{ 1: { question: 'Q1' }, 2: { question: 'Q2' } }}
        totalQuestions={2}
        onApplyAnswers={onApplyAnswers}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Paste Answer Key Text/i), {
      target: { value: '1. TRUE\n2. B and D' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Parse Answers/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/cut off/i);
    expect(parseAnswerKeyViaPortMock).toHaveBeenCalledTimes(1);
    expect(parseAnswerKeyViaPortMock).toHaveBeenCalledWith({
      answerKeyText: '1. TRUE\n2. B and D',
      startQuestion: 1,
      endQuestion: 2,
    });

    // Now succeed on user-triggered click and apply
    parseAnswerKeyViaPortMock.mockResolvedValueOnce({
      ok: true,
      data: { answerKey: { 1: 'TRUE', 2: ['B', 'D'] }, confidence: 95 },
      text: '{"answerKey":{"1":"TRUE","2":["B","D"]},"confidence":95}',
      meta: {
        provider: 'groq',
        model: 'groq/qwen3.8-27b',
        taskVersion: 1,
        attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Parse Answers/i }));
    const applyBtn = await screen.findByRole('button', { name: /Apply 2 Answers/i });
    expect(screen.getByText('TRUE')).toBeVisible();
    expect(screen.getByText('B, D')).toBeVisible();
    fireEvent.click(applyBtn);

    expect(onApplyAnswers).toHaveBeenCalledWith({ 1: 'TRUE', 2: ['B', 'D'] });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('MissingAnswerKeyDialog uses answerKey.infer on open and answerKey.parse on manual paste without retry loops', async () => {
    inferAnswerKeyViaPortMock.mockResolvedValueOnce({
      ok: false,
      error: 'invalid_output',
      truncatedJson: false,
      meta: { attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' }] },
    });
    parseAnswerKeyViaPortMock.mockResolvedValueOnce({
      ok: true,
      data: { answerKey: { 3: 'TRUE', 4: ['B', 'D'] }, confidence: 90 },
      text: '{"answerKey":{"3":"TRUE","4":["B","D"]},"confidence":90}',
      meta: {
        provider: 'groq',
        model: 'groq/qwen3.8-27b',
        taskVersion: 1,
        attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
      },
    });

    const onAnswersParsed = vi.fn();
    render(
      <MissingAnswerKeyDialog
        isOpen
        onClose={vi.fn()}
        missingCount={2}
        totalCount={4}
        testContent="The Amazon rainforest is vast."
        questionsWithoutAnswers={[
          {
            number: 3,
            questionText: 'Which forest?',
            type: 'multiple-choice',
            labeledOptions: { A: 'Congo', B: 'Amazon' },
          },
          {
            number: 4,
            questionText: 'It is vast.',
            type: 'true-false-not-given',
          },
        ]}
        onAnswersParsed={onAnswersParsed}
        onSaveIncomplete={vi.fn()}
      />,
    );

    expect(await screen.findByText(/unexpected format/i)).toBeInTheDocument();
    expect(inferAnswerKeyViaPortMock).toHaveBeenCalledTimes(1);
    expect(inferAnswerKeyViaPortMock).toHaveBeenCalledWith({
      passagesText: 'The Amazon rainforest is vast.',
      questions: [
        {
          number: 3,
          questionText: 'Which forest?',
          type: 'multiple-choice',
          labeledOptions: { A: 'Congo', B: 'Amazon' },
        },
        {
          number: 4,
          questionText: 'It is vast.',
          type: 'true-false-not-given',
        },
      ],
    });

    fireEvent.change(screen.getByPlaceholderText(/Paste your answer key here/i), {
      target: { value: '3. B\n4. TRUE' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Parse Answer Key with AI/i }));

    await waitFor(() => {
      expect(parseAnswerKeyViaPortMock).toHaveBeenCalledWith({
        answerKeyText: '3. B\n4. TRUE',
        startQuestion: 3,
        endQuestion: 4,
      });
    });

    const apply = await screen.findByRole('button', { name: /Apply Answers & Continue Editing/i });
    expect(screen.getByText('B, D')).toBeVisible();
    fireEvent.click(apply);
    expect(onAnswersParsed).toHaveBeenCalledWith({ 3: 'TRUE', 4: ['B', 'D'] });
  });

  it('THCSFillInBlock calls answerKey.suggestAlternatives and announces failures via toast without retry', async () => {
    const question: THCSQuestion = {
      id: 'q1',
      questionNumber: 1,
      type: 'verb-form',
      questionText: 'Complete the sentence',
      sentenceTemplate: 'She ___ (teach) English for 5 years.',
      blankAnswers: [{ acceptedAnswers: ['has taught'] }],
      points: 1,
    };
    const onUpdate = vi.fn();

    suggestAlternativesViaPortMock.mockResolvedValueOnce({
      ok: false,
      error: 'unavailable',
      status: 503,
      meta: { attempts: [] },
    });

    render(
      <>
        <ToastContainer />
        <THCSFillInBlock question={question} onUpdate={onUpdate} />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Suggest Alternatives/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable/i);
    expect(suggestAlternativesViaPortMock).toHaveBeenCalledTimes(1);
    expect(suggestAlternativesViaPortMock).toHaveBeenCalledWith({
      originalSentence: 'She ___ (teach) English for 5 years.',
      existingAnswers: ['has taught'],
      questionType: 'fill-in',
      context: { sentenceTemplate: 'She ___ (teach) English for 5 years.' },
    });
    expect(onUpdate).not.toHaveBeenCalled();

    // Success path
    suggestAlternativesViaPortMock.mockResolvedValueOnce({
      ok: true,
      data: [{ answer: 'has been teaching', confidence: 92 }],
      text: '{"suggestions":[{"answer":"has been teaching","confidence":92}]}',
      meta: {
        provider: 'groq',
        model: 'groq/qwen3.8-27b',
        taskVersion: 1,
        attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Suggest Alternatives/i }));

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          blankAnswers: [
            expect.objectContaining({
              aiSuggestions: [{ answer: 'has been teaching', confidence: 92, approved: false }],
            }),
          ],
        }),
      );
    });
  });

  it('THCSWritingBlock calls answerKey.suggestAlternatives with starter/keyword context and appends unique answers', async () => {
    const question: THCSQuestion = {
      id: 'q2',
      questionNumber: 2,
      type: 'sentence-rewrite-keyword',
      questionText: 'Rewrite the sentence',
      originalSentence: 'Although it rained, we went out.',
      keyword: 'DESPITE',
      modelAnswers: ['Despite the rain, we went out.'],
      points: 1,
    };
    const onUpdate = vi.fn();

    suggestAlternativesViaPortMock.mockResolvedValueOnce({
      ok: true,
      data: [
        { answer: 'Despite the rain, we went out.', confidence: 95 },
        { answer: 'Despite the fact that it rained, we went out.', confidence: 88 },
      ],
      text: '{"suggestions":[]}',
      meta: {
        provider: 'groq',
        model: 'groq/qwen3.8-27b',
        taskVersion: 1,
        attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
      },
    });

    render(
      <>
        <ToastContainer />
        <THCSWritingBlock question={question} onUpdate={onUpdate} />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Suggest Alternatives/i }));

    await waitFor(() => {
      expect(suggestAlternativesViaPortMock).toHaveBeenCalledWith({
        originalSentence: 'Although it rained, we went out.',
        existingAnswers: ['Despite the rain, we went out.'],
        questionType: 'writing',
        context: { keyword: 'DESPITE' },
      });
      expect(onUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          modelAnswers: [
            'Despite the rain, we went out.',
            'Despite the fact that it rained, we went out.',
          ],
        }),
      );
    });
  });
});
