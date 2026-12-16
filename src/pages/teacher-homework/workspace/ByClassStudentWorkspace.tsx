import React, { useMemo, useState } from 'react';
import {
    IconArrowLeft,
    IconArrowRight,
    IconChevronRight,
    IconRefresh,
    IconSearch,
    IconUser,
    IconX,
} from '@tabler/icons-react';
import { TeacherStateBlock } from '../../../components/teacher-ui';
import { isBookHomeworkCompatibilityProjection } from '../../../services/book-homework/bookHomeworkCompatibilityProjection.service';
import type { HomeworkAssignment } from '../../../types/homework.types';
import {
    formatMaterialLabel,
    formatVietnamShortDateTime,
    getFallbackAssignmentMetrics,
    getHumanHomeworkStatus,
    getInitials,
    isRawUidLike,
    normalizeVietnamese,
    pickAvatarTone,
    resolveStudentDisplayIdentity,
    type AssignmentMetrics,
} from './homeworkCalendarUtils';
import {
    useClassDirectoryRosterSearch,
    useClassRosterHealth,
    type ClassRosterHealthRow,
} from './useHomeworkHydration';
import { HomeworkHoverCard } from './HomeworkHoverCard';

export interface SelectedClassContext {
    readonly classId: string;
    readonly className: string;
}

export interface InspectedStudentTarget {
    readonly studentId: string;
    readonly studentName: string;
    readonly classId?: string;
    readonly className?: string;
}

export interface ByClassStudentWorkspaceProps {
    readonly assignments: readonly HomeworkAssignment[];
    readonly selectedClass: SelectedClassContext | null;
    readonly inspectedStudentId: string | null;
    readonly metricsByHomeworkId: ReadonlyMap<string, AssignmentMetrics>;
    readonly onSelectClass: (next: SelectedClassContext | null) => void;
    readonly onSelectStudent: (student: InspectedStudentTarget) => void;
    readonly onOpenDetail: (homework: HomeworkAssignment) => void;
    readonly onCreateHomework: () => void;
}

interface ClassTargetSummary {
    readonly classId: string;
    readonly className: string;
    readonly activeCount: number;
    readonly overdueCount: number;
    readonly totalCount: number;
    readonly studentCount: number;
    readonly avgCompletionRate: number;
    readonly assignments: HomeworkAssignment[];
}

interface SearchableStudentSummary {
    readonly studentId: string;
    readonly studentName: string;
    readonly studentEmail?: string;
    readonly shortId?: string;
    readonly isFallbackName: boolean;
    readonly classId?: string;
    readonly className?: string;
    readonly directCount: number;
    readonly classAssignmentCount: number;
    readonly overdueCount: number;
    readonly searchableTitles: readonly string[];
}

