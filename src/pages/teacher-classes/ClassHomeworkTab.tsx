import React, { useEffect, useMemo, useState } from 'react';
import {
    IconArrowUpRight,
    IconCalendarEvent,
    IconClipboardList,
    IconPlus,
} from '@tabler/icons-react';
import { TeacherStateBlock, toast } from '../../components/teacher-ui';
import { updateHomework } from '../../services/homeworkManager';
import type { ClassOccurrenceKind } from '../../types/classAttendance.types';
import type { HomeworkAssignment } from '../../types/homework.types';
import {
    buildClassHomeworkLessonBuckets,
    computeSuggestedLessonDueDateMs,
    filterVisibleLessonBuckets,
    formatLessonBucketOptionLabel,
    replaceLessonHomeworkTags,
    stripInternalHomeworkTags,
    type ClassHomeworkLessonBucket,
    type ClassHomeworkScheduleOccurrence,
    type ClassLessonNoteRecord,
    type LessonRailFilter,
} from './classHomeworkLessons';
import {
    formatVietnamDateTime,
    homeworkStatusLabel,
    homeworkStatusTone,
} from './classPresentation';
import './ClassHomeworkTab.css';

export interface ClassHomeworkStatusCounts {
    readonly active?: number;
    readonly scheduled?: number;
    readonly past_due?: number;
    readonly closed?: number;
    readonly draft?: number;
}

export interface ClassHomeworkAssignLessonContext {
    readonly occurrenceId: string;
    readonly localDate: string;
    readonly lessonNumber?: number;
    readonly occurrenceKind?: ClassOccurrenceKind;
    readonly label: string;
    readonly suggestedDueDateMs: number;
}

export interface ClassHomeworkTabProps {
    readonly items: readonly HomeworkAssignment[];
    readonly statusCounts: ClassHomeworkStatusCounts;
    readonly loading: boolean;
    readonly error: string | null;
    readonly readOnly?: boolean;
    readonly scheduleOccurrences?: readonly ClassHomeworkScheduleOccurrence[];
    readonly lessonNotes?: Readonly<Record<string, ClassLessonNoteRecord | null | undefined>>;
    readonly scheduleLoading?: boolean;
    readonly nowMs?: number;
    readonly onRetry: () => void;
    readonly onAssignHomework: (lessonContext?: ClassHomeworkAssignLessonContext) => void;
    readonly onOpenHomeworkDashboard: () => void;
    readonly onOpenHomeworkDetail: (homeworkId: string) => void;
    readonly onHomeworkUpdated?: () => void;
}

type ClassHomeworkSubTab = 'by_lesson' | 'all_homework';

function toAssignLessonContext(
    bucket: ClassHomeworkLessonBucket | null,
    nowMs: number,
): ClassHomeworkAssignLessonContext | undefined {
    if (
        !bucket ||
        bucket.kind !== 'lesson' ||
        !bucket.occurrenceId ||
        !bucket.localDate
    ) {
        return undefined;
    }

    return {
        occurrenceId: bucket.occurrenceId,
        localDate: bucket.localDate,
        ...(typeof bucket.lessonNumber === 'number' ? { lessonNumber: bucket.lessonNumber } : {}),
        ...(bucket.occurrenceKind ? { occurrenceKind: bucket.occurrenceKind } : {}),
        label: formatLessonBucketOptionLabel(bucket),
        suggestedDueDateMs: computeSuggestedLessonDueDateMs(bucket, nowMs),
    };
}

function compareHomeworkNewestFirst(a: HomeworkAssignment, b: HomeworkAssignment): number {
    const aTime = a.createdAt || a.scheduling?.availableFrom || 0;
    const bTime = b.createdAt || b.scheduling?.availableFrom || 0;
    if (bTime !== aTime) return bTime - aTime;
    return (a.id || '').localeCompare(b.id || '');
}

