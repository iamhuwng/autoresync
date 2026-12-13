import React from 'react';
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import { TestResultRecord } from '../../services/testResults.service';

export interface StudentHistoryRowProps {
    result: TestResultRecord;
    isExpanded: boolean;
    onToggle: () => void;
    onViewDetails: () => void;
}

export const StudentHistoryRow: React.FC<StudentHistoryRowProps> = ({ result, isExpanded, onToggle, onViewDetails }) => {
    const solo = result.visibility?.contextType === 'solo_practice';
    const deleted = Boolean(result.visibility?.sourceDeleted);
    const archived = Boolean(result.visibility?.sourceArchived);
    const submittedAt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(new Date(result.submittedAt));
    const duration = result.timeElapsed >= 60000
        ? `${Math.floor(result.timeElapsed / 60000)}m ${Math.floor((result.timeElapsed % 60000) / 1000)}s`
        : `${Math.floor(result.timeElapsed / 1000)}s`;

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
                            {submittedAt} · {formatLabel(result.testType)} ({formatLabel(result.testSkill)})
                        </span>
                        {(solo || deleted || archived) && (
                            <span className="teacher-history-row__badges">
                                {solo && (
                                    <span
                                        className="teacher-history-badge teacher-history-badge--solo"
                                        data-testid={`history-badge-solo-practice-${result.resultId}`}
                                    >
                                        Solo Practice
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
                        )}
                    </span>
                </button>
                <div className="teacher-history-row__metric"><small>Score</small><strong>{result.totalScore.toFixed(1)}/{result.maxScore}</strong></div>
                <div className="teacher-history-row__metric"><small>Band</small><strong>{result.bandScore}</strong></div>
                <div className="teacher-history-row__metric"><small>Accuracy</small><strong>{result.percentage}%</strong></div>
                <button type="button" className="teacher-history-button teacher-history-row__view-btn" onClick={onViewDetails}>View</button>
            </div>
            {isExpanded && (
                <div className="teacher-history-row__details">
                    <div className="teacher-history-row__details-copy">
                        <h3>Summary</h3>
                        <p>Correct: {result.correct} · Incorrect: {result.incorrect} · Partial: {result.partialCredit}</p>
                        <p>Time Spent: {duration}</p>
                    </div>
                    <button type="button" className="teacher-history-button" onClick={onViewDetails}>Open Full Report</button>
                </div>
            )}
        </article>
    );
};

function formatLabel(value?: string | null): string {
    return value ? value.split(/[_-]+/g).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ') : 'Unknown';
}
