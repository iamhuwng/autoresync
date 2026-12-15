import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TeacherSchedulePage from './TeacherSchedulePage';
import {
    formatMonthHeading,
    getMondayOfVietnamWeek,
    getTodayVietnamKey,
    shiftVietnamMonth,
} from '../components/teacher-schedule/scheduleUtils';

const mocks = vi.hoisted(() => ({
    auth: {
        user: { uid: 'teacher-1', displayName: 'Ms. Lan' },
        profile: { role: 'teacher', displayName: 'Ms. Lan' },
        logout: vi.fn(),
    },
    navigate: vi.fn(),
    track: vi.fn(),
    fetchSchedule: vi.fn(),
    createSchedule: vi.fn(),
    updateSchedule: vi.fn(),
    toastSuccess: vi.fn(),
    toastWarning: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({ useAuth: () => mocks.auth }));
vi.mock('../hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo: mocks.navigate }) }));
vi.mock('../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: mocks.track }) }));
vi.mock('../services/teacherSchedule.service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../services/teacherSchedule.service')>();
    return {
        ...actual,
        fetchTeacherSchedule: mocks.fetchSchedule,
        createTeacherScheduleEvent: mocks.createSchedule,
        updateTeacherScheduleEvent: mocks.updateSchedule,
    };
});
vi.mock('../components/navigation', () => ({
    TeacherHeader: ({ pageTitle }: { pageTitle: string }) => <header><h1>{pageTitle}</h1></header>,
}));
vi.mock('../components/modern/ToastNotification', () => ({
    toast: {
        success: mocks.toastSuccess,
        warning: mocks.toastWarning,
        error: mocks.toastError,
    },
}));

describe('TeacherSchedulePage', () => {
    const todayKey = getTodayVietnamKey();
    const mondayKey = getMondayOfVietnamWeek(todayKey);

    const recurringEvent = {
        eventId: 'ev-rec-1',
        teacherId: 'teacher-1',
        title: 'IELTS Speaking Lab',
        localDate: mondayKey,
        startMinute: 15 * 60,
        durationMinutes: 60,
        target: { kind: 'class' as const, id: 'cls-8a', label: 'Class 8A' },
        recurrence: { frequency: 'weekly' as const, maxOccurrences: 3 },
        canceled: false,
        notifyStudents: true,
        createdAtMs: 100,
        updatedAtMs: 900,
    };

    const upcomingOccurrence = {
        occurrenceId: `ev-rec-1__${todayKey}`,
        eventId: 'ev-rec-1',
        teacherId: 'teacher-1',
        title: 'IELTS Speaking Lab',
        localDate: todayKey,
        startMinute: 15 * 60,
        durationMinutes: 60,
        startAtMs: Date.now() + 7_200_000,
        endAtMs: Date.now() + 10_800_000,
        target: recurringEvent.target,
        isPast: false,
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.auth.user = { uid: 'teacher-1', displayName: 'Ms. Lan' };
        mocks.auth.profile = { role: 'teacher', displayName: 'Ms. Lan' };
        mocks.fetchSchedule.mockResolvedValue({
            teacherId: 'teacher-1',
            events: [recurringEvent],
            occurrences: [upcomingOccurrence],
            targets: [
                { kind: 'private' },
                { kind: 'class', id: 'cls-8a', label: 'Class 8A' },
            ],
            updatedAtMs: 900,
        });
    });

    it('renders full Monday-first Week view, navigates weeks, and manages recurring series', async () => {
        render(<TeacherSchedulePage />);

        const matches = await screen.findAllByText('IELTS Speaking Lab');
        expect(matches.length).toBeGreaterThanOrEqual(1);
        expect(screen.getByRole('heading', { level: 1, name: 'Teaching schedule' })).toBeInTheDocument();

        // Recurring series section displays the active series and opens shared modal on Manage.
        expect(screen.getByRole('heading', { name: /recurring series/i })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Manage IELTS Speaking Lab' }));
        expect(screen.getByRole('heading', { name: 'Edit scheduled event' })).toBeInTheDocument();
        expect(screen.queryByLabelText('Audience')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        // Period navigation advances and returns to Today cleanly.
        fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
        expect(mocks.track).toHaveBeenCalledWith('navigateSchedulePeriod', { direction: 'next', view: 'week' });
        fireEvent.click(screen.getByRole('button', { name: 'Today' }));
        expect(mocks.track).toHaveBeenCalledWith('navigateSchedulePeriod', { direction: 'today', view: 'week' });
    });

    it('renders a real Month calendar matrix with month stepping and selected day agenda', async () => {
        render(<TeacherSchedulePage />);
        await screen.findAllByText('IELTS Speaking Lab');

        fireEvent.click(screen.getByRole('button', { name: 'Month' }));
        expect(mocks.track).toHaveBeenCalledWith('changeScheduleView', { view: 'month' });

        const currentMonthLabel = formatMonthHeading(todayKey);
        expect(screen.getByRole('heading', { level: 2, name: currentMonthLabel })).toBeInTheDocument();
        const monthRegion = screen.getByRole('region', { name: currentMonthLabel });
        const monthCells = monthRegion.querySelectorAll('.teacher-schedule-month-cell');
        expect(monthCells.length === 35 || monthCells.length === 42).toBe(true);

        // Selected day agenda shows today's event below the calendar.
        const agenda = screen.getByRole('region', { name: 'Selected day agenda' });
        expect(agenda).toHaveTextContent('IELTS Speaking Lab');

        // Step to next month and verify real calendar heading changes.
        const nextMonthLabel = formatMonthHeading(shiftVietnamMonth(todayKey, 1));
        fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
        expect(screen.getByRole('heading', { level: 2, name: nextMonthLabel })).toBeInTheDocument();
    });

    it('opens shared create modal from Add event with named target picklist and handles error retry', async () => {
        mocks.fetchSchedule
            .mockRejectedValueOnce(new Error('network'))
            .mockResolvedValueOnce({
                teacherId: 'teacher-1',
                events: [],
                occurrences: [],
                targets: [{ kind: 'private' }, { kind: 'class', id: 'cls-8a', label: 'Class 8A' }],
                updatedAtMs: 1,
            });

        render(<TeacherSchedulePage />);
        await screen.findByText('Your schedule could not be loaded.');
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(mocks.track).toHaveBeenCalledWith('retrySchedule');

        await waitFor(() => expect(screen.queryByText('Your schedule could not be loaded.')).not.toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Add event' }));
        expect(screen.getByRole('heading', { name: 'New scheduled event' })).toBeInTheDocument();
        expect(screen.queryByLabelText(/audience id/i)).not.toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'Class 8A' })).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'Private (only me)' })).toBeInTheDocument();
    });

    it('drops stale schedule responses after switching accounts', async () => {
        let resolveOld!: (value: unknown) => void;
        mocks.fetchSchedule
            .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
            .mockResolvedValueOnce({
                teacherId: 'teacher-2',
                events: [],
                occurrences: [],
                targets: [{ kind: 'private' }],
                updatedAtMs: 2,
            });

        const view = render(<TeacherSchedulePage />);
        mocks.auth.user = { uid: 'teacher-2', displayName: 'Mr. Nam' };
        mocks.auth.profile = { role: 'teacher', displayName: 'Mr. Nam' };
        view.rerender(<TeacherSchedulePage />);

        await waitFor(() => expect(mocks.fetchSchedule).toHaveBeenCalledTimes(2));
        await act(async () => {
            resolveOld({
                teacherId: 'teacher-1',
                events: [recurringEvent],
                occurrences: [upcomingOccurrence],
                targets: [{ kind: 'private' }],
                updatedAtMs: 900,
            });
        });

        expect(screen.queryByText('IELTS Speaking Lab')).not.toBeInTheDocument();
    });
});
