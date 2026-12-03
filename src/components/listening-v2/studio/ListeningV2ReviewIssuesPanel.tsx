import React, { useRef } from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2ValidationReport } from '../../../services/listening-v2/listeningV2Validation.service';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';

export interface ListeningV2ReviewIssuesPanelProps {
  readonly open: boolean;
  readonly report: ListeningV2ValidationReport;
  readonly onJumpToIssue: (partNumber?: ListeningV2PartNumber, taskGroupId?: string) => void;
  readonly onClose: () => void;
}

export const ListeningV2ReviewIssuesPanel: React.FC<ListeningV2ReviewIssuesPanelProps> = ({
  open,
  report,
  onJumpToIssue,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose });

  if (!open) return null;

  return (
    <div
      className="lisv2-studio-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Review Issues"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-studio-modal"
        data-testid="lisv2-studio-review-panel"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '1.125rem' }}>Review Issues</h2>
          <button type="button" className="lisv2-studio-btn" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="lisv2-studio-issues-list">
          <strong style={{ fontSize: '0.875rem', color: 'var(--studio-danger)' }}>
            Publish Blockers ({report.blockers.length})
          </strong>
          {report.blockers.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
              No blockers — this test is ready to publish.
            </p>
          ) : (
            report.blockers.map((issue, idx) => (
              <button
                key={`b-${idx}`}
                type="button"
                className="lisv2-studio-issue-btn"
                data-severity="blocker"
                onClick={() => {
                  onJumpToIssue(issue.partNumber, issue.taskGroupId);
                  onClose();
                }}
              >
                <strong style={{ fontSize: '0.8125rem' }}>{issue.message}</strong>
                {issue.partNumber && (
                  <span style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
                    Part {issue.partNumber} — Click to jump
                  </span>
                )}
              </button>
            ))
          )}
        </div>

        <div className="lisv2-studio-issues-list">
          <strong style={{ fontSize: '0.875rem', color: 'var(--studio-warn)' }}>
            Suggestions ({report.suggestions.length})
          </strong>
          {report.suggestions.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
              No suggestions.
            </p>
          ) : (
            report.suggestions.map((issue, idx) => (
              <button
                key={`w-${idx}`}
                type="button"
                className="lisv2-studio-issue-btn"
                data-severity="warning"
                onClick={() => {
                  onJumpToIssue(issue.partNumber, issue.taskGroupId);
                  onClose();
                }}
              >
                <strong style={{ fontSize: '0.8125rem' }}>{issue.message}</strong>
                {issue.partNumber && (
                  <span style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
                    Part {issue.partNumber} — Click to review
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
