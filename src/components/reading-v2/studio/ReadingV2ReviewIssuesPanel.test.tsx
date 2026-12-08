import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReadingV2ReviewIssue } from '../../../services/reading-v2/readingV2ReviewIssueMapping.service';
import { ReadingV2ReviewIssuesPanel } from './ReadingV2ReviewIssuesPanel';

const answerIssue: ReadingV2ReviewIssue = {
  id: 'answer:stable-q12',
  severity: 'publish-blocker',
  tier: 'blocker',
  source: 'answer-key',
  type: 'missing-answer',
  label: 'Question 12',
  detail: 'Answer needed',
  originalMessage: 'Enter an answer for Question 12.',
  target: { interactionId: 'stable-q12', field: 'answer' },
  actionLabel: 'Edit answer',
};

const suggestionIssue: ReadingV2ReviewIssue = {
  id: 'advisory:q13-word-limit',
  severity: 'needs-review',
  tier: 'advisory',
  source: 'validation',
  type: 'completion-answer-rule-mismatch',
  label: 'Question 13',
  detail: 'Check answer rule',
  originalMessage: 'Answer exceeds the configured word limit.',
  target: { interactionId: 'stable-q13', field: 'answer' },
  actionLabel: 'Edit answer',
};

const sourceIssue: ReadingV2ReviewIssue = {
  id: 'source:question-14',
  severity: 'publish-blocker',
  tier: 'grading-blocker',
  source: 'source-comparison',
  type: 'source-question-missing',
  label: 'Supplied question 14',
  detail: 'Question needed',
  originalMessage: 'This supplied question is missing from the draft.',
  target: { sourceRequirementId: 'source-q14' },
  sourceExcerpt: '14 The river flows towards ___.',
};

const importNoteIssue: ReadingV2ReviewIssue = {
  id: 'import:note-1',
  severity: 'info',
  tier: 'advisory',
  source: 'import-review',
  type: 'source-passage-incomplete',
  label: 'Passage 1',
  detail: 'Restore passage text',
  originalMessage: 'Passage text differs from imported source.',
  target: { stimulusId: 'stim-1', sourceRequirementId: 'req-p1' },
};

describe('ReadingV2ReviewIssuesPanel', () => {
  it('groups issues into Blockers, Suggestions, and Import Notes and activates concrete edit actions', () => {
    const onIssueActivate = vi.fn();
    render(
      <ReadingV2ReviewIssuesPanel
        issues={[answerIssue, suggestionIssue, sourceIssue, importNoteIssue]}
        selectedIssueId={answerIssue.id}
        open
        onOpenChange={vi.fn()}
        onIssueActivate={onIssueActivate}
      />,
    );

    const panel = screen.getByRole('dialog', { name: 'Review issues' });
    expect(within(panel).getByText('4 current issues')).toBeInTheDocument();

    const blockersSection = within(panel).getByTestId('rv2-review-tier-blockers');
    const suggestionsSection = within(panel).getByTestId('rv2-review-tier-suggestions');
    const notesSection = within(panel).getByTestId('rv2-review-tier-import-notes');

    expect(within(blockersSection).getByText(/Blockers \(2\)/)).toBeInTheDocument();
    expect(within(suggestionsSection).getByText(/Suggestions \(1\)/)).toBeInTheDocument();
    expect(within(notesSection).getByText(/Import Notes \(1\)/)).toBeInTheDocument();

    expect(within(panel).queryByText(sourceIssue.sourceExcerpt!)).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Edit answer' }));
    expect(onIssueActivate).toHaveBeenCalledWith(answerIssue);

    fireEvent.click(within(blockersSection).getByRole('button', { name: /Supplied question 14: Question needed/i }));
    expect(within(panel).getByText(sourceIssue.sourceExcerpt!)).toBeInTheDocument();
  });

  it('keeps source-only recovery actionable and announces resolution as findings disappear', () => {
    const props = {
      open: true,
      onOpenChange: vi.fn(),
      onIssueActivate: vi.fn(),
      renderResolution: () => <button type="button">Add questions</button>,
    };
    const { rerender } = render(<ReadingV2ReviewIssuesPanel {...props} issues={[sourceIssue]} />);
    expect(screen.getByRole('button', { name: 'Add questions' })).toBeInTheDocument();
    rerender(<ReadingV2ReviewIssuesPanel {...props} issues={[]} />);
    expect(screen.getByRole('status')).toHaveTextContent('All issues resolved.');
    expect(screen.queryByLabelText('Issue details')).not.toBeInTheDocument();
  });

  it('explains a source answer-choice mismatch and offers a direct edit destination', () => {
    const issue: ReadingV2ReviewIssue = {
      id: 'source:bank',
      severity: 'publish-blocker',
      tier: 'blocker',
      source: 'source-comparison',
      type: 'source-bank-mismatch',
      label: 'Questions 37-40',
      detail: 'Approve or edit answer bank',
      originalMessage: 'Compare the required source options with the current answer bank.',
      target: { taskGroupId: 'group-37-40', questionRange: { start: 37, end: 40 }, sourceRequirementId: 'bank' },
    };
    const onIssueActivate = vi.fn();
    render(
      <ReadingV2ReviewIssuesPanel
        issues={[issue]}
        open
        onOpenChange={vi.fn()}
        onIssueActivate={onIssueActivate}
        renderResolution={() => <button type="button">Approve current answer bank</button>}
      />,
    );

    expect(screen.getByText('Questions 37-40 has answer choices that differ from the pasted source.')).toBeInTheDocument();
    expect(screen.getByText(/Compare the source choices with the current choices below/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Questions 37-40 to edit choices' }));
    expect(onIssueActivate).toHaveBeenCalledWith(issue);
  });

  it('opens with focus, traps tab, closes with Escape and restores the trigger', () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <>
        <button type="button">Review 1 issue</button>
        <ReadingV2ReviewIssuesPanel issues={[answerIssue]} open={false} onOpenChange={onOpenChange} onIssueActivate={vi.fn()} />
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Review 1 issue' });
    trigger.focus();
    rerender(
      <>
        <button type="button">Review 1 issue</button>
        <ReadingV2ReviewIssuesPanel issues={[answerIssue]} open onOpenChange={onOpenChange} onIssueActivate={vi.fn()} />
      </>,
    );
    const close = screen.getByRole('button', { name: 'Close review issues' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('button', { name: 'Edit answer' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    rerender(
      <>
        <button type="button">Review 1 issue</button>
        <ReadingV2ReviewIssuesPanel issues={[answerIssue]} open={false} onOpenChange={onOpenChange} onIssueActivate={vi.fn()} />
      </>,
    );
    expect(trigger).toHaveFocus();
  });
});
