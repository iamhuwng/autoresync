import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AcademicRecordPage } from './AcademicRecordPage';
import { resetAcademicRecordCachesForTests } from '../components/student/academic-record';
import type { StudentHomeworkItem } from '../hooks/useHomeworkSubmission';

const {
  mockResults,
  mockThcsProgress,
  mockProgressiveFeedback,
  navigateToMock,
  trackActionMock,
  useResolvedStudentHomeworkListMock,
  getFilteredResultsMock,
  getThcsProgressMock,
  getProgressiveFeedbackMock,
  refreshProgressiveFeedbackMock,
} = vi.hoisted(() => ({
  mockResults: [
    {
      resultId: 'res-reading-1',
      testId: 'test-reading-1',
      testTitle: 'Cambridge 18 Reading Test 2',
      testType: 'reading',
      testSkill: 'reading',
      percentage: 85,
      totalScore: 34,
      maxScore: 40,
      submittedAt: Date.UTC(2026, 11, 8),
      bandScore: 7.0,
      sourceMaterialRemoved: true,
      courseName: 'IELTS Prep',
      questionResults: [],
    },
    {
      resultId: 'res-reading-1-old',
      testId: 'test-reading-1',
      testTitle: 'Cambridge 18 Reading Test 2',
      testType: 'reading',
      testSkill: 'reading',
      percentage: 70,
      totalScore: 28,
      maxScore: 40,
      submittedAt: Date.UTC(2026, 11, 1),
      bandScore: 6.0,
      courseName: 'IELTS Prep',
      questionResults: [],
    },
    {
      resultId: 'res-writing-pending',
      testId: 'test-writing-1',
      testTitle: 'Writing Task 2 Environment',
      testType: 'writing',
      testSkill: 'writing',
      percentage: 0,
      totalScore: 0,
      maxScore: 0,
      submittedAt: Date.UTC(2026, 11, 7),
      bandScore: 0,
      courseName: 'IELTS Prep',
      questionResults: [],
      markingStatus: 'pending-review',
      writingData: {
        submissionId: 'ws-1',
        overallBand: null,
        markingStatus: 'pending-review',
      },
      context: { type: 'solo_practice' },
    },
    {
      resultId: 'res-thcs-old',
      testId: 'thcs-unit-4',
      testTitle: 'English 8 Unit 4',
      testType: 'THCS-THPT',
      testSkill: 'mixed',
      percentage: 75,
      submittedAt: Date.UTC(2026, 10, 10),
      thcsData: { scaledScore: 7.5, gradeLevel: 8, examType: 'unit_test' },
      questionResults: [],
    },
    {
      resultId: 'res-thcs-new',
      testId: 'thcs-unit-4',
      testTitle: 'English 8 Unit 4',
      testType: 'THCS-THPT',
      testSkill: 'mixed',
      percentage: 85,
      submittedAt: Date.UTC(2026, 11, 6),
      thcsData: { scaledScore: 8.5, gradeLevel: 8, examType: 'unit_test' },
      questionResults: [],
    },
    {
      resultId: 'res-locked-hw',
      testId: 'test-locked-hw',
      testTitle: 'Unreleased Homework Test',
      testType: 'listening',
      testSkill: 'listening',
      percentage: 95,
      bandScore: 8.5,
      submittedAt: Date.UTC(2026, 11, 9),
      context: { type: 'homework' },
      questionResults: [],
    },
  ] as any[],
  mockThcsProgress: {
    testsCompleted: 2,
    averageScore: 8.0,
    scoreHistory: [
      {
        resultId: 'res-thcs-old',
        testId: 'thcs-unit-4',
        testTitle: 'English 8 Unit 4',
        scaledScore: 7.5,
        gradeLevel: 8,
        examType: 'unit_test',
        completedAt: Date.UTC(2026, 10, 10),
      },
      {
        resultId: 'res-thcs-new',
        testId: 'thcs-unit-4',
        testTitle: 'English 8 Unit 4',
        scaledScore: 8.5,
        gradeLevel: 8,
        examType: 'unit_test',
        completedAt: Date.UTC(2026, 11, 6),
      },
    ],
    skillBreakdown: {
      grammar: { correct: 17, total: 20 },
    },
    lastUpdated: Date.UTC(2026, 11, 6),
  },
  mockProgressiveFeedback: {
    generatedAt: Date.UTC(2026, 11, 8),
    sourceWindowDays: 5,
    maxResultsAnalyzed: 25,
    basedOnResultIds: ['res-reading-1'],
    lastAutoRefreshAt: Date.UTC(2026, 11, 8),
    lastManualRefreshAt: null,
    nextEligibleManualRefreshAt: null,
    nextScheduledRefreshAt: Date.UTC(2099, 0, 1),
    strengths: ['Strong reading detail'],
    weaknesses: ['Review listening distractors'],
    narrative: {
      summary: 'Reading accuracy improved across your repeated attempts.',
      progression: 'Up 1.0 band on Cambridge 18 Reading.',
      regression: '',
      repetition: '',
      advice: 'Focus on Listening section 3 next.',
    },
  },
  navigateToMock: vi.fn(),
  trackActionMock: vi.fn(),
  useResolvedStudentHomeworkListMock: vi.fn(),
  getFilteredResultsMock: vi.fn(),
  getThcsProgressMock: vi.fn(),
  getProgressiveFeedbackMock: vi.fn(),
  refreshProgressiveFeedbackMock: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'user-1' },
    profile: { role: 'student', displayName: 'Minh Anh' },
    loading: false,
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: navigateToMock }),
}));

