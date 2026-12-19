import { useEffect, useState } from 'react';
import {
    IconAlertTriangle,
    IconBell,
    IconCalendarPlus,
    IconExternalLink,
    IconFileCheck,
    IconNote,
    IconRotateClockwise,
    IconShieldCheck,
    IconUserOff,
} from '@tabler/icons-react';
import { TeacherContextualInspector } from '../../../components/teacher-ui/TeacherContextualInspector';
import type { HomeworkSubmissionTableRow } from '../../../components/homework/HomeworkSubmissionTable';
import { IntegrityLevelChip } from '../../../components/homework/integrity/IntegrityLevelChip';
import {
    adaptLegacyIntegrityToV2,
    getHomeworkIntegrityOverride,
    setHomeworkIntegrityOverride,
    type HomeworkIntegrityReportDoc,
} from '../../../services/homeworkIntegrityTeacherService';
import { toast } from '../../../components/modern/ToastNotification';
import type { HomeworkIntegrity } from '../../../types/integrity.types';

const DAY_IN_MS = 24 * 60 * 60 * 1000;

function formatInspectorDateTime(value?: number | null): string {
    if (!value) {
        return '—';
    }
    return new Date(value).toLocaleString('en-US', {
        timeZone: 'Asia/Ho_Chi_Minh',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function formatDuration(seconds?: number): string {
    if (!seconds || seconds <= 0) {
        return '—';
    }
    if (seconds < 60) {
        return `${seconds}s`;
    }
    const mins = Math.floor(seconds / 60);
    const rem = seconds % 60;
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function getReminderDisableReason(row: HomeworkSubmissionTableRow): string | null {
    if (row.isExempted) {
        return 'Exempted students do not receive reminders';
    }
    if (row.status === 'submitted' || row.status === 'graded') {
        return 'Student has already submitted';
    }
    if ((row.reminderCount ?? 0) >= 3) {
        return 'Reminder limit reached (3/3)';
    }
    if (row.lastRemindedAt && Date.now() - row.lastRemindedAt < DAY_IN_MS) {
        return 'Already reminded within the last 24 hours';
    }
    return null;
}

const STATUS_LABELS: Record<HomeworkSubmissionTableRow['status'], string> = {
    not_started: 'Not started',
    in_progress: 'In progress',
    submitted: 'Submitted',
    graded: 'Graded',
};

export interface HomeworkStudentInspectorProps {
    student: HomeworkSubmissionTableRow | null;
    homeworkId?: string;
    teacherId?: string;
    integrityMode?: 'open' | 'monitored';
    resettingStudentId: string | null;
    onClose: () => void;
    onOpenStudentProfile: (row: HomeworkSubmissionTableRow) => void;
    onViewResult: (resultId: string) => void;
    onIntegrityClick: (report: HomeworkIntegrity, studentName: string) => void;
    onIntegrityReportV2Click?: (report: HomeworkIntegrityReportDoc, studentName: string) => void;
    onExtendDeadline: (row: HomeworkSubmissionTableRow) => void;
    onExempt: (row: HomeworkSubmissionTableRow) => void;
    onEditNote: (row: HomeworkSubmissionTableRow) => void;
    onSendReminder: (row: HomeworkSubmissionTableRow) => void;
    onResetStudent: (row: HomeworkSubmissionTableRow) => void;
}

export function HomeworkStudentInspector({
    student,
    homeworkId,
    teacherId,
    integrityMode = 'monitored',
    resettingStudentId,
    onClose,
    onOpenStudentProfile,
    onViewResult,
    onIntegrityClick,
    onIntegrityReportV2Click,
    onExtendDeadline,
    onExempt,
    onEditNote,
    onSendReminder,
    onResetStudent,
}: HomeworkStudentInspectorProps) {
    const [accommodated, setAccommodated] = useState(false);
    const [savingAccommodation, setSavingAccommodation] = useState(false);

    useEffect(() => {
        if (!homeworkId || !student?.studentId || integrityMode === 'open') {
            setAccommodated(false);
            return;
        }
        let cancelled = false;
        void getHomeworkIntegrityOverride(homeworkId, student.studentId, teacherId)
            .then((override) => {
                if (!cancelled) setAccommodated(Boolean(override?.accommodated || override?.mode === 'open'));
            })
            .catch(() => {
                if (!cancelled) setAccommodated(false);
            });
        return () => {
            cancelled = true;
        };
    }, [homeworkId, integrityMode, student?.studentId, teacherId]);

    const handleToggleHomeworkAccommodation = async () => {
        if (!homeworkId || !teacherId || !student?.studentId || savingAccommodation) return;
        const next = !accommodated;
        setSavingAccommodation(true);
        try {
            await setHomeworkIntegrityOverride({
                homeworkId,
                studentId: student.studentId,
                teacherId,
                accommodated: next,
                mode: next ? 'open' : 'monitored',
            });
            setAccommodated(next);
            toast.success(
                next
                    ? `Integrity accommodation enabled for ${student.studentName} on this homework.`
                    : `Integrity accommodation removed for ${student.studentName} on this homework.`,
            );
        } catch {
            toast.error('Could not update integrity accommodation. Please try again.');
        } finally {
            setSavingAccommodation(false);
        }
    };

    const resolvedV2Report = student
        ? (student.integrityReportV2 ?? (student.integrityData
            ? adaptLegacyIntegrityToV2(student.integrityData, { homeworkId, studentId: student.studentId, teacherId })
            : null))
        : null;
    const reminderDisableReason = student ? getReminderDisableReason(student) : null;
    const reminderCount = student?.reminderCount ?? 0;
    const isResetting = Boolean(student && resettingStudentId === student.studentId);
    const statusLabel = student
        ? (student.isExempted ? 'Exempted' : (STATUS_LABELS[student.status] ?? String(student.status).replace(/_/g, ' ')))
        : '';

    return (
        <TeacherContextualInspector
            open={Boolean(student)}
            title={student?.studentName ?? 'Student'}
            subtitle={student
                ? `${statusLabel}${student.submittedAt ? ` · ${formatInspectorDateTime(student.submittedAt)}` : ''}`
                : undefined}
            onClose={onClose}
        >
            {student ? (
                <div className="hw-inspector">
                    <div className="hw-inspector__identity">
                        {student.studentEmail ? (
                            <p className="hw-inspector__email">{student.studentEmail}</p>
                        ) : null}
                        <button
                            type="button"
                            className="hw-inspector__profile-link"
                            onClick={() => onOpenStudentProfile(student)}
                        >
                            <span>View student homework profile</span>
                            <IconExternalLink size={14} stroke={1.8} aria-hidden="true" />
                        </button>
                    </div>

                    <section className="hw-inspector__card" aria-label="Submission outcome">
                        <h3 className="hw-inspector__card-label">Outcome</h3>
                        <div className="hw-inspector__score-row">
                            <strong className="hw-inspector__score hw-tnum">
                                {student.score !== null ? `${student.score}%` : 'Not scored yet'}
                            </strong>
                            {student.isLate ? (
                                <span className="hw-detail-pill hw-detail-pill--red">Late</span>
                            ) : null}
                        </div>

                        <dl className="hw-inspector__facts hw-tnum">
                            <div>
                                <dt>Attempts</dt>
                                <dd>
                                    {student.attemptNumber}
                                    {student.maxAttempts ? ` / ${student.maxAttempts}` : ''}
                                </dd>
                            </div>
                            <div>
                                <dt>Time spent</dt>
                                <dd>{formatDuration(student.timeSpent)}</dd>
                            </div>
                            {student.extendedDueDate ? (
                                <div>
                                    <dt>Personal due date</dt>
                                    <dd>{formatInspectorDateTime(student.extendedDueDate)}</dd>
                                </div>
                            ) : null}
                        </dl>

                        {student.resultId || resolvedV2Report ? (
                            <div className="hw-inspector__primary-actions">
                                {student.resultId ? (
                                    <button
                                        type="button"
                                        className="hw-detail-btn hw-detail-btn--primary"
                                        onClick={() => onViewResult(student.resultId!)}
                                    >
                                        <IconFileCheck size={15} stroke={1.8} aria-hidden="true" />
                                        <span>Open submission review</span>
                                    </button>
                                ) : null}

                                {integrityMode !== 'open' && resolvedV2Report && onIntegrityReportV2Click ? (
                                    <IntegrityLevelChip
                                        level={resolvedV2Report.summary.level}
                                        studentName={student.studentName}
                                        accommodated={resolvedV2Report.policy.accommodated}
                                        onClick={() => onIntegrityReportV2Click(resolvedV2Report, student.studentName)}
                                    />
                                ) : !onIntegrityReportV2Click && student.integrityData ? (
                                    <button
                                        type="button"
                                        className="hw-detail-btn"
                                        onClick={() => onIntegrityClick(student.integrityData!, student.studentName)}
                                    >
                                        <IconAlertTriangle size={15} stroke={1.8} aria-hidden="true" />
                                        <span>
                                            Integrity log ({student.integrityData.violationCount})
                                        </span>
                                    </button>
                                ) : null}
                            </div>
                        ) : null}
                    </section>

                    <section className="hw-inspector__card" aria-label="Teacher note">
                        <div className="hw-inspector__card-head">
                            <h3 className="hw-inspector__card-label">Teacher note</h3>
                            <button
                                type="button"
                                className="hw-detail-btn hw-detail-btn--sm"
                                onClick={() => onEditNote(student)}
                            >
                                <IconNote size={14} stroke={1.8} aria-hidden="true" />
                                <span>{student.note ? 'Edit note' : 'Add note'}</span>
                            </button>
                        </div>
                        {student.note ? (
                            <p className="hw-inspector__note-body">{student.note}</p>
                        ) : (
                            <p className="hw-inspector__note-empty">No teacher note recorded yet.</p>
                        )}
                    </section>

                    <section className="hw-inspector__card" aria-label="Per-student controls">
                        <h3 className="hw-inspector__card-label">Per-student controls</h3>
                        <div className="hw-inspector__control-stack">
                            <button
                                type="button"
                                className="hw-detail-btn hw-inspector__control-btn"
                                onClick={() => onExtendDeadline(student)}
                            >
                                <IconCalendarPlus size={15} stroke={1.8} aria-hidden="true" />
                                <span>Extend personal deadline</span>
                            </button>

                            <button
                                type="button"
                                className="hw-detail-btn hw-inspector__control-btn"
                                onClick={() => onExempt(student)}
                            >
                                <IconUserOff size={15} stroke={1.8} aria-hidden="true" />
                                <span>{student.isExempted ? 'Remove exemption' : 'Exempt student'}</span>
                            </button>

                            {integrityMode !== 'open' && homeworkId && teacherId ? (
                                <button
                                    type="button"
                                    className="hw-detail-btn hw-inspector__control-btn"
                                    disabled={savingAccommodation}
                                    aria-pressed={accommodated}
                                    onClick={() => void handleToggleHomeworkAccommodation()}
                                >
                                    <IconShieldCheck size={15} stroke={1.8} aria-hidden="true" />
                                    <span>
                                        {accommodated
                                            ? 'Integrity Accommodation: Active'
                                            : 'Integrity Accommodation: Off'}
                                    </span>
                                </button>
                            ) : null}

                            <div className="hw-inspector__reminder-group">
                                <button
                                    type="button"
                                    className="hw-detail-btn hw-inspector__control-btn"
                                    disabled={Boolean(reminderDisableReason)}
                                    title={reminderDisableReason ?? `Send reminder (${reminderCount}/3 sent)`}
                                    onClick={() => onSendReminder(student)}
                                >
                                    <IconBell size={15} stroke={1.8} aria-hidden="true" />
                                    <span>Send reminder</span>
                                    <span className="hw-inspector__reminder-count hw-tnum">
                                        {reminderCount}/3
                                    </span>
                                </button>
                                {reminderDisableReason ? (
                                    <p className="hw-inspector__hint">{reminderDisableReason}</p>
                                ) : null}
                            </div>

                            {student.attemptNumber > 0 ? (
                                <button
                                    type="button"
                                    className="hw-detail-btn hw-detail-btn--danger hw-inspector__control-btn"
                                    disabled={isResetting}
                                    onClick={() => onResetStudent(student)}
                                >
                                    <IconRotateClockwise size={15} stroke={1.8} aria-hidden="true" />
                                    <span>{isResetting ? 'Resetting…' : 'Reset attempt'}</span>
                                </button>
                            ) : null}
                        </div>
                    </section>
                </div>
            ) : null}
        </TeacherContextualInspector>
    );
}
