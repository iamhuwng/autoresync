import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudentHomeworkDetailPage from './StudentHomeworkDetailPage';
import StudentShellRoute from '../routes/StudentShellRoute';

const {
  authState,
  getTestFromFirebaseMock,
  firebaseGetMock,
  firebaseRefMock,
  getBookHomeworkProgressMock,
  bookNavigateMock,
  navigateMock,
  startAttemptMock,
  trackActionMock,
  useHomeworkSubmissionMock,
  useMediaQueryMock,
  useNavigationMock,
} = vi.hoisted(() => ({
  authState: {
    user: {
      uid: 'student-1',
      displayName: 'Student One',
      email: 'student@example.com',
    },
  },
  getTestFromFirebaseMock: vi.fn(),
  firebaseGetMock: vi.fn(),
  firebaseRefMock: vi.fn(),
  getBookHomeworkProgressMock: vi.fn(),
  bookNavigateMock: vi.fn(),
  navigateMock: vi.fn(),
  startAttemptMock: vi.fn(),
  trackActionMock: vi.fn(),
  useHomeworkSubmissionMock: vi.fn(),
  useMediaQueryMock: vi.fn(),
  useNavigationMock: vi.fn(),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

vi.mock('../hooks/useHomeworkSubmission', () => ({
  useHomeworkSubmission: (...args: unknown[]) => useHomeworkSubmissionMock(...args),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: trackActionMock,
  }),
}));

vi.mock('../services/homeworkSubmissionService', () => ({
  getBookHomeworkProgress: (...args: unknown[]) => getBookHomeworkProgressMock(...args),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: authState.user,
    profile: null,
    logout: vi.fn(),
  }),
  default: {},
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: authState.user,
    profile: null,
    logout: vi.fn(),
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => useNavigationMock(),
}));

vi.mock('../core/platform', async () => {
  const actual = await vi.importActual<typeof import('../core/platform')>('../core/platform');
  return {
    ...actual,
    useScreenSize: () => ({
      isMobile: Boolean(useMediaQueryMock()),
      isTablet: false,
      isDesktop: !Boolean(useMediaQueryMock()),
      isStudentDesktop: !Boolean(useMediaQueryMock()),
      width: useMediaQueryMock() ? 375 : 1280,
      height: 812,
    }),
  };
});

vi.mock('../context/StudentShellDataContext', () => ({
  StudentShellDataProvider: ({ children }: any) => <>{children}</>,
}));

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: any) => <div data-testid="student-layout">{children}</div>,
}));

vi.mock('../components/layout/StudentSidebar', () => ({
  StudentSidebar: () => <div data-testid="student-sidebar" />,
}));

vi.mock('../services/testStorage', () => ({
  getTestFromFirebase: (...args: unknown[]) => getTestFromFirebaseMock(...args),
}));

vi.mock('../services/firebase', () => ({
  database: {},
}));

vi.mock('firebase/database', () => ({
  get: (...args: unknown[]) => firebaseGetMock(...args),
  ref: (...args: unknown[]) => firebaseRefMock(...args),
}));

vi.mock('../components/modern', () => ({
  Card: ({ children }: any) => <div>{children}</div>,
  CardBody: ({ children }: any) => <div>{children}</div>,
  Button: ({ children, onClick, disabled, loading, style, fullWidth }: any) => (
    <button onClick={onClick} disabled={disabled || loading} style={style} data-full-width={fullWidth ? 'true' : 'false'}>
      {children}
    </button>
  ),
}));

