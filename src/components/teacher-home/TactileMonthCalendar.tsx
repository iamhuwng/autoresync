import { useMemo } from 'react';
import {
    IconArrowUpRight,
    IconChevronLeft,
    IconChevronRight,
    IconPlus,
} from '@tabler/icons-react';
import type { TeacherScheduleOccurrence } from '../../services/teacherSchedule.service';
import {
    buildVietnamMonthGrid,
    formatMonthHeading,
    formatVietnamDate,
    type HomeScheduleDeadline,
} from '../teacher-schedule/scheduleUtils';

const WEEKDAY_HEADERS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

export interface TactileMonthCalendarProps {
    readonly monthAnchor: string;
    readonly todayKey: string;
    readonly selectedDay: string;
    readonly occurrencesByDay: ReadonlyMap<string, readonly TeacherScheduleOccurrence[]>;
    readonly deadlinesByDay: ReadonlyMap<string, readonly HomeScheduleDeadline[]>;
    readonly onShiftMonth: (deltaMonths: number) => void;
    readonly onSelectDay: (dayKey: string) => void;
    readonly onAddEvent: () => void;
    readonly onOpenFullSchedule: () => void;
}

export function TactileMonthCalendar({
    monthAnchor,
    todayKey,
    selectedDay,
    occurrencesByDay,
    deadlinesByDay,
    onShiftMonth,
    onSelectDay,
    onAddEvent,
    onOpenFullSchedule,
}: TactileMonthCalendarProps) {
    const monthHeading = useMemo(() => formatMonthHeading(monthAnchor), [monthAnchor]);
    const cells = useMemo(
        () => buildVietnamMonthGrid(monthAnchor, todayKey),
        [monthAnchor, todayKey],
    );

    return (
        <section className="tactile-cal-card" aria-label="Teaching calendar">
            <div className="tactile-cal-head">
                <div className="tactile-cal-month-group">
                    <h2>{monthHeading}</h2>
                    <div className="tactile-cal-nav" role="group" aria-label="Change month">
                        <button
                            type="button"
                            className="tactile-icon-btn"
                            aria-label="Previous month"
                            onClick={() => onShiftMonth(-1)}
                        >
                            <IconChevronLeft size={15} stroke={1.9} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className="tactile-icon-btn"
                            aria-label="Next month"
                            onClick={() => onShiftMonth(1)}
                        >
                            <IconChevronRight size={15} stroke={1.9} aria-hidden="true" />
                        </button>
                    </div>
                </div>
                <div className="tactile-cal-actions">
                    <button
                        type="button"
                        className="tactile-btn tactile-btn--sage"
                        aria-label="Add event"
                        onClick={onAddEvent}
                    >
                        <IconPlus size={13} stroke={2.1} aria-hidden="true" />
                        <span>Event</span>
                    </button>
                    <button
                        type="button"
                        className="tactile-link-btn"
                        aria-label="Open full schedule"
                        onClick={onOpenFullSchedule}
                    >
                        <span>Full</span>
                        <IconArrowUpRight size={14} stroke={1.9} aria-hidden="true" />
                    </button>
                </div>
            </div>

            <div className="tactile-cal-grid" role="grid" aria-label={monthHeading}>
                <div className="tactile-cal-row tactile-cal-row--head" role="row">
                    {WEEKDAY_HEADERS.map((day) => (
                        <div key={day} className="tactile-cal-dow" role="columnheader">
                            {day}
                        </div>
                    ))}
                </div>
                <div className="tactile-cal-days" role="rowgroup">
                    {cells.map((cell) => {
                        const eventCount = occurrencesByDay.get(cell.dayKey)?.length ?? 0;
                        const deadlineCount = deadlinesByDay.get(cell.dayKey)?.length ?? 0;
                        const isSelected = cell.dayKey === selectedDay;
                        const fullLabel = formatVietnamDate(cell.dayKey, {
                            weekday: 'long',
                            month: 'long',
                            day: 'numeric',
                            year: 'numeric',
                        });
                        const summaryParts: string[] = [];
                        if (eventCount > 0) {
                            summaryParts.push(`${eventCount} ${eventCount === 1 ? 'event' : 'events'}`);
                        }
                        if (deadlineCount > 0) {
                            summaryParts.push(`${deadlineCount} ${deadlineCount === 1 ? 'deadline' : 'deadlines'}`);
                        }
                        const ariaLabel = summaryParts.length > 0
                            ? `Show schedule for ${fullLabel} (${summaryParts.join(', ')})`
                            : `Show schedule for ${fullLabel}`;

                        const classNames = [
                            'tactile-cal-day',
                            !cell.isCurrentMonth ? 'is-out' : '',
                            cell.isToday ? 'is-today' : '',
                            isSelected ? 'is-selected' : '',
                            eventCount > 0 ? 'has-event' : '',
                            deadlineCount > 0 ? 'has-deadline' : '',
                        ]
                            .filter(Boolean)
                            .join(' ');

                        return (
                            <button
                                key={cell.dayKey}
                                type="button"
                                className={classNames}
                                aria-pressed={isSelected}
                                aria-current={cell.isToday ? 'date' : undefined}
                                aria-label={ariaLabel}
                                data-day-key={cell.dayKey}
                                onClick={() => onSelectDay(cell.dayKey)}
                            >
                                <span>{cell.dayNumber}</span>
                            </button>
                        );
                    })}
                </div>
            </div>
        </section>
    );
}
