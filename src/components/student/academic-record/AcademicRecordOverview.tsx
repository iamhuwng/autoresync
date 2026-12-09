import React from 'react';
import type { AcademicRecordBookResultRow } from '@/services/academicRecordBookResults.service';
import type { ProgressiveFeedbackRecord } from '@/types/academicRecord.types';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import { StudentSectionState } from '../ui';
import { AcademicRecordResultRow } from './AcademicRecordResultRow';
import {
  buildResultSubtitle,
  formatNativeResultScore,
  formatShortRecordDate,
  getResultSigil,
  type AcademicOverviewMetrics,
} from './academicRecordSelectors';

export interface AcademicRecordOverviewProps {
  readonly metrics: AcademicOverviewMetrics;
  readonly latestResults: readonly EnhancedTestResultRecord[];
  readonly bookActivityResults: readonly AcademicRecordBookResultRow[];
  readonly progressiveFeedback: ProgressiveFeedbackRecord | null;
  readonly progressiveFeedbackLoading: boolean;
  readonly progressiveFeedbackError?: string | null;
  readonly onRetryProgressiveFeedback?: () => void;
  readonly onOpenResult: (resultId: string) => void;
  readonly onOpenBookActivity: (row: AcademicRecordBookResultRow) => void;
  readonly onOpenHistory: () => void;
  readonly onOpenBookLens: () => void;
  readonly onOpenFullFeedback: () => void;
  readonly feedbackTriggerRef?: React.RefObject<HTMLButtonElement | null>;
}

