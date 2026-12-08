import { useEffect, useRef, useState } from 'react';
import type { ReadingV2StudioMetadata, ReadingV2Visibility } from './ReadingV2MetadataPanel';
import { ReadingV2TestSettingsPopover } from './ReadingV2TestSettingsPopover';

export interface ReadingV2StudioTopBarProps {
  readonly metadata: ReadingV2StudioMetadata;
  readonly totalQuestions: number;
  readonly isPublishedRevision: boolean;
  readonly publishState:
    | 'idle'
    | 'pending'
    | 'success'
    | 'failure'
    | 'partial-failure'
    | 'permission-denied'
    | 'retry';
  readonly saveState: 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
  readonly saveBlocked: boolean;
  readonly publishBlocked: boolean;
  readonly workflowBusy: boolean;
  readonly blockerCount: number;
  readonly suggestionCount: number;
  readonly importNoteCount: number;
  readonly theme: 'light' | 'dark';
  readonly sidebarCollapsed: boolean;
  readonly onToggleTheme: () => void;
  readonly onExpandSidebar: () => void;
  readonly onBack: () => void;
  readonly onMetadataChange: (metadata: ReadingV2StudioMetadata) => void;
  readonly onOpenReviewIssues: () => void;
  readonly onNextReviewIssue: () => void;
  readonly onSaveDraft: () => void;
  readonly onPreview: () => void;
  readonly onPublish: () => void;
  readonly onSettingsToggle?: (open: boolean) => void;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly lastUndoLabel?: string | null;
  readonly lastRedoLabel?: string | null;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly onOpenImport?: () => void;
}

const visibilityLabel = (visibility: ReadingV2Visibility): string => {
  if (visibility === 'public' || visibility === 'library-eligible') return 'Public';
  if (visibility === 'assigned-only') return 'Assigned only';
  return 'Private';
};