export const ByClassStudentWorkspace: React.FC<ByClassStudentWorkspaceProps> = ({
    assignments,
    selectedClass,
    inspectedStudentId,
    metricsByHomeworkId,
    onSelectClass,
    onSelectStudent,
    onOpenDetail,
    onCreateHomework,
}) => {
    const [search, setSearch] = useState('');
    const [now] = useState(() => Date.now());

    const activeAssignments = useMemo(
        () => assignments.filter((hw) => !hw.archived),
        [assignments],
    );

    const { classTargets, directStudents } = useMemo(() => {
        const classMap = new Map<string, { name: string; items: HomeworkAssignment[] }>();
        const studentMap = new Map<string, { name: string; items: HomeworkAssignment[] }>();
        const harvestedNames = new Map<string, string>();

        // First pass: harvest any readable student name from any assignment targeting this student.
        for (const hw of activeAssignments) {
            if (hw.target.type === 'students' && hw.target.studentNames) {
                hw.target.studentIds.forEach((studentId, index) => {
                    const candidate = hw.target.type === 'students' ? hw.target.studentNames?.[index]?.trim() : undefined;
                    if (candidate && !isRawUidLike(candidate) && !harvestedNames.has(studentId)) {
                        harvestedNames.set(studentId, candidate);
                    }
                });
            }
        }

        for (const hw of activeAssignments) {
            if (hw.target.type === 'class') {
                const entry = classMap.get(hw.target.classId) ?? {
                    name: hw.target.className || hw.target.classId,
                    items: [],
                };
                entry.items.push(hw);
                classMap.set(hw.target.classId, entry);
            } else if (hw.target.type === 'students') {
                hw.target.studentIds.forEach((studentId, index) => {
                    const candidate = hw.target.type === 'students'
                        ? (hw.target.studentNames?.[index] || '')
                        : '';
                    const bestName = harvestedNames.get(studentId) || candidate;
                    const entry = studentMap.get(studentId) ?? { name: bestName, items: [] };
                    if (!entry.name && bestName) {
                        entry.name = bestName;
                    }
                    entry.items.push(hw);
                    studentMap.set(studentId, entry);
                });
            }
        }

        const classes: ClassTargetSummary[] = Array.from(classMap.entries()).map(([classId, data]) => {
            const nonClosed = data.items.filter((hw) => hw.status !== 'closed');
            const activeCount = nonClosed.filter((hw) => hw.status === 'active' || hw.status === 'scheduled').length;
            const overdueCount = nonClosed.filter(
                (hw) => hw.status === 'past_due' || (hw.status !== 'scheduled' && hw.scheduling.dueDate < now),
            ).length;
            const latest = [...data.items].sort((a, b) => b.createdAt - a.createdAt)[0];
            const studentCount = latest?.stats?.totalAssigned ?? 0;

            const legacyItems = data.items.filter((hw) => !isBookHomeworkCompatibilityProjection(hw));
            const completionSum = legacyItems.reduce((sum, hw) => {
                const m = metricsByHomeworkId.get(hw.id) ?? getFallbackAssignmentMetrics(hw);
                return sum + m.completionRate;
            }, 0);
            const avgCompletionRate = legacyItems.length > 0
                ? Math.round(completionSum / legacyItems.length)
                : 0;

            return {
                classId,
                className: data.name,
                activeCount,
                overdueCount,
                totalCount: data.items.length,
                studentCount,
                avgCompletionRate,
                assignments: data.items,
            };
        }).sort((a, b) => {
            if (b.overdueCount !== a.overdueCount) return b.overdueCount - a.overdueCount;
            if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
            return a.className.localeCompare(b.className, 'vi', { sensitivity: 'base' });
        });

        const directStudents: SearchableStudentSummary[] = Array.from(studentMap.entries()).map(([studentId, data]) => {
            const nonClosed = data.items.filter((hw) => hw.status !== 'closed');
            const overdueCount = nonClosed.filter(
                (hw) => hw.status === 'past_due' || (hw.status !== 'scheduled' && hw.scheduling.dueDate < now),
            ).length;
            const identity = resolveStudentDisplayIdentity(studentId, data.name);
            return {
                studentId,
                studentName: identity.displayName,
                shortId: identity.shortId,
                isFallbackName: identity.isFallback,
                directCount: data.items.length,
                classAssignmentCount: 0,
                overdueCount,
                searchableTitles: data.items.map((hw) => hw.title || hw.materialTitle),
            };
        });

        return { classTargets: classes, directStudents };
    }, [activeAssignments, metricsByHomeworkId, now]);

    const classTargetIds = useMemo(
        () => classTargets.map((cls) => cls.classId),
        [classTargets],
    );

    const activeClassSummary = useMemo(
        () => (selectedClass
            ? classTargets.find((item) => item.classId === selectedClass.classId) ?? null
            : null),
        [classTargets, selectedClass],
    );

    const activeClassHomework = useMemo(
        () => activeClassSummary?.assignments ?? [],
        [activeClassSummary],
    );

    const rosterHealth = useClassRosterHealth(
        selectedClass?.classId ?? null,
        activeClassHomework,
    );

    const normalizedSearch = normalizeVietnamese(search);
    const hasSearchQuery = normalizedSearch.length > 0;

    const directoryRosterSearch = useClassDirectoryRosterSearch(
        classTargetIds,
        !selectedClass && hasSearchQuery,
    );

    const searchableStudents = useMemo<SearchableStudentSummary[]>(() => {
        if (!hasSearchQuery) return [];
        const byStudentId = new Map<string, SearchableStudentSummary>();

        for (const stu of directStudents) {
            byStudentId.set(stu.studentId, stu);
        }

        const classById = new Map(classTargets.map((cls) => [cls.classId, cls]));

        directoryRosterSearch.studentsByClassId.forEach((rosterStudents, classId) => {
            const cls = classById.get(classId);
            if (!cls) return;
            const classTitles = cls.assignments.map((hw) => hw.title || hw.materialTitle);
            for (const member of rosterStudents) {
                const existing = byStudentId.get(member.studentId);
                if (existing) {
                    const useRosterName = existing.isFallbackName && member.studentName !== 'Student';
                    byStudentId.set(member.studentId, {
                        ...existing,
                        studentName: useRosterName ? member.studentName : existing.studentName,
                        studentEmail: existing.studentEmail ?? member.studentEmail,
                        shortId: useRosterName ? undefined : existing.shortId,
                        isFallbackName: useRosterName ? false : existing.isFallbackName,
                        classId: existing.classId ?? cls.classId,
                        className: existing.className ?? cls.className,
                        classAssignmentCount: existing.classAssignmentCount + cls.totalCount,
                        overdueCount: existing.overdueCount + cls.overdueCount,
                        searchableTitles: [...existing.searchableTitles, ...classTitles],
                    });
                } else {
                    const identity = resolveStudentDisplayIdentity(member.studentId, member.studentName);
                    byStudentId.set(member.studentId, {
                        studentId: member.studentId,
                        studentName: identity.displayName,
                        studentEmail: member.studentEmail,
                        shortId: identity.shortId,
                        isFallbackName: identity.isFallback,
                        classId: cls.classId,
                        className: cls.className,
                        directCount: 0,
                        classAssignmentCount: cls.totalCount,
                        overdueCount: cls.overdueCount,
                        searchableTitles: classTitles,
                    });
                }
            }
        });

        return Array.from(byStudentId.values()).sort((a, b) => {
            if (b.overdueCount !== a.overdueCount) return b.overdueCount - a.overdueCount;
            return a.studentName.localeCompare(b.studentName, 'vi', { sensitivity: 'base' });
        });
    }, [classTargets, directStudents, directoryRosterSearch.studentsByClassId, hasSearchQuery]);

    const filteredClasses = useMemo(() => {
        if (!hasSearchQuery) return classTargets;
        return classTargets.filter((cls) =>
            normalizeVietnamese(cls.className).includes(normalizedSearch)
            || cls.assignments.some((hw) =>
                normalizeVietnamese(hw.title || hw.materialTitle).includes(normalizedSearch),
            ),
        );
    }, [classTargets, hasSearchQuery, normalizedSearch]);

    const filteredStudents = useMemo(() => {
        if (!hasSearchQuery) return [];
        return searchableStudents.filter((stu) =>
            normalizeVietnamese(stu.studentName).includes(normalizedSearch)
            || (stu.studentEmail && normalizeVietnamese(stu.studentEmail).includes(normalizedSearch))
            || (stu.className && normalizeVietnamese(stu.className).includes(normalizedSearch))
            || stu.searchableTitles.some((title) => normalizeVietnamese(title).includes(normalizedSearch)),
        );
    }, [hasSearchQuery, normalizedSearch, searchableStudents]);

    const filteredRosterRows = useMemo(() => {
        if (!normalizedSearch) return rosterHealth.rows;
        return rosterHealth.rows.filter((row) =>
            normalizeVietnamese(row.studentName).includes(normalizedSearch)
            || (row.studentEmail && normalizeVietnamese(row.studentEmail).includes(normalizedSearch)),
        );
    }, [normalizedSearch, rosterHealth.rows]);

    // ── Level B: 2-Column Selected Class Workspace ─────────────────────────
    if (selectedClass) {
        const classTitle = activeClassSummary?.className ?? selectedClass.className;
        const totalStudents = rosterHealth.rows.length || activeClassSummary?.studentCount || 0;
        const overdueCount = activeClassSummary?.overdueCount ?? 0;

        return (
            <div className="hw-class-workspace" data-testid="hw-class-workspace">
                <div className="hw-class-workspace__head">
                    <div className="hw-class-workspace__identity">
                        <button
                            type="button"
                            className="hw-ws-btn"
                            onClick={() => {
                                setSearch('');
                                onSelectClass(null);
                            }}
                        >
                            <IconArrowLeft size={14} stroke={1.9} aria-hidden="true" />
                            <span>All Classes</span>
                        </button>
                        <div className="hw-class-workspace__title-group">
                            <span
                                className={`hw-monogram hw-monogram--lg hw-monogram--${pickAvatarTone(selectedClass.classId)}`}
                                aria-hidden="true"
                            >
                                {getInitials(classTitle)}
                            </span>
                            <div>
                                <h2 className="hw-class-workspace__title">{classTitle}</h2>
                                <p className="hw-dim">
                                    {totalStudents} student{totalStudents === 1 ? '' : 's'}
                                    {' · '}
                                    {activeClassHomework.length} assignment{activeClassHomework.length === 1 ? '' : 's'}
                                    {overdueCount > 0 ? ` · ${overdueCount} overdue` : ''}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="hw-class-split-layout">
                    {/* Left Column (Main) — Class Assignments */}
                    <section
                        className="hw-class-assignments-panel"
                        data-testid="hw-class-assignments-panel"
                        aria-label="Class assignments"
                    >
                        <div className="hw-class-panel-head">
                            <h3 className="hw-class-panel-head__title">
                                <span>Class Assignments</span>
                                <span className="hw-count-pill">{activeClassHomework.length}</span>
                            </h3>
                        </div>

                        {activeClassHomework.length === 0 ? (
                            <div className="hw-empty-state">
                                <h4 className="hw-empty-state__title">No assignments in this class yet</h4>
                                <p className="hw-empty-state__detail">
                                    Assign homework to {classTitle} to track submissions here.
                                </p>
                                <button
                                    type="button"
                                    className="hw-ws-btn hw-ws-btn--primary"
                                    onClick={onCreateHomework}
                                >
                                    Assign homework
                                </button>
                            </div>
                        ) : (
                            <div className="hw-table-wrap" role="region" aria-label="Class assignments table">
                                <table
                                    className="hw-ledger-table hw-class-assignments-table"
                                    data-testid="hw-class-assignments-table"
                                >
                                    <thead>
                                        <tr>
                                            <th>Assignment</th>
                                            <th>Due Date</th>
                                            <th>Status</th>
                                            <th>Progress</th>
                                            <th className="hw-ledger-table__act-col" aria-label="Open" />
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {activeClassHomework.map((hw) => {
                                            const isBook = isBookHomeworkCompatibilityProjection(hw);
                                            const metrics = metricsByHomeworkId.get(hw.id) ?? getFallbackAssignmentMetrics(hw);
                                            const status = getHumanHomeworkStatus(hw, now, metrics);
                                            return (
                                                <tr key={hw.id} className="hw-ledger-row">
                                                    <td className="hw-class-col-title">
                                                        <div className="hw-ledger-title-block">
                                                            <HomeworkHoverCard
                                                                homework={hw}
                                                                metrics={metrics}
                                                                onOpenDetail={onOpenDetail}
                                                            />
                                                            <span className="hw-dim">{formatMaterialLabel(hw)}</span>
                                                        </div>
                                                    </td>
                                                    <td className="hw-tnum hw-class-col-due">
                                                        {formatVietnamShortDateTime(hw.scheduling.dueDate)}
                                                    </td>
                                                    <td className="hw-class-col-status">
                                                        <span className={`hw-status-ink hw-status-ink--${status.tone}`}>
                                                            <span className={`hw-dot hw-dot--${status.tone}`} aria-hidden="true" />
                                                            <span>{status.label}</span>
                                                        </span>
                                                    </td>
                                                    <td className="hw-tnum hw-class-col-progress">
                                                        {isBook ? (
                                                            <span className="hw-dim">Book projection</span>
                                                        ) : (
                                                            `${metrics.uniqueSubmitted} / ${metrics.totalAssigned}`
                                                        )}
                                                    </td>
                                                    <td className="hw-ledger-table__act-col">
                                                        <button
                                                            type="button"
                                                            className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--sm hw-ws-btn--accent-text"
                                                            onClick={() => onOpenDetail(hw)}
                                                        >
                                                            <span>Open Detail</span>
                                                            <IconArrowRight size={13} stroke={1.9} aria-hidden="true" />
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>

                    {/* Right Column (Extra Module) — Student Roster */}
                    <aside
                        className="hw-class-roster-panel"
                        data-testid="hw-class-roster-panel"
                        aria-label="Student roster"
                    >
                        <div className="hw-class-panel-head hw-class-roster-panel__head">
                            <h3 className="hw-class-panel-head__title">
                                <span>Student Roster</span>
                                <span className="hw-count-pill">{totalStudents}</span>
                            </h3>
                            <button
                                type="button"
                                className="hw-icon-btn"
                                aria-label="Refresh class roster"
                                onClick={() => void rosterHealth.refetch()}
                            >
                                <IconRefresh size={15} stroke={1.8} aria-hidden="true" />
                            </button>
                        </div>

                        <div className="hw-class-roster-panel__search">
                            <div className="hw-search-field">
                                <IconSearch size={15} stroke={1.8} className="hw-search-field__icon" aria-hidden="true" />
                                <input
                                    type="search"
                                    className="hw-search-field__input"
                                    placeholder="Find a student in this class..."
                                    aria-label="Search students in class"
                                    value={search}
                                    onChange={(event) => setSearch(event.target.value)}
                                />
                                {search ? (
                                    <button
                                        type="button"
                                        className="hw-search-field__clear"
                                        aria-label="Clear student search"
                                        onClick={() => setSearch('')}
                                    >
                                        <IconX size={14} stroke={2} aria-hidden="true" />
                                    </button>
                                ) : null}
                            </div>
                            {rosterHealth.totalAssignmentCount > rosterHealth.hydratedAssignmentCount ? (
                                <span className="hw-dim hw-class-roster-panel__note">
                                    Health reflects the {rosterHealth.hydratedAssignmentCount} most recent assignments.
                                </span>
                            ) : null}
                        </div>

                        {rosterHealth.loading ? (
                            <TeacherStateBlock
                                variant="loading"
                                title="Loading student homework health..."
                                compact
                            />
                        ) : rosterHealth.error ? (
                            <TeacherStateBlock
                                variant="error"
                                title="Unable to load class roster"
                                detail={rosterHealth.error}
                                actionLabel="Retry"
                                onAction={() => void rosterHealth.refetch()}
                                compact
                            />
                        ) : filteredRosterRows.length === 0 ? (
                            <div className="hw-empty-state hw-empty-state--compact">
                                <h4 className="hw-empty-state__title">No students found</h4>
                                <p className="hw-empty-state__detail">
                                    {search
                                        ? 'No student names match your search in this class.'
                                        : 'Enroll students in this class to track their homework progress.'}
                                </p>
                            </div>
                        ) : (
                            <div className="hw-table-wrap hw-roster-table-wrap" role="region" aria-label="Student roster table">
                                <table className="hw-ledger-table hw-roster-table" data-testid="hw-class-roster-table">
                                    <thead>
                                        <tr>
                                            <th>Student</th>
                                            <th>Completed</th>
                                            <th>Overdue</th>
                                            <th>Avg Score</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredRosterRows.map((row: ClassRosterHealthRow) => {
                                            const isInspected = inspectedStudentId === row.studentId;
                                            const pct = row.assignedCount > 0
                                                ? Math.min(100, (row.completedCount / row.assignedCount) * 100)
                                                : 0;
                                            const subNote = row.inProgressCount > 0
                                                ? `${row.inProgressCount} in progress`
                                                : row.assignedCount > 0 && row.completedCount >= row.assignedCount
                                                    ? 'All caught up'
                                                    : row.assignedCount - row.completedCount > 0
                                                        ? `${row.assignedCount - row.completedCount} remaining`
                                                        : 'No active homework';
                                            const handleInspectStudent = () =>
                                                onSelectStudent({
                                                    studentId: row.studentId,
                                                    studentName: row.studentName,
                                                    classId: selectedClass.classId,
                                                    className: classTitle,
                                                });

                                            return (
                                                <tr
                                                    key={row.studentId}
                                                    className={`hw-ledger-row hw-roster-row${isInspected ? ' is-selected' : ''}`}
                                                    data-testid={`hw-roster-student-${row.studentId}`}
                                                    onClick={handleInspectStudent}
                                                >
                                                    <td className="hw-roster-col-student">
                                                        <div className="hw-student-cell">
                                                            <span
                                                                className={`hw-avatar hw-avatar--${pickAvatarTone(row.studentId)}`}
                                                                aria-hidden="true"
                                                            >
                                                                {getInitials(row.studentName)}
                                                            </span>
                                                            <div className="hw-student-cell__copy">
                                                                <button
                                                                    type="button"
                                                                    className="hw-roster-student-trigger"
                                                                    aria-pressed={isInspected}
                                                                    onClick={(event) => {
                                                                        event.stopPropagation();
                                                                        handleInspectStudent();
                                                                    }}
                                                                >
                                                                    {row.studentName}
                                                                </button>
                                                                <span className="hw-dim">{subNote}</span>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="hw-roster-col-completed">
                                                        <div className="hw-progress-inline">
                                                            <span className="hw-bar-track hw-bar-track--compact" aria-hidden="true">
                                                                <span className="hw-bar-done" style={{ width: `${pct}%` }} />
                                                            </span>
                                                            <span className="hw-tnum">
                                                                {row.completedCount} / {row.assignedCount}
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td className="hw-roster-col-overdue">
                                                        {row.overdueCount > 0 ? (
                                                            <span className="hw-status-ink hw-status-ink--red">
                                                                <span className="hw-dot hw-dot--red" aria-hidden="true" />
                                                                <span>{row.overdueCount} overdue</span>
                                                            </span>
                                                        ) : (
                                                            <span className="hw-dim">0</span>
                                                        )}
                                                    </td>
                                                    <td className="hw-tnum hw-roster-col-score">
                                                        {row.averageScore !== null ? (
                                                            <span
                                                                className={`hw-score-ink hw-score-ink--${
                                                                    row.averageScore >= 80
                                                                        ? 'sage'
                                                                        : row.averageScore >= 60
                                                                            ? 'warm'
                                                                            : 'red'
                                                                }`}
                                                            >
                                                                {row.averageScore}%
                                                            </span>
                                                        ) : (
                                                            <span className="hw-dim">—</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </aside>
                </div>
            </div>
        );
    }

    // ── Level A: Full-Width Class Directory (with on-demand student search) ──
    const hasDirectoryResults = filteredClasses.length > 0 || (hasSearchQuery && filteredStudents.length > 0);

    return (
        <div className="hw-targets-dir" data-testid="hw-targets-directory">
            <div className="hw-catalog-toolbar">
                <div className="hw-search-field">
                    <IconSearch size={15} stroke={1.8} className="hw-search-field__icon" aria-hidden="true" />
                    <input
                        type="search"
                        className="hw-search-field__input"
                        placeholder="Search classes or students..."
                        aria-label="Search classes or students"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                    />
                    {search ? (
                        <button
                            type="button"
                            className="hw-search-field__clear"
                            aria-label="Clear search"
                            onClick={() => setSearch('')}
                        >
                            <IconX size={14} stroke={2} aria-hidden="true" />
                        </button>
                    ) : null}
                </div>
            </div>

            {hasSearchQuery && directoryRosterSearch.loading && !hasDirectoryResults ? (
                <TeacherStateBlock
                    variant="loading"
                    title="Searching students..."
                    compact
                />
            ) : !hasDirectoryResults ? (
                <div className="hw-empty-state">
                    <h3 className="hw-empty-state__title">
                        {hasSearchQuery
                            ? 'No matching classes or students'
                            : 'No class homework yet'}
                    </h3>
                    <p className="hw-empty-state__detail">
                        {hasSearchQuery
                            ? directoryRosterSearch.failedCount > 0
                                ? `Some class rosters (${directoryRosterSearch.failedCount}) could not be loaded.`
                                : 'No classes or students match your search.'
                            : directStudents.length > 0
                                ? 'Search for a student above to inspect direct assignments, or assign homework to a class.'
                                : 'Assign homework to a class to view progress by class.'}
                    </p>
                    {hasSearchQuery && directoryRosterSearch.failedCount > 0 ? (
                        <button
                            type="button"
                            className="hw-ws-btn"
                            onClick={directoryRosterSearch.retry}
                        >
                            <IconRefresh size={14} stroke={1.9} aria-hidden="true" />
                            <span>Retry roster search</span>
                        </button>
                    ) : null}
                    {!hasSearchQuery ? (
                        <button
                            type="button"
                            className="hw-ws-btn hw-ws-btn--primary"
                            onClick={onCreateHomework}
                        >
                            Assign homework
                        </button>
                    ) : null}
                </div>
            ) : (
                <div className="hw-dir-sections">
                    {hasSearchQuery && directoryRosterSearch.failedCount > 0 && !directoryRosterSearch.loading ? (
                        <div role="status" className="hw-roster-search-warning" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', padding: '0.5rem 0.75rem', borderRadius: '8px', background: 'rgba(154, 61, 52, 0.07)', border: '1px solid rgba(154, 61, 52, 0.22)' }}>
                            <span className="hw-dim">
                                Could not search {directoryRosterSearch.failedCount} class roster{directoryRosterSearch.failedCount === 1 ? '' : 's'}.
                            </span>
                            <button
                                type="button"
                                className="hw-ws-btn"
                                onClick={directoryRosterSearch.retry}
                            >
                                <IconRefresh size={13} stroke={1.9} aria-hidden="true" />
                                <span>Retry</span>
                            </button>
                        </div>
                    ) : null}
                    {filteredClasses.length > 0 ? (
                        <section className="hw-dir-section" aria-label="Classes">
                            <h3 className="hw-dir-section__heading">
                                <span>Classes</span>
                                <span className="hw-count-pill">{filteredClasses.length}</span>
                            </h3>
                            <div className="hw-class-card-grid" role="list">
                                {filteredClasses.map((cls) => (
                                    <button
                                        key={cls.classId}
                                        type="button"
                                        role="listitem"
                                        className="hw-class-card"
                                        data-testid={`hw-class-card-${cls.classId}`}
                                        onClick={() => {
                                            setSearch('');
                                            onSelectClass({ classId: cls.classId, className: cls.className });
                                        }}
                                    >
                                        <div className="hw-class-card__top">
                                            <div className="hw-class-card__identity">
                                                <span
                                                    className={`hw-monogram hw-monogram--lg hw-monogram--${pickAvatarTone(cls.classId)}`}
                                                    aria-hidden="true"
                                                >
                                                    {getInitials(cls.className)}
                                                </span>
                                                <div className="hw-class-card__copy">
                                                    <strong className="hw-dir-row__title">{cls.className}</strong>
                                                    <span className="hw-dim">
                                                        {cls.studentCount} student{cls.studentCount === 1 ? '' : 's'}
                                                        {' · '}
                                                        {cls.totalCount} assignment{cls.totalCount === 1 ? '' : 's'}
                                                    </span>
                                                </div>
                                            </div>
                                            <IconChevronRight size={17} stroke={1.8} className="hw-dir-row__chev" aria-hidden="true" />
                                        </div>

                                        <div className="hw-class-card__progress">
                                            <span className="hw-bar-track hw-bar-track--full" aria-hidden="true">
                                                <span className="hw-bar-done" style={{ width: `${cls.avgCompletionRate}%` }} />
                                            </span>
                                            <span className="hw-class-card__pct hw-tnum">
                                                {cls.avgCompletionRate}% avg completion
                                            </span>
                                        </div>

                                        <div className="hw-class-card__footer">
                                            {cls.overdueCount > 0 ? (
                                                <span className="hw-status-ink hw-status-ink--red">
                                                    <span className="hw-dot hw-dot--red" aria-hidden="true" />
                                                    <span>{cls.overdueCount} overdue</span>
                                                </span>
                                            ) : null}
                                            {cls.overdueCount > 0 && cls.activeCount > 0 ? (
                                                <span className="hw-meta-sep" aria-hidden="true">·</span>
                                            ) : null}
                                            {cls.activeCount > 0 ? (
                                                <span className="hw-status-ink hw-status-ink--sage">
                                                    <span>{cls.activeCount} active</span>
                                                </span>
                                            ) : null}
                                            {cls.overdueCount === 0 && cls.activeCount === 0 ? (
                                                <span className="hw-dim">All caught up</span>
                                            ) : null}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </section>
                    ) : null}

                    {hasSearchQuery && filteredStudents.length > 0 ? (
                        <section className="hw-dir-section" aria-label="Matching students">
                            <h3 className="hw-dir-section__heading">
                                <span>Matching Students</span>
                                <span className="hw-count-pill">{filteredStudents.length}</span>
                            </h3>
                            <div className="hw-dir-list" role="list">
                                {filteredStudents.map((stu) => {
                                    const isInspected = inspectedStudentId === stu.studentId;
                                    const contextMeta = stu.className && stu.directCount > 0
                                        ? `${stu.className} · ${stu.directCount} direct assignment${stu.directCount === 1 ? '' : 's'}`
                                        : stu.className
                                            ? `${stu.className} · ${stu.classAssignmentCount} class assignment${stu.classAssignmentCount === 1 ? '' : 's'}`
                                            : `${stu.directCount} direct assignment${stu.directCount === 1 ? '' : 's'}`;

                                    return (
                                        <button
                                            key={stu.studentId}
                                            type="button"
                                            role="listitem"
                                            className={`hw-dir-row${isInspected ? ' is-selected' : ''}`}
                                            data-testid={`hw-search-student-${stu.studentId}`}
                                            onClick={() =>
                                                onSelectStudent({
                                                    studentId: stu.studentId,
                                                    studentName: stu.studentName,
                                                    ...(stu.classId ? { classId: stu.classId, className: stu.className } : {}),
                                                })
                                            }
                                        >
                                            <div className="hw-dir-row__left">
                                                <span
                                                    className={`hw-avatar hw-avatar--${stu.classId ? pickAvatarTone(stu.studentId) : 'sand'}`}
                                                    aria-hidden="true"
                                                >
                                                    {stu.isFallbackName ? <IconUser size={15} stroke={1.8} /> : getInitials(stu.studentName)}
                                                </span>
                                                <div className="hw-dir-row__copy">
                                                    <span className="hw-dir-row__title-wrap">
                                                        <strong className="hw-dir-row__title">{stu.studentName}</strong>
                                                        {stu.shortId ? (
                                                            <span className="hw-uid-chip">{stu.shortId}</span>
                                                        ) : null}
                                                    </span>
                                                    <span className="hw-dim">{contextMeta}</span>
                                                </div>
                                            </div>

                                            <div className="hw-dir-row__right">
                                                {stu.overdueCount > 0 ? (
                                                    <span className="hw-status-ink hw-status-ink--red">
                                                        <span className="hw-dot hw-dot--red" aria-hidden="true" />
                                                        <span>{stu.overdueCount} overdue</span>
                                                    </span>
                                                ) : null}
                                                <span className="hw-dir-inspect-link">
                                                    <span>Inspect</span>
                                                    <IconArrowRight size={13} stroke={1.9} aria-hidden="true" />
                                                </span>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    ) : null}
                </div>
            )}
        </div>
    );
};
