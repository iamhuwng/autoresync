import React from 'react';
import { ListeningAudioReplacementNotice } from '../../features/assessment/listening/runtime/ListeningAudioReplacementNotice';
import type { ListeningV2MatchedRule } from '../../services/listening-v2/listeningV2Grading.service';
import type { ListeningV2ReviewPayload } from '../../services/listening-v2/listeningV2ReviewPayload.service';
import './ListeningV2ReviewContentAdapter.css';

export interface ListeningV2ReviewContentAdapterProps {
  readonly resultId: string;
  readonly testId?: string;
  readonly recordedAt?: number;
  readonly reviewPayload: ListeningV2ReviewPayload;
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
}) => {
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
                    {group.rows.map((row) => (
                      <tr
                        key={row.interactionId}
                        className="lisv2-review-row"
                        data-status={row.status}
                        data-grouped={String(row.isGrouped)}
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
                    ))}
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
