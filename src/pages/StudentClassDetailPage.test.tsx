import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import StudentClassDetailPage from './StudentClassDetailPage';
import { ClassScheduleWorkerError } from '../services/classScheduleAttendance.service';
import type { StudentMyAttendancePayload } from '../types/classAttendance.types';
import type { StudentHomeworkItem } from '../hooks/useHomeworkSubmission';
import type { HomeworkAssignment, HomeworkSubmission } from '../types/homework.types';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();
const mockGetClass = vi.fn();
const mockSubscribeToClass = vi.fn();
const mockSubscribeToActiveSessions = vi.fn();
const mockIsWorkerConfigured = vi.fn();
const mockGetStudentMyAttendance = vi.fn();
const mockUseResolvedStudentHomeworkList = vi.fn();

const mockUser = {
  uid: 'student-1',
  displayName: 'Minh Student',
  email: 'minh@test.com',
};

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => (
    <div className="student-view-root student-workspace-shell">{children}</div>
  ),
}));

vi.mock('../services/classManager', () => ({
  getClass: (...args: unknown[]) => mockGetClass(...args),
  subscribeToClass: (...args: unknown[]) => mockSubscribeToClass(...args),
  subscribeToActiveSessions: (...args: unknown[]) => mockSubscribeToActiveSessions(...args),
}));

vi.mock('../services/sessionManager', () => ({
  getSession: vi.fn(async () => null),
}));

vi.mock('../services/sessionService', () => ({
  sessionService: { setPlayerData: vi.fn() },
}));

vi.mock('../services/book-delivery/classBookPlacement.browser', () => ({
  createClassBookPlacementBrowserClient: () => ({ prepareDelivery: vi.fn() }),
}));

vi.mock('../services/book-delivery/bookPlacementLaunch.browser', () => ({
  buildBookPlacementPracticeRouteParams: vi.fn(),
}));

vi.mock('../services/teacherSchedule.service', () => ({
  isTeacherScheduleWorkerConfigured: () => mockIsWorkerConfigured(),
}));

vi.mock('../context/StudentShellDataContext', () => ({
  useResolvedStudentHomeworkList: (...args: unknown[]) => mockUseResolvedStudentHomeworkList(...args),
}));

vi.mock('../services/classScheduleAttendance.service', async () => {
  const actual = await vi.importActual<typeof import('../services/classScheduleAttendance.service')>(
    '../services/classScheduleAttendance.service',
  );
  return {
    ...actual,
    getStudentMyAttendance: (...args: unknown[]) => mockGetStudentMyAttendance(...args),
  };
});

function buildClassFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cls-a',
    classCode: 'IELTS-A',
    name: 'IELTS Foundation A',
    status: 'active',
    mode: 'class',
    createdBy: 'teacher-1',
    createdAt: Date.now() - 86_400_000,
    updatedAt: Date.now(),
    term: {
      startDate: '2026-05-01',
      endDate: '2027-05-01',
      endAtMs: Date.UTC(2027, 4, 1, 16, 59, 59, 999),
      plannedSessionCount: 20,
    },
    scheduleSummary: {
      label: 'Mon, Wed · 18:00–19:30',
      slotCount: 1,
      weekdays: [1, 3],
      updatedAtMs: Date.now(),
    },
    students: {
      'student-1': {
        id: 'student-1',
        uid: 'student-1',
        name: 'Minh Student',
        status: 'active',
        joinedAt: Date.now() - 86_400_000,
        lastActiveAt: Date.now(),
        isOnline: false,
        assignments: {},
      },
    },
    assignments: {
      'asg-1': {
        id: 'asg-1',
        testId: 'test-1',
        testTitle: 'Diagnostic Reading 1',
        testType: 'test',
        status: 'available',
        maxAttempts: 1,
      },
    },
    settings: {
      allowLateJoin: true,
      requireEmail: false,
      allowSelfStudy: true,
    },
    ...overrides,
  };
}

