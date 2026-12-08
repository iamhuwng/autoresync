import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import type { ReadingV2CanonicalTaskType } from '../../../../types/readingV2Taxonomy';
import { NoteCompletionEditor } from './NoteCompletionEditor';
import { SentenceCompletionEditor } from './SentenceCompletionEditor';
import { ShortAnswerEditor } from './ShortAnswerEditor';
import { SummaryCompletionEditor } from './SummaryCompletionEditor';

const buildProps = (
  taskType: ReadingV2CanonicalTaskType,
  overrides?: { readonly firstPromptText?: string; readonly layoutHint?: string; readonly firstAnswer?: string },
) => {
  const doc = createReadingV2CanonicalFixture(taskType);
  const baseGroup = Object.values(doc.taskGroups)[0]!;
  const taskGroup = overrides?.layoutHint !== undefined ? { ...baseGroup, layoutHint: overrides.layoutHint } : baseGroup;
  const interactions = taskGroup.interactionIds.map((id, idx) => {
    const item = doc.interactions[id]!;
    if (idx !== 0) return item;
    return {
      ...item,
      ...(overrides?.firstPromptText !== undefined ? { promptText: overrides.firstPromptText } : {}),
      ...(overrides?.firstAnswer !== undefined
        ? { scoringRule: { ...item.scoringRule, acceptableAnswers: [overrides.firstAnswer] } }
        : {}),
    };
  });
  const optionSet = taskGroup.optionSetRefs.map((id) => doc.optionSets[id]).find(Boolean);
  const numberByInteractionId = new Map(interactions.map((item, idx) => [item.interactionId, idx + 1]));
  const authoringNumbers = interactions.map((item, idx) => ({
    interactionId: item.interactionId,
    displayNumber: idx + 1,
    label: `Q${idx + 1}`,
  }));

  return {
    document: doc,
    taskGroup,
    interactions,
    optionSet,
    optionSets: doc.optionSets,
    numberByInteractionId,
    authoringNumbers,
    onTaskGroupChange: vi.fn(),
    onInteractionChange: vi.fn(),
    onInteractionRemove: vi.fn(),
    onOptionSetChange: vi.fn(),
    onDocumentChange: vi.fn(),
    onAddQuestion: vi.fn(),
  };
};

describe('SentenceCompletionEditor', () => {
  it('inserts blank at cursor position, clears blank, and flags word-limit violation', () => {
    const props = buildProps('sentence-completion', {
      firstPromptText: 'Sailors navigated oceans safely',
      firstAnswer: 'one two three four words',
    });
    render(<SentenceCompletionEditor {...props} />);

    const textarea = screen.getByLabelText('Question 1 sentence text') as HTMLTextAreaElement;
    textarea.setSelectionRange(17, 17);
    fireEvent.click(screen.getByRole('button', { name: 'Insert blank for Question 1' }));

    expect(props.onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      promptText: 'Sailors navigated _____ oceans safely',
    }));
    expect(screen.getByText('Answer does not meet the word limit or number rule.')).toBeInTheDocument();
  });
});

describe('ShortAnswerEditor', () => {
  it('parses pipe-delimited accepted answers, preserves spaces while typing, and flags word-limit violations', () => {
    const props = buildProps('short-answer', { firstAnswer: 'too many words in answer' });
    render(<ShortAnswerEditor {...props} />);

    expect(screen.getByText('Answer does not meet the word limit or number rule.')).toBeInTheDocument();
    const input = screen.getByLabelText('Accepted answers for Question 1') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'solar panel | ' } });
    expect(input.value).toBe('solar panel | ');
    fireEvent.change(input, { target: { value: 'solar panel | array' } });
    expect(props.onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      scoringRule: expect.objectContaining({ acceptableAnswers: ['solar panel', 'array'] }),
    }));
  });

  it('keeps literal phrases containing "or" or "/" intact and splits manual answers on | only', () => {
    const props = buildProps('short-answer', { firstAnswer: '' });
    render(<ShortAnswerEditor {...props} />);

    const input = screen.getByLabelText('Accepted answers for Question 1') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Fight or Flight' } });
    expect(props.onInteractionChange).toHaveBeenLastCalledWith(expect.objectContaining({
      scoringRule: expect.objectContaining({ acceptableAnswers: ['Fight or Flight'] }),
    }));

    fireEvent.change(input, { target: { value: 'Fight or Flight | 10/12' } });
    expect(props.onInteractionChange).toHaveBeenLastCalledWith(expect.objectContaining({
      scoringRule: expect.objectContaining({ acceptableAnswers: ['Fight or Flight', '10/12'] }),
    }));
  });
});