export const ClassHomeworkTab: React.FC<ClassHomeworkTabProps> = ({
    items,
    statusCounts,
    loading,
    error,
    readOnly = false,
    scheduleOccurrences,
    lessonNotes,
    scheduleLoading = false,
    nowMs,
    onRetry,
    onAssignHomework,
    onOpenHomeworkDashboard,
    onOpenHomeworkDetail,
    onHomeworkUpdated,
}) => {
    const [mountedNowMs] = useState(() => Date.now());
    const effectiveNowMs = nowMs ?? mountedNowMs;
    const [activeSubTab, setActiveSubTab] = useState<ClassHomeworkSubTab>('by_lesson');
    const [railFilter, setRailFilter] = useState<LessonRailFilter>('recent');
    const [movingHomeworkIds, setMovingHomeworkIds] = useState<Readonly<Record<string, boolean>>>({});
    const [optimisticLessonByHomeworkId, setOptimisticLessonByHomeworkId] = useState<
        Readonly<Record<string, { readonly tagsKey: string; readonly occurrenceId: string }>>
    >({});

    const {
        buckets,
        defaultBucketKey,
        hasSchedule,
        lessonsWithHomeworkCount,
        currentLessonKey,
    } = useMemo(
        () =>
            buildClassHomeworkLessonBuckets({
                items,
                occurrences: scheduleOccurrences,
                lessonNotes,
                nowMs: effectiveNowMs,
            }),
        [effectiveNowMs, items, lessonNotes, scheduleOccurrences],
    );

    const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(defaultBucketKey);

    useEffect(() => {
        if (buckets.length === 0) {
            if (selectedBucketKey !== null) setSelectedBucketKey(null);
            return;
        }
        if (!selectedBucketKey || !buckets.some((bucket) => bucket.key === selectedBucketKey)) {
            setSelectedBucketKey(defaultBucketKey ?? buckets[0].key);
        }
    }, [buckets, defaultBucketKey, selectedBucketKey]);

    const selectedBucket = useMemo(
        () => buckets.find((bucket) => bucket.key === selectedBucketKey) ?? buckets[0] ?? null,
        [buckets, selectedBucketKey],
    );

    const visibleRailBuckets = useMemo(
        () =>
            hasSchedule
                ? filterVisibleLessonBuckets(buckets, railFilter, currentLessonKey, selectedBucket?.key)
                : buckets,
        [buckets, currentLessonKey, hasSchedule, railFilter, selectedBucket?.key],
    );

    const lessonBuckets = useMemo(
        () => buckets.filter((bucket) => bucket.kind === 'lesson' && Boolean(bucket.occurrenceId)),
        [buckets],
    );

    const lessonCount = lessonBuckets.length;

    const bucketsWithHomeworkCount = useMemo(
        () => buckets.filter((bucket) => bucket.items.length > 0).length,
        [buckets],
    );

    const bucketByHomeworkId = useMemo(() => {
        const map = new Map<string, ClassHomeworkLessonBucket>();
        for (const bucket of buckets) {
            for (const hw of bucket.items) {
                map.set(hw.id, bucket);
            }
        }
        return map;
    }, [buckets]);

    const sortedAllItems = useMemo(
        () => items.slice().sort(compareHomeworkNewestFirst),
        [items],
    );

    const openCount = (statusCounts.active ?? 0) + (statusCounts.scheduled ?? 0);
    const pastDueCount = statusCounts.past_due ?? 0;

    const handleAssignForSelected = () => {
        onAssignHomework(toAssignLessonContext(selectedBucket, effectiveNowMs));
    };

    const handleMoveHomeworkToLesson = async (
        item: HomeworkAssignment,
        nextOccurrenceId: string,
        currentOccurrenceId: string,
    ) => {
        if (readOnly || movingHomeworkIds[item.id] || nextOccurrenceId === currentOccurrenceId) {
            return;
        }

        const targetBucket = nextOccurrenceId
            ? lessonBuckets.find((bucket) => bucket.occurrenceId === nextOccurrenceId) ?? null
            : null;
        if (nextOccurrenceId && (!targetBucket || !targetBucket.occurrenceId || !targetBucket.localDate)) {
            return;
        }

        const targetLesson =
            targetBucket && targetBucket.occurrenceId && targetBucket.localDate
                ? { occurrenceId: targetBucket.occurrenceId, localDate: targetBucket.localDate }
                : null;
        const nextTags = replaceLessonHomeworkTags(item.tags, targetLesson);
        const tagsKey = (item.tags ?? []).join('|');

        setMovingHomeworkIds((prev) => ({ ...prev, [item.id]: true }));
        setOptimisticLessonByHomeworkId((prev) => ({
            ...prev,
            [item.id]: { tagsKey, occurrenceId: nextOccurrenceId },
        }));

        try {
            await updateHomework(item.id, { tags: nextTags });
            toast.success(
                targetBucket
                    ? `Moved homework to ${targetBucket.label}.`
                    : 'Moved homework to General (unlinked).',
            );
            onHomeworkUpdated?.();
        } catch (moveError) {
            console.error('Failed to move homework to lesson:', moveError);
            setOptimisticLessonByHomeworkId((prev) => {
                const next = { ...prev };
                delete next[item.id];
                return next;
            });
            toast.error('Could not move homework to lesson. Please try again.');
        } finally {
            setMovingHomeworkIds((prev) => {
                const next = { ...prev };
                delete next[item.id];
                return next;
            });
        }
    };

    const assignToSelectedLabel =
        selectedBucket?.kind === 'lesson'
            ? `Assign to ${selectedBucket.label}`
            : 'Assign Homework';

    const showSubTabs = !loading && !error && (buckets.length > 0 || items.length > 0);

    return (
        <div className="tc-tab-stack">
            <div className="tc-section-bar">
                <div className="tc-section-bar__title">
                    <h2 className="tc-section-heading">Class Homework</h2>
                    <span className="tc-section-bar__meta">
                        {items.length} {items.length === 1 ? 'assignment' : 'assignments'}
                        {hasSchedule && (
                            <>
                                {' '}&middot; {lessonsWithHomeworkCount}{' '}
                                {lessonsWithHomeworkCount === 1 ? 'lesson' : 'lessons'} with homework
                            </>
                        )}
                        {' '}&middot; {openCount} open &middot; {pastDueCount} past due
                    </span>
                </div>
                <div className="tc-btn-group chw-section-actions">
                    {showSubTabs && (
                        <div
                            className="chw-subtabs"
                            role="tablist"
                            aria-label="Class homework views"
                            data-testid="class-homework-subtabs"
                        >
                            <button
                                type="button"
                                role="tab"
                                id="chw-subtab-by-lesson"
                                aria-selected={activeSubTab === 'by_lesson'}
                                aria-controls="chw-panel-by-lesson"
                                className={`chw-subtabs__btn${activeSubTab === 'by_lesson' ? ' is-active' : ''}`}
                                onClick={() => setActiveSubTab('by_lesson')}
                            >
                                By Lesson
                            </button>
                            <button
                                type="button"
                                role="tab"
                                id="chw-subtab-all-homework"
                                aria-selected={activeSubTab === 'all_homework'}
                                aria-controls="chw-panel-all-homework"
                                className={`chw-subtabs__btn${activeSubTab === 'all_homework' ? ' is-active' : ''}`}
                                onClick={() => setActiveSubTab('all_homework')}
                            >
                                <span>All Homework</span>
                                <span className="chw-subtabs__count">{items.length}</span>
                            </button>
                        </div>
                    )}
                    <button type="button" className="tc-btn" onClick={onOpenHomeworkDashboard}>
                        <span>View All Homework</span>
                        <IconArrowUpRight size={14} stroke={1.8} aria-hidden="true" />
                    </button>
                </div>
            </div>

            {loading || (scheduleLoading && buckets.length === 0 && items.length === 0) ? (
                <TeacherStateBlock variant="loading" title="Loading class homework..." compact />
            ) : error ? (
                <TeacherStateBlock
                    variant="error"
                    title="Could not load class homework"
                    detail={error}
                    actionLabel="Retry"
                    onAction={onRetry}
                    compact
                />
            ) : buckets.length === 0 && items.length === 0 ? (
                <TeacherStateBlock
                    variant="empty"
                    title="No homework assigned to this class yet"
                    detail="Assign homework from your materials library or inspect assignments across all classes."
                    actionLabel={readOnly ? undefined : 'Assign Homework'}
                    onAction={readOnly ? undefined : () => onAssignHomework(undefined)}
                    secondaryActionLabel="View All Homework"
                    onSecondaryAction={onOpenHomeworkDashboard}
                />
            ) : activeSubTab === 'all_homework' ? (
                <div
                    id="chw-panel-all-homework"
                    role="tabpanel"
                    aria-labelledby="chw-subtab-all-homework"
                    className="chw-all-panel"
                    data-testid="class-homework-all-panel"
                >
                    {sortedAllItems.length === 0 ? (
                        <TeacherStateBlock
                            variant="empty"
                            compact
                            title="No homework assigned to this class yet"
                            actionLabel={readOnly ? undefined : 'Assign Homework'}
                            onAction={readOnly ? undefined : () => onAssignHomework(undefined)}
                        />
                    ) : (
                        <div
                            className="chw-table-wrap"
                            tabIndex={0}
                            role="region"
                            aria-label="All class homework assignments"
                        >
                            <table className="tc-table tc-table--responsive chw-all-table">
                                <thead>
                                    <tr>
                                        <th>Homework</th>
                                        <th>Lesson</th>
                                        <th>Status</th>
                                        <th>Due</th>
                                        <th>Submissions</th>
                                        <th className="tc-col-right">Open</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sortedAllItems.map((item) => {
                                        const submitted = item.stats?.submitted ?? 0;
                                        const total = item.stats?.totalAssigned ?? 0;
                                        const pct =
                                            total > 0
                                                ? Math.min(100, Math.round((submitted / total) * 100))
                                                : 0;
                                        const title = item.title || item.materialTitle;
                                        const metaParts = [
                                            item.materialSkill,
                                            item.materialType,
                                        ].filter(Boolean);
                                        const visibleTags = stripInternalHomeworkTags(item.tags);
                                        const currentBucket = bucketByHomeworkId.get(item.id) ?? null;
                                        const derivedOccurrenceId =
                                            currentBucket?.kind === 'lesson' && currentBucket.occurrenceId
                                                ? currentBucket.occurrenceId
                                                : '';
                                        const tagsKey = (item.tags ?? []).join('|');
                                        const optimisticEntry = optimisticLessonByHomeworkId[item.id];
                                        const effectiveOccurrenceId =
                                            optimisticEntry && optimisticEntry.tagsKey === tagsKey
                                                ? optimisticEntry.occurrenceId
                                                : derivedOccurrenceId;
                                        const isMoving = Boolean(movingHomeworkIds[item.id]);
                                        const staticLessonLabel = currentBucket
                                            ? formatLessonBucketOptionLabel(currentBucket)
                                            : 'General (unlinked)';

                                        return (
                                            <tr key={item.id}>
                                                <td className="tc-td--primary">
                                                    <div className="tc-cell-primary">
                                                        <button
                                                            type="button"
                                                            className="tc-row-link"
                                                            onClick={() => onOpenHomeworkDetail(item.id)}
                                                        >
                                                            {title}
                                                        </button>
                                                        {metaParts.length > 0 && (
                                                            <small className="tc-capitalize">
                                                                {metaParts.join(' · ')}
                                                            </small>
                                                        )}
                                                        {visibleTags.length > 0 && (
                                                            <div className="chw-tag-row">
                                                                {visibleTags.slice(0, 3).map((tag) => (
                                                                    <span key={tag} className="chw-visible-tag">
                                                                        {tag}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>
                                                <td data-label="Lesson" className="chw-all-table__lesson-cell">
                                                    {!readOnly && lessonBuckets.length > 0 ? (
                                                        <select
                                                            className="chw-move-select"
                                                            aria-label="Move homework to lesson"
                                                            value={effectiveOccurrenceId}
                                                            disabled={isMoving}
                                                            onChange={(event) =>
                                                                void handleMoveHomeworkToLesson(
                                                                    item,
                                                                    event.currentTarget.value,
                                                                    effectiveOccurrenceId,
                                                                )
                                                            }
                                                        >
                                                            {lessonBuckets.map((lessonBucket) => (
                                                                <option
                                                                    key={lessonBucket.occurrenceId}
                                                                    value={lessonBucket.occurrenceId}
                                                                >
                                                                    {formatLessonBucketOptionLabel(lessonBucket)}
                                                                </option>
                                                            ))}
                                                            <option value="">General (unlinked)</option>
                                                        </select>
                                                    ) : (
                                                        <span className="chw-all-table__lesson-text">
                                                            {staticLessonLabel}
                                                        </span>
                                                    )}
                                                </td>
                                                <td data-label="Status">
                                                    <span
                                                        className={`tc-pill ${homeworkStatusTone(item.status)}`}
                                                    >
                                                        {homeworkStatusLabel(item.status)}
                                                    </span>
                                                </td>
                                                <td className="tc-cell-date" data-label="Due">
                                                    {item.scheduling?.dueDate
                                                        ? formatVietnamDateTime(item.scheduling.dueDate)
                                                        : 'No due date'}
                                                </td>
                                                <td data-label="Submissions">
                                                    <div className="tc-progress-cell">
                                                        <span
                                                            className="tc-progress-bar"
                                                            aria-hidden="true"
                                                        >
                                                            <span style={{ width: `${pct}%` }} />
                                                        </span>
                                                        <span className="tc-tabular">
                                                            {submitted} / {total}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td className="tc-col-right tc-td--actions">
                                                    <button
                                                        type="button"
                                                        className="tc-btn"
                                                        onClick={() => onOpenHomeworkDetail(item.id)}
                                                    >
                                                        <span>Inspect</span>
                                                        <IconArrowUpRight
                                                            size={14}
                                                            stroke={1.8}
                                                            aria-hidden="true"
                                                        />
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            ) : (
                <div
                    id="chw-panel-by-lesson"
                    role="tabpanel"
                    aria-labelledby="chw-subtab-by-lesson"
                    className="chw-split"
                    data-testid="class-homework-lesson-split"
                >
                    <nav className="chw-rail" aria-label={hasSchedule ? 'Class lessons' : 'Assignment dates'}>
                        {hasSchedule && (
                            <div className="chw-rail__head">
                                <div className="chw-rail__filters" role="group" aria-label="Filter lessons">
                                    <button
                                        type="button"
                                        className={`chw-rail__filter-btn${railFilter === 'recent' ? ' is-active' : ''}`}
                                        aria-pressed={railFilter === 'recent'}
                                        onClick={() => setRailFilter('recent')}
                                    >
                                        Recent
                                    </button>
                                    <button
                                        type="button"
                                        className={`chw-rail__filter-btn${railFilter === 'with_homework' ? ' is-active' : ''}`}
                                        aria-pressed={railFilter === 'with_homework'}
                                        onClick={() => setRailFilter('with_homework')}
                                    >
                                        With homework ({bucketsWithHomeworkCount})
                                    </button>
                                    <button
                                        type="button"
                                        className={`chw-rail__filter-btn${railFilter === 'all' ? ' is-active' : ''}`}
                                        aria-pressed={railFilter === 'all'}
                                        onClick={() => setRailFilter('all')}
                                    >
                                        All ({lessonCount})
                                    </button>
                                </div>
                            </div>
                        )}

                        {visibleRailBuckets.length === 0 ? (
                            <div className="chw-rail__empty">
                                No lessons with homework yet.
                            </div>
                        ) : (
                            <div className="chw-rail__list" data-testid="class-homework-lesson-rail">
                                {visibleRailBuckets.map((bucket) => {
                                    const isSelected = bucket.key === selectedBucket?.key;
                                    const count = bucket.items.length;
                                    const startClock = bucket.timeLabel?.split('–')[0];
                                    const isAdHoc =
                                        bucket.kind === 'lesson' &&
                                        (bucket.occurrenceKind === 'extra' || bucket.occurrenceKind === 'makeup');
                                    const adHocBadgeLabel =
                                        bucket.occurrenceKind === 'extra'
                                            ? 'Extra'
                                            : bucket.occurrenceKind === 'makeup'
                                                ? 'Make-up'
                                                : null;
                                    const subMeta = isAdHoc
                                        ? bucket.timeLabel || bucket.dateLabel
                                        : bucket.kind === 'lesson'
                                            ? [bucket.dateLabel, startClock].filter(Boolean).join(' · ')
                                            : bucket.dateLabel;

                                    return (
                                        <button
                                            key={bucket.key}
                                            type="button"
                                            className={`chw-rail__item${isSelected ? ' is-selected' : ''}${bucket.kind === 'general' ? ' is-general' : ''}${isAdHoc ? ' is-adhoc' : ''}`}
                                            aria-pressed={isSelected}
                                            data-lesson-key={bucket.key}
                                            onClick={() => setSelectedBucketKey(bucket.key)}
                                        >
                                            <span className="chw-rail__item-top">
                                                <span className="chw-rail__item-title-wrap">
                                                    <span className="chw-rail__item-title">{bucket.label}</span>
                                                    {adHocBadgeLabel && (
                                                        <span className="chw-rail__tag is-adhoc">{adHocBadgeLabel}</span>
                                                    )}
                                                    {bucket.isToday ? (
                                                        <span className="chw-rail__tag">Today</span>
                                                    ) : bucket.isCurrent ? (
                                                        <span className="chw-rail__tag">Current</span>
                                                    ) : null}
                                                </span>
                                                <span
                                                    className={`chw-rail__count${count > 0 ? ' has-items' : ''}`}
                                                    aria-label={`${count} ${count === 1 ? 'assignment' : 'assignments'}`}
                                                >
                                                    {count}
                                                </span>
                                            </span>
                                            <span className="chw-rail__item-sub">{subMeta}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </nav>

                    <section
                        className="chw-workspace"
                        aria-label={selectedBucket ? `${selectedBucket.label} homework` : 'Lesson homework'}
                        data-testid="class-homework-lesson-workspace"
                    >
                        {selectedBucket && (
                            <>
                                <header className="chw-workspace__head">
                                    <div className="chw-workspace__head-copy">
                                        <div className="chw-workspace__title-row">
                                            <h3 className="chw-workspace__title">{selectedBucket.label}</h3>
                                            {selectedBucket.occurrenceKind === 'extra' && (
                                                <span className="chw-rail__tag is-adhoc">Extra session</span>
                                            )}
                                            {selectedBucket.occurrenceKind === 'makeup' && (
                                                <span className="chw-rail__tag is-adhoc">Make-up session</span>
                                            )}
                                            {selectedBucket.isToday && (
                                                <span className="chw-rail__tag">Today</span>
                                            )}
                                            <span className="tc-pill">
                                                {selectedBucket.items.length}{' '}
                                                {selectedBucket.items.length === 1 ? 'assignment' : 'assignments'}
                                            </span>
                                        </div>
                                        <div className="chw-workspace__meta">
                                            <IconCalendarEvent size={13} stroke={1.8} aria-hidden="true" />
                                            <span>
                                                {selectedBucket.fullDateLabel || selectedBucket.dateLabel}
                                                {selectedBucket.timeLabel ? ` · ${selectedBucket.timeLabel}` : ''}
                                            </span>
                                        </div>
                                        {selectedBucket.noteText && (
                                            <p className="chw-workspace__note" title={selectedBucket.noteText}>
                                                <span className="chw-workspace__note-label">Topic:</span>
                                                <span className="chw-workspace__note-text">{selectedBucket.noteText}</span>
                                            </p>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        className="tc-btn is-primary"
                                        disabled={readOnly}
                                        title={readOnly ? 'Restore this class to assign homework' : undefined}
                                        onClick={handleAssignForSelected}
                                    >
                                        <IconPlus size={14} stroke={2} aria-hidden="true" />
                                        <span>{assignToSelectedLabel}</span>
                                    </button>
                                </header>

                                <div className="chw-workspace__body">
                                    {selectedBucket.items.length === 0 ? (
                                        <div className="chw-empty-lesson" data-testid="class-homework-lesson-empty">
                                            <span className="chw-empty-lesson__icon" aria-hidden="true">
                                                <IconClipboardList size={18} stroke={1.7} />
                                            </span>
                                            <p className="chw-empty-lesson__title">
                                                No homework assigned for {selectedBucket.label} yet
                                            </p>
                                            <p className="chw-empty-lesson__meta">
                                                {selectedBucket.fullDateLabel || selectedBucket.dateLabel}
                                                {selectedBucket.timeLabel ? ` · ${selectedBucket.timeLabel}` : ''}
                                            </p>
                                            {!readOnly && (
                                                <button
                                                    type="button"
                                                    className="tc-btn is-primary chw-empty-lesson__cta"
                                                    onClick={handleAssignForSelected}
                                                >
                                                    <IconPlus size={14} stroke={2} aria-hidden="true" />
                                                    <span>{assignToSelectedLabel}</span>
                                                </button>
                                            )}
                                        </div>
                                    ) : (
                                        <div
                                            className="chw-table-wrap"
                                            tabIndex={0}
                                            role="region"
                                            aria-label={`${selectedBucket.label} assignments`}
                                        >
                                            <table className="tc-table tc-table--responsive">
                                                <thead>
                                                    <tr>
                                                        <th>Homework</th>
                                                        <th>Status</th>
                                                        <th>Due</th>
                                                        <th>Submissions</th>
                                                        <th className="tc-col-right">Open</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {selectedBucket.items.map((item) => {
                                                        const submitted = item.stats?.submitted ?? 0;
                                                        const total = item.stats?.totalAssigned ?? 0;
                                                        const pct =
                                                            total > 0
                                                                ? Math.min(100, Math.round((submitted / total) * 100))
                                                                : 0;
                                                        const title = item.title || item.materialTitle;
                                                        const metaParts = [
                                                            item.materialSkill,
                                                            item.materialType,
                                                        ].filter(Boolean);
                                                        const visibleTags = stripInternalHomeworkTags(item.tags);

                                                        return (
                                                            <tr key={item.id}>
                                                                <td className="tc-td--primary">
                                                                    <div className="tc-cell-primary">
                                                                        <button
                                                                            type="button"
                                                                            className="tc-row-link"
                                                                            onClick={() => onOpenHomeworkDetail(item.id)}
                                                                        >
                                                                            {title}
                                                                        </button>
                                                                        {metaParts.length > 0 && (
                                                                            <small className="tc-capitalize">
                                                                                {metaParts.join(' · ')}
                                                                            </small>
                                                                        )}
                                                                        {visibleTags.length > 0 && (
                                                                            <div className="chw-tag-row">
                                                                                {visibleTags.slice(0, 3).map((tag) => (
                                                                                    <span key={tag} className="chw-visible-tag">
                                                                                        {tag}
                                                                                    </span>
                                                                                ))}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </td>
                                                                <td data-label="Status">
                                                                    <span
                                                                        className={`tc-pill ${homeworkStatusTone(item.status)}`}
                                                                    >
                                                                        {homeworkStatusLabel(item.status)}
                                                                    </span>
                                                                </td>
                                                                <td className="tc-cell-date" data-label="Due">
                                                                    {item.scheduling?.dueDate
                                                                        ? formatVietnamDateTime(item.scheduling.dueDate)
                                                                        : 'No due date'}
                                                                </td>
                                                                <td data-label="Submissions">
                                                                    <div className="tc-progress-cell">
                                                                        <span
                                                                            className="tc-progress-bar"
                                                                            aria-hidden="true"
                                                                        >
                                                                            <span style={{ width: `${pct}%` }} />
                                                                        </span>
                                                                        <span className="tc-tabular">
                                                                            {submitted} / {total}
                                                                        </span>
                                                                    </div>
                                                                </td>
                                                                <td className="tc-col-right tc-td--actions">
                                                                    <button
                                                                        type="button"
                                                                        className="tc-btn"
                                                                        onClick={() => onOpenHomeworkDetail(item.id)}
                                                                    >
                                                                        <span>Inspect</span>
                                                                        <IconArrowUpRight
                                                                            size={14}
                                                                            stroke={1.8}
                                                                            aria-hidden="true"
                                                                        />
                                                                    </button>
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </section>
                </div>
            )}
        </div>
    );
};