function buildAttendancePayload(
  overrides: Partial<StudentMyAttendancePayload> = {},
): StudentMyAttendancePayload {
  return {
    classId: 'cls-a',
    studentId: 'student-1',
    summary: {
      present: 16,
      late: 2,
      absent: 2,
      excused: 1,
      attendedTotal: 18,
      countedTotal: 20,
      totalMarked: 21,
      rate: 0.9,
      ratePercent: 90,
      rateLabel: '90% (18/20)',
    },
    lessonNotes: {
      'occ-present': {
        occurrenceId: 'occ-present',
        classId: 'cls-a',
        text: 'Unit 3 reading passages & homework review',
        updatedAtMs: Date.now(),
        updatedBy: 'teacher-1',
      },
      'occ-off': {
        occurrenceId: 'occ-off',
        classId: 'cls-a',
        text: 'SHOULD NEVER RENDER ON OFF SESSION',
        updatedAtMs: Date.now(),
        updatedBy: 'teacher-1',
      },
    },
    sessions: [
      {
        occurrenceId: 'occ-present',
        localDate: '2026-05-04',
        startMinute: 1080,
        durationMinutes: 90,
        startAtMs: Date.UTC(2026, 4, 4, 11, 0),
        endAtMs: Date.UTC(2026, 4, 4, 12, 30),
        title: 'IELTS Foundation A',
        isPast: true,
        occurrenceKind: 'regular',
        canceled: false,
        status: 'present',
        rollCallTaken: true,
        lessonNote: {
          occurrenceId: 'occ-present',
          classId: 'cls-a',
          text: 'Unit 3 reading passages & homework review',
          updatedAtMs: Date.now(),
          updatedBy: 'teacher-1',
        },
      },
      {
        occurrenceId: 'occ-late',
        localDate: '2026-05-06',
        startMinute: 1080,
        durationMinutes: 90,
        startAtMs: Date.UTC(2026, 4, 6, 11, 0),
        endAtMs: Date.UTC(2026, 4, 6, 12, 30),
        title: 'IELTS Foundation A',
        isPast: true,
        occurrenceKind: 'makeup',
        canceled: false,
        status: 'late',
        note: 'Arrived 10m late',
        rollCallTaken: true,
      },
      {
        occurrenceId: 'occ-absent',
        localDate: '2026-05-08',
        startMinute: 1080,
        durationMinutes: 90,
        startAtMs: Date.UTC(2026, 4, 8, 11, 0),
        endAtMs: Date.UTC(2026, 4, 8, 12, 30),
        title: 'IELTS Foundation A',
        isPast: true,
        occurrenceKind: 'extra',
        canceled: false,
        status: 'absent',
        rollCallTaken: true,
      },
      {
        occurrenceId: 'occ-moved',
        localDate: '2026-05-12',
        startMinute: 1110,
        durationMinutes: 90,
        startAtMs: Date.UTC(2026, 4, 12, 11, 30),
        endAtMs: Date.UTC(2026, 4, 12, 13, 0),
        title: 'IELTS Foundation A',
        isPast: false,
        occurrenceKind: 'regular',
        canceled: false,
        exceptionKind: 'moved',
        originalDate: '2026-05-11',
        status: 'excused',
        rollCallTaken: false,
      },
      {
        occurrenceId: 'occ-off',
        localDate: '2026-05-13',
        startMinute: 1080,
        durationMinutes: 90,
        startAtMs: Date.UTC(2026, 4, 13, 11, 0),
        endAtMs: Date.UTC(2026, 4, 13, 12, 30),
        title: 'IELTS Foundation A',
        isPast: false,
        occurrenceKind: 'regular',
        canceled: true,
        exceptionKind: 'off',
        exceptionReason: 'National holiday',
        status: null,
        rollCallTaken: false,
      },
    ],
    updatedAtMs: Date.now(),
    ...overrides,
  };
}

