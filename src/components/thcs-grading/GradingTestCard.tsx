/**
 * GradingTestCard — Matte editorial THCS test row in the Teacher Grading Queue.
 * Shows test title, submission & pending counts, Asia/Ho_Chi_Minh deadline,
 * progress bar, and unlocked Open grading / View results CTA (per T-Q36).
 */

import React from 'react';
import { IconAlertTriangle, IconClock, IconUsers } from '@tabler/icons-react';

export interface GradingTestCardData {
    testId: string;
    testTitle: string;
    sessionCode: string;
    totalStudents: number;
    submittedStudents: number;
    totalWritingQuestions: number;
    gradedWritingQuestions: number;
    pendingWritingQuestions: number;
    deadline?: number;
}

interface GradingTestCardProps {
    data: GradingTestCardData;
    onOpenGrading: (sessionCode: string) => void;
}

const vnDeadlineFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

function formatDeadline(timestamp?: number): string | null {
    if (!timestamp || !Number.isFinite(timestamp)) {
        return null;
    }
    return `${vnDeadlineFormatter.format(new Date(timestamp))} ICT`;
}

export const GradingTestCard: React.FC<GradingTestCardProps> = ({ data, onOpenGrading }) => {
    const progress = data.totalWritingQuestions > 0
        ? Math.round((data.gradedWritingQuestions / data.totalWritingQuestions) * 100)
        : 100;

    const isComplete = data.pendingWritingQuestions === 0 || progress === 100;
    const deadlineStr = formatDeadline(data.deadline);
    const isOverdue = Boolean(data.deadline && data.deadline < Date.now() && !isComplete);

    return (
        <article
            className="tg-thcs-row"
            data-complete={isComplete ? 'true' : 'false'}
            data-overdue={isOverdue ? 'true' : 'false'}
        >
            <div className="tg-thcs-info">
                <div className="tg-thcs-head">
                    <h3 className="tg-thcs-title">{data.testTitle}</h3>
                    <span className="tg-badge" data-tone={isComplete ? 'success' : 'warning'}>
                        <span className="tg-badge__dot" aria-hidden="true" />
                        <span>
                            {isComplete
                                ? 'Complete'
                                : `${data.pendingWritingQuestions} pending`}
                        </span>
                    </span>
                </div>

                <div className="tg-thcs-meta">
                    <span className="tg-thcs-meta-item">
                        <IconUsers size={13} stroke={1.85} aria-hidden="true" />
                        <span>
                            {data.submittedStudents}/{data.totalStudents} submitted
                        </span>
                    </span>
                    <span className="tg-thcs-meta-item">
                        <span>
                            {data.gradedWritingQuestions}/{data.totalWritingQuestions} writing graded
                        </span>
                    </span>
                    {deadlineStr && (
                        <span className={`tg-thcs-meta-item${isOverdue ? ' is-overdue' : ''}`}>
                            {isOverdue ? (
                                <IconAlertTriangle size={13} stroke={1.9} aria-hidden="true" />
                            ) : (
                                <IconClock size={13} stroke={1.85} aria-hidden="true" />
                            )}
                            <span>{isOverdue ? `Overdue · ${deadlineStr}` : `Due ${deadlineStr}`}</span>
                        </span>
                    )}
                </div>

                <div className="tg-progress-wrap" aria-label={`Grading progress ${progress}%`}>
                    <div className="tg-progress-track">
                        <div
                            className={`tg-progress-fill${isComplete ? '' : ' is-mid'}`}
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                    <span className="tg-progress-pct">{progress}%</span>
                </div>
            </div>

            <div className="tg-thcs-actions">
                <button
                    type="button"
                    className={`tg-cta-btn${isComplete ? ' is-secondary' : ' is-primary'}`}
                    onClick={() => onOpenGrading(data.sessionCode)}
                >
                    {isComplete ? 'View results' : 'Open grading'}
                </button>
            </div>
        </article>
    );
};

export default GradingTestCard;
