import React, { useMemo, useRef } from 'react';
import type {
  ListeningV2Document,
  ListeningV2PartNumber,
} from '../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../services/listening-v2/listeningV2Numbering.service';
import type {
  ListeningV2ReviewIssue,
  ListeningV2ValidationReport,
} from '../../../services/listening-v2/listeningV2Validation.service';
import {
  previewRaiseGroupWordLimitRepair,
  previewTrimWordLimitRepair,
} from '../../../services/listening-v2/listeningV2WordLimitRepair';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';

export interface ListeningV2ReviewIssuesPanelProps {
  readonly open: boolean;
  readonly doc: ListeningV2Document;
  readonly report: ListeningV2ValidationReport;
  readonly sessionImportIssues?: readonly ListeningV2ReviewIssue[];
  readonly onDismissSessionImportIssue?: (index: number) => void;
  readonly onClearSessionImportIssues?: () => void;
  readonly onApplyTrimWordLimit?: (taskGroupId: string, interactionId: string) => void;
  readonly onApplyRaiseWordLimit?: (taskGroupId: string) => void;
  readonly onJumpToIssue: (
    partNumber?: ListeningV2PartNumber,
    taskGroupId?: string,
    interactionId?: string,
    issue?: ListeningV2ReviewIssue,
  ) => void;
  readonly onClose: () => void;
}

interface WordLimitRepairActionsProps {
  readonly doc: ListeningV2Document;
  readonly issue: ListeningV2ReviewIssue;
  readonly onApplyTrimWordLimit?: (taskGroupId: string, interactionId: string) => void;
  readonly onApplyRaiseWordLimit?: (taskGroupId: string) => void;
}

const WordLimitRepairActions: React.FC<WordLimitRepairActionsProps> = ({
  doc,
  issue,
  onApplyTrimWordLimit,
  onApplyRaiseWordLimit,
}) => {
  if (issue.code !== 'answer-violates-word-limit' || !issue.taskGroupId) return null;

  const trimPreview =
    issue.interactionId && onApplyTrimWordLimit
      ? previewTrimWordLimitRepair(doc, issue.taskGroupId, issue.interactionId)
      : null;
  const raisePreview = onApplyRaiseWordLimit
    ? previewRaiseGroupWordLimitRepair(doc, issue.taskGroupId)
    : null;

  if (!trimPreview?.canApply && !raisePreview) return null;

  const trimSummary = trimPreview?.canApply
    ? trimPreview.changes.map((c) => `"${c.after}"`).join(', ')
    : '';

  return (
    <div className="lisv2-studio-issue-repairs">
      {trimPreview?.canApply && issue.interactionId && onApplyTrimWordLimit && (
        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-compact"
          data-testid={`lisv2-repair-trim-${issue.interactionId}`}
          onClick={() => onApplyTrimWordLimit(issue.taskGroupId!, issue.interactionId!)}
        >
          Trim to {trimSummary}
        </button>
      )}
      {raisePreview && onApplyRaiseWordLimit && (
        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-compact"
          data-testid={`lisv2-repair-raise-${issue.taskGroupId}`}
          onClick={() => onApplyRaiseWordLimit(issue.taskGroupId!)}
        >
          Raise limit to {raisePreview.nextInstructionText}
        </button>
      )}
    </div>
  );
};

const RAW_TEMPLATE_TOKEN_RE = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;

function formatIssueMessageForTeacher(
  issue: ListeningV2ReviewIssue,
  numberingByInteractionId: Readonly<Record<string, { readonly displayRange: string }>>,
): string {
  if (!issue.message.includes('{{')) return issue.message;
  return issue.message.replace(RAW_TEMPLATE_TOKEN_RE, (_raw, tokenId: string) => {
    const qRange = numberingByInteractionId[tokenId]?.displayRange;
    return qRange ? `Q${qRange} blank` : 'unresolved blank';
  });
}

