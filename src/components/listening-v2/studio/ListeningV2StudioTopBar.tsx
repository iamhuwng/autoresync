import React, { useEffect, useRef, useState } from 'react';
import type { ListeningV2SaveStatus } from './listeningV2Studio.types';

export interface ListeningV2StudioTopBarProps {
  readonly scopeMode: 'full-test' | 'part';
  readonly title: string;
  readonly durationMinutes: number;
  readonly totalQuestions: number;
  readonly publishedVersionNumber?: number;
  readonly lifecycleLabel: string;
  readonly saveStatus: ListeningV2SaveStatus;
  readonly blockerCount: number;
  readonly suggestionCount: number;
  readonly sessionNoteCount: number;
  readonly theme: 'light' | 'dark';
  readonly sidebarCollapsed: boolean;
  readonly canUndo?: boolean;
  readonly lastUndoLabel?: string | null;
  readonly editingLocked?: boolean;
  readonly previewBtnRef?: React.RefObject<HTMLButtonElement | null>;
  readonly onToggleTheme: () => void;
  readonly onExpandSidebar: () => void;
  readonly onUndo?: () => void;
  readonly onBack: () => void;
  readonly onChangeTitle: (value: string) => void;
  readonly onChangeDuration: (minutes: number) => void;
  readonly onBuildFullTestFromPart?: () => void;
  readonly onOpenImport: () => void;
  readonly onSaveDraft: () => void;
  readonly onOpenHistory: () => void;
  readonly onOpenReviewIssues: () => void;
  readonly onNextReviewIssue: () => void;
  readonly onOpenPreview: () => void;
  readonly onOpenPublish: () => void;
}