function renderClassRoute(initialEntry = '/student/classes/cls-a') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/student/classes/:classId" element={<StudentClassDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function buildStudentHomeworkItem(
  overrides: {
    id: string;
    title?: string;
    materialTitle?: string;
    materialType?: HomeworkAssignment['materialType'];
    materialSkill?: HomeworkAssignment['materialSkill'];
    classId?: string;
    tags?: string[];
    createdAt?: number;
    dueDate?: number;
    status?: StudentHomeworkItem['status'];
    homeworkStatus?: HomeworkAssignment['status'];
    archived?: boolean;
    isExempted?: boolean;
    isOverdue?: boolean;
    canSubmit?: boolean;
    canViewFeedback?: boolean;
    latestSubmission?: Partial<HomeworkSubmission> | null;
  },
): StudentHomeworkItem {
  const now = Date.now();
  const createdAt = overrides.createdAt ?? now - 86_400_000;
  const dueDate = overrides.dueDate ?? now + 3 * 86_400_000;
  const homework: HomeworkAssignment = {
    id: overrides.id,
    createdBy: 'teacher-1',
    createdAt,
    updatedAt: createdAt,
    materialId: `mat-${overrides.id}`,
    materialTitle: overrides.materialTitle ?? overrides.title ?? `Material ${overrides.id}`,
    materialType: overrides.materialType ?? 'reading-passage',
    materialSkill: overrides.materialSkill ?? 'reading',
    title: overrides.title ?? `Homework ${overrides.id}`,
    target: {
      type: 'class',
      classId: overrides.classId ?? 'cls-a',
      className: 'IELTS Foundation A',
    },
    scheduling: {
      availableFrom: createdAt,
      dueDate,
    },
    config: {
      timerMinutes: null,
      maxAttempts: 1,
      feedbackTiming: 'after_completion',
      lateSubmissionAllowed: false,
    },
    visibility: {
      showTimer: true,
      showAttempts: true,
      showDueDate: true,
      showQuestionCount: true,
      showDuration: true,
    },
    status: overrides.homeworkStatus ?? 'active',
    tags: overrides.tags ?? [],
    archived: overrides.archived ?? false,
    stats: {
      totalAssigned: 10,
      notStarted: 5,
      inProgress: 2,
      submitted: 2,
      graded: 1,
      lateCount: 0,
      averageScore: null,
      averageBandScore: null,
    },
  };

  const latestSubmission: HomeworkSubmission | null = overrides.latestSubmission
    ? ({
        id: `sub-${overrides.id}`,
        homeworkId: overrides.id,
        studentId: 'student-1',
        studentName: 'Minh Student',
        attemptNumber: 1,
        startedAt: createdAt + 1000,
        status: overrides.status === 'graded' ? 'graded' : 'submitted',
        isLate: false,
        ...overrides.latestSubmission,
      } as HomeworkSubmission)
    : null;

  return {
    homework,
    latestSubmission,
    allSubmissions: latestSubmission ? [latestSubmission] : [],
    bestSubmission: latestSubmission,
    attemptsUsed: latestSubmission ? 1 : 0,
    attemptsRemaining: latestSubmission ? 0 : 1,
    effectiveDueDate: dueDate,
    isExempted: overrides.isExempted ?? false,
    isOverdue: overrides.isOverdue ?? false,
    canSubmit: overrides.canSubmit ?? (overrides.status !== 'submitted' && overrides.status !== 'graded'),
    canViewFeedback: overrides.canViewFeedback ?? true,
    status: overrides.status ?? 'not_started',
  };
}

function buildEmptyHomeworkHookResult() {
  return {
    homeworkItems: [] as StudentHomeworkItem[],
    isLoading: false,
    error: null,
    refreshData: vi.fn(async () => undefined),
    notStarted: [] as StudentHomeworkItem[],
    inProgress: [] as StudentHomeworkItem[],
    completed: [] as StudentHomeworkItem[],
    overdue: [] as StudentHomeworkItem[],
  };
}

