import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBookHomeworkProgress } from './useBookHomeworkProgress';

const getTeacherBookHomeworkProgressMock = vi.fn();

vi.mock('../../../services/homeworkSubmissionService', () => ({
  getTeacherBookHomeworkProgress: (...args: unknown[]) => getTeacherBookHomeworkProgressMock(...args),
}));

vi.mock('../../../services/book-activity/activityEvaluation.browser', () => ({
  isBookActivityEvaluationPresentationEnabled: () => false,
}));

describe('useBookHomeworkProgress transition guard', () => {
  beforeEach(() => {
    getTeacherBookHomeworkProgressMock.mockReset();
  });

  it('synchronously reports loading on the first frame when error is Homework not found, then settles cleanly when null', async () => {
    let resolveProgress!: (value: null) => void;
    getTeacherBookHomeworkProgressMock.mockImplementation(
      () => new Promise<null>((resolve) => {
        resolveProgress = resolve;
      }),
    );

    const { result } = renderHook(
      ({ homeworkId, error }) => useBookHomeworkProgress(homeworkId, null, error),
      { initialProps: { homeworkId: 'hw-missing-1', error: 'Homework not found' as string | null } },
    );

    // Frame 1 (before promise resolves): loading is true, error is null — prevents flashing error before check settles
    expect(result.current.isBookProgressSurface).toBe(true);
    expect(result.current.bookProgressLoading).toBe(true);
    expect(result.current.bookProgressError).toBeNull();

    resolveProgress(null);

    await waitFor(() => {
      expect(result.current.bookProgressLoading).toBe(false);
    });
    expect(result.current.bookProgressError).toBe('Book progress is not available for this assignment.');
  });

  it('resets cleanly back to loading without flashing stale error when switching homeworkId', async () => {
    getTeacherBookHomeworkProgressMock.mockResolvedValueOnce(null);

    const { result, rerender } = renderHook(
      ({ homeworkId, error }) => useBookHomeworkProgress(homeworkId, null, error),
      { initialProps: { homeworkId: 'hw-1', error: 'Homework not found' as string | null } },
    );

    await waitFor(() => {
      expect(result.current.bookProgressLoading).toBe(false);
    });
    expect(result.current.bookProgressError).toBe('Book progress is not available for this assignment.');

    let resolveNext!: (value: readonly { studentId: string; completion: null }[]) => void;
    getTeacherBookHomeworkProgressMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveNext = resolve;
      }),
    );

    rerender({ homeworkId: 'hw-2', error: 'Homework not found' });

    // Immediate frame after switching homeworkId: stale error is suppressed and loading is true
    expect(result.current.bookProgressLoading).toBe(true);
    expect(result.current.bookProgressError).toBeNull();

    resolveNext([{ studentId: 'student-1', completion: null }]);

    await waitFor(() => {
      expect(result.current.bookProgressLoading).toBe(false);
    });
    expect(result.current.bookProgressError).toBeNull();
    expect(result.current.bookProgressRows).toHaveLength(1);
  });
});
