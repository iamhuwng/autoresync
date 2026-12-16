import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TeacherScheduleOccurrence } from '../../services/teacherSchedule.service';
import type { HomeScheduleDeadline } from '../teacher-schedule/scheduleUtils';
import { DeskSchedulePlanner } from './DeskSchedulePlanner';
import { buildDeskDayAgenda } from './teacherHomeModel';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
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
    it('renders accessible blank-padded calendar grid, 2 notes per slide, wheel cycling, and vertical dot rail', () => {
        let nowCursor = 1_700_000_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => nowCursor);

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

        // December 2026 has 31 days; leading Monday and trailing Fri-Sun slots must be empty
        const grid = screen.getByRole('grid', { name: 'December 2026' });
        expect(grid.querySelectorAll('[role="columnheader"]')).toHaveLength(7);
        expect(grid.querySelectorAll('[role="gridcell"]')).toHaveLength(35);
        expect(container.querySelectorAll('button.desk-cal-day')).toHaveLength(31);
        expect(container.querySelectorAll('.desk-cal-empty')).toHaveLength(4);
        expect(container.querySelector('[data-day-key="2026-11-30"]')).toBeNull();
        expect(container.querySelector('[data-day-key="2027-01-01"]')).toBeNull();

        // Roving tabindex: exactly one tabbable day button in the month grid (initially selectedDay)
        const allDayButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('button.desk-cal-day'));
        expect(allDayButtons.filter((btn) => btn.tabIndex === 0)).toHaveLength(1);
        expect(allDayButtons.find((btn) => btn.tabIndex === 0)?.getAttribute('data-day-key')).toBe('2026-12-17');

        // Keyboard arrow, Home/End, and PageDown navigation within the grid moves focus and updates roving tabIndex
        const dec17 = container.querySelector<HTMLButtonElement>('[data-day-key="2026-12-17"]')!;
        act(() => {
            dec17.focus();
        });
        fireEvent.keyDown(dec17, { key: 'ArrowRight' });
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2026-12-18');
        expect(document.activeElement?.getAttribute('tabindex')).toBe('0');
        fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2026-12-25');
        fireEvent.keyDown(document.activeElement!, { key: 'Home' });
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2026-12-21');
        fireEvent.keyDown(document.activeElement!, { key: 'End' });
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2026-12-27');

        // 3 notes -> 2 slides (Slide 1 has 2 notes: IELTS Reading + Review writing; Slide 2 has Speaking practice)
        expect(screen.getByTestId('desk-notes-heading').textContent).toBe('NOTES FOR THE 17TH');
        const frontSlide = screen.getByTestId('desk-note-front');
        expect(frontSlide.textContent).toContain('IELTS Reading class');
        expect(frontSlide.textContent).toContain('Review writing assignments');
        const dotsRail = screen.getByTestId('desk-notes-dots');
        const dotButtons = dotsRail.querySelectorAll('button.desk-notes-dot');
        expect(dotButtons).toHaveLength(2);
        expect(dotButtons[0].getAttribute('aria-current')).toBe('step');

        // Wheel UP at Slide 0 passes through to page scroll (does NOT trap scroll)
        const stackShell = screen.getByTestId('desk-notes-stack');
        const wheelUpAtTop = new WheelEvent('wheel', { deltaY: -80, bubbles: true, cancelable: true });
        act(() => {
            stackShell.dispatchEvent(wheelUpAtTop);
        });
        expect(wheelUpAtTop.defaultPrevented).toBe(false);

        // Wheel DOWN from Slide 0 cycles to Slide 2 (Speaking practice + whisper filler)
        const wheelDown = new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true });
        act(() => {
            stackShell.dispatchEvent(wheelDown);
        });
        expect(wheelDown.defaultPrevented).toBe(true);
        expect(screen.getByTestId('desk-note-front').textContent).toContain('Speaking practice');
        expect(screen.getByTestId('desk-note-front').textContent).toContain('Remember to prepare materials.');
        expect(dotsRail.querySelectorAll('button.desk-notes-dot')[1].getAttribute('aria-current')).toBe('step');

        // Wheel DOWN at Last Slide passes through to page scroll (does NOT trap scroll)
        nowCursor += 300;
        const wheelDownAtBottom = new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true });
        act(() => {
            stackShell.dispatchEvent(wheelDownAtBottom);
        });
        expect(wheelDownAtBottom.defaultPrevented).toBe(false);

        // Wheel UP from Slide 2 returns to Slide 1
        nowCursor += 300;
        const wheelUp = new WheelEvent('wheel', { deltaY: -80, bubbles: true, cancelable: true });
        act(() => {
            stackShell.dispatchEvent(wheelUp);
        });
        expect(wheelUp.defaultPrevented).toBe(true);
        expect(screen.getByTestId('desk-note-front').textContent).toContain('IELTS Reading class');

        // Primary & secondary actions on Slide 1
        fireEvent.click(screen.getByLabelText('Open class → IELTS Reading class'));
        expect(onRunAction).toHaveBeenLastCalledWith({
            kind: 'openClass',
            label: 'Open class →',
            classId: 'cls-1',
        });

        fireEvent.click(screen.getByLabelText('Edit IELTS Reading class'));
        expect(onRunAction).toHaveBeenLastCalledWith({
            kind: 'editEvent',
            label: 'Edit',
            occurrence: SAMPLE_OCCURRENCES[0],
        });

        // Day selection, month shift, and utility actions
        fireEvent.click(container.querySelector('[data-day-key="2026-12-22"]')!);
        expect(onSelectDay).toHaveBeenCalledWith('2026-12-22');
        fireEvent.click(screen.getByLabelText('Previous month'));
        fireEvent.click(screen.getByLabelText('Next month'));
        expect(onShiftMonth).toHaveBeenNthCalledWith(1, -1);
        expect(onShiftMonth).toHaveBeenNthCalledWith(2, 1);
        fireEvent.click(screen.getByLabelText('Add event'));
        expect(onAddEvent).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByLabelText('Open full schedule'));
        expect(onOpenFullSchedule).toHaveBeenCalledTimes(1);
    });

    it('caps vertical dots at 4 slides (8 visible notes) and hides dots for <= 2 notes', () => {
        const nowMs = new Date('2026-12-17T08:00:00+07:00').getTime();
        const manyDeadlines: HomeScheduleDeadline[] = Array.from({ length: 10 }, (_, index) => ({
            homeworkId: `hw-${index + 1}`,
            title: `Overdue Task ${index + 1}`,
            dueDateMs: new Date(`2026-12-${String(index + 1).padStart(2, '0')}T12:00:00+07:00`).getTime(),
            localDate: `2026-12-${String(index + 1).padStart(2, '0')}`,
            dueTimeLabel: '12:00',
            targetLabel: 'Grade 9',
            isOverdue: true,
        }));

        const manyAgenda = buildDeskDayAgenda({
            selectedDay: '2026-12-17',
            todayKey: '2026-12-17',
            nowMs,
            occurrences: [],
            deadlines: manyDeadlines,
            homeworkRows: [],
            classes: [],
        });

        const { rerender } = render(
            <DeskSchedulePlanner
                monthAnchor="2026-12-01"
                todayKey="2026-12-17"
                selectedDay="2026-12-17"
                agenda={manyAgenda}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="ready"
                hasSchedulePayload
                onShiftMonth={vi.fn()}
                onSelectDay={vi.fn()}
                onRunAction={vi.fn()}
                onAddEvent={vi.fn()}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={vi.fn()}
            />,
        );

        expect(screen.getByTestId('desk-notes-dots').querySelectorAll('button.desk-notes-dot')).toHaveLength(4);
        expect(screen.getByText('+2 more →')).toBeTruthy();

        const twoNoteAgenda = buildDeskDayAgenda({
            selectedDay: '2026-12-17',
            todayKey: '2026-12-17',
            nowMs,
            occurrences: SAMPLE_OCCURRENCES,
            deadlines: [],
            homeworkRows: [],
            classes: [],
        });

        rerender(
            <DeskSchedulePlanner
                monthAnchor="2026-12-01"
                todayKey="2026-12-17"
                selectedDay="2026-12-17"
                agenda={twoNoteAgenda}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="ready"
                hasSchedulePayload
                onShiftMonth={vi.fn()}
                onSelectDay={vi.fn()}
                onRunAction={vi.fn()}
                onAddEvent={vi.fn()}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={vi.fn()}
            />,
        );

        expect(screen.queryByTestId('desk-notes-dots')).toBeNull();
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

    it('supports cross-month ArrowRight and PageDown keyboard focus continuity', () => {
        const nowMs = new Date('2026-12-31T08:00:00+07:00').getTime();
        const emptyAgenda = buildDeskDayAgenda({
            selectedDay: '2026-12-31',
            todayKey: '2026-12-31',
            nowMs,
            occurrences: [],
            deadlines: [],
            homeworkRows: [],
            classes: [],
        });

        const onSelectDay = vi.fn();
        const onShiftMonth = vi.fn();

        const { container, rerender } = render(
            <DeskSchedulePlanner
                monthAnchor="2026-12-01"
                todayKey="2026-12-31"
                selectedDay="2026-12-31"
                agenda={emptyAgenda}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="ready"
                hasSchedulePayload
                onShiftMonth={onShiftMonth}
                onSelectDay={onSelectDay}
                onRunAction={vi.fn()}
                onAddEvent={vi.fn()}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={vi.fn()}
            />,
        );

        const dec31 = container.querySelector<HTMLButtonElement>('[data-day-key="2026-12-31"]')!;
        act(() => {
            dec31.focus();
        });
        fireEvent.keyDown(dec31, { key: 'ArrowRight' });
        expect(onSelectDay).toHaveBeenCalledWith('2027-01-01');

        // Parent shifts monthAnchor in response -> focus transfers cleanly to 2027-01-01
        rerender(
            <DeskSchedulePlanner
                monthAnchor="2027-01-01"
                todayKey="2026-12-31"
                selectedDay="2027-01-01"
                agenda={{ ...emptyAgenda, selectedDay: '2027-01-01' }}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="ready"
                hasSchedulePayload
                onShiftMonth={onShiftMonth}
                onSelectDay={onSelectDay}
                onRunAction={vi.fn()}
                onAddEvent={vi.fn()}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={vi.fn()}
            />,
        );
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2027-01-01');

        // PageDown from Jan 31 clamps cleanly to Feb 28
        const jan31 = container.querySelector<HTMLButtonElement>('[data-day-key="2027-01-31"]')!;
        act(() => {
            jan31.focus();
        });
        fireEvent.keyDown(jan31, { key: 'PageDown' });
        expect(onShiftMonth).toHaveBeenCalledWith(1);

        rerender(
            <DeskSchedulePlanner
                monthAnchor="2027-02-01"
                todayKey="2026-12-31"
                selectedDay="2027-01-01"
                agenda={{ ...emptyAgenda, selectedDay: '2027-01-01' }}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="ready"
                hasSchedulePayload
                onShiftMonth={onShiftMonth}
                onSelectDay={onSelectDay}
                onRunAction={vi.fn()}
                onAddEvent={vi.fn()}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={vi.fn()}
            />,
        );
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2027-02-28');

        // Activating Today from another month restores keyboard focus onto todayKey once the grid switches back
        fireEvent.click(screen.getByLabelText('Jump to today'));
        expect(onSelectDay).toHaveBeenCalledWith('2026-12-31');

        rerender(
            <DeskSchedulePlanner
                monthAnchor="2026-12-01"
                todayKey="2026-12-31"
                selectedDay="2026-12-31"
                agenda={emptyAgenda}
                occurrencesByDay={new Map()}
                deadlinesByDay={new Map()}
                scheduleStatus="ready"
                hasSchedulePayload
                onShiftMonth={onShiftMonth}
                onSelectDay={onSelectDay}
                onRunAction={vi.fn()}
                onAddEvent={vi.fn()}
                onOpenFullSchedule={vi.fn()}
                onRetrySchedule={vi.fn()}
            />,
        );
        expect(document.activeElement?.getAttribute('data-day-key')).toBe('2026-12-31');
    });
});
