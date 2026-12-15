import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    ScheduleTarget,
    TeacherScheduleEvent,
    TeacherScheduleOccurrence,
} from '../../services/teacherSchedule.service';
import { ScheduleEventModal } from './ScheduleEventModal';

const mocks = vi.hoisted(() => ({
    create: vi.fn(),
    update: vi.fn(),
    toastSuccess: vi.fn(),
    toastWarning: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('../../services/teacherSchedule.service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../services/teacherSchedule.service')>();
    return {
        ...actual,
        createTeacherScheduleEvent: mocks.create,
        updateTeacherScheduleEvent: mocks.update,
    };
});

vi.mock('../teacher-ui', () => ({
    toast: {
        success: mocks.toastSuccess,
        warning: mocks.toastWarning,
        error: mocks.toastError,
    },
}));

const NOW_MS = Date.UTC(2026, 11, 15, 2, 0, 0); // 2026-12-15 09:00 Vietnam

const TARGETS: ScheduleTarget[] = [
    { kind: 'private' },
    { kind: 'class', id: 'cls-8a', label: 'Class 8A' },
    { kind: 'saved_group', id: 'grp-ielts', label: 'IELTS Intensive' },
    { kind: 'student', id: 'stu-minh', label: 'Minh Anh' },
];

const RECURRING_EVENT: TeacherScheduleEvent = {
    eventId: 'ev-series',
    teacherId: 'teacher-1',
    title: 'Weekly Reading Lab',
    localDate: '2026-12-07',
    startMinute: 9 * 60,
    durationMinutes: 60,
    target: { kind: 'class', id: 'cls-8a', label: 'Class 8A' },
    recurrence: { frequency: 'weekly', maxOccurrences: 4 },
    canceled: false,
    notifyStudents: true,
    createdAtMs: 1000,
    updatedAtMs: 5555,
};

const RECURRING_OCCURRENCES: TeacherScheduleOccurrence[] = [
    {
        occurrenceId: 'ev-series__2026-12-07',
        eventId: 'ev-series',
        teacherId: 'teacher-1',
        title: 'Weekly Reading Lab',
        localDate: '2026-12-07',
        startMinute: 540,
        durationMinutes: 60,
        startAtMs: NOW_MS - 8 * 86_400_000,
        endAtMs: NOW_MS - 8 * 86_400_000 + 3_600_000,
        target: RECURRING_EVENT.target,
        isPast: true,
    },
    {
        occurrenceId: 'ev-series__2026-12-14',
        eventId: 'ev-series',
        teacherId: 'teacher-1',
        title: 'Weekly Reading Lab',
        localDate: '2026-12-14',
        startMinute: 540,
        durationMinutes: 60,
        startAtMs: NOW_MS - 86_400_000,
        endAtMs: NOW_MS - 86_400_000 + 3_600_000,
        target: RECURRING_EVENT.target,
        isPast: true,
    },
    {
        occurrenceId: 'ev-series__2026-12-21',
        eventId: 'ev-series',
        teacherId: 'teacher-1',
        title: 'Weekly Reading Lab',
        localDate: '2026-12-21',
        startMinute: 540,
        durationMinutes: 60,
        startAtMs: NOW_MS + 6 * 86_400_000,
        endAtMs: NOW_MS + 6 * 86_400_000 + 3_600_000,
        target: RECURRING_EVENT.target,
        isPast: false,
    },
    {
        occurrenceId: 'ev-series__2026-12-28',
        eventId: 'ev-series',
        teacherId: 'teacher-1',
        title: 'Weekly Reading Lab',
        localDate: '2026-12-28',
        startMinute: 540,
        durationMinutes: 60,
        startAtMs: NOW_MS + 13 * 86_400_000,
        endAtMs: NOW_MS + 13 * 86_400_000 + 3_600_000,
        target: RECURRING_EVENT.target,
        isPast: false,
    },
];

describe('ScheduleEventModal', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders named audience picklist with no ID input, defaults notify ON only for assigned audiences, and creates finite recurring event', async () => {
        const onSaved = vi.fn();
        const onClose = vi.fn();
        mocks.create.mockResolvedValue({ event: RECURRING_EVENT });

        render(
            <ScheduleEventModal
                open
                mode="create"
                initialDate="2026-12-16"
                targets={TARGETS}
                onClose={onClose}
                onSaved={onSaved}
                nowMs={NOW_MS}
            />,
        );

        // No raw ID entry field exists.
        expect(screen.queryByLabelText(/audience id/i)).not.toBeInTheDocument();
        // Private audience hides notify toggle.
        expect(screen.queryByLabelText(/notify students/i)).not.toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Event title'), { target: { value: 'Grammar clinic' } });
        fireEvent.change(screen.getByLabelText('Audience'), { target: { value: 'class:cls-8a' } });

        // Notify checkbox appears and defaults checked for assigned targets.
        const notifyCheckbox = screen.getByLabelText(/notify students in app/i) as HTMLInputElement;
        expect(notifyCheckbox.checked).toBe(true);

        // Switch to finite weekly recurrence (4 occurrences).
        fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'weekly' } });
        fireEvent.change(screen.getByLabelText('Occurrences'), { target: { value: '4' } });
        expect(screen.getByText(/4 occurrences/i)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Save event' }));

        await waitFor(() => {
            expect(mocks.create).toHaveBeenCalledWith({
                title: 'Grammar clinic',
                localDate: '2026-12-16',
                startMinute: 540,
                durationMinutes: 60,
                target: { kind: 'class', id: 'cls-8a', label: 'Class 8A' },
                recurrence: { frequency: 'weekly', maxOccurrences: 4 },
                notifyStudents: true,
            });
        });
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Scheduled event created.');
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('keeps audience and repeat fixed on edit, confirms exact affected dates for recurring scopes, and sends exact PATCH payload', async () => {
        const onSaved = vi.fn();
        const onClose = vi.fn();
        mocks.update.mockResolvedValue({ event: RECURRING_EVENT, notificationFailed: true });

        render(
            <ScheduleEventModal
                open
                mode="edit"
                initialDate="2026-12-21"
                targets={TARGETS}
                occurrence={RECURRING_OCCURRENCES[2]}
                event={RECURRING_EVENT}
                allOccurrences={RECURRING_OCCURRENCES}
                onClose={onClose}
                onSaved={onSaved}
                nowMs={NOW_MS}
            />,
        );

        // Audience & repeat are fixed read-only metadata, never editable selects.
        expect(screen.queryByLabelText('Audience')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Repeat')).not.toBeInTheDocument();
        expect(screen.getByText('Class 8A')).toBeInTheDocument();
        expect(screen.getByText(/Weekly · 4 occurrences/)).toBeInTheDocument();
        expect(screen.getByText(/2 past dates stay frozen/i)).toBeInTheDocument();

        // Select "This and future upcoming" scope and update title/start time.
        fireEvent.click(screen.getByRole('radio', { name: /this and future upcoming/i }));
        fireEvent.change(screen.getByLabelText('Event title'), { target: { value: 'Reading Lab (Updated)' } });
        fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '10:30' } });

        // First step opens confirmation listing exact affected dates (never sends PATCH yet).
        fireEvent.click(screen.getByRole('button', { name: 'Review dates' }));
        expect(mocks.update).not.toHaveBeenCalled();

        const datesList = screen.getByRole('list', { name: 'Affected dates' });
        const dateItems = within(datesList).getAllByRole('listitem');
        expect(dateItems).toHaveLength(2);
        expect(dateItems[0]).toHaveTextContent('Dec 21, 2026');
        expect(dateItems[1]).toHaveTextContent('Dec 28, 2026');

        fireEvent.click(screen.getByRole('button', { name: 'Confirm update' }));

        await waitFor(() => {
            expect(mocks.update).toHaveBeenCalledWith('ev-series', {
                occurrenceId: 'ev-series__2026-12-21',
                scope: 'this_and_future',
                expectedUpdatedAtMs: 5555,
                notifyStudents: true,
                title: 'Reading Lab (Updated)',
                localDate: '2026-12-21',
                startMinute: 630,
                durationMinutes: 60,
            });
        });

        // notificationFailed: true emits warning announcement instead of plain success.
        expect(mocks.toastWarning).toHaveBeenCalledWith(
            'Scheduled event updated, but student notifications could not be sent.',
        );
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('confirms exact affected dates on cancellation and sends canceled:true PATCH payload', async () => {
        const onSaved = vi.fn();
        mocks.update.mockResolvedValue({ event: { ...RECURRING_EVENT, canceled: true } });

        render(
            <ScheduleEventModal
                open
                mode="edit"
                initialDate="2026-12-28"
                targets={TARGETS}
                occurrence={RECURRING_OCCURRENCES[3]}
                event={RECURRING_EVENT}
                allOccurrences={RECURRING_OCCURRENCES}
                onClose={vi.fn()}
                onSaved={onSaved}
                nowMs={NOW_MS}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /cancel event/i }));
        fireEvent.click(screen.getByRole('radio', { name: /all upcoming occurrences/i }));

        const datesList = screen.getByRole('list', { name: 'Affected dates' });
        expect(within(datesList).getAllByRole('listitem')).toHaveLength(2);

        fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));

        await waitFor(() => {
            expect(mocks.update).toHaveBeenCalledWith('ev-series', {
                occurrenceId: 'ev-series__2026-12-28',
                scope: 'all_upcoming',
                expectedUpdatedAtMs: 5555,
                notifyStudents: true,
                canceled: true,
            });
        });
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Scheduled event canceled.');
    });

    it('freezes past occurrences as read-only and lets teacher jump to next upcoming occurrence', () => {
        const onSelectOccurrence = vi.fn();

        render(
            <ScheduleEventModal
                open
                mode="edit"
                initialDate="2026-12-07"
                targets={TARGETS}
                occurrence={RECURRING_OCCURRENCES[0]}
                event={RECURRING_EVENT}
                allOccurrences={RECURRING_OCCURRENCES}
                onClose={vi.fn()}
                onSaved={vi.fn()}
                onSelectOccurrence={onSelectOccurrence}
                nowMs={NOW_MS}
            />,
        );

        expect(screen.getByText(/past occurrence · frozen/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /save changes|review dates|cancel event/i })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /open next upcoming/i }));
        expect(onSelectOccurrence).toHaveBeenCalledWith(RECURRING_OCCURRENCES[2]);
    });

    it('exposes SHARED_CONFLICT message and retries with override:true when Continue anyway is clicked', async () => {
        const conflictErr = Object.assign(
            new Error('Class 8A already has Physics with Ms. Hoa at 09:00.'),
            { code: 'SHARED_CONFLICT' },
        );
        const onSaved = vi.fn();
        const onTrack = vi.fn();
        mocks.create
            .mockRejectedValueOnce(conflictErr)
            .mockResolvedValueOnce({ event: RECURRING_EVENT });

        render(
            <ScheduleEventModal
                open
                mode="create"
                initialDate="2026-12-16"
                targets={TARGETS}
                onClose={vi.fn()}
                onSaved={onSaved}
                onTrackAction={onTrack}
                nowMs={NOW_MS}
            />,
        );

        fireEvent.change(screen.getByLabelText('Event title'), { target: { value: 'Speaking Drill' } });
        fireEvent.change(screen.getByLabelText('Audience'), { target: { value: 'class:cls-8a' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save event' }));

        expect(await screen.findByText('Class 8A already has Physics with Ms. Hoa at 09:00.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Continue anyway' }));

        await waitFor(() => {
            expect(mocks.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
                title: 'Speaking Drill',
                override: true,
            }));
        });
        expect(onTrack).toHaveBeenCalledWith('overrideScheduleConflict', { operation: 'create' });
        expect(onSaved).toHaveBeenCalledTimes(1);
    });
});
