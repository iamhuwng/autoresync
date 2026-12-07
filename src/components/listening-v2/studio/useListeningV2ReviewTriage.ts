import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern';
import type {
  ListeningV2Document,
  ListeningV2PartNumber,
} from '../../../types/listeningV2.types';
import type {
  ListeningV2ReviewIssue,
  ListeningV2ValidationReport,
} from '../../../services/listening-v2/listeningV2Validation.service';
import {
  getNextListeningV2ReviewIssue,
  orderListeningV2ReviewIssues,
  resolveListeningV2IssueJumpTarget,
  type ListeningV2OrderedReviewIssue,
} from '../../../services/listening-v2/listeningV2IssueRouter';
import {
  applyRaiseGroupWordLimitRepair,
  applyTrimWordLimitRepair,
  previewRaiseGroupWordLimitRepair,
  previewTrimWordLimitRepair,
} from '../../../services/listening-v2/listeningV2WordLimitRepair';
import type { ListeningV2PatchDocumentFn } from './listeningV2Studio.types';

function escapeAttrSelector(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
}

export interface UseListeningV2ReviewTriageOptions {
  readonly latestDocRef: React.MutableRefObject<ListeningV2Document>;
  readonly validation: ListeningV2ValidationReport;
  readonly shortcutBlocked: boolean;
  readonly onSelectPart: (partNumber: ListeningV2PartNumber) => void;
  readonly onExpandGroup: (taskGroupId: string) => void;
  readonly onHighlightGroup: (taskGroupId: string | null) => void;
  readonly onRevealAudio: () => void;
  readonly onPatchDocument: ListeningV2PatchDocumentFn;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

export interface UseListeningV2ReviewTriageResult {
  readonly sessionImportIssues: readonly ListeningV2ReviewIssue[];
  readonly orderedReviewIssues: readonly ListeningV2OrderedReviewIssue[];
  readonly appendSessionImportIssues: (issues: readonly ListeningV2ReviewIssue[]) => void;
  readonly dismissSessionImportIssue: (index: number) => void;
  readonly clearSessionImportIssues: () => void;
  readonly handleJumpToIssue: (
    partNumber?: ListeningV2PartNumber,
    taskGroupId?: string,
    interactionId?: string,
    issue?: ListeningV2ReviewIssue,
  ) => void;
  readonly handleNextReviewIssue: () => void;
  readonly handleApplyTrimWordLimit: (taskGroupId: string, interactionId: string) => void;
  readonly handleApplyRaiseWordLimit: (taskGroupId: string) => void;
}

export function useListeningV2ReviewTriage({
  latestDocRef,
  validation,
  shortcutBlocked,
  onSelectPart,
  onExpandGroup,
  onHighlightGroup,
  onRevealAudio,
  onPatchDocument,
  onTrackAction,
}: UseListeningV2ReviewTriageOptions): UseListeningV2ReviewTriageResult {
  const [sessionImportIssues, setSessionImportIssues] = useState<readonly ListeningV2ReviewIssue[]>([]);
  const lastCursorRef = useRef<{ key: string | null; index: number }>({ key: null, index: -1 });

  const orderedReviewIssues = useMemo(
    () => orderListeningV2ReviewIssues(validation, sessionImportIssues),
    [validation, sessionImportIssues],
  );

  const appendSessionImportIssues = useCallback((issues: readonly ListeningV2ReviewIssue[]) => {
    if (issues.length === 0) return;
    setSessionImportIssues((prev) => [...prev, ...issues]);
  }, []);

  const dismissSessionImportIssue = useCallback((index: number) => {
    setSessionImportIssues((prev) => prev.filter((_, i) => i !== index));
    onTrackAction?.('listeningV2StudioDismissImportNote', { scope: 'single', index });
  }, [onTrackAction]);

  const clearSessionImportIssues = useCallback(() => {
    setSessionImportIssues([]);
    onTrackAction?.('listeningV2StudioDismissImportNote', { scope: 'all' });
  }, [onTrackAction]);

  const jumpToIssueInternal = useCallback(
    (
      partNumber: ListeningV2PartNumber | undefined,
      taskGroupId: string | undefined,
      interactionId: string | undefined,
      issue: ListeningV2ReviewIssue | undefined,
      preferNonEditableFocus: boolean,
    ) => {
      if (issue) {
        const matchedIdx = orderedReviewIssues.findIndex((entry) => entry.issue === issue);
        if (matchedIdx !== -1) {
          lastCursorRef.current = {
            key: orderedReviewIssues[matchedIdx]!.key,
            index: matchedIdx,
          };
        }
      }

      const resolved = issue ? resolveListeningV2IssueJumpTarget(issue, latestDocRef.current) : null;
      const targetPart = resolved ? resolved.partNumber : partNumber;
      const targetGroupId = resolved ? resolved.taskGroupId : taskGroupId;
      const targetInteractionId = resolved ? resolved.interactionId : interactionId;

      if (targetPart) onSelectPart(targetPart);
      if (targetGroupId) {
        onExpandGroup(targetGroupId);
        onHighlightGroup(targetGroupId);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            const safeInteractionId = targetInteractionId ? escapeAttrSelector(targetInteractionId) : null;
            const safeGroupId = escapeAttrSelector(targetGroupId);
            const groupEl = document.querySelector(`[data-task-group-id="${safeGroupId}"]`);
            const interactionEl = safeInteractionId
              ? document.querySelector(`[data-interaction-id="${safeInteractionId}"]`)
              : null;
            const el = interactionEl ?? groupEl;
            if (el && typeof el.scrollIntoView === 'function') {
              el.scrollIntoView({ block: 'center', behavior: 'smooth' });
            }
            if (el instanceof HTMLElement) {
              if (preferNonEditableFocus) {
                const focusTarget = isEditableKeyboardTarget(el)
                  ? ((el.closest('[role="listitem"]') as HTMLElement | null) ??
                      (groupEl instanceof HTMLElement ? groupEl : el))
                  : el;
                if (focusTarget.tabIndex < 0 && !focusTarget.hasAttribute('tabindex')) {
                  focusTarget.setAttribute('tabindex', '-1');
                }
                if (typeof focusTarget.focus === 'function') {
                  focusTarget.focus({ preventScroll: true });
                }
              } else {
                const focusTarget =
                  el.querySelector<HTMLElement>(
                    'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])',
                  ) ?? el;
                if (typeof focusTarget.focus === 'function') {
                  focusTarget.focus({ preventScroll: true });
                }
              }
            }
          });
        }
        return;
      }

