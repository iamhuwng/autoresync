import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TeacherClassDetailPage from './TeacherClassDetailPage';
import { createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';

const mockGetClass = vi.fn();
const mockSubscribeToClass = vi.fn();

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'teacher-1' },
    profile: { role: 'teacher', displayName: 'Teacher One' },
    loading: false,
  }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

vi.mock('../hooks/useHomeworkList', () => ({
  useHomeworkList: () => ({
    filteredHomework: [],
    loading: false,
    error: null,
    refetch: vi.fn(),
    statusCounts: { active: 0, closed: 0, archived: 0, total: 0 },
  }),
}));

vi.mock('../core/platform/hooks/useClipboard', () => ({
  useClipboard: () => ({ writeText: vi.fn() }),
}));

vi.mock('../services/classManager', () => ({
  classManager: {
    getClass: (...args: unknown[]) => mockGetClass(...args),
    subscribeToClass: (...args: unknown[]) => mockSubscribeToClass(...args),
  },
  approveClassStudent: vi.fn(),
  rejectClassStudent: vi.fn(),
  removeStudentFromClass: vi.fn(),
}));

vi.mock('../services/enrollmentManager', () => ({
  getLinkedCourses: vi.fn().mockResolvedValue([]),
  unlinkCourseFromClass: vi.fn(),
  syncCourseWithOriginal: vi.fn(),
}));

vi.mock('../services/courseManager', () => ({
  getCourse: vi.fn(),
}));

vi.mock('../services/userService', () => ({
  getUserById: vi.fn().mockResolvedValue(null),
}));

vi.mock('../services/courseSyncService', () => ({
  detectSyncUpdates: vi.fn().mockReturnValue({ hasUpdates: false }),
  applySyncMaterials: vi.fn(),
  applySyncNewModule: vi.fn(),
}));

vi.mock('../services/teacherSchedule.service', () => ({
  isTeacherScheduleWorkerConfigured: () => false,
}));

vi.mock('../services/classScheduleAttendance.service', () => ({
  createOperationId: () => 'op-1',
  getClassAttendance: vi.fn(),
  isClassScheduleWorkerError: () => false,
  runClassLifecycle: vi.fn(),
}));

vi.mock('../components/course/LinkCourseModal', () => ({
  LinkCourseModal: () => null,
}));
vi.mock('../components/course/ExtendCourseModal', () => ({
  ExtendCourseModal: () => null,
}));
vi.mock('../components/course/CourseCreateModal', () => ({
  CourseCreateModal: () => null,
}));
vi.mock('../components/homework', () => ({
  HomeworkAssignmentFlow: () => null,
}));
vi.mock('./teacher-classes/ExtendClassTermDialog', () => ({
  ExtendClassTermDialog: () => null,
}));
vi.mock('./teacher-classes/ReuseClassDialog', () => ({
  ReuseClassDialog: () => null,
}));
vi.mock('./teacher-classes/ClassRosterTab', () => ({
  ClassRosterTab: () => <div data-testid="class-roster-tab">Roster Tab</div>,
}));
vi.mock('./teacher-classes/ClassCoursesTab', () => ({
  ClassCoursesTab: () => <div data-testid="class-courses-tab">Courses Tab</div>,
}));
vi.mock('./teacher-classes/ClassHomeworkTab', () => ({
  ClassHomeworkTab: () => <div data-testid="class-homework-tab">Homework Tab</div>,
}));
vi.mock('./teacher-classes/ClassTestsTab', () => ({
  ClassTestsTab: () => <div data-testid="class-tests-tab">Tests Tab</div>,
}));
vi.mock('./teacher-classes/ClassSettingsTab', () => ({
  ClassSettingsTab: () => <div data-testid="class-settings-tab">Settings Tab</div>,
}));
vi.mock('./teacher-classes/ClassScheduleAttendanceTab', () => ({
  ClassScheduleAttendanceTab: ({
    view,
    selectedOccurrenceId,
  }: {
    view: string;
    selectedOccurrenceId: string | null;
  }) => (
    <div data-testid="class-schedule-tab">
      <span data-testid="schedule-view">{view}</span>
      <span data-testid="schedule-occurrence">{selectedOccurrenceId ?? 'none'}</span>
    </div>
  ),
}));

