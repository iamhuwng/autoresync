import { BookActivityGradingPanel } from '../../../components/results/BookActivityGradingPanel';
import { BookActivityIntegrityPanel } from '../../../components/results/BookActivityIntegrityPanel';
import { TeacherStateBlock } from '../../../components/teacher-ui/TeacherStateBlock';
import type { BookActivityEvaluationLocator } from '../../../services/book-activity/activityEvaluation.browser';
import { bookResultGroupKey } from '../../../services/book-activity/results/bookResult.types';
import { createBookResultRouteHandle } from '../../../services/bookResult.browser';
import type {
    BookHomeworkProgressActivity,
    BookHomeworkProgressProjection,
} from '../../../services/book-homework/bookHomeworkProgress.types';

const getBookCompletionLabel = (status: BookHomeworkProgressProjection['completion']['status']): string => {
    if (status === 'completed') return 'Complete';
    if (status === 'in_progress') return 'In progress';
    return 'Not started';
};

const getBookCompletionTone = (status: BookHomeworkProgressProjection['completion']['status']): string => {
    if (status === 'completed') return 'is-complete';
    if (status === 'in_progress') return 'is-progress';
    return 'is-muted';
};

const getBookActivityStateLabel = (activity: BookHomeworkProgressActivity): string => {
    if (!activity.submitted) return 'Not submitted';
    if (activity.gradingState === 'review_required') return 'Pending review';
    if (activity.gradingState === 'scored') return 'Scored';
    return 'Submitted';
};

const getHistoricalReasonLabel = (reason: string): string => reason
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());

export interface TeacherBookHomeworkProgressPanelProps {
    rows: readonly { studentId: string; completion: BookHomeworkProgressProjection | null }[] | null;
    error: string | null;
    studentNames: ReadonlyMap<string, string>;
    onBack: () => void;
    onRetry?: () => void;
    onGradeActivity?: (
        studentId: string,
        activity: BookHomeworkProgressActivity,
    ) => void;
    onViewResult?: (
        studentId: string,
        activity: BookHomeworkProgressActivity,
    ) => void;
    onViewIntegrity?: (
        studentId: string,
        activity: BookHomeworkProgressActivity,
    ) => void;
}

