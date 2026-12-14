import React from 'react';
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import { TestResultRecord } from '../../services/testResults.service';
import { classifyAssessmentFormat, classifyProgram, formatAssessmentFormatLabel, getThcsScaledScore, formatContextDisplay, formatSkillDisplay, hasMeasuredAccuracy, normalizeElapsedSeconds, type StudentHistoryRowSignal } from './studentHistoryAnalytics';

export interface StudentHistoryRowProps {
    result: TestResultRecord;
    signal?: StudentHistoryRowSignal;
    isExpanded: boolean;
    onToggle: () => void;
    onViewDetails: () => void;
}

const REVIEW_LABELS: Record<'needs-grading' | 'reviewed', { label: string; modifier: string }> = {
    'needs-grading': { label: 'Needs grading', modifier: 'review' },
    reviewed: { label: 'Reviewed', modifier: 'reviewed' },
};

export const StudentHistoryRow: React.FC<StudentHistoryRowProps> = ({
    result,
    signal,
    isExpanded,
    onToggle,
    onViewDetails,
}) => {
    const solo = result.visibility?.contextType === 'solo_practice';
    const context = formatContextDisplay(result);
    const deleted = Boolean(result.visibility?.sourceDeleted);
    const archived = Boolean(result.visibility?.sourceArchived);
    const reviewCue = !solo && signal?.reviewStatus ? REVIEW_LABELS[signal.reviewStatus] : null;
    const delta = signal?.deltaVsPrevSameSkill ?? null;
    const format = signal?.assessmentFormat ?? classifyAssessmentFormat(result);
    const thcs = classifyProgram(result) === 'thcs';
    const scaled = getThcsScaledScore(result);

    const submittedAt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(new Date(result.submittedAt));

    const measured = hasMeasuredAccuracy(result);
    const status = result.markingStatus === 'pending-review' ? 'Pending review'
        : result.markingStatus === 'graded' ? 'Graded'
        : result.markingStatus === 'reviewed' ? 'Reviewed' : 'Submitted';
    const duration = formatElapsedDuration(result.timeElapsed);

    return (
        <article className={`teacher-history-row${isExpanded ? ' is-expanded' : ''}`}>
            <div className="teacher-history-row__summary">
                <button
                    type="button"
                    className="teacher-history-row__toggle"
                    aria-expanded={isExpanded}
                    onClick={onToggle}
                >
                    <span className="teacher-history-row__chevron" aria-hidden="true">
                        {isExpanded ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
                    </span>
                    <span className="teacher-history-row__main">
                        <span className="teacher-history-row__title">{result.testTitle || 'Untitled Test'}</span>
                        <span className="teacher-history-row__date">
                            {submittedAt} · {formatSkillDisplay(result)}{context && !solo ? ` · ${context}` : ''}
                        </span>
                            <span className="teacher-history-row__badges">
                                <span
                                    className={`teacher-history-badge ${
                                        format === 'standard-test'
                                            ? 'teacher-history-badge--standard'
                                            : 'teacher-history-badge--mixed'
                                    }`}
                                >
                                    {formatAssessmentFormatLabel(format)}
                                </span>
                                {solo && (
                                    <span
                                        className="teacher-history-badge teacher-history-badge--solo"
                                        data-testid={`history-badge-solo-practice-${result.resultId}`}
                                    >
                                        Solo Practice
                                    </span>
                                )}
                                {reviewCue && (
                                    <span
                                        className={`teacher-history-badge teacher-history-badge--${reviewCue.modifier}`}
                                        data-testid={`history-badge-review-${result.resultId}`}
                                    >
                                        {reviewCue.label}
                                    </span>
                                )}
                                {deleted && (
                                    <span
                                        className="teacher-history-badge teacher-history-badge--deleted"
                                        data-testid={`history-badge-deleted-source-${result.resultId}`}
                                    >
                                        Deleted source
                                    </span>
                                )}
                                {archived && (
                                    <span
                                        className="teacher-history-badge teacher-history-badge--archived"
                                        data-testid={`history-badge-archived-source-${result.resultId}`}
                                    >
                                        Archived source
                                    </span>
                                )}
                            </span>
                    </span>
                </button>
                <div className="teacher-history-row__metric">
                    <small>Score</small>
                    <strong>{measured ? `${result.totalScore.toFixed(1)}/${result.maxScore}` : '—'}</strong>
                </div>
                <div className="teacher-history-row__metric">
                    <small>{thcs ? 'Out of 10' : 'Band'}</small>
                    <strong>{thcs ? scaled ?? '—' : format === 'standard-test' && Number.isFinite(result.bandScore) && result.bandScore > 0 ? result.bandScore : '—'}</strong>
                </div>
                <div className="teacher-history-row__metric">
                    <small>Accuracy</small>
                    <strong className="teacher-history-row__accuracy">
                        <span>{measured ? `${result.percentage}%` : '—'}</span>
                        {delta !== null && Math.round(delta) !== 0 && (
                            <span
                                className={`teacher-history-delta ${delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : 'is-flat'}`}
                                data-testid={`history-delta-${result.resultId}`}
                            >
                                {delta > 0 ? `+${Math.round(delta)}%` : `${Math.round(delta)}%`}
                            </span>
                        )}
                    </strong>
                </div>
                <button
                    type="button"
                    className="teacher-history-button teacher-history-row__view-btn"
                    onClick={onViewDetails}
                >
                    View
                </button>
            </div>
            {isExpanded && (
                <div className="teacher-history-row__details">
                    <div className="teacher-history-row__details-copy">
                        <h3>Summary</h3>
                        {measured ? <p>Correct: {result.correct} · Incorrect: {result.incorrect} · Partial: {result.partialCredit}</p>
                            : <p>Status: {status}</p>}
                        <p>Time Spent: {duration}</p>
                    </div>
                    <button type="button" className="teacher-history-button" onClick={onViewDetails}>
                        Open Full Report
                    </button>
                </div>
            )}
        </article>
    );
};

function formatElapsedDuration(raw?: number | null): string {
    const totalSeconds = normalizeElapsedSeconds(raw);
    if (totalSeconds === null) return '—';
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    if (mins >= 60) {
        const hours = Math.floor(mins / 60);
        const remMins = mins % 60;
        return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
    }
    if (mins > 0) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
    return `${secs}s`;
}
