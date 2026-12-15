import React from 'react';
import { IconMessageCircle, IconClock, IconUser } from '@tabler/icons-react';
import './FeedbackDisplay.css';

/**
 * FeedbackDisplay Component
 *
 * Read-only display of teacher feedback on student test results.
 * Shows feedback with timestamp and teacher information in a calm editorial callout.
 * This widget is self-framed. Parent student pages should not wrap it in
 * another bordered section card or duplicate its heading.
 *
 * Part of PRD-0015: Academic Record & Enhanced Profile System - Phase 5
 */

export interface FeedbackDisplayProps {
    /** The feedback text */
    feedback: string;
    /** Teacher name who provided the feedback */
    teacherName?: string;
    /** Timestamp when feedback was last updated */
    updatedAt: number;
    /** Question ID for per-question feedback */
    questionId?: string;
    /** Question text to display as context */
    questionText?: string;
    /** Whether this is overall feedback */
    isOverall?: boolean;
    /** Custom variant for styling */
    variant?: 'default' | 'highlighted' | 'compact';
}

const formatFeedbackTimestamp = (timestamp: number): { label: string; iso?: string } => {
    if (!Number.isFinite(timestamp)) {
        return { label: '' };
    }

    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
        return { label: '' };
    }

    const now = Date.now();
    const diffMs = Math.max(0, now - date.getTime());
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const iso = date.toISOString();

    // If less than 24 hours ago, show relative time
    if (diffDays === 0) {
        const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
        if (diffHours === 0) {
            const diffMinutes = Math.floor(diffMs / (1000 * 60));
            if (diffMinutes === 0) {
                return { label: 'Just now', iso };
            }
            return { label: `${diffMinutes} minute${diffMinutes > 1 ? 's' : ''} ago`, iso };
        }
        return { label: `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`, iso };
    }

    // If less than 7 days ago, show days
    if (diffDays < 7) {
        return { label: `${diffDays} day${diffDays > 1 ? 's' : ''} ago`, iso };
    }

    // Otherwise show full date
    return {
        label: date.toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
        }),
        iso,
    };
};

export const FeedbackDisplay: React.FC<FeedbackDisplayProps> = ({
    feedback,
    teacherName,
    updatedAt,
    questionId,
    questionText,
    isOverall = false,
    variant = 'default',
}) => {
    const isCompact = variant === 'compact';
    const isHighlighted = variant === 'highlighted';
    const headingText = isOverall ? 'Overall Feedback' : 'Question Feedback';
    const formattedDate = formatFeedbackTimestamp(updatedAt);
    const showFooter = Boolean(teacherName) || Boolean(formattedDate.label);

    const rootClasses = [
        'feedback-display',
        isOverall ? 'feedback-display--overall' : 'feedback-display--question',
        isHighlighted ? 'feedback-display--highlighted' : '',
        isCompact ? 'feedback-display--compact' : '',
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <article className={rootClasses} aria-label={headingText}>
            <header className="feedback-display__header">
                <div className="feedback-display__title-group">
                    <IconMessageCircle size={18} aria-hidden="true" className="feedback-display__icon" />
                    <h3 className="feedback-display__heading">{headingText}</h3>
                    {!isOverall && questionId && (
                        <span className="feedback-display__badge" aria-label={`Question ${questionId}`}>
                            Q{questionId}
                        </span>
                    )}
                </div>
            </header>

            {!isOverall && questionText && !isCompact && (
                <>
                    <hr className="feedback-display__divider" />
                    <blockquote className="feedback-display__question-context">
                        "{questionText}"
                    </blockquote>
                </>
            )}

            <div className="feedback-display__body">
                <p className="feedback-display__text">{feedback}</p>
            </div>

            {showFooter && (
                <footer className="feedback-display__footer">
                    {teacherName && (
                        <span className="feedback-display__meta">
                            <IconUser size={14} aria-hidden="true" className="feedback-display__meta-icon" />
                            <span>{teacherName}</span>
                        </span>
                    )}

                    {formattedDate.label && (
                        <span className="feedback-display__meta">
                            <IconClock size={14} aria-hidden="true" className="feedback-display__meta-icon" />
                            <time dateTime={formattedDate.iso}>{formattedDate.label}</time>
                        </span>
                    )}
                </footer>
            )}
        </article>
    );
};

export default FeedbackDisplay;
