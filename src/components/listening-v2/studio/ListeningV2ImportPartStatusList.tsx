import React, { useState } from 'react';
import { IconCheck } from '@tabler/icons-react';
import { toast } from '../../modern';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { buildListeningV2ImportPrompt } from '../../../services/listening-v2/import/listeningV2ImportPrompt';
import { buildListeningV2PartBriefing } from '../../../services/listening-v2/import/listeningV2ImportRecovery';
import type { ListeningV2ImportPartCheckpoint } from '../../../services/listening-v2/import/listeningV2ImportSession';
import type {
  ListeningV2ImportIssue,
  ListeningV2ImportTargetIntent,
} from '../../../services/listening-v2/import/listeningV2Import.types';

const STATUS_LABELS: Record<ListeningV2ImportPartCheckpoint['status'], string> = {
  pending: 'Pending',
  extracting: 'Extracting…',
  retrying: 'Retrying…',
  ready: 'Ready',
  failed: 'Failed',
};

export interface ListeningV2ImportPartStatusListProps {
  readonly checkpoints: readonly ListeningV2ImportPartCheckpoint[];
  readonly targetIntent: ListeningV2ImportTargetIntent;
  readonly busy: boolean;
  readonly mode: 'external' | 'in-app';
  readonly selectedParts?: ReadonlySet<ListeningV2PartNumber>;
  readonly onTogglePart?: (partNumber: ListeningV2PartNumber, checked: boolean) => void;
  readonly onRetryPart?: (partNumber: ListeningV2PartNumber) => void;
  readonly onEditSourceRetry?: (partNumber: ListeningV2PartNumber, editedSourceText: string) => void;
  readonly onCopyFixPrompt?: (cp: ListeningV2ImportPartCheckpoint) => void;
  readonly onRouteExternal?: (cp: ListeningV2ImportPartCheckpoint) => void;
  readonly onRecoverJson: (
    cardKey: string,
    partNumber: ListeningV2PartNumber,
    rawJson: string,
  ) => readonly ListeningV2ImportIssue[] | null;
}

