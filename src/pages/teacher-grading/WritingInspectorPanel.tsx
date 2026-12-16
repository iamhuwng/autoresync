/**
 * WritingInspectorPanel — Read-only quick-preview triage body inside TeacherContextualInspector.
 * Displays per-task word counts vs minimum, status/signal badges, context notes,
 * and plain-text essay excerpt without delaying 1-click entry to WritingGradingPage.
 */

import React from 'react';
import { IconArrowRight, IconArrowUpRight } from '@tabler/icons-react';
import { TeacherContextualInspector } from '../../components/teacher-ui';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import {
    extractPlainTextExcerpt,
    formatVietnamSubmittedTime,
    getPublishedOverallBand,
    getStudentDisplayInfo,
    getWritingFormatLabel,
    getWritingQueueStatus,
    getWritingSourceLabel,
    getWritingSourceSubtitle,
} from './gradingPresentation';

export interface WritingInspectorPanelProps {
    readonly submission: WritingSubmission | null;
    readonly currentTeacherId?: string;
    readonly onClose: () => void;
    readonly onOpenGrading: (submission: WritingSubmission, source: 'inspector') => void;
    readonly onOpenStudent?: (studentId: string, studentName: string) => void;
}

export const WritingInspectorPanel: React.FC<WritingInspectorPanelProps> = ({
    submission,
    currentTeacherId,
    onClose,
    onOpenGrading,
    onOpenStudent,
}) => {
    const open = Boolean(submission);
    const student = submission ? getStudentDisplayInfo(submission) : null;
    const trimmedStudentId = submission?.studentId?.trim() ?? '';
    const canOpenStudent = Boolean(
        submission && student && !student.isDeleted && trimmedStudentId && onOpenStudent
    );
    const status = submission ? getWritingQueueStatus(submission, currentTeacherId) : null;
    const submitted = submission ? formatVietnamSubmittedTime(submission.submittedAt) : null;
    const sourceLabel = submission ? getWritingSourceLabel(submission.context?.type) : '';
    const sourceSub = submission ? getWritingSourceSubtitle(submission) : '';
    const formatLabel = submission ? getWritingFormatLabel(submission.testMeta?.format) : '';

    const sortedTasks = (submission?.tasks || [])
        .slice()
        .sort((left, right) => left.taskNumber - right.taskNumber);
    const taskExcerpts = sortedTasks
        .map((task) => ({
            taskNumber: task.taskNumber,
            wordCount: task.wordCount || 0,
            excerpt: extractPlainTextExcerpt(task.essayText, sortedTasks.length > 1 ? 180 : 260),
        }))
        .filter((entry) => Boolean(entry.excerpt));
    const publishedBand = submission ? getPublishedOverallBand(submission) : null;
    const pasteAttempts = submission?.pasteAttemptCount || 0;
    const isLate = Boolean(submission?.context?.isLate);
    const importNote = submission?.context?.externalImport?.sourceNote?.trim();
    const studentNote = submission?.context?.studentNote?.trim();

    const lockOwnerNote =
        status?.key === 'conflict' && submission?.gradingDraftMeta?.ownerTeacherName
            ? `Private draft currently held by ${submission.gradingDraftMeta.ownerTeacherName}.`
            : status?.key === 'conflict'
                ? 'Private draft is currently held by another teacher.'
                : status?.key === 'draft'
                    ? 'Your grading draft is saved and ready to resume.'
                    : null;

    return (
        <TeacherContextualInspector
            open={open}
            title={student?.name || 'Submission preview'}
            subtitle={
                submission && submitted
                    ? [sourceLabel, formatLabel, submitted.full].filter(Boolean).join(' · ')
                    : undefined
            }
            onClose={onClose}
            footer={
                submission && status ? (
                    <button
                        type="button"
                        className="tg-cta-btn is-primary tg-inspector-cta"
                        onClick={() => onOpenGrading(submission, 'inspector')}
                    >
                        <span>{status.cta}</span>
                        <IconArrowRight
                            size={15}
                            stroke={1.9}
                            className="tg-inspector-cta__arrow"
                            aria-hidden="true"
                        />
                    </button>
                ) : undefined
            }
        >
            {submission && status && (
                <div className="tg-inspector-content">
                    <div className="tg-inspector-section">
                        {canOpenStudent && student && (
                            <button
                                type="button"
                                className="tg-inspector-student-link"
                                title={`Open ${student.name}'s page`}
                                onClick={() => onOpenStudent?.(trimmedStudentId, student.name)}
                            >
                                <span>Open student page</span>
                                <IconArrowUpRight size={14} stroke={1.9} aria-hidden="true" />
                            </button>
                        )}
                        <p className="tg-inspector-prompt-title">
                            {submission.testMeta?.testTitle || 'Untitled writing test'}
                        </p>
                        {sourceSub && <p className="tg-inspector-meta-sub">{sourceSub}</p>}
                        <div className="tg-inspector-badges">
                            <span className="tg-badge" data-tone={status.tone}>
                                <span className="tg-badge__dot" aria-hidden="true" />
                                <span>{status.label}</span>
                            </span>
                            {publishedBand !== null && (
                                <span className="tg-badge" data-tone="neutral">
                                    Overall Band {publishedBand.toFixed(1)}
                                </span>
                            )}
                            {pasteAttempts > 0 && (
                                <span className="tg-badge" data-tone="danger">
                                    {pasteAttempts} paste {pasteAttempts === 1 ? 'alert' : 'alerts'}
                                </span>
                            )}
                            {isLate && (
                                <span className="tg-badge" data-tone="warning">
                                    Late submission
                                </span>
                            )}
                            {submission.context?.externalImport && (
                                <span className="tg-badge" data-tone="info">
                                    Imported
                                </span>
                            )}
                        </div>
                    </div>

                    {(submission.tasks || []).length > 0 && (
                        <div
                            className="tg-inspector-kv"
                            data-single={submission.tasks.length === 1 ? 'true' : undefined}
                        >
                            {submission.tasks.map((task) => {
                                const belowMin =
                                    typeof task.wordMinimum === 'number' &&
                                    task.wordMinimum > 0 &&
                                    (task.wordCount || 0) < task.wordMinimum;
                                return (
                                    <div key={task.taskNumber} className="tg-inspector-stat">
                                        <span className="tg-inspector-stat__label">Task {task.taskNumber}</span>
                                        <strong
                                            className={`tg-inspector-stat__val${belowMin ? ' is-below-min' : ''}`}
                                        >
                                            {task.wordCount || 0}
                                            {task.wordMinimum ? ` / ${task.wordMinimum} words` : ' words'}
                                        </strong>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {(lockOwnerNote || importNote || studentNote) && (
                        <div className="tg-inspector-notes">
                            {lockOwnerNote && <p className="tg-inspector-note">{lockOwnerNote}</p>}
                            {importNote && (
                                <p className="tg-inspector-note">
                                    <strong>Source note:</strong> {importNote}
                                </p>
                            )}
                            {studentNote && (
                                <p className="tg-inspector-note">
                                    <strong>Student note:</strong> {studentNote}
                                </p>
                            )}
                        </div>
                    )}

                    {taskExcerpts.length > 0 ? (
                        taskExcerpts.map((item) => (
                            <div key={`excerpt-task-${item.taskNumber}`} className="tg-inspector-section">
                                <span className="tg-inspector-label">
                                    Task {item.taskNumber} excerpt
                                </span>
                                <blockquote className="tg-inspector-excerpt">{item.excerpt}</blockquote>
                            </div>
                        ))
                    ) : (
                        <p className="tg-inspector-note">No essay text excerpt available.</p>
                    )}
                </div>
            )}
        </TeacherContextualInspector>
    );
};
