import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TeacherHomeworkDetailPage from './TeacherHomeworkDetailPage';
import { parseBookResultRouteHandle } from '../services/bookResult.browser';
import { bookResultGroupKey } from '../services/book-activity/results/bookResult.types';
import { toast } from '../components/modern/ToastNotification';

const {
  useHomeworkDetailMock,
  useClassRosterMock,
  useAuthMock,
  useNavigationMock,
  navigateToMock,
  resetStudentHomeworkMock,
  updateStudentOverrideMock,
  updateHomeworkMock,
  sendHomeworkReminderNotificationMock,
  recordManualHomeworkReminderMock,
  getTeacherBookHomeworkProgressMock,
  isBookHomeworkCompatibilityProjectionMock,
  refreshReadingV2MasterAssignmentFromLatestMock,
  trackActionMock,
} = vi.hoisted(() => ({
  useHomeworkDetailMock: vi.fn(),
  useClassRosterMock: vi.fn(),
  useAuthMock: vi.fn(),
    useNavigationMock: vi.fn(),
    navigateToMock: vi.fn(),
  resetStudentHomeworkMock: vi.fn(),
  updateStudentOverrideMock: vi.fn(),
  updateHomeworkMock: vi.fn(),
  sendHomeworkReminderNotificationMock: vi.fn(),
  recordManualHomeworkReminderMock: vi.fn(),
  getTeacherBookHomeworkProgressMock: vi.fn(),
  isBookHomeworkCompatibilityProjectionMock: vi.fn(),
  refreshReadingV2MasterAssignmentFromLatestMock: vi.fn(),
  trackActionMock: vi.fn(),
}));

vi.mock('./TeacherHomeworkDetailPage.css', () => ({}));

vi.mock('../hooks/useHomeworkDetail', () => ({
  useHomeworkDetail: useHomeworkDetailMock,
}));

vi.mock('../hooks/useClassRoster', () => ({
  useClassRoster: useClassRosterMock,
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: useAuthMock,
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: useNavigationMock,
}));

vi.mock('../components/modern', () => ({
  Button: ({ children, loading: _loading, variant: _variant, size: _size, ...props }: any) => (
    <button {...props}>{children}</button>
  ),
  Card: ({ children }: any) => <div>{children}</div>,
  CardBody: ({ children }: any) => <div>{children}</div>,
  CardHeader: ({ children }: any) => <div>{children}</div>,
  VanillaLoader: () => <div>Loading...</div>,
}));