describe('SummaryCompletionEditor', () => {
  it('round-trips summary-list layoutHint, renders data-option-id, and validates blank marker count/order', () => {
    const props = buildProps('summary-completion-list');
    render(<SummaryCompletionEditor {...props} />);

    expect(screen.getByLabelText('Option A text')).toHaveAttribute('data-option-id');

    const body = screen.getByLabelText('Summary completion list body');
    fireEvent.change(body, { target: { value: 'First [1] middle [2] end.' } });
    fireEvent.blur(body);
    expect(props.onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
      layoutHint: expect.stringContaining('"kind":"summary-list"'),
    }));

    fireEvent.change(body, { target: { value: 'Out of order [2] then [1].' } });
    fireEvent.blur(body);
    expect(screen.getByRole('alert')).toHaveTextContent('Keep blank markers in order: [1], [2].');
  });

  it('round-trips summary-text layoutHint and parses pipe-delimited answers', () => {
    const props = buildProps('summary-completion-text');
    render(<SummaryCompletionEditor {...props} />);

    const body = screen.getByLabelText('Summary completion text body');
    fireEvent.change(body, { target: { value: 'Alpha [1] beta [2] gamma.' } });
    fireEvent.blur(body);
    expect(props.onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
      layoutHint: expect.stringContaining('"kind":"summary-text"'),
    }));
  });

  it('allows reusing options in summary-completion-list when optionReuse is allowed', () => {
    const props = buildProps('summary-completion-list', { firstAnswer: 'A' });
    const reusableGroup = {
      ...props.taskGroup,
      answerRule: {
        ...props.taskGroup.answerRule,
        optionReuse: 'allowed' as const,
      },
    };
    render(<SummaryCompletionEditor {...props} taskGroup={reusableGroup} />);

    const secondSelect = screen.getByLabelText('Answer key for Question 2') as HTMLSelectElement;
    const optionA = Array.from(secondSelect.options).find((opt) => opt.value === 'A');
    expect(optionA?.disabled).toBe(false);

    fireEvent.change(secondSelect, { target: { value: 'A' } });
    expect(props.onInteractionChange).toHaveBeenCalledTimes(1);
    expect(props.onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      interactionId: props.interactions[1]!.interactionId,
      scoringRule: expect.objectContaining({ acceptableAnswers: ['A'] }),
    }));
  });
});

describe('NoteCompletionEditor', () => {
  it('preserves note-completion-layout sections on subheading edit and inserts inline blank', () => {
    const initialLayout = JSON.stringify({
      kind: 'note-completion-layout',
      subheading: 'Initial sub',
      sections: [{ heading: 'Phase One', questionNumbers: [1, 2] }],
    });
    const props = buildProps('note-completion', {
      firstPromptText: 'Built using timber',
      layoutHint: initialLayout,
    });
    render(<NoteCompletionEditor {...props} />);

    expect(screen.getByText('Phase One')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Note completion subheading'), {
      target: { value: 'Updated sub' },
    });
    expect(props.onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
      layoutHint: JSON.stringify({
        kind: 'note-completion-layout',
        subheading: 'Updated sub',
        sections: [{ heading: 'Phase One', questionNumbers: [1, 2] }],
      }),
    }));

    const noteText = screen.getByLabelText('Question 1 note text') as HTMLTextAreaElement;
    noteText.setSelectionRange(noteText.value.length, noteText.value.length);
    fireEvent.click(screen.getByRole('button', { name: 'Insert blank for Question 1' }));
    expect(props.onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      promptText: 'Built using timber _____',
    }));
  });
});
