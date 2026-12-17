import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CreateClassDialog } from '../CreateClassDialog';
import { ExtendClassTermDialog } from '../ExtendClassTermDialog';
import { ReuseClassDialog } from '../ReuseClassDialog';
import { ClassScheduleWorkerError } from '../../../services/classScheduleAttendance.service';

const mockIsWorkerConfigured = vi.fn().mockReturnValue(true);
const mockCreateClass = vi.fn();
const mockGetClass = vi.fn();
const mockEnrollStudent = vi.fn();
const mockGetLinkedCourses = vi.fn();
const mockLinkCourseToClass = vi.fn();
const mockGetCourse = vi.fn();
const mockCreateClassWithSchedule = vi.fn();
const mockGetClassScheduleDetail = vi.fn();
const mockExtendClassTerm = vi.fn();
const mockCheckClassStudentConflicts = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockToastWarning = vi.fn();

vi.mock('../../../services/teacherSchedule.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/teacherSchedule.service')>();
  return {
    ...actual,
    isTeacherScheduleWorkerConfigured: () => mockIsWorkerConfigured(),
  };
});

vi.mock('../../../services/classManager', () => ({
  classManager: {
    createClass: (...args: unknown[]) => mockCreateClass(...args),
    getClass: (...args: unknown[]) => mockGetClass(...args),
    enrollStudent: (...args: unknown[]) => mockEnrollStudent(...args),
  },
}));

vi.mock('../../../services/enrollmentManager', () => ({
  getLinkedCourses: (...args: unknown[]) => mockGetLinkedCourses(...args),
  linkCourseToClass: (...args: unknown[]) => mockLinkCourseToClass(...args),
}));

vi.mock('../../../services/courseManager', () => ({
  getCourse: (...args: unknown[]) => mockGetCourse(...args),
}));

vi.mock('../../../services/externalNotifications', () => ({
  externalNotificationClient: {
    isEnabled: () => false,
    checkConnection: vi.fn().mockResolvedValue('unlinked'),
  },
}));

vi.mock('../../../services/classScheduleAttendance.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/classScheduleAttendance.service')>();
  return {
    ...actual,
    createClassWithSchedule: (...args: unknown[]) => mockCreateClassWithSchedule(...args),
    getClassScheduleDetail: (...args: unknown[]) => mockGetClassScheduleDetail(...args),
    extendClassTerm: (...args: unknown[]) => mockExtendClassTerm(...args),
    checkClassStudentConflicts: (...args: unknown[]) => mockCheckClassStudentConflicts(...args),
  };
});

vi.mock('../../../components/modern/ToastNotification', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
    warning: (...args: unknown[]) => mockToastWarning(...args),
    info: vi.fn(),
  },
}));

beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  }
  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = vi.fn();
  }
});