vi.mock('../context/StudentShellDataContext', () => ({
  useResolvedStudentHomeworkList: (...args: unknown[]) => useResolvedStudentHomeworkListMock(...args),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: trackActionMock }),
}));

vi.mock('../hooks/useAIStatus', () => ({
  useAIStatus: () => [{ maintenance: false, loaded: true }],
}));

vi.mock('../components/ai/AIMaintenanceBanner', () => ({
  default: () => null,
}));

let mockIsMobile = false;

vi.mock('@/core/platform', () => ({
  useScreenSize: () => ({ isMobile: mockIsMobile, width: mockIsMobile ? 375 : 1366, height: mockIsMobile ? 812 : 768 }),
}));

vi.mock('../services/studentViewState.service', () => ({
  loadStudentViewState: vi.fn().mockResolvedValue(null),
  saveStudentViewState: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/services/academicRecordService', () => ({
  getFilteredResults: (...args: unknown[]) => getFilteredResultsMock(...args),
  getThcsProgress: (...args: unknown[]) => getThcsProgressMock(...args),
  isPermissionDeniedError: (err: unknown) => {
    if (!err || typeof err !== 'object') return false;
    const rec = err as { code?: string; isPermissionDenied?: boolean; message?: string };
    return (
      rec.isPermissionDenied === true
      || rec.code === 'PERMISSION_DENIED'
      || rec.code === 'permission-denied'
      || Boolean(rec.message && /permission[_ -]?denied/i.test(rec.message))
    );
  },
  getLatestResultPerTest: (items: any[]) => {
    const byTest = new Map<string, any>();
    for (const item of [...items].sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0))) {
      const key = item.testId || item.resultId;
      if (!byTest.has(key)) byTest.set(key, item);
    }
    return Array.from(byTest.values());
  },
}));

vi.mock('../services/progressiveFeedback.service', () => ({
  getProgressiveFeedback: (...args: unknown[]) => getProgressiveFeedbackMock(...args),
  refreshProgressiveFeedback: (...args: unknown[]) => refreshProgressiveFeedbackMock(...args),
}));

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => (
    <div className="student-view-root student-workspace-shell">{children}</div>
  ),
}));