export function ReadingV2StudioTopBar({
  metadata,
  totalQuestions,
  isPublishedRevision,
  publishState,
  saveState,
  saveBlocked,
  publishBlocked,
  workflowBusy,
  blockerCount,
  suggestionCount,
  importNoteCount,
  theme,
  sidebarCollapsed,
  onToggleTheme,
  onExpandSidebar,
  onBack,
  onMetadataChange,
  onOpenReviewIssues,
  onNextReviewIssue,
  onSaveDraft,
  onPreview,
  onPublish,
  onSettingsToggle,
  canUndo = false,
  canRedo = false,
  lastUndoLabel = null,
  lastRedoLabel = null,
  onUndo,
  onRedo,
  onOpenImport,
}: ReadingV2StudioTopBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsWrapRef = useRef<HTMLDivElement | null>(null);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);

  const setSettingsOpenWithTrack = (next: boolean) => {
    setSettingsOpen(next);
    onSettingsToggle?.(next);
  };

  useEffect(() => {
    if (!settingsOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (settingsWrapRef.current && !settingsWrapRef.current.contains(event.target as Node)) {
        setSettingsOpenWithTrack(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setSettingsOpenWithTrack(false);
        settingsBtnRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [settingsOpen]);

  const totalReviewCount = blockerCount + suggestionCount + importNoteCount;
  const lifecycleText = publishState === 'success'
    ? `${visibilityLabel(metadata.visibility)} · Published`
    : isPublishedRevision
      ? `Draft visibility: ${visibilityLabel(metadata.visibility)} · Live version stays active until you republish`
      : `${visibilityLabel(metadata.visibility)} · Draft`;

  const saveLabel = saveState === 'saving'
    ? 'Saving…'
    : saveState === 'conflict'
      ? 'Conflict'
      : saveState === 'error'
        ? 'Save failed'
        : saveState === 'dirty'
          ? 'Unsaved'
          : saveState === 'saved'
            ? 'Saved'
            : 'Draft';

  const publishDisabled = workflowBusy || publishState === 'pending' || publishBlocked || saveBlocked;
  const editingLocked = workflowBusy || publishState === 'pending';

  return (
    <header className="rv2-amb-header" data-testid="rv2-studio-top-bar">
      <div className="rv2-amb-header-left">
        <div className="rv2-amb-leading-nav">
          <button
            type="button"
            className="rv2-soft-btn is-xs is-outlined"
            data-testid="rv2-studio-exit-btn"
            onClick={onBack}
          >
            <span aria-hidden="true">←</span>
            <span>Exit</span>
          </button>
          {sidebarCollapsed ? (
            <button
              type="button"
              className="rv2-soft-btn is-xs is-outlined"
              data-testid="rv2-expand-sidebar-btn"
              aria-label="Show passage sidebar"
              aria-expanded={false}
              aria-controls="rv2-passage-sidebar"
              title="Show passage sidebar"
              onClick={onExpandSidebar}
            >
              ◧
            </button>
          ) : null}
        </div>

        <span className="rv2-amb-sep" aria-hidden="true" />

        <div className="rv2-amb-title-col">
          <input
            type="text"
            className="rv2-amb-doc-title"
            data-testid="rv2-studio-title-input"
            aria-label="Test title"
            placeholder="Untitled IELTS Reading Test"
            value={metadata.title}
            disabled={editingLocked}
            onChange={(event) => onMetadataChange({ ...metadata, title: event.currentTarget.value })}
          />
          <div className="rv2-amb-doc-sub">
            <span data-testid="rv2-studio-question-count">
              {totalQuestions} {totalQuestions === 1 ? 'question' : 'questions'}
            </span>
            <span aria-hidden="true">·</span>
            <span
              data-testid="rv2-studio-lifecycle-subtitle"
              data-tone={publishState === 'success' || isPublishedRevision ? 'published' : undefined}
            >
              {lifecycleText}
            </span>
            <span aria-hidden="true">·</span>
            <span
              data-testid="rv2-studio-save-status"
              data-tone={saveBlocked ? 'error' : undefined}
            >
              {saveLabel}
            </span>
          </div>
        </div>
      </div>

      <div className="rv2-amb-toolbar-actions">
        {onUndo && onRedo ? (
          <div className="rv2-amb-review-group" role="group" aria-label="Undo and redo">
            <button
              type="button"
              className="rv2-soft-btn is-xs is-outlined"
              data-testid="rv2-studio-undo-btn"
              aria-label={lastUndoLabel ? `Undo: ${lastUndoLabel}` : 'Undo'}
              title={lastUndoLabel ? `Undo: ${lastUndoLabel} (Ctrl/Cmd+Z)` : 'Undo (Ctrl/Cmd+Z)'}
              disabled={!canUndo || editingLocked}
              onClick={onUndo}
            >
              ↶
            </button>
            <button
              type="button"
              className="rv2-soft-btn is-xs is-outlined"
              data-testid="rv2-studio-redo-btn"
              aria-label={lastRedoLabel ? `Redo: ${lastRedoLabel}` : 'Redo'}
              title={lastRedoLabel ? `Redo: ${lastRedoLabel} (Ctrl/Cmd+Shift+Z)` : 'Redo (Ctrl/Cmd+Shift+Z)'}
              disabled={!canRedo || editingLocked}
              onClick={onRedo}
            >
              ↷
            </button>
          </div>
        ) : null}

        {onOpenImport ? (
          <button
            type="button"
            className="rv2-soft-btn is-xs is-outlined"
            data-testid="rv2-studio-import-btn"
            disabled={editingLocked}
            onClick={onOpenImport}
          >
            Import
          </button>
        ) : null}

        <div className="rv2-amb-review-group" role="group" aria-label="Review issues">
          <button
            type="button"
            className="rv2-soft-btn is-xs is-outlined"
            data-testid="rv2-studio-review-btn"
            aria-label={
              totalReviewCount > 0
                ? `Review ${totalReviewCount} ${totalReviewCount === 1 ? 'issue' : 'issues'}`
                : 'Review 0 issues'
            }
            onClick={onOpenReviewIssues}
          >
            {totalReviewCount > 0 ? (
              <span
                className={`rv2-status-dot${blockerCount === 0 ? ' is-warn' : ''}`}
                aria-hidden="true"
              />
            ) : null}
            <span>
              {totalReviewCount > 0
                ? `Review ${totalReviewCount} ${totalReviewCount === 1 ? 'issue' : 'issues'}`
                : 'No issues'}
            </span>
            {blockerCount > 0 ? (
              <span className="rv2-amb-issue-count is-danger" data-testid="rv2-review-chip-blockers">
                {blockerCount}
              </span>
            ) : null}
            {suggestionCount > 0 ? (
              <span className="rv2-amb-issue-count is-warn" data-testid="rv2-review-chip-suggestions">
                {suggestionCount}
              </span>
            ) : null}
            {importNoteCount > 0 ? (
              <span className="rv2-amb-issue-count is-note" data-testid="rv2-review-chip-notes">
                {importNoteCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            className="rv2-soft-btn is-xs"
            data-testid="rv2-studio-next-issue-btn"
            disabled={totalReviewCount === 0}
            title={totalReviewCount > 0 ? 'Jump to next issue (J)' : 'No review issues'}
            aria-label="Next issue (J)"
            onClick={onNextReviewIssue}
          >
            (J)
          </button>
        </div>

        <span className="rv2-amb-sep" aria-hidden="true" />

        <button
          type="button"
          className="rv2-soft-btn is-xs is-outlined"
          data-testid="rv2-studio-save-btn"
          disabled={saveState === 'saving' || editingLocked}
          onClick={onSaveDraft}
        >
          {saveState === 'saving' ? 'Saving…' : 'Save Draft'}
        </button>

        <button
          type="button"
          className="rv2-soft-btn is-xs is-outlined"
          data-testid="rv2-studio-preview-btn"
          disabled={editingLocked}
          onClick={onPreview}
        >
          Preview
        </button>

        <button
          type="button"
          className="rv2-soft-btn is-xs is-primary"
          data-testid="rv2-studio-publish-btn"
          disabled={publishDisabled}
          onClick={onPublish}
        >
          {publishState === 'pending' ? 'Publishing…' : 'Publish'}
        </button>

        <div className="rv2-popover-wrap" ref={settingsWrapRef}>
          <button
            ref={settingsBtnRef}
            type="button"
            className="rv2-soft-btn is-xs is-outlined"
            data-testid="rv2-studio-settings-btn"
            aria-label="Test settings"
            aria-expanded={settingsOpen}
            aria-controls={settingsOpen ? 'rv2-studio-settings-popover' : undefined}
            onClick={() => setSettingsOpenWithTrack(!settingsOpen)}
          >
            Settings
          </button>

          {settingsOpen ? (
            <ReadingV2TestSettingsPopover
              metadata={metadata}
              theme={theme}
              editingLocked={editingLocked}
              onToggleTheme={onToggleTheme}
              onMetadataChange={onMetadataChange}
            />
          ) : null}
        </div>
      </div>
    </header>
  );
}