const IssueSectionList: React.FC<{
  readonly title: string;
  readonly color: string;
  readonly severity: 'blocker' | 'warning' | 'neutral';
  readonly emptyText: string;
  readonly doc: ListeningV2Document;
  readonly numberingByInteractionId: Readonly<Record<string, { readonly displayRange: string }>>;
  readonly issues: readonly ListeningV2ReviewIssue[];
  readonly actionHint: string;
  readonly testId?: string;
  readonly itemTestIdPrefix?: string;
  readonly headerAction?: React.ReactNode;
  readonly onDismissItem?: (index: number) => void;
  readonly onApplyTrimWordLimit?: (taskGroupId: string, interactionId: string) => void;
  readonly onApplyRaiseWordLimit?: (taskGroupId: string) => void;
  readonly onSelect: (issue: ListeningV2ReviewIssue) => void;
}> = ({
  title,
  color,
  severity,
  emptyText,
  doc,
  numberingByInteractionId,
  issues,
  actionHint,
  testId,
  itemTestIdPrefix,
  headerAction,
  onDismissItem,
  onApplyTrimWordLimit,
  onApplyRaiseWordLimit,
  onSelect,
}) => (
  <div className="lisv2-studio-issues-list" data-testid={testId}>
    <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
      <strong style={{ fontSize: '0.875rem', color }}>{title}</strong>
      {headerAction}
    </div>
    {issues.length === 0 ? (
      <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>{emptyText}</p>
    ) : (
      issues.map((issue, idx) => (
        <div
          key={`${severity}-${issue.code}-${issue.interactionId ?? issue.taskGroupId ?? idx}-${idx}`}
          className="lisv2-studio-issue-card"
          data-severity={severity}
        >
          <div className="lisv2-studio-issue-card-row">
            <button
              type="button"
              className="lisv2-studio-issue-jump-btn"
              data-testid={itemTestIdPrefix ? `${itemTestIdPrefix}-${idx}` : undefined}
              onClick={() => onSelect(issue)}
            >
              <strong style={{ fontSize: '0.8125rem' }}>
                {formatIssueMessageForTeacher(issue, numberingByInteractionId)}
              </strong>
              {issue.partNumber && (
                <span style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
                  Part {issue.partNumber} — {actionHint}
                </span>
              )}
            </button>

            {onDismissItem && (
              <button
                type="button"
                className="lisv2-studio-issue-dismiss-btn"
                aria-label="Dismiss note"
                title="Dismiss note"
                data-testid={`lisv2-import-session-dismiss-${idx}`}
                onClick={() => onDismissItem(idx)}
              >
                ×
              </button>
            )}
          </div>

          <WordLimitRepairActions
            doc={doc}
            issue={issue}
            onApplyTrimWordLimit={onApplyTrimWordLimit}
            onApplyRaiseWordLimit={onApplyRaiseWordLimit}
          />
        </div>
      ))
    )}
  </div>
);

export const ListeningV2ReviewIssuesPanel: React.FC<ListeningV2ReviewIssuesPanelProps> = ({
  open,
  doc,
  report,
  sessionImportIssues = [],
  onDismissSessionImportIssue,
  onClearSessionImportIssues,
  onApplyTrimWordLimit,
  onApplyRaiseWordLimit,
  onJumpToIssue,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const numberingByInteractionId = useMemo(
    () => deriveListeningV2Numbers(doc).byInteractionId,
    [doc],
  );
  useFocusTrap({ active: open, containerRef: panelRef, onClose });
  if (!open) return null;

  const handleSelect = (issue: ListeningV2ReviewIssue) => {
    onJumpToIssue(issue.partNumber, issue.taskGroupId, issue.interactionId, issue);
    onClose();
  };

  return (
    <div
      className="lisv2-studio-backdrop lisv2-studio-review-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Review Issues"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-studio-modal lisv2-studio-review-popover"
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

        <IssueSectionList
          title={`Publish Blockers (${report.blockers.length})`}
          color="var(--studio-danger)"
          severity="blocker"
          emptyText="No blockers — this test is ready to publish."
          doc={doc}
          numberingByInteractionId={numberingByInteractionId}
          issues={report.blockers}
          actionHint="Click to jump"
          onApplyTrimWordLimit={onApplyTrimWordLimit}
          onApplyRaiseWordLimit={onApplyRaiseWordLimit}
          onSelect={handleSelect}
        />

        <IssueSectionList
          title={`Suggestions (${report.suggestions.length})`}
          color="var(--studio-warn)"
          severity="warning"
          emptyText="No suggestions."
          doc={doc}
          numberingByInteractionId={numberingByInteractionId}
          issues={report.suggestions}
          actionHint="Click to review"
          onApplyTrimWordLimit={onApplyTrimWordLimit}
          onApplyRaiseWordLimit={onApplyRaiseWordLimit}
          onSelect={handleSelect}
        />

        {sessionImportIssues.length > 0 && (
          <IssueSectionList
            title={`Import Review & AI Notes — Session Only (${sessionImportIssues.length})`}
            color="var(--studio-muted)"
            severity="neutral"
            emptyText=""
            doc={doc}
            numberingByInteractionId={numberingByInteractionId}
            issues={sessionImportIssues}
            actionHint="Click to jump"
            testId="lisv2-studio-import-review-section"
            itemTestIdPrefix="lisv2-import-session-issue"
            onDismissItem={onDismissSessionImportIssue}
            headerAction={
              onClearSessionImportIssues ? (
                <button
                  type="button"
                  className="lisv2-studio-btn lisv2-studio-btn-compact"
                  data-testid="lisv2-import-session-dismiss-all"
                  onClick={onClearSessionImportIssues}
                >
                  Dismiss all notes
                </button>
              ) : undefined
            }
            onSelect={handleSelect}
          />
        )}
      </div>
    </div>
  );
};
