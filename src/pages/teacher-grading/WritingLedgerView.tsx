/**
 * WritingLedgerView — Matte editorial ledger rows for pending IELTS Writing submissions.
 * Row click or Preview icon toggles the Quick-Preview Inspector; inline CTA enters
 * WritingGradingPage in 1 click without intermediate friction.
 */

import React from 'react';
import { IconEye } from '@tabler/icons-react';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import {
    formatVietnamSubmittedTime,
    getPublishedOverallBand,
    getStudentDisplayInfo,
    getTotalWordCount,
    getWritingFormatLabel,
    getWritingQueueStatus,
    getWritingSourceLabel,
    getWritingSourceSubtitle,
} from './gradingPresentation';

export interface WritingLedgerViewProps {
    readonly submissions: readonly WritingSubmission[];
    readonly currentTeacherId?: string;
    readonly inspectedId: string | null;
    readonly onPreview: (submission: WritingSubmission) => void;
    readonly onOpenGrading: (submission: WritingSubmission, source: 'button' | 'inspector') => void;
    readonly onOpenStudent?: (studentId: string, studentName: string) => void;
}

export const WritingLedgerView: React.FC<WritingLedgerViewProps> = ({
    submissions,
    currentTeacherId,
    inspectedId,
    onPreview,
    onOpenGrading,
    onOpenStudent,
}) => {
    return (
        <div className="tg-ledger-wrap">
            <div className="tg-ledger-head" aria-hidden="true">
                <span>Submission</span>
                <span>Source</span>
                <span>Submitted</span>
                <span>Action</span>
            </div>

            <div className="tg-ledger-list" role="list" aria-label="Pending IELTS Writing submissions">
                {submissions.map((submission) => {
                    const student = getStudentDisplayInfo(submission);
                    const status = getWritingQueueStatus(submission, currentTeacherId);
                    const wordCount = getTotalWordCount(submission);
                    const formatLabel = getWritingFormatLabel(submission.testMeta?.format);
                    const sourceLabel = getWritingSourceLabel(submission.context?.type);
                    const sourceSub = getWritingSourceSubtitle(submission);
                    const submitted = formatVietnamSubmittedTime(submission.submittedAt);
                    const pasteAttempts = submission.pasteAttemptCount || 0;
                    const isLate = Boolean(submission.context?.isLate);
                    const isImported = Boolean(submission.context?.externalImport);
                    const isSelected = inspectedId === submission.id;
                    const publishedBand = getPublishedOverallBand(submission);
                    const trimmedStudentId = submission.studentId?.trim() ?? '';
                    const canOpenStudent =
                        !student.isDeleted && Boolean(trimmedStudentId) && Boolean(onOpenStudent);

                    const avatarToneClass = student.isDeleted
                        ? ' is-muted'
                        : status.key === 'pending' && pasteAttempts > 0
                            ? ' is-warm'
                            : '';

                    const ctaVariantClass =
                        status.key === 'conflict'
                            ? ' is-warn'
                            : status.key === 'draft'
                                ? ' is-primary'
                                : ' is-soft';

                    return (
                        <article
                            key={submission.id}
                            role="listitem"
                            tabIndex={0}
                            className={`tg-row${isSelected ? ' is-selected' : ''}`}
                            data-state={status.key}
                            onClick={() => onPreview(submission)}
                            onKeyDown={(event) => {
                                if (event.target !== event.currentTarget) return;
                                if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    onPreview(submission);
                                }
                            }}
                        >
                            <div className="tg-row-main">
                                <span className={`tg-avatar${avatarToneClass}`} aria-hidden="true">
                                    {student.initials}
                                </span>
                                <div className="tg-row-text">
                                    <div className="tg-student-line">
                                        {canOpenStudent ? (
                                            <button
                                                type="button"
                                                className="tg-student-name tg-student-name--link"
                                                title={`Open ${student.name}'s page`}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    onOpenStudent?.(trimmedStudentId, student.name);
                                                }}
                                                onKeyDown={(event) => {
                                                    if (event.key === 'Enter' || event.key === ' ') {
                                                        event.stopPropagation();
                                                    }
                                                }}
                                            >
                                                {student.name}
                                            </button>
                                        ) : (
                                            <span
                                                className={`tg-student-name${student.isDeleted ? ' is-deleted' : ''}`}
                                                title={student.name}
                                            >
                                                {student.name}
                                            </span>
                                        )}
                                        <span className="tg-badge" data-tone={status.tone}>
                                            <span className="tg-badge__dot" aria-hidden="true" />
                                            <span>{status.label}</span>
                                        </span>
                                        {publishedBand !== null && (
                                            <span className="tg-badge" data-tone="neutral">
                                                Band {publishedBand.toFixed(1)}
                                            </span>
                                        )}
                                    </div>
                                    <div
                                        className="tg-prompt-title"
                                        title={submission.testMeta?.testTitle || 'Untitled writing test'}
                                    >
                                        {submission.testMeta?.testTitle || 'Untitled writing test'}
                                    </div>
                                    <div className="tg-meta-line">
                                        <span>
                                            {formatLabel} · {wordCount} {wordCount === 1 ? 'word' : 'words'}
                                        </span>
                                        {pasteAttempts > 0 && (
                                            <span className="tg-badge" data-tone="danger">
                                                {pasteAttempts} paste
                                            </span>
                                        )}
                                        {isLate && (
                                            <span className="tg-badge" data-tone="warning">
                                                Late
                                            </span>
                                        )}
                                        {isImported && (
                                            <span className="tg-badge" data-tone="info">
                                                Imported
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className="tg-source-col">
                                <span className="tg-badge" data-tone="neutral">
                                    {sourceLabel}
                                </span>
                                {sourceSub && (
                                    <span className="tg-source-sub" title={sourceSub}>
                                        {sourceSub}
                                    </span>
                                )}
                            </div>

                            <div className="tg-time-col" title={submitted.full}>
                                <span>{submitted.compact}</span>
                                <span className="tg-time-sub">ICT</span>
                            </div>

                            <div className="tg-actions-col">
                                <button
                                    type="button"
                                    className={`tg-icon-btn${isSelected ? ' is-active' : ''}`}
                                    aria-label={`Quick preview ${student.name}`}
                                    aria-pressed={isSelected}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        onPreview(submission);
                                    }}
                                >
                                    <IconEye size={15} stroke={1.85} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={`tg-cta-btn${ctaVariantClass}`}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        onOpenGrading(submission, 'button');
                                    }}
                                >
                                    {status.cta}
                                </button>
                            </div>
                        </article>
                    );
                })}
            </div>
        </div>
    );
};
