import type { Ref, RefObject } from 'react';
import type { AcademicRecordBookResultRow } from '@/services/academicRecordBookResults.service';
import type { ProgressiveFeedbackRecord } from '@/types/academicRecord.types';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import { AcademicRecordMonthRows, AcademicRecordPaper, AcademicRecordTrend } from './AcademicRecordPaper';
import {
  buildMonthGroupedHistoryItems,
  formatShortRecordDate,
  isAcademicBookPending,
  type AcademicOverviewMetrics,
  type buildAcademicActivity,
  type buildAcademicProgramTrends,
} from './academicRecordSelectors';

export interface AcademicRecordOverviewProps {
  readonly metrics: AcademicOverviewMetrics;
  readonly activity: ReturnType<typeof buildAcademicActivity>;
  readonly trends: ReturnType<typeof buildAcademicProgramTrends>;
  readonly latestResults: readonly EnhancedTestResultRecord[];
  readonly bookActivityResults: readonly AcademicRecordBookResultRow[];
  readonly progressiveFeedback: ProgressiveFeedbackRecord | null;
  readonly progressiveFeedbackLoading: boolean;
  readonly progressiveFeedbackError?: string | null;
  readonly onRetryProgressiveFeedback: () => void;
  readonly onOpenResult: (resultId: string) => void;
  readonly onOpenBookLens: (row?: AcademicRecordBookResultRow) => void;
  readonly onOpenBookActivity: (row: AcademicRecordBookResultRow) => void;
  readonly onOpenHistory: (source: 'recent' | 'pending' | 'more') => void;
  readonly onOpenTrend: (key: AcademicRecordOverviewProps['trends'][number]['key']) => void;
  readonly onOpenFullFeedback: () => void;
  readonly feedbackTriggerRef: RefObject<HTMLButtonElement | null>;
  readonly historyTriggerRef: Ref<HTMLButtonElement>;
  readonly pendingTriggerRef: Ref<HTMLButtonElement>;
  readonly booksTriggerRef: Ref<HTMLButtonElement>;
  readonly bookPreviewTriggerRef: Ref<HTMLButtonElement>;
  readonly sheetRef: Ref<HTMLDivElement>;
  readonly selectedId: string | null;
}

