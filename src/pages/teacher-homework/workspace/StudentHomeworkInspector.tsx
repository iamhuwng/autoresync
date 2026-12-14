import React, { useEffect, useMemo, useState } from 'react';
import {
    IconBell,
    IconCalendarPlus,
    IconExternalLink,
    IconEye,
    IconNote,
    IconRefresh,
    IconRotateClockwise,
    IconShieldOff,
} from '@tabler/icons-react';
import {
    TeacherContextualInspector,
    TeacherStateBlock,
} from '../../../components/teacher-ui';
import {
    getEffectiveHomeworkDueDate,
    getStudentOverride,
    isStudentExemptedFromHomework,
} from '../../../services/homeworkManager';
import type { HomeworkAssignment } from '../../../types/homework.types';
import {
    DAY_IN_MS,
    formatMaterialLabel,
    formatVietnamShortDateTime,
    getHumanStudentAssignmentStatus,
    getInitials,
    pickAvatarTone,
} from './homeworkCalendarUtils';
import {
    useStudentHomeworkInspector,
    type StudentInspectorAssignmentEntry,
} from './useHomeworkHydration';
import type { InspectedStudentTarget } from './ByClassStudentWorkspace';

export interface StudentHomeworkInspectorProps {
    readonly student: InspectedStudentTarget | null;
    readonly allHomework: readonly HomeworkAssignment[];
    readonly remindingKey: string | null;
    readonly onClose: () => void;
    readonly onOpenFullHistory: (student: InspectedStudentTarget) => void;
    readonly onOpenDetail: (homework: HomeworkAssignment) => void;
    readonly onReviewResult: (params: {
        readonly resultId: string;
        readonly studentName: string;
        readonly homeworkTitle: string;
    }) => void;
    readonly onRemindStudent: (homework: HomeworkAssignment, student: InspectedStudentTarget) => void;
    readonly onExtendPersonalDeadline: (homework: HomeworkAssignment, student: InspectedStudentTarget) => void;
    readonly onExemptStudent: (homework: HomeworkAssignment, student: InspectedStudentTarget) => void;
    readonly onEditNote: (homework: HomeworkAssignment, student: InspectedStudentTarget) => void;
    readonly onResetStudent: (homework: HomeworkAssignment, student: InspectedStudentTarget) => void;
}

