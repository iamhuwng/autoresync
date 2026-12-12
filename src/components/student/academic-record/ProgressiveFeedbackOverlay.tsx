import React from 'react';
import type { ProgressiveFeedbackRecord } from '@/types/academicRecord.types';
import { StudentOverlaySurface } from '../ui';

export interface ProgressiveFeedbackOverlayProps {
  readonly open: boolean;
  readonly isMobile: boolean;
  readonly feedback: ProgressiveFeedbackRecord | null;
  readonly loading: boolean;
  readonly refreshDisabled: boolean;
  readonly refreshTitle: string;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
  readonly returnFocusTo?: React.RefObject<HTMLElement | null>;
}

export const ProgressiveFeedbackOverlay: React.FC<ProgressiveFeedbackOverlayProps> = ({
  open,
  isMobile,
  feedback,
  loading,
  refreshDisabled,
  refreshTitle,
  onRefresh,
  onClose,
  returnFocusTo,
}) => {
  return (
    <StudentOverlaySurface
      open={open}
      onClose={onClose}
      variant={isMobile ? 'bottom-sheet' : 'dialog'}
      title="Progressive feedback"
      description="Independent 5-day progress synthesis across your latest 25 assessments."
      returnFocusTo={returnFocusTo}
      testId="progressive-feedback-overlay"
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, width: '100%' }}>
          <button
            type="button"
            className="student-btn student-btn--secondary"
            onClick={onRefresh}
            disabled={refreshDisabled}
            title={refreshTitle}
            aria-label="Refresh progressive feedback"
          >
            {loading ? 'Refreshing…' : 'Refresh feedback'}
          </button>
          <button
            type="button"
            className="student-btn student-btn--primary"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      }
    >
      <div className="student-rec__feedback-full">
        {loading && !feedback ? (
          <p>Loading progressive feedback…</p>
        ) : feedback ? (
          <>
            <p>{feedback.narrative.summary}</p>
            {feedback.narrative.progression ? (
              <p>{feedback.narrative.progression}</p>
            ) : null}
            {feedback.narrative.advice ? (
              <p>{feedback.narrative.advice}</p>
            ) : null}
            {feedback.strengths?.length ? (
              <div>
                <strong style={{ display: 'block', marginBottom: 4, fontSize: '0.82rem' }}>
                  Strengths
                </strong>
                <ul className="student-rec__feedback-bullets">
                  {feedback.strengths.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {feedback.weaknesses?.length ? (
              <div>
                <strong style={{ display: 'block', marginBottom: 4, fontSize: '0.82rem' }}>
                  Next focus areas
                </strong>
                <ul className="student-rec__feedback-bullets">
                  {feedback.weaknesses.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="student-rec__scope-note" style={{ marginTop: 4 }}>
              Generated {new Date(feedback.generatedAt).toLocaleString()} · Automatic refresh every 5 days, manual refresh once per 24 hours.
            </p>
          </>
        ) : (
          <>
            <p>
              Progressive feedback is not available yet. Complete more recent assessments to generate a 5-day progress synthesis.
            </p>
            <ul className="student-rec__feedback-bullets">
              <li>Automatic refresh cadence: every 5 days</li>
              <li>Manual refresh: once per 24 hours</li>
              <li>History window: latest 25 assessments</li>
            </ul>
          </>
        )}
      </div>
    </StudentOverlaySurface>
  );
};