export const AcademicRecordOverview: React.FC<AcademicRecordOverviewProps> = ({
  metrics,
  latestResults,
  bookActivityResults,
  progressiveFeedback,
  progressiveFeedbackLoading,
  progressiveFeedbackError = null,
  onRetryProgressiveFeedback,
  onOpenResult,
  onOpenBookActivity,
  onOpenHistory,
  onOpenBookLens,
  onOpenFullFeedback,
  feedbackTriggerRef,
}) => {
  const recentThree = latestResults.slice(0, 3);
  const remainingCount = Math.max(0, latestResults.length - recentThree.length);
  const previewBook = bookActivityResults[0] ?? null;

  const feedbackMeta = progressiveFeedback
    ? `Generated ${formatShortRecordDate(progressiveFeedback.generatedAt)} · 5-day window`
    : 'Independent 5-day window · latest 25 tests';

  return (
    <>
      <div className="student-rec__metric-strip" aria-label="Academic summary">
        <div className="student-rec__metric">
          <span className="student-rec__metric-label">Recorded attempts</span>
          <strong className="student-rec__metric-value" data-testid="metric-recorded-attempts">
            {metrics.recordedAttempts}
          </strong>
          <span className="student-rec__metric-hint">Total attempts</span>
        </div>
        <div className="student-rec__metric">
          <span className="student-rec__metric-label">Distinct assessments</span>
          <strong className="student-rec__metric-value" data-testid="metric-distinct-assessments">
            {metrics.distinctAssessments}
          </strong>
          <span className="student-rec__metric-hint">Latest per assessment</span>
        </div>
        <div className="student-rec__metric">
          <span className="student-rec__metric-label">Awaiting grading</span>
          <strong className="student-rec__metric-value" data-testid="metric-awaiting-grading">
            {metrics.awaitingGrading}
          </strong>
          <span className="student-rec__metric-hint">Across selected period</span>
        </div>
      </div>

      <div className="student-rec__body">
        <section className="student-rec__col" aria-labelledby="rec-recent-heading">
          <div className="student-rec__zone-head">
            <h2 id="rec-recent-heading" className="student-rec__zone-title">
              Recent results
            </h2>
            <button
              type="button"
              className="student-rec__quiet-link"
              onClick={onOpenHistory}
            >
              View history ›
            </button>
          </div>

          {recentThree.length === 0 ? (
            <StudentSectionState
              kind="empty"
              title="No recent results"
              message="Completed assessments in the selected period will appear here."
            />
          ) : (
            <div className="student-rec__list">
              {recentThree.map((result) => {
                const { sigil, tone } = getResultSigil(result);
                return (
                  <AcademicRecordResultRow
                    key={result.resultId}
                    title={result.testTitle || 'Assessment'}
                    subtitle={buildResultSubtitle(result)}
                    sigil={sigil}
                    sigilTone={tone}
                    score={formatNativeResultScore(result)}
                    onClick={() => onOpenResult(result.resultId)}
                    testId={`overview-recent-row-${result.resultId}`}
                  />
                );
              })}
            </div>
          )}

          {remainingCount > 0 && (
            <div>
              <button
                type="button"
                className="student-rec__quiet-link"
                onClick={onOpenHistory}
              >
                {remainingCount} more {remainingCount === 1 ? 'assessment' : 'assessments'} ›
              </button>
            </div>
          )}
        </section>

        <section className="student-rec__col">
          <div className="student-rec__feedback-card" aria-labelledby="rec-feedback-heading">
            <div className="student-rec__zone-head" style={{ marginBottom: 0 }}>
              <h2 id="rec-feedback-heading" className="student-rec__zone-title">
                Progressive feedback
              </h2>
            </div>

            {progressiveFeedbackLoading && !progressiveFeedback ? (
              <p className="student-rec__feedback-excerpt">Loading progressive feedback…</p>
            ) : progressiveFeedbackError && !progressiveFeedback ? (
              <div className="student-rec__feedback-error" role="alert" data-testid="progressive-feedback-error">
                <p className="student-rec__feedback-excerpt">{progressiveFeedbackError}</p>
                {onRetryProgressiveFeedback && (
                  <button
                    type="button"
                    className="student-rec__quiet-link"
                    onClick={onRetryProgressiveFeedback}
                    data-testid="retry-progressive-feedback-btn"
                  >
                    Retry
                  </button>
                )}
              </div>
            ) : progressiveFeedback ? (
              <>
                <p className="student-rec__feedback-excerpt">
                  {progressiveFeedback.narrative.summary}
                </p>
                {progressiveFeedbackError && (
                  <div className="student-rec__feedback-error" role="alert" data-testid="progressive-feedback-error">
                    <span className="student-rec__feedback-meta">{progressiveFeedbackError}</span>
                    {onRetryProgressiveFeedback && (
                      <button
                        type="button"
                        className="student-rec__quiet-link"
                        onClick={onRetryProgressiveFeedback}
                        data-testid="retry-progressive-feedback-btn"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="student-rec__feedback-excerpt">
                Complete more recent assessments to generate a 5-day progress synthesis.
              </p>
            )}

            <footer className="student-rec__feedback-footer">
              <span className="student-rec__feedback-meta">{feedbackMeta}</span>
              <button
                ref={feedbackTriggerRef}
                type="button"
                className="student-rec__quiet-link"
                onClick={onOpenFullFeedback}
                data-testid="read-full-feedback-btn"
              >
                Read full feedback ›
              </button>
            </footer>
          </div>

          <div className="student-rec__book-zone" aria-labelledby="rec-books-heading">
            <div className="student-rec__zone-head">
              <h2 id="rec-books-heading" className="student-rec__zone-title">
                Book activities
              </h2>
              <button
                type="button"
                className="student-rec__quiet-link"
                onClick={onOpenBookLens}
              >
                View all ›
              </button>
            </div>

            {previewBook ? (
              <AcademicRecordResultRow
                title={`${previewBook.homeworkTitle} · ${previewBook.activityLabel}`}
                subtitle={`Book homework · ${previewBook.statusLabel} · ${formatShortRecordDate(previewBook.submittedAt)}`}
                sigil="B"
                sigilTone="book"
                score={{
                  label: previewBook.scoreLabel ?? (previewBook.gradingState === 'review_required' ? 'Pending' : previewBook.statusLabel),
                  compactValue: previewBook.scoreLabel ?? previewBook.statusLabel,
                  unit: null,
                  isPending: previewBook.gradingState === 'review_required' || (!previewBook.scoreLabel && previewBook.gradingState !== 'scored'),
                }}
                onClick={() => onOpenBookActivity(previewBook)}
                testId={`overview-book-row-${previewBook.homeworkId}-${previewBook.activityId}`}
              />
            ) : (
              <p className="student-rec__scope-note" style={{ margin: '2px 0 0' }}>
                No submitted book activities in this period.
              </p>
            )}
          </div>
        </section>
      </div>
    </>
  );
};
