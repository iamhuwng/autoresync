import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { FeedbackDisplay } from './FeedbackDisplay';

describe('FeedbackDisplay', () => {
  const fixedNow = new Date('2026-06-01T12:00:00.000Z').getTime();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders overall highlighted feedback cleanly without MantineProvider', () => {
    const { container } = render(
      <FeedbackDisplay
        feedback={'Strong coherence across paragraphs.\nWatch verb tense in Task 2.'}
        teacherName="Ms. Nguyen"
        updatedAt={fixedNow - 5 * 60 * 1000}
        isOverall={true}
        questionId="4"
        questionText="Should not render for overall feedback"
        variant="highlighted"
      />,
    );

    const article = screen.getByRole('article', { name: 'Overall Feedback' });
    expect(article).toHaveClass('feedback-display', 'feedback-display--overall', 'feedback-display--highlighted');
    expect(screen.getByRole('heading', { name: 'Overall Feedback' })).toBeInTheDocument();
    expect(screen.queryByText('Q4')).not.toBeInTheDocument();
    expect(screen.queryByText(/Should not render/)).not.toBeInTheDocument();
    expect(screen.getByText(/Strong coherence across paragraphs\./)).toBeInTheDocument();
    expect(screen.getByText(/Watch verb tense in Task 2\./)).toBeInTheDocument();
    expect(screen.getByText('Ms. Nguyen')).toBeInTheDocument();
    expect(screen.getByText('5 minutes ago')).toBeInTheDocument();
    expect(container.querySelector('time')).toHaveAttribute(
      'dateTime',
      new Date(fixedNow - 5 * 60 * 1000).toISOString(),
    );
  });

  it('renders per-question feedback with badge, question context, and metadata', () => {
    render(
      <FeedbackDisplay
        feedback="Check the plural noun agreement."
        teacherName="Mr. Tran"
        updatedAt={fixedNow - 2 * 60 * 60 * 1000}
        questionId="12"
        questionText="What does the speaker say about museum hours?"
      />,
    );

    const article = screen.getByRole('article', { name: 'Question Feedback' });
    expect(article).toHaveClass('feedback-display', 'feedback-display--question');
    expect(screen.getByRole('heading', { name: 'Question Feedback' })).toBeInTheDocument();
    expect(screen.getByText('Q12')).toHaveAttribute('aria-label', 'Question 12');
    expect(screen.getByText('"What does the speaker say about museum hours?"')).toBeInTheDocument();
    expect(screen.getByText('Check the plural noun agreement.')).toBeInTheDocument();
    expect(screen.getByText('Mr. Tran')).toBeInTheDocument();
    expect(screen.getByText('2 hours ago')).toBeInTheDocument();
  });

  it('hides question context in compact variant while keeping badge and feedback', () => {
    render(
      <FeedbackDisplay
        feedback="Short note"
        updatedAt={fixedNow - 3 * 24 * 60 * 60 * 1000}
        questionId="7"
        questionText="Hidden in compact mode"
        variant="compact"
      />,
    );

    expect(screen.getByRole('article', { name: 'Question Feedback' })).toHaveClass('feedback-display--compact');
    expect(screen.getByText('Q7')).toBeInTheDocument();
    expect(screen.queryByText(/Hidden in compact mode/)).not.toBeInTheDocument();
    expect(screen.getByText('Short note')).toBeInTheDocument();
    expect(screen.getByText('3 days ago')).toBeInTheDocument();
  });

  it('formats immediate and older timestamps cleanly', () => {
    const { rerender } = render(
      <FeedbackDisplay
        feedback="Recent update"
        updatedAt={fixedNow - 15 * 1000}
      />,
    );

    expect(screen.getByText('Just now')).toBeInTheDocument();

    const oldTimestamp = new Date('2026-04-10T08:00:00.000Z').getTime();
    rerender(
      <FeedbackDisplay
        feedback="Older update"
        updatedAt={oldTimestamp}
      />,
    );

    expect(screen.getByText('Apr 10, 2026')).toBeInTheDocument();
  });

  it('handles empty and partial states gracefully without crashing', () => {
    const { container } = render(
      <FeedbackDisplay
        feedback=""
        updatedAt={Number.NaN}
      />,
    );

    expect(screen.getByRole('article', { name: 'Question Feedback' })).toBeInTheDocument();
    expect(screen.queryByText(/Invalid Date/i)).not.toBeInTheDocument();
    expect(container.querySelector('footer')).not.toBeInTheDocument();
  });
});
