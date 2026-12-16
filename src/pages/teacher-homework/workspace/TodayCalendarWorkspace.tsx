import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
    IconX,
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
const RING_RADIUS = 7.25;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export interface TodayCalendarWorkspaceProps {
    readonly assignments: readonly HomeworkAssignment[];
    readonly selectedDayKey: string;
    readonly todayDayKey: string;
    readonly metricsByHomeworkId: ReadonlyMap<string, AssignmentMetrics>;
    readonly hydratingIds: ReadonlySet<string>;
    readonly remindingHomeworkId: string | null;
    readonly batchReminding?: boolean;
    readonly onSelectDay: (dayKey: string) => void;
    readonly onOpenDetail: (homework: HomeworkAssignment) => void;
    readonly onQuickExtend: (homework: HomeworkAssignment) => void;
    readonly onQuickRemind: (homework: HomeworkAssignment) => void;
    readonly onBatchExtend?: (assignments: readonly HomeworkAssignment[]) => void;
    readonly onBatchRemind?: (assignments: readonly HomeworkAssignment[]) => void;
    readonly onCreateHomework: () => void;
}

interface HomeworkPieRingProps {
    readonly isBook: boolean;
    readonly isAllSubmitted: boolean;
    readonly donePct: number;
    readonly wipPct: number;
    readonly hasInProgress: boolean;
    readonly isSelected: boolean;
    readonly isMultiSelectMode: boolean;
}

const HomeworkPieRing: React.FC<HomeworkPieRingProps> = ({
    isBook,
    isAllSubmitted,
    donePct,
    wipPct,
    hasInProgress,
    isSelected,
    isMultiSelectMode,
}) => {
    if (isSelected && isMultiSelectMode) {
        return (
            <svg className="hw-pie-ring hw-pie-ring--checked" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <circle cx="10" cy="10" r="8.2" fill="#3f6a58" />
                <path
                    d="M6.4 10.2L8.9 12.6L13.8 7.5"
                    stroke="#fffefa"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
        );
    }

    if (!isBook && isAllSubmitted) {
        return (
            <svg className="hw-pie-ring hw-pie-ring--done" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <circle cx="10" cy="10" r="7.75" fill="#e6f0e8" stroke="#3f6a58" strokeWidth="1.6" />
                <path
                    d="M6.7 10.2L9 12.4L13.5 7.8"
                    stroke="#2c4e40"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
        );
    }

    if (isBook) {
        return (
            <svg className="hw-pie-ring hw-pie-ring--book" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <circle
                    cx="10"
                    cy="10"
                    r={RING_RADIUS}
                    stroke={isSelected ? '#3f6a58' : '#b8b09f'}
                    strokeWidth="1.65"
                />
                <circle cx="10" cy="10" r="2.4" fill={isSelected ? '#3f6a58' : '#8b8373'} />
            </svg>
        );
    }

    const clampedDone = Math.max(0, Math.min(100, donePct));
    // Weight in-progress work at half-credit visually so an unsubmitted assignment
    // (e.g. 0/1 · 1 in progress) reads clearly as an open amber progress arc,
    // never a 100% closed ring.
    const weightedWipPct = wipPct * 0.5;
    const maxOpenArc = Math.max(0, 100 - clampedDone);
    const visualWipPct = hasInProgress
        ? (clampedDone === 0
            ? Math.min(55, Math.max(weightedWipPct, 28))
            : Math.min(maxOpenArc, Math.max(weightedWipPct, Math.min(maxOpenArc, 18))))
        : Math.max(0, Math.min(maxOpenArc, weightedWipPct));

    if (clampedDone === 0 && visualWipPct === 0) {
        return (
            <svg className="hw-pie-ring hw-pie-ring--empty" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <circle
                    cx="10"
                    cy="10"
                    r={RING_RADIUS}
                    stroke={isSelected ? '#3f6a58' : '#cbc4b5'}
                    strokeWidth="1.65"
                    strokeDasharray="2.5 2.5"
                />
            </svg>
        );
    }

    const doneLen = (clampedDone / 100) * RING_CIRCUMFERENCE;
    const wipLen = (visualWipPct / 100) * RING_CIRCUMFERENCE;

    return (
        <svg className="hw-pie-ring hw-pie-ring--active" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle
                cx="10"
                cy="10"
                r={RING_RADIUS}
                stroke={isSelected ? '#d6dfd9' : '#e2dcd0'}
                strokeWidth="2"
            />
            {doneLen > 0 ? (
                <circle
                    cx="10"
                    cy="10"
                    r={RING_RADIUS}
                    stroke="#3f6a58"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeDasharray={`${doneLen} ${RING_CIRCUMFERENCE}`}
                    transform="rotate(-90 10 10)"
                />
            ) : null}
            {wipLen > 0 ? (
                <circle
                    cx="10"
                    cy="10"
                    r={RING_RADIUS}
                    stroke="#c28435"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeDasharray={`${wipLen} ${RING_CIRCUMFERENCE}`}
                    strokeDashoffset={-doneLen}
                    transform="rotate(-90 10 10)"
                />
            ) : null}
        </svg>
    );
};

