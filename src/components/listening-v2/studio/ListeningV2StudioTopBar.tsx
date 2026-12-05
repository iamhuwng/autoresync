import React from 'react';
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
  readonly warningBadgeCount: number;
  readonly onBack: () => void;
  readonly onChangeTitle: (value: string) => void;
  readonly onChangeDuration: (minutes: number) => void;
  readonly onBuildFullTestFromPart?: () => void;
  readonly onOpenImport: () => void;
  readonly onSaveDraft: () => void;
  readonly onOpenHistory: () => void;
  readonly onOpenReviewIssues: () => void;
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
  warningBadgeCount,
  onBack,
  onChangeTitle,
  onChangeDuration,
  onBuildFullTestFromPart,
  onOpenImport,
  onSaveDraft,
  onOpenHistory,
  onOpenReviewIssues,
  onOpenPreview,
  onOpenPublish,
}) => (
  <header className="lisv2-studio-topbar">
    <div className="lisv2-studio-topbar-left">
      <button type="button" className="lisv2-studio-btn" onClick={onBack}>
        ← Back to Materials
      </button>
      <input
        type="text"
        className="lisv2-studio-title-input"
        aria-label={scopeMode === 'part' ? 'Listening Part title' : 'Test title'}
        value={title}
        onChange={(e) => onChangeTitle(e.target.value)}
      />
      <span className="lisv2-studio-meta-pill" data-testid="lisv2-studio-question-count">
        {scopeMode === 'part' ? `${totalQuestions} Q` : `${totalQuestions} / 40`}
      </span>
      <label className="lisv2-studio-row" style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
        <span>Min:</span>
        <input
          type="number"
          min={1}
          max={120}
          aria-label="Duration in minutes"
          className="lisv2-studio-input"
          style={{ width: '64px', padding: '0.25rem 0.375rem' }}
          value={durationMinutes}
          onChange={(e) => onChangeDuration(Math.max(1, Number(e.target.value) || 30))}
        />
      </label>
    </div>

    <div className="lisv2-studio-topbar-center">
      <span
        className="lisv2-studio-meta-pill"
        data-tone={publishedVersionNumber ? 'published' : undefined}
        data-testid="lisv2-studio-lifecycle-badge"
      >
        {lifecycleLabel}
      </span>
      <span className="lisv2-studio-meta-pill" data-testid="lisv2-studio-save-status">
        {saveStatus === 'saving'
          ? 'Saving…'
          : saveStatus === 'unsaved'
            ? 'Unsaved changes'
            : saveStatus === 'error'
              ? 'Save failed'
              : 'Saved'}
      </span>
    </div>

    <div className="lisv2-studio-topbar-right">
      {scopeMode === 'part' && onBuildFullTestFromPart && (
        <button type="button" className="lisv2-studio-btn" onClick={onBuildFullTestFromPart}>
          Build Full Test with this Part
        </button>
      )}
      <button type="button" className="lisv2-studio-btn" data-testid="lisv2-studio-import-btn" onClick={onOpenImport}>
        Import
      </button>
      <button type="button" className="lisv2-studio-btn" disabled={saveStatus === 'saving'} onClick={onSaveDraft}>
        Save Draft
      </button>
      <button type="button" className="lisv2-studio-btn" onClick={onOpenHistory}>
        History
      </button>
      <button type="button" className="lisv2-studio-btn" onClick={onOpenReviewIssues}>
        Review Issues
        {blockerCount > 0 && <span className="lisv2-studio-meta-pill" data-tone="danger">{blockerCount}</span>}
        {warningBadgeCount > 0 && <span className="lisv2-studio-meta-pill" data-tone="warn">{warningBadgeCount}</span>}
      </button>
      <button type="button" className="lisv2-studio-btn" onClick={onOpenPreview}>
        Preview
      </button>
      <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" onClick={onOpenPublish}>
        Publish
      </button>
    </div>
  </header>
);