export function AcademicRecordOverview({
  metrics, activity, trends, latestResults, bookActivityResults: bookRows, progressiveFeedback,
  progressiveFeedbackLoading, progressiveFeedbackError, onRetryProgressiveFeedback, onOpenResult,
  onOpenBookLens, onOpenBookActivity, onOpenHistory, onOpenTrend, onOpenFullFeedback, feedbackTriggerRef,
  historyTriggerRef, pendingTriggerRef, booksTriggerRef, bookPreviewTriggerRef, sheetRef, selectedId,
}: AcademicRecordOverviewProps) {
  const previewBook = bookRows[0];
  const recent = buildMonthGroupedHistoryItems({
    results: latestResults.slice(0, 14), bookRows: bookRows.slice(0, 3), track: 'all', skill: 'all',
  });
  const monthDelta = activity.thisMonthCount - activity.lastMonthCount;
  const maxWeek = Math.max(1, ...activity.weeklyActivity);
  const topTrends = [...trends].filter((trend) => trend.attempts > 0)
    .sort((a, b) => b.attempts - a.attempts).slice(0, 3);

  return (
    <div className="student-rec__overview">
      <section className="student-rec__ledger" aria-label="Academic summary">
        <div>
          <span className="student-rec__label">Recorded attempts</span>
          <strong data-testid="metric-recorded-attempts">{metrics.recordedAttempts}</strong>
          <small><b data-testid="metric-distinct-assessments">{metrics.distinctAssessments}</b> distinct assessments</small>
        </div>
        <div>
          <span className="student-rec__label">This month</span>
          <strong>{activity.thisMonthCount}</strong>
          <small>{monthDelta === 0 ? 'Same as last month' : `${monthDelta > 0 ? '+' : '−'}${Math.abs(monthDelta)} vs last month`}</small>
        </div>
        <button type="button" ref={pendingTriggerRef} onClick={() => onOpenHistory('pending')}>
          <span className="student-rec__label">Awaiting grading</span>
          <strong data-testid="metric-awaiting-grading">{metrics.awaitingGrading + bookRows.filter(isAcademicBookPending).length}</strong>
          <small>View pending results ›</small>
        </button>
        <div>
          <span className="student-rec__label">Activity · 12 weeks</span>
          <span className="student-rec__activity" role="img" aria-label={`Weekly assessment counts, oldest to newest: ${activity.weeklyActivity.join(', ')}`}>
            {activity.weeklyActivity.map((count, index) => (
              <span
                key={index}
                data-empty={count === 0 || undefined}
                style={{ blockSize: count === 0 ? '18%' : `${Math.max(26, (count / maxWeek) * 100)}%` }}
              />
            ))}
          </span>
          <small>{activity.weeklyActivity.reduce((sum, count) => sum + count, 0)} attempts</small>
        </div>
      </section>

      <div className="student-rec__overview-grid">
        <AcademicRecordPaper
          title="Recent results"
          sheetRef={sheetRef}
          action={<button type="button" className="student-rec__quiet-link" ref={historyTriggerRef} onClick={() => onOpenHistory('recent')}>View history ›</button>}
        >
          <AcademicRecordMonthRows
            groups={recent}
            prefix="overview-recent"
            selectedId={selectedId}
            flowPreviewLimit={3}
            onOpen={(entry) => entry.kind === 'assessment' ? onOpenResult(entry.resultId) : onOpenBookActivity(entry.bookRow)}
            emptyTitle="No recent results"
            emptyMessage="Completed assessments in the selected period will appear here."
          />
        </AcademicRecordPaper>

        <div className="student-rec__overview-aside">
          <section aria-labelledby="rec-feedback-heading">
            <div className="student-rec__zone-head">
              <h2 id="rec-feedback-heading" className="student-rec__zone-title">Progressive feedback</h2>
              <button type="button" ref={feedbackTriggerRef} className="student-rec__quiet-link" onClick={onOpenFullFeedback} data-testid="read-full-feedback-btn">
                Read full feedback ›
              </button>
            </div>
            <div className="student-rec__note">
              <p className="student-rec__feedback-excerpt">
                {progressiveFeedback?.narrative.summary
                  ?? (progressiveFeedbackLoading ? 'Loading progressive feedback…'
                    : progressiveFeedbackError ? null : 'Complete more assessments to see a summary of your recent progress.')}
              </p>
              {progressiveFeedbackError && (
                <div className="student-rec__feedback-error" role="alert" data-testid="progressive-feedback-error">
                  <span>{progressiveFeedbackError}</span>
                  <button type="button" className="student-rec__quiet-link" onClick={onRetryProgressiveFeedback} data-testid="retry-progressive-feedback-btn">Retry</button>
                </div>
              )}
              {progressiveFeedback && (
                <footer className="student-rec__note-footer">
                  <span>Generated {formatShortRecordDate(progressiveFeedback.generatedAt)} · {progressiveFeedback.sourceWindowDays || 5}-day window</span>
                </footer>
              )}
            </div>
          </section>

          <section aria-labelledby="rec-program-heading">
            <div className="student-rec__zone-head">
              <h2 id="rec-program-heading" className="student-rec__zone-title">By program</h2>
            </div>
            <div className="student-rec__programs">
              {topTrends.length === 0
                ? <p className="student-rec__muted">Program trends appear after you complete an assessment.</p>
                : topTrends.map((trend) => <AcademicRecordTrend key={trend.key} label={trend.label} trend={trend} onClick={() => onOpenTrend(trend.key)} />)}
            </div>
          </section>

          <section aria-labelledby="rec-books-heading">
            <div className="student-rec__zone-head">
              <h2 id="rec-books-heading" className="student-rec__zone-title">Book activities</h2>
              <button type="button" ref={booksTriggerRef} className="student-rec__quiet-link" onClick={() => onOpenBookLens()}>View all ›</button>
            </div>
            {previewBook ? (
              <button
                type="button"
                className="student-rec__book-slip"
                data-stacked={bookRows.length > 1 || undefined}
                ref={bookPreviewTriggerRef}
                onClick={() => onOpenBookLens(previewBook)}
                data-testid={`overview-book-row-${previewBook.homeworkId}-${previewBook.activityId}`}
              >
                <span className="student-rec__book-slip-ribbon" aria-hidden="true" />
                <span className="student-rec__book-slip-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z" />
                    <path d="M4 5.5v16" />
                    <path d="M8.5 8h7M8.5 11.5h5" />
                  </svg>
                </span>
                <span className="student-rec__book-slip-body">
                  <strong>{previewBook.homeworkTitle}</strong>
                  <small>
                    {previewBook.activityLabel} · {formatShortRecordDate(previewBook.submittedAt)}
                    {bookRows.length > 1 ? ` · +${bookRows.length - 1} more` : ''}
                  </small>
                </span>
                <span className="student-rec__book-slip-stamp" data-pending={isAcademicBookPending(previewBook) || undefined}>
                  {isAcademicBookPending(previewBook) ? 'Pending' : previewBook.scoreLabel ?? previewBook.statusLabel}
                </span>
              </button>
            ) : <p className="student-rec__muted">No submitted book activities in this period.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
