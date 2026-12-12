import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StudentAgendaPage from './StudentAgendaPage';
import {
  AgendaApiError,
  buildVietnamWeekDays,
  getVietnamTodayDateKey,
  vietnamDateTimeToUtcMs,
  type PersonalAgendaEvent,
  type PersonalAgendaOccurrence,
} from '../services/studentAgenda.service';

const mocks = vi.hoisted(() => ({
  navigateTo: vi.fn(),
  trackAction: vi.fn(),
  useScreenSize: vi.fn(),
  useResolvedStudentShellData: vi.fn(),
  useStudentAgenda: vi.fn(),
  createEvent: vi.fn(),
  updateEvent: vi.fn(),
  deleteEvent: vi.fn(),
  updateOccurrenceStatus: vi.fn(),
  loadAuthorizedStudentCatalogue: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../services/firebase', () => ({
  auth: {},
  database: {},
  firestore: null,
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'student-1', displayName: 'Minh Anh' },
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: mocks.navigateTo }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mocks.trackAction }),
}));

vi.mock('../core/platform', () => ({
  useScreenSize: () => mocks.useScreenSize(),
}));

vi.mock('../context/StudentShellDataContext', () => ({
  useResolvedStudentShellData: () => mocks.useResolvedStudentShellData(),
}));

vi.mock('../hooks/useStudentAgenda', () => ({
  useStudentAgenda: (...args: unknown[]) => mocks.useStudentAgenda(...args),
}));

vi.mock('../services/studentAgenda.service', async () => {
  const actual = await vi.importActual<typeof import('../services/studentAgenda.service')>(
    '../services/studentAgenda.service',
  );
  return {
    ...actual,
    createEvent: (...args: unknown[]) => mocks.createEvent(...args),
    updateEvent: (...args: unknown[]) => mocks.updateEvent(...args),
    deleteEvent: (...args: unknown[]) => mocks.deleteEvent(...args),
    updateOccurrenceStatus: (...args: unknown[]) => mocks.updateOccurrenceStatus(...args),
  };
});

vi.mock('../services/studentMaterialSearch.service', async () => {
  const actual = await vi.importActual<typeof import('../services/studentMaterialSearch.service')>(
    '../services/studentMaterialSearch.service',
  );
  return {
    ...actual,
    loadAuthorizedStudentCatalogue: (...args: unknown[]) =>
      mocks.loadAuthorizedStudentCatalogue(...args),
  };
});

vi.mock('../components/modern', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
  },
}));

vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => (
    <div className="student-view-root student-workspace-shell">{children}</div>
  ),
}));

function makeEventAndOccurrence(
  overrides: {
    event?: Partial<PersonalAgendaEvent>;
    occurrence?: Partial<PersonalAgendaOccurrence>;
  } = {},
) {
  const todayKey = getVietnamTodayDateKey();
  const startAtMs = vietnamDateTimeToUtcMs(todayKey, 18 * 60);
  const endAtMs = startAtMs + 90 * 60_000;
  const event: PersonalAgendaEvent = {
    eventId: 'evt-1',
    studentId: 'student-1',
    title: 'IELTS Foundations',
    eventType: 'class',
    timeZone: 'Asia/Ho_Chi_Minh',
    localDate: todayKey,
    startMinute: 18 * 60,
    durationMinutes: 90,
    recurrence: { frequency: 'none' },
    reminderLeadMinutes: 15,
    canceled: false,
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides.event,
  };
  const occurrence: PersonalAgendaOccurrence = {
    occurrenceId: `${event.eventId}__${todayKey}`,
    eventId: event.eventId,
    studentId: 'student-1',
    occurrenceIndex: 0,
    title: event.title,
    eventType: event.eventType,
    timeZone: 'Asia/Ho_Chi_Minh',
    localDate: todayKey,
    startMinute: event.startMinute,
    durationMinutes: event.durationMinutes,
    startAtMs,
    endAtMs,
    status: 'planned',
    reminderLeadMinutes: event.reminderLeadMinutes,
    canceled: false,
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides.occurrence,
  };
  return { event, occurrence };
}

