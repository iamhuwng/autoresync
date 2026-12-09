import React, { useEffect, useRef, useState } from 'react';
import type { StudentHomeworkItem } from '../../../hooks/useHomeworkSubmission';
import type { HomeworkSubmission } from '../../../types/homework.types';
import { StudentOverlaySurface } from '../ui';
import { ObligationReminderControl } from '../agenda';
import type { AcademicObligationReminder } from '../../../services/studentAgenda.service';
import {
  formatPermittedSubmissionOutcome,
  getHomeworkLifecycleMeta,
  getHomeworkTargetLabel,
  getItemSubmissions,
  getMaterialFamilyLabel,
  normalizeMaterialFamily,
} from './homeworkTimelineModel';

export interface HomeworkInspectOverlayProps {
  item: StudentHomeworkItem | null;
  selectedAttemptId?: string | null;
  studentId: string;
  isMobile: boolean;
  isLaunching: boolean;
  launchError: string | null;
  onClose: () => void;
  onLaunch: (item: StudentHomeworkItem) => void;
  onOpenFullDetail: (item: StudentHomeworkItem) => void;
  onOpenAttemptResult: (item: StudentHomeworkItem, submission: HomeworkSubmission) => void;
  remindersEnabled?: boolean;
  currentObligationReminder?: AcademicObligationReminder | null;
  onReminderSaved?: () => void;
  onTrackReminderAction?: (metadata: Record<string, unknown>) => void;
}

/**
 * Contextual Homework inspection overlay (HW-3, HW-4, HW-8).
 * Desktop: slide-over; Phone: bottom-sheet.
 * Inspecting never creates a submission or starts a timer; Start/Resume/Retake are explicit actions.
 * Timed or attempt-limited work requires explicit confirmation before consuming an attempt.
 */
