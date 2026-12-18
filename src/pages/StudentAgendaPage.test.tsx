import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import StudentAgendaPage from './StudentAgendaPage';
import { HomeAgendaModule } from '../components/student/home/HomeAgendaModule';
import {
  useStudentAgenda,
  type StudentAssignedScheduleOccurrence,
} from '../hooks/useStudentAgenda';
import { buildRoute } from '../constants/routes';
import { getVietnamTodayDateKey, vietnamDateTimeToUtcMs } from '../services/studentAgenda.service';

const mockTrackAction = vi.fn();
const mockFetchAssignedSchedule = vi.fn();
const mockSaveAssignedReminder = vi.fn();
const mockCheckAgendaCapability = vi.fn();
const mockFetchAgenda = vi.fn();
let mockIsMobile = false;

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'student-1', displayName: 'Student One' } }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../core/platform', () => ({
  useScreenSize: () => ({ isMobile: mockIsMobile }),
}));

vi.mock('../context/StudentShellDataContext', () => ({
  useResolvedStudentShellData: () => ({
    sortedAssignments: [],
    isHomeworkLoading: false,
    homeworkError: null,
    refreshHomeworkData: vi.fn(),
  }),
}));

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => (
    <div className="student-view-root student-workspace-shell">{children}</div>
  ),
}));

vi.mock('../services/teacherSchedule.service', () => ({
  fetchAssignedSchedule: (...args: unknown[]) => mockFetchAssignedSchedule(...args),
  saveAssignedReminder: (...args: unknown[]) => mockSaveAssignedReminder(...args),
}));

vi.mock('../services/studentAgenda.service', async () => {
  const actual = await vi.importActual<typeof import('../services/studentAgenda.service')>(
    '../services/studentAgenda.service',
  );
  return {
    ...actual,
    checkAgendaCapability: (...args: unknown[]) => mockCheckAgendaCapability(...args),
    fetchAgenda: (...args: unknown[]) => mockFetchAgenda(...args),
  };
});

function buildAssignedOccurrence(
  overrides: Partial<StudentAssignedScheduleOccurrence> = {},
): StudentAssignedScheduleOccurrence {
  const todayKey = getVietnamTodayDateKey();
  const startMinute = 18 * 60;
  const durationMinutes = 90;
  const startAtMs = vietnamDateTimeToUtcMs(todayKey, startMinute);
  return {
    occurrenceId: 'evt-class__today',
    eventId: 'evt-class',
    teacherId: 'teacher-1',
    teacherName: 'Ms. Lan',
    title: 'IELTS Speaking',
    localDate: todayKey,
    startMinute,
    durationMinutes,
    startAtMs,
    endAtMs: startAtMs + durationMinutes * 60_000,
    audienceLabel: 'IELTS 6.5 Evening',
    reminderLeadMinutes: 15,
    canceled: false,
    target: { kind: 'class', id: 'cls-ielts-65', label: 'IELTS 6.5 Evening' },
    classSchedule: {
      classId: 'cls-ielts-65',
      slotId: 'slot-1',
      occurrenceKind: 'regular',
      location: 'Room 204',
      meetingUrl: 'https://meet.example.com/ielts-65',
    },
    ...overrides,
  };
}