export const TodayCalendarWorkspace: React.FC<TodayCalendarWorkspaceProps> = ({
    assignments,
    selectedDayKey,
    todayDayKey,
    metricsByHomeworkId,
    hydratingIds,
    remindingHomeworkId,
    batchReminding = false,
    onSelectDay,
    onOpenDetail,
    onQuickExtend,
    onQuickRemind,
    onBatchExtend,
    onBatchRemind,
    onCreateHomework,
}) => {
    const now = Date.now();
    const isTodaySelected = selectedDayKey === todayDayKey;
    const { width } = useScreenSize();
    const isNarrowCalendar = width < 780;
    const [fullMonthExpanded, setFullMonthExpanded] = useState(false);
    const [showAllOverdue, setShowAllOverdue] = useState(false);
    const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());

    useEffect(() => {
        setSelectedIds(new Set());
        setShowAllOverdue(false);
    }, [selectedDayKey]);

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
    const visibleCarryoverItems = useMemo(
        () => (showAllOverdue
            ? carryoverOverdueItems
            : carryoverOverdueItems.slice(0, INITIAL_OVERDUE_VISIBLE_COUNT)),
        [carryoverOverdueItems, showAllOverdue],
    );
    const hiddenCarryoverCount = Math.max(0, carryoverOverdueItems.length - visibleCarryoverItems.length);

    const visibleAssignments = useMemo(
        () => [...dueOnSelectedItems, ...visibleCarryoverItems],
        [dueOnSelectedItems, visibleCarryoverItems],
    );
    const visibleAssignmentIdSet = useMemo(
        () => new Set(visibleAssignments.map((hw) => hw.id)),
        [visibleAssignments],
    );

    useEffect(() => {
        setSelectedIds((prev) => {
            if (prev.size === 0) return prev;
            let removed = false;
            const next = new Set<string>();
            prev.forEach((id) => {
                if (visibleAssignmentIdSet.has(id)) {
                    next.add(id);
                } else {
                    removed = true;
                }
            });
            return removed ? next : prev;
        });
    }, [visibleAssignmentIdSet]);

    const effectiveSelectedIds = useMemo(() => {
        if (selectedIds.size === 0) return selectedIds;
        const next = new Set<string>();
        selectedIds.forEach((id) => {
            if (visibleAssignmentIdSet.has(id)) {
                next.add(id);
            }
        });
        return next;
    }, [selectedIds, visibleAssignmentIdSet]);

    const selectedAssignments = useMemo(
        () => visibleAssignments.filter((hw) => effectiveSelectedIds.has(hw.id)),
        [effectiveSelectedIds, visibleAssignments],
    );

    const clearSelection = useCallback(() => {
        setSelectedIds(new Set());
    }, []);

    useEffect(() => {
        if (effectiveSelectedIds.size === 0) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setSelectedIds(new Set());
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [effectiveSelectedIds.size]);

    const handleRowBodyClick = useCallback((hwId: string, event: React.MouseEvent<HTMLElement>) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea')) {
            return;
        }
        const isModifierMulti = event.shiftKey || event.ctrlKey || event.metaKey;
        setSelectedIds((prev) => {
            const current = new Set<string>();
            prev.forEach((id) => {
                if (visibleAssignmentIdSet.has(id)) current.add(id);
            });
            if (isModifierMulti) {
                if (current.has(hwId)) current.delete(hwId);
                else current.add(hwId);
                return current;
            }
            if (current.size === 1 && current.has(hwId)) {
                return new Set();
            }
            return new Set([hwId]);
        });
    }, [visibleAssignmentIdSet]);

    const handleRingToggle = useCallback((hwId: string, event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        setSelectedIds((prev) => {
            const next = new Set<string>();
            prev.forEach((id) => {
                if (visibleAssignmentIdSet.has(id)) next.add(id);
            });
            if (next.has(hwId)) next.delete(hwId);
            else next.add(hwId);
            return next;
        });
    }, [visibleAssignmentIdSet]);

    const dueOnSelectedCount = dueOnSelectedItems.length;
    const carryoverOverdueCount = carryoverOverdueItems.length;
    const selectedDayNumber = Number(selectedDayKey.split('-')[2] ?? '1');
    const isMultiSelectMode = selectedAssignments.length > 1;
    const singleSelected = selectedAssignments.length === 1 ? selectedAssignments[0] : null;

    const dockSummary = useMemo(() => {
        if (selectedAssignments.length === 0) return null;

        if (singleSelected) {
            const isBook = isBookHomeworkCompatibilityProjection(singleSelected);
            const metrics = metricsByHomeworkId.get(singleSelected.id) ?? getFallbackAssignmentMetrics(singleSelected);
            const remainingCount = Math.max(0, metrics.totalAssigned - metrics.uniqueSubmitted);
            return {
                mode: 'single' as const,
                homework: singleSelected,
                isBook,
                remainingCount,
            };
        }

        const legacyItems = selectedAssignments.filter((hw) => !isBookHomeworkCompatibilityProjection(hw));
        const remindableItems: HomeworkAssignment[] = [];
        let totalRemaining = 0;
        for (const hw of legacyItems) {
            const metrics = metricsByHomeworkId.get(hw.id) ?? getFallbackAssignmentMetrics(hw);
            const remaining = Math.max(0, metrics.totalAssigned - metrics.uniqueSubmitted);
            if (remaining > 0) {
                remindableItems.push(hw);
                totalRemaining += remaining;
            }
        }
        return {
            mode: 'multi' as const,
            legacyItems,
            remindableItems,
            totalRemaining,
        };
    }, [metricsByHomeworkId, selectedAssignments, singleSelected]);

    const renderAgendaItem = (hw: HomeworkAssignment) => {
        const isBook = isBookHomeworkCompatibilityProjection(hw);
        const metrics = metricsByHomeworkId.get(hw.id) ?? getFallbackAssignmentMetrics(hw);
        const isHydrating = hydratingIds.has(hw.id) && !metrics.hydrated;
        const recipient = getRecipientPresentation(hw);
        const status = getHumanHomeworkStatus(hw, now, metrics);
        const dueDayKey = toVietnamDayKey(hw.scheduling.dueDate);
        const isCarryover = dueDayKey !== selectedDayKey;
        const isAllSubmitted = !isBook && metrics.totalAssigned > 0 && metrics.uniqueSubmitted >= metrics.totalAssigned;
        const isSelected = effectiveSelectedIds.has(hw.id);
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

        const compactDueText = isCarryover
            ? formatVietnamShortDate(hw.scheduling.dueDate)
            : formatVietnamTime(hw.scheduling.dueDate);
        const fullDueText = isCarryover
            ? `Overdue · ${compactDueText}`
            : `Due ${compactDueText}`;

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
                className={`hw-agenda-item hw-agenda-item--${rowVariant}${isSelected ? ' is-selected' : ''}`}
                data-selected={isSelected ? 'true' : 'false'}
                data-testid={`hw-day-row-${hw.id}`}
                onClick={(event) => handleRowBodyClick(hw.id, event)}
            >
                <button
                    type="button"
                    className={`hw-pie-toggle${isSelected ? ' is-selected' : ''}`}
                    aria-pressed={isSelected}
                    aria-label={isSelected ? `Deselect ${assignmentTitle}` : `Select ${assignmentTitle}`}
                    title={isSelected ? 'Deselect assignment' : 'Select assignment (ring toggles multi-select)'}
                    onClick={(event) => handleRingToggle(hw.id, event)}
                >
                    <HomeworkPieRing
                        isBook={isBook}
                        isAllSubmitted={isAllSubmitted}
                        donePct={donePct}
                        wipPct={wipPct}
                        hasInProgress={!isBook && (metrics.inProgress > 0 || metrics.pendingReview > 0)}
                        isSelected={isSelected}
                        isMultiSelectMode={isMultiSelectMode}
                    />
                </button>

                <div className="hw-agenda-item__main">
                    <div className="hw-agenda-item__title-wrap">
                        <HomeworkHoverCard
                            homework={hw}
                            metrics={metrics}
                            hydrating={isHydrating}
                            onOpenDetail={onOpenDetail}
                        />
                    </div>

                    {isSelected ? (
                        <div className="hw-agenda-item__details" data-testid={`hw-day-details-${hw.id}`}>
                            <span
                                className={`hw-recipient-inline${isClassTarget ? ' is-class' : ' is-student'}`}
                                title={isClassTarget ? `Class: ${recipient.label}` : `Student: ${recipient.label}`}
                            >
                                {isClassTarget
                                    ? <IconUsers size={12.5} stroke={1.85} className="hw-recipient-inline__icon" aria-hidden="true" />
                                    : <IconUser size={12.5} stroke={1.85} className="hw-recipient-inline__icon" aria-hidden="true" />}
                                <span className="hw-recipient-inline__text">{recipient.label}</span>
                            </span>
                            <span className="hw-meta-sep" aria-hidden="true">·</span>
                            <span className="hw-agenda-material">{formatMaterialLabel(hw)}</span>

                            {breakdownParts.length > 0 ? (
                                <>
                                    <span className="hw-meta-sep" aria-hidden="true">·</span>
                                    <span className={`hw-agenda-breakdown hw-agenda-breakdown--${breakdownTone}`}>
                                        {breakdownParts.join(' · ')}
                                    </span>
                                </>
                            ) : null}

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
                    ) : null}
                </div>

                <div className="hw-agenda-item__meta">
                    {!isSelected ? (
                        <span
                            className={`hw-recipient-inline hw-agenda-recipient-tag${isClassTarget ? ' is-class' : ' is-student'}`}
                            title={isClassTarget ? `Class: ${recipient.label}` : `Student: ${recipient.label}`}
                        >
                            <span className="hw-recipient-inline__text">{recipient.label}</span>
                        </span>
                    ) : null}

                    {!isBook ? (
                        <span
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={Math.max(1, metrics.totalAssigned)}
                            aria-valuenow={metrics.uniqueSubmitted}
                            aria-valuetext={`${metrics.uniqueSubmitted} of ${metrics.totalAssigned} submitted${breakdownParts.length > 0 ? `, ${breakdownParts.join(', ')}` : ''}`}
                            aria-label={`Submission progress for ${assignmentTitle}`}
                            className="hw-agenda-ratio-meter"
                        >
                            <strong className="hw-tnum hw-progress-ratio" data-testid={`hw-ratio-${hw.id}`}>
                                {metrics.uniqueSubmitted} / {metrics.totalAssigned}
                            </strong>
                        </span>
                    ) : (
                        <span className="hw-agenda-material">Book</span>
                    )}

                    <span
                        className={`hw-status-ink hw-status-ink--${status.tone} hw-agenda-due-status`}
                        title={fullDueText}
                    >
                        <span className="hw-sr-only">{isCarryover ? 'Overdue, ' : 'Due '}</span>
                        <span>{compactDueText}</span>
                    </span>
                </div>
            </article>
        );
    };

    const showCompactWeekStrip = isNarrowCalendar && !fullMonthExpanded;
    const renderedCalendarCells = showCompactWeekStrip ? activeWeekCells : calendarCells;
    const firstSectionHint = effectiveSelectedIds.size === 0 ? (
        <span className="hw-sheet-hint">Select a row for actions</span>
    ) : null;

    return (
        <div className="hw-today-layout" data-testid="hw-today-workspace">
            {/* Left Column — Warm-Matte Silent Paper Sheet + Floating Action Dock */}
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
                                    {firstSectionHint}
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
                                    {dueOnSelectedItems.length === 0 ? firstSectionHint : null}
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

                        {dockSummary ? (
                            <div className="hw-day-dock-anchor">
                                <div
                                    role="toolbar"
                                    aria-label="Selected homework actions"
                                    data-testid="hw-day-action-dock"
                                    className="hw-day-dock"
                                >
                                    <span className="hw-day-dock__count hw-tnum">
                                        {selectedAssignments.length} selected
                                    </span>

                                    <div className="hw-day-dock__actions">
                                        {dockSummary.mode === 'single' ? (
                                            <>
                                                {!dockSummary.isBook && dockSummary.remainingCount > 0 ? (
                                                    <button
                                                        type="button"
                                                        className="hw-day-dock__btn"
                                                        disabled={remindingHomeworkId === dockSummary.homework.id || batchReminding}
                                                        onClick={() => onQuickRemind(dockSummary.homework)}
                                                    >
                                                        <IconBell size={13.5} stroke={1.9} aria-hidden="true" />
                                                        <span>
                                                            {remindingHomeworkId === dockSummary.homework.id
                                                                ? 'Sending…'
                                                                : `Remind (${dockSummary.remainingCount})`}
                                                        </span>
                                                    </button>
                                                ) : null}
                                                {!dockSummary.isBook ? (
                                                    <button
                                                        type="button"
                                                        className="hw-day-dock__btn"
                                                        onClick={() => onQuickExtend(dockSummary.homework)}
                                                    >
                                                        <IconCalendarPlus size={13.5} stroke={1.9} aria-hidden="true" />
                                                        <span>Extend</span>
                                                    </button>
                                                ) : null}
                                                <button
                                                    type="button"
                                                    className="hw-day-dock__btn hw-day-dock__btn--primary"
                                                    onClick={() => onOpenDetail(dockSummary.homework)}
                                                >
                                                    <span>Open detail</span>
                                                    <IconArrowRight size={13.5} stroke={2} aria-hidden="true" />
                                                </button>
                                            </>
                                        ) : (
                                            <>
                                                {dockSummary.remindableItems.length > 0 && onBatchRemind ? (
                                                    <button
                                                        type="button"
                                                        className="hw-day-dock__btn"
                                                        disabled={batchReminding || Boolean(remindingHomeworkId)}
                                                        onClick={() => onBatchRemind(dockSummary.remindableItems)}
                                                    >
                                                        <IconBell size={13.5} stroke={1.9} aria-hidden="true" />
                                                        <span>
                                                            {batchReminding
                                                                ? 'Sending…'
                                                                : `Remind (${dockSummary.totalRemaining})`}
                                                        </span>
                                                    </button>
                                                ) : null}
                                                {dockSummary.legacyItems.length > 0 && onBatchExtend ? (
                                                    <button
                                                        type="button"
                                                        className="hw-day-dock__btn hw-day-dock__btn--primary"
                                                        onClick={() => onBatchExtend(dockSummary.legacyItems)}
                                                    >
                                                        <IconCalendarPlus size={13.5} stroke={1.9} aria-hidden="true" />
                                                        <span>Extend ({dockSummary.legacyItems.length})</span>
                                                    </button>
                                                ) : null}
                                                {dockSummary.legacyItems.length === 0 ? (
                                                    <span className="hw-day-dock__note">Book items open individually</span>
                                                ) : null}
                                            </>
                                        )}
                                    </div>

                                    <button
                                        type="button"
                                        className="hw-day-dock__clear"
                                        aria-label="Clear selection"
                                        title="Clear selection (Esc)"
                                        onClick={clearSelection}
                                    >
                                        <IconX size={14} stroke={2.1} aria-hidden="true" />
                                    </button>
                                </div>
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