export const HomeworkInspectOverlay: React.FC<HomeworkInspectOverlayProps> = ({
  item,
  selectedAttemptId,
  studentId,
  isMobile,
  isLaunching,
  launchError,
  onClose,
  onLaunch,
  onOpenFullDetail,
  onOpenAttemptResult,
  remindersEnabled = false,
  currentObligationReminder = null,
  onReminderSaved,
  onTrackReminderAction,
}) => {
  const [confirmingStart, setConfirmingStart] = useState(false);
  const confirmStartBtnRef = useRef<HTMLButtonElement | null>(null);
  const primaryStartBtnRef = useRef<HTMLButtonElement | null>(null);
  const restorePrimaryFocusRef = useRef(false);

  useEffect(() => {
    if (!confirmingStart && restorePrimaryFocusRef.current) {
      restorePrimaryFocusRef.current = false;
      primaryStartBtnRef.current?.focus();
    }
  }, [confirmingStart]);

  useEffect(() => {
    setConfirmingStart(false);
  }, [item?.homework.id]);

  // Keep keyboard focus inside modal when primary Start button swaps to confirmation box (HW-4)
  useEffect(() => {
    if (confirmingStart) {
      confirmStartBtnRef.current?.focus();
    }
  }, [confirmingStart]);

  if (!item) return null;

  const meta = getHomeworkLifecycleMeta(item, studentId);
  const submissions = getItemSubmissions(item);
  const latestSubmission = submissions[submissions.length - 1] ?? item.latestSubmission ?? null;
  const selectedSubmission = selectedAttemptId
    ? submissions.find((sub) => sub.id === selectedAttemptId) ?? null
    : null;
  const isViewingOlderSubmission = Boolean(
    selectedSubmission && latestSubmission && selectedSubmission.id !== latestSubmission.id,
  );
  const selectedAttemptNumber = selectedSubmission
    ? (selectedSubmission.attemptNumber || submissions.findIndex((s) => s.id === selectedSubmission.id) + 1)
    : null;
  const canReviewSelectedSubmission = Boolean(
    selectedSubmission
    && selectedSubmission.resultId
    && item.canViewFeedback
    && (selectedSubmission.status === 'submitted' || selectedSubmission.status === 'graded'),
  );

  const hasInProgress = item.latestSubmission?.status === 'in_progress';
  const requiresConfirmation =
    !isViewingOlderSubmission
    && !meta.isBookHomework
    && !hasInProgress
    && (Boolean(item.homework.config?.timerMinutes) || item.homework.config?.maxAttempts !== null);

  const primaryActionLabel = isViewingOlderSubmission && selectedSubmission
    ? (canReviewSelectedSubmission
      ? `Review V${selectedAttemptNumber}`
      : selectedSubmission.status === 'in_progress'
        ? `Resume V${selectedAttemptNumber}`
        : `V${selectedAttemptNumber} awaiting feedback`)
    : meta.isBookHomework
      ? 'Open Book activities'
      : hasInProgress
        ? 'Resume attempt'
        : meta.canOptionalRetake
          ? 'Start optional retake'
          : 'Start homework';

  const canRunPrimaryLaunch = isViewingOlderSubmission && selectedSubmission
    ? (canReviewSelectedSubmission || selectedSubmission.status === 'in_progress')
    : (
      !meta.isExempted
      && !meta.isClosedGroup
      && meta.kind !== 'scheduled_not_open'
      && (meta.isBookHomework || (hasInProgress && item.canSubmit) || item.canSubmit)
    );

  const handlePrimaryClick = () => {
    if (isViewingOlderSubmission && selectedSubmission) {
      if (canReviewSelectedSubmission) {
        onOpenAttemptResult(item, selectedSubmission);
        return;
      }
      if (selectedSubmission.status === 'in_progress') {
        onLaunch(item);
      }
      return;
    }
    if (requiresConfirmation && !confirmingStart) {
      setConfirmingStart(true);
      return;
    }
    onLaunch(item);
  };

  return (
    <StudentOverlaySurface
      open={Boolean(item)}
      onClose={onClose}
      variant={isMobile ? 'bottom-sheet' : 'slide-over'}
      title={item.homework.title || item.homework.materialTitle || 'Homework'}
      description={`${getHomeworkTargetLabel(item.homework.target) || 'Homework'} · ${getMaterialFamilyLabel(normalizeMaterialFamily(item))}`}
      testId="homework-inspect-overlay"
      footer={
        <div className="student-hw-inspect__actions">
          {canRunPrimaryLaunch && !confirmingStart && (
            <button
              ref={primaryStartBtnRef}
              type="button"
              className="student-btn student-btn--primary"
              disabled={isLaunching}
              onClick={handlePrimaryClick}
              data-testid="homework-inspect-primary-btn"
            >
              {isLaunching ? 'Opening...' : primaryActionLabel}
            </button>
          )}
          <button
            type="button"
            className="student-btn"
            onClick={() => onOpenFullDetail(item)}
            data-testid="homework-inspect-full-detail-btn"
          >
            Full details
          </button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <dl className="student-hw-inspect__facts">
          <div className="student-hw-inspect__fact-row">
            <dt>Status</dt>
            <dd>{meta.badgeLabel}</dd>
          </div>
          <div className="student-hw-inspect__fact-row">
            <dt>Due date</dt>
            <dd>
              {meta.effectiveDueDate
                ? new Date(meta.effectiveDueDate).toLocaleString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })
                : 'No deadline'}
            </dd>
          </div>
          {!meta.isBookHomework && (
            <div className="student-hw-inspect__fact-row">
              <dt>Attempts</dt>
              <dd>
                {item.homework.config?.maxAttempts != null
                  ? `${item.attemptsUsed} / ${item.homework.config.maxAttempts} used`
                  : `${item.attemptsUsed} used (Unlimited)`}
              </dd>
            </div>
          )}
          {item.homework.config?.timerMinutes ? (
            <div className="student-hw-inspect__fact-row">
              <dt>Time limit</dt>
              <dd>{item.homework.config.timerMinutes} minutes</dd>
            </div>
          ) : null}
          {meta.visibleOutcomeLabel && (
            <div className="student-hw-inspect__fact-row">
              <dt>Result</dt>
              <dd>{meta.visibleOutcomeLabel}</dd>
            </div>
          )}
        </dl>

        <p className="student-hw-inspect__note">
          Inspection does not create an attempt or start a timer.
        </p>

        <ObligationReminderControl
          studentId={studentId}
          homeworkId={item.homework.id}
          homeworkTitle={item.homework.title || item.homework.materialTitle || 'Homework'}
          effectiveDueDateMs={meta.effectiveDueDate}
          isActionable={
            !meta.isExempted
            && !meta.isClosedGroup
            && item.status !== 'submitted'
            && item.status !== 'graded'
            && item.homework.status !== 'closed'
            && item.homework.status !== 'draft'
            && Boolean(meta.effectiveDueDate && meta.effectiveDueDate > Date.now())
          }
          remindersEnabled={remindersEnabled}
          currentReminder={currentObligationReminder}
          onSaved={onReminderSaved}
          onTrackAction={onTrackReminderAction}
        />

        {meta.policyReason && (
          <div
            className="student-hw-inspect__section"
            role="note"
            data-testid="homework-inspect-policy-note"
          >
            <span style={{ fontSize: '0.85rem', lineHeight: 1.5 }}>{meta.policyReason}</span>
          </div>
        )}

        {meta.isBookHomework && item.bookProgressSummary && (
          <div className="student-hw-inspect__section" data-testid="homework-inspect-book-activities">
            <strong>Book activity progress</strong>
            <span className="student-muted-on-paper" style={{ fontSize: '0.85rem' }}>
              {item.bookProgressSummary.submittedCount} of {item.bookProgressSummary.requiredCount} required activities submitted.
            </span>
            {Array.isArray(item.bookProgressSummary.activities) && item.bookProgressSummary.activities.length > 0 && (
              <dl className="student-hw-inspect__facts" style={{ marginTop: 8 }}>
                {item.bookProgressSummary.activities.map((activity, idx) => {
                  const label = activity.order > 0 ? `Activity ${activity.order}` : `Activity ${idx + 1}`;
                  const statusText = !activity.submitted
                    ? 'Not submitted'
                    : activity.gradingState === 'scored' && activity.score?.displayScore && item.canViewFeedback
                      ? activity.score.displayScore
                      : activity.gradingState === 'review_required'
                        ? 'Awaiting grading'
                        : 'Submitted';
                  return (
                    <div key={activity.activityId} className="student-hw-inspect__fact-row">
                      <dt>{label}</dt>
                      <dd>{statusText}</dd>
                    </div>
                  );
                })}
              </dl>
            )}
          </div>
        )}

        {confirmingStart && (
          <div
            className="student-hw-inspect__section"
            style={{
              background: 'var(--student-apricot-wash)',
              borderColor: 'var(--student-apricot-border)',
            }}
            role="region"
            aria-label="Confirm start"
            data-testid="homework-start-confirm-box"
          >
            <strong style={{ color: 'var(--student-apricot-ink)' }}>Ready to begin?</strong>
            <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--student-apricot-ink)', lineHeight: 1.5 }}>
              {item.homework.config?.timerMinutes
                ? `Starting this homework begins a ${item.homework.config.timerMinutes}-minute timer. `
                : ''}
              {item.homework.config?.maxAttempts != null
                ? `This will use 1 of your remaining attempts (${item.attemptsRemaining ?? 0} left).`
                : 'Your attempt will be recorded once you start.'}
            </p>
            <div className="student-hw-inspect__actions">
              <button
                ref={confirmStartBtnRef}
                type="button"
                className="student-btn student-btn--primary"
                disabled={isLaunching}
                onClick={() => onLaunch(item)}
                data-testid="homework-confirm-start-btn"
              >
                {isLaunching ? 'Starting...' : 'Confirm & Start'}
              </button>
              <button
                type="button"
                className="student-btn"
                disabled={isLaunching}
                onClick={() => {
                  restorePrimaryFocusRef.current = true;
                  setConfirmingStart(false);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {launchError && (
          <div
            className="student-section-state student-section-state--error"
            role="alert"
            data-testid="homework-launch-error"
          >
            <strong>Could not start homework</strong>
            <p style={{ margin: 0, fontSize: '0.85rem' }}>{launchError}</p>
            <div>
              <button
                type="button"
                className="student-btn"
                disabled={isLaunching}
                onClick={() => onLaunch(item)}
                data-testid="homework-retry-launch-btn"
              >
                Retry safely
              </button>
            </div>
          </div>
        )}

        {submissions.length > 0 && (
          <div className="student-hw-inspect__section">
            <strong>Your attempts</strong>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {submissions.map((sub, idx) => {
                const outcome = formatPermittedSubmissionOutcome(sub, item.canViewFeedback);
                const canOpenResult = Boolean(
                  sub.resultId && item.canViewFeedback && (sub.status === 'submitted' || sub.status === 'graded'),
                );
                return (
                  <div
                    key={sub.id}
                    data-selected-attempt={selectedAttemptId === sub.id ? 'true' : 'false'}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 'var(--student-radius-sm)',
                      background: selectedAttemptId === sub.id ? 'var(--student-sage)' : 'var(--student-surface)',
                      border: selectedAttemptId === sub.id
                        ? '1px solid var(--student-status-graded-border)'
                        : '1px solid var(--student-border-quiet)',
                    }}
                  >
                    <div style={{ fontSize: '0.85rem' }}>
                      <strong>Attempt {sub.attemptNumber || idx + 1}</strong>
                      {outcome ? ` · ${outcome}` : ''}
                    </div>
                    {canOpenResult && (
                      <button
                        type="button"
                        className="student-btn"
                        style={{ minHeight: 44, padding: '0 12px', fontSize: '0.82rem' }}
                        onClick={() => onOpenAttemptResult(item, sub)}
                        data-testid={`homework-inspect-review-attempt-${sub.id}`}
                      >
                        Review
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </StudentOverlaySurface>
  );
};