const ExternalRecoveryBox: React.FC<{
  readonly partNumber: ListeningV2PartNumber;
  readonly mode: 'external' | 'in-app';
  readonly showPromptCopy: boolean;
  readonly value: string;
  readonly errors: readonly ListeningV2ImportIssue[];
  readonly onCopyPrompt?: () => void;
  readonly onChange: (val: string) => void;
  readonly onSave: () => void;
}> = ({ partNumber, mode, showPromptCopy, value, errors, onCopyPrompt, onChange, onSave }) => (
  <div className="lisv2-import-recovery-box">
    {showPromptCopy && (
      <div className="lisv2-import-recovery-head">
        <span className="lisv2-import-muted">External AI repair for Part {partNumber}</span>
        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-compact"
          data-testid={`lisv2-part-copy-fix-prompt-${partNumber}`}
          onClick={() => {
            if (onCopyPrompt) {
              onCopyPrompt();
              return;
            }
            const prompt = buildListeningV2ImportPrompt({ profile: 'external', mode: 'single-part', partNumber });
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(prompt).then(() => toast.success(`Part ${partNumber} prompt copied.`));
            }
          }}
        >
          Copy Part {partNumber} fix prompt
        </button>
      </div>
    )}
    <textarea
      data-testid={mode === 'in-app' ? `lisv2-inapp-recovery-json-${partNumber}` : `lisv2-part-paste-json-input-${partNumber}`}
      rows={4}
      className="lisv2-studio-textarea lisv2-import-textarea lisv2-import-mono"
      placeholder={`Paste JSON for Part ${partNumber}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
    {errors.length > 0 && <div role="alert" className="lisv2-import-part-error">{errors[0]?.message}</div>}
    <div className="lisv2-import-inline-actions lisv2-import-justify-end">
      <button
        type="button"
        className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-primary"
        data-testid={mode === 'in-app' ? `lisv2-inapp-recovery-save-${partNumber}` : `lisv2-part-paste-json-save-${partNumber}`}
        onClick={onSave}
      >
        Save Part {partNumber}
      </button>
    </div>
  </div>
);

const ExternalLedgerRow: React.FC<{
  readonly cp: ListeningV2ImportPartCheckpoint;
  readonly readyCount: number;
  readonly totalParts: number;
  readonly busy: boolean;
  readonly isRecovering: boolean;
  readonly recoveryJson: string;
  readonly recoveryErrors: readonly ListeningV2ImportIssue[];
  readonly onCopyFix?: () => void;
  readonly onToggleRecovery: () => void;
  readonly onRecoveryChange: (val: string) => void;
  readonly onSaveRecovery: () => void;
}> = ({
  cp, readyCount, totalParts, busy, isRecovering, recoveryJson, recoveryErrors, onCopyFix, onToggleRecovery, onRecoveryChange, onSaveRecovery,
}) => {
  const reviews = cp.answerReviews ?? [];
  const missingKeys = cp.missingAnswerCount ?? 0;
  const statusText = cp.status === 'ready' && cp.questionCount !== undefined
    ? `Ready · ${cp.questionCount} Q`
    : STATUS_LABELS[cp.status];
  const briefing = cp.status === 'failed'
    ? buildListeningV2PartBriefing(cp, { readyCount, totalParts })
    : null;

  return (
    <div data-testid={`lisv2-external-part-${cp.partNumber}`} className="lisv2-import-part-row">
      <div className="lisv2-import-part-main">
        <div className="lisv2-import-part-left">
          <strong className="lisv2-import-part-name">Part {cp.partNumber}</strong>
          {cp.expectedRange && <span className="lisv2-import-part-range">Q{cp.expectedRange.start}–{cp.expectedRange.end}</span>}
        </div>
        <div className="lisv2-import-part-right">
          <span className="lisv2-import-status" data-status={cp.status}>{statusText}</span>
        </div>
      </div>

      {cp.status === 'ready' && (missingKeys > 0 || reviews.length > 0) && (
        <div className="lisv2-import-part-meta">
          {[missingKeys > 0 ? `${missingKeys} missing key${missingKeys === 1 ? '' : 's'}` : '', reviews.length > 0 ? `${reviews.length} review${reviews.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}
        </div>
      )}
      {cp.status === 'ready' && reviews.length > 0 && (
        <ul data-testid={`lisv2-part-answer-reviews-${cp.partNumber}`} className="lisv2-import-note-list is-warn">
          {reviews.slice(0, 5).map((rev, idx) => <li key={`${rev.code}-${idx}`}>{rev.message}</li>)}
          {reviews.length > 5 && <li>+{reviews.length - 5} more</li>}
        </ul>
      )}
      {cp.notes && cp.notes.length > 0 && (
        <ul data-testid={`lisv2-part-notes-${cp.partNumber}`} className="lisv2-import-note-list">
          {cp.notes.slice(0, 4).map((note, idx) => <li key={idx}>{note}</li>)}
        </ul>
      )}
      {cp.warnings && cp.warnings.length > 0 && (
        <ul className="lisv2-import-note-list is-warn">
          {cp.warnings.slice(0, 3).map((w, idx) => <li key={`${w.code}-${idx}`}>{w.message}</li>)}
        </ul>
      )}

      {cp.status === 'failed' && briefing && (
        <div className="lisv2-import-part-recovery">
          <div role="alert" className="lisv2-import-part-error">{briefing.headline} {briefing.summary}</div>
          <div className="lisv2-import-inline-actions">
            {onCopyFix && (
              <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid={`lisv2-part-copy-fix-prompt-${cp.partNumber}`} disabled={busy} onClick={onCopyFix}>
                Fix prompt
              </button>
            )}
            <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid={`lisv2-part-paste-json-toggle-${cp.partNumber}`} disabled={busy} onClick={onToggleRecovery}>
              Paste JSON
            </button>
          </div>
          {briefing.technicalDetail && (
            <details className="lisv2-import-tech-details">
              <summary className="lisv2-import-tech-summary">Technical details</summary>
              <code className="lisv2-import-tech-code">{briefing.technicalDetail}</code>
            </details>
          )}
        </div>
      )}

      {isRecovering && (
        <ExternalRecoveryBox
          partNumber={cp.partNumber} mode="external" showPromptCopy={false}
          value={recoveryJson} errors={recoveryErrors} onChange={onRecoveryChange} onSave={onSaveRecovery}
        />
      )}
    </div>
  );
};

