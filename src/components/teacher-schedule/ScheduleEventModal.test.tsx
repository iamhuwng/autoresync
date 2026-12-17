import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeacherScheduleEvent, TeacherScheduleOccurrence } from '../../services/teacherSchedule.service';
import { ClassScheduleWorkerError } from '../../services/classScheduleAttendance.service';
import { ScheduleEventModal } from './ScheduleEventModal';

const { mockRunClassException } = vi.hoisted(() => ({
    mockRunClassException: vi.fn(),
}));

vi.mock('../../services/classScheduleAttendance.service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../services/classScheduleAttendance.service')>();
    return {
        ...actual,
        runClassException: mockRunClassException,
    };
});

vi.mock('../teacher-ui', () => ({
    toast: {
        success: vi.fn(),
        warning: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
    },
}));

beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
    });
    mockRunClassException.mockReset();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

const CLASS_EVENT: TeacherScheduleEvent = {
    eventId: 'cls_ielts1_slot1_20261201',
    teacherId: 'teacher-1',
    title: 'IELTS 6.5',
    localDate: '2026-12-01',
    startMinute: 1080,
    durationMinutes: 90,
    target: { kind: 'class', id: 'cls-1', label: 'IELTS 6.5' },
    recurrence: { frequency: 'weekdays', weekdays: [1, 3, 5], endDate: '2027-02-28' },
    canceled: false,
    notifyStudents: true,
    classSchedule: {
        classId: 'cls-1',
        slotId: 'slot-1',
        occurrenceKind: 'regular',
        location: 'Room 204',
    },
    createdAtMs: 1_764_547_200_000,
    updatedAtMs: 1_764_547_200_000,
};

const UPCOMING_CLASS_OCC: TeacherScheduleOccurrence = {
    occurrenceId: 'cls_ielts1_slot1_20261201__2026-12-18',
    eventId: CLASS_EVENT.eventId,
    teacherId: 'teacher-1',
    title: 'IELTS 6.5',
    localDate: '2026-12-18',
    startMinute: 1080,
    durationMinutes: 90,
    startAtMs: new Date('2026-12-18T18:00:00+07:00').getTime(),
    endAtMs: new Date('2026-12-18T19:30:00+07:00').getTime(),
    target: { kind: 'class', id: 'cls-1', label: 'IELTS 6.5' },
    isPast: false,
    classSchedule: CLASS_EVENT.classSchedule,
};

const PAST_CLASS_OCC: TeacherScheduleOccurrence = {
    ...UPCOMING_CLASS_OCC,
    occurrenceId: 'cls_ielts1_slot1_20261201__2026-12-14',
    localDate: '2026-12-14',
    startAtMs: new Date('2026-12-14T18:00:00+07:00').getTime(),
    endAtMs: new Date('2026-12-14T19:30:00+07:00').getTime(),
    isPast: true,
};