vi.mock('../components/teacher-ui', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('../components/teacher-ui');
  return {
    ...actual,
    RecordDetailLayout: ({
      backLabel,
      onBack,
      tabs,
      children,
    }: {
      backLabel?: string;
      onBack?: () => void;
      tabs?: React.ReactNode;
      children?: React.ReactNode;
    }) => (
      <div data-testid="record-detail-layout">
        {onBack && (
          <button type="button" onClick={onBack}>
            {backLabel || 'Back'}
          </button>
        )}
        {tabs}
        {children}
      </div>
    ),
    TeacherConfirmDialog: () => null,
    toast: {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
    },
  };
});

function LocationProbe() {
  const location = useLocation();
  const origin = readTeacherOriginState(location.state);
  return (
    <div data-testid="location-probe">
      <span data-testid="loc-path">{location.pathname}</span>
      <span data-testid="loc-search">{location.search}</span>
      <span data-testid="loc-origin">{origin?.originRoute ?? 'none'}</span>
      <span data-testid="loc-origin-label">{origin?.originLabel ?? ''}</span>
    </div>
  );
}

const SAMPLE_CLASS = {
  id: 'cls-1',
  name: 'IELTS Evening A',
  classCode: 'ABC123',
  createdBy: 'teacher-1',
  status: 'active',
  createdAt: Date.UTC(2026, 9, 1),
  students: {},
  assignments: {},
};

describe('TeacherClassDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetClass.mockResolvedValue(SAMPLE_CLASS);
    mockSubscribeToClass.mockImplementation((_id: string, cb: (data: typeof SAMPLE_CLASS) => void) => {
      cb(SAMPLE_CLASS);
      return vi.fn();
    });
  });

  it('preserves location.state.teacherOrigin across tab switches and returns to Search with origin intact', async () => {
    const initialOrigin = createTeacherOriginState({
      originRoute: 'TEACHER_SEARCH',
      originLabel: 'Search',
    });

    render(
      <MemoryRouter initialEntries={[{ pathname: '/teacher/classes/cls-1', state: initialOrigin }]}>
        <Routes>
          <Route
            path="/teacher/classes/:classId"
            element={
              <>
                <TeacherClassDetailPage />
                <LocationProbe />
              </>
            }
          />
          <Route path="/teacher/search" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('class-roster-tab')).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: 'Back to Search' })).toBeInTheDocument();

    // Switch Students -> Schedule -> Students
    fireEvent.click(screen.getByRole('tab', { name: /Schedule/i }));
    expect(screen.getByTestId('loc-search')).toHaveTextContent('?tab=schedule&view=roll-call');
    expect(screen.getByRole('button', { name: 'Back to Search' })).toBeInTheDocument();
    expect(screen.getByTestId('loc-origin')).toHaveTextContent('TEACHER_SEARCH');

    fireEvent.click(screen.getByRole('tab', { name: /Roster/i }));
    expect(screen.getByTestId('loc-search')).toHaveTextContent('');
    expect(screen.getByRole('button', { name: 'Back to Search' })).toBeInTheDocument();
    expect(screen.getByTestId('loc-origin')).toHaveTextContent('TEACHER_SEARCH');

    // Back returns to TEACHER_SEARCH with teacherOrigin state preserved
    fireEvent.click(screen.getByRole('button', { name: 'Back to Search' }));
    expect(screen.getByTestId('loc-path')).toHaveTextContent('/teacher/search');
    expect(screen.getByTestId('loc-origin')).toHaveTextContent('TEACHER_SEARCH');
    expect(screen.getByTestId('loc-origin-label')).toHaveTextContent('Search');
  });

  it('initializes directly on Schedule timetable view and occurrence from URL deep-link', async () => {
    render(
      <MemoryRouter initialEntries={['/teacher/classes/cls-1?tab=schedule&view=timetable&occurrence=occ-9']}>
        <Routes>
          <Route path="/teacher/classes/:classId" element={<TeacherClassDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('class-schedule-tab')).toBeInTheDocument();
    });

    expect(screen.getByTestId('schedule-view')).toHaveTextContent('timetable');
    expect(screen.getByTestId('schedule-occurrence')).toHaveTextContent('occ-9');
  });
});
