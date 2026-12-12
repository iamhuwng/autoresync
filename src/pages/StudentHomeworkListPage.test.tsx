import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentHomeworkListPage } from './StudentHomeworkListPage';
import { clearStudentViewState, saveStudentViewState } from '../services/studentViewState.service';
import { ToastContainer } from '../components/modern/ToastNotification';

const {
  createSubmissionMock,
  getStudentSubmissionsForHomeworkMock,
  navigateMock,
  trackActionMock,
  useScreenSizeMock,
  useResolvedStudentHomeworkListMock,
  useStudentAgendaMock,
  setObligationReminderMock,
} = vi.hoisted(() => ({
  createSubmissionMock: vi.fn(),
  getStudentSubmissionsForHomeworkMock: vi.fn(),
  navigateMock: vi.fn(),
  trackActionMock: vi.fn(),
  useScreenSizeMock: vi.fn(),
  useResolvedStudentHomeworkListMock: vi.fn(),
  useStudentAgendaMock: vi.fn(),
  setObligationReminderMock: vi.fn(),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({
    navigateTo: navigateMock,
  }),
}));

vi.mock('../core/platform', async () => {
  const actual = await vi.importActual<typeof import('../core/platform')>('../core/platform');
  return {
    ...actual,
    useScreenSize: (...args: unknown[]) => useScreenSizeMock(...args),
  };
});

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: trackActionMock,
  }),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      uid: 'student-1',
      displayName: 'Student One',
    },
    profile: {
      avatarUrl: null,
    },
  }),
}));

vi.mock('../context/StudentShellDataContext', () => ({
  useResolvedStudentHomeworkList: (...args: unknown[]) => useResolvedStudentHomeworkListMock(...args),
}));

vi.mock('../hooks/useStudentAgenda', () => ({
  useStudentAgenda: (...args: unknown[]) => useStudentAgendaMock(...args),
}));

vi.mock('../services/studentAgenda.service', async () => {
  const actual = await vi.importActual<typeof import('../services/studentAgenda.service')>(
    '../services/studentAgenda.service',
  );
  return {
    ...actual,
    setObligationReminder: (...args: unknown[]) => setObligationReminderMock(...args),
  };
});

vi.mock('../services/firebase', () => ({
  database: {},
  auth: {},
  firestore: {},
}));

vi.mock('../services/homeworkSubmissionService', async () => {
  const actual = await vi.importActual<typeof import('../services/homeworkSubmissionService')>(
    '../services/homeworkSubmissionService',
  );
  return {
    ...actual,
    createSubmission: (...args: unknown[]) => createSubmissionMock(...args),
    getStudentSubmissionsForHomework: (...args: unknown[]) =>
      getStudentSubmissionsForHomeworkMock(...args),
  };
});

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="student-layout-mock">{children}</div>
  ),
}));

vi.mock('../components/results/DeferredResultSlidePanel', () => ({
  DeferredResultSlidePanel: ({ resultId, onClose }: { resultId: string; onClose: () => void }) => (
    <div data-testid="result-slide-panel" data-result-id={resultId}>
      <button onClick={onClose}>Close Panel</button>
    </div>
  ),
}));

function makeHomeworkItem(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    homework: {
      id: 'hw-1',
      title: 'Reading Homework',
      status: 'active',
      createdBy: 'teacher-1',
      materialId: 'material-1',
      materialTitle: 'Reading Homework',
      materialSkill: 'reading',
      materialType: 'quiz',
      scheduling: {
        dueDate: now + 3600_000,
      },
      config: {
        maxAttempts: 2,
        timerMinutes: 30,
        lateSubmissionAllowed: false,
      },
      target: {
        type: 'class',
        className: 'Class A',
      },
    },
    latestSubmission: null,
    allSubmissions: [],
    bestSubmission: null,
    attemptsUsed: 0,
    attemptsRemaining: 2,
    effectiveDueDate: now + 3600_000,
    isExempted: false,
    isOverdue: false,
    canSubmit: true,
    canViewFeedback: false,
    status: 'not_started',
    ...overrides,
  };
}

function renderList(initialEntries: Array<string | { pathname: string; state?: unknown }> = ['/student/homework']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <StudentHomeworkListPage />
      <ToastContainer />
    </MemoryRouter>,
  );
}

