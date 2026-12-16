/**
 * DeskSchedulePlanner — Editorial Warm-Matte desk calendar pad and spiral-bound ruled notes sheet.
 * Combines the ivory month calendar (blank out-of-month slots, sage selection pill, centered
 * activity dots, and dual binder eyelets/wires) bound directly to the rounded ruled notebook below.
 */
import { useMemo, useRef, type KeyboardEvent } from 'react';
import {
    IconArrowUpRight,
    IconChevronLeft,
    IconChevronRight,
    IconPlus,
} from '@tabler/icons-react';
import {
    addVietnamDays,
    type TeacherScheduleOccurrence,
} from '../../services/teacherSchedule.service';
import {
    buildVietnamMonthGrid,
    formatMonthHeading,
    formatVietnamDate,
    getFirstOfVietnamMonth,
    type HomeScheduleDeadline,
    type MonthCalendarCell,
} from '../teacher-schedule/scheduleUtils';
import type { DeskDayAgenda, FanScheduleCardAction } from './teacherHomeModel';

const WEEKDAY_HEADERS = [
    { short: 'Mon', full: 'Monday' },
    { short: 'Tue', full: 'Tuesday' },
    { short: 'Wed', full: 'Wednesday' },
    { short: 'Thu', full: 'Thursday' },
    { short: 'Fri', full: 'Friday' },
    { short: 'Sat', full: 'Saturday' },
    { short: 'Sun', full: 'Sunday' },
] as const;

export interface DeskSchedulePlannerProps {
    readonly monthAnchor: string;
    readonly todayKey: string;
    readonly selectedDay: string;
    readonly agenda: DeskDayAgenda;
    readonly occurrencesByDay: ReadonlyMap<string, readonly TeacherScheduleOccurrence[]>;
    readonly deadlinesByDay: ReadonlyMap<string, readonly HomeScheduleDeadline[]>;
    readonly scheduleStatus: 'loading' | 'ready' | 'error';
    readonly hasSchedulePayload: boolean;
    readonly onShiftMonth: (deltaMonths: number) => void;
    readonly onSelectDay: (dayKey: string) => void;
    readonly onRunAction: (action: FanScheduleCardAction) => void;
    readonly onAddEvent: () => void;
    readonly onOpenFullSchedule: () => void;
    readonly onRetrySchedule: () => void;
}