export function TeacherBookHomeworkProgressPanel({
    rows,
    error,
    studentNames,
    onBack,
    onRetry,
    onGradeActivity,
    onViewResult,
    onViewIntegrity,
}: TeacherBookHomeworkProgressPanelProps) {
    return (
        <section
            aria-labelledby="teacher-book-homework-progress-title"
            data-testid="teacher-book-homework-progress"
            className="hw-book-panel"
        >
            <header className="hw-book-panel__header">
                <p className="hw-book-panel__eyebrow">Book Homework progress</p>
                <h2 id="teacher-book-homework-progress-title" className="hw-book-panel__title">
                    Activity completion
                </h2>
                <p className="hw-book-panel__subtitle">
                    Completion is based on required Activities. Activity scores and pending review remain separate from Book completion.
                </p>
            </header>

            {rows === null ? (
                <div className="hw-book-panel__empty">
                    <div role={error ? 'alert' : 'status'} className="hw-book-panel__status-copy">
                        {error || 'Book progress is not available yet.'}
                    </div>
                    {error && onRetry ? (
                        <button
                            type="button"
                            className="hw-detail-btn"
                            onClick={onRetry}
                        >
                            Retry Book progress
                        </button>
                    ) : null}
                </div>
            ) : rows.length === 0 ? (
                <p className="hw-book-panel__status-copy">
                    No student progress is available for this Homework context.
                </p>
            ) : (
                <div className="hw-book-panel__list">
                    {rows.map(({ studentId, completion }) => {
                        const completionLabel = completion
                            ? getBookCompletionLabel(completion.completion.status)
                            : 'Book progress unavailable';
                        const completionTone = completion
                            ? getBookCompletionTone(completion.completion.status)
                            : 'is-muted';

                        return (
                            <article
                                key={studentId}
                                data-testid={`teacher-book-student-${studentId}`}
                                aria-label={`Book progress for ${studentNames.get(studentId) || studentId}`}
                                className="hw-book-student"
                            >
                                <div className="hw-book-student__head">
                                    <div className="hw-book-student__identity">
                                        <h3 className="hw-book-student__name">
                                            {studentNames.get(studentId) || studentId}
                                        </h3>
                                        <div className="hw-book-student__id">
                                            Student ID: {studentId}
                                        </div>
                                    </div>
                                    <span className={`hw-book-pill ${completionTone}`}>
                                        {completionLabel}
                                    </span>
                                </div>

                                {completion ? (
                                    <>
                                        <div className="hw-book-student__metrics">
                                            <div className="hw-book-metric">
                                                <span className="hw-book-metric__label">Activities submitted</span>
                                                <strong className="hw-book-metric__value">
                                                    {completion.completion.submittedCount} of {completion.completion.requiredCount}
                                                </strong>
                                            </div>
                                            <div className="hw-book-metric">
                                                <span className="hw-book-metric__label">Pending review</span>
                                                <strong className="hw-book-metric__value">
                                                    {completion.grading.pendingReviewCount}
                                                </strong>
                                            </div>
                                            <div className="hw-book-metric">
                                                <span className="hw-book-metric__label">Submitted without score</span>
                                                <strong className="hw-book-metric__value">
                                                    {completion.grading.ungradedSubmittedCount}
                                                </strong>
                                            </div>
                                        </div>

                                        <div className="hw-book-activities">
                                            <h4 className="hw-book-activities__heading">Activities</h4>
                                            <div className="hw-book-activities__list">
                                                {completion.activities.map((activity, index) => (
                                                    <div key={activity.bindingId} className="hw-book-activity-row">
                                                        <span className="hw-book-activity-row__label">
                                                            Activity {activity.order > 0 ? activity.order : index + 1}: {activity.activityId} — {getBookActivityStateLabel(activity)}
                                                        </span>
                                                        <span className="hw-book-activity-row__actions">
                                                            {activity.score ? (
                                                                <span className="hw-book-activity-row__score">
                                                                    Activity score: {activity.score.displayScore ?? `${activity.score.earnedScore} / ${activity.score.maximumScore}`}
                                                                </span>
                                                            ) : null}
                                                            {activity.submitted && onGradeActivity ? (
                                                                <button
                                                                    type="button"
                                                                    className="hw-detail-btn hw-detail-btn--primary hw-detail-btn--sm"
                                                                    onClick={() => onGradeActivity(studentId, activity)}
                                                                >
                                                                    {activity.gradingState === 'scored' ? 'Review / regrade' : 'Grade Activity'}
                                                                </button>
                                                            ) : null}
                                                            {activity.submitted && onViewResult ? (
                                                                <button
                                                                    type="button"
                                                                    className="hw-detail-btn hw-detail-btn--sm"
                                                                    onClick={() => onViewResult(studentId, activity)}
                                                                >
                                                                    View Activity result
                                                                </button>
                                                            ) : null}
                                                            {activity.submitted && activity.terminalId && onViewIntegrity ? (
                                                                <button
                                                                    type="button"
                                                                    className="hw-detail-btn hw-detail-btn--sm"
                                                                    onClick={() => onViewIntegrity(studentId, activity)}
                                                                >
                                                                    View integrity signals
                                                                </button>
                                                            ) : null}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        {completion.excludedHistoricalRows.length > 0 ? (
                                            <div className="hw-book-activities">
                                                <h4 className="hw-book-activities__heading">Historical / excluded Activities</h4>
                                                <p className="hw-book-activities__note">
                                                    Retained for audit and result review; excluded from this student&apos;s current completion.
                                                </p>
                                                <div className="hw-book-activities__list">
                                                    {completion.excludedHistoricalRows.map((row, index) => (
                                                        <div
                                                            key={`${row.terminalId ?? row.activityBindingId ?? 'historical'}-${index}`}
                                                            className="hw-book-historical-row"
                                                        >
                                                            <strong className="hw-book-historical-row__title">
                                                                {row.activityId ?? row.activityBindingId ?? 'Historical Activity'}
                                                            </strong>
                                                            <div className="hw-book-historical-row__meta">
                                                                Excluded from current completion: {getHistoricalReasonLabel(row.reason)}
                                                            </div>
                                                            {row.score ? (
                                                                <div className="hw-book-historical-row__meta">
                                                                    Historical Activity score: {row.score.displayScore ?? `${row.score.earnedScore} / ${row.score.maximumScore}`}
                                                                </div>
                                                            ) : null}
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        ) : null}
                                    </>
                                ) : (
                                    <div role="status" className="hw-book-unavailable">
                                        <strong>Book progress unavailable</strong>
                                        <p>No authoritative completion projection is available for this student yet.</p>
                                    </div>
                                )}
                            </article>
                        );
                    })}
                </div>
            )}

            <div className="hw-book-panel__footer">
                <button
                    type="button"
                    className="hw-detail-btn"
                    onClick={onBack}
                >
                    Back to homework list
                </button>
            </div>
        </section>
    );
}

export interface HomeworkBookProgressSurfaceProps {
    homeworkId: string | undefined;
    loading: boolean;
    attempted: boolean;
    rows: readonly { studentId: string; completion: BookHomeworkProgressProjection | null }[] | null;
    error: string | null;
    studentNames: ReadonlyMap<string, string>;
    bookManifest: { book: { bookId: string } } | null;
    bookResultBookId: string | null | undefined;
    evaluationEnabled: boolean;
    selectedEvaluation: {
        locator: BookActivityEvaluationLocator;
        studentName: string;
        activityLabel: string;
    } | null;
    selectedIntegrity: {
        locator: { bookId: string; terminalId: string };
        studentName: string;
        activityLabel: string;
    } | null;
    onSelectEvaluation: (next: HomeworkBookProgressSurfaceProps['selectedEvaluation']) => void;
    onSelectIntegrity: (next: HomeworkBookProgressSurfaceProps['selectedIntegrity']) => void;
    onRetry: () => void;
    onBackToList: () => void;
    onOpenResult: (resultId: string) => void;
    onTrackAction: (action: string, metadata?: Record<string, unknown>) => void;
}

export function HomeworkBookProgressSurface({
    homeworkId,
    loading,
    attempted,
    rows,
    error,
    studentNames,
    bookManifest,
    bookResultBookId,
    evaluationEnabled,
    selectedEvaluation,
    selectedIntegrity,
    onSelectEvaluation,
    onSelectIntegrity,
    onRetry,
    onBackToList,
    onOpenResult,
    onTrackAction,
}: HomeworkBookProgressSurfaceProps) {
    return (
        <div className="hw-detail-content">
            {loading || (!rows && !attempted) ? (
                <TeacherStateBlock variant="loading" title="Loading Book progress..." />
            ) : (
                <TeacherBookHomeworkProgressPanel
                    rows={rows}
                    error={error}
                    studentNames={studentNames}
                    onBack={() => {
                        onTrackAction('bookHomeworkProgressBack', { role: 'teacher' });
                        onBackToList();
                    }}
                    onRetry={() => {
                        onTrackAction('bookHomeworkProgressRetry', { role: 'teacher' });
                        onRetry();
                    }}
                    onGradeActivity={evaluationEnabled && bookManifest
                        ? (studentId, activity) => {
                            onTrackAction('bookActivityGradingOpened', { activityId: activity.activityId });
                            onSelectEvaluation({
                                locator: {
                                    bookId: bookManifest.book.bookId,
                                    studentId,
                                    contextKind: 'homework',
                                    contextId: homeworkId!,
                                    placementId: activity.placementId,
                                    activityId: activity.activityId,
                                    activityVersionId: activity.activityVersionId,
                                    ...(activity.terminalId === undefined ? {} : { terminalId: activity.terminalId }),
                                },
                                studentName: studentNames.get(studentId) || studentId,
                                activityLabel: `Activity ${activity.order || activity.activityId}: ${activity.activityId}`,
                            });
                        }
                        : undefined}
                    onViewResult={bookResultBookId && homeworkId
                        ? (studentId, activity) => {
                            onTrackAction('bookActivityResultOpened', { activityId: activity.activityId });
                            onOpenResult(createBookResultRouteHandle({
                                bookId: bookResultBookId,
                                studentId,
                                groupKey: bookResultGroupKey(studentId, activity.activityId),
                                homeworkId,
                            }));
                        }
                        : undefined}
                    onViewIntegrity={bookManifest
                        ? (studentId, activity) => {
                            if (!activity.terminalId) return;
                            onTrackAction('bookActivityIntegrityOpened', { activityId: activity.activityId });
                            onSelectIntegrity({
                                locator: { bookId: bookManifest.book.bookId, terminalId: activity.terminalId },
                                studentName: studentNames.get(studentId) || studentId,
                                activityLabel: `Activity ${activity.order || activity.activityId}: ${activity.activityId}`,
                            });
                        }
                        : undefined}
                />
            )}
            {selectedEvaluation ? (
                <BookActivityGradingPanel
                    locator={selectedEvaluation.locator}
                    studentName={selectedEvaluation.studentName}
                    activityLabel={selectedEvaluation.activityLabel}
                    onAction={onTrackAction}
                />
            ) : null}
            {selectedIntegrity ? (
                <BookActivityIntegrityPanel
                    locator={selectedIntegrity.locator}
                    studentName={selectedIntegrity.studentName}
                    activityLabel={selectedIntegrity.activityLabel}
                    onClose={() => {
                        onTrackAction('bookActivityIntegrityClosed', {
                            terminalId: selectedIntegrity.locator.terminalId,
                        });
                        onSelectIntegrity(null);
                    }}
                    onAction={onTrackAction}
                />
            ) : null}
        </div>
    );
}