describe('StudentHomeworkListPage (PRD 0064 Timeline)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await clearStudentViewState('student-1', 'homework');
    useScreenSizeMock.mockReturnValue({
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      isStudentDesktop: true,
      width: 1280,
      height: 800,
    });
    createSubmissionMock.mockResolvedValue({ id: 'submission-new', startedAt: Date.now() });
    getStudentSubmissionsForHomeworkMock.mockResolvedValue([]);
    useResolvedStudentHomeworkListMock.mockReturnValue({
      homeworkItems: [],
      isLoading: false,
      error: null,
      refreshData: vi.fn(),
      notStarted: [],
      inProgress: [],
      completed: [],
      overdue: [],
    });
    useStudentAgendaMock.mockReturnValue({
      capability: { agendaAvailable: false, remindersEnabled: false },
      capabilityChecked: true,
      agenda: {
        studentId: 'student-1',
        events: [],
        occurrences: [],
        obligationReminders: [],
        reminderPreferences: {
          enabled: false,
          personalEventLeadMinutes: 15,
          academicObligationLeadMinutes: 60,
          updatedAtMs: 0,
        },
        version: 0,
        updatedAtMs: 0,
      },
      isLoading: false,
      error: null,
      accessRevoked: false,
      refresh: vi.fn(),
    });
    setObligationReminderMock.mockResolvedValue({
      obligationReminder: { homeworkId: 'hw-1', enabled: true, leadMinutes: 30, updatedAtMs: 1 },
      version: 1,
    });
  });

  it('defaults to Outstanding, groups Overdue/Today/Closed (collapsed), and inspects without mutation (HW-1, HW-2, HW-3)', () => {
    const now = Date.now();
    const todayItem = makeHomeworkItem({
      homework: {
        ...makeHomeworkItem().homework,
        id: 'hw-today',
        title: 'Today Reading',
        scheduling: { dueDate: now + 1800_000 },
      },
      effectiveDueDate: now + 1800_000,
    });
    const closedItem = makeHomeworkItem({
      homework: {
        ...makeHomeworkItem().homework,
        id: 'hw-closed',
        title: 'Closed Essay',
        status: 'closed',
        scheduling: { dueDate: now - 86_400_000 },
      },
      effectiveDueDate: now - 86_400_000,
      isOverdue: true,
      canSubmit: false,
      status: 'overdue',
    });

    useResolvedStudentHomeworkListMock.mockReturnValue({
      homeworkItems: [todayItem, closedItem],
      isLoading: false,
      error: null,
      refreshData: vi.fn(),
      notStarted: [todayItem],
      inProgress: [],
      completed: [],
      overdue: [closedItem],
    });

    renderList();

    expect(screen.getByRole('tab', { name: 'Outstanding' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('homework-tabs-scroll-fade')).toBeInTheDocument();
    expect(screen.getByTestId('homework-group-today')).toBeInTheDocument();
    expect(screen.getByTestId('homework-group-closed')).toBeInTheDocument();
    // Closed is collapsed by default
    expect(screen.queryByTestId('homework-row-hw-closed')).not.toBeInTheDocument();

    // Selecting row only inspects — NEVER calls createSubmission
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Today Reading' }));
    expect(screen.getByTestId('homework-inspect-overlay')).toBeInTheDocument();
    expect(createSubmissionMock).not.toHaveBeenCalled();
  });

  it('requires start confirmation for timed/attempt-limited homework and reconciles active attempt on retry without duplicating (HW-4)', async () => {
    const item = makeHomeworkItem();
    useResolvedStudentHomeworkListMock.mockReturnValue({
      homeworkItems: [item],
      isLoading: false,
      error: null,
      refreshData: vi.fn(),
      notStarted: [item],
      inProgress: [],
      completed: [],
      overdue: [],
    });

    // Simulate an already-created in_progress submission from an earlier uncertain network failure
    getStudentSubmissionsForHomeworkMock.mockResolvedValue([
      {
        id: 'sub-existing-in-progress',
        homeworkId: 'hw-1',
        studentId: 'student-1',
        attemptNumber: 1,
        status: 'in_progress',
        startedAt: Date.now() - 5000,
      },
    ]);

    renderList();

    fireEvent.click(screen.getByRole('button', { name: 'Inspect Reading Homework' }));
    fireEvent.click(screen.getByTestId('homework-inspect-primary-btn'));

    // Timed/attempt-limited confirmation appears first
    expect(screen.getByTestId('homework-start-confirm-box')).toBeInTheDocument();
    expect(createSubmissionMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('homework-confirm-start-btn'));

    await waitFor(() => {
      // Reconciled existing active submission instead of calling createSubmission!
      expect(getStudentSubmissionsForHomeworkMock).toHaveBeenCalledWith('hw-1', 'student-1');
      expect(createSubmissionMock).not.toHaveBeenCalled();
      expect(navigateMock).toHaveBeenCalledWith(
        'STUDENT_PRACTICE',
        { materialId: 'material-1' },
        expect.objectContaining({
          reason: 'student_homework_continue',
          state: expect.objectContaining({
            submissionId: 'sub-existing-in-progress',
            returnContext: { route: 'STUDENT_HOMEWORK', originLabel: 'Homework' },
          }),
        }),
      );
    });
  });

  it('renders muted sage graded rows without leaking hidden scores (HW-6, HW-8) and PO-locked desktop vs phone attempt segments (HW-5)', () => {
    const gradedHidden = makeHomeworkItem({
      homework: { ...makeHomeworkItem().homework, id: 'hw-hidden', title: 'Locked Score Test' },
      latestSubmission: {
        id: 'sub-locked',
        attemptNumber: 1,
        status: 'graded',
        resultId: 'res-locked',
        percentage: 95,
      },
      allSubmissions: [
        { id: 'sub-locked', attemptNumber: 1, status: 'graded', resultId: 'res-locked', percentage: 95 },
      ],
      canSubmit: false,
      canViewFeedback: false,
      status: 'graded',
    });

    const multiAttempt = makeHomeworkItem({
      homework: { ...makeHomeworkItem().homework, id: 'hw-multi', title: 'Multi Attempt Reading' },
      latestSubmission: {
        id: 'sub-2',
        attemptNumber: 2,
        status: 'graded',
        resultId: 'res-2',
        bandScore: 7.5,
      },
      allSubmissions: [
        { id: 'sub-1', attemptNumber: 1, status: 'graded', resultId: 'res-1', bandScore: 6.5 },
        { id: 'sub-2', attemptNumber: 2, status: 'graded', resultId: 'res-2', bandScore: 7.5 },
      ],
      canSubmit: false,
      canViewFeedback: true,
      status: 'graded',
    });

    useResolvedStudentHomeworkListMock.mockReturnValue({
      homeworkItems: [gradedHidden, multiAttempt],
      isLoading: false,
      error: null,
      refreshData: vi.fn(),
      notStarted: [],
      inProgress: [],
      completed: [gradedHidden, multiAttempt],
      overdue: [],
    });

    const { rerender } = renderList([{ pathname: '/student/homework', state: { intent: { view: 'graded' } } }]);

    // Graded row uses sage surface and NEVER leaks 95% when canViewFeedback is false
    expect(screen.getByTestId('homework-row-hw-hidden')).toHaveAttribute('data-graded-surface', 'true');
    expect(screen.queryByText(/95%/)).not.toBeInTheDocument();
    expect(screen.getByText('Awaiting release')).toBeInTheDocument();

    // Desktop attempt segments use distinct tones
    expect(screen.getByTestId('homework-segments-hw-multi')).toHaveAttribute('data-segment-mode', 'desktop-tones');
    fireEvent.click(screen.getByTestId('homework-attempt-segment-sub-1'));
    expect(screen.getByTestId('result-slide-panel')).toHaveAttribute('data-result-id', 'res-1');

    // Phone attempt segments use single neutral unselected tone with only selected highlighted (Q174a)
    useScreenSizeMock.mockReturnValue({
      isMobile: true,
      isTablet: false,
      isDesktop: false,
      isStudentDesktop: false,
      width: 375,
      height: 812,
    });
    rerender(
      <MemoryRouter initialEntries={[{ pathname: '/student/homework', state: { intent: { view: 'graded' } } }]}>
        <StudentHomeworkListPage />
        <ToastContainer />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('homework-segments-hw-multi')).toHaveAttribute('data-segment-mode', 'phone-neutral');
  });

  it('restores remembered view state and lets explicit incoming intent override it (HW-9, CJ-2)', async () => {
    await saveStudentViewState('student-1', 'homework', {
      lens: 'graded',
      query: 'essay',
      filters: { classOrCourse: 'all', materialType: 'all', deadline: 'all' },
    });

    const { unmount } = renderList();
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Graded' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByLabelText('Search homework')).toHaveValue('essay');
    });
    unmount();

    // Explicit incoming intent overrides remembered state
    renderList([{ pathname: '/student/homework', state: { intent: { view: 'in_progress' } } }]);
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'In progress' })).toHaveAttribute('aria-selected', 'true');
    });
  });

  it('gates Personal study reminder selector strictly on remindersEnabled and saves via setObligationReminder (NT-2, PR-4)', async () => {
    const item = makeHomeworkItem();
    useResolvedStudentHomeworkListMock.mockReturnValue({
      homeworkItems: [item],
      isLoading: false,
      error: null,
      refreshData: vi.fn(),
      notStarted: [item],
      inProgress: [],
      completed: [],
      overdue: [],
    });

    // Gated OFF by default -> hidden
    const { unmount } = renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Reading Homework' }));
    expect(screen.queryByTestId('homework-obligation-reminder-control')).not.toBeInTheDocument();
    unmount();

    // Gated ON -> visible and calls setObligationReminder
    useStudentAgendaMock.mockReturnValue({
      capability: { agendaAvailable: true, remindersEnabled: true },
      capabilityChecked: true,
      agenda: {
        studentId: 'student-1',
        events: [],
        occurrences: [],
        obligationReminders: [],
        reminderPreferences: {
          enabled: true,
          personalEventLeadMinutes: 15,
          academicObligationLeadMinutes: 60,
          updatedAtMs: 1,
        },
        version: 1,
        updatedAtMs: 1,
      },
      isLoading: false,
      error: null,
      accessRevoked: false,
      refresh: vi.fn(),
    });

    renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Reading Homework' }));
    expect(screen.getByTestId('homework-obligation-reminder-control')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Personal study reminder (in-app only)'), {
      target: { value: '30' },
    });

    await waitFor(() =>
      expect(setObligationReminderMock).toHaveBeenCalledWith(
        'student-1',
        'hw-1',
        expect.objectContaining({
          enabled: true,
          leadMinutes: 30,
          title: 'Reading Homework',
        }),
      ),
    );
  });
});