vi.mock('../components/results/DeferredResultSlidePanel', () => ({
  DeferredResultSlidePanel: ({
    resultId,
    onClose,
    onAttemptSelect,
    lockedResultIds,
  }: {
    resultId: string;
    onClose: () => void;
    onAttemptSelect?: (nextId: string) => void;
    lockedResultIds?: ReadonlySet<string>;
  }) => (
    <div data-testid="slide-panel">
      <span data-testid="slide-panel-result-id">{resultId}</span>
      <span data-testid="slide-panel-locked-flag">{String(lockedResultIds?.has('res-locked-hw') ?? false)}</span>
      <button type="button" onClick={() => onAttemptSelect?.('res-reading-1-old')}>
        Switch Attempt
      </button>
      <button type="button" onClick={onClose}>
        Close Panel
      </button>
    </div>
  ),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function renderPage(initialEntry: string | { pathname: string; search?: string; state?: unknown } = '/student/academic-record') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="/student/academic-record"
          element={
            <>
              <AcademicRecordPage />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AcademicRecordPage (PRD 0064 Phase 4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsMobile = false;
    resetAcademicRecordCachesForTests();
    getFilteredResultsMock.mockResolvedValue(mockResults);
    getThcsProgressMock.mockResolvedValue(mockThcsProgress);
    getProgressiveFeedbackMock.mockResolvedValue(mockProgressiveFeedback);
    refreshProgressiveFeedbackMock.mockResolvedValue(mockProgressiveFeedback);

    const bookHomeworkItem = {
      homework: {
        schemaVersion: 1,
        id: 'book-hw-1',
        title: 'English Workbook',
        createdBy: 'teacher-1',
        materialId: 'book-1',
        materialTitle: 'English Workbook',
        materialSkill: 'mixed',
        materialType: 'book',
        createdAt: Date.UTC(2026, 11, 1),
        updatedAt: Date.UTC(2026, 11, 7),
        scheduling: { dueDate: Date.UTC(2026, 11, 20) },
        config: {
          timerMinutes: null,
          maxAttempts: null,
          feedbackTiming: 'never',
          lateSubmissionAllowed: false,
        },
        visibility: {
          showTimer: false,
          showAttempts: false,
          showDueDate: true,
          showQuestionCount: false,
          showDuration: false,
        },
        archived: false,
        tags: [],
        target: { type: 'students', studentIds: ['user-1'] },
        assignmentKind: 'book_homework_compatibility',
        bookHomeworkCompatibility: {
          schemaVersion: 1,
          assignmentId: 'book-hw-1',
          sourceSagaRevision: 1,
          sourceFingerprint: 'fp-1',
        },
      },
      canViewFeedback: true,
      bookProgressSummary: {
        schemaVersion: 1,
        studentId: 'user-1',
        homeworkId: 'book-hw-1',
        bookId: 'book-1',
        status: 'completed',
        isComplete: true,
        submittedCount: 1,
        requiredCount: 1,
        scoredCount: 1,
        pendingReviewCount: 0,
        latestSubmittedAt: Date.UTC(2026, 11, 7),
        updatedAt: Date.UTC(2026, 11, 7),
        activities: [
          {
            activityId: 'act-3',
            order: 3,
            submitted: true,
            submittedAt: Date.UTC(2026, 11, 7),
            gradingState: 'scored',
            score: { earnedScore: 8, maximumScore: 10, displayScore: '8/10' },
          },
        ],
      },
    } as unknown as StudentHomeworkItem;

    const lockedHomeworkItem = {
      homework: { id: 'hw-locked-1' },
      canViewFeedback: false,
      latestSubmission: { resultId: 'res-locked-hw' },
      allSubmissions: [{ resultId: 'res-locked-hw' }],
    } as unknown as StudentHomeworkItem;

    useResolvedStudentHomeworkListMock.mockReturnValue({
      homeworkItems: [bookHomeworkItem, lockedHomeworkItem],
      isLoading: false,
      error: null,
    });
  });

  it('renders truthful Overview metrics, Last 12 Months period, hides locked homework scores, and opens full Progressive Feedback overlay', async () => {
    renderPage();

    // Truthful metrics: 5 authorized attempts across 3 distinct assessments, 1 awaiting grading
    expect(await screen.findByTestId('metric-recorded-attempts')).toHaveTextContent('5');
    expect(screen.getByTestId('metric-distinct-assessments')).toHaveTextContent('3');
    expect(screen.getByTestId('metric-awaiting-grading')).toHaveTextContent('1');

    // Truthful period label ("Last 12 Months", never "YTD")
    expect(screen.getByRole('button', { name: 'Last 12 Months' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'YTD' })).not.toBeInTheDocument();

    // Locked homework result never leaks
    expect(screen.queryByText('Unreleased Homework Test')).not.toBeInTheDocument();

    // Pending Writing renders "Pending", never "0%"
    const writingRow = screen.getByTestId('overview-recent-row-res-writing-pending');
    expect(writingRow).toHaveTextContent('Pending');
    expect(writingRow).not.toHaveTextContent('0%');

    // Progressive feedback full narrative overlay
    fireEvent.click(screen.getByTestId('read-full-feedback-btn'));
    expect(await screen.findByTestId('progressive-feedback-overlay')).toBeInTheDocument();
    expect(screen.getByText('Focus on Listening section 3 next.')).toBeInTheDocument();
  });

  it('renders direct IELTS rows + 4 clickable skill filter tiles without an accordion (AR-4)', async () => {
    renderPage();
    await screen.findByTestId('metric-recorded-attempts');

    fireEvent.click(screen.getByRole('button', { name: 'IELTS' }));

    expect(screen.getByTestId('ielts-skill-tile-reading')).toBeInTheDocument();
    expect(screen.getByTestId('ielts-skill-tile-listening')).toBeInTheDocument();
    expect(screen.getByTestId('ielts-skill-tile-writing')).toBeInTheDocument();
    expect(screen.getByTestId('ielts-skill-tile-speaking')).toBeInTheDocument();

    // Both Reading and Writing visible directly without expanding an accordion
    expect(screen.getByTestId('ielts-row-res-reading-1')).toBeInTheDocument();
    expect(screen.getByTestId('ielts-row-res-writing-pending')).toBeInTheDocument();

    // Filter to Writing tile
    fireEvent.click(screen.getByTestId('ielts-skill-tile-writing'));
    expect(screen.queryByTestId('ielts-row-res-reading-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('ielts-row-res-writing-pending')).toBeInTheDocument();
  });

  it('binds THCS history clicks by canonical resultId so older attempts open that exact attempt (OQ 7, AR-7)', async () => {
    renderPage();
    await screen.findByTestId('metric-recorded-attempts');

    fireEvent.click(screen.getByRole('button', { name: 'THCS' }));

    // Click the OLDER THCS attempt (7.5/10, res-thcs-old)
    fireEvent.click(screen.getByTestId('thcs-history-row-res-thcs-old-0'));
    expect(await screen.findByTestId('slide-panel-result-id')).toHaveTextContent('res-thcs-old');
    expect(screen.getByTestId('location-search')).toHaveTextContent('?result=res-thcs-old');
  });

  it('syncs ?result= on open, attempt switch, and close, and routes Book activities with returnContext', async () => {
    renderPage();

    fireEvent.click(await screen.findByTestId('overview-recent-row-res-reading-1'));
    expect(await screen.findByTestId('slide-panel-result-id')).toHaveTextContent('res-reading-1');
    expect(screen.getByTestId('slide-panel-locked-flag')).toHaveTextContent('true');

    fireEvent.click(screen.getByRole('button', { name: 'Switch Attempt' }));
    await waitFor(() => {
      expect(screen.getByTestId('location-search')).toHaveTextContent('?result=res-reading-1-old');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close Panel' }));
    await waitFor(() => {
      expect(screen.queryByTestId('slide-panel')).not.toBeInTheDocument();
      expect(screen.getByTestId('location-search')).toHaveTextContent('');
    });

    fireEvent.click(screen.getByTestId('overview-book-row-book-hw-1-act-3'));
    expect(screen.getByRole('button', { name: 'Book activities' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'English Workbook, 1 activity' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('books-row-book:book-hw-1:act-3'));
    expect(navigateToMock).toHaveBeenCalledWith(
      'RESULT_DETAIL',
      expect.objectContaining({ resultId: expect.stringMatching(/^br_/) }),
      expect.objectContaining({
        state: {
          returnContext: {
            route: 'STUDENT_ACADEMIC_RECORD',
            originLabel: 'Academic Record',
          },
        },
      }),
    );
  });

  it('clears cached rows fail-closed on PERMISSION_DENIED but preserves cached rows + Retry on transient errors (#2)', async () => {
    const { unmount } = renderPage();
    expect(await screen.findByTestId('overview-recent-row-res-reading-1')).toBeInTheDocument();
    unmount();

    getFilteredResultsMock.mockRejectedValueOnce(new Error('Network offline'));
    const transient = renderPage();
    expect(await screen.findByText(/Could not load academic records/i)).toBeInTheDocument();
    expect(screen.getByTestId('overview-recent-row-res-reading-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again|Retry/i })).toBeInTheDocument();
    transient.unmount();

    getFilteredResultsMock.mockRejectedValueOnce(
      Object.assign(new Error('PERMISSION_DENIED'), { code: 'PERMISSION_DENIED', isPermissionDenied: true }),
    );
    renderPage();
    expect(await screen.findByText('Access unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('overview-recent-row-res-reading-1')).not.toBeInTheDocument();
  });

  it('keeps Progressive Feedback visible when switching to Last 3 Months while still failing closed on locked homework (#26)', async () => {
    getProgressiveFeedbackMock.mockResolvedValue({
      ...mockProgressiveFeedback,
      basedOnResultIds: ['res-reading-1'],
    });

    getFilteredResultsMock
      .mockResolvedValueOnce(mockResults)
      .mockResolvedValueOnce([mockResults[2]]);

    renderPage();
    expect(await screen.findByText('Reading accuracy improved across your repeated attempts.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Last 3 Months' }));
    await waitFor(() => {
      expect(getFilteredResultsMock).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText('Reading accuracy improved across your repeated attempts.')).toBeInTheDocument();

    resetAcademicRecordCachesForTests();
    getFilteredResultsMock.mockResolvedValue(mockResults);
    getProgressiveFeedbackMock.mockResolvedValue({
      ...mockProgressiveFeedback,
      basedOnResultIds: ['res-reading-1', 'res-locked-hw'],
    });
    const { container } = renderPage();
    await waitFor(() => {
      expect(container.textContent).not.toContain('Reading accuracy improved across your repeated attempts.');
    });
  });

  it('renders single All Time period chip + bottom sheet on phone (#24)', async () => {
    mockIsMobile = true;
    renderPage();
    const trigger = await screen.findByTestId('academic-record-period-trigger');
    expect(trigger).toHaveTextContent('All Time');
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');

    fireEvent.click(trigger);
    expect(await screen.findByTestId('academic-record-period-sheet')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('academic-record-period-option-quarter'));
    await waitFor(() => {
      expect(screen.queryByTestId('academic-record-period-sheet')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('academic-record-period-trigger')).toHaveTextContent('Last 3 Months');
  });

  it('opens ResultSlidePanel for locked ?result= so fail-closed restricted notice renders (#29) and honors returnContext on close (#5)', async () => {
    renderPage({
      pathname: '/student/academic-record',
      search: '?result=res-locked-hw',
      state: { returnContext: { route: 'STUDENT_LIBRARY' } },
    });

    expect(await screen.findByTestId('slide-panel-result-id')).toHaveTextContent('res-locked-hw');
    expect(screen.getByTestId('slide-panel-locked-flag')).toHaveTextContent('true');

    fireEvent.click(screen.getByRole('button', { name: 'Close Panel' }));
    expect(navigateToMock).toHaveBeenCalledWith(
      'STUDENT_LIBRARY',
      undefined,
      expect.objectContaining({ replace: true }),
    );
  });

  it('honestly renders — and excludes missing scores/grades in THCS fallback (#25)', async () => {
    getThcsProgressMock.mockResolvedValue(null);
    getFilteredResultsMock.mockResolvedValue([
      {
        ...mockResults[3],
        resultId: 'res-thcs-unscored',
        testId: 'thcs-u1',
        testTitle: 'Unscored THCS Quiz',
        score: undefined,
        percentage: undefined,
        thcsData: { examType: 'unit_test' },
      } as unknown as EnhancedTestResultRecord,
      {
        ...mockResults[4],
        resultId: 'res-thcs-scored',
        testId: 'thcs-s1',
        testTitle: 'Scored THCS Quiz',
        thcsData: { scaledScore: 8.0, gradeLevel: 8, examType: 'unit_test' },
      } as unknown as EnhancedTestResultRecord,
    ]);

    renderPage();
    await screen.findByTestId('metric-recorded-attempts');
    fireEvent.click(screen.getByRole('button', { name: 'THCS' }));

    const unscoredRow = await screen.findByTestId('thcs-history-row-res-thcs-unscored-1');
    expect(unscoredRow).toHaveTextContent('—');
    expect(unscoredRow).not.toHaveTextContent('0.0/10');
    expect(unscoredRow).not.toHaveTextContent('Grade 9');
    expect(screen.getByLabelText('THCS summary')).toHaveTextContent('8.0/10');
  });
});