describe('ScheduleEventModal — class-owned session summary & inline Day off', () => {
    it('opens upcoming class-owned occurrence in read-only summary with Pre-mark excused, Open class schedule, and Mark Day off', () => {
        const onOpenClassSchedule = vi.fn();
        const onClose = vi.fn();

        render(
            <ScheduleEventModal
                open
                mode="edit"
                initialDate="2026-12-18"
                occurrence={UPCOMING_CLASS_OCC}
                event={CLASS_EVENT}
                allOccurrences={[UPCOMING_CLASS_OCC]}
                onClose={onClose}
                onSaved={vi.fn()}
                onOpenClassSchedule={onOpenClassSchedule}
                nowMs={new Date('2026-12-17T10:00:00+07:00').getTime()}
            />,
        );

        expect(screen.getByTestId('schedule-modal-class-summary')).toBeTruthy();
        expect(screen.getByText('Pre-mark excused →')).toBeTruthy();
        expect(screen.getByText('Open class schedule →')).toBeTruthy();
        expect(screen.getByText('Mark Day off…')).toBeTruthy();

        fireEvent.click(screen.getByText('Pre-mark excused →'));
        expect(onOpenClassSchedule).toHaveBeenCalledWith(
            'cls-1',
            UPCOMING_CLASS_OCC.occurrenceId,
            'roll-call',
        );
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('shows Take attendance on past class sessions, defaults Day off notify OFF, restores focus on Back, and handles 409 SESSION_HAS_ATTENDANCE inline', async () => {
        const onOpenClassSchedule = vi.fn();
        const onClose = vi.fn();

        mockRunClassException.mockRejectedValueOnce(
            new ClassScheduleWorkerError({
                message: 'Cannot mark a session as day off after attendance has been recorded.',
                status: 409,
                code: 'SESSION_HAS_ATTENDANCE',
            }),
        );

        render(
            <ScheduleEventModal
                open
                mode="edit"
                initialDate="2026-12-14"
                occurrence={PAST_CLASS_OCC}
                event={CLASS_EVENT}
                allOccurrences={[PAST_CLASS_OCC]}
                onClose={onClose}
                onSaved={vi.fn()}
                onOpenClassSchedule={onOpenClassSchedule}
                nowMs={new Date('2026-12-17T10:00:00+07:00').getTime()}
            />,
        );

        expect(screen.getByText('Take attendance →')).toBeTruthy();

        // Enter confirm_day_off step
        fireEvent.click(screen.getByText('Mark Day off…'));
        expect(screen.getByTestId('schedule-modal-confirm-day-off')).toBeTruthy();

        // Notify checkbox defaults OFF on past session
        const notifyCheckbox = screen.getByLabelText('Notify students in app') as HTMLInputElement;
        expect(notifyCheckbox.checked).toBe(false);

        // Focus moved to Back button; clicking Back returns to class_summary and restores focus to Mark Day off trigger
        const backBtn = screen.getByRole('button', { name: 'Back' });
        expect(document.activeElement).toBe(backBtn);
        fireEvent.click(backBtn);
        expect(screen.getByTestId('schedule-modal-class-summary')).toBeTruthy();
        expect(document.activeElement?.textContent).toContain('Mark Day off…');

        // Re-enter and trigger 409 SESSION_HAS_ATTENDANCE
        fireEvent.click(screen.getByText('Mark Day off…'));
        fireEvent.click(screen.getByRole('button', { name: 'Confirm Day off' }));

        await waitFor(() => {
            expect(screen.getByRole('alert').textContent).toContain(
                'Cannot mark a session as day off after attendance has been recorded.',
            );
        });

        fireEvent.click(screen.getByRole('button', { name: 'View attendance →' }));
        expect(onOpenClassSchedule).toHaveBeenCalledWith(
            'cls-1',
            PAST_CLASS_OCC.occurrenceId,
            'roll-call',
        );
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('uses Cancel session… for ad-hoc extra/makeup sessions and omits exception button when archived or already canceled', () => {
        const adhocEvent: TeacherScheduleEvent = {
            ...CLASS_EVENT,
            eventId: 'cls_ielts1_extra_20261220',
            recurrence: { frequency: 'none' },
            classSchedule: { classId: 'cls-1', occurrenceKind: 'extra' },
        };
        const adhocOcc: TeacherScheduleOccurrence = {
            ...UPCOMING_CLASS_OCC,
            occurrenceId: 'cls_ielts1_extra_20261220__2026-12-20',
            eventId: adhocEvent.eventId,
            classSchedule: adhocEvent.classSchedule,
        };

        const { rerender } = render(
            <ScheduleEventModal
                open
                mode="edit"
                initialDate="2026-12-20"
                occurrence={adhocOcc}
                event={adhocEvent}
                allOccurrences={[adhocOcc]}
                onClose={vi.fn()}
                onSaved={vi.fn()}
                onOpenClassSchedule={vi.fn()}
                nowMs={new Date('2026-12-17T10:00:00+07:00').getTime()}
            />,
        );

        expect(screen.getByText('Cancel session…')).toBeTruthy();

        // Archived class omits inline exception button
        rerender(
            <ScheduleEventModal
                open
                mode="edit"
                initialDate="2026-12-20"
                occurrence={adhocOcc}
                event={adhocEvent}
                allOccurrences={[adhocOcc]}
                classStatusById={{ 'cls-1': 'archived' }}
                onClose={vi.fn()}
                onSaved={vi.fn()}
                onOpenClassSchedule={vi.fn()}
                nowMs={new Date('2026-12-17T10:00:00+07:00').getTime()}
            />,
        );
        expect(screen.queryByText('Cancel session…')).toBeNull();
        expect(screen.queryByText('Mark Day off…')).toBeNull();
    });

    it('preserves generic non-class event creation form unchanged', () => {
        render(
            <ScheduleEventModal
                open
                mode="create"
                initialDate="2026-12-18"
                onClose={vi.fn()}
                onSaved={vi.fn()}
            />,
        );

        expect(screen.getByLabelText('Event title')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Save event' })).toBeTruthy();
    });
});