export function DeskSchedulePlanner({
    monthAnchor,
    todayKey,
    selectedDay,
    agenda,
    occurrencesByDay,
    deadlinesByDay,
    scheduleStatus,
    hasSchedulePayload,
    onShiftMonth,
    onSelectDay,
    onRunAction,
    onAddEvent,
    onOpenFullSchedule,
    onRetrySchedule,
}: DeskSchedulePlannerProps) {
    const gridRef = useRef<HTMLDivElement>(null);
    const monthHeading = useMemo(() => formatMonthHeading(monthAnchor), [monthAnchor]);
    const cells = useMemo(
        () => buildVietnamMonthGrid(monthAnchor, todayKey),
        [monthAnchor, todayKey],
    );
    const weeks = useMemo(() => {
        const rows: MonthCalendarCell[][] = [];
        for (let i = 0; i < cells.length; i += 7) {
            rows.push(cells.slice(i, i + 7));
        }
        return rows;
    }, [cells]);
    const todayMonthAnchor = useMemo(() => getFirstOfVietnamMonth(todayKey), [todayKey]);
    const showTodayJump = selectedDay !== todayKey || monthAnchor !== todayMonthAnchor;

    const handleDayKeyDown = (event: KeyboardEvent<HTMLButtonElement>, dayKey: string) => {
        let deltaDays = 0;
        if (event.key === 'ArrowLeft') deltaDays = -1;
        else if (event.key === 'ArrowRight') deltaDays = 1;
        else if (event.key === 'ArrowUp') deltaDays = -7;
        else if (event.key === 'ArrowDown') deltaDays = 7;
        else return;

        const targetDayKey = addVietnamDays(dayKey, deltaDays);
        const targetBtn = gridRef.current?.querySelector<HTMLButtonElement>(
            `button.desk-cal-day[data-day-key="${targetDayKey}"]`,
        );
        if (targetBtn) {
            event.preventDefault();
            targetBtn.focus();
        }
    };

    const showLoadingNotes =
        scheduleStatus === 'loading' && !hasSchedulePayload && agenda.entries.length === 0;
    const showFatalErrorNotes =
        scheduleStatus === 'error' && !hasSchedulePayload && agenda.entries.length === 0;
    const showInlineErrorNotes = scheduleStatus === 'error' && !showFatalErrorNotes;

    const trailingFillerKind: 'overflow' | 'whisper' | null = useMemo(() => {
        if (agenda.entries.length === 0) return null;
        if (agenda.overflowCount > 0) return 'overflow';
        if (agenda.entries.length % 2 === 1) return 'whisper';
        return null;
    }, [agenda.entries.length, agenda.overflowCount]);

    const needEvenPairBlank =
        trailingFillerKind === 'overflow' && (agenda.entries.length + 1) % 2 === 1;

    return (
        <div className="desk-planner" data-testid="desk-schedule-planner">
            <section className="desk-cal-card" aria-label="Teaching calendar">
                <div className="desk-cal-head">
                    <div className="desk-cal-month-group">
                        <h2 className="desk-cal-month">{monthHeading}</h2>
                        <div className="desk-cal-nav" role="group" aria-label="Change month">
                            <button
                                type="button"
                                className="desk-cal-nav-btn"
                                aria-label="Previous month"
                                onClick={() => onShiftMonth(-1)}
                            >
                                <IconChevronLeft size={15} stroke={1.8} aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className="desk-cal-nav-btn"
                                aria-label="Next month"
                                onClick={() => onShiftMonth(1)}
                            >
                                <IconChevronRight size={15} stroke={1.8} aria-hidden="true" />
                            </button>
                        </div>
                    </div>

                    <div className="desk-cal-actions">
                        {showTodayJump ? (
                            <button
                                type="button"
                                className="desk-cal-action"
                                aria-label="Jump to today"
                                onClick={() => onSelectDay(todayKey)}
                            >
                                Today
                            </button>
                        ) : null}
                        <button
                            type="button"
                            className="desk-cal-action desk-cal-action--add"
                            aria-label="Add event"
                            onClick={onAddEvent}
                        >
                            <IconPlus size={13} stroke={2} aria-hidden="true" />
                            <span>Event</span>
                        </button>
                        <button
                            type="button"
                            className="desk-cal-action"
                            aria-label="Open full schedule"
                            onClick={onOpenFullSchedule}
                        >
                            <span>Full</span>
                            <IconArrowUpRight size={13} stroke={1.9} aria-hidden="true" />
                        </button>
                    </div>
                </div>

                <div className="desk-cal-grid-wrap">
                    <div
                        ref={gridRef}
                        className="desk-cal-grid"
                        role="grid"
                        aria-label={monthHeading}
                    >
                        <div className="desk-cal-weekdays" role="row">
                            {WEEKDAY_HEADERS.map((day) => (
                                <div
                                    key={day.short}
                                    className="desk-cal-dow"
                                    role="columnheader"
                                    aria-label={day.full}
                                >
                                    {day.short}
                                </div>
                            ))}
                        </div>

                        <div className="desk-cal-weeks" role="rowgroup">
                            {weeks.map((week, weekIndex) => (
                                <div
                                    key={week[0]?.dayKey ?? weekIndex}
                                    className="desk-cal-week"
                                    role="row"
                                >
                                    {week.map((cell) => {
                                        if (!cell.isCurrentMonth) {
                                            return (
                                                <div
                                                    key={cell.dayKey}
                                                    className="desk-cal-cell"
                                                    role="gridcell"
                                                >
                                                    <span
                                                        className="desk-cal-empty"
                                                        aria-hidden="true"
                                                    />
                                                </div>
                                            );
                                        }

                                        const dayEvents = occurrencesByDay.get(cell.dayKey);
                                        const dayDeadlines = deadlinesByDay.get(cell.dayKey);
                                        const eventCount = dayEvents?.length ?? 0;
                                        const deadlineCount = dayDeadlines?.length ?? 0;
                                        const totalCount = eventCount + deadlineCount;
                                        const hasOverdue = Boolean(
                                            dayDeadlines?.some((d) => d.isOverdue),
                                        );
                                        const isSelected = cell.dayKey === selectedDay;

                                        const fullLabel = formatVietnamDate(cell.dayKey, {
                                            weekday: 'long',
                                            month: 'long',
                                            day: 'numeric',
                                            year: 'numeric',
                                        });
                                        const summaryParts: string[] = [];
                                        if (eventCount > 0) {
                                            summaryParts.push(
                                                `${eventCount} ${eventCount === 1 ? 'event' : 'events'}`,
                                            );
                                        }
                                        if (deadlineCount > 0) {
                                            summaryParts.push(
                                                `${deadlineCount} ${deadlineCount === 1 ? 'deadline' : 'deadlines'}`,
                                            );
                                        }
                                        const ariaLabel = summaryParts.length > 0
                                            ? `Show schedule for ${fullLabel} (${summaryParts.join(', ')})`
                                            : `Show schedule for ${fullLabel}`;

                                        const classNames = [
                                            'desk-cal-day',
                                            cell.isToday ? 'is-today' : '',
                                            isSelected ? 'is-selected' : '',
                                            totalCount > 0 ? 'has-activity' : '',
                                            hasOverdue ? 'has-overdue' : '',
                                        ]
                                            .filter(Boolean)
                                            .join(' ');

                                        return (
                                            <div
                                                key={cell.dayKey}
                                                className="desk-cal-cell"
                                                role="gridcell"
                                                aria-selected={isSelected}
                                            >
                                                <button
                                                    type="button"
                                                    className={classNames}
                                                    aria-pressed={isSelected}
                                                    aria-current={cell.isToday ? 'date' : undefined}
                                                    aria-label={ariaLabel}
                                                    data-day-key={cell.dayKey}
                                                    onClick={() => onSelectDay(cell.dayKey)}
                                                    onKeyDown={(e) => handleDayKeyDown(e, cell.dayKey)}
                                                >
                                                    <span className="desk-cal-num">
                                                        {cell.dayNumber}
                                                    </span>
                                                    {totalCount > 0 ? (
                                                        <span
                                                            className={`desk-cal-dot${hasOverdue ? ' is-overdue' : ''}`}
                                                            aria-hidden="true"
                                                        />
                                                    ) : null}
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                <div className="desk-cal-rings" aria-hidden="true">
                    <span className="desk-cal-ring desk-cal-ring--left">
                        <span className="desk-cal-eyelet" />
                        <span className="desk-cal-wire" />
                    </span>
                    <span className="desk-cal-ring desk-cal-ring--right">
                        <span className="desk-cal-eyelet" />
                        <span className="desk-cal-wire" />
                    </span>
                </div>
            </section>

            <section
                className="desk-notes-sheet"
                aria-label={`Schedule notes for the ${agenda.ordinalDay}`}
                aria-busy={showLoadingNotes || undefined}
                data-testid="desk-notes-sheet"
            >
                <div className="desk-notes-head">
                    <h3 className="desk-notes-eyebrow" data-testid="desk-notes-heading">
                        {agenda.ordinalHeading}
                    </h3>
                    {agenda.isShowingFallback && agenda.fallbackLabel ? (
                        <span className="desk-notes-context" data-testid="desk-notes-context">
                            {agenda.fallbackLabel}
                        </span>
                    ) : null}
                </div>

                {showLoadingNotes ? (
                    <div className="desk-notes-grid" role="status">
                        <div className="desk-note-cell">
                            <span className="desk-note-whisper">Loading schedule…</span>
                        </div>
                        <div className="desk-note-cell desk-note-cell--filler" aria-hidden="true" />
                    </div>
                ) : showFatalErrorNotes ? (
                    <div className="desk-notes-error" role="alert">
                        <span>Schedule could not be loaded.</span>
                        <button
                            type="button"
                            className="desk-cal-action"
                            onClick={onRetrySchedule}
                        >
                            Retry
                        </button>
                    </div>
                ) : agenda.entries.length === 0 ? (
                    <div className="desk-notes-grid">
                        <div className="desk-note-cell">
                            <button
                                type="button"
                                className="desk-note-trigger desk-note-trigger--add"
                                onClick={onAddEvent}
                            >
                                <span className="desk-note-dot desk-note-dot--sage" aria-hidden="true" />
                                <span className="desk-note-text">
                                    Add an event for the {agenda.ordinalDay}
                                </span>
                            </button>
                        </div>
                        <div className="desk-note-cell">
                            <span className="desk-note-whisper">Remember to prepare materials.</span>
                        </div>
                    </div>
                ) : (
                    <div className="desk-notes-grid">
                        {agenda.entries.map((entry) => (
                            <div
                                key={entry.id}
                                className={`desk-note-cell${entry.isPast ? ' is-past' : ''}`}
                            >
                                <button
                                    type="button"
                                    className="desk-note-trigger"
                                    title={entry.detailTooltip}
                                    onClick={() => onRunAction(entry.primaryAction)}
                                >
                                    <span
                                        className={`desk-note-dot desk-note-dot--${entry.dotTone}`}
                                        aria-hidden="true"
                                    />
                                    <span className="desk-note-text">
                                        <span className="desk-note-time">{entry.timeLabel}</span>
                                        <span className="desk-note-sep" aria-hidden="true"> — </span>
                                        <span className="desk-note-title">{entry.title}</span>
                                    </span>
                                </button>
                                {entry.secondaryAction ? (
                                    <button
                                        type="button"
                                        className="desk-note-edit"
                                        aria-label={`Edit ${entry.title}`}
                                        onClick={() => onRunAction(entry.secondaryAction!)}
                                    >
                                        Edit
                                    </button>
                                ) : null}
                            </div>
                        ))}

                        {trailingFillerKind === 'overflow' ? (
                            <div className="desk-note-cell">
                                <button
                                    type="button"
                                    className="desk-note-trigger desk-note-trigger--more"
                                    onClick={onOpenFullSchedule}
                                >
                                    <span className="desk-note-whisper">
                                        +{agenda.overflowCount} more in full schedule →
                                    </span>
                                </button>
                            </div>
                        ) : null}

                        {trailingFillerKind === 'whisper' || needEvenPairBlank ? (
                            <div className="desk-note-cell">
                                <span className="desk-note-whisper">
                                    Remember to prepare materials.
                                </span>
                            </div>
                        ) : null}
                    </div>
                )}

                {showInlineErrorNotes ? (
                    <div className="desk-notes-inline-error" role="alert">
                        <span>Live schedule failed to load; showing cached deadlines.</span>
                        <button
                            type="button"
                            className="desk-cal-action"
                            onClick={onRetrySchedule}
                        >
                            Retry
                        </button>
                    </div>
                ) : null}
            </section>
        </div>
    );
}
