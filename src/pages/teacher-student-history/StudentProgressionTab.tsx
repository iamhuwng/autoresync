import React, { Suspense, useMemo, useState } from 'react';
import { IconFilter } from '@tabler/icons-react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { TeacherStateBlock } from '../../components/teacher-ui/TeacherStateBlock';
import type { TestResultRecord } from '../../services/testResults.service';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import type { ProgressionMetric } from './StudentProgressionChart';
import {
    computePracticeMixAndPacing,
    computeProgressionSeries,
    computeSkillTrajectories,
    normalizeElapsedSeconds,
    type AssessmentFormat,
    type TeacherSnapshot,
} from './studentHistoryAnalytics';

const LazyStudentProgressionChart = lazyWithRetry(() =>
    import('./StudentProgressionChart').then((module) => ({ default: module.StudentProgressionChart })),
);

export interface StudentProgressionTabProps {
    analyticsResults: readonly TestResultRecord[];
    visibleResults: readonly TestResultRecord[];
    snapshot: TeacherSnapshot;
    selectedSkill: string;
    initialFormat?: AssessmentFormat;
    onChangeFormat: (format: AssessmentFormat) => void;
    onSelectSkill: (skill: string) => void;
    onFilterHistoryBySkill: (skill: string) => void;
    onShowNeedsGrading: () => void;
}

type TimeframeOption = '30d' | '90d' | 'all';

const CONTEXT_META: Array<{
    key: 'homework' | 'class_session' | 'course_material' | 'solo_practice' | 'other';
    label: string;
    toneClass: string;
}> = [
    { key: 'homework', label: 'Homework', toneClass: 'is-homework' },
    { key: 'class_session', label: 'Class Session', toneClass: 'is-class' },
    { key: 'course_material', label: 'Course', toneClass: 'is-course' },
    { key: 'solo_practice', label: 'Solo Practice', toneClass: 'is-solo' },
    { key: 'other', label: 'Other', toneClass: 'is-other' },
];

