import React, { useEffect, useMemo, useState } from 'react';
import { ListeningAudioReplacementNotice } from '../../features/assessment/listening/runtime/ListeningAudioReplacementNotice';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { ListeningV2MatchedRule } from '../../services/listening-v2/listeningV2Grading.service';
import type { ListeningV2ReviewPayload } from '../../services/listening-v2/listeningV2ReviewPayload.service';
import './ListeningV2ReviewContentAdapter.css';

export interface ListeningV2ReviewContentAdapterProps {
  readonly resultId: string;
  readonly testId?: string;
  readonly recordedAt?: number;
  readonly reviewPayload: ListeningV2ReviewPayload;
  readonly scrollToQuestionNumber?: number | null;
  readonly onScrollHandled?: () => void;
}

function rowMatchesQuestionNumber(displayRange: string, targetQuestion: number): boolean {
  const normalized = displayRange.replace(/[–—]/g, '-').trim();
  const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(normalized);
  if (rangeMatch) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    return targetQuestion >= start && targetQuestion <= end;
  }
  const singleMatch = /^(\d+)$/.exec(normalized);
  if (singleMatch) {
    return Number(singleMatch[1]) === targetQuestion;
  }
  return false;
}

const MATCHED_RULE_LABELS: Readonly<Record<ListeningV2MatchedRule, string>> = {
  exact: 'Exact',
  variant: 'Accepted variant',
  'optional-word': 'Optional pattern',
  'number-format': 'Number format',
  partial: 'Partial',
  'word-limit-exceeded': 'Word limit exceeded',
  'duplicate-ignored': 'Duplicate ignored',
  mismatch: 'Incorrect',
  unanswered: 'Unanswered',
};

export const ListeningV2ReviewContentAdapter: React.FC<ListeningV2ReviewContentAdapterProps> = ({
  resultId,
  testId,
  recordedAt,
  reviewPayload,
  scrollToQuestionNumber = null,
  onScrollHandled,
}) => {
  const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);

  const matchedInteractionId = useMemo(() => {
    if (scrollToQuestionNumber == null) return null;
    for (const part of reviewPayload.parts) {
      for (const group of part.groups) {
        for (const row of group.rows) {
          if (rowMatchesQuestionNumber(row.displayRange, scrollToQuestionNumber)) {
            return row.interactionId;
          }
        }
      }
    }
    return null;
  }, [reviewPayload.parts, scrollToQuestionNumber]);

  useEffect(() => {
    if (!matchedInteractionId) return undefined;

    setActiveHighlightId(matchedInteractionId);
    if (typeof document !== 'undefined') {
      const targetEl = document.getElementById(`lisv2-qrow-${matchedInteractionId}`);
      if (targetEl) {
        targetEl.scrollIntoView?.({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
        targetEl.focus?.({ preventScroll: true });
      }
    }

    const timer = setTimeout(() => {
      setActiveHighlightId(null);
      onScrollHandled?.();
    }, 2200);

    return () => clearTimeout(timer);
  }, [matchedInteractionId, onScrollHandled, prefersReducedMotion]);

  return (
    <div className="lisv2-review" data-testid="lisv2-review-adapter" data-result-id={resultId}>
      <div className="lisv2-review-header">
        <div>
          <strong>{reviewPayload.testTitle}</strong>
          <div style={{ fontSize: '0.875rem', color: '#475569' }}>
            Score: <strong>{reviewPayload.totalScore} / {reviewPayload.maxScore}</strong> (
            {reviewPayload.percentage}%)
            {typeof reviewPayload.bandScore === 'number' &&
              ` · Band ${reviewPayload.bandScore.toFixed(1)}`}
          </div>
        </div>
        <ListeningAudioReplacementNotice
          replaced={reviewPayload.audioReplaced === true}
          testId={testId}
          recordedAt={recordedAt}
        />
      </div>

      {reviewPayload.parts.map((part) => (
        <section
          key={part.partId}
          className="lisv2-review-part"
          data-testid={`lisv2-review-part-${part.partNumber}`}
        >
          <div className="lisv2-review-part-header">
            <div>
              <strong>Part {part.partNumber}</strong> — {part.title}
            </div>
            <span className="lisv2-review-part-score">
              {part.earnedScore} / {part.maxScore}
            </span>
          </div>

          {part.audioUrl && (
            <div className="lisv2-review-audio">
              <audio
                controls
                preload="metadata"
                aria-label={`Part ${part.partNumber} review audio`}
                src={part.audioUrl}
              />
            </div>
          )}

          {part.groups.map((group) => (
            <div key={group.taskGroupId} className="lisv2-review-group">
              <div className="lisv2-review-group-meta">
                <strong>Questions {group.displayRange}</strong>
                <span>{group.instructions}</span>
              </div>

              {group.visual && (
                <div className="lisv2-review-visual" data-testid={`lisv2-review-visual-${group.taskGroupId}`}>
                  <img src={group.visual.imageUrl} alt={group.visual.imageAlt} />
                </div>
              )}

              <div className="lisv2-review-table-wrap">
                <table className="lisv2-review-table">
                  <thead>
                    <tr>
                      <th>Q#</th>
                      <th>Item</th>
                      <th>Your Answer</th>
                      <th>Correct Answer</th>
                      <th>Score &amp; Rule</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.rows.map((row) => {
                      const isHighlighted = activeHighlightId === row.interactionId;
                      return (
                      <tr
                        key={row.interactionId}
                        id={`lisv2-qrow-${row.interactionId}`}
                        tabIndex={-1}
                        className={`lisv2-review-row ${isHighlighted ? 'lisv2-review-row--highlighted' : ''}`}
                        data-status={row.status}
                        data-grouped={String(row.isGrouped)}
                        data-highlighted={isHighlighted ? 'true' : undefined}
                        data-testid={`lisv2-review-row-${row.interactionId}`}
                      >
                        <td>
                          <strong>Q{row.displayRange}</strong>
                        </td>
                        <td>{row.promptLabel}</td>
                        <td>{row.studentDisplay || '—'}</td>
                        <td>{row.correctDisplay}</td>
                        <td>
                          <div>
                            <strong>
                              {row.earnedScore} / {row.maxScore}
                            </strong>{' '}
                            <span className="lisv2-review-badge" data-status={row.status}>
                              {MATCHED_RULE_LABELS[row.matchedRule]}
                            </span>
                          </div>
                          {row.matchedPattern && (
                            <span className="lisv2-review-pattern">
                              Matched: {row.matchedPattern}
                            </span>
                          )}
                          {row.wordLimitViolated && (
                            <span className="lisv2-review-note">Word limit exceeded</span>
                          )}
                          {row.duplicateSelectionCount > 0 && (
                            <span className="lisv2-review-note">
                              {row.duplicateSelectionCount} duplicate selection(s) ignored
                            </span>
                          )}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
};