export const ListeningV2StudioTopBar: React.FC<ListeningV2StudioTopBarProps> = ({
  scopeMode,
  title,
  durationMinutes,
  totalQuestions,
  publishedVersionNumber,
  lifecycleLabel,
  saveStatus,
  blockerCount,
  suggestionCount,
  sessionNoteCount,
  theme,
  sidebarCollapsed,
  canUndo = false,
  lastUndoLabel = null,
  editingLocked = false,
  previewBtnRef,
  onToggleTheme,
  onExpandSidebar,
  onUndo,
  onBack,
  onChangeTitle,
  onChangeDuration,
  onBuildFullTestFromPart,
  onOpenImport,
  onSaveDraft,
  onOpenHistory,
  onOpenReviewIssues,
  onNextReviewIssue,
  onOpenPreview,
  onOpenPublish,
}) => {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflowWrapRef = useRef<HTMLDivElement | null>(null);
  const overflowBtnRef = useRef<HTMLButtonElement | null>(null);

  const closeOverflow = () => {
    setOverflowOpen(false);
    overflowBtnRef.current?.focus();
  };

  useEffect(() => {
    if (!overflowOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (overflowWrapRef.current && !overflowWrapRef.current.contains(event.target as Node)) {
        setOverflowOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOverflowOpen(false);
        overflowBtnRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [overflowOpen]);

  const totalReviewCount = blockerCount + suggestionCount + sessionNoteCount;
  const showBuildFullTest =
    scopeMode === 'part' && Boolean(publishedVersionNumber) && Boolean(onBuildFullTestFromPart);

  return (
    <header className="lisv2-amb-header">
      <div className="lisv2-amb-header-left">
        <div className="lisv2-amb-leading-nav">
          <button
            type="button"
            className="lisv2-soft-btn is-xs lisv2-amb-back-btn"
            data-testid="lisv2-studio-back-btn"
            title="Back to Teacher Lobby"
            onClick={onBack}
          >
            <span aria-hidden="true">←</span>
            <span>Back to Materials</span>
          </button>
          {sidebarCollapsed && (
            <button
              type="button"
              className="lisv2-soft-btn is-xs"
              aria-label="Show sidebar"
              aria-expanded={false}
              aria-controls="lisv2-audio-transcript-sidebar"
              title="Show audio & transcript sidebar"
              data-testid="lisv2-toggle-sidebar-btn"
              onClick={onExpandSidebar}
            >
              ◧
            </button>
          )}
        </div>

        <span className="lisv2-amb-sep" aria-hidden="true" />

        <div className="lisv2-amb-title-col">
          <input
            type="text"
            className="lisv2-amb-doc-title"
            data-testid="lisv2-studio-title-input"
            aria-label={scopeMode === 'part' ? 'Listening Part title' : 'Test title'}
            value={title}
            disabled={editingLocked}
            onChange={(e) => onChangeTitle(e.target.value)}
          />
          <div className="lisv2-amb-doc-sub">
            <span data-testid="lisv2-studio-question-count">
              {scopeMode === 'part' ? `${totalQuestions} Q` : `${totalQuestions} of 40 questions`}
            </span>
            <span aria-hidden="true">·</span>
            <span
              data-tone={publishedVersionNumber ? 'published' : undefined}
              data-testid="lisv2-studio-lifecycle-badge"
            >
              {lifecycleLabel}
            </span>
            <span aria-hidden="true">·</span>
            {saveStatus === 'error' ? (
              <button
                type="button"
                className="lisv2-amb-sub-retry"
                data-testid="lisv2-studio-save-status"
                disabled={editingLocked}
                onClick={onSaveDraft}
              >
                Save failed · Retry
              </button>
            ) : (
              <span data-testid="lisv2-studio-save-status">
                {saveStatus === 'saving'
                  ? 'Saving…'
                  : saveStatus === 'unsaved'
                    ? 'Unsaved'
                    : 'Saved'}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="lisv2-amb-toolbar-actions">
        <button
          type="button"
          className="lisv2-soft-btn is-xs"
          data-testid="lisv2-studio-theme-toggle"
          aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          aria-pressed={theme === 'dark'}
          title={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          onClick={onToggleTheme}
        >
          {theme === 'light' ? '☾' : '☀'}
        </button>

        {onUndo && (
          <button
            type="button"
            className="lisv2-soft-btn is-xs"
            data-testid="lisv2-studio-undo-btn"
            disabled={!canUndo || editingLocked}
            title={canUndo && lastUndoLabel ? `Undo: ${lastUndoLabel} (Ctrl+Z)` : 'Nothing to undo'}
            aria-label={canUndo && lastUndoLabel ? `Undo: ${lastUndoLabel}` : 'Undo'}
            onClick={onUndo}
          >
            ↶
          </button>
        )}

        <span className="lisv2-amb-sep" aria-hidden="true" />

        <div className="lisv2-amb-review-group" role="group" aria-label="Review issues">
          <button
            type="button"
            className="lisv2-soft-btn is-xs"
            data-testid="lisv2-studio-review-btn"
            aria-label={`Review Issues (${blockerCount} blockers, ${suggestionCount} suggestions, ${sessionNoteCount} notes)`}
            onClick={onOpenReviewIssues}
          >
            {totalReviewCount > 0 && (
              <span
                className={`lisv2-status-dot${blockerCount === 0 ? ' is-warn' : ''}`}
                aria-hidden="true"
              />
            )}
            <span>
              {totalReviewCount > 0
                ? `${totalReviewCount} ${totalReviewCount === 1 ? 'issue' : 'issues'}`
                : 'No issues'}
            </span>
            {blockerCount > 0 && (
              <span className="lisv2-amb-issue-count is-danger" data-testid="lisv2-review-chip-blockers">
                {blockerCount}
              </span>
            )}
            {suggestionCount > 0 && (
              <span className="lisv2-amb-issue-count is-warn" data-testid="lisv2-review-chip-suggestions">
                {suggestionCount}
              </span>
            )}
            {sessionNoteCount > 0 && (
              <span className="lisv2-amb-issue-count is-note" data-testid="lisv2-review-chip-notes">
                {sessionNoteCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="lisv2-soft-btn is-xs lisv2-amb-next-issue-btn"
            data-testid="lisv2-studio-next-issue-btn"
            disabled={totalReviewCount === 0}
            title={totalReviewCount > 0 ? 'Jump to next issue (J)' : 'No review issues'}
            aria-label="Next issue (J)"
            onClick={onNextReviewIssue}
          >
            (J)
          </button>
        </div>

        <button
          ref={previewBtnRef}
          type="button"
          className="lisv2-soft-btn is-xs"
          data-testid="lisv2-studio-preview-btn"
          onClick={onOpenPreview}
        >
          Preview
        </button>

        <button
          type="button"
          className="lisv2-soft-btn is-xs is-primary"
          disabled={editingLocked}
          onClick={onOpenPublish}
        >
          Publish
        </button>

        <div className="lisv2-studio-overflow-wrap" ref={overflowWrapRef}>
          <button
            ref={overflowBtnRef}
            type="button"
            className="lisv2-soft-btn is-xs"
            data-testid="lisv2-studio-overflow-btn"
            aria-label="More studio actions"
            aria-expanded={overflowOpen}
            aria-controls={overflowOpen ? 'lisv2-studio-overflow-actions' : undefined}
            onClick={() => setOverflowOpen((prev) => !prev)}
          >
            ⋯
          </button>

          {overflowOpen && (
            <div
              className="lisv2-studio-overflow-menu"
              id="lisv2-studio-overflow-actions"
              role="group"
              aria-label="Studio actions"
              data-testid="lisv2-studio-overflow-menu"
            >
              <button
                type="button"
                className="lisv2-studio-overflow-item"
                data-testid="lisv2-studio-import-btn"
                disabled={editingLocked}
                onClick={() => {
                  closeOverflow();
                  onOpenImport();
                }}
              >
                Import
              </button>

              <button
                type="button"
                className="lisv2-studio-overflow-item"
                disabled={saveStatus === 'saving' || editingLocked}
                onClick={() => {
                  closeOverflow();
                  onSaveDraft();
                }}
              >
                {saveStatus === 'error' ? 'Save failed · Retry' : 'Save Draft'}
              </button>

              <button
                type="button"
                className="lisv2-studio-overflow-item"
                onClick={() => {
                  closeOverflow();
                  onOpenHistory();
                }}
              >
                Version History
              </button>

              <div className="lisv2-studio-overflow-divider" role="separator" />

              <label className="lisv2-studio-overflow-field">
                <span>Test Duration (Min)</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  data-testid="lisv2-studio-duration-input"
                  aria-label="Duration in minutes"
                  className="lisv2-studio-input"
                  style={{ width: '76px', padding: '0.25rem 0.375rem' }}
                  value={durationMinutes}
                  disabled={editingLocked}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    const clamped = Number.isFinite(parsed)
                      ? Math.max(1, Math.min(120, Math.round(parsed)))
                      : 30;
                    onChangeDuration(clamped);
                  }}
                />
              </label>

              {showBuildFullTest && (
                <>
                  <div className="lisv2-studio-overflow-divider" role="separator" />
                  <button
                    type="button"
                    className="lisv2-studio-overflow-item"
                    data-testid="lisv2-build-full-test-btn"
                    disabled={editingLocked}
                    onClick={() => {
                      closeOverflow();
                      onBuildFullTestFromPart?.();
                    }}
                  >
                    Build Full Test from v{publishedVersionNumber}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