export const StudentProgressionTab: React.FC<StudentProgressionTabProps> = ({
    analyticsResults,
    visibleResults,
    snapshot,
    selectedSkill,
    initialFormat,
    onChangeFormat,
    onSelectSkill,
    onFilterHistoryBySkill,
    onShowNeedsGrading,
}) => {
    const [metric, setMetric] = useState<ProgressionMetric>('percentage');
    const [timeframe, setTimeframe] = useState<TimeframeOption>('all');

    const [format, setFormat] = useState<AssessmentFormat>(
        initialFormat ?? (snapshot.standardTests.count ? 'standard-test' : 'mixed-material'),
    );
    const effectiveMetric: ProgressionMetric =
        metric === 'bandScore' && format === 'standard-test' && snapshot.hasMeaningfulBand ? 'bandScore' : 'percentage';

    const trajectories = useMemo(
        () => computeSkillTrajectories(analyticsResults),
        [analyticsResults],
    );

    const activeSkill = useMemo(() => {
        if (selectedSkill === 'all') return 'all';
        return trajectories.some((item) => item.skill === selectedSkill) ? selectedSkill : 'all';
    }, [selectedSkill, trajectories]);

    const progressionSeries = useMemo(
        () => computeProgressionSeries(analyticsResults, { timeframe, skill: activeSkill, assessmentFormat: format }),
        [analyticsResults, timeframe, activeSkill, format],
    );

    const practiceMix = useMemo(
        () => computePracticeMixAndPacing(visibleResults),
        [visibleResults],
    );

    const { needsGradingCount } = practiceMix;
    const activeContexts = CONTEXT_META.filter((item) => practiceMix.contextBreakdown[item.key].count > 0);
    const showManualGradingRows = practiceMix.manualGradedCount > 0 || needsGradingCount > 0;
    const isSingleSkill = trajectories.length <= 1;

    const { standardTests: standard, mixedMaterials: mixed } = snapshot;
    const ribbonStandardValue = standard.count === 0
        ? '—'
        : standard.avgBand !== null
            ? `Band ${standard.avgBand}`
            : standard.avgThcsScore !== null
                ? `${standard.avgThcsScore}/10`
                : standard.avgPercentage !== null
                    ? `${standard.avgPercentage}%`
                    : '—';
    const ribbonStandardMeta = standard.count > 0
        ? [
            `${standard.count} ${standard.count === 1 ? 'test' : 'tests'}`,
            standard.avgPercentage !== null && (standard.hasMeaningfulBand || standard.avgThcsScore !== null)
                ? `${standard.avgPercentage}%`
                : null,
        ].filter(Boolean).join(' · ')
        : 'None yet';

    const ribbonMixedValue = mixed.count === 0
        ? '—'
        : snapshot.program === 'thcs' && mixed.avgThcsScore !== null
            ? `${mixed.avgThcsScore}/10`
            : mixed.avgPercentage !== null
                ? `${mixed.avgPercentage}%`
                : mixed.avgThcsScore !== null
                    ? `${mixed.avgThcsScore}/10`
                    : '—';
    const ribbonMixedMeta = mixed.count > 0
        ? `${mixed.count} ${mixed.count === 1 ? 'exercise' : 'exercises'}`
        : 'None yet';

    const ribbonPacingValue = practiceMix.timedAttemptCount > 0
        ? formatAverageSeconds(practiceMix.avgDurationSeconds)
        : 'Untimed';
    const ribbonPacingMeta = practiceMix.avgDurationUtilizationPercent !== null
        ? `${practiceMix.avgDurationUtilizationPercent}% allotted`
        : practiceMix.timedAttemptCount > 0
            ? `${practiceMix.timedAttemptCount} timed`
            : 'No timer data';

    return (
        <div className="teacher-history-progression" data-testid="teacher-history-progression-tab">
            <section
                className="teacher-history-prog-ribbon"
                aria-label="Progression summary"
                data-testid="teacher-history-prog-ribbon"
            >
                <div className="teacher-history-prog-ribbon__cell">
                    <span className="teacher-history-prog-ribbon__label">Standard Tests</span>
                    <strong className="teacher-history-prog-ribbon__value">{ribbonStandardValue}</strong>
                    <span className="teacher-history-prog-ribbon__meta">{ribbonStandardMeta}</span>
                </div>
                <div className="teacher-history-prog-ribbon__cell">
                    <span className="teacher-history-prog-ribbon__label">Mixed Materials</span>
                    <strong className="teacher-history-prog-ribbon__value">{ribbonMixedValue}</strong>
                    <span className="teacher-history-prog-ribbon__meta">{ribbonMixedMeta}</span>
                </div>
                <div className="teacher-history-prog-ribbon__cell">
                    <span className="teacher-history-prog-ribbon__label">Avg Pacing</span>
                    <strong className="teacher-history-prog-ribbon__value">{ribbonPacingValue}</strong>
                    <span className="teacher-history-prog-ribbon__meta">{ribbonPacingMeta}</span>
                </div>
                <div className="teacher-history-prog-ribbon__cell">
                    {needsGradingCount > 0 ? (
                        <>
                            <span className="teacher-history-prog-ribbon__label">Grading</span>
                            <div className="teacher-history-prog-ribbon__action-row">
                                <strong className="teacher-history-prog-ribbon__value">
                                    {needsGradingCount} to grade
                                </strong>
                                <button
                                    type="button"
                                    className="teacher-history-prog-ribbon__jump"
                                    onClick={onShowNeedsGrading}
                                >
                                    Review
                                </button>
                            </div>
                            <span className="teacher-history-prog-ribbon__meta">
                                {snapshot.assignedCount} assigned · {snapshot.soloPracticeCount} solo
                            </span>
                        </>
                    ) : (
                        <>
                            <span className="teacher-history-prog-ribbon__label">Scope</span>
                            <strong className="teacher-history-prog-ribbon__value">
                                {snapshot.assignedCount} assigned · {snapshot.soloPracticeCount} solo
                            </strong>
                            <span className="teacher-history-prog-ribbon__meta">
                                {visibleResults.length} visible
                            </span>
                        </>
                    )}
                </div>
            </section>

            <section className="teacher-history-panel" aria-labelledby="progression-chart-heading">
                <div className="teacher-history-panel__header">
                    <div>
                        <h2 id="progression-chart-heading">Score Progression</h2>
                    </div>
                    <div className="teacher-history-controls">
                        <div className="teacher-history-segmented" role="group" aria-label="Assessment format">
                            {(['standard-test', 'mixed-material'] as const).map(option => (
                                <button
                                    type="button"
                                    key={option}
                                    aria-pressed={format === option}
                                    className={format === option ? 'is-active' : undefined}
                                    onClick={() => { setFormat(option); onChangeFormat(option); }}
                                >
                                    {option === 'standard-test' ? 'Standard Tests' : 'Mixed Materials'}
                                </button>
                            ))}
                        </div>
                        {format === 'standard-test' && snapshot.hasMeaningfulBand && (
                            <div className="teacher-history-segmented" role="group" aria-label="Chart metric">
                                <button
                                    type="button"
                                    aria-pressed={effectiveMetric === 'percentage'}
                                    className={effectiveMetric === 'percentage' ? 'is-active' : undefined}
                                    onClick={() => setMetric('percentage')}
                                >
                                    Accuracy %
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={effectiveMetric === 'bandScore'}
                                    className={effectiveMetric === 'bandScore' ? 'is-active' : undefined}
                                    onClick={() => setMetric('bandScore')}
                                >
                                    Band Score
                                </button>
                            </div>
                        )}
                        <div className="teacher-history-segmented" role="group" aria-label="Timeframe">
                            {(['30d', '90d', 'all'] as const).map((option) => (
                                <button
                                    key={option}
                                    type="button"
                                    aria-pressed={timeframe === option}
                                    className={timeframe === option ? 'is-active' : undefined}
                                    onClick={() => setTimeframe(option)}
                                >
                                    {option === 'all' ? 'All' : option}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {trajectories.length > 1 && (
                    <div className="teacher-history-skill-pills" role="group" aria-label="Filter chart by skill">
                        <button
                            type="button"
                            className={`teacher-history-pill${activeSkill === 'all' ? ' is-active' : ''}`}
                            aria-pressed={activeSkill === 'all'}
                            onClick={() => onSelectSkill('all')}
                        >
                            All skills
                        </button>
                        {trajectories.map((item) => (
                            <button
                                key={item.skill}
                                type="button"
                                className={`teacher-history-pill${activeSkill === item.skill ? ' is-active' : ''}`}
                                aria-pressed={activeSkill === item.skill}
                                onClick={() => onSelectSkill(item.skill)}
                            >
                                {item.label} ({item.attemptCount})
                            </button>
                        ))}
                    </div>
                )}

                <ErrorBoundary
                    fallback={
                        <TeacherStateBlock
                            variant="error"
                            title="Progression chart unavailable"
                            compact
                        />
                    }
                >
                    <Suspense
                        fallback={
                            <TeacherStateBlock
                                variant="loading"
                                title="Loading progression chart..."
                                compact
                            />
                        }
                    >
                        <LazyStudentProgressionChart
                            points={progressionSeries}
                            metric={effectiveMetric}
                        />
                    </Suspense>
                </ErrorBoundary>

                {progressionSeries.length > 0 && (
                    <div className="teacher-history-legend" aria-hidden="true">
                        <span>
                            <i className="teacher-history-legend__swatch is-attempt" />
                            Attempt
                        </span>
                        <span>
                            <i className="teacher-history-legend__swatch is-rolling" />
                            3-test rolling average
                        </span>
                    </div>
                )}
            </section>

            <div className={`teacher-history-prog-bento${isSingleSkill ? ' is-single-skill' : ''}`}>
                <section className="teacher-history-panel" aria-labelledby="skill-trajectories-heading">
                    <div className="teacher-history-panel__header">
                        <div>
                            <h2 id="skill-trajectories-heading">
                                {isSingleSkill ? 'Skill Breakdown' : 'Per-Skill Trajectories'}
                            </h2>
                        </div>
                    </div>

                    {trajectories.length === 0 ? (
                        <TeacherStateBlock
                            variant="empty"
                            title="No skill results in this scope."
                            detail="Try changing the work source or program."
                            compact
                        />
                    ) : (
                        <div className="teacher-history-skill-grid">
                            {trajectories.map((trajectory) => {
                                const standardScoreText = trajectory.standardAvgBand !== null
                                    ? `Band ${trajectory.standardAvgBand}`
                                    : trajectory.standardAvgPercentage !== null
                                        ? `${trajectory.standardAvgPercentage}%`
                                        : '—';
                                const standardSubText = trajectory.standardAttemptCount > 0
                                    ? [
                                        trajectory.standardAvgBand !== null && trajectory.standardAvgPercentage !== null
                                            ? `${trajectory.standardAvgPercentage}%`
                                            : null,
                                        `${trajectory.standardAttemptCount} ${trajectory.standardAttemptCount === 1 ? 'test' : 'tests'}`,
                                    ].filter(Boolean).join(' · ')
                                    : 'No tests';
                                const mixedScoreText = trajectory.mixedAvgPercentage !== null
                                    ? `${trajectory.mixedAvgPercentage}%`
                                    : '—';
                                const mixedSubText = trajectory.mixedAttemptCount > 0
                                    ? `${trajectory.mixedAttemptCount} ${trajectory.mixedAttemptCount === 1 ? 'drill' : 'drills'}`
                                    : 'No drills';

                                return (
                                    <article
                                        key={trajectory.skill}
                                        className={`teacher-history-skill-card${activeSkill === trajectory.skill ? ' is-highlighted' : ''}`}
                                        data-testid={`skill-trajectory-${trajectory.skill}`}
                                    >
                                        <div className="teacher-history-skill-card__top">
                                            <div>
                                                <h3>{trajectory.label}</h3>
                                                <span className="teacher-history-skill-card__meta">
                                                    {trajectory.attemptCount} {trajectory.attemptCount === 1 ? 'attempt' : 'attempts'} · Last {trajectory.lastSubmittedLabel}
                                                </span>
                                            </div>
                                        </div>

                                        <div className="teacher-history-skill-split">
                                            <div className="teacher-history-skill-split__box">
                                                <span className="teacher-history-skill-split__label">Standard Tests</span>
                                                <strong className="teacher-history-skill-split__value">{standardScoreText}</strong>
                                                <span className="teacher-history-skill-split__sub">{standardSubText}</span>
                                            </div>
                                            <div className="teacher-history-skill-split__box">
                                                <span className="teacher-history-skill-split__label">Mixed Materials</span>
                                                <strong className="teacher-history-skill-split__value">{mixedScoreText}</strong>
                                                <span className="teacher-history-skill-split__sub">{mixedSubText}</span>
                                            </div>
                                        </div>

                                        {trajectory.avgPercentage !== null && trajectory.minPercentage !== null && trajectory.maxPercentage !== null && (
                                            <div className="teacher-history-skill-card__range-row">
                                                <div
                                                    className="teacher-history-range-bar"
                                                    aria-label={`Score range ${trajectory.minPercentage}% to ${trajectory.maxPercentage}%, average ${trajectory.avgPercentage}%`}
                                                >
                                                    <span
                                                        className="teacher-history-range-bar__span"
                                                        style={{
                                                            left: `${Math.max(0, Math.min(100, trajectory.minPercentage))}%`,
                                                            width: `${Math.max(4, Math.min(100, trajectory.maxPercentage) - Math.max(0, Math.min(100, trajectory.minPercentage)))}%`,
                                                        }}
                                                    />
                                                    <span
                                                        className="teacher-history-range-bar__avg"
                                                        style={{ left: `${Math.max(0, Math.min(100, trajectory.avgPercentage))}%` }}
                                                    />
                                                </div>
                                                <div className="teacher-history-skill-card__range-labels">
                                                    <span>Range {trajectory.minPercentage}%–{trajectory.maxPercentage}%</span>
                                                    {trajectory.deltaPercentage !== null && !(trajectory.standardAttemptCount && trajectory.mixedAttemptCount) && (
                                                        <span
                                                            className={`teacher-history-delta ${
                                                                trajectory.deltaPercentage > 0
                                                                    ? 'is-up'
                                                                    : trajectory.deltaPercentage < 0
                                                                        ? 'is-down'
                                                                        : 'is-flat'
                                                            }`}
                                                        >
                                                            {trajectory.deltaPercentage > 0 ? `+${trajectory.deltaPercentage}%` : `${trajectory.deltaPercentage}%`} trend
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {trajectory.weakPatterns.length > 0 && (
                                            <div className="teacher-history-weak-spots">
                                                <span className="teacher-history-weak-spots__label">Needs practice</span>
                                                <div className="teacher-history-weak-spots__list">
                                                    {trajectory.weakPatterns.map((pattern) => (
                                                        <span key={pattern.pattern} className="teacher-history-weak-chip">
                                                            {pattern.label} · {pattern.accuracy}% ({pattern.correct}/{pattern.total})
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {trajectory.strongPatterns.length > 0 && (
                                            <div className="teacher-history-strong-spots">
                                                <span className="teacher-history-strong-spots__label">Strengths</span>
                                                <div className="teacher-history-weak-spots__list">
                                                    {trajectory.strongPatterns.map((pattern) => (
                                                        <span key={pattern.pattern} className="teacher-history-strong-chip">
                                                            {pattern.label} · {pattern.accuracy}% ({pattern.correct}/{pattern.total})
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        <div className="teacher-history-skill-card__footer">
                                            <button
                                                type="button"
                                                className="teacher-history-link-btn"
                                                onClick={() => onFilterHistoryBySkill(trajectory.skill)}
                                            >
                                                <IconFilter size={14} stroke={1.9} aria-hidden="true" />
                                                <span>Filter submissions to {trajectory.label}</span>
                                            </button>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </section>

                <section className="teacher-history-panel" aria-labelledby="practice-mix-heading">
                    <div className="teacher-history-panel__header">
                        <div>
                            <h2 id="practice-mix-heading">Practice Mix &amp; Pacing</h2>
                        </div>
                        {needsGradingCount > 0 && (
                            <button
                                type="button"
                                className="teacher-history-button"
                                onClick={onShowNeedsGrading}
                            >
                                Needs grading ({needsGradingCount})
                            </button>
                        )}
                    </div>

                    {visibleResults.length === 0 ? (
                        <TeacherStateBlock
                            variant="empty"
                            title="No visible results to summarize."
                            compact
                        />
                    ) : (
                        <div className="teacher-history-mix-grid">
                            <div className="teacher-history-mix-block">
                                <h3>Context Breakdown</h3>
                                <div className="teacher-history-mix-bar" role="img" aria-label="Practice context distribution">
                                    {activeContexts.map((item) => (
                                        <span
                                            key={item.key}
                                            className={`teacher-history-mix-bar__seg ${item.toneClass}`}
                                            style={{ width: `${practiceMix.contextBreakdown[item.key].share}%` }}
                                            title={`${item.label}: ${practiceMix.contextBreakdown[item.key].count} (${practiceMix.contextBreakdown[item.key].share}%)`}
                                        />
                                    ))}
                                </div>
                                <ul className="teacher-history-mix-list">
                                    {activeContexts.map((item) => (
                                        <li key={item.key}>
                                            <span className="teacher-history-mix-list__name">
                                                <i className={`teacher-history-mix-dot ${item.toneClass}`} aria-hidden="true" />
                                                {item.label}
                                            </span>
                                            <strong>
                                                {practiceMix.contextBreakdown[item.key].count} ({practiceMix.contextBreakdown[item.key].share}%)
                                            </strong>
                                        </li>
                                    ))}
                                </ul>
                            </div>

                            <div className="teacher-history-mix-block">
                                <h3>{showManualGradingRows ? 'Pacing & Grading' : 'Pacing'}</h3>
                                <dl className="teacher-history-pacing-stats">
                                    {practiceMix.timedAttemptCount > 0 ? (
                                        <>
                                            <div>
                                                <dt>Avg time spent</dt>
                                                <dd>{formatAverageSeconds(practiceMix.avgDurationSeconds)}</dd>
                                            </div>
                                            {practiceMix.avgDurationUtilizationPercent !== null && (
                                                <div>
                                                    <dt>Time utilization</dt>
                                                    <dd>{practiceMix.avgDurationUtilizationPercent}% of allotted</dd>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <div>
                                            <dt>Avg time spent</dt>
                                            <dd>Untimed</dd>
                                        </div>
                                    )}
                                    {showManualGradingRows && (
                                        <>
                                            <div>
                                                <dt>Needs grading</dt>
                                                <dd>{needsGradingCount}</dd>
                                            </div>
                                            <div>
                                                <dt>Graded / reviewed</dt>
                                                <dd>{practiceMix.reviewedCount}/{practiceMix.manualGradedCount}</dd>
                                            </div>
                                        </>
                                    )}
                                </dl>
                            </div>
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
};

function formatAverageSeconds(seconds: number | null): string {
    const normalized = normalizeElapsedSeconds(seconds);
    if (normalized === null) return '—';
    const mins = Math.floor(normalized / 60);
    const secs = normalized % 60;
    if (mins >= 60) {
        const hours = Math.floor(mins / 60);
        const remMins = mins % 60;
        return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
    }
    if (mins > 0) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
    return `${secs}s`;
}
