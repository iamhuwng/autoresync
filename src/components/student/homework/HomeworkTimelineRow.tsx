import React, { useState } from 'react';
import type { StudentHomeworkItem } from '../../../hooks/useHomeworkSubmission';
import type { HomeworkSubmission } from '../../../types/homework.types';
import {
  formatPermittedSubmissionOutcome,
  getHomeworkLifecycleMeta,
  getHomeworkTargetLabel,
  getItemSubmissions,
  normalizeMaterialFamily,
} from './homeworkTimelineModel';

export interface HomeworkTimelineRowProps {
  item: StudentHomeworkItem;
  studentId: string;
  isMobile: boolean;
  isSelected: boolean;
  onInspect: (item: StudentHomeworkItem, selectedAttemptId?: string) => void;
  onOpenAttemptResult: (item: StudentHomeworkItem, submission: HomeworkSubmission) => void;
}

function formatShortDate(ms: number | undefined): string {
  if (!ms) return '';
  const date = new Date(ms);
  return date.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
}

function formatShortTimeOrDate(dueMs: number, isGradedOrSubmitted: boolean): string {
  if (!dueMs) return '';
  const date = new Date(dueMs);
  if (isGradedOrSubmitted) {
    return date.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
  }
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function renderMaterialIcon(family: string) {
  switch (family) {
    case 'reading':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 6v14M12 6C8 3 5 4 3 5v14c3-2 6-2 9 1 3-3 6-3 9-1V5c-3-2-6-2-9 1z" />
        </svg>
      );
    case 'listening':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 13v-2a8 8 0 0 1 16 0v2M4 12h4v8H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 1-2zm16 0h-4v8h3a2 2 0 0 0 2-2v-4a2 2 0 0 0-1-2z" />
        </svg>
      );
    case 'writing':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m4 20 5-1L20 8l-4-4L5 15zM13 7l4 4" />
        </svg>
      );
    case 'speaking':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 4h6v11H9zM6 11v2a6 6 0 0 0 12 0v-2M12 19v3" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <path d="M9 7h6M9 11h6M9 15h4" />
        </svg>
      );
  }
}

/**
 * Glanceable Homework timeline row (HW-3, HW-5, HW-6, HW-8).
 * - Selecting the row ONLY inspects (never creates a submission or starts a timer).
 * - Graded rows use muted sage surface regardless of score (never color alone).
 * - Multi-attempt items render contiguous split segments INSIDE the right half of the row bar itself:
 *   Desktop (>= 768px): distinct stepped tones of the same sage family + bottom accent underline (Round 16)
 *   Phone (< 768px): single neutral unselected tone with only selected highlighted (Q174a)
 */
