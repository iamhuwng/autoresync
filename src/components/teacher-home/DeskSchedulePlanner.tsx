/**
 * DeskSchedulePlanner — Unified Tactile Desk calendar pad bound to a full-width stacked ruled note deck.
 * Exports DeskCalendarCard and DeskNotesDeck so TeacherHomePage can place Calendar + DecisionInbox on
 * row 1 and span DeskNotesDeck full-width underneath on desktop while keeping Calendar -> Notes stacked
 * on tablet/mobile. DeskSchedulePlanner composes both for standalone/test usage.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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
import type { DeskDayAgenda, DeskNoteEntry, FanScheduleCardAction } from './teacherHomeModel';

const WEEKDAY_HEADERS = [
    { short: 'Mon', full: 'Monday' },
    { short: 'Tue', full: 'Tuesday' },
    { short: 'Wed', full: 'Wednesday' },
    { short: 'Thu', full: 'Thursday' },
    { short: 'Fri', full: 'Friday' },
    { short: 'Sat', full: 'Saturday' },
    { short: 'Sun', full: 'Sunday' },
] as const;

const MAX_STACK_SLIDES = 4;
const NOTES_PER_SLIDE = 2;
const MAX_VISIBLE_NOTES = MAX_STACK_SLIDES * NOTES_PER_SLIDE;
const WHEEL_STEP_THRESHOLD = 24;
const WHEEL_COOLDOWN_MS = 220;
const WHEEL_IDLE_RESET_MS = 160;

export interface DeskCalendarCardProps {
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

export interface DeskNotesDeckProps {
    readonly agenda: DeskDayAgenda;
    readonly scheduleStatus: 'loading' | 'ready' | 'error';
    readonly hasSchedulePayload: boolean;
    readonly onRunAction: (action: FanScheduleCardAction) => void;
    readonly onAddEvent: () => void;
    readonly onOpenFullSchedule: () => void;
    readonly onRetrySchedule: () => void;
}

export type DeskSchedulePlannerProps = DeskCalendarCardProps & DeskNotesDeckProps;

export function DeskCalendarCard({
    monthAnchor,
    todayKey,
    selectedDay,
    occurrencesByDay,
    deadlinesByDay,
    onShiftMonth,
    onSelectDay,
    onAddEvent,
    onOpenFullSchedule,
}: DeskCalendarCardProps) {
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

    return (
        <section className="desk-cal-card" aria-label="Teaching calendar" data-testid="desk-cal-card">
            <div className="desk-cal-head">
                <div className="desk-cal-month-group">
                    <h2 className="desk-cal-month">{monthHeading}</h2>
                    <div className="desk-cal-nav" role="group" aria-label="Change month">
                        <button
                            type="button"
                            className="tactile-icon-btn desk-cal-nav-btn"
                            aria-label="Previous month"
                            onClick={() => onShiftMonth(-1)}
                        >
                            <IconChevronLeft size={15} stroke={1.9} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className="tactile-icon-btn desk-cal-nav-btn"
                            aria-label="Next month"
                            onClick={() => onShiftMonth(1)}
                        >
                            <IconChevronRight size={15} stroke={1.9} aria-hidden="true" />
                        </button>
                    </div>
                </div>

                <div className="desk-cal-actions">
                    {showTodayJump ? (
                        <button
                            type="button"
                            className="tactile-link-btn"
                            aria-label="Jump to today"
                            onClick={() => onSelectDay(todayKey)}
                        >
                            Today
                        </button>
                    ) : null}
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
    );
}

export function DeskNotesDeck({
    agenda,
    scheduleStatus,
    hasSchedulePayload,
    onRunAction,
    onAddEvent,
    onOpenFullSchedule,
    onRetrySchedule,
}: DeskNotesDeckProps) {
    const noteStackRef = useRef<HTMLDivElement>(null);
    const wheelAccumRef = useRef(0);
    const lastWheelStepAtRef = useRef(0);
    const lastWheelEventAtRef = useRef(0);

    const visibleEntries = useMemo(
        () => agenda.entries.slice(0, MAX_VISIBLE_NOTES),
        [agenda.entries],
    );
    const slides = useMemo(() => {
        const grouped: DeskNoteEntry[][] = [];
        for (let i = 0; i < visibleEntries.length; i += NOTES_PER_SLIDE) {
            grouped.push(visibleEntries.slice(i, i + NOTES_PER_SLIDE));
        }
        return grouped;
    }, [visibleEntries]);
    const slideCount = slides.length;
    const totalOverflowCount =
        agenda.overflowCount + Math.max(0, agenda.entries.length - MAX_VISIBLE_NOTES);

    const stackKey = `${agenda.selectedDay}|${visibleEntries.map((entry) => entry.id).join(',')}`;
    const [activeState, setActiveState] = useState<{ key: string; index: number }>({
        key: stackKey,
        index: 0,
    });
    const activeIndex =
        slideCount > 0 && activeState.key === stackKey
            ? ((activeState.index % slideCount) + slideCount) % slideCount
            : 0;

    const selectSlideIndex = useCallback(
        (nextIndex: number) => {
            if (slideCount <= 1) return;
            const normalized = ((nextIndex % slideCount) + slideCount) % slideCount;
            setActiveState({ key: stackKey, index: normalized });
        },
        [slideCount, stackKey],
    );

    const stepSlide = useCallback(
        (delta: 1 | -1) => {
            if (slideCount <= 1) return;
            setActiveState((prev) => {
                const base = prev.key === stackKey ? prev.index : 0;
                const next = ((base + delta) % slideCount + slideCount) % slideCount;
                return { key: stackKey, index: next };
            });
        },
        [slideCount, stackKey],
    );

    // Non-passive native wheel listener so hovering the note stack flips slides without scrolling the page.
    useEffect(() => {
        const el = noteStackRef.current;
        if (!el || slideCount <= 1) return;

        const handleWheel = (event: WheelEvent) => {
            if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
            if (event.deltaY === 0) return;

            event.preventDefault();

            const now = Date.now();
            if (now - lastWheelEventAtRef.current > WHEEL_IDLE_RESET_MS) {
                wheelAccumRef.current = 0;
            }
            lastWheelEventAtRef.current = now;

            if (now - lastWheelStepAtRef.current < WHEEL_COOLDOWN_MS) {
                return;
            }

            wheelAccumRef.current += event.deltaY;
            if (Math.abs(wheelAccumRef.current) >= WHEEL_STEP_THRESHOLD) {
                const direction: 1 | -1 = wheelAccumRef.current > 0 ? 1 : -1;
                wheelAccumRef.current = 0;
                lastWheelStepAtRef.current = now;
                stepSlide(direction);
            }
        };

        el.addEventListener('wheel', handleWheel, { passive: false });
        return () => {
            el.removeEventListener('wheel', handleWheel);
        };
    }, [slideCount, stepSlide]);

    const handleStackKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (slideCount <= 1) return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            stepSlide(1);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            stepSlide(-1);
        }
    };

    const showLoadingNotes =
        scheduleStatus === 'loading' && !hasSchedulePayload && slideCount === 0;
    const showFatalErrorNotes =
        scheduleStatus === 'error' && !hasSchedulePayload && slideCount === 0;
    const showInlineErrorNotes = scheduleStatus === 'error' && !showFatalErrorNotes;

    const orderedSlides = useMemo(() => {
        if (slideCount === 0) return [] as Array<{ entries: DeskNoteEntry[]; originalIndex: number; pos: number }>;
        return Array.from({ length: slideCount }, (_, pos) => {
            const originalIndex = (activeIndex + pos) % slideCount;
            return {
                entries: slides[originalIndex],
                originalIndex,
                pos,
            };
        });
    }, [slides, slideCount, activeIndex]);

    return (
        <section
            className="desk-notes-section"
            aria-label={`Schedule notes for the ${agenda.ordinalDay}`}
            aria-busy={showLoadingNotes || undefined}
            data-testid="desk-notes-sheet"
            onKeyDown={handleStackKeyDown}
        >
            {showLoadingNotes ? (
                <div className="desk-note-sheet desk-note-sheet--static" role="status">
                    <div className="desk-notes-head">
                        <h3 className="tactile-eyebrow" data-testid="desk-notes-heading">
                            {agenda.ordinalHeading}
                        </h3>
                    </div>
                    <div className="desk-note-line">
                        <span className="desk-note-whisper">Loading schedule…</span>
                    </div>
                </div>
            ) : showFatalErrorNotes ? (
                <div className="desk-note-sheet desk-note-sheet--static" role="alert">
                    <div className="desk-notes-head">
                        <h3 className="tactile-eyebrow" data-testid="desk-notes-heading">
                            {agenda.ordinalHeading}
                        </h3>
                    </div>
                    <div className="desk-notes-error">
                        <span>Schedule could not be loaded.</span>
                        <button
                            type="button"
                            className="tactile-btn"
                            onClick={onRetrySchedule}
                        >
                            Retry
                        </button>
                    </div>
                </div>
            ) : slideCount === 0 ? (
                <div className="desk-note-sheet desk-note-sheet--static">
                    <div className="desk-notes-head">
                        <h3 className="tactile-eyebrow" data-testid="desk-notes-heading">
                            {agenda.ordinalHeading}
                        </h3>
                    </div>
                    <div className="desk-note-line">
                        <button
                            type="button"
                            className="desk-note-trigger desk-note-trigger--add"
                            onClick={onAddEvent}
                        >
                            <span className="desk-note-dot desk-note-dot--sage" aria-hidden="true" />
                            <span className="desk-note-title">
                                Add an event for the {agenda.ordinalDay}
                            </span>
                        </button>
                    </div>
                    <div className="desk-note-line">
                        <span className="desk-note-whisper">Remember to prepare materials.</span>
                    </div>
                </div>
            ) : (
                <div
                    ref={noteStackRef}
                    className={`desk-notes-stack-shell${slideCount > 1 ? ' has-dots' : ''}`}
                    data-count={slideCount}
                    data-testid="desk-notes-stack"
                >
                    <div
                        className="desk-notes-stack"
                        data-count={slideCount}
                        aria-live="polite"
                    >
                        {orderedSlides.map(({ entries, originalIndex, pos }) => {
                            const isFront = pos === 0;
                            const hasOverdueOnSlide = entries.some((entry) => entry.isOverdue);
                            const slideKey = entries.map((entry) => entry.id).join('+');
                            return (
                                <article
                                    key={slideKey}
                                    className={`desk-note-sheet${slideCount > 1 ? ' has-dots' : ''}`}
                                    data-pos={pos}
                                    data-tone={hasOverdueOnSlide ? 'terra' : entries[0]?.dotTone ?? 'sage'}
                                    data-testid={isFront ? 'desk-note-front' : `desk-note-back-${pos}`}
                                    aria-hidden={!isFront || undefined}
                                >
                                    {!isFront ? (
                                        <button
                                            type="button"
                                            className="desk-note-bring-front"
                                            tabIndex={-1}
                                            aria-label={`Show slide ${originalIndex + 1}`}
                                            onClick={() => selectSlideIndex(originalIndex)}
                                        />
                                    ) : null}

                                    <div className="desk-notes-head">
                                        <div className="desk-notes-head-left">
                                            <h3
                                                className="tactile-eyebrow"
                                                data-testid={isFront ? 'desk-notes-heading' : undefined}
                                            >
                                                {agenda.ordinalHeading}
                                            </h3>
                                            {agenda.isShowingFallback && agenda.fallbackLabel ? (
                                                <span
                                                    className="desk-notes-context"
                                                    data-testid={isFront ? 'desk-notes-context' : undefined}
                                                >
                                                    · {agenda.fallbackLabel}
                                                </span>
                                            ) : null}
                                        </div>
                                        {isFront && totalOverflowCount > 0 ? (
                                            <button
                                                type="button"
                                                className="tactile-link-btn desk-note-overflow-btn"
                                                onClick={onOpenFullSchedule}
                                            >
                                                +{totalOverflowCount} more →
                                            </button>
                                        ) : null}
                                    </div>

                                    {entries.map((entry) => (
                                        <div
                                            key={entry.id}
                                            className={`desk-note-line desk-note-line--row${entry.isPast ? ' is-past' : ''}`}
                                        >
                                            <button
                                                type="button"
                                                className="desk-note-trigger"
                                                tabIndex={isFront ? 0 : -1}
                                                title={entry.detailTooltip}
                                                onClick={() => onRunAction(entry.primaryAction)}
                                            >
                                                <span
                                                    className={`desk-note-dot desk-note-dot--${entry.dotTone}`}
                                                    aria-hidden="true"
                                                />
                                                <span className="desk-note-row-text">
                                                    <span className={`desk-note-row-time desk-note-row-time--${entry.dotTone}`}>
                                                        {entry.timeLabel}
                                                    </span>
                                                    <span className="desk-note-row-sep" aria-hidden="true"> — </span>
                                                    <span className="desk-note-row-title">{entry.title}</span>
                                                </span>
                                            </button>
                                            <div className="desk-note-actions">
                                                {entry.secondaryAction ? (
                                                    <button
                                                        type="button"
                                                        className="tactile-link-btn desk-note-mini-btn"
                                                        tabIndex={isFront ? 0 : -1}
                                                        aria-label={`Edit ${entry.title}`}
                                                        onClick={() => onRunAction(entry.secondaryAction!)}
                                                    >
                                                        Edit
                                                    </button>
                                                ) : null}
                                                <button
                                                    type="button"
                                                    className="tactile-link-btn desk-note-mini-btn"
                                                    tabIndex={isFront ? 0 : -1}
                                                    aria-label={`${entry.primaryAction.label} ${entry.title}`}
                                                    onClick={() => onRunAction(entry.primaryAction)}
                                                >
                                                    {entry.primaryAction.kind === 'openClass'
                                                        ? 'Open →'
                                                        : entry.primaryAction.kind === 'openHomework'
                                                            ? 'Inspect →'
                                                            : 'Edit'}
                                                </button>
                                            </div>
                                        </div>
                                    ))}

                                    {entries.length < NOTES_PER_SLIDE ? (
                                        <div className="desk-note-line desk-note-line--whisper">
                                            <span className="desk-note-whisper">
                                                Remember to prepare materials.
                                            </span>
                                        </div>
                                    ) : null}
                                </article>
                            );
                        })}
                    </div>

                    {slideCount > 1 ? (
                        <nav
                            className="desk-notes-dots"
                            aria-label={`Switch note slide (${activeIndex + 1} of ${slideCount})`}
                            data-testid="desk-notes-dots"
                        >
                            {slides.map((slideEntries, idx) => {
                                const isActive = idx === activeIndex;
                                const labelTitles = slideEntries.map((entry) => entry.title).join(', ');
                                return (
                                    <button
                                        key={slideEntries.map((entry) => entry.id).join('+')}
                                        type="button"
                                        className={`desk-notes-dot${isActive ? ' is-active' : ''}`}
                                        aria-label={`Show note slide ${idx + 1} of ${slideCount}: ${labelTitles}`}
                                        aria-current={isActive ? 'step' : undefined}
                                        onClick={() => selectSlideIndex(idx)}
                                    />
                                );
                            })}
                        </nav>
                    ) : null}
                </div>
            )}

            {showInlineErrorNotes ? (
                <div className="desk-notes-inline-error" role="alert">
                    <span>Live schedule failed to load; showing cached deadlines.</span>
                    <button
                        type="button"
                        className="tactile-link-btn"
                        onClick={onRetrySchedule}
                    >
                        Retry
                    </button>
                </div>
            ) : null}
        </section>
    );
}

export function DeskSchedulePlanner(props: DeskSchedulePlannerProps) {
    return (
        <div className="desk-planner" data-testid="desk-schedule-planner">
            <DeskCalendarCard
                monthAnchor={props.monthAnchor}
                todayKey={props.todayKey}
                selectedDay={props.selectedDay}
                occurrencesByDay={props.occurrencesByDay}
                deadlinesByDay={props.deadlinesByDay}
                onShiftMonth={props.onShiftMonth}
                onSelectDay={props.onSelectDay}
                onAddEvent={props.onAddEvent}
                onOpenFullSchedule={props.onOpenFullSchedule}
            />
            <DeskNotesDeck
                agenda={props.agenda}
                scheduleStatus={props.scheduleStatus}
                hasSchedulePayload={props.hasSchedulePayload}
                onRunAction={props.onRunAction}
                onAddEvent={props.onAddEvent}
                onOpenFullSchedule={props.onOpenFullSchedule}
                onRetrySchedule={props.onRetrySchedule}
            />
        </div>
    );
}
