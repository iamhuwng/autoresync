import React, { useMemo, useState } from 'react';
import {
    IconArrowRight,
    IconBell,
    IconCalendarPlus,
    IconChevronDown,
    IconChevronLeft,
    IconChevronRight,
    IconChevronUp,
    IconPlus,
    IconUser,
    IconUsers,
} from '@tabler/icons-react';
import { useScreenSize } from '../../../core/platform';
import { isBookHomeworkCompatibilityProjection } from '../../../services/book-homework/bookHomeworkCompatibilityProjection.service';
import type { HomeworkAssignment } from '../../../types/homework.types';
import {
    buildCalendarMonthGrid,
    buildDayWorkloadMap,
    formatMaterialLabel,
    formatVietnamFullDayHeading,
    formatVietnamMonthYear,
    formatVietnamShortDate,
    formatVietnamTime,
    getAssignmentsForDay,
    getFallbackAssignmentMetrics,
    getHumanHomeworkStatus,
    getRecipientPresentation,
    isAssignmentOverdueWithRemainingWork,
    shiftVietnamDayKey,
    toVietnamDayKey,
    type AssignmentMetrics,
} from './homeworkCalendarUtils';
import { HomeworkHoverCard } from './HomeworkHoverCard';

const WEEKDAY_LABELS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
const INITIAL_OVERDUE_VISIBLE_COUNT = 5;

export interface TodayCalendarWorkspaceProps {
    readonly assignments: readonly HomeworkAssignment[];
    readonly selectedDayKey: string;
    readonly todayDayKey: string;
    readonly metricsByHomeworkId: ReadonlyMap<string, AssignmentMetrics>;
    readonly hydratingIds: ReadonlySet<string>;
    readonly remindingHomeworkId: string | null;
    readonly onSelectDay: (dayKey: string) => void;
    readonly onOpenDetail: (homework: HomeworkAssignment) => void;
    readonly onQuickExtend: (homework: HomeworkAssignment) => void;
    readonly onQuickRemind: (homework: HomeworkAssignment) => void;
    readonly onCreateHomework: () => void;
}