const InAppPartPillStrip: React.FC<{
  readonly checkpoints: readonly ListeningV2ImportPartCheckpoint[];
  readonly selectedParts?: ReadonlySet<ListeningV2PartNumber>;
  readonly activeAttentionPart: ListeningV2PartNumber | null;
  readonly attentionCount: number;
  readonly busy: boolean;
  readonly onTogglePart?: (partNumber: ListeningV2PartNumber, checked: boolean) => void;
  readonly onFocusAttentionPart: (partNumber: ListeningV2PartNumber) => void;
}> = ({ checkpoints, selectedParts, activeAttentionPart, attentionCount, busy, onTogglePart, onFocusAttentionPart }) => (
  <div data-testid="lisv2-inapp-part-strip" className="lisv2-import-part-strip">
    {checkpoints.map((cp) => {
      const routeExternal = cp.routingHint?.route === 'external-ai' && cp.status !== 'ready';
      const isSelected = Boolean(selectedParts?.has(cp.partNumber));

      if (cp.status === 'ready') {
        return (
          <span key={cp.cardId ?? cp.partNumber} data-testid={`lisv2-inapp-part-${cp.partNumber}`} data-status="ready" className="lisv2-import-part-pill is-ready">
            <IconCheck size={13} stroke={2.4} aria-hidden="true" />
            <span>Part {cp.partNumber} · {cp.questionCount ?? 0} Q</span>
          </span>
        );
      }

      if (cp.status === 'failed' || routeExternal) {
        const isActive = activeAttentionPart === cp.partNumber;
        const label = routeExternal ? `Part ${cp.partNumber} · External AI` : `Part ${cp.partNumber} · Needs fix`;
        if (attentionCount > 1) {
          return (
            <button
              key={cp.cardId ?? cp.partNumber}
              type="button"
              data-testid={`lisv2-inapp-part-${cp.partNumber}`}
              data-status={routeExternal ? 'external' : 'failed'}
              aria-pressed={isActive}
              className={`lisv2-import-part-pill is-clickable ${routeExternal ? 'is-warn' : 'is-danger'} ${isActive ? 'is-focused' : ''}`}
              onClick={() => onFocusAttentionPart(cp.partNumber)}
            >
              <span className={`lisv2-part-dot ${routeExternal ? 'is-warn' : 'is-danger'}`} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        }
        return (
          <span
            key={cp.cardId ?? cp.partNumber}
            data-testid={`lisv2-inapp-part-${cp.partNumber}`}
            data-status={routeExternal ? 'external' : 'failed'}
            className={`lisv2-import-part-pill ${routeExternal ? 'is-warn' : 'is-danger'}`}
          >
            <span className={`lisv2-part-dot ${routeExternal ? 'is-warn' : 'is-danger'}`} aria-hidden="true" />
            <span>{label}</span>
          </span>
        );
      }

      if (cp.status === 'extracting' || cp.status === 'retrying') {
        return (
          <span key={cp.cardId ?? cp.partNumber} data-testid={`lisv2-inapp-part-${cp.partNumber}`} data-status={cp.status} className="lisv2-import-part-pill is-active">
            <span className="lisv2-part-dot is-accent" aria-hidden="true" />
            <span>Part {cp.partNumber}…</span>
          </span>
        );
      }

      return (
        <button
          key={cp.cardId ?? cp.partNumber}
          type="button"
          data-testid={`lisv2-inapp-part-${cp.partNumber}`}
          data-status="pending"
          aria-pressed={isSelected}
          disabled={busy || !onTogglePart}
          className={`lisv2-import-part-pill is-toggle ${isSelected ? 'is-selected' : ''}`}
          onClick={() => onTogglePart?.(cp.partNumber, !isSelected)}
        >
          {isSelected && <IconCheck size={12} stroke={2.4} aria-hidden="true" />}
          <span>Part {cp.partNumber}{cp.expectedRange ? ` · Q${cp.expectedRange.start}–${cp.expectedRange.end}` : ''}</span>
        </button>
      );
    })}
  </div>
);

const InAppEditSourceDrawer: React.FC<{
  readonly partNumber: ListeningV2PartNumber;
  readonly value: string;
  readonly busy: boolean;
  readonly onChange: (val: string) => void;
  readonly onCancel: () => void;
  readonly onSubmit: () => void;
}> = ({ partNumber, value, busy, onChange, onCancel, onSubmit }) => (
  <div className="lisv2-import-recovery-box">
    <textarea
      data-testid={`lisv2-inapp-edit-source-input-${partNumber}`}
      aria-label={`Edit Part ${partNumber} source text`}
      rows={5}
      className="lisv2-studio-textarea lisv2-import-textarea"
      value={value}
      disabled={busy}
      onChange={(e) => onChange(e.target.value)}
    />
    <div className="lisv2-import-inline-actions lisv2-import-justify-end">
      <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" disabled={busy} onClick={onCancel}>
        Cancel
      </button>
      <button
        type="button"
        className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-primary"
        data-testid={`lisv2-inapp-reextract-edited-${partNumber}`}
        disabled={busy || !value.trim()}
        onClick={onSubmit}
      >
        Re-extract Part {partNumber}
      </button>
    </div>
  </div>
);

const InAppRecoveryBriefingCard: React.FC<{
  readonly cp: ListeningV2ImportPartCheckpoint;
  readonly readyCount: number;
  readonly totalParts: number;
  readonly busy: boolean;
  readonly isExternalOpen: boolean;
  readonly recoveryJson: string;
  readonly recoveryErrors: readonly ListeningV2ImportIssue[];
  readonly onRetryPart?: (partNumber: ListeningV2PartNumber) => void;
  readonly onEditSourceRetry?: (partNumber: ListeningV2PartNumber, editedSourceText: string) => void;
  readonly onCopyFixPrompt?: (cp: ListeningV2ImportPartCheckpoint) => void;
  readonly onRouteExternal?: (cp: ListeningV2ImportPartCheckpoint) => void;
  readonly onToggleExternal: () => void;
  readonly onRecoveryChange: (val: string) => void;
  readonly onSaveRecovery: () => void;
}> = ({
  cp, readyCount, totalParts, busy, isExternalOpen, recoveryJson, recoveryErrors,
  onRetryPart, onEditSourceRetry, onCopyFixPrompt, onRouteExternal, onToggleExternal, onRecoveryChange, onSaveRecovery,
}) => {
  const [editingSource, setEditingSource] = useState(false);
  const [editedSourceText, setEditedSourceText] = useState(cp.sourceText);
  const briefing = buildListeningV2PartBriefing(cp, { readyCount, totalParts });
  const budgetText = briefing.retryAllowed
    ? `${briefing.retriesRemaining} of ${briefing.maxRetries} retries left`
    : briefing.retriesUsed >= briefing.maxRetries
      ? `Retry limit reached (${briefing.retriesUsed}/${briefing.maxRetries})`
      : null;

  return (
    <div data-testid={`lisv2-inapp-recovery-card-${cp.partNumber}`} className="lisv2-import-recovery-card">
      <div className="lisv2-import-recovery-card-head">
        <div className="lisv2-import-inline-actions">
          <span className={`lisv2-import-pill ${briefing.category === 'external_visual' ? 'lisv2-import-pill-warn' : 'lisv2-import-pill-danger'}`}>
            Part {cp.partNumber}
          </span>
          {cp.expectedRange && (
            <span className="lisv2-import-part-range">Q{cp.expectedRange.start}–{cp.expectedRange.end}</span>
          )}
        </div>
        {budgetText && (
          <span data-testid={`lisv2-inapp-retry-budget-${cp.partNumber}`} className="lisv2-import-retry-budget">
            {budgetText}
          </span>
        )}
      </div>

      <div className="lisv2-import-recovery-body">
        <p className="lisv2-import-recovery-headline">{briefing.headline}</p>
        <p className="lisv2-import-recovery-summary">{briefing.summary}</p>
        <p className="lisv2-import-recovery-tried">{briefing.triedSummary}</p>
      </div>

      <div className="lisv2-import-inline-actions">
        {briefing.retryAllowed && briefing.nextRetryLabel && onRetryPart && (
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-primary"
            data-testid={`lisv2-inapp-retry-part-${cp.partNumber}`}
            disabled={busy}
            onClick={() => onRetryPart(cp.partNumber)}
          >
            {briefing.nextRetryLabel}
          </button>
        )}
        {briefing.canEditSource && onEditSourceRetry && (
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            data-testid={`lisv2-inapp-edit-source-${cp.partNumber}`}
            aria-expanded={editingSource}
            disabled={busy}
            onClick={() => {
              if (!editingSource) setEditedSourceText(cp.sourceText);
              setEditingSource((prev) => !prev);
            }}
          >
            Edit Part {cp.partNumber} text
          </button>
        )}
        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-compact"
          data-testid={`lisv2-inapp-paste-json-toggle-${cp.partNumber}`}
          aria-expanded={isExternalOpen}
          disabled={busy}
          onClick={() => {
            if (!isExternalOpen) onRouteExternal?.(cp);
            onToggleExternal();
          }}
        >
          Fix with External AI
        </button>
      </div>

      {editingSource && onEditSourceRetry && (
        <InAppEditSourceDrawer
          partNumber={cp.partNumber} value={editedSourceText} busy={busy}
          onChange={setEditedSourceText} onCancel={() => setEditingSource(false)}
          onSubmit={() => { setEditingSource(false); onEditSourceRetry(cp.partNumber, editedSourceText); }}
        />
      )}

      {isExternalOpen && (
        <ExternalRecoveryBox
          partNumber={cp.partNumber} mode="in-app" showPromptCopy
          value={recoveryJson} errors={recoveryErrors}
          onCopyPrompt={briefing.category === 'external_visual' ? undefined : onCopyFixPrompt ? () => onCopyFixPrompt(cp) : undefined}
          onChange={onRecoveryChange} onSave={onSaveRecovery}
        />
      )}

      {briefing.technicalDetail && (
        <details className="lisv2-import-tech-details" data-testid={`lisv2-inapp-technical-details-${cp.partNumber}`}>
          <summary className="lisv2-import-tech-summary">Technical details</summary>
          <code className="lisv2-import-tech-code">{briefing.technicalDetail}</code>
        </details>
      )}
    </div>
  );
};

export const ListeningV2ImportPartStatusList: React.FC<ListeningV2ImportPartStatusListProps> = ({
  checkpoints, busy, mode, selectedParts, onTogglePart, onRetryPart, onEditSourceRetry, onCopyFixPrompt, onRouteExternal, onRecoverJson,
}) => {
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [recoveryJson, setRecoveryJson] = useState('');
  const [recoveryErrors, setRecoveryErrors] = useState<readonly ListeningV2ImportIssue[]>([]);
  const [focusedAttentionPart, setFocusedAttentionPart] = useState<ListeningV2PartNumber | null>(null);

  if (mode === 'external') {
    const extReadyCount = checkpoints.filter((c) => c.status === 'ready').length;
    return (
      <div data-testid="lisv2-external-part-status-list" className="lisv2-import-part-ledger">
        {checkpoints.map((cp, idx) => {
          const cardKey = cp.cardId ?? `external-${idx}-p${cp.partNumber}`;
          return (
            <ExternalLedgerRow
              key={cardKey} cp={cp} readyCount={extReadyCount} totalParts={checkpoints.length} busy={busy} isRecovering={recoveryKey === cardKey}
              recoveryJson={recoveryJson} recoveryErrors={recoveryErrors}
              onCopyFix={onCopyFixPrompt ? () => onCopyFixPrompt(cp) : undefined}
              onToggleRecovery={() => { setRecoveryKey(recoveryKey === cardKey ? null : cardKey); setRecoveryJson(''); setRecoveryErrors([]); }}
              onRecoveryChange={(val) => { setRecoveryJson(val); setRecoveryErrors([]); }}
              onSaveRecovery={() => {
                const errs = onRecoverJson(cardKey, cp.partNumber, recoveryJson);
                if (errs) { setRecoveryErrors(errs); return; }
                setRecoveryKey(null); setRecoveryJson(''); setRecoveryErrors([]);
              }}
            />
          );
        })}
      </div>
    );
  }

  const readyCount = checkpoints.filter((c) => c.status === 'ready').length;
  const attentionParts = checkpoints.filter((c) => c.status === 'failed' || (c.routingHint?.route === 'external-ai' && c.status !== 'ready'));
  const activeAttention = attentionParts.find((c) => c.partNumber === focusedAttentionPart) ?? attentionParts[0] ?? null;
  const activeCardKey = activeAttention ? (activeAttention.cardId ?? `inapp-p${activeAttention.partNumber}`) : null;
  const readyReviews = checkpoints.filter((c) => c.status === 'ready').flatMap((c) => (c.answerReviews ?? []).map((r) => ({ partNumber: c.partNumber, ...r })));

  return (
    <div data-testid="lisv2-inapp-checkpoints" className="lisv2-import-inapp-parts">
      <InAppPartPillStrip
        checkpoints={checkpoints} selectedParts={selectedParts}
        activeAttentionPart={activeAttention?.partNumber ?? null}
        attentionCount={attentionParts.length} busy={busy}
        onTogglePart={onTogglePart} onFocusAttentionPart={setFocusedAttentionPart}
      />

      {activeAttention && activeCardKey && (
        <InAppRecoveryBriefingCard
          key={activeCardKey}
          cp={activeAttention} readyCount={readyCount} totalParts={checkpoints.length} busy={busy}
          isExternalOpen={recoveryKey === activeCardKey}
          recoveryJson={recoveryJson} recoveryErrors={recoveryErrors}
          onRetryPart={onRetryPart} onEditSourceRetry={onEditSourceRetry}
          onCopyFixPrompt={onCopyFixPrompt} onRouteExternal={onRouteExternal}
          onToggleExternal={() => { setRecoveryKey(recoveryKey === activeCardKey ? null : activeCardKey); setRecoveryJson(''); setRecoveryErrors([]); }}
          onRecoveryChange={(val) => { setRecoveryJson(val); setRecoveryErrors([]); }}
          onSaveRecovery={() => {
            const errs = onRecoverJson(activeCardKey, activeAttention.partNumber, recoveryJson);
            if (errs) { setRecoveryErrors(errs); return; }
            setRecoveryKey(null); setRecoveryJson(''); setRecoveryErrors([]);
          }}
        />
      )}

      {readyReviews.length > 0 && (
        <details className="lisv2-import-tech-details" data-testid="lisv2-inapp-review-summary">
          <summary className="lisv2-import-tech-summary">
            {readyReviews.length} answer review note{readyReviews.length === 1 ? '' : 's'}
          </summary>
          <ul className="lisv2-import-note-list is-warn">
            {readyReviews.slice(0, 6).map((rev, idx) => <li key={`${rev.partNumber}-${rev.code}-${idx}`}>Part {rev.partNumber}: {rev.message}</li>)}
            {readyReviews.length > 6 && <li>+{readyReviews.length - 6} more</li>}
          </ul>
        </details>
      )}
    </div>
  );
};