describe('Student Agenda & HomeAgendaModule (Slice 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsMobile = false;
    mockCheckAgendaCapability.mockResolvedValue({
      agendaAvailable: false,
      remindersEnabled: false,
    });
    mockFetchAgenda.mockResolvedValue({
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
      version: 1,
      updatedAtMs: Date.now(),
      assignedOccurrences: [],
    });
  });

  it('useStudentAgenda filters out canceled day_off occurrences so they never appear or create ghost conflicts', async () => {
    const todayKey = getVietnamTodayDateKey();
    const startAtMs = vietnamDateTimeToUtcMs(todayKey, 18 * 60);
    mockCheckAgendaCapability.mockResolvedValue({
      agendaAvailable: true,
      remindersEnabled: true,
    });
    mockFetchAgenda.mockResolvedValue({
      studentId: 'student-1',
      events: [],
      occurrences: [
        {
          occurrenceId: 'personal-1',
          eventId: 'pe-1',
          studentId: 'student-1',
          occurrenceIndex: 0,
          title: 'Vocab review',
          eventType: 'study',
          timeZone: 'Asia/Ho_Chi_Minh',
          localDate: todayKey,
          startMinute: 18 * 60,
          durationMinutes: 60,
          startAtMs,
          endAtMs: startAtMs + 60 * 60_000,
          status: 'planned',
          reminderLeadMinutes: 15,
          canceled: true,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        },
      ],
      obligationReminders: [],
      reminderPreferences: {
        enabled: true,
        personalEventLeadMinutes: 15,
        academicObligationLeadMinutes: 60,
        updatedAtMs: 0,
      },
      version: 1,
      updatedAtMs: Date.now(),
      assignedOccurrences: [],
    });

    mockFetchAssignedSchedule.mockResolvedValue({
      studentId: 'student-1',
      updatedAtMs: Date.now(),
      occurrences: [
        buildAssignedOccurrence({
          occurrenceId: 'occ-active',
          title: 'Active Class',
          canceled: false,
        }),
        buildAssignedOccurrence({
          occurrenceId: 'occ-day-off',
          title: 'Day Off Ghost',
          canceled: true,
          exceptionKind: 'off',
        }),
      ],
    });

    const { result } = renderHook(() => useStudentAgenda('student-1'));

    await waitFor(() => {
      expect(result.current.agenda.assignedOccurrences).toHaveLength(1);
    });

    expect(result.current.agenda.assignedOccurrences[0].occurrenceId).toBe('occ-active');
    // Canceled personal occurrence must NOT trigger a ghost conflict label
    expect(result.current.agenda.assignedOccurrences[0].conflictTeacherName).toBeUndefined();
  });

  it('HomeAgendaModule filters canceled occurrences and renders Warm Ambient Make-up/Extra/Moved pills', () => {
    const makeup = buildAssignedOccurrence({
      occurrenceId: 'occ-makeup',
      title: 'IELTS Writing',
      startMinute: 16 * 60,
      startAtMs: vietnamDateTimeToUtcMs(getVietnamTodayDateKey(), 16 * 60),
      endAtMs: vietnamDateTimeToUtcMs(getVietnamTodayDateKey(), 17 * 60),
      durationMinutes: 60,
      classSchedule: { classId: 'cls-1', occurrenceKind: 'makeup' },
    });
    const extra = buildAssignedOccurrence({
      occurrenceId: 'occ-extra',
      title: 'Speaking Drill',
      startMinute: 18 * 60,
      startAtMs: vietnamDateTimeToUtcMs(getVietnamTodayDateKey(), 18 * 60),
      endAtMs: vietnamDateTimeToUtcMs(getVietnamTodayDateKey(), 19 * 60),
      durationMinutes: 60,
      classSchedule: { classId: 'cls-1', occurrenceKind: 'extra' },
    });
    const moved = buildAssignedOccurrence({
      occurrenceId: 'occ-moved',
      title: 'Grammar Lab',
      startMinute: 19 * 60 + 30,
      startAtMs: vietnamDateTimeToUtcMs(getVietnamTodayDateKey(), 19 * 60 + 30),
      endAtMs: vietnamDateTimeToUtcMs(getVietnamTodayDateKey(), 20 * 60 + 30),
      durationMinutes: 60,
      exceptionKind: 'moved',
      originalDate: '2026-05-10',
    });
    const canceledOff = buildAssignedOccurrence({
      occurrenceId: 'occ-canceled-off',
      title: 'Canceled Holiday Session',
      canceled: true,
      exceptionKind: 'off',
    });

    render(
      <div className="student-view-root student-workspace-shell">
        <HomeAgendaModule
          isMobile={false}
          isLoading={false}
          error={null}
          markers={[]}
          personalOccurrences={[]}
          assignedOccurrences={[makeup, extra, moved, canceledOff]}
          agendaAvailable={false}
          remindersEnabled={false}
          onRetry={vi.fn()}
          onOpenHomework={vi.fn()}
          onOpenFullAgenda={vi.fn()}
        />
      </div>,
    );

    expect(screen.getByTestId('home-agenda-assigned-occ-makeup')).toHaveTextContent('Make-up');
    expect(screen.getByTestId('home-agenda-assigned-occ-extra')).toHaveTextContent('Extra');
    expect(screen.getByTestId('home-agenda-assigned-occ-moved')).toHaveTextContent('Moved');
    expect(screen.getByTestId('home-agenda-assigned-occ-moved')).toHaveTextContent('Class session · Ms. Lan · Moved from 10 May');
    expect(screen.queryByTestId('home-agenda-assigned-occ-canceled-off')).not.toBeInTheDocument();
    expect(screen.queryByText('Canceled Holiday Session')).not.toBeInTheDocument();
  });

  it('StudentAgendaPage fixes contradictory copy, removes raw ▣, filters canceled day_off, shows pills, and opens desktop slide-over with buildRoute Open class →', async () => {
    const makeup = buildAssignedOccurrence({
      occurrenceId: 'occ-makeup-1',
      title: 'IELTS Listening Make-up',
      classSchedule: {
        classId: 'cls-ielts-65',
        occurrenceKind: 'makeup',
        location: 'Room 204',
        meetingUrl: 'https://meet.example.com/ielts-65',
      },
    });
    const canceledOff = buildAssignedOccurrence({
      occurrenceId: 'occ-off-1',
      title: 'Canceled Day Off',
      canceled: true,
      exceptionKind: 'off',
    });

    mockFetchAssignedSchedule.mockResolvedValue({
      studentId: 'student-1',
      updatedAtMs: Date.now(),
      occurrences: [makeup, canceledOff],
    });

    const LocationProbe = () => {
      const loc = useLocation();
      return (
        <div
          data-testid="agenda-location-probe"
          data-pathname={loc.pathname}
          data-state={JSON.stringify(loc.state)}
        />
      );
    };

    render(
      <MemoryRouter initialEntries={['/student/agenda']}>
        <StudentAgendaPage />
        <LocationProbe />
      </MemoryRouter>,
    );

    const assignedBlock = await screen.findByTestId('agenda-assigned-block-occ-makeup-1');
    expect(assignedBlock).toHaveTextContent('Make-up');
    expect(assignedBlock).toHaveTextContent('Class session · Ms. Lan');

    // Canceled occurrence never renders
    expect(screen.queryByTestId('agenda-assigned-block-occ-off-1')).not.toBeInTheDocument();
    expect(screen.queryByText('Canceled Day Off')).not.toBeInTheDocument();

    // Zero raw ▣ symbol and zero contradictory footnote copy
    expect(document.body.textContent).not.toContain('▣');
    expect(screen.queryByText(/Your classes, study blocks and other events are personal/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Class sessions and deadlines are read-only/i)).toBeInTheDocument();

    // Desktop click opens slide-over detail sheet with Open class → navigating via buildRoute
    fireEvent.click(assignedBlock);
    const sheet = await screen.findByTestId('assigned-event-detail-sheet');
    expect(sheet).toHaveClass('student-overlay-surface--slide-over');
    expect(sheet).toHaveTextContent('Make-up');
    expect(sheet).toHaveTextContent('Room 204');
    expect(sheet).toHaveTextContent('IELTS 6.5 Evening');

    const openClassLink = screen.getByTestId('agenda-assigned-open-class-link');
    expect(openClassLink).toHaveTextContent('Open class →');
    expect(openClassLink).toHaveAttribute(
      'href',
      buildRoute('STUDENT_CLASS_DETAIL', { classId: 'cls-ielts-65' }),
    );

    fireEvent.click(openClassLink);
    const probe = screen.getByTestId('agenda-location-probe');
    expect(probe).toHaveAttribute(
      'data-pathname',
      buildRoute('STUDENT_CLASS_DETAIL', { classId: 'cls-ielts-65' }),
    );
    expect(JSON.parse(probe.getAttribute('data-state') || 'null')).toEqual({
      returnContext: {
        route: 'STUDENT_AGENDA',
        originLabel: 'Agenda',
      },
    });
  });

  it('StudentAgendaPage mobile view removes raw ▣, uses accurate caption copy, and opens bottom-sheet', async () => {
    mockIsMobile = true;
    mockFetchAssignedSchedule.mockResolvedValue({
      studentId: 'student-1',
      updatedAtMs: Date.now(),
      occurrences: [
        buildAssignedOccurrence({
          occurrenceId: 'occ-moved-1',
          title: 'Grammar Workshop',
          exceptionKind: 'moved',
          originalDate: '2026-05-09',
        }),
      ],
    });

    render(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );

    const card = await screen.findByTestId('agenda-assigned-card-occ-moved-1');
    expect(card).toHaveTextContent('Moved');
    expect(card).toHaveTextContent('Moved from 9 May');
    expect(document.body.textContent).not.toContain('▣');
    expect(screen.getByText('Classes and deadlines are view-only')).toBeInTheDocument();

    fireEvent.click(card);
    const sheet = await screen.findByTestId('assigned-event-detail-sheet');
    expect(sheet).toHaveClass('student-overlay-surface--bottom-sheet');
    expect(screen.getByTestId('agenda-assigned-open-class-link')).toHaveAttribute(
      'href',
      buildRoute('STUDENT_CLASS_DETAIL', { classId: 'cls-ielts-65' }),
    );
  });
});