vi.mock('../components/results/DeferredResultSlidePanel', () => ({
  DeferredResultSlidePanel: ({ resultId, onClose }: any) => (
    <div data-testid="result-slide-panel" data-result-id={resultId}>
      <button onClick={onClose}>Close Panel</button>
    </div>
  ),
}));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/student/homework/hw-1']}>
      <Routes>
        <Route path="/student" element={<StudentShellRoute />}>
          <Route path="homework/:homeworkId" element={<StudentHomeworkDetailPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

function buildBookCompatibilityHomework() {
  return {
    schemaVersion: 1,
    assignmentKind: 'book_homework_compatibility',
    id: 'hw-1',
    createdBy: 'teacher-1',
    createdAt: 100,
    updatedAt: 200,
    materialId: 'book-material-1',
    materialTitle: 'Book Homework',
    materialType: 'book',
    materialSkill: 'mixed',
    title: 'Book Homework',
    target: { type: 'students', studentIds: ['student-1'] },
    scheduling: { dueDate: Date.now() + 60_000 },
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
}

describe('StudentHomeworkDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user = {
      uid: 'student-1',
      displayName: 'Student One',
      email: 'student@example.com',
    };

    useNavigationMock.mockReturnValue({
      navigateTo: bookNavigateMock,
    });
    useMediaQueryMock.mockReturnValue(false);

    startAttemptMock.mockResolvedValue({ id: 'submission-2' });
    getTestFromFirebaseMock.mockResolvedValue({
      success: true,
      data: {
        questions: [{ id: 'q1' }, { id: 'q2' }],
      },
    });
    firebaseRefMock.mockImplementation((_database, path) => path);
    firebaseGetMock.mockResolvedValue({
      exists: () => false,
      val: () => null,
    });
    getBookHomeworkProgressMock.mockResolvedValue(null);

    useHomeworkSubmissionMock.mockReturnValue({
      homework: {
        id: 'hw-1',
        title: 'Reading Homework',
        materialId: 'material-1',
        materialTitle: 'Reading Homework',
        materialSkill: 'reading',
        materialType: 'ielts-reading',
        description: 'Read the passage carefully.',
        scheduling: {
          dueDate: Date.now() + 60_000,
        },
        config: {
          maxAttempts: 2,
          timerMinutes: 30,
          feedbackTiming: 'after_completion',
          lateSubmissionAllowed: false,
        },
      },
      currentSubmission: null,
      allSubmissions: [
        {
          id: 'submission-1',
          status: 'submitted',
          attemptNumber: 1,
          submittedAt: Date.now() - 5_000,
          percentage: 84,
          resultId: 'result-1',
        },
      ],
      bestSubmission: {
        id: 'submission-1',
        percentage: 84,
      },
      maxAttempts: 2,
      attemptsUsed: 1,
      attemptsRemaining: 1,
      isLoading: false,
      error: null,
      isOverdue: false,
      isAvailable: true,
      canStartAttempt: true,
      hasInProgressAttempt: false,
      startAttempt: startAttemptMock,
    });
  });

  it('falls back to email when the student display name is missing', async () => {
    authState.user = {
      uid: 'student-1',
      displayName: '',
      email: 'student@example.com',
    };

    renderPage();
    await screen.findByText('Reading Homework');

    expect(useHomeworkSubmissionMock).toHaveBeenCalledWith(expect.objectContaining({
      studentName: 'student@example.com',
    }));
  });

  it('opens the slide panel locally from attempt history result links', async () => {
    renderPage();

    fireEvent.click(await screen.findByText('View Details'));

    expect(screen.getByTestId('result-slide-panel')).toHaveAttribute('data-result-id', 'result-1');
    expect(navigateMock).not.toHaveBeenCalledWith('/student/academic-record', expect.anything());
  });

  it('hydrates Reading V2 homework headers from the student-readable bridge and projection', async () => {
    getTestFromFirebaseMock.mockResolvedValue({
      success: true,
      data: {
        id: 'material-1',
        materialId: 'material-1',
        deliveryEngine: 'reading-v2',
        productLabel: 'Reading V2',
        title: 'V2 Homework Material',
        materialKind: 'full-test',
        duration: 35,
        metadata: {
          deliveryEngine: 'reading-v2',
          productLabel: 'Reading V2',
          title: 'V2 Homework Material',
          materialKind: 'full-test',
          duration: 35,
          difficulty: 'intermediate',
          description: '',
          tags: [],
          visibility: 'private',
          publishedSnapshotVersionId: 'snapshot-1',
        },
        publishedSnapshotVersionId: 'snapshot-1',
        updatedAt: '2026-01-01T00:00:00.000Z',
        questionCount: 0,
        questions: [],
      },
    });
    firebaseGetMock.mockImplementation(async (path: string) => {
      const valueByPath: Record<string, unknown> = {
        'reading_v2/projections/student_safe_tests/material-1:snapshot-1': {
          deliveryEngine: 'reading-v2',
          plane: 'projection',
          projectionKind: 'student-safe',
          sourceSnapshotVersionId: 'snapshot-1',
          content: {
            taskGroups: [
              {
                interactions: [
                  { interactionId: 'q1', displayNumber: 1 },
                ],
              },
            ],
          },
        },
      };
      const value = valueByPath[path];
      return {
        exists: () => value !== undefined,
        val: () => value,
      };
    });

    renderPage();

    expect(await screen.findByText('1 questions')).toBeInTheDocument();
    await waitFor(() => {
      expect(firebaseRefMock).not.toHaveBeenCalledWith({}, 'reading_v2/material_metadata/material-1');
    });
    expect(getTestFromFirebaseMock).toHaveBeenCalledWith('material-1');
  });

  it.each([0, 2])('loads a private Listening question count (%s) without reading the teacher record', async (count) => {
    const state = useHomeworkSubmissionMock();
    useHomeworkSubmissionMock.mockReturnValue({
      ...state,
      homework: { ...state.homework, materialSkill: 'listening', materialType: 'test' },
    });
    firebaseGetMock.mockImplementation(async (path: string) => ({
      exists: () => true,
      val: () => path.endsWith('/questionCount') ? count : '2026-10-29T00:00:00.000Z',
    }));

    renderPage();

    expect(await screen.findByText(`${count} questions`)).toBeInTheDocument();
    expect(firebaseRefMock).toHaveBeenCalledWith({}, 'student_safe_tests/material-1/questionCount');
    expect(getTestFromFirebaseMock).not.toHaveBeenCalled();
    expect(startAttemptMock).not.toHaveBeenCalled();
  });

  it('finishes loading when Listening question metadata is unavailable', async () => {
    const state = useHomeworkSubmissionMock();
    useHomeworkSubmissionMock.mockReturnValue({
      ...state,
      homework: { ...state.homework, materialSkill: 'listening', materialType: 'test' },
    });

    renderPage();

    expect(await screen.findByText('Question count unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Loading... questions')).not.toBeInTheDocument();
    expect(getTestFromFirebaseMock).not.toHaveBeenCalled();
  });

  it('keeps the last Listening count visible during a failed metadata refresh', async () => {
    const state = useHomeworkSubmissionMock();
    const listeningState = { ...state, homework: { ...state.homework, materialSkill: 'listening', materialType: 'test' } };
    useHomeworkSubmissionMock.mockReturnValue(listeningState);
    firebaseGetMock.mockResolvedValue({ val: () => 2 });
    const view = renderPage();
    expect(await screen.findByText('2 questions')).toBeInTheDocument();

    firebaseGetMock.mockRejectedValue(new Error('Temporarily offline'));
    useHomeworkSubmissionMock.mockReturnValue({ ...listeningState, homework: { ...listeningState.homework } });
    view.rerender(<MemoryRouter initialEntries={['/student/homework/hw-1']}><Routes>
      <Route path="/student" element={<StudentShellRoute />}>
        <Route path="homework/:homeworkId" element={<StudentHomeworkDetailPage />} />
      </Route>
    </Routes></MemoryRouter>);

    expect(screen.getByText('2 questions')).toBeInTheDocument();
    await waitFor(() => expect(firebaseGetMock).toHaveBeenCalledTimes(4));
    expect(screen.queryByText('Loading homework...')).not.toBeInTheDocument();
  });

  it('shows Reading Passage set summary without legacy material lookup', async () => {
    useHomeworkSubmissionMock.mockReturnValue({
      homework: {
        id: 'hw-1',
        title: 'Selected Reading Passages',
        materialId: 'reading-passage-set:hw-1',
        materialTitle: 'Selected Reading Passages',
        materialSkill: 'reading',
        materialType: 'reading-passage-set',
        description: 'Read the assigned passages.',
        scheduling: {
          dueDate: Date.now() + 60_000,
        },
        config: {
          maxAttempts: 2,
          timerMinutes: 40,
          feedbackTiming: 'after_completion',
          lateSubmissionAllowed: false,
        },
        readingPassageSet: {
          titleSnapshot: 'Selected Reading Passages',
          items: [
            {
              order: 2,
              passageMaterialId: 'passage-b',
              snapshotVersionId: 'snap-b',
              titleSnapshot: 'Passage B',
              questionCount: 10,
              sourceOrderDisplay: 'Passage 2',
              sourceFullTestTitle: 'Mock Test 2',
              testTypeIds: ['ielts'],
            },
            {
              order: 1,
              passageMaterialId: 'passage-a',
              snapshotVersionId: 'snap-a',
              titleSnapshot: 'Passage A',
              questionCount: 8,
              sourceOrderDisplay: 'Passage 1',
              sourceFullTestTitle: 'Mock Test 1',
              testTypeIds: ['ielts'],
            },
          ],
        },
      },
      currentSubmission: null,
      allSubmissions: [],
      bestSubmission: null,
      maxAttempts: 2,
      attemptsUsed: 0,
      attemptsRemaining: 2,
      isLoading: false,
      error: null,
      isOverdue: false,
      isAvailable: true,
      canStartAttempt: true,
      hasInProgressAttempt: false,
      startAttempt: startAttemptMock,
    });

    renderPage();

    expect(await screen.findByText('Reading Passage Set')).toBeInTheDocument();
    expect(screen.getByText('2 passages, 18 questions')).toBeInTheDocument();
    expect(screen.getByText('Passage A, Passage B')).toBeInTheDocument();
    expect(getTestFromFirebaseMock).not.toHaveBeenCalled();
    expect(firebaseGetMock).not.toHaveBeenCalled();
  });

  it('opens the start modal with mobile full-width actions and starts the attempt', async () => {
    const navigateTo = vi.fn();
    useNavigationMock.mockReturnValue({
      navigateTo,
    });
    useMediaQueryMock.mockReturnValue(true);

    renderPage();

    expect(screen.queryByText(/legacy/i)).not.toBeInTheDocument();

    const startHomeworkButton = await screen.findByText('Start Homework');
    expect(startHomeworkButton.style.background).not.toContain('linear-gradient');

    fireEvent.click(startHomeworkButton);

    expect(screen.getByRole('dialog')).toBeInTheDocument();

    const cancelButton = screen.getByText('Cancel');
    const startNowButton = screen.getByText('Start Now');

    expect(cancelButton).toHaveStyle({ width: '100%', minHeight: '44px' });
    expect(startNowButton).toHaveStyle({ width: '100%', minHeight: '44px' });
    expect(startNowButton.style.background).not.toContain('linear-gradient');

    fireEvent.click(startNowButton);

    await waitFor(() => {
      expect(startAttemptMock).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the resume action tokenized when an attempt is already in progress', async () => {
    const navigateTo = vi.fn();
    useNavigationMock.mockReturnValue({
      navigateTo,
    });

    useHomeworkSubmissionMock.mockReturnValue({
      homework: {
        id: 'hw-1',
        title: 'Reading Homework',
        materialId: 'material-1',
        materialTitle: 'Reading Homework',
        materialSkill: 'reading',
        materialType: 'ielts-reading',
        description: 'Read the passage carefully.',
        scheduling: {
          dueDate: Date.now() + 60_000,
        },
        config: {
          maxAttempts: 2,
          timerMinutes: 30,
          feedbackTiming: 'after_completion',
          lateSubmissionAllowed: false,
        },
      },
      currentSubmission: {
        id: 'submission-2',
        testId: 'test-2',
      },
      allSubmissions: [
        {
          id: 'submission-1',
          status: 'submitted',
          attemptNumber: 1,
          submittedAt: Date.now() - 5_000,
          percentage: 84,
          resultId: 'result-1',
        },
      ],
      bestSubmission: {
        id: 'submission-1',
        percentage: 84,
      },
      maxAttempts: 2,
      attemptsUsed: 1,
      attemptsRemaining: 1,
      isLoading: false,
      error: null,
      isOverdue: false,
      isAvailable: true,
      canStartAttempt: true,
      hasInProgressAttempt: true,
      startAttempt: startAttemptMock,
    });

    renderPage();

    expect(screen.queryByText(/legacy/i)).not.toBeInTheDocument();

    const resumeButton = await screen.findByText('Resume Attempt');
    expect(resumeButton.style.background).not.toContain('linear-gradient');

    fireEvent.click(resumeButton);

    expect(navigateTo).toHaveBeenCalled();
  });

  it('renders scoped Book progress for a partial submission without a whole-Book submit action', async () => {
    getBookHomeworkProgressMock.mockResolvedValue({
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
        scoredCount: 1,
        pendingReviewCount: 0,
        ungradedSubmittedCount: 0,
      },
      activities: [{
        bindingId: 'binding-1',
        placementId: 'placement-1',
        activityId: 'activity-1',
        activityVersion: 1,
        activityVersionId: 'activity-1-v1',
        order: 1,
        contextMode: 'required',
        submitted: true,
        gradingState: 'scored',
        score: { earnedScore: 1, maximumScore: 1 },
      }, {
        bindingId: 'binding-2',
        placementId: 'placement-2',
        activityId: 'activity-2',
        activityVersion: 1,
        activityVersionId: 'activity-2-v1',
        order: 2,
        contextMode: 'required',
        submitted: false,
        gradingState: 'ungraded',
      }],
      excludedHistoricalRows: [],
    });
    useHomeworkSubmissionMock.mockReturnValue({
      homework: buildBookCompatibilityHomework(),
      currentSubmission: null,
      allSubmissions: [],
      bestSubmission: null,
      maxAttempts: null,
      attemptsUsed: 0,
      attemptsRemaining: null,
      isLoading: false,
      error: null,
      isOverdue: false,
      isAvailable: true,
      canStartAttempt: false,
      hasInProgressAttempt: false,
      startAttempt: startAttemptMock,
    });

    renderPage();

    const panel = await screen.findByTestId('student-book-homework-progress');
    expect(panel).toHaveTextContent('1 of 2');
    expect(panel).toHaveTextContent('In progress');
    expect(panel).toHaveTextContent('Activity score: 1 / 1');
    expect(panel).toHaveTextContent('Activity 2: activity-2');
    expect(panel).not.toHaveTextContent(/Book score|Book percentage|Book band/i);
    expect(panel.querySelector('button')).toHaveTextContent('Back to Homework List');
    expect(screen.queryByRole('button', { name: /submit.*book/i })).not.toBeInTheDocument();
    expect(getBookHomeworkProgressMock).toHaveBeenCalledWith('hw-1');

    fireEvent.click(screen.getByRole('button', { name: 'Open Book Activities' }));
    expect(bookNavigateMock).toHaveBeenCalledWith(
      'STUDENT_PRACTICE',
      { materialId: 'hw-1?bookSurface=homework&homeworkId=hw-1' },
      expect.objectContaining({ reason: 'student_book_homework_runtime_launch' }),
    );
    expect(trackActionMock).toHaveBeenCalledWith(
      'bookHomeworkStudentLaunchRequested',
      {
        homeworkId: 'hw-1',
        source: 'student_homework_detail',
      },
    );
  });

  it('keeps completed Book completion distinct from pending review and historical rows', async () => {
    getBookHomeworkProgressMock.mockResolvedValue({
      schemaVersion: 1,
      manifestVersionId: 'manifest-1',
      recipientId: 'student-1',
      contextId: 'hw-1',
      deliveryBindingId: 'delivery-1',
      bindingRevision: 1,
      completion: {
        submittedCount: 2,
        requiredCount: 2,
        status: 'completed',
        isComplete: true,
      },
      grading: {
        scoredCount: 1,
        pendingReviewCount: 1,
        ungradedSubmittedCount: 0,
      },
      activities: [{
        bindingId: 'binding-1',
        placementId: 'placement-1',
        activityId: 'activity-1',
        activityVersion: 1,
        activityVersionId: 'activity-1-v1',
        order: 1,
        contextMode: 'required',
        submitted: true,
        gradingState: 'scored',
        score: { earnedScore: 1, maximumScore: 1, displayScore: '1 / 1' },
      }, {
        bindingId: 'binding-2',
        placementId: 'placement-2',
        activityId: 'activity-2',
        activityVersion: 1,
        activityVersionId: 'activity-2-v1',
        order: 2,
        contextMode: 'required',
        submitted: true,
        gradingState: 'review_required',
      }],
      excludedHistoricalRows: [{
        reason: 'excluded-binding',
        source: 'manifest-binding',
        activityBindingId: 'historical-binding',
        placementId: 'historical-placement',
        activityId: 'activity-old',
        activityVersion: 1,
        activityVersionId: 'activity-old-v1',
      }],
    });
    useHomeworkSubmissionMock.mockReturnValue({
      homework: buildBookCompatibilityHomework(),
      currentSubmission: null,
      allSubmissions: [],
      bestSubmission: null,
      maxAttempts: null,
      attemptsUsed: 0,
      attemptsRemaining: null,
      isLoading: false,
      error: null,
      isOverdue: false,
      isAvailable: true,
      canStartAttempt: false,
      hasInProgressAttempt: false,
      startAttempt: startAttemptMock,
    });

    renderPage();

    const panel = await screen.findByTestId('student-book-homework-progress');
    expect(panel).toHaveTextContent('Complete');
    expect(panel).toHaveTextContent('1 pending review');
    expect(panel).toHaveTextContent('Pending review');
    expect(panel).toHaveTextContent('Historical / excluded Activities');
    expect(panel).toHaveTextContent('Excluded from current completion: Excluded Binding');
    expect(panel).not.toHaveTextContent(/Book (score|percentage|band)/i);
  });
});