describe('Slice 3 Class Schedule Dialogs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    mockIsWorkerConfigured.mockReturnValue(true);
  });

  it('CreateClassDialog omits schedule when Worker is unconfigured and falls back to classManager.createClass', async () => {
    mockIsWorkerConfigured.mockReturnValue(false);
    mockCreateClass.mockResolvedValue({ success: true, classId: 'CLS001', classCode: 'CLS001' });
    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(
      <CreateClassDialog open userId="teacher-1" onClose={onClose} onCreated={onCreated} />,
    );

    expect(screen.queryByTestId('tc-schedule-slot-0')).toBeNull();
    fireEvent.change(screen.getByLabelText(/Class Name/i), { target: { value: 'Fallback Class' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Class' }));

    await waitFor(() => {
      expect(mockCreateClass).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Fallback Class' }),
        'teacher-1',
      );
    });
    expect(mockCreateClassWithSchedule).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalledWith({ classId: 'CLS001', classCode: 'CLS001' });
  });

  it('CreateClassDialog preserves form state & rotates operationId on 409 OVERLAP_CONFLICT and expands More options on invalid maxStudents', async () => {
    const onCreated = vi.fn();
    const onClose = vi.fn();

    mockCreateClassWithSchedule
      .mockRejectedValueOnce(
        new ClassScheduleWorkerError({
          status: 409,
          code: 'OVERLAP_CONFLICT',
          message: 'This schedule overlaps with "Math 9A" on 2026-12-21.',
        }),
      )
      .mockResolvedValueOnce({
        classId: 'CLS202',
        classCode: 'CLS202',
        name: 'IELTS Evening',
        ownerUid: 'teacher-1',
        status: 'active',
        term: {
          startDate: '2026-12-20',
          endDate: '2027-03-19',
          endAtMs: 1_805_500_000_000,
          plannedSessionCount: 38,
        },
        scheduleSummary: { label: 'Mon, Wed, Fri · 18:00–19:30', slotCount: 1, weekdays: [1, 3, 5], updatedAtMs: 1 },
        scheduleRevision: 1,
        events: [],
      });

    render(
      <CreateClassDialog open userId="teacher-1" onClose={onClose} onCreated={onCreated} />,
    );

    const nameInput = screen.getByLabelText(/Class Name/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'IELTS Evening' } });

    // Open More options, set invalid maxStudents, close it, then submit -> auto-expands & blocks
    fireEvent.click(screen.getByRole('button', { name: /More options/i }));
    fireEvent.change(screen.getByLabelText(/Max Students/i), { target: { value: '999' } });
    fireEvent.click(screen.getByRole('button', { name: /More options/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Create Class' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/between 1 and 200/i);
    expect(screen.getByLabelText(/Max Students/i)).toBeInTheDocument();

    // Fix maxStudents and submit -> 409 OVERLAP_CONFLICT preserves name & rotates operationId
    fireEvent.change(screen.getByLabelText(/Max Students/i), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Class' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Math 9A/i);
    expect(nameInput.value).toBe('IELTS Evening');

    // Submit again -> fresh operationId succeeds
    fireEvent.click(screen.getByRole('button', { name: 'Create Class' }));
    await waitFor(() => {
      expect(mockCreateClassWithSchedule).toHaveBeenCalledTimes(2);
    });
    const firstOpId = mockCreateClassWithSchedule.mock.calls[0][0].operationId;
    const secondOpId = mockCreateClassWithSchedule.mock.calls[1][0].operationId;
    expect(firstOpId).not.toBe(secondOpId);
    expect(onCreated).toHaveBeenCalledWith({ classId: 'CLS202', classCode: 'CLS202' });
  });

  it('ExtendClassTermDialog hides linked-course checkbox when N === 0 and shows it only for expiring links', async () => {
    const baseDetail = {
      classId: 'CLS101',
      classCode: 'CLS101',
      name: 'IELTS 6.5',
      ownerUid: 'teacher-1',
      status: 'active',
      effectiveStatus: 'active',
      term: {
        startDate: '2026-12-01',
        endDate: '2027-01-31',
        endAtMs: Date.UTC(2027, 0, 31, 16, 59, 59, 999),
        plannedSessionCount: 26,
      },
      scheduleSummary: { label: 'Mon, Wed, Fri · 18:00–19:30', slotCount: 1, weekdays: [1, 3, 5], updatedAtMs: 1 },
      scheduleRevision: 1,
      pausedAtMs: null,
      archivedAtMs: null,
      reusedFromClassId: null,
      slots: [{ slotId: 'slot-1', weekdays: [1, 3, 5], startMinute: 1080, durationMinutes: 90 }],
      events: [
        {
          eventId: 'cls_CLS101_slot-1_20261201',
          teacherId: 'teacher-1',
          title: 'IELTS 6.5',
          localDate: '2026-12-01',
          startMinute: 1080,
          durationMinutes: 90,
          target: { kind: 'class', id: 'CLS101', label: 'IELTS 6.5' },
          recurrence: { frequency: 'weekdays', weekdays: [1, 3, 5], endDate: '2027-01-31' },
          canceled: false,
          notifyStudents: true,
          classSchedule: { classId: 'CLS101', slotId: 'slot-1', occurrenceKind: 'regular' },
          createdAtMs: 1,
          updatedAtMs: 1,
        },
      ],
      occurrences: [],
      linkedOriginalCourseIds: [],
      linkedCourses: [
        { id: 'l1', classId: 'CLS101', courseId: 'c1', originalCourseId: 'orig-1', expiresAt: 0 },
      ],
      enrolledStudentUids: [],
      updatedAtMs: 1,
    };

    mockGetClassScheduleDetail.mockResolvedValueOnce(baseDetail);
    mockGetLinkedCourses.mockResolvedValue([]);

    const { rerender } = render(
      <ExtendClassTermDialog open classId="CLS101" onClose={vi.fn()} onExtended={vi.fn()} />,
    );

    await screen.findByTestId('tc-extend-preview');
    expect(screen.queryByTestId('tc-extend-linked-courses-toggle')).toBeNull();

    // Now render with 2 expiring links + 1 no-expiry link -> checkbox displays "2 linked courses"
    mockGetClassScheduleDetail.mockResolvedValueOnce({
      ...baseDetail,
      linkedCourses: [
        { id: 'l1', classId: 'CLS101', courseId: 'c1', originalCourseId: 'orig-1', expiresAt: 0 },
        { id: 'l2', classId: 'CLS101', courseId: 'c2', originalCourseId: 'orig-2', expiresAt: Date.UTC(2027, 0, 31) },
        { id: 'l3', classId: 'CLS101', courseId: 'c3', originalCourseId: 'orig-3', expiresAt: Date.UTC(2027, 0, 15) },
      ],
    });
    mockExtendClassTerm.mockResolvedValue({
      classId: 'CLS101',
      status: 'active',
      term: {
        startDate: '2026-12-01',
        endDate: '2027-02-28',
        endAtMs: Date.UTC(2027, 1, 28, 16, 59, 59, 999),
        plannedSessionCount: 38,
      },
      effectiveFrom: '2027-02-01',
      addedSessionCount: 12,
      extendedCourseLinksCount: 2,
      extendedCourseEnrollmentsCount: 4,
      notifications: { notifiedCount: 2, skippedCount: 0, deferredCount: 0 },
    });

    rerender(<ExtendClassTermDialog open={false} classId="CLS101" onClose={vi.fn()} onExtended={vi.fn()} />);
    rerender(<ExtendClassTermDialog open classId="CLS101" onClose={vi.fn()} onExtended={vi.fn()} />);

    const toggle = await screen.findByTestId('tc-extend-linked-courses-toggle');
    expect(toggle.textContent).toContain('Also extend 2 linked courses');

    fireEvent.click(screen.getByRole('button', { name: 'Extend Term' }));
    await waitFor(() => {
      expect(mockExtendClassTerm).toHaveBeenCalledWith(
        'CLS101',
        expect.objectContaining({
          preset: { kind: '1_month' },
          extendLinkedCourses: true,
        }),
      );
    });
    expect(mockToastSuccess).toHaveBeenCalledWith(
      expect.stringContaining('updated 2 linked courses'),
    );
  });

  it('ExtendClassTermDialog renders 3 compact options (+1 mo, +3 mo, inline sessions), opens custom TavrixUI calendar popover, disables past/current-end dates, and closes only popover on Escape', async () => {
    const baseDetail = {
      classId: 'CLS101',
      classCode: 'CLS101',
      name: 'IELTS 6.5',
      ownerUid: 'teacher-1',
      status: 'active',
      effectiveStatus: 'active',
      term: {
        startDate: '2026-12-01',
        endDate: '2027-01-31',
        endAtMs: Date.UTC(2027, 0, 31, 16, 59, 59, 999),
        plannedSessionCount: 26,
      },
      scheduleSummary: { label: 'Mon, Wed, Fri · 18:00–19:30', slotCount: 1, weekdays: [1, 3, 5], updatedAtMs: 1 },
      scheduleRevision: 1,
      pausedAtMs: null,
      archivedAtMs: null,
      reusedFromClassId: null,
      slots: [{ slotId: 'slot-1', weekdays: [1, 3, 5], startMinute: 1080, durationMinutes: 90 }],
      events: [
        {
          eventId: 'cls_CLS101_slot-1_20261201',
          teacherId: 'teacher-1',
          title: 'IELTS 6.5',
          localDate: '2026-12-01',
          startMinute: 1080,
          durationMinutes: 90,
          target: { kind: 'class', id: 'CLS101', label: 'IELTS 6.5' },
          recurrence: { frequency: 'weekdays', weekdays: [1, 3, 5], endDate: '2027-01-31' },
          canceled: false,
          notifyStudents: true,
          classSchedule: { classId: 'CLS101', slotId: 'slot-1', occurrenceKind: 'regular' },
          createdAtMs: 1,
          updatedAtMs: 1,
        },
      ],
      occurrences: [],
      linkedOriginalCourseIds: [],
      linkedCourses: [],
      enrolledStudentUids: [],
      updatedAtMs: 1,
    };

    mockGetClassScheduleDetail.mockResolvedValue(baseDetail);
    mockGetLinkedCourses.mockResolvedValue([]);
    mockExtendClassTerm.mockResolvedValue({
      classId: 'CLS101',
      status: 'active',
      term: {
        startDate: '2026-12-01',
        endDate: '2027-04-10',
        endAtMs: Date.UTC(2027, 3, 10, 16, 59, 59, 999),
        plannedSessionCount: 56,
      },
      effectiveFrom: '2027-02-01',
      addedSessionCount: 30,
      extendedCourseLinksCount: 0,
      extendedCourseEnrollmentsCount: 0,
      notifications: { notifiedCount: 0, skippedCount: 0, deferredCount: 0 },
    });

    const onClose = vi.fn();
    render(<ExtendClassTermDialog open classId="CLS101" onClose={onClose} onExtended={vi.fn()} />);

    const previewBtn = await screen.findByTestId('tc-extend-preview');

    // No Custom button and no native date input; exactly +1 mo, +3 mo, and inline sessions chip
    expect(screen.queryByRole('button', { name: /Custom/i })).toBeNull();
    expect(screen.queryByTestId('tc-extend-custom-date-input')).toBeNull();
    expect(screen.getByRole('button', { name: '+1 mo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+3 mo' })).toBeInTheDocument();
    const sessionsChip = screen.getByTestId('tc-extend-sessions-chip');
    const sessionsInput = screen.getByTestId('tc-extend-sessions-input') as HTMLInputElement;
    expect(sessionsChip).toBeInTheDocument();
    expect(sessionsInput.value).toBe('12');

    // Typing inside the inline sessions input immediately activates n_sessions and updates preview live
    fireEvent.change(sessionsInput, { target: { value: '6' } });
    expect(sessionsChip.classList.contains('is-selected')).toBe(true);
    expect(previewBtn.textContent).toContain('+6 sessions');

    // Clicking the preview date row opens custom TavrixUI calendar popover
    expect(screen.queryByTestId('tc-extend-date-popover')).toBeNull();
    fireEvent.click(previewBtn);
    expect(screen.getByTestId('tc-extend-date-popover')).toBeInTheDocument();
    expect(previewBtn.getAttribute('aria-expanded')).toBe('true');

    // Navigate to January 2027 to verify past & current term end date (2027-01-31) are disabled
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByTestId('tc-extend-cal-month').textContent).toBe('January 2027');
    const pastDayBtn = screen.getByTestId('tc-extend-day-2027-01-30') as HTMLButtonElement;
    const currentEndBtn = screen.getByTestId('tc-extend-day-2027-01-31') as HTMLButtonElement;
    expect(pastDayBtn.disabled).toBe(true);
    expect(currentEndBtn.disabled).toBe(true);
    expect(currentEndBtn.classList.contains('is-current-end')).toBe(true);

    // Pressing Escape closes ONLY the calendar popover (keeps ExtendClassTermDialog open) & restores focus
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('tc-extend-date-popover')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(previewBtn);

    // Re-open calendar, advance to April 2027, and click 2027-04-10
    fireEvent.click(previewBtn);
    expect(screen.getByTestId('tc-extend-cal-month').textContent).toBe('February 2027');
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByTestId('tc-extend-cal-month').textContent).toBe('April 2027');

    const april10Btn = screen.getByTestId('tc-extend-day-2027-04-10') as HTMLButtonElement;
    expect(april10Btn.disabled).toBe(false);
    fireEvent.click(april10Btn);

    // Popover closes, preview reflects 10 Apr 2027, and submitting sends customEndDate
    expect(screen.queryByTestId('tc-extend-date-popover')).toBeNull();
    expect(previewBtn.textContent).toContain('10 Apr 2027');

    fireEvent.click(screen.getByRole('button', { name: 'Extend Term' }));
    await waitFor(() => {
      expect(mockExtendClassTerm).toHaveBeenCalledWith(
        'CLS101',
        expect.objectContaining({
          preset: undefined,
          customEndDate: '2027-04-10',
        }),
      );
    });
  });

  it('ReuseClassDialog handles guests, null/exact course expiry, deleted originals, and retry remaining', async () => {
    const newTermEndAtMs = Date.UTC(2027, 2, 20, 16, 59, 59, 999);
    mockGetClass.mockResolvedValue({
      id: 'SRC1',
      classCode: 'SRC1',
      name: 'IELTS Morning',
      status: 'completed',
      mode: 'class',
      createdBy: 'teacher-1',
      createdAt: 1,
      updatedAt: 1,
      settings: { allowLateJoin: true, requireEmail: false, maxStudents: 1 },
      stats: { totalStudents: 2, activeStudents: 2, totalAssignments: 0, completedAssignments: 0 },
      assignments: {},
      students: {
        stu1: { id: 'stu1', uid: 'stu1', name: 'An Nguyen', email: 'an@test.com', status: 'active', joinedAt: 1, lastActiveAt: 1, isOnline: false, assignments: {} },
        guest1: { id: 'guest1', name: 'Legacy Guest', status: 'active', joinedAt: 1, lastActiveAt: 1, isOnline: false, assignments: {} },
      },
    });
    mockGetLinkedCourses.mockResolvedValue([
      { id: 'lnk-1', classId: 'SRC1', courseId: 'copy-1', originalCourseId: 'orig-no-exp', linkedAt: 1, expiresAt: 0, isAutoEnroll: true },
      { id: 'lnk-2', classId: 'SRC1', courseId: 'copy-2', originalCourseId: 'orig-timed', linkedAt: 1, expiresAt: Date.UTC(2026, 11, 1), isAutoEnroll: true },
      { id: 'lnk-3', classId: 'SRC1', courseId: 'copy-3', originalCourseId: 'orig-deleted', linkedAt: 1, expiresAt: Date.UTC(2026, 11, 1), isAutoEnroll: true },
    ]);
    mockGetCourse.mockImplementation(async (id: string) => ({ id, name: `Course ${id}` }));
    mockGetClassScheduleDetail
      .mockResolvedValueOnce({
        slots: [{ slotId: 'slot-1', weekdays: [1, 3, 5], startMinute: 1080, durationMinutes: 90 }],
      })
      .mockResolvedValueOnce({
        linkedOriginalCourseIds: ['orig-no-exp', 'orig-timed'],
        enrolledStudentUids: [],
      });

    mockCreateClassWithSchedule.mockResolvedValue({
      classId: 'NEW001',
      classCode: 'NEW001',
      name: 'IELTS Morning (Next Term)',
      ownerUid: 'teacher-1',
      status: 'active',
      term: { startDate: '2026-12-20', endDate: '2027-03-20', endAtMs: newTermEndAtMs, plannedSessionCount: 38 },
      scheduleSummary: { label: 'Mon, Wed, Fri · 18:00–19:30', slotCount: 1, weekdays: [1, 3, 5], updatedAtMs: 1 },
      scheduleRevision: 1,
      events: [],
    });

    mockLinkCourseToClass
      .mockResolvedValueOnce({ success: true, linkId: 'nl1' })
      .mockResolvedValueOnce({ success: true, linkId: 'nl2' })
      .mockResolvedValueOnce({ success: false, error: 'Original course not found' });

    // Student fails transiently on first attempt, succeeds on retry
    mockEnrollStudent
      .mockResolvedValueOnce({ success: false, error: 'Network timeout' })
      .mockResolvedValueOnce({ success: true, classId: 'NEW001' });

    mockCheckClassStudentConflicts.mockResolvedValue({
      classId: 'NEW001',
      conflicts: [
        {
          studentIds: ['stu1'],
          classOccurrenceId: 'ev1__2026-12-21',
          otherOccurrenceId: 'ev2__2026-12-21',
          otherTeacherId: 't2',
          otherTeacherName: 'Mr. Minh',
          otherTitle: 'Physics 10A',
          localDate: '2026-12-21',
          startAtMs: 1,
          endAtMs: 2,
        },
      ],
    });

    const onOpenClassSchedule = vi.fn();

    render(
      <ReuseClassDialog
        open
        sourceClassId="SRC1"
        userId="teacher-1"
        onClose={vi.fn()}
        onCompleted={vi.fn()}
        onOpenClass={vi.fn()}
        onOpenClassSchedule={onOpenClassSchedule}
      />,
    );

    expect(await screen.findByText('Guest — not copied')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create Next Term' }));

    // Verify permanent skipped course & transient student retry button
    expect(await screen.findByText('Skipped — original course deleted')).toBeInTheDocument();
    const retryBtn = await screen.findByRole('button', { name: /Retry remaining \(1\)/i });

    // Verify exact duration args passed to linkCourseToClass
    expect(mockLinkCourseToClass).toHaveBeenNthCalledWith(1, 'NEW001', 'orig-no-exp', null, true);
    expect(mockLinkCourseToClass).toHaveBeenNthCalledWith(
      2,
      'NEW001',
      'orig-timed',
      { expiresAtMs: newTermEndAtMs },
      true,
    );

    // Retry remaining only retries student (NOT deleted course, NOT already-linked courses)
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(mockEnrollStudent).toHaveBeenCalledTimes(2);
    });
    expect(mockLinkCourseToClass).toHaveBeenCalledTimes(3);

    // Adjust timetable CTA appears for student conflicts
    const adjustBtn = await screen.findByRole('button', { name: /Adjust timetable/i });
    fireEvent.click(adjustBtn);
    expect(onOpenClassSchedule).toHaveBeenCalledWith('NEW001');
  });
});