describe('StudentClassDetailPage (Slice 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsWorkerConfigured.mockReturnValue(true);
    mockSubscribeToActiveSessions.mockReturnValue(() => undefined);
    mockSubscribeToClass.mockImplementation(() => () => undefined);
    mockGetClass.mockResolvedValue(buildClassFixture());
    mockGetStudentMyAttendance.mockResolvedValue(buildAttendancePayload());
    mockUseResolvedStudentHomeworkList.mockReturnValue(buildEmptyHomeworkHookResult());
  });

  it('strips dead self-study UI and hides Schedule & Attendance tab when Worker is unconfigured', async () => {
    mockIsWorkerConfigured.mockReturnValue(false);
    renderClassRoute();

    expect(await screen.findByText('IELTS Foundation A')).toBeInTheDocument();
    expect(screen.getByText('Diagnostic Reading 1')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Self-Study/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Schedule & Attendance/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(mockGetStudentMyAttendance).not.toHaveBeenCalled();
  });

  it('renders cadence & Completed/Paused header pills, keyboard-navigable 2-tab bar, flat attendance card, and quiet read-only lesson notes (hidden on Off)', async () => {
    // Expired term on active stored status -> effective status Completed
    mockGetClass.mockResolvedValue(
      buildClassFixture({
        term: {
          startDate: '2025-01-01',
          endDate: '2025-03-01',
          endAtMs: Date.UTC(2025, 2, 1, 16, 59, 59, 999),
          plannedSessionCount: 20,
        },
      }),
    );

    renderClassRoute();

    expect(await screen.findByTestId('student-class-cadence-pill')).toHaveTextContent('Mon, Wed · 18:00–19:30');
    expect(screen.getByTestId('student-class-status-pill')).toHaveTextContent('Completed');
    expect(screen.queryByRole('tab', { name: /Self-Study/i })).not.toBeInTheDocument();

    const tablist = screen.getByRole('tablist', { name: 'Class sections' });
    expect(tablist).toHaveClass('student-scroll-fade');
    const assignmentsTab = screen.getByRole('tab', { name: /Assignments/i });
    const scheduleTab = screen.getByRole('tab', { name: 'Schedule & Attendance' });

    expect(assignmentsTab).toHaveAttribute('aria-selected', 'true');
    expect(scheduleTab).toHaveAttribute('aria-selected', 'false');

    // Keyboard arrow navigation activates Schedule & Attendance tab
    fireEvent.keyDown(tablist, { key: 'ArrowRight' });

    expect(scheduleTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByTestId('student-attendance-rate')).toHaveTextContent('90% (18/20)');
    expect(mockGetStudentMyAttendance).toHaveBeenCalledWith('cls-a');

    // Breakdown P/L/A/E counts
    const breakdown = screen.getByTestId('student-attendance-breakdown');
    expect(breakdown).toHaveTextContent('Present16');
    expect(breakdown).toHaveTextContent('Late2');
    expect(breakdown).toHaveTextContent('Absent2');
    expect(breakdown).toHaveTextContent('Excused1');

    // Flat hairline rows inside ONE editorial card (no nested .student-editorial-card)
    const attendanceCard = screen.getByTestId('student-class-attendance-card');
    expect(attendanceCard.querySelectorAll('.student-editorial-card')).toHaveLength(0);

    // All required status & exception pills
    expect(screen.getByTestId('student-attendance-row-occ-present')).toHaveTextContent('Present');
    expect(screen.getByTestId('student-attendance-row-occ-late')).toHaveTextContent('Make-up');
    expect(screen.getByTestId('student-attendance-row-occ-late')).toHaveTextContent('Late');
    expect(screen.getByTestId('student-attendance-row-occ-absent')).toHaveTextContent('Extra');
    expect(screen.getByTestId('student-attendance-row-occ-absent')).toHaveTextContent('Absent');
    expect(screen.getByTestId('student-attendance-row-occ-moved')).toHaveTextContent('Moved');
    expect(screen.getByTestId('student-attendance-row-occ-moved')).toHaveTextContent('Moved from 11 May');
    expect(screen.getByTestId('student-attendance-row-occ-moved')).toHaveTextContent('Excused');
    expect(screen.getByTestId('student-attendance-row-occ-off')).toHaveTextContent('Off');
    expect(screen.getByTestId('student-attendance-row-occ-off')).toHaveTextContent('National holiday');

    // Quiet read-only lesson note renders on active session, hidden on Off session
    expect(screen.getByTestId('student-session-lesson-note-occ-present')).toHaveTextContent(
      'Unit 3 reading passages & homework review',
    );
    expect(screen.queryByTestId('student-session-lesson-note-occ-off')).not.toBeInTheDocument();
    expect(screen.queryByText('SHOULD NEVER RENDER ON OFF SESSION')).not.toBeInTheDocument();
  });

  it('shows calm Paused pill and paused notice without calling Worker when class is paused', async () => {
    mockGetClass.mockResolvedValue(buildClassFixture({ status: 'paused' }));
    renderClassRoute('/student/classes/cls-a?tab=schedule');

    expect(await screen.findByTestId('student-class-status-pill')).toHaveTextContent('Paused');
    expect(screen.getByTestId('student-class-paused-schedule')).toBeInTheDocument();
    expect(mockGetStudentMyAttendance).not.toHaveBeenCalled();
  });

  it('shows calm pending approval message without making failing Worker calls', async () => {
    mockGetClass.mockResolvedValue(
      buildClassFixture({
        students: {
          'student-1': {
            id: 'student-1',
            uid: 'student-1',
            name: 'Minh Student',
            status: 'pending_approval',
            joinedAt: Date.now(),
            lastActiveAt: Date.now(),
            isOnline: false,
            assignments: {},
          },
        },
      }),
    );

    renderClassRoute('/student/classes/cls-a?tab=schedule');

    expect(await screen.findByTestId('student-class-pending-approval')).toHaveTextContent(
      /Enrollment pending approval/i,
    );
    expect(mockGetStudentMyAttendance).not.toHaveBeenCalled();
  });

  it('clears private attendance fail-closed on 403 response', async () => {
    renderClassRoute('/student/classes/cls-a?tab=schedule');

    expect(await screen.findByTestId('student-attendance-rate')).toHaveTextContent('90% (18/20)');
    expect(screen.getByTestId('student-session-lesson-note-occ-present')).toBeInTheDocument();

    mockGetStudentMyAttendance.mockRejectedValueOnce(
      new ClassScheduleWorkerError({
        message: 'Forbidden',
        status: 403,
        code: 'FORBIDDEN',
      }),
    );

    fireEvent.click(screen.getByRole('tab', { name: /Assignments/i }));
    fireEvent.click(screen.getByRole('tab', { name: 'Schedule & Attendance' }));

    expect(await screen.findByTestId('student-class-attendance-error')).toHaveTextContent(
      /no longer have access/i,
    );
    expect(screen.queryByTestId('student-attendance-rate')).not.toBeInTheDocument();
    expect(screen.queryByText('Unit 3 reading passages & homework review')).not.toBeInTheDocument();
  });

  it('clears private attendance fail-closed immediately when switching classId', async () => {
    let resolveClassBAttendance: ((val: StudentMyAttendancePayload) => void) | null = null;
    mockGetClass.mockImplementation(async (id: string) => (
      id === 'cls-b'
        ? buildClassFixture({ id: 'cls-b', classCode: 'IELTS-B', name: 'IELTS Advanced B' })
        : buildClassFixture({ id: 'cls-a', classCode: 'IELTS-A', name: 'IELTS Foundation A' })
    ));

    mockGetStudentMyAttendance.mockImplementation((id: string) => {
      if (id === 'cls-a') {
        return Promise.resolve(buildAttendancePayload({ classId: 'cls-a' }));
      }
      return new Promise<StudentMyAttendancePayload>((resolve) => {
        resolveClassBAttendance = resolve;
      });
    });

    const ClassSwitchHarness = () => {
      const navigate = useNavigate();
      return (
        <>
          <button
            type="button"
            data-testid="switch-to-class-b"
            onClick={() => navigate('/student/classes/cls-b?tab=schedule')}
          >
            Switch to Class B
          </button>
          <Routes>
            <Route path="/student/classes/:classId" element={<StudentClassDetailPage />} />
          </Routes>
        </>
      );
    };

    render(
      <MemoryRouter initialEntries={['/student/classes/cls-a?tab=schedule']}>
        <ClassSwitchHarness />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('student-attendance-rate')).toHaveTextContent('90% (18/20)');
    expect(screen.getByText('Unit 3 reading passages & homework review')).toBeInTheDocument();

    // Navigate to cls-b where attendance fetch is still pending
    fireEvent.click(screen.getByTestId('switch-to-class-b'));

    await waitFor(() => {
      expect(screen.getByText('IELTS Advanced B')).toBeInTheDocument();
    });

    // Stale cls-a attendance and lesson notes must be immediately cleared before cls-b resolves
    expect(screen.queryByTestId('student-attendance-rate')).not.toBeInTheDocument();
    expect(screen.queryByText('Unit 3 reading passages & homework review')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(resolveClassBAttendance).toBeTypeOf('function');
    });

    // Resolving cls-b populates cls-b attendance cleanly
    resolveClassBAttendance!(
      buildAttendancePayload({
        classId: 'cls-b',
        summary: {
          present: 4,
          late: 0,
          absent: 0,
          excused: 0,
          attendedTotal: 4,
          countedTotal: 4,
          totalMarked: 4,
          rate: 1,
          ratePercent: 100,
          rateLabel: '100% (4/4)',
        },
        sessions: [],
        lessonNotes: {},
      }),
    );

    expect(await screen.findByTestId('student-attendance-rate')).toHaveTextContent('100% (4/4)');
  });
});

