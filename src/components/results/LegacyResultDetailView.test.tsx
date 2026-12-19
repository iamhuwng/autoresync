import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LegacyResultDetailView } from './LegacyResultDetailView';

const {
  mockNavigateTo,
  mockOnValue,
  mockClassifyVisibility,
  mockUseOwnership,
  mockGetDoc,
} = vi.hoisted(() => ({
  mockNavigateTo: vi.fn(),
  mockOnValue: vi.fn(),
  mockClassifyVisibility: vi.fn(),
  mockUseOwnership: vi.fn(),
  mockGetDoc: vi.fn(),
}));

vi.mock('firebase/database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/database')>();
  return {
    ...actual,
    ref: vi.fn((_db, p) => ({ path: p })),
    onValue: (...args: unknown[]) => mockOnValue(...args),
    get: vi.fn(async () => ({ exists: () => false, val: () => null })),
  };
});

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    doc: vi.fn(() => ({})),
    getDoc: (...args: unknown[]) => mockGetDoc(...args),
  };
});

vi.mock('./SharedSavedResultCore', () => ({
  SharedSavedResultCore: () => <div data-testid="shared-saved-result-core" />,
}));

vi.mock('../../services/firebase', () => ({
  database: {},
  firestore: {},
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'teacher-1' },
    profile: { role: 'teacher' },
  }),
}));

vi.mock('../../hooks/useAppNavigate', () => ({
  useAppNavigate: () => ({
    navigateTo: mockNavigateTo,
    goBack: vi.fn(),
  }),
}));

vi.mock('../../hooks/useOwnershipCheck', () => ({
  useResultOwnershipCheck: () => mockUseOwnership(),
}));

vi.mock('../../services/resultVisibility.service', () => ({
  classifyTeacherResultVisibility: (...args: unknown[]) => mockClassifyVisibility(...args),
}));

vi.mock('../../hooks/useFeedbackAutoTrigger', () => ({
  isEligibleForSavedResultFeedback: () => false,
  useFeedbackAutoTrigger: () => ({
    loading: false,
    error: null,
    needsUpgrade: false,
    trigger: vi.fn(),
  }),
}));

vi.mock('../../utils/pdfCertificate', () => ({
  generateCertificatePDF: vi.fn(),
  isPDFGenerationAvailable: vi.fn(async () => false),
}));

vi.mock('../writing-results/WritingTeacherResultSurface', () => ({
  default: ({ onOpenGrading, onReopen }: { onOpenGrading?: () => void; onReopen?: () => void }) => (
    <div>
      <button type="button" onClick={onOpenGrading}>Open Grading</button>
      <button type="button" onClick={onReopen}>Reopen Grading</button>
    </div>
  ),
}));

vi.mock('../writing-results/writingResultSurface', () => ({
  buildWritingResultSurfaceData: () => ({}),
  buildWritingSubmissionFallbackFromResult: () => ({
    id: 'writing-sub-1',
    gradingDraftMeta: {},
  }),
}));

const OPAQUE_HANDLE = `rh1_k1_${'w'.repeat(56)}`;

describe('LegacyResultDetailView publicRouteHandle preservation', () => {
  beforeEach(() => {
    mockNavigateTo.mockReset();
    mockOnValue.mockReset();
    mockClassifyVisibility.mockReset();
    mockUseOwnership.mockReset();
    mockGetDoc.mockReset();
  });

  it('preserves publicRouteHandle in originParams when navigating to WritingGradingPage', async () => {
    mockUseOwnership.mockReturnValue({ allowed: true, loading: false, denialReason: null });
    mockClassifyVisibility.mockReturnValue({
      shouldDisplayInTeacherDetail: true,
      shouldAllowTeacherActions: true,
      soloPractice: { isSoloPractice: false },
      deletedSource: null,
      exclusionReason: null,
    });
    mockGetDoc.mockResolvedValue({ exists: () => false });
    mockOnValue.mockImplementation((_ref: unknown, onNext: (snap: { exists: () => boolean; val: () => unknown }) => void) => {
      onNext({
        exists: () => true,
        val: () => ({
          resultId: 'raw-writing-result-99',
          studentId: 'student-1',
          studentName: 'Alex',
          testTitle: 'IELTS Writing Task 2',
          testType: 'ielts',
          testSkill: 'writing',
          submittedAt: 1770000000000,
          writingSubmissionId: 'writing-sub-1',
        }),
      });
      return () => {};
    });

    render(
      <MemoryRouter>
        <LegacyResultDetailView
          resultId="raw-writing-result-99"
          publicRouteHandle={OPAQUE_HANDLE}
        />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText('Open Grading')).toBeTruthy());

    fireEvent.click(screen.getByText('Open Grading'));
    expect(mockNavigateTo).toHaveBeenCalledWith(
      'TEACHER_GRADING_DETAIL',
      { submissionId: 'writing-sub-1' },
      expect.objectContaining({
        state: expect.objectContaining({
          teacherOrigin: expect.objectContaining({
            originRoute: 'RESULT_DETAIL',
            originParams: { resultId: OPAQUE_HANDLE },
          }),
        }),
      }),
    );

    mockNavigateTo.mockClear();
    fireEvent.click(screen.getByText('Reopen Grading'));
    expect(mockNavigateTo).toHaveBeenCalledWith(
      'TEACHER_GRADING_DETAIL',
      { submissionId: 'writing-sub-1' },
      expect.objectContaining({
        state: expect.objectContaining({
          teacherOrigin: expect.objectContaining({
            originRoute: 'RESULT_DETAIL',
            originParams: { resultId: OPAQUE_HANDLE },
          }),
        }),
      }),
    );
  });
});
