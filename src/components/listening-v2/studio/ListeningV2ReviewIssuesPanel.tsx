import React, { useRef } from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type {
  ListeningV2ReviewIssue,
  ListeningV2ValidationReport,
} from '../../../services/listening-v2/listeningV2Validation.service';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';

export interface ListeningV2ReviewIssuesPanelProps {
  readonly open: boolean;
  readonly report: ListeningV2ValidationReport;
  readonly sessionImportIssues?: readonly ListeningV2ReviewIssue[];
  readonly onClearSessionImportIssues?: () => void;
  readonly onJumpToIssue: (
    partNumber?: ListeningV2PartNumber,
    taskGroupId?: string,
    interactionId?: string,
  ) => void;
  readonly onClose: () => void;
}

const IssueSectionList: React.FC<{
  readonly title: string;
  readonly color: string;
  readonly severity: 'blocker' | 'warning';
  readonly emptyText: string;
  readonly issues: readonly ListeningV2ReviewIssue[];
  readonly actionHint: string;
  readonly testId?: string;
  readonly itemTestIdPrefix?: string;
  readonly headerAction?: React.ReactNode;
  readonly onSelect: (issue: ListeningV2ReviewIssue) => void;
}> = ({ title, color, severity, emptyText, issues, actionHint, testId, itemTestIdPrefix, headerAction, onSelect }) => (
  <div className="lisv2-studio-issues-list" data-testid={testId}>
    <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
      <strong style={{ fontSize: '0.875rem', color }}>{title}</strong>
      {headerAction}
    </div>
    {issues.length === 0 ? (
      <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>{emptyText}</p>
    ) : (
      issues.map((issue, idx) => (
        <button
          key={`${severity}-${idx}`} type="button" className="lisv2-studio-issue-btn"
          data-severity={severity}
          data-testid={itemTestIdPrefix ? `${itemTestIdPrefix}-${idx}` : undefined}
          onClick={() => onSelect(issue)}
        >
          <strong style={{ fontSize: '0.8125rem' }}>{issue.message}</strong>
          {issue.partNumber && (
            <span style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
              Part {issue.partNumber} — {actionHint}
            </span>
          )}
        </button>
      ))
    )}
  </div>
);

export const ListeningV2ReviewIssuesPanel: React.FC<ListeningV2ReviewIssuesPanelProps> = ({
  open, report, sessionImportIssues = [], onClearSessionImportIssues, onJumpToIssue, onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose });
  if (!open) return null;

  const handleSelect = (issue: ListeningV2ReviewIssue) => {
    onJumpToIssue(issue.partNumber, issue.taskGroupId, issue.interactionId);
    onClose();
  };

  return (
    <div className="lisv2-studio-backdrop" role="dialog" aria-modal="true" aria-label="Review Issues" onClick={onClose}>
      <div ref={panelRef} className="lisv2-studio-modal" data-testid="lisv2-studio-review-panel" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '1.125rem' }}>Review Issues</h2>
          <button type="button" className="lisv2-studio-btn" onClick={onClose}>Close</button>
        </div>

        <IssueSectionList
          title={`Publish Blockers (${report.blockers.length})`} color="var(--studio-danger)" severity="blocker"
          emptyText="No blockers — this test is ready to publish." issues={report.blockers} actionHint="Click to jump"
          onSelect={handleSelect}
        />

        {sessionImportIssues.length > 0 && (
          <IssueSectionList
            title={`Import Review & AI Notes — Session Only (${sessionImportIssues.length})`} color="#0369a1" severity="warning"
            emptyText="" issues={sessionImportIssues} actionHint="Click to jump"
            testId="lisv2-studio-import-review-section" itemTestIdPrefix="lisv2-import-session-issue"
            headerAction={onClearSessionImportIssues ? (
              <button type="button" className="lisv2-studio-btn" style={{ fontSize: '0.75rem', padding: '0.15rem 0.5rem' }} onClick={onClearSessionImportIssues}>
                Dismiss notes
              </button>
            ) : undefined}
            onSelect={handleSelect}
          />
        )}

        <IssueSectionList
          title={`Suggestions (${report.suggestions.length})`} color="var(--studio-warn)" severity="warning"
          emptyText="No suggestions." issues={report.suggestions} actionHint="Click to review"
          onSelect={handleSelect}
        />
      </div>
    </div>
  );
};
