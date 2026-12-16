import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TeacherScheduleOccurrence } from '../../services/teacherSchedule.service';
import type { HomeScheduleDeadline } from '../teacher-schedule/scheduleUtils';
import { DeskSchedulePlanner } from './DeskSchedulePlanner';
import { buildDeskDayAgenda } from './teacherHomeModel';

afterEach(() => {
    cleanup();
});

const SAMPLE_OCCURRENCES: TeacherScheduleOccurrence[] = [
    {
        occurrenceId: 'ev-reading__2026-12-17',
        eventId: 'ev-reading',
        teacherId: 't1',
        title: 'IELTS Reading class',
        localDate: '2026-12-17',
        startMinute: 540,
        durationMinutes: 90,
        startAtMs: new Date('2026-12-17T09:00:00+07:00').getTime(),
        endAtMs: new Date('2026-12-17T10:30:00+07:00').getTime(),
        target: { kind: 'class', id: 'cls-1', label: 'IELTS 6.5' },
        isPast: false,
    },
    {
        occurrenceId: 'ev-speaking__2026-12-17',
        eventId: 'ev-speaking',
        teacherId: 't1',
        title: 'Speaking practice',
        localDate: '2026-12-17',
        startMinute: 1170,
        durationMinutes: 60,
        startAtMs: new Date('2026-12-17T19:30:00+07:00').getTime(),
        endAtMs: new Date('2026-12-17T20:30:00+07:00').getTime(),
        target: { kind: 'private' },
        isPast: false,
    },
];

const SAMPLE_DEADLINES: HomeScheduleDeadline[] = [
    {
        homeworkId: 'hw-writing',
        title: 'Review writing assignments',
        dueDateMs: new Date('2026-12-17T14:00:00+07:00').getTime(),
        localDate: '2026-12-17',
        dueTimeLabel: '14:00',
        targetLabel: 'IELTS 6.5',
        isOverdue: false,
    },
];