export const HomeworkTimelineRow: React.FC<HomeworkTimelineRowProps> = ({
  item,
  studentId,
  isMobile,
  isSelected,
  onInspect,
  onOpenAttemptResult,
}) => {
  const meta = getHomeworkLifecycleMeta(item, studentId);
  const submissions = getItemSubmissions(item);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    submissions[submissions.length - 1]?.id ?? null,
  );

  const family = normalizeMaterialFamily(item);
  const targetContext = getHomeworkTargetLabel(item.homework.target) || 'Assigned work';
  const homeworkTitle = item.homework.title || item.homework.materialTitle || 'Untitled homework';
  const isFinished = meta.isGradedSurface || meta.kind === 'awaiting_grading';

  const rowClasses = [
    'student-hw-row',
    submissions.length > 1 ? 'student-hw-row--versioned' : '',
    meta.isGradedSurface ? 'student-hw-row--graded' : '',
    meta.kind === 'overdue_allowed' ? 'student-hw-row--overdue' : '',
    meta.isClosedGroup ? 'student-hw-row--closed' : '',
    meta.kind === 'awaiting_grading' ? 'student-hw-row--pending' : '',
    isSelected ? 'student-hw-row--selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const timeOrDate = formatShortTimeOrDate(
    isFinished ? (item.latestSubmission?.submittedAt ?? meta.effectiveDueDate) : meta.effectiveDueDate,
    isFinished,
  );

  if (submissions.length > 1) {
    return (
      <article
        className={rowClasses}
        data-testid={`homework-row-${item.homework.id}`}
        data-graded-surface={meta.isGradedSurface ? 'true' : 'false'}
      >
        <button
          type="button"
          className="student-hw-row__version-lead"
          onClick={() => onInspect(item)}
          aria-label={`Inspect ${homeworkTitle}`}
        >
          <span className="student-hw-row__icon">{renderMaterialIcon(family)}</span>
          <span className="student-hw-row__lead-text">
            <span className="student-hw-row__title">{homeworkTitle}</span>
            <span className="student-hw-row__sub">{targetContext}</span>
          </span>
        </button>

        {/* PO-locked contiguous attempt segments inside right half of row bar (HW-5) */}
        <div
          className="student-hw-segments"
          role="group"
          aria-label={`Attempts for ${item.homework.title}`}
          data-testid={`homework-segments-${item.homework.id}`}
          data-segment-mode={isMobile ? 'phone-neutral' : 'desktop-tones'}
          style={
            !isMobile
              ? { gridTemplateColumns: `repeat(${submissions.length}, minmax(0, 1fr))` }
              : undefined
          }
        >
          {submissions.map((submission, index) => {
            const isAttemptSelected = selectedAttemptId === submission.id;
            const outcome = formatPermittedSubmissionOutcome(submission, item.canViewFeedback);
            const attemptNum = submission.attemptNumber || index + 1;
            const dateLabel = formatShortDate(submission.submittedAt ?? submission.startedAt);
            const toneClass = isMobile
              ? 'student-hw-segment--phone'
              : `student-hw-segment--desktop-tone-${Math.min(index, 3)}`;
            const progressiveStyle: React.CSSProperties | undefined =
              !isMobile && submissions.length > 1
                ? {
                    backgroundColor: `hsl(95 22% ${Math.max(76, 95 - Math.round((index / Math.max(1, submissions.length - 1)) * 16))}%)`,
                  }
                : undefined;

            return (
              <button
                key={submission.id}
                type="button"
                aria-pressed={isAttemptSelected}
                className={`student-hw-segment ${toneClass} ${isAttemptSelected ? 'student-hw-segment--selected' : ''} ${submission.status === 'in_progress' ? 'student-hw-segment--progress' : ''}`}
                style={progressiveStyle}
                data-testid={`homework-attempt-segment-${submission.id}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setSelectedAttemptId(submission.id);
                  if (
                    submission.resultId
                    && item.canViewFeedback
                    && (submission.status === 'submitted' || submission.status === 'graded')
                  ) {
                    onOpenAttemptResult(item, submission);
                  } else {
                    onInspect(item, submission.id);
                  }
                }}
              >
                <span className="student-hw-segment__ver">V{attemptNum}</span>
                <strong className="student-hw-segment__outcome">
                  {outcome || (submission.status === 'in_progress' ? 'In progress' : `Attempt ${attemptNum}`)}
                </strong>
                {dateLabel && <span className="student-hw-segment__date">{dateLabel}</span>}
              </button>
            );
          })}
        </div>
      </article>
    );
  }

  return (
    <article
      className={rowClasses}
      data-testid={`homework-row-${item.homework.id}`}
      data-graded-surface={meta.isGradedSurface ? 'true' : 'false'}
    >
      <button
        type="button"
        className="student-hw-row__main"
        onClick={() => onInspect(item)}
        aria-label={`Inspect ${homeworkTitle}`}
      >
        <span className="student-hw-row__icon">{renderMaterialIcon(family)}</span>

        <span className="student-hw-row__lead-text">
          <span className="student-hw-row__title">{homeworkTitle}</span>
          <span className="student-hw-row__sub">{targetContext}</span>
        </span>

        <span className="student-hw-row__end">
          <span className={`student-hw-row__status ${meta.kind === 'overdue_allowed' ? 'student-hw-row__status--late' : ''}`}>
            <span>{meta.badgeLabel}</span>
            {meta.visibleOutcomeLabel && !meta.badgeLabel.toLowerCase().includes(meta.visibleOutcomeLabel.toLowerCase()) && (
              <>
                <span aria-hidden="true"> · </span>
                <span>{meta.visibleOutcomeLabel}</span>
              </>
            )}
          </span>
          {timeOrDate && <time className="student-hw-row__time">{timeOrDate}</time>}
        </span>

        <span className="student-hw-row__chev" aria-hidden="true">›</span>
      </button>
    </article>
  );
};