export const TodayCalendarWorkspace: React.FC<TodayCalendarWorkspaceProps> = ({
    assignments,
    selectedDayKey,
    todayDayKey,
    metricsByHomeworkId,
    hydratingIds,
    remindingHomeworkId,
    onSelectDay,
    onOpenDetail,
    onQuickExtend,
    onQuickRemind,
    onCreateHomework,
}) => {
    const now = Date.now();
    const isTodaySelected = selectedDayKey === todayDayKey;
    const { width } = useScreenSize();
    const isNarrowCalendar = width < 780;
    const [fullMonthExpanded, setFullMonthExpanded] = useState(false);
    const [showAllOverdue, setShowAllOverdue] = useState(false);

    const workloadMap = useMemo(
        () => buildDayWorkloadMap(assignments, now, todayDayKey),
        [assignments, now, todayDayKey],
    );

    const calendarCells = useMemo(
        () => buildCalendarMonthGrid(selectedDayKey, todayDayKey),
        [selectedDayKey, todayDayKey],
    );

    const activeWeekCells = useMemo(
        () => calendarCells.filter((cell) => cell.isInSelectedWeek),
        [calendarCells],
    );

    const weekGlanceStats = useMemo(() => {
        const weekDayKeys = new Set(activeWeekCells.map((cell) => cell.dayKey));
        let dueThisWeek = 0;
        let overdueFollowUps = 0;
        const activeClassIds = new Set<string>();

        for (const hw of assignments) {
            if (hw.archived || hw.status === 'closed') continue;
            const dueKey = toVietnamDayKey(hw.scheduling.dueDate);
            if (weekDayKeys.has(dueKey)) {
                dueThisWeek += 1;
            }
            const hydratedMetrics = metricsByHomeworkId.get(hw.id);
            if (isAssignmentOverdueWithRemainingWork(hw, now, hydratedMetrics)) {
                overdueFollowUps += 1;
            }
            if (hw.target.type === 'class') {
                activeClassIds.add(hw.target.classId);
            }
        }

        return {
            dueThisWeek,
            overdueFollowUps,
            activeClasses: activeClassIds.size,
        };
    }, [activeWeekCells, assignments, metricsByHomeworkId, now]);

    const dayAssignments = useMemo(
        () => getAssignmentsForDay(assignments, selectedDayKey, todayDayKey, now, metricsByHomeworkId),
        [assignments, metricsByHomeworkId, now, selectedDayKey, todayDayKey],
    );

    const dueOnSelectedItems = useMemo(
        () => dayAssignments.filter((hw) => toVietnamDayKey(hw.scheduling.dueDate) === selectedDayKey),
        [dayAssignments, selectedDayKey],
    );
    const carryoverOverdueItems = useMemo(
        () => dayAssignments.filter((hw) => toVietnamDayKey(hw.scheduling.dueDate) !== selectedDayKey),
        [dayAssignments, selectedDayKey],
    );
    const visibleCarryoverItems = showAllOverdue
        ? carryoverOverdueItems
        : carryoverOverdueItems.slice(0, INITIAL_OVERDUE_VISIBLE_COUNT);
    const hiddenCarryoverCount = Math.max(0, carryoverOverdueItems.length - visibleCarryoverItems.length);

    const dueOnSelectedCount = dueOnSelectedItems.length;
    const carryoverOverdueCount = carryoverOverdueItems.length;
    const selectedDayNumber = Number(selectedDayKey.split('-')[2] ?? '1');

    const renderAgendaItem = (hw: HomeworkAssignment) => {
        const isBook = isBookHomeworkCompatibilityProjection(hw);
        const metrics = metricsByHomeworkId.get(hw.id) ?? getFallbackAssignmentMetrics(hw);
        const isHydrating = hydratingIds.has(hw.id) && !metrics.hydrated;
        const recipient = getRecipientPresentation(hw);
        const status = getHumanHomeworkStatus(hw, now, metrics);
        const dueDayKey = toVietnamDayKey(hw.scheduling.dueDate);
        const isCarryover = dueDayKey !== selectedDayKey;
        const remainingCount = Math.max(0, metrics.totalAssigned - metrics.uniqueSubmitted);
        const isAllSubmitted = !isBook && metrics.totalAssigned > 0 && metrics.uniqueSubmitted >= metrics.totalAssigned;
        const donePct = metrics.totalAssigned > 0
            ? Math.min(100, (metrics.uniqueSubmitted / metrics.totalAssigned) * 100)
            : 0;
        const wipPct = metrics.totalAssigned > 0
            ? Math.min(100 - donePct, (metrics.inProgress / metrics.totalAssigned) * 100)
            : 0;

        const breakdownParts = isBook
            ? ['Progress tracked in Book Detail']
            : [
                metrics.pendingReview > 0 ? `${metrics.pendingReview} pending review` : null,
                metrics.inProgress > 0 ? `${metrics.inProgress} in progress` : null,
                metrics.notStarted > 0 ? `${metrics.notStarted} not started` : null,
                isAllSubmitted ? 'All submitted' : null,
            ].filter((part): part is string => Boolean(part));

        const breakdownTone = isAllSubmitted
            ? 'sage'
            : metrics.pendingReview > 0 || metrics.inProgress > 0
                ? 'warm'
                : 'muted';

        const duePillText = isCarryover
            ? `Overdue · ${formatVietnamShortDate(hw.scheduling.dueDate)}`
            : `Due ${formatVietnamTime(hw.scheduling.dueDate)}`;

        const isClassTarget = recipient.kind === 'class' || recipient.kind === 'group';
        const rowVariant = isCarryover || status.tone === 'red'
            ? 'overdue'
            : status.tone === 'warm'
                ? 'soon'
                : isAllSubmitted
                    ? 'done'
                    : 'due';
        const assignmentTitle = hw.title || hw.materialTitle;

        return (
            <article
                key={hw.id}
                role="listitem"
                className={`hw-agenda-item hw-agenda-item--${rowVariant}`}
                data-testid={`hw-day-row-${hw.id}`}
            >
                <div className="hw-agenda-item__content">
                    <div className="hw-agenda-item__top">
                        <div className="hw-agenda-item__title-wrap">
                            <HomeworkHoverCard
                                homework={hw}
                                metrics={metrics}
                                hydrating={isHydrating}
                                onOpenDetail={onOpenDetail}
                            />
                        </div>
                        <span className={`hw-status-ink hw-status-ink--${status.tone} hw-agenda-due-status`}>
                            <span
                                className={`hw-dot hw-dot--${status.tone}${status.liveDot ? ' is-live' : ''}`}
                                aria-hidden="true"
                            />
                            <span>{duePillText}</span>
                        </span>
                    </div>

                    <div className="hw-agenda-item__context">
                        <span
                            className={`hw-recipient-inline${isClassTarget ? ' is-class' : ' is-student'}`}
                            title={isClassTarget ? `Class: ${recipient.label}` : `Student: ${recipient.label}`}
                        >
                            {isClassTarget
                                ? <IconUsers size={13} stroke={1.85} className="hw-recipient-inline__icon" aria-hidden="true" />
                                : <IconUser size={13} stroke={1.85} className="hw-recipient-inline__icon" aria-hidden="true" />}
                            <span className="hw-recipient-inline__text">{recipient.label}</span>
                        </span>
                        <span className="hw-meta-sep" aria-hidden="true">·</span>
                        <span className="hw-agenda-material">{formatMaterialLabel(hw)}</span>

                        {!isBook && (isHydrating || metrics.averageScore !== null) ? (
                            <>
                                <span className="hw-meta-sep" aria-hidden="true">·</span>
                                <span className="hw-score-whisper" data-testid={`hw-score-${hw.id}`}>
                                    {isHydrating ? (
                                        <>
                                            <span className="hw-dim">Scores</span>
                                            <span className="hw-shimmer" aria-label="Loading scores" />
                                        </>
                                    ) : (
                                        <>
                                            <span>Avg <strong>{metrics.averageScore}%</strong></span>
                                            {metrics.highestScore !== null && metrics.lowestScore !== null ? (
                                                <span className="hw-score-whisper__range">
                                                    ({metrics.lowestScore}–{metrics.highestScore}%)
                                                </span>
                                            ) : null}
                                        </>
                                    )}
                                </span>
                            </>
                        ) : null}
                    </div>

                    <div className="hw-agenda-item__footer">
                        <div className="hw-agenda-progress-cluster">
                            {!isBook ? (
                                <div className="hw-progress-inline">
                                    <span
                                        role="progressbar"
                                        aria-valuemin={0}
                                        aria-valuemax={Math.max(1, metrics.totalAssigned)}
                                        aria-valuenow={metrics.uniqueSubmitted}
                                        aria-valuetext={`${metrics.uniqueSubmitted} of ${metrics.totalAssigned} submitted${breakdownParts.length > 0 ? `, ${breakdownParts.join(', ')}` : ''}`}
                                        aria-label={`Submission progress for ${assignmentTitle}`}
                                        className="hw-bar-track hw-bar-track--agenda"
                                    >
                                        {donePct > 0 ? (
                                            <span className="hw-bar-done" style={{ width: `${donePct}%` }} />
                                        ) : null}
                                        {wipPct > 0 ? (
                                            <span className="hw-bar-wip" style={{ width: `${wipPct}%` }} />
                                        ) : null}
                                    </span>
                                    <strong className="hw-tnum hw-progress-ratio" data-testid={`hw-ratio-${hw.id}`}>
                                        {metrics.uniqueSubmitted} / {metrics.totalAssigned}
                                    </strong>
                                </div>
                            ) : null}

                            {!isBook && breakdownParts.length > 0 ? (
                                <span className="hw-meta-sep" aria-hidden="true">·</span>
                            ) : null}

                            {breakdownParts.length > 0 ? (
                                <span className={`hw-agenda-breakdown hw-agenda-breakdown--${breakdownTone}`}>
                                    {breakdownParts.join(' · ')}
                                </span>
                            ) : null}
                        </div>

                        <div className="hw-agenda-actions">
                            {!isBook && remainingCount > 0 ? (
                                <button
                                    type="button"
                                    className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--sm hw-agenda-action-btn"
                                    disabled={remindingHomeworkId === hw.id}
                                    onClick={() => onQuickRemind(hw)}
                                >
                                    <IconBell size={13} stroke={1.85} aria-hidden="true" />
                                    <span>
                                        {remindingHomeworkId === hw.id
                                            ? 'Sending…'
                                            : `Remind (${remainingCount})`}
                                    </span>
                                </button>
                            ) : null}
                            {!isBook ? (
                                <button
                                    type="button"
                                    className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--sm hw-agenda-action-btn"
                                    onClick={() => onQuickExtend(hw)}
                                >
                                    <IconCalendarPlus size={13} stroke={1.85} aria-hidden="true" />
                                    <span>Extend</span>
                                </button>
                            ) : null}
                            <button
                                type="button"
                                className="hw-ws-btn hw-ws-btn--sage-soft hw-ws-btn--sm hw-agenda-action-btn hw-agenda-open-btn"
                                onClick={() => onOpenDetail(hw)}
                            >
                                <span>Open</span>
                                <IconArrowRight size={13} stroke={2} aria-hidden="true" />
                            </button>
                        </div>
                    </div>
                </div>
            </article>
        );
    };

    const showCompactWeekStrip = isNarrowCalendar && !fullMonthExpanded;
    const renderedCalendarCells = showCompactWeekStrip ? activeWeekCells : calendarCells;

    return (
        <div className="hw-today-layout" data-testid="hw-today-workspace">
            {/* Left Column — Warm-Matte Selected Day Focus Sheet */}
            <section className="hw-day-focus hw-today-sheet" aria-label="Selected day homework focus">
                <header className="hw-day-header">
                    <div className="hw-day-header__title-row">
                        <h2 className="hw-day-header__title">{formatVietnamFullDayHeading(selectedDayKey)}</h2>
                        {isTodaySelected ? (
                            <span className="hw-today-tag">Today</span>
                        ) : null}
                    </div>
                    <div className="hw-day-header__stats" aria-label="Selected day summary">
                        {dayAssignments.length === 0 ? (
                            <span className="hw-day-stat hw-day-stat--neutral">No deadlines scheduled</span>
                        ) : (
                            <>
                                {dueOnSelectedCount > 0 ? (
                                    <span className="hw-day-stat hw-day-stat--sage" data-testid="hw-day-due-summary">
                                        <span className="hw-dot hw-dot--sage" aria-hidden="true" />
                                        <strong className="hw-tnum">{dueOnSelectedCount}</strong>
                                        <span>{isTodaySelected ? 'due today' : 'due'}</span>
                                    </span>
                                ) : null}
                                {carryoverOverdueCount > 0 ? (
                                    <span className="hw-day-stat hw-day-stat--overdue" data-testid="hw-day-overdue-summary">
                                        <span className="hw-dot hw-dot--red" aria-hidden="true" />
                                        <strong className="hw-tnum">{carryoverOverdueCount}</strong>
                                        <span>overdue</span>
                                    </span>
                                ) : null}
                            </>
                        )}
                    </div>
                </header>

                {dayAssignments.length === 0 ? (
                    <div className="hw-empty-state" data-testid="hw-day-empty">
                        <div className="hw-empty-state__tile" aria-hidden="true">
                            {selectedDayNumber}
                        </div>
                        <h3 className="hw-empty-state__title">Nothing due on this day</h3>
                        <p className="hw-empty-state__detail">
                            {isTodaySelected
                                ? 'All caught up for today — no active deadlines or unresolved overdue assignments.'
                                : 'A clear day on your homework calendar.'}
                        </p>
                        <button
                            type="button"
                            className="hw-ws-btn hw-ws-btn--primary"
                            onClick={onCreateHomework}
                        >
                            <IconPlus size={14} stroke={2} aria-hidden="true" />
                            <span>Assign homework</span>
                        </button>
                    </div>
                ) : (
                    <>
                        {dueOnSelectedItems.length > 0 ? (
                            <div className="hw-agenda-section hw-agenda-section--due" data-testid="hw-agenda-section-due">
                                <div className="hw-agenda-section__head">
                                    <h3 className="hw-agenda-section__title hw-agenda-section__title--due">
                                        <span className="hw-dot hw-dot--sage" aria-hidden="true" />
                                        <span>{isTodaySelected ? 'Due today' : `Due on ${formatVietnamShortDate(dueOnSelectedItems[0].scheduling.dueDate)}`}</span>
                                        <span className="hw-count-pill hw-count-pill--sage">{dueOnSelectedItems.length}</span>
                                    </h3>
                                </div>
                                <div className="hw-agenda-list" role="list">
                                    {dueOnSelectedItems.map(renderAgendaItem)}
                                </div>
                            </div>
                        ) : null}

                        {carryoverOverdueItems.length > 0 ? (
                            <div className="hw-agenda-section hw-agenda-section--overdue" data-testid="hw-agenda-section-overdue">
                                <div className="hw-agenda-section__head">
                                    <h3 className="hw-agenda-section__title hw-agenda-section__title--overdue">
                                        <span className="hw-dot hw-dot--red" aria-hidden="true" />
                                        <span>Carrying overdue work</span>
                                        <span className="hw-count-pill hw-count-pill--overdue">{carryoverOverdueItems.length}</span>
                                    </h3>
                                </div>
                                <div className="hw-agenda-list" role="list">
                                    {visibleCarryoverItems.map(renderAgendaItem)}
                                </div>
                                {carryoverOverdueItems.length > INITIAL_OVERDUE_VISIBLE_COUNT ? (
                                    <div className="hw-agenda-disclosure">
                                        <button
                                            type="button"
                                            className="hw-ws-btn hw-ws-btn--sm hw-agenda-disclosure__btn"
                                            aria-expanded={showAllOverdue}
                                            onClick={() => setShowAllOverdue((prev) => !prev)}
                                        >
                                            {showAllOverdue ? (
                                                <>
                                                    <IconChevronUp size={14} stroke={1.9} aria-hidden="true" />
                                                    <span>Show fewer overdue</span>
                                                </>
                                            ) : (
                                                <>
                                                    <IconChevronDown size={14} stroke={1.9} aria-hidden="true" />
                                                    <span>Show {hiddenCarryoverCount} more overdue assignments</span>
                                                </>
                                            )}
                                        </button>
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                    </>
                )}
            </section>

            {/* Right Column — Real Visual Calendar (7-day week strip on < 780px) */}
            <aside className="hw-calendar-rail" aria-label="Weekly workload calendar">
                <div className="hw-calendar">
                    <div className="hw-calendar__head">
                        <span className="hw-calendar__month">{formatVietnamMonthYear(selectedDayKey)}</span>
                        <div className="hw-calendar__nav-group" role="group" aria-label="Calendar navigation">
                            <button
                                type="button"
                                className="hw-calendar__nav-btn"
                                aria-label="Previous week"
                                onClick={() => onSelectDay(shiftVietnamDayKey(selectedDayKey, -7))}
                            >
                                <IconChevronLeft size={15} stroke={1.9} aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className="hw-calendar__nav-btn hw-calendar__nav-btn--today"
                                onClick={() => onSelectDay(todayDayKey)}
                            >
                                Today
                            </button>
                            <button
                                type="button"
                                className="hw-calendar__nav-btn"
                                aria-label="Next week"
                                onClick={() => onSelectDay(shiftVietnamDayKey(selectedDayKey, 7))}
                            >
                                <IconChevronRight size={15} stroke={1.9} aria-hidden="true" />
                            </button>
                        </div>
                    </div>

                    {!showCompactWeekStrip ? (
                        <div className="hw-calendar__weekdays" aria-hidden="true">
                            {WEEKDAY_LABELS.map((label) => (
                                <span key={label}>{label}</span>
                            ))}
                        </div>
                    ) : null}

                    <div
                        className={`hw-calendar__grid${showCompactWeekStrip ? ' hw-calendar__grid--strip' : ''}`}
                        role="grid"
                        aria-label="Homework due dates"
                    >
                        {renderedCalendarCells.map((cell, index) => {
                            const summary = workloadMap.get(cell.dayKey);
                            const isSelected = cell.dayKey === selectedDayKey;
                            const cellClasses = [
                                'hw-calendar__cell',
                                showCompactWeekStrip ? 'hw-calendar__cell--strip' : '',
                                !cell.isCurrentMonth ? 'is-outside' : '',
                                !showCompactWeekStrip && cell.isInSelectedWeek ? 'is-in-week' : '',
                                cell.isToday ? 'is-today' : '',
                                isSelected ? 'is-selected' : '',
                            ].filter(Boolean).join(' ');

                            const dotList: Array<'red' | 'warm' | 'sage'> = [];
                            if (summary) {
                                if (summary.overdueCount > 0) dotList.push('red');
                                if (summary.closingSoonCount > 0) dotList.push('warm');
                                const normalCount = Math.max(0, summary.dueCount - summary.overdueCount - summary.closingSoonCount);
                                if (normalCount > 0) dotList.push('sage');
                                if (summary.dueCount > 1 && dotList.length < 3) dotList.push('sage');
                            }

                            const accessibleLabel = [
                                formatVietnamFullDayHeading(cell.dayKey),
                                cell.isToday ? 'Today' : null,
                                summary && summary.dueCount > 0 ? `${summary.dueCount} due` : null,
                                summary?.overdueCount ? `${summary.overdueCount} overdue` : null,
                                !summary ? 'Clear' : null,
                            ].filter(Boolean).join(', ');

                            return (
                                <button
                                    key={cell.dayKey}
                                    type="button"
                                    className={cellClasses}
                                    aria-label={accessibleLabel}
                                    aria-pressed={isSelected}
                                    data-testid={`hw-cal-day-${cell.dayKey}`}
                                    onClick={() => onSelectDay(cell.dayKey)}
                                >
                                    {showCompactWeekStrip ? (
                                        <span className="hw-calendar__strip-dow" aria-hidden="true">
                                            {WEEKDAY_LABELS[index % 7]}
                                        </span>
                                    ) : null}
                                    <span className="hw-calendar__num">{cell.dayNumber}</span>
                                    <span className="hw-calendar__dots" aria-hidden="true">
                                        {dotList.slice(0, 3).map((tone, idx) => (
                                            <i key={`${cell.dayKey}-${tone}-${idx}`} className={`hw-dot hw-dot--${tone}`} />
                                        ))}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="hw-calendar__legend">
                        <div className="hw-calendar__legend-items">
                            <span><i className="hw-dot hw-dot--red" aria-hidden="true" /> Overdue</span>
                            <span><i className="hw-dot hw-dot--warm" aria-hidden="true" /> Due soon</span>
                            <span><i className="hw-dot hw-dot--sage" aria-hidden="true" /> On track</span>
                        </div>
                        {isNarrowCalendar ? (
                            <button
                                type="button"
                                className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--sm hw-calendar__mode-toggle"
                                aria-expanded={fullMonthExpanded}
                                onClick={() => setFullMonthExpanded((prev) => !prev)}
                            >
                                {fullMonthExpanded ? 'Week strip' : 'Full month'}
                            </button>
                        ) : null}
                    </div>

                    <div className="hw-calendar__glance" aria-label="This week at a glance">
                        <div className="hw-calendar__glance-cell">
                            <strong className="hw-tnum">{weekGlanceStats.dueThisWeek}</strong>
                            <span>Due this week</span>
                        </div>
                        <div className="hw-calendar__glance-cell">
                            <strong className={`hw-tnum${weekGlanceStats.overdueFollowUps > 0 ? ' is-alert' : ''}`}>
                                {weekGlanceStats.overdueFollowUps}
                            </strong>
                            <span>Overdue follow-ups</span>
                        </div>
                        <div className="hw-calendar__glance-cell">
                            <strong className="hw-tnum">{weekGlanceStats.activeClasses}</strong>
                            <span>Active classes</span>
                        </div>
                    </div>
                </div>
            </aside>
        </div>
    );
};
