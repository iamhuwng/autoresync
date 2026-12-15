import '@testing-library/jest-dom';

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../services/r2Storage', () => ({
  default: {
    uploadImageReplacement: vi.fn(),
  },
}));

import QuestionEditorPanel from './QuestionEditorPanel';

describe('QuestionEditorPanel', () => {
  it('shows a read-only notice for canonical table-completion member questions', () => {
    render(
      <QuestionEditorPanel
        question={{
          number: 1,
          type: 'table-completion',
          question: 'legacy fallback',
          answer: '',
          groupId: 'group-table-1',
          blankId: 'blank-1',
          anchorId: 'anchor-1',
          groupTaskType: 'table-completion',
        }}
        questionIndex={0}
        totalQuestions={2}
        onUpdate={vi.fn()}
        onClose={vi.fn()}
        onReset={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
      />,
    );

    expect(screen.getByText('Canonical Table Group')).toBeInTheDocument();
    expect(
      screen.getByText(/published canonical table-completion group/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/read-only in the flat editor/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close question editor' })).toBeInTheDocument();
  });

  it('edits multiple-choice question text, options, answer radios, and timer with native controls', () => {
    const onUpdate = vi.fn();
    render(
      <QuestionEditorPanel
        question={{
          number: 1,
          type: 'multiple-choice',
          question: 'What is the capital of France?',
          options: ['Paris', 'London', 'Berlin', 'Rome'],
          answer: 'Paris',
          timer: 30,
        }}
        questionIndex={0}
        totalQuestions={3}
        onUpdate={onUpdate}
        onClose={vi.fn()}
        onReset={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        isFirst
        isLast={false}
      />,
    );

    const questionField = screen.getByLabelText(/Question Text/i);
    fireEvent.change(questionField, { target: { value: 'Capital city of France?' } });
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ question: 'Capital city of France?' }),
    );

    const londonRadio = screen.getByRole('radio', { name: /B:\s*London/i });
    fireEvent.click(londonRadio);
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ answer: 'London' }),
    );

    const timerInput = screen.getByLabelText(/Timer \(seconds\)/i);
    fireEvent.change(timerInput, { target: { value: '45' } });
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ timer: 45 }),
    );
  });

  it('toggles multiple-select answers with native checkboxes and reports missing-answer warnings', () => {
    const onUpdate = vi.fn();
    render(
      <QuestionEditorPanel
        question={{
          number: 2,
          type: 'multiple-select',
          question: 'Pick prime numbers',
          options: ['Two', 'Four', 'Five'],
          answer: [],
          timer: 20,
        }}
        questionIndex={1}
        totalQuestions={3}
        onUpdate={onUpdate}
        onClose={vi.fn()}
        onReset={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        isFirst={false}
        isLast={false}
      />,
    );

    expect(screen.getAllByText('Correct answer is not set').length).toBeGreaterThan(0);

    const twoCheckbox = screen.getByRole('checkbox', { name: /A:\s*Two/i });
    fireEvent.click(twoCheckbox);
    expect(onUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ answer: ['Two'] }),
    );
  });

  it('opens and closes the native image upload dialog for completion/diagram questions', () => {
    render(
      <QuestionEditorPanel
        question={{
          number: 1,
          type: 'diagram-labeling',
          question: 'Label the diagram',
          answer: 'Engine',
          timer: 30,
        }}
        questionIndex={0}
        totalQuestions={1}
        onUpdate={vi.fn()}
        onClose={vi.fn()}
        onReset={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        isFirst
        isLast
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Upload Image/i }));
    expect(screen.getByRole('heading', { name: 'Upload Question Image to Cloud Storage' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enable Cloud Upload' }));
    expect(screen.getByLabelText('Choose question image file')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Close Upload Question Image/i }));
    expect(screen.queryByRole('heading', { name: 'Upload Question Image to Cloud Storage' })).not.toBeInTheDocument();
  });
});
