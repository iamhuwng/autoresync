import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookHomeworkAssignment, HomeworkAssignment } from '../../types/homework.types';
import { clearSubsumedOverrides, updateHomework } from '../../services/homeworkManager';
import { toast } from '../modern/ToastNotification';
import { HomeworkEditModal } from './HomeworkEditModal';

vi.mock('../../hooks/useHomeworkTags', () => ({
  useHomeworkTags: () => ({ tags: [] }),
}));
vi.mock('../../services/homeworkManager', () => ({
  updateHomework: vi.fn(),
  clearSubsumedOverrides: vi.fn(),
}));
vi.mock('../modern/ToastNotification', () => ({
  toast: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const bookHomework: BookHomeworkAssignment = {
  id: 'homework-book-1',
  createdBy: 'teacher-1',
  createdAt: 1,
  updatedAt: 1,
  materialId: 'book-1',
  materialTitle: 'Book 1',
  materialType: 'test',
  materialSkill: 'reading',
  target: { type: 'students', studentIds: ['student-1'] },
  scheduling: { dueDate: Date.parse('2026-08-30T00:00:00.000Z') },
  config: {
    timerMinutes: null,
    maxAttempts: null,
    feedbackTiming: 'after_completion',
    lateSubmissionAllowed: false,
  },
  visibility: {
    showTimer: true,
    showAttempts: true,
    showPoints: true,
    showCorrectAnswers: 'after_submission',
  },
  status: 'active',
  stats: { totalAssigned: 1, started: 0, submitted: 0, graded: 0, averageScore: null },
  assignmentKind: 'book_activity_bundle',
  bookManifest: {
    schemaVersion: 1,
    assignmentKind: 'book_activity_bundle',
    manifestVersionId: 'manifest-1',
    ownerId: 'teacher-1',
    createdByCommandId: 'command-1',
    createdAt: '2026-07-28T00:00:00.000Z',
    bindingRevision: 1,
    book: {
      bookId: 'book-1',
      bookMode: 'pdf',
      bookRevision: 1,
      publicationId: 'publication-1',
      publicationRevision: 1,
      publicationStatus: 'published',
    },
    context: {
      contextId: 'homework-book-1',
      recipientId: 'student-1',
      kind: 'homework',
      entitlementBasis: 'assignment',
    },
    selectedTarget: { kind: 'book', bookId: 'book-1' },
    outline: [],
    scheduleRules: [],
    bindings: [],
    completion: {
      aggregation: 'required-activities-submitted-over-required-activities',
      requiredBindingCount: 0,
      excludedBindingCount: 0,
      legacyScoreFields: 'untouched',
    },
  },
};

const legacyHomework: HomeworkAssignment = {
  id: 'homework-legacy-1',
  createdBy: 'teacher-1',
  createdAt: 1,
  updatedAt: 1,
  materialId: 'test-1',
  materialTitle: 'Legacy test',
  materialType: 'test',
  materialSkill: 'reading',
  target: { type: 'students', studentIds: ['student-1'] },
  scheduling: { dueDate: Date.parse('2026-08-30T00:00:00.000Z') },
  config: {
    timerMinutes: null,
    maxAttempts: null,
    feedbackTiming: 'after_completion',
    lateSubmissionAllowed: false,
  },
  visibility: {
    showTimer: true,
    showAttempts: true,
    showPoints: true,
    showCorrectAnswers: 'after_submission',
  },
  status: 'active',
  stats: { totalAssigned: 1, started: 0, submitted: 0, graded: 0, averageScore: null },
};

describe('HomeworkEditModal Book boundary', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fails closed instead of sending a partial Book schedule through the legacy writer', () => {
    render(
      <HomeworkEditModal
        isOpen
        homework={bookHomework}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/protected updates remain disabled until 33D/i);
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(screen.getByText(/trusted 33D command/i)).toBeInTheDocument();
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/trusted 33D command/i));
    expect(updateHomework).not.toHaveBeenCalled();
    expect(clearSubsumedOverrides).not.toHaveBeenCalled();
  });

  it('preserves the existing one-level legacy Homework update path', async () => {
    render(
      <HomeworkEditModal
        isOpen
        homework={legacyHomework}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(updateHomework).toHaveBeenCalledWith(
      'homework-legacy-1',
      expect.objectContaining({
        scheduling: expect.objectContaining({
          dueDate: legacyHomework.scheduling.dueDate,
        }),
      }),
    ));
    expect(toast.success).toHaveBeenCalledWith('Homework updated.');
    expect(toast.warning).not.toHaveBeenCalled();

    // Ensure cleared availableFrom is omitted rather than sent as undefined
    const sentPayload = vi.mocked(updateHomework).mock.calls[0]?.[1];
    expect(sentPayload?.scheduling).toBeDefined();
    expect('availableFrom' in (sentPayload?.scheduling ?? {})).toBe(false);
    expect('status' in (sentPayload ?? {})).toBe(false);
  });

  it('displays status as a read-only badge and validates positive integer limits', () => {
    render(
      <HomeworkEditModal
        isOpen
        homework={legacyHomework}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText(/^Status$/i)).not.toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText(/Status updates automatically/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Time Limit/i), { target: { value: '12.5' } });
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/positive whole number/i);
    expect(updateHomework).not.toHaveBeenCalled();
  });

  it('allows saving already-past-due Standard homework with >5 max attempts while capping THCS at 5', async () => {
    const pastDueStandard: HomeworkAssignment = {
      ...legacyHomework,
      status: 'past_due',
      scheduling: { dueDate: Date.parse('2024-01-15T12:00:00.000Z') },
    };

    const { rerender } = render(
      <HomeworkEditModal
        isOpen
        homework={pastDueStandard}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Max Attempts/i), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() =>
      expect(updateHomework).toHaveBeenCalledWith(
        'homework-legacy-1',
        expect.objectContaining({
          config: expect.objectContaining({ maxAttempts: 10 }),
        }),
      ),
    );

    vi.clearAllMocks();
    rerender(
      <HomeworkEditModal
        isOpen
        homework={{ ...legacyHomework, materialType: 'thcs-test' }}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Max Attempts/i), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at most 5/i);
    expect(updateHomework).not.toHaveBeenCalled();
  });
});