export const StudentHomeworkInspector: React.FC<StudentHomeworkInspectorProps> = ({
    student,
    allHomework,
    remindingKey,
    onClose,
    onOpenFullHistory,
    onOpenDetail,
    onReviewResult,
    onRemindStudent,
    onExtendPersonalDeadline,
    onExemptStudent,
    onEditNote,
    onResetStudent,
}) => {
    const [scope, setScope] = useState<'class' | 'all'>('class');

    useEffect(() => {
        setScope(student?.classId ? 'class' : 'all');
    }, [student?.classId, student?.studentId]);

    const classScopedHomework = useMemo(() => {
        if (!student?.classId) return [];
        return allHomework.filter(
            (hw) => !hw.archived && hw.target.type === 'class' && hw.target.classId === student.classId,
        );
    }, [allHomework, student?.classId]);

    const allStudentHomework = useMemo(() => {
        if (!student) return [];
        return allHomework.filter((hw) => {
            if (hw.archived) return false;
            if (hw.target.type === 'class') {
                return Boolean(student.classId && hw.target.classId === student.classId);
            }
            if (hw.target.type === 'students' || hw.target.type === 'group') {
                return hw.target.studentIds.includes(student.studentId);
            }
            return false;
        });
    }, [allHomework, student]);

    const hasAdditionalDirectWork = Boolean(
        student?.classId && allStudentHomework.length > classScopedHomework.length,
    );

    const assignedHomework = useMemo(() => {
        if (!student) return [];
        if (student.classId && scope === 'class') {
            return classScopedHomework;
        }
        return allStudentHomework;
    }, [allStudentHomework, classScopedHomework, scope, student]);

    const inspectorData = useStudentHomeworkInspector(
        student?.studentId ?? null,
        assignedHomework,
    );

    const now = Date.now();

    const summary = useMemo(() => {
        if (!student) {
            return { total: 0, completed: 0, overdue: 0, avgScore: null as number | null };
        }
        let total = 0;
        let completed = 0;
        let overdue = 0;
        const scores: number[] = [];

        for (const entry of inspectorData.entries) {
            const exempted = isStudentExemptedFromHomework(entry.homework, student.studentId);
            if (exempted) continue;
            total += 1;

            if (entry.isBook) {
                if (entry.bookProgress?.completion.status === 'completed') {
                    completed += 1;
                } else if (now > getEffectiveHomeworkDueDate(entry.homework, student.studentId)) {
                    overdue += 1;
                }
                continue;
            }

            const sub = entry.latestSubmission;
            if (sub && (sub.status === 'submitted' || sub.status === 'graded')) {
                completed += 1;
                if (typeof sub.percentage === 'number' && Number.isFinite(sub.percentage)) {
                    scores.push(Math.round(sub.percentage));
                }
            } else if (
                entry.homework.status !== 'closed'
                && now > getEffectiveHomeworkDueDate(entry.homework, student.studentId)
            ) {
                overdue += 1;
            }
        }

        const avgScore = scores.length > 0
            ? Math.round(scores.reduce((sum, val) => sum + val, 0) / scores.length)
            : null;
        return { total, completed, overdue, avgScore };
    }, [inspectorData.entries, now, student]);

    const subtitle = student
        ? [
            student.className ?? 'Individual student',
            `${summary.completed}/${summary.total} completed`,
            summary.overdue > 0 ? `${summary.overdue} overdue` : null,
            summary.avgScore !== null ? `Avg ${summary.avgScore}%` : null,
        ].filter(Boolean).join(' · ')
        : undefined;

    const renderEntryCard = (entry: StudentInspectorAssignmentEntry) => {
        if (!student) return null;
        const hw = entry.homework;
        const sub = entry.latestSubmission;
        const override = getStudentOverride(hw, student.studentId);
        const isExempted = isStudentExemptedFromHomework(hw, student.studentId);
        const effectiveDue = getEffectiveHomeworkDueDate(hw, student.studentId);
        const hasPersonalDeadline = typeof override.dueDate === 'number' && override.dueDate !== hw.scheduling.dueDate;
        const title = hw.title || hw.materialTitle;

        const bookStatus = entry.isBook
            ? entry.bookProgress?.completion.status === 'completed'
                ? { label: 'Completed', tone: 'sage' as const }
                : entry.bookProgress?.completion.status === 'in_progress'
                    ? { label: 'In Progress', tone: 'warm' as const }
                    : { label: 'Not Started', tone: 'neutral' as const }
            : null;

        const status = bookStatus ?? getHumanStudentAssignmentStatus(hw, sub, student.studentId, now);
        const hasSubmitted = Boolean(sub && (sub.status === 'submitted' || sub.status === 'graded'));
        const canRemind = !entry.isBook
            && !isExempted
            && !hasSubmitted
            && hw.status !== 'closed'
            && (override.reminderCount ?? 0) < 3
            && !(override.lastRemindedAt && now - override.lastRemindedAt < DAY_IN_MS);

        const remindDisabledReason = (override.reminderCount ?? 0) >= 3
            ? 'Reminder limit (3/3) reached'
            : override.lastRemindedAt && now - override.lastRemindedAt < DAY_IN_MS
                ? 'Reminded within last 24h'
                : undefined;

        const scoreLabel = entry.isBook
            ? entry.bookProgress
                ? `${entry.bookProgress.completion.submittedCount}/${entry.bookProgress.completion.requiredCount} activities`
                : null
            : typeof sub?.percentage === 'number'
                ? `${Math.round(sub.percentage)}%`
                : '—';

        const isRemindingThis = remindingKey === `${hw.id}:${student.studentId}`;

        return (
            <article
                key={hw.id}
                className={`hw-stu-card hw-stu-card--${status.tone}`}
                data-testid={`hw-inspector-item-${hw.id}`}
            >
                <div className="hw-stu-card__head">
                    <div className="hw-stu-card__title-block">
                        {!entry.isBook && sub?.resultId ? (
                            <button
                                type="button"
                                className="hw-stu-card__title-btn"
                                onClick={() =>
                                    onReviewResult({
                                        resultId: sub.resultId!,
                                        studentName: student.studentName,
                                        homeworkTitle: title,
                                    })
                                }
                            >
                                {title}
                            </button>
                        ) : entry.isBook ? (
                            <button
                                type="button"
                                className="hw-stu-card__title-btn"
                                onClick={() => onOpenDetail(hw)}
                            >
                                {title}
                            </button>
                        ) : (
                            <h4 className="hw-stu-card__title">{title}</h4>
                        )}
                        <span className="hw-dim">{formatMaterialLabel(hw)}</span>
                    </div>
                    <span className={`hw-status-ink hw-status-ink--${status.tone}`}>
                        <span className={`hw-dot hw-dot--${status.tone}`} aria-hidden="true" />
                        <span>{status.label}</span>
                    </span>
                </div>

                <div className="hw-stu-card__meta hw-tnum">
                    {entry.isBook && !scoreLabel ? (
                        <span className="hw-dim">Book progress not loaded · Open Book Detail</span>
                    ) : (
                        <span>Score: <strong>{scoreLabel}</strong></span>
                    )}
                    {!entry.isBook ? (
                        <span>
                            Attempts:{' '}
                            <strong>
                                {entry.attemptsUsed}
                                {hw.config.maxAttempts ? ` / ${hw.config.maxAttempts}` : ''}
                            </strong>
                        </span>
                    ) : null}
                    {sub?.submittedAt ? (
                        <span>Submitted {formatVietnamShortDateTime(sub.submittedAt)}</span>
                    ) : (
                        <>
                            {sub?.startedAt ? (
                                <span>Started {formatVietnamShortDateTime(sub.startedAt)}</span>
                            ) : null}
                            <span>
                                {hasPersonalDeadline ? 'Extended due ' : 'Due '}
                                {formatVietnamShortDateTime(effectiveDue)}
                            </span>
                        </>
                    )}
                </div>

                {override.notes ? (
                    <div className="hw-stu-card__note">
                        Note: {override.notes}
                    </div>
                ) : null}

                {override.reminderCount ? (
                    <div className="hw-dim">
                        Reminded {override.reminderCount}×
                        {override.lastRemindedAt ? ` · Last ${formatVietnamShortDateTime(override.lastRemindedAt)}` : ''}
                    </div>
                ) : null}

                <div className="hw-stu-card__actions">
                    {!entry.isBook && sub?.resultId ? (
                        <button
                            type="button"
                            className="hw-ws-btn hw-ws-btn--sage-soft hw-ws-btn--xs"
                            onClick={() =>
                                onReviewResult({
                                    resultId: sub.resultId!,
                                    studentName: student.studentName,
                                    homeworkTitle: title,
                                })
                            }
                        >
                            <IconEye size={13} stroke={1.9} aria-hidden="true" />
                            <span>Open submission review</span>
                        </button>
                    ) : entry.isBook ? (
                        <button
                            type="button"
                            className="hw-ws-btn hw-ws-btn--xs"
                            onClick={() => onOpenDetail(hw)}
                        >
                            <span>Open Book Detail</span>
                        </button>
                    ) : null}

                    {!entry.isBook && !hasSubmitted && !isExempted && hw.status !== 'closed' ? (
                        <button
                            type="button"
                            className="hw-ws-btn hw-ws-btn--xs hw-stu-card__remind-btn"
                            disabled={!canRemind || isRemindingThis}
                            title={remindDisabledReason}
                            onClick={() => onRemindStudent(hw, student)}
                        >
                            <IconBell size={12} stroke={1.8} aria-hidden="true" />
                            <span>{isRemindingThis ? 'Sending…' : 'Remind'}</span>
                        </button>
                    ) : null}

                    {!entry.isBook ? (
                        <div className="hw-stu-card__secondary-actions">
                            <button
                                type="button"
                                className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--xs"
                                onClick={() => onExtendPersonalDeadline(hw, student)}
                            >
                                <IconCalendarPlus size={12} stroke={1.8} aria-hidden="true" />
                                <span>Extend</span>
                            </button>
                            <button
                                type="button"
                                className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--xs"
                                onClick={() => onExemptStudent(hw, student)}
                            >
                                <IconShieldOff size={12} stroke={1.8} aria-hidden="true" />
                                <span>{isExempted ? 'Remove exempt' : 'Exempt'}</span>
                            </button>
                            <button
                                type="button"
                                className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--xs"
                                onClick={() => onEditNote(hw, student)}
                            >
                                <IconNote size={12} stroke={1.8} aria-hidden="true" />
                                <span>{override.notes ? 'Edit note' : 'Note'}</span>
                            </button>
                            {sub ? (
                                <button
                                    type="button"
                                    className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--xs hw-ws-btn--danger"
                                    onClick={() => onResetStudent(hw, student)}
                                >
                                    <IconRotateClockwise size={12} stroke={1.8} aria-hidden="true" />
                                    <span>Reset</span>
                                </button>
                            ) : null}
                            <button
                                type="button"
                                className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--xs"
                                aria-label={`Open class assignment ${title}`}
                                title="Open whole-class assignment detail"
                                onClick={() => onOpenDetail(hw)}
                            >
                                <IconExternalLink size={12} stroke={1.8} aria-hidden="true" />
                                <span>Class view</span>
                            </button>
                        </div>
                    ) : null}
                </div>
            </article>
        );
    };

    return (
        <TeacherContextualInspector
            open={Boolean(student)}
            title={student?.studentName ?? 'Student Homework'}
            subtitle={subtitle}
            onClose={onClose}
            headerActions={
                student ? (
                    <button
                        type="button"
                        className="hw-icon-btn"
                        aria-label="Refresh student submissions"
                        onClick={() => void inspectorData.refetch()}
                    >
                        <IconRefresh size={15} stroke={1.8} aria-hidden="true" />
                    </button>
                ) : null
            }
            footer={
                student ? (
                    <div className="hw-inspector-footer">
                        <div className="hw-inspector-footer__identity">
                            <span
                                className={`hw-avatar hw-avatar--xs hw-avatar--${pickAvatarTone(student.studentId)}`}
                                aria-hidden="true"
                            >
                                {getInitials(student.studentName)}
                            </span>
                            <span className="hw-dim">Individual student controls</span>
                        </div>
                        <button
                            type="button"
                            className="hw-ws-btn hw-ws-btn--sm"
                            onClick={() => onOpenFullHistory(student)}
                        >
                            <span>Full History</span>
                            <IconExternalLink size={13} stroke={1.8} aria-hidden="true" />
                        </button>
                    </div>
                ) : null
            }
        >
            <div className="hw-stu-inspector-body" data-testid="hw-student-inspector-body">
                {hasAdditionalDirectWork && student?.className ? (
                    <div className="hw-stu-inspector-scope">
                        <div className="hw-ws-segmented" role="group" aria-label="Assignment scope">
                            <button
                                type="button"
                                className="hw-ws-segmented__btn"
                                aria-pressed={scope === 'class'}
                                onClick={() => setScope('class')}
                            >
                                In {student.className} ({classScopedHomework.length})
                            </button>
                            <button
                                type="button"
                                className="hw-ws-segmented__btn"
                                aria-pressed={scope === 'all'}
                                onClick={() => setScope('all')}
                            >
                                All ({allStudentHomework.length})
                            </button>
                        </div>
                    </div>
                ) : null}
                {inspectorData.loading ? (
                    <TeacherStateBlock
                        variant="loading"
                        title="Loading student submissions..."
                        compact
                    />
                ) : inspectorData.error ? (
                    <TeacherStateBlock
                        variant="error"
                        title="Could not load student submissions"
                        detail={inspectorData.error}
                        actionLabel="Retry"
                        onAction={() => void inspectorData.refetch()}
                        compact
                    />
                ) : inspectorData.entries.length === 0 ? (
                    <TeacherStateBlock
                        variant="empty"
                        title="No homework assigned"
                        detail="This student does not have active assignments in the selected scope."
                        compact
                    />
                ) : (
                    <div className="hw-stu-card-list">
                        {inspectorData.entries.map(renderEntryCard)}
                    </div>
                )}
            </div>
        </TeacherContextualInspector>
    );
};
