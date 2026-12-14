import { IconChevronDown, IconRefresh, IconSettings } from '@tabler/icons-react';
import HomeworkScoreDistribution from '../../../components/homework/HomeworkScoreDistribution';
import { TeacherHomeworkDeliveryPanel } from '../../../components/notifications/external';
import type { HomeworkAssignment } from '../../../types/homework.types';

export interface ReadingPassageSummaryView {
    readonly label: string;
    readonly sourceLabels: readonly string[];
    readonly testTypeLabels: readonly string[];
    readonly questionCount: number;
}

function formatDateTime(value?: number | null): string {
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

function formatFeedbackTimingLabel(value: string): string {
    return value.replace(/_/g, ' ');
}

export interface HomeworkDetailMetadataProps {
    homework: HomeworkAssignment;
    readingPassageSummary: ReadingPassageSummaryView | null;
    canShowReadingV2AssignmentRefresh: boolean;
    readingV2AssignmentRefreshBlockMessage: string | null;
    isRefreshingReadingV2Assignment: boolean;
    onRefreshReadingV2Assignment: () => void;
    scoreDistribution: number[];
    assignedStudentNameMap: ReadonlyMap<string, string>;
}

export function HomeworkDetailMetadata({
    homework,
    readingPassageSummary,
    canShowReadingV2AssignmentRefresh,
    readingV2AssignmentRefreshBlockMessage,
    isRefreshingReadingV2Assignment,
    onRefreshReadingV2Assignment,
    scoreDistribution,
    assignedStudentNameMap,
}: HomeworkDetailMetadataProps) {
    return (
        <div className="hw-detail-overview-stack">
            <section className="hw-detail-section" aria-labelledby="hw-overview-heading">
                <div className="hw-detail-section__head">
                    <h2 id="hw-overview-heading" className="hw-detail-section__title">
                        Assignment overview
                    </h2>
                </div>

                <dl className="hw-detail-meta-grid">
                    <div className="hw-detail-meta-cell">
                        <dt>Material</dt>
                        <dd>{homework.materialTitle || readingPassageSummary?.label || homework.materialType}</dd>
                    </div>

                    {readingPassageSummary?.sourceLabels.length ? (
                        <div className="hw-detail-meta-cell">
                            <dt>Source</dt>
                            <dd>{readingPassageSummary.sourceLabels.join(', ')}</dd>
                        </div>
                    ) : null}

                    {readingPassageSummary?.testTypeLabels.length ? (
                        <div className="hw-detail-meta-cell">
                            <dt>Test Type</dt>
                            <dd>{readingPassageSummary.testTypeLabels.join(', ')}</dd>
                        </div>
                    ) : null}

                    {readingPassageSummary ? (
                        <div className="hw-detail-meta-cell">
                            <dt>Questions</dt>
                            <dd className="hw-tnum">{readingPassageSummary.questionCount}</dd>
                        </div>
                    ) : null}

                    <div className="hw-detail-meta-cell">
                        <dt>Available</dt>
                        <dd className="hw-tnum">
                            {formatDateTime(homework.scheduling.availableFrom || homework.createdAt)}
                        </dd>
                    </div>

                    <div className="hw-detail-meta-cell">
                        <dt>Due</dt>
                        <dd className="hw-tnum">{formatDateTime(homework.scheduling.dueDate)}</dd>
                    </div>

                    <div className="hw-detail-meta-cell">
                        <dt>Attempts</dt>
                        <dd className="hw-tnum">{homework.config.maxAttempts ?? 'Unlimited'}</dd>
                    </div>

                    <div className="hw-detail-meta-cell">
                        <dt>Timer</dt>
                        <dd className="hw-tnum">
                            {homework.config.timerMinutes ? `${homework.config.timerMinutes} minutes` : 'No time limit'}
                        </dd>
                    </div>

                    <div className="hw-detail-meta-cell">
                        <dt>Feedback</dt>
                        <dd>{formatFeedbackTimingLabel(homework.config.feedbackTiming)}</dd>
                    </div>

                    <div className="hw-detail-meta-cell">
                        <dt>Late submissions</dt>
                        <dd>{homework.config.lateSubmissionAllowed ? 'Allowed' : 'Locked'}</dd>
                    </div>
                </dl>

                {canShowReadingV2AssignmentRefresh ? (
                    <div
                        role="region"
                        aria-label="Reading V2 assignment refresh"
                        className="hw-detail-refresh-banner"
                    >
                        <div className="hw-detail-refresh-banner__copy">
                            <strong>Reading V2 master assignment</strong>
                            <span>
                                {readingV2AssignmentRefreshBlockMessage
                                    ? readingV2AssignmentRefreshBlockMessage
                                    : `Current frozen set: ${homework.readingPassageSet?.compositionVersionId ?? 'unknown version'}`}
                            </span>
                        </div>
                        <button
                            type="button"
                            className="hw-detail-btn"
                            disabled={isRefreshingReadingV2Assignment || Boolean(readingV2AssignmentRefreshBlockMessage)}
                            onClick={onRefreshReadingV2Assignment}
                        >
                            <IconRefresh size={15} stroke={1.8} aria-hidden="true" />
                            <span>
                                {isRefreshingReadingV2Assignment
                                    ? 'Refreshing...'
                                    : 'Refresh to latest passage versions'}
                            </span>
                        </button>
                    </div>
                ) : null}

                {homework.materialType === 'thcs-test' && homework.thcsConfig ? (
                    <details className="hw-detail-disclosure">
                        <summary className="hw-detail-disclosure__summary">
                            <span className="hw-detail-disclosure__label">
                                <IconSettings size={15} stroke={1.8} aria-hidden="true" />
                                <span>Test Configuration</span>
                            </span>
                            <IconChevronDown size={15} stroke={1.8} className="hw-detail-disclosure__chevron" aria-hidden="true" />
                        </summary>
                        <dl className="hw-detail-meta-grid hw-detail-disclosure__body">
                            <div className="hw-detail-meta-cell">
                                <dt>Timer mode</dt>
                                <dd>{homework.thcsConfig.timerModeOverride || 'default'}</dd>
                            </div>
                            <div className="hw-detail-meta-cell">
                                <dt>Late policy</dt>
                                <dd>{homework.thcsConfig.lateSubmissionPolicy || 'default'}</dd>
                            </div>
                            <div className="hw-detail-meta-cell">
                                <dt>Penalty</dt>
                                <dd className="hw-tnum">
                                    {homework.thcsConfig.penaltyPercent ? `${homework.thcsConfig.penaltyPercent}%` : 'None'}
                                </dd>
                            </div>
                            <div className="hw-detail-meta-cell">
                                <dt>Feedback</dt>
                                <dd>{homework.thcsConfig.feedbackTiming || 'default'}</dd>
                            </div>
                        </dl>
                    </details>
                ) : null}
            </section>

            <div className="hw-detail-analytics-row">
                <section className="hw-detail-section" aria-labelledby="hw-score-dist-heading">
                    <div className="hw-detail-section__head">
                        <h2 id="hw-score-dist-heading" className="hw-detail-section__title">
                            Score distribution
                        </h2>
                        <p className="hw-detail-section__note">
                            Distribution of scored submissions across 20-point buckets.
                        </p>
                    </div>
                    <HomeworkScoreDistribution scores={scoreDistribution} />
                </section>

                <div className="hw-detail-delivery-wrap">
                    <TeacherHomeworkDeliveryPanel
                        homeworkId={homework.id}
                        studentNames={assignedStudentNameMap}
                    />
                </div>
            </div>
        </div>
    );
}