describe('StudentClassDetailPage (Phase 4 Slice P4-C — H4 S2 Horizontal Lesson Switcher)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsWorkerConfigured.mockReturnValue(true);
    mockSubscribeToActiveSessions.mockReturnValue(() => undefined);
    mockSubscribeToClass.mockImplementation(() => () => undefined);
    mockGetClass.mockResolvedValue(buildClassFixture());
    mockGetStudentMyAttendance.mockResolvedValue(buildAttendancePayload());
    mockUseResolvedStudentHomeworkList.mockReturnValue(buildEmptyHomeworkHookResult());
  });

  it('renders S2 Horizontal Lesson Switcher with Lesson 1, Extra, General pills, hides Off notes, switches lessons, and navigates to STUDENT_HOMEWORK_DETAIL with returnContext', async () => {
    const hwLesson1 = buildStudentHomeworkItem({
      id: 'hw-l1',
      title: 'Passage 1: Urban Wetlands',
      materialType: 'reading-passage',
      materialSkill: 'reading',
      tags: ['lesson:occ-present', 'lesson-date:2026-05-04'],
      createdAt: Date.UTC(2026, 4, 4, 13, 0),
      dueDate: Date.UTC(2026, 4, 6, 16, 59),
      status: 'not_started',
    });
    const hwExtra = buildStudentHomeworkItem({
      id: 'hw-extra',
      title: 'Listening Section 3 Drill',
      materialType: 'test',
      materialSkill: 'listening',
      tags: ['lesson:occ-absent', 'lesson-date:2026-05-08'],
      createdAt: Date.UTC(2026, 4, 8, 13, 0),
      dueDate: Date.UTC(2026, 4, 10, 16, 59),
      status: 'graded',
      canSubmit: false,
      canViewFeedback: true,
      latestSubmission: {
        status: 'graded',
        percentage: 88,
      },
    });
    const hwGeneral = buildStudentHomeworkItem({
      id: 'hw-general',
      title: 'Holiday Vocabulary Pack',
      materialType: 'quiz',
      materialSkill: 'writing',
      tags: [],
      createdAt: Date.UTC(2026, 1, 1, 10, 0),
      dueDate: Date.UTC(2026, 5, 1, 16, 59),
      status: 'in_progress',
    });
    const hwOtherClass = buildStudentHomeworkItem({
      id: 'hw-other-class',
      title: 'SHOULD NOT SHOW IN CLS-A',
      classId: 'cls-b',
      tags: ['lesson:occ-present'],
    });
    const hwExempted = buildStudentHomeworkItem({
      id: 'hw-exempted',
      title: 'EXEMPTED HOMEWORK',
      isExempted: true,
      tags: ['lesson:occ-present'],
    });

    mockUseResolvedStudentHomeworkList.mockReturnValue({
      ...buildEmptyHomeworkHookResult(),
      homeworkItems: [hwLesson1, hwExtra, hwGeneral, hwOtherClass, hwExempted],
    });

    renderClassRoute();

    // Tab count reflects RTDB assignments (1) + filtered class homework (3) = 4
    expect(await screen.findByRole('tab', { name: /Assignments \(4\)/i })).toBeInTheDocument();
    expect(mockGetStudentMyAttendance).toHaveBeenCalledWith('cls-a');

    // Lesson strip renders Lesson 1, Extra, General pills — and NEVER Off session or its note
    const strip = await screen.findByTestId('student-lesson-strip');
    expect(strip).toHaveAttribute('role', 'group');

    const lesson1Pill = await screen.findByTestId('student-lesson-pill-occ-present');
    const extraPill = screen.getByTestId('student-lesson-pill-occ-absent');
    const generalPill = screen.getByTestId('student-lesson-pill-general');

    expect(lesson1Pill).toHaveTextContent('Lesson 1');
    expect(lesson1Pill).toHaveTextContent('1 due');
    expect(extraPill).toHaveTextContent(/Extra ·/i);
    expect(extraPill).toHaveTextContent('✓ Done');
    expect(generalPill).toHaveTextContent('General');
    expect(generalPill).toHaveTextContent('1 due');

    expect(screen.queryByTestId('student-lesson-pill-occ-off')).not.toBeInTheDocument();
    expect(screen.queryByText('SHOULD NEVER RENDER ON OFF SESSION')).not.toBeInTheDocument();
    expect(screen.queryByText('SHOULD NOT SHOW IN CLS-A')).not.toBeInTheDocument();
    expect(screen.queryByText('EXEMPTED HOMEWORK')).not.toBeInTheDocument();

    // Workspace is ONE editorial card with zero nested .student-editorial-card
    const workspace = screen.getByTestId('student-lesson-workspace');
    expect(workspace.querySelectorAll('.student-editorial-card')).toHaveLength(0);

    // Click Lesson 1 pill -> shows Lesson 1 topic note + Start CTA
    fireEvent.click(lesson1Pill);
    expect(lesson1Pill).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('student-lesson-homework-note')).toHaveTextContent(
      'Unit 3 reading passages & homework review',
    );
    const lesson1Row = screen.getByTestId('student-lesson-hw-row-hw-l1');
    expect(lesson1Row).toHaveTextContent('Passage 1: Urban Wetlands');
    expect(lesson1Row).toHaveTextContent('Reading');
    const startBtn = lesson1Row.querySelector('button');
    expect(startBtn).toHaveTextContent('Start');

    fireEvent.click(startBtn!);
    expect(mockNavigateTo).toHaveBeenCalledWith(
      'STUDENT_HOMEWORK_DETAIL',
      { homeworkId: 'hw-l1' },
      expect.objectContaining({
        reason: 'student_class_lesson_homework_opened',
        state: {
          fullDetail: true,
          returnContext: {
            route: 'STUDENT_CLASS_DETAIL',
            params: { classId: 'cls-a' },
            originLabel: 'IELTS Foundation A',
          },
        },
      }),
    );

    // Switch to Extra lesson -> shows graded score + Review CTA
    fireEvent.click(extraPill);
    expect(extraPill).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('student-lesson-homework-note')).not.toBeInTheDocument();
    const extraRow = screen.getByTestId('student-lesson-hw-row-hw-extra');
    expect(extraRow).toHaveTextContent('Listening Section 3 Drill');
    expect(extraRow).toHaveTextContent('Listening');
    expect(extraRow).toHaveTextContent('Graded · 88%');
    const reviewBtn = extraRow.querySelector('button');
    expect(reviewBtn).toHaveTextContent('Review');

    fireEvent.click(reviewBtn!);
    expect(mockNavigateTo).toHaveBeenLastCalledWith(
      'STUDENT_HOMEWORK_DETAIL',
      { homeworkId: 'hw-extra' },
      expect.objectContaining({
        reason: 'student_class_lesson_homework_opened',
        state: {
          fullDetail: true,
          returnContext: {
            route: 'STUDENT_CLASS_DETAIL',
            params: { classId: 'cls-a' },
            originLabel: 'IELTS Foundation A',
          },
        },
      }),
    );

    // Switch to General -> shows unlinked homework with Continue CTA
    fireEvent.click(generalPill);
    const generalRow = screen.getByTestId('student-lesson-hw-row-hw-general');
    expect(generalRow).toHaveTextContent('Holiday Vocabulary Pack');
    expect(generalRow.querySelector('button')).toHaveTextContent('Continue');

    // RTDB assignment section also remains rendered beneath with section headings
    expect(screen.getByText('Homework by Lesson')).toBeInTheDocument();
    expect(screen.getByText('Class Tests & Materials')).toBeInTheDocument();
    expect(screen.getByText('Diagnostic Reading 1')).toBeInTheDocument();
  });

  it('respects canViewFeedback: false and never leaks locked scores or percentages', async () => {
    const lockedGradedHw = buildStudentHomeworkItem({
      id: 'hw-locked',
      title: 'Locked Essay Task',
      materialType: 'test',
      materialSkill: 'writing',
      tags: ['lesson:occ-present', 'lesson-date:2026-05-04'],
      createdAt: Date.UTC(2026, 4, 4, 13, 0),
      status: 'graded',
      canSubmit: false,
      canViewFeedback: false,
      latestSubmission: {
        status: 'graded',
        percentage: 92,
        bandScore: 8.5,
      },
    });

    mockUseResolvedStudentHomeworkList.mockReturnValue({
      ...buildEmptyHomeworkHookResult(),
      homeworkItems: [lockedGradedHw],
    });

    renderClassRoute();

    const lesson1Pill = await screen.findByTestId('student-lesson-pill-occ-present');
    fireEvent.click(lesson1Pill);

    const row = screen.getByTestId('student-lesson-hw-row-hw-locked');
    expect(row).toHaveTextContent('Locked Essay Task');
    expect(row).toHaveTextContent('Graded · Awaiting release');
    expect(row).not.toHaveTextContent('92%');
    expect(row).not.toHaveTextContent('8.5');
    expect(row.querySelector('button')).toHaveTextContent('Review');
  });

  it('falls back gracefully to date groups when Worker is unconfigured without calling Worker or rendering a tablist', async () => {
    mockIsWorkerConfigured.mockReturnValue(false);

    const hwDateA = buildStudentHomeworkItem({
      id: 'hw-date-a',
      title: 'Reading Passage Alpha',
      createdAt: Date.UTC(2026, 4, 4, 12, 0),
      dueDate: Date.UTC(2026, 4, 10, 16, 59),
      status: 'not_started',
    });
    const hwDateB = buildStudentHomeworkItem({
      id: 'hw-date-b',
      title: 'Reading Passage Beta',
      createdAt: Date.UTC(2026, 4, 8, 12, 0),
      dueDate: Date.UTC(2026, 4, 12, 16, 59),
      status: 'not_started',
    });

    mockUseResolvedStudentHomeworkList.mockReturnValue({
      ...buildEmptyHomeworkHookResult(),
      homeworkItems: [hwDateA, hwDateB],
    });

    renderClassRoute();

    expect(await screen.findByTestId('student-lesson-strip')).toBeInTheDocument();
    expect(screen.getByTestId('student-lesson-pill-date:2026-05-08')).toBeInTheDocument();
    expect(screen.getByTestId('student-lesson-pill-date:2026-05-04')).toBeInTheDocument();
    expect(screen.getByTestId('student-lesson-hw-row-hw-date-b')).toHaveTextContent(
      'Reading Passage Beta',
    );
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(mockGetStudentMyAttendance).not.toHaveBeenCalled();
  });

  it('fails closed and renders no homework lessons when student enrollment is pending_approval', async () => {
    mockGetClass.mockResolvedValue(
      buildClassFixture({
        students: {
          'student-1': {
            id: 'student-1',
            uid: 'student-1',
            name: 'Minh Student',
            status: 'pending_approval',
            joinedAt: Date.now(),
            lastActiveAt: Date.now(),
            isOnline: false,
            assignments: {},
          },
        },
      }),
    );

    mockUseResolvedStudentHomeworkList.mockReturnValue({
      ...buildEmptyHomeworkHookResult(),
      homeworkItems: [
        buildStudentHomeworkItem({
          id: 'hw-secret',
          title: 'Private Class Homework',
          tags: ['lesson:occ-present'],
        }),
      ],
    });

    renderClassRoute();

    expect(await screen.findByText('IELTS Foundation A')).toBeInTheDocument();
    expect(screen.queryByTestId('student-lesson-homework-section')).not.toBeInTheDocument();
    expect(screen.queryByTestId('student-lesson-strip')).not.toBeInTheDocument();
    expect(screen.queryByText('Private Class Homework')).not.toBeInTheDocument();
    expect(mockGetStudentMyAttendance).not.toHaveBeenCalled();
  });

  it('fails closed and hides homework lessons when class status is paused (including live transition)', async () => {
    let subscriptionCallback: ((data: ReturnType<typeof buildClassFixture>) => void) | null = null;
    mockSubscribeToClass.mockImplementation((_id: string, cb: (data: ReturnType<typeof buildClassFixture>) => void) => {
      subscriptionCallback = cb;
      return () => undefined;
    });

    mockUseResolvedStudentHomeworkList.mockReturnValue({
      ...buildEmptyHomeworkHookResult(),
      homeworkItems: [
        buildStudentHomeworkItem({
          id: 'hw-active-then-paused',
          title: 'Active Lesson Homework',
          tags: ['lesson:occ-present', 'lesson-date:2026-05-04'],
        }),
      ],
    });

    renderClassRoute();

    expect(await screen.findByTestId('student-lesson-homework-section')).toBeInTheDocument();
    expect(screen.getByText('Active Lesson Homework')).toBeInTheDocument();

    // Live class status transitions to paused -> fail-closed clears homework immediately
    expect(subscriptionCallback).toBeTypeOf('function');
    act(() => {
      subscriptionCallback!(buildClassFixture({ status: 'paused' }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('student-class-status-pill')).toHaveTextContent('Paused');
    });
    expect(screen.queryByTestId('student-lesson-homework-section')).not.toBeInTheDocument();
    expect(screen.queryByTestId('student-lesson-strip')).not.toBeInTheDocument();
    expect(screen.queryByText('Active Lesson Homework')).not.toBeInTheDocument();
  });
});