vi.mock('../components/modern/ToastNotification', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('../components/navigation', () => ({
  TeacherHeader: ({ pageTitle }: { pageTitle?: string }) => (
    <header>
      <div>Teacher Header</div>
      {pageTitle ? <h1>{pageTitle}</h1> : null}
    </header>
  ),
}));

vi.mock('../components/homework/HomeworkBreadcrumb', () => ({
  default: () => <div>Homework Breadcrumb</div>,
}));

vi.mock('../components/homework/HomeworkAlertBanner', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('../components/homework/HomeworkSummaryStats', () => ({
  __esModule: true,
  default: () => <div>Homework Summary Stats</div>,
}));

vi.mock('../components/homework/HomeworkScoreDistribution', () => ({
  __esModule: true,
  default: () => <div>Homework Score Distribution</div>,
}));

vi.mock('../components/homework/HomeworkStatusBadge', () => ({
  HomeworkStatusBadge: ({ status }: { status: string }) => <div>{status}</div>,
}));

vi.mock('../components/results/ResultDetailModal', () => ({
  ResultDetailModal: () => null,
}));

vi.mock('../components/results/BookActivityGradingPanel', () => ({
  BookActivityGradingPanel: ({
    locator,
    studentName,
    activityLabel,
  }: {
    locator: unknown;
    studentName: string;
    activityLabel: string;
  }) => (
    <div data-testid="book-activity-grading-panel">
      {JSON.stringify({ locator, studentName, activityLabel })}
    </div>
  ),
}));

vi.mock('../components/homework/ExtendStudentDeadlineModal', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('../components/homework/ExemptStudentModal', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('../components/homework/StudentActionMenu', () => ({
  __esModule: true,
  default: () => <div>Student Action Menu</div>,
}));

vi.mock('../services/homeworkSubmissionService', () => ({
  resetStudentHomework: resetStudentHomeworkMock,
  getTeacherBookHomeworkProgress: (...args: unknown[]) => getTeacherBookHomeworkProgressMock(...args),
}));

vi.mock('../services/book-homework/bookHomeworkCompatibilityProjection.service', () => ({
  isBookHomeworkCompatibilityProjection: (...args: unknown[]) => isBookHomeworkCompatibilityProjectionMock(...args),
}));

vi.mock('../services/homeworkManager', () => ({
  recordManualHomeworkReminder: recordManualHomeworkReminderMock,
  updateHomework: updateHomeworkMock,
  updateStudentOverride: updateStudentOverrideMock,
}));

vi.mock('../services/reading-v2/readingV2AssignmentRefreshRepository.service', () => ({
  refreshReadingV2MasterAssignmentFromLatest: refreshReadingV2MasterAssignmentFromLatestMock,
}));

vi.mock('../services/firebase', () => ({
  database: {},
}));

vi.mock('firebase/database', () => ({
  get: vi.fn(),
  ref: vi.fn((_database, path) => ({ path })),
  remove: vi.fn(),
  set: vi.fn(),
}));

vi.mock('../services/notificationProducerClient', () => ({
  notifyCommittedEvent: sendHomeworkReminderNotificationMock,
}));

vi.mock('../services/reportingService', () => ({
  reportingService: {
    trackAction: trackActionMock,
    trackPageView: vi.fn(),
  },
}));

const now = 1_710_000_000_000;

const homeworkAssignment = {
  id: 'hw-1',
  title: 'Homework 1',
  materialTitle: 'Homework 1',
  description: 'Integrity-enabled homework',
  status: 'active',
  materialType: 'ielts-reading',
  target: {
    type: 'students',
    studentIds: ['student-1'],
    studentNames: ['Student One'],
  },
  scheduling: {
    availableFrom: now - 60_000,
    dueDate: now + 86_400_000,
  },
  config: {
    maxAttempts: 2,
    timerMinutes: 60,
    feedbackTiming: 'after_due_date',
    lateSubmissionAllowed: true,
  },
  stats: {
    totalAssigned: 1,
    averageScore: 90,
  },
  createdAt: now - 120_000,
  tags: [],
  studentOverrides: {},
};

const bookCompatibilityHomework = {
  schemaVersion: 1,
  assignmentKind: 'book_homework_compatibility',
  id: 'hw-1',
  createdBy: 'teacher-1',
  createdAt: now - 120_000,
  updatedAt: now,
  materialId: 'book-material-1',
  materialTitle: 'Vocabulary Book',
  materialType: 'book',
  materialSkill: 'mixed',
  title: 'Vocabulary Book Homework',
  target: { type: 'students', studentIds: ['student-1'] },
  scheduling: { dueDate: now + 86_400_000 },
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
  bookHomeworkCompatibility: {
    schemaVersion: 1,
    assignmentId: 'hw-1',
    sourceSagaRevision: 7,
    sourceFingerprint: 'fnv1a64:cc3d88a5107df2b5',
  },
};

const legacyIntegrityReport = {
  violationCount: 2,
  totalEvents: 2,
  tabSwitchCount: 1,
  totalTimeAwayMs: 6000,
  copyAttempts: 1,
  pasteAttempts: 0,
  rightClickAttempts: 0,
  fullscreenExitCount: 0,
  keyboardShortcutAttempts: 0,
  forceSubmitted: false,
  forceSubmittedBy: null,
  riskLevel: 'medium' as const,
  events: [
    {
      type: 'tab_switch',
      timestamp: now - 10_000,
      durationMs: 6000,
      withinGrace: false,
      counted: true,
    },
    {
      type: 'copy_attempt',
      timestamp: now - 5_000,
      withinGrace: false,
      counted: true,
    },
  ],
};

const homeworkSubmission = {
  id: 'submission-1',
  homeworkId: 'hw-1',
  studentId: 'student-1',
  studentName: 'Student One',
  status: 'submitted',
  percentage: 90,
  attemptNumber: 1,
  submittedAt: now - 1_000,
  startedAt: now - 10_000,
  timeSpent: 1200,
  integrity: legacyIntegrityReport,
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/teacher/homework/hw-1']}>
      <Routes>
        <Route path="/teacher/homework/:homeworkId" element={<TeacherHomeworkDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('TeacherHomeworkDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_BOOK_ACTIVITY_EVALUATION_PRESENTATION', 'disabled');
    vi.stubEnv('VITE_HOMEWORK_RESULT_AUTHORITY_URL', '');
    vi.stubEnv('VITE_HOMEWORK_NOTIFICATION_URL', '');

    useHomeworkDetailMock.mockReturnValue({
      homework: homeworkAssignment,
      submissions: [homeworkSubmission],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    useClassRosterMock.mockReturnValue({
      students: [],
      loading: false,
      error: null,
    });

    useAuthMock.mockReturnValue({
      user: { uid: 'teacher-1' },
      profile: { displayName: 'Teacher One' },
      logout: vi.fn(),
    });

    useNavigationMock.mockReturnValue({
      navigateTo: navigateToMock,
    });

    resetStudentHomeworkMock.mockResolvedValue({
      submissionsDeleted: 1,
      resultsDeleted: 1,
    });

    updateStudentOverrideMock.mockResolvedValue(undefined);
    updateHomeworkMock.mockResolvedValue(undefined);
    refreshReadingV2MasterAssignmentFromLatestMock.mockResolvedValue({
      payload: {},
      passageCount: 2,
    });
    sendHomeworkReminderNotificationMock.mockResolvedValue({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
    recordManualHomeworkReminderMock.mockResolvedValue(undefined);
    getTeacherBookHomeworkProgressMock.mockResolvedValue(null);
    isBookHomeworkCompatibilityProjectionMock.mockReturnValue(false);
  });

  it.each(['disabled', 'unknown', 'written'])('reports %s reminder delivery without inventing a retry queue', async (outcome) => {
    if (outcome === 'disabled') vi.stubEnv('VITE_HOMEWORK_RESULT_AUTHORITY_URL', 'https://authority.test');
    else vi.stubEnv('VITE_HOMEWORK_NOTIFICATION_URL', 'https://bridge.test');
    useHomeworkDetailMock.mockReturnValue({ homework: { ...homeworkAssignment, target: {
      type: 'students', studentIds: ['student-1', 'student-2'], studentNames: ['Student One', 'Student Two'],
    } }, submissions: [], loading: false, error: null, refetch: vi.fn() });
    if (outcome === 'unknown') sendHomeworkReminderNotificationMock.mockResolvedValue({ status: 'unknown', delivered: 0, failed: 0, unknown: 1, unattempted: 0 });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Remind All/ }));
    if (outcome === 'disabled') {
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Reminder delivery is unavailable. No reminder requests were recorded.'));
      expect(recordManualHomeworkReminderMock).not.toHaveBeenCalled();
      expect(sendHomeworkReminderNotificationMock).not.toHaveBeenCalled();
    } else if (outcome === 'unknown') {
      await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('0 reminder(s) sent. 1 delivery unconfirmed. 1 not attempted.'));
      expect(recordManualHomeworkReminderMock).toHaveBeenCalledTimes(1);
    } else {
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 reminder(s) sent.'));
      expect(recordManualHomeworkReminderMock).toHaveBeenCalledTimes(2);
    }
  });

  it('normalizes legacy session-style integrity reports into homework summary details', async () => {
    renderPage();

    const integrityBadges = await screen.findAllByTitle('2 integrity violations');
    fireEvent.click(integrityBadges[0]);

    expect(await screen.findByText('Homework Summary (2 events)')).toBeInTheDocument();
    expect(screen.getByText(/1 tab switches, 1 copy attempts/)).toBeInTheDocument();
    expect(screen.queryByText(/Event Timeline/)).not.toBeInTheDocument();
    expect(trackActionMock).toHaveBeenCalledWith('homework', 'viewIntegrityDetails', {
      homeworkId: 'hw-1',
      studentName: 'Student One',
      violationCount: 2,
    });
  });

  it('shows Reading Passage homework title, source label, Test Type, and assignment state', async () => {
    useHomeworkDetailMock.mockReturnValue({
      homework: {
        ...homeworkAssignment,
        id: 'hw-reading-passage',
        title: 'Making Time for Science',
        materialTitle: 'Making Time for Science',
        materialType: 'reading-passage',
        status: 'active',
        readingPassageSnapshot: {
          passageMaterialId: 'passage-1',
          snapshotVersionId: 'snapshot-1',
          titleSnapshot: 'Making Time for Science',
          questionCount: 13,
          testTypeIds: ['ielts'],
          sourceOrderDisplay: 'Passage 1',
          sourceFullTestTitle: 'British Council Practice Test 01',
        },
      },
      submissions: [homeworkSubmission],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(await screen.findByRole('heading', { name: 'Making Time for Science' })).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
    expect(screen.getByText('Reading Passage')).toBeInTheDocument();
    expect(screen.getByText('Source')).toBeInTheDocument();
    expect(screen.getByText('Passage 1 - British Council Practice Test 01')).toBeInTheDocument();
    expect(screen.getByText('Test Type')).toBeInTheDocument();
    expect(screen.getByText('IELTS')).toBeInTheDocument();
  });

  it('refreshes a composition-backed Reading V2 assignment before any raw submission starts', async () => {
    const refetch = vi.fn();
    const unstartedSubmission = {
      id: 'submission-1',
      homeworkId: 'hw-reading-set',
      studentId: 'student-1',
      studentName: 'Student One',
      status: 'not_started',
    };
    const readingSetHomework = {
      ...homeworkAssignment,
      id: 'hw-1',
      title: 'Full Test Set',
      materialTitle: 'Full Test Set',
      materialType: 'reading-passage-set',
      readingPassageSet: {
        compositionId: 'composition-1',
        compositionVersionId: 'composition-version-old',
        frozenAt: '2026-06-10T00:00:00.000Z',
        assignmentPayloadPath: 'reading_v2/projections/assignment_payloads/hw-1:composition-version-old',
        items: [],
      },
    };

    useHomeworkDetailMock.mockReturnValue({
      homework: readingSetHomework,
      submissions: [unstartedSubmission],
      loading: false,
      error: null,
      refetch,
    });

    renderPage();

    const refreshButton = await screen.findByRole('button', { name: /refresh to latest passage versions/i });
    expect(refreshButton).toBeEnabled();

    fireEvent.click(refreshButton);

    await waitFor(() => expect(refreshReadingV2MasterAssignmentFromLatestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        homework: readingSetHomework,
        submissions: [unstartedSubmission],
      }),
    ));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(trackActionMock).toHaveBeenCalledWith('homework', 'reading_v2_assignment_refresh_submitted', {
      homeworkId: 'hw-1',
      passageCount: 2,
    });
  });

  it('blocks Reading V2 assignment refresh from raw submission status, not UI summary rows', async () => {
    useHomeworkDetailMock.mockReturnValue({
      homework: {
        ...homeworkAssignment,
        id: 'hw-reading-set',
        title: 'Full Test Set',
        materialTitle: 'Full Test Set',
        materialType: 'reading-passage-set',
        readingPassageSet: {
          compositionId: 'composition-1',
          compositionVersionId: 'composition-version-old',
          frozenAt: '2026-06-10T00:00:00.000Z',
          assignmentPayloadPath: 'reading_v2/projections/assignment_payloads/hw-reading-set:composition-version-old',
          items: [],
        },
      },
      submissions: [{ id: 'submission-1', studentId: 'student-1', status: 'assigned' }],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(await screen.findByText(/submission submission-1 already started/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /refresh to latest passage versions/i })).toBeDisabled();
    expect(refreshReadingV2MasterAssignmentFromLatestMock).not.toHaveBeenCalled();
  });

  it('renders one bounded Book progress batch with exact student rows and no aggregate grade', async () => {
    isBookHomeworkCompatibilityProjectionMock.mockReturnValue(true);
    const progress = (studentId: string, submittedCount: number, status: 'in_progress' | 'completed', pendingReviewCount: number) => ({
      schemaVersion: 1 as const,
      manifestVersionId: 'manifest-1',
      recipientId: studentId,
      contextId: 'hw-1',
      deliveryBindingId: 'delivery-1',
      bindingRevision: 1,
      completion: {
        submittedCount,
        requiredCount: 2,
        status,
        isComplete: status === 'completed',
      },
      grading: {
        scoredCount: submittedCount - pendingReviewCount,
        pendingReviewCount,
        ungradedSubmittedCount: 0,
      },
      activities: [{
        bindingId: `binding-${studentId}`,
        placementId: 'placement-1',
        activityId: 'activity-1',
        activityVersion: 1,
        activityVersionId: 'activity-1-v1',
        order: 1,
        contextMode: 'required' as const,
        submitted: submittedCount > 0,
        gradingState: pendingReviewCount > 0 ? 'review_required' as const : 'scored' as const,
        score: pendingReviewCount > 0 ? undefined : { earnedScore: 1, maximumScore: 1 },
      }],
      excludedHistoricalRows: studentId === 'student-2' ? [{
        reason: 'excluded-binding' as const,
        source: 'manifest-binding' as const,
        placementId: 'historical-placement',
        activityId: 'activity-old',
      }] : [],
    });
    getTeacherBookHomeworkProgressMock.mockResolvedValue([
      { studentId: 'student-1', completion: progress('student-1', 1, 'in_progress', 0) },
      { studentId: 'student-2', completion: progress('student-2', 2, 'completed', 1) },
    ]);
    useHomeworkDetailMock.mockReturnValue({
      homework: {
        ...homeworkAssignment,
        assignmentKind: 'book_activity_bundle',
        bookManifest: {},
      },
      submissions: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    const panel = await screen.findByTestId('teacher-book-homework-progress');
    expect(await screen.findByTestId('teacher-book-student-student-1')).toBeInTheDocument();
    expect(await screen.findByTestId('teacher-book-student-student-2')).toBeInTheDocument();
    expect(panel).toHaveTextContent('1 of 2');
    expect(panel).toHaveTextContent('2 of 2');
    expect(panel).toHaveTextContent('Pending review');
    expect(panel).toHaveTextContent('Historical / excluded Activities');
    expect(panel).toHaveTextContent('Activity score: 1 / 1');
    expect(panel).not.toHaveTextContent(/Average Score|Completion Rate|Book (score|percentage|band)/i);
    expect(getTeacherBookHomeworkProgressMock).toHaveBeenCalledTimes(1);
    expect(getTeacherBookHomeworkProgressMock).toHaveBeenCalledWith('hw-1');
  });

  it('retries a missing Book progress read with a fresh request', async () => {
    isBookHomeworkCompatibilityProjectionMock.mockReturnValue(true);
    let requestCount = 0;
    getTeacherBookHomeworkProgressMock
      .mockImplementation(async () => {
        requestCount += 1;
        return requestCount === 1 ? null : [{
          studentId: 'student-1',
          completion: {
            schemaVersion: 1,
            manifestVersionId: 'manifest-1',
            recipientId: 'student-1',
            contextId: 'hw-1',
            deliveryBindingId: 'delivery-1',
            bindingRevision: 1,
            completion: {
              submittedCount: 1,
              requiredCount: 1,
              status: 'completed',
              isComplete: true,
            },
            grading: {
              scoredCount: 0,
              pendingReviewCount: 0,
              ungradedSubmittedCount: 0,
            },
            activities: [],
            excludedHistoricalRows: [],
          },
        }];
      });
    useHomeworkDetailMock.mockReturnValue({
      homework: bookCompatibilityHomework,
      submissions: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(await screen.findByText('Book progress is not available for this assignment.')).toBeInTheDocument();
    expect(getTeacherBookHomeworkProgressMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Retry Book progress' }));

    expect(await screen.findByTestId('teacher-book-student-student-1')).toBeInTheDocument();
    expect(getTeacherBookHomeworkProgressMock).toHaveBeenCalledTimes(2);
  });

  it('renders a student row when authoritative Book completion is unavailable', async () => {
    isBookHomeworkCompatibilityProjectionMock.mockReturnValue(true);
    getTeacherBookHomeworkProgressMock.mockResolvedValue([{
      studentId: 'student-1',
      completion: null,
    }]);
    useHomeworkDetailMock.mockReturnValue({
      homework: bookCompatibilityHomework,
      submissions: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    const row = await screen.findByTestId('teacher-book-student-student-1');
    expect(row).toHaveTextContent('student-1');
    expect(row).toHaveTextContent('Book progress unavailable');
    expect(row).toHaveTextContent('No authoritative completion projection is available for this student yet.');
    expect(row).not.toHaveTextContent('Activities submitted');
  });

  it('keeps grading and integrity actions gated while opening results from a trusted compatibility Book id', async () => {
    vi.stubEnv('VITE_BOOK_ACTIVITY_EVALUATION_PRESENTATION', 'enabled');
    isBookHomeworkCompatibilityProjectionMock.mockReturnValue(true);
    getTeacherBookHomeworkProgressMock.mockResolvedValue([{
      studentId: 'student-1',
      completion: {
        schemaVersion: 1,
        manifestVersionId: 'manifest-1',
        recipientId: 'student-1',
        contextId: 'hw-1',
        deliveryBindingId: 'delivery-1',
        bindingRevision: 1,
        completion: {
          submittedCount: 1,
          requiredCount: 2,
          status: 'in_progress',
          isComplete: false,
        },
        grading: {
          scoredCount: 0,
          pendingReviewCount: 1,
          ungradedSubmittedCount: 0,
        },
        activities: [{
          bindingId: 'binding-1',
          placementId: 'placement-1',
          activityId: 'activity-1',
          activityVersion: 3,
          activityVersionId: 'activity-version-3',
          order: 1,
          contextMode: 'required',
          submitted: true,
          gradingState: 'review_required',
          terminalId: 'result-terminal-1',
        }],
        excludedHistoricalRows: [],
      },
    }]);
    useHomeworkDetailMock.mockReturnValue({
      homework: bookCompatibilityHomework,
      submissions: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();
    const progress = await screen.findByTestId('teacher-book-homework-progress');
    expect(progress).toHaveTextContent('1 of 2');
    expect(progress).toHaveTextContent('Pending review');
    expect(progress).not.toHaveTextContent('book-1');
    expect(screen.queryByRole('button', { name: 'Grade Activity' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View integrity signals' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View Activity result' }));
    expect(navigateToMock).toHaveBeenCalledWith(
      'RESULT_DETAIL',
      { resultId: expect.any(String) },
      { reason: 'teacher_book_activity_result_opened' },
    );
    const resultHandle = navigateToMock.mock.calls.at(-1)?.[1]?.resultId;
    expect(parseBookResultRouteHandle(resultHandle)).toEqual({
      bookId: 'book-material-1',
      studentId: 'student-1',
      groupKey: bookResultGroupKey('student-1', 'activity-1'),
      homeworkId: 'hw-1',
    });
    expect(screen.queryByTestId('book-activity-grading-panel')).not.toBeInTheDocument();
    expect(progress).toHaveTextContent('1 of 2');
    expect(getTeacherBookHomeworkProgressMock).toHaveBeenCalledTimes(1);
  });

  it('rollback hides grading composition while preserving submitted progress', async () => {
    isBookHomeworkCompatibilityProjectionMock.mockReturnValue(true);
    getTeacherBookHomeworkProgressMock.mockResolvedValue([{
      studentId: 'student-1',
      completion: {
        schemaVersion: 1,
        manifestVersionId: 'manifest-1',
        recipientId: 'student-1',
        contextId: 'hw-1',
        deliveryBindingId: 'delivery-1',
        bindingRevision: 1,
        completion: {
          submittedCount: 1,
          requiredCount: 1,
          status: 'completed',
          isComplete: true,
        },
        grading: {
          scoredCount: 1,
          pendingReviewCount: 0,
          ungradedSubmittedCount: 0,
        },
        activities: [{
          bindingId: 'binding-1',
          placementId: 'placement-1',
          activityId: 'activity-1',
          activityVersion: 3,
          activityVersionId: 'activity-version-3',
          order: 1,
          contextMode: 'required',
          submitted: true,
          gradingState: 'scored',
          terminalId: 'attempt-1',
          score: { earnedScore: 2, maximumScore: 2 },
        }],
        excludedHistoricalRows: [],
      },
    }]);
    useHomeworkDetailMock.mockReturnValue({
      homework: {
        ...homeworkAssignment,
        assignmentKind: 'book_activity_bundle',
        bookManifest: { book: { bookId: 'book-1' } },
      },
      submissions: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();
    const progress = await screen.findByTestId('teacher-book-homework-progress');
    expect(progress).toHaveTextContent('1 of 1');
    expect(progress).toHaveTextContent('Activity score: 2 / 2');
    expect(screen.queryByRole('button', { name: 'Review / regrade' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('book-activity-grading-panel')).not.toBeInTheDocument();
  });

  it('opens ResultDetailModal directly in 1 click from the Review button on a submitted student row', async () => {
    useHomeworkDetailMock.mockReturnValue({
      homework: homeworkAssignment,
      submissions: [{ ...homeworkSubmission, resultId: 'result-direct-1' }],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    const reviewBtn = await screen.findByRole('button', { name: /Review Student One's submission/i });
    expect(reviewBtn).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Inspect Student One/i })).toHaveTextContent('Manage');

    fireEvent.click(reviewBtn);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
  });
});