      onHighlightGroup(null);
      if (resolved?.tier === 'part') {
        if (resolved.targetKind === 'part-audio') onRevealAudio();
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            const selector =
              resolved.targetKind === 'part-audio'
                ? '[data-testid="lisv2-audio-settings-btn"]'
                : preferNonEditableFocus
                  ? `[data-testid="lisv2-studio-part-tab-${resolved.partNumber ?? 1}"]`
                  : `#lisv2-part-title-${resolved.partNumber ?? 1}, [data-testid="lisv2-studio-part-tab-${resolved.partNumber ?? 1}"]`;
            const target = document.querySelector<HTMLElement>(selector);
            if (target && typeof target.focus === 'function') target.focus();
          });
        }
        return;
      }

      if (resolved?.tier === 'document') {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            const selector = preferNonEditableFocus
              ? '[data-testid="lisv2-studio-next-issue-btn"], .lisv2-amb-header button:not([disabled]), .lisv2-studio-topbar button:not([disabled])'
              : resolved.targetKind === 'document-title'
                ? '[data-testid="lisv2-studio-title-input"], .lisv2-amb-header input[type="text"], .lisv2-studio-topbar input[type="text"]'
                : resolved.targetKind === 'document-duration'
                  ? '[data-testid="lisv2-studio-duration-input"], [data-testid="lisv2-studio-overflow-btn"]'
                  : '.lisv2-amb-header input:not([disabled]), .lisv2-amb-header button:not([disabled]), .lisv2-studio-topbar input:not([disabled]), .lisv2-studio-topbar button:not([disabled])';
            const topBarTarget = document.querySelector<HTMLElement>(selector);
            if (topBarTarget && typeof topBarTarget.focus === 'function') topBarTarget.focus();
          });
        }
      }
    },
    [latestDocRef, onExpandGroup, onHighlightGroup, onRevealAudio, onSelectPart, orderedReviewIssues],
  );

  const handleJumpToIssue = useCallback(
    (
      partNumber?: ListeningV2PartNumber,
      taskGroupId?: string,
      interactionId?: string,
      issue?: ListeningV2ReviewIssue,
    ) => {
      jumpToIssueInternal(partNumber, taskGroupId, interactionId, issue, false);
    },
    [jumpToIssueInternal],
  );

  const handleNextReviewIssue = useCallback(() => {
    const next = getNextListeningV2ReviewIssue(
      orderedReviewIssues,
      lastCursorRef.current.key,
      lastCursorRef.current.index,
    );
    if (!next) return;
    const nextIdx = orderedReviewIssues.findIndex((entry) => entry.key === next.key);
    lastCursorRef.current = { key: next.key, index: nextIdx };
    onTrackAction?.('listeningV2StudioNextReviewIssue', {
      bucket: next.bucket,
      code: next.issue.code,
    });
    jumpToIssueInternal(
      next.issue.partNumber,
      next.issue.taskGroupId,
      next.issue.interactionId,
      next.issue,
      true,
    );
  }, [jumpToIssueInternal, onTrackAction, orderedReviewIssues]);

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (shortcutBlocked || event.defaultPrevented || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.toLowerCase() !== 'j') return;
    if (isEditableKeyboardTarget(event.target)) return;
    if (event.target instanceof Element && event.target.closest('[role="dialog"], dialog[open]')) return;
    if (orderedReviewIssues.length === 0) return;

    event.preventDefault();
    handleNextReviewIssue();
  });

  useEffect(() => {
    const listener = new AbortController();
    document.addEventListener('keydown', handleKeyDown, { signal: listener.signal });
    return () => listener.abort();
  }, []);

  const handleApplyTrimWordLimit = useCallback(
    (taskGroupId: string, interactionId: string) => {
      const preview = previewTrimWordLimitRepair(latestDocRef.current, taskGroupId, interactionId);
      if (!preview || !preview.canApply) return;
      const summary = preview.changes.map((c) => `"${c.after}"`).join(', ');
      const applied = onPatchDocument(
        (current) => applyTrimWordLimitRepair(current, taskGroupId, interactionId),
        { label: `Trimmed answer to ${summary}` },
      );
      if (applied === false) return;
      onTrackAction?.('listeningV2StudioWordLimitRepair', {
        strategy: 'trim',
        taskGroupId,
        interactionId,
      });
      toast.success(`Trimmed answer to ${summary} · Ctrl+Z to undo`);
    },
    [latestDocRef, onPatchDocument, onTrackAction],
  );

  const handleApplyRaiseWordLimit = useCallback(
    (taskGroupId: string) => {
      const preview = previewRaiseGroupWordLimitRepair(latestDocRef.current, taskGroupId);
      if (!preview) return;
      const applied = onPatchDocument(
        (current) => applyRaiseGroupWordLimitRepair(current, taskGroupId),
        { label: `Raised word limit to ${preview.nextInstructionText}` },
      );
      if (applied === false) return;
      onTrackAction?.('listeningV2StudioWordLimitRepair', {
        strategy: 'raise-limit',
        taskGroupId,
        nextRule: preview.nextRule,
      });
      toast.success(`Raised group word limit to ${preview.nextInstructionText} · Ctrl+Z to undo`);
    },
    [latestDocRef, onPatchDocument, onTrackAction],
  );

  return {
    sessionImportIssues,
    orderedReviewIssues,
    appendSessionImportIssues,
    dismissSessionImportIssue,
    clearSessionImportIssues,
    handleJumpToIssue,
    handleNextReviewIssue,
    handleApplyTrimWordLimit,
    handleApplyRaiseWordLimit,
  };
}