describe('StudentAgendaPage (PRD 0064 Stream P — AG-1..AG-8, PR-4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useScreenSize.mockReturnValue({ isMobile: false, isDesktop: true, width: 1366, height: 768 });
    mocks.useResolvedStudentShellData.mockReturnValue({
      sortedAssignments: [],
      isHomeworkLoading: false,
      homeworkError: null,
      refreshHomeworkData: vi.fn(),
    });
    mocks.loadAuthorizedStudentCatalogue.mockResolvedValue([
      {
        id: 'mat-pub-1',
        materialId: 'mat-pub-1',
        materialKind: 'full-test',
        sourceKind: 'material_summary',
        title: 'Cambridge 18 Reading Test 1',
        tags: [],
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ]);
    mocks.useStudentAgenda.mockReturnValue({
      capability: { agendaAvailable: true, remindersEnabled: true },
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
  });

  afterEach(() => {
    cleanup();
  });

  it('hides + Event and per-day + buttons when agenda backend is unavailable (PR-4)', () => {
    mocks.useStudentAgenda.mockReturnValue({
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

    render(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('agenda-add-event-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agenda-empty-day-add-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Home/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Add event on/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Day' }));
    expect(screen.queryByTestId('agenda-empty-day-add-btn')).not.toBeInTheDocument();
  });

  it('defaults desktop to interactive hourly Week grid without < Home, supports click-slot prefill, and preserves phone Week list (AG-2, AG-3)', () => {
    const todayKey = getVietnamTodayDateKey();
    const { event, occurrence } = makeEventAndOccurrence();
    mocks.useStudentAgenda.mockReturnValue({
      capability: { agendaAvailable: true, remindersEnabled: true },
      capabilityChecked: true,
      agenda: {
        studentId: 'student-1',
        events: [event],
        occurrences: [occurrence],
        obligationReminders: [],
        reminderPreferences: {
          enabled: false,
          personalEventLeadMinutes: 15,
          academicObligationLeadMinutes: 60,
          updatedAtMs: 0,
        },
        version: 1,
        updatedAtMs: 1,
      },
      isLoading: false,
      error: null,
      accessRevoked: false,
      refresh: vi.fn(),
    });

    const { rerender } = render(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );

    // Desktop starts directly on the interactive Week calendar without < Home clutter
    expect(screen.queryByRole('button', { name: /Home/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('agenda-desktop-week-grid')).toBeInTheDocument();
    expect(screen.getByText('IELTS Foundations')).toBeInTheDocument();
    expect(screen.getByText('My class · Reminder')).toBeInTheDocument();
    expect(screen.queryByText(/manually added/i)).not.toBeInTheDocument();

    // Clicking an open time slot on the track opens the form pre-filled with that date & snapped time
    const track = screen.getByTestId(`agenda-track-${todayKey}`);
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      bottom: 730,
      left: 0,
      right: 120,
      width: 120,
      height: 630,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    });
    // Midpoint of 07:00..22:00 (15 hours) = 14:30
    fireEvent.click(track, { clientY: 100 + 315 });
    expect(screen.getByTestId('personal-event-form-sheet')).toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveValue(todayKey);
    expect(screen.getByLabelText('Start time')).toHaveValue('14:30');
    fireEvent.click(screen.getByRole('button', { name: /Close/i }));

    // Desktop Day view uses the 2-column interactive split
    fireEvent.click(screen.getByRole('tab', { name: 'Day' }));
    expect(screen.getByTestId('agenda-desktop-day-view')).toBeInTheDocument();

    // Phone Week view preserves the approved chronological list
    fireEvent.click(screen.getByRole('tab', { name: 'Week' }));
    mocks.useScreenSize.mockReturnValue({ isMobile: true, isDesktop: false, width: 375, height: 812 });
    rerender(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('agenda-mobile-week-list')).toBeInTheDocument();
  });

  it('creates repeating weekday events and surfaces inline terracotta conflict on 409 without dropping inputs (AG-4, AG-6)', async () => {
    const todayKey = getVietnamTodayDateKey();
    const conflictStart = vietnamDateTimeToUtcMs(todayKey, 18 * 60);
    mocks.createEvent.mockRejectedValueOnce(
      new AgendaApiError({
        status: 409,
        code: 'OVERLAP_CONFLICT',
        message: 'That time overlaps IELTS Foundations on Tuesday, 8 Dec. Nothing was saved.',
        conflict: {
          isDuplicate: false,
          conflictingEventId: 'evt-1',
          conflictingOccurrenceId: `evt-1__${todayKey}`,
          conflictingTitle: 'IELTS Foundations',
          conflictingStartAtMs: conflictStart,
          conflictingEndAtMs: conflictStart + 90 * 60_000,
          proposedStartAtMs: conflictStart + 15 * 60_000,
          proposedEndAtMs: conflictStart + 45 * 60_000,
        },
      }),
    );

    render(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId('agenda-add-event-btn'));
    expect(screen.getByTestId('personal-event-form-sheet')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Personal reading' } });
    fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'weekdays' } });
    expect(screen.getByTestId('agenda-weekday-chips')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thursday' }));
    fireEvent.click(screen.getByTestId('agenda-event-submit-btn'));

    // Conflict alert renders inline and form stays open with Title preserved!
    expect(await screen.findByTestId('agenda-event-conflict-alert')).toHaveTextContent(
      'That time overlaps IELTS Foundations on Tuesday, 8 Dec. Nothing was saved.',
    );
    expect(screen.getByLabelText('Title')).toHaveValue('Personal reading');
    expect(mocks.toastError).toHaveBeenCalled();

    // Now succeed on retry
    mocks.createEvent.mockResolvedValueOnce({
      event: makeEventAndOccurrence({ event: { title: 'Personal reading' } }).event,
      occurrences: [makeEventAndOccurrence().occurrence, makeEventAndOccurrence().occurrence],
      version: 2,
    });
    fireEvent.click(screen.getByTestId('agenda-event-submit-btn'));

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
  });

  it('supports repeating edit scopes, planning-only status, and safe revoked linked material notice (AG-5, AG-7)', async () => {
    const { event, occurrence } = makeEventAndOccurrence({
      event: {
        recurrence: { frequency: 'weekly', maxOccurrences: 6 },
        linkedMaterial: {
          materialRefKind: 'full-test',
          materialId: 'revoked-secret-id',
          displayFallbackLabel: 'SECRET REVOKED PRIVATE EXAM TITLE',
        },
      },
      occurrence: {
        linkedMaterial: {
          materialRefKind: 'full-test',
          materialId: 'revoked-secret-id',
          displayFallbackLabel: 'SECRET REVOKED PRIVATE EXAM TITLE',
        },
      },
    });

    mocks.useStudentAgenda.mockReturnValue({
      capability: { agendaAvailable: true, remindersEnabled: true },
      capabilityChecked: true,
      agenda: {
        studentId: 'student-1',
        events: [event],
        occurrences: [occurrence],
        obligationReminders: [],
        reminderPreferences: {
          enabled: false,
          personalEventLeadMinutes: 15,
          academicObligationLeadMinutes: 60,
          updatedAtMs: 0,
        },
        version: 1,
        updatedAtMs: 1,
      },
      isLoading: false,
      error: null,
      accessRevoked: false,
      refresh: vi.fn(),
    });
    mocks.updateOccurrenceStatus.mockResolvedValue({
      occurrence: { ...occurrence, status: 'done' },
      version: 2,
    });

    render(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId(`agenda-week-personal-chip-${occurrence.occurrenceId}`));
    expect(screen.getByTestId('agenda-event-detail-sheet')).toBeInTheDocument();

    // AG-7: Safe unavailable notice shown AND secret fallback title is NOT leaked!
    expect(await screen.findByTestId('agenda-linked-material-unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/SECRET REVOKED PRIVATE EXAM TITLE/i)).not.toBeInTheDocument();

    // Planning-only Done status
    fireEvent.click(screen.getByTestId('agenda-status-btn-done'));
    await waitFor(() =>
      expect(mocks.updateOccurrenceStatus).toHaveBeenCalledWith(
        'student-1',
        occurrence.occurrenceId,
        'done',
      ),
    );

    // Edit repeating series shows scope radio options preserving past occurrences (AG-5)
    fireEvent.click(screen.getByTestId('agenda-detail-edit-btn'));
    expect(screen.getByTestId('agenda-edit-scope-group')).toBeInTheDocument();
    expect(screen.getByText(/Past occurrences are never changed/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/This occurrence only/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/This and future/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/All upcoming/i)).toBeInTheDocument();
  });

  it('renders overnight continuation on the next day, preserves unsaved drafts on reminder refresh, gates cached detail actions when unavailable, and supports tablist keyboard navigation', () => {
    const todayKey = getVietnamTodayDateKey();
    const mondayKey = buildVietnamWeekDays(todayKey, todayKey)[0].dateKey;
    const { event, occurrence } = makeEventAndOccurrence({
      event: {
        eventId: 'evt-overnight',
        title: 'Late Night Mock Exam',
        localDate: mondayKey,
        startMinute: 23 * 60 + 30,
        durationMinutes: 180,
      },
      occurrence: {
        occurrenceId: `evt-overnight__${mondayKey}`,
        eventId: 'evt-overnight',
        title: 'Late Night Mock Exam',
        localDate: mondayKey,
        startMinute: 23 * 60 + 30,
        durationMinutes: 180,
      },
    });

    const baseAgendaReturn = {
      capability: { agendaAvailable: true, remindersEnabled: false },
      capabilityChecked: true,
      agenda: {
        studentId: 'student-1',
        events: [event],
        occurrences: [occurrence],
        obligationReminders: [],
        reminderPreferences: {
          enabled: false,
          personalEventLeadMinutes: 15 as const,
          academicObligationLeadMinutes: 60 as const,
          updatedAtMs: 0,
        },
        version: 1,
        updatedAtMs: 1,
      },
      isLoading: false,
      error: null,
      accessRevoked: false,
      refresh: vi.fn(),
    };
    mocks.useStudentAgenda.mockReturnValue(baseAgendaReturn);

    const { rerender } = render(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );

    // 1. Overnight event renders BOTH start-day block and next-day continuation block (AG-3)
    expect(screen.getByTestId(`agenda-week-personal-chip-${occurrence.occurrenceId}`)).toBeInTheDocument();
    expect(screen.getByTestId(`agenda-week-personal-cont-${occurrence.occurrenceId}`)).toBeInTheDocument();

    // 2. Tablist ArrowLeft moves from Week -> Day and updates focus + tabpanel association
    const weekTab = screen.getByRole('tab', { name: 'Week' });
    weekTab.focus();
    fireEvent.keyDown(weekTab, { key: 'ArrowLeft' });
    const dayTab = screen.getByRole('tab', { name: 'Day' });
    expect(dayTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(dayTab);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'agenda-tab-day');

    // 3. Background reminderPreferences refresh while form is open does NOT wipe unsaved draft
    fireEvent.click(screen.getByTestId('agenda-add-event-btn'));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Unsaved Draft Title' } });
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '14:15' } });
    mocks.useStudentAgenda.mockReturnValue({
      ...baseAgendaReturn,
      agenda: {
        ...baseAgendaReturn.agenda,
        reminderPreferences: {
          enabled: true,
          personalEventLeadMinutes: 30 as const,
          academicObligationLeadMinutes: 60 as const,
          updatedAtMs: 99,
        },
      },
    });
    rerender(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Title')).toHaveValue('Unsaved Draft Title');
    expect(screen.getByLabelText('Start time')).toHaveValue('14:15');
    fireEvent.click(screen.getByRole('button', { name: /Close/i }));

    // 4. Cached event detail hides Edit/Delete/Status buttons when agendaAvailable becomes false (PR-4)
    mocks.useStudentAgenda.mockReturnValue({
      ...baseAgendaReturn,
      capability: { agendaAvailable: false, remindersEnabled: false },
    });
    rerender(
      <MemoryRouter>
        <StudentAgendaPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Week' }));
    fireEvent.click(screen.getByTestId(`agenda-week-personal-chip-${occurrence.occurrenceId}`));
    expect(screen.getByTestId('agenda-event-detail-sheet')).toBeInTheDocument();
    expect(screen.queryByTestId('agenda-detail-edit-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agenda-detail-delete-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agenda-status-btn-done')).not.toBeInTheDocument();
  });
});