describe('DeskSchedulePlanner', () => {
    it('renders blank out-of-month slots, Day Hero editorial spread, and clickable ruled notes', () => {
        const nowMs = new Date('2026-12-17T08:00:00+07:00').getTime();
        const onSelectDay = vi.fn();
        const onShiftMonth = vi.fn();
        const onRunAction = vi.fn();
        const onAddEvent = vi.fn();
        const onOpenFullSchedule = vi.fn();

        const agenda = buildDeskDayAgenda({
            selectedDay: '2026-12-17',
            todayKey: '2026-12-17',
            nowMs,
            occurrences: SAMPLE_OCCURRENCES,
            deadlines: SAMPLE_DEADLINES,
            homeworkRows: [],
            classes: [],
        });

        const occurrencesByDay = new Map<string, TeacherScheduleOccurrence[]>([
            ['2026-12-17', SAMPLE_OCCURRENCES],
        ]);
        const deadlinesByDay = new Map<string, HomeScheduleDeadline[]>([
            ['2026-12-17', SAMPLE_DEADLINES],
        ]);

        const { container } = render(
            <DeskSchedulePlanner
                monthAnchor="2026-12-01"
                todayKey="2026-12-17"
                selectedDay="2026-12-17"
                agenda={agenda}
                occurrencesByDay={occurrencesByDay}
                deadlinesByDay={deadlinesByDay}
                scheduleStatus="ready"
                hasSchedulePayload
                onShiftMonth={onShiftMonth}
                onSelectDay={onSelectDay}
                onRunAction={onRunAction}
                onAddEvent={onAddEvent}
                onOpenFullSchedule={onOpenFullSchedule}
                onRetrySchedule={vi.fn()}
            />,
        );

        // December 2026 has 31 days; leading Monday and trailing Fri-Sun slots must be empty (no adjacent-month buttons)
        const grid = screen.getByRole('grid', { name: 'December 2026' });
        expect(grid.querySelectorAll('[role="columnheader"]')).toHaveLength(7);
        expect(grid.querySelectorAll('[role="gridcell"]')).toHaveLength(35);
        const dayButtons = container.querySelectorAll('button.desk-cal-day');
        expect(dayButtons).toHaveLength(31);
        expect(container.querySelectorAll('.desk-cal-empty')).toHaveLength(4);
        expect(container.querySelector('[data-day-key="2026-11-30"]')).toBeNull();
        expect(container.querySelector('[data-day-key="2027-01-01"]')).toBeNull();

        // Keyboard arrow navigation within the grid moves focus across days
        const dec17 = container.querySelector<HTMLButtonElement>('[data-day-key="2026-12-17"]')!;
        dec17.focus();
        fireEvent.keyDown(dec17, { key: 'ArrowRight' });
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2026-12-18');
        fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2026-12-25');

        // Ruled notes heading (and no redundant Day Hero column)
        expect(screen.queryByText('A day to make progress.')).toBeNull();
        expect(screen.getByTestId('desk-notes-heading').textContent).toBe('NOTES FOR THE 17TH');
        expect(screen.getByText('Remember to prepare materials.')).toBeTruthy();

        // Day selection and month controls
        fireEvent.click(container.querySelector('[data-day-key="2026-12-22"]')!);
        expect(onSelectDay).toHaveBeenCalledWith('2026-12-22');

        fireEvent.click(screen.getByLabelText('Previous month'));
        fireEvent.click(screen.getByLabelText('Next month'));
        expect(onShiftMonth).toHaveBeenNthCalledWith(1, -1);
        expect(onShiftMonth).toHaveBeenNthCalledWith(2, 1);

        // Utility controls (+ Event, Full)
        fireEvent.click(screen.getByLabelText('Add event'));
        expect(onAddEvent).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByLabelText('Open full schedule'));
        expect(onOpenFullSchedule).toHaveBeenCalledTimes(1);

        // Clicking notes runs primary and secondary actions
        fireEvent.click(screen.getByText('IELTS Reading class'));
        expect(onRunAction).toHaveBeenLastCalledWith({
            kind: 'openClass',
            label: 'Open class',
            classId: 'cls-1',
        });

        fireEvent.click(screen.getByLabelText('Edit IELTS Reading class'));
        expect(onRunAction).toHaveBeenLastCalledWith({
            kind: 'editEvent',
            label: 'Edit',
            occurrence: SAMPLE_OCCURRENCES[0],
        });

        fireEvent.click(screen.getByText('Review writing assignments'));
        expect(onRunAction).toHaveBeenLastCalledWith({
            kind: 'openHomework',
            label: 'Inspect homework',
            homeworkId: 'hw-writing',
        });
    });

    it('renders loading, error retry, and empty-day add states honestly', () => {
        const nowMs = new Date('2026-12-17T08:00:00+07:00').getTime();
        const emptyAgenda = buildDeskDayAgenda({
            selectedDay: '2026-12-17',
            todayKey: '2026-12-17',
            nowMs,
            occurrences: [],
            deadlines: [],
            homeworkRows: [],
            classes: [],
        });

        const onRetrySchedule = vi.fn();
        const onAddEvent = vi.fn();

        const { rerender } = render(
            <DeskSchedulePlanner
                monthAnchor="2026-12-01"
                todayKey="2026-12-17"
                selectedDay="2026-12-17"
                agenda={emptyAgenda}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="loading"
                hasSchedulePayload={false}
                onShiftMonth={vi.fn()}
                onSelectDay={vi.fn()}
                onRunAction={vi.fn()}
                onAddEvent={onAddEvent}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={onRetrySchedule}
            />,
        );

        expect(screen.getByRole('status').textContent).toContain('Loading schedule');

        rerender(
            <DeskSchedulePlanner
                monthAnchor="2026-12-01"
                todayKey="2026-12-17"
                selectedDay="2026-12-17"
                agenda={emptyAgenda}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="error"
                hasSchedulePayload={false}
                onShiftMonth={vi.fn()}
                onSelectDay={vi.fn()}
                onRunAction={vi.fn()}
                onAddEvent={onAddEvent}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={onRetrySchedule}
            />,
        );

        expect(screen.getByRole('alert').textContent).toContain('Schedule could not be loaded.');
        fireEvent.click(screen.getByText('Retry'));
        expect(onRetrySchedule).toHaveBeenCalledTimes(1);

        rerender(
            <DeskSchedulePlanner
                monthAnchor="2026-12-01"
                todayKey="2026-12-17"
                selectedDay="2026-12-17"
                agenda={emptyAgenda}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="ready"
                hasSchedulePayload
                onShiftMonth={vi.fn()}
                onSelectDay={vi.fn()}
                onRunAction={vi.fn()}
                onAddEvent={onAddEvent}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={onRetrySchedule}
            />,
        );

        fireEvent.click(screen.getByText('Add an event for the 17th'));
        expect(onAddEvent).toHaveBeenCalledTimes(1);
    });
});
