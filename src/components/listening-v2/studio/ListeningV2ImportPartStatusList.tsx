import React, { useState } from 'react';
import { toast } from '../../modern';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { buildListeningV2ImportPrompt } from '../../../services/listening-v2/import/listeningV2ImportPrompt';
import type { ListeningV2ImportPartCheckpoint } from '../../../services/listening-v2/import/listeningV2ImportSession';
import type {
  ListeningV2ImportIssue,
  ListeningV2ImportTargetIntent,
} from '../../../services/listening-v2/import/listeningV2Import.types';

const PART_NUMBERS: readonly ListeningV2PartNumber[] = [1, 2, 3, 4];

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
  readonly onReassignPart?: (from: ListeningV2PartNumber, to: ListeningV2PartNumber) => void;
  readonly onRetryPart?: (partNumber: ListeningV2PartNumber) => void;
  readonly onCopyFixPrompt?: (cp: ListeningV2ImportPartCheckpoint) => void;
  readonly onRouteExternal?: (cp: ListeningV2ImportPartCheckpoint) => void;
  readonly onRecoverJson: (
    cardKey: string,
    partNumber: ListeningV2PartNumber,
    rawJson: string,
  ) => readonly ListeningV2ImportIssue[] | null;
}

const PartRecoveryBox: React.FC<{
  readonly partNumber: ListeningV2PartNumber;
  readonly mode: 'external' | 'in-app';
  readonly showPromptCopy: boolean;
  readonly value: string;
  readonly errors: readonly ListeningV2ImportIssue[];
  readonly onChange: (val: string) => void;
  readonly onSave: () => void;
}> = ({ partNumber, mode, showPromptCopy, value, errors, onChange, onSave }) => (
  <div className="lisv2-import-recovery-box">
    {showPromptCopy && (
      <div className="lisv2-import-recovery-head">
        <span className="lisv2-import-muted">Part {partNumber} prompt</span>
        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-compact"
          data-testid={`lisv2-part-copy-external-prompt-${partNumber}`}
          onClick={() => {
            const prompt = buildListeningV2ImportPrompt({ profile: 'external', mode: 'single-part', partNumber });
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(prompt).then(() => toast.success(`Part ${partNumber} prompt copied.`));
            }
          }}
        >
          Copy prompt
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

const PartLedgerAnnotations: React.FC<{ readonly cp: ListeningV2ImportPartCheckpoint }> = ({ cp }) => {
  const reviews = cp.answerReviews ?? [];
  const missingKeys = cp.missingAnswerCount ?? 0;
  return (
    <>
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
    </>
  );
};

const PartLedgerRow: React.FC<{
  readonly cp: ListeningV2ImportPartCheckpoint;
  readonly mode: 'external' | 'in-app';
  readonly targetIntent: ListeningV2ImportTargetIntent;
  readonly busy: boolean;
  readonly isSelected: boolean;
  readonly isRecovering: boolean;
  readonly recoveryJson: string;
  readonly recoveryErrors: readonly ListeningV2ImportIssue[];
  readonly onToggle?: (checked: boolean) => void;
  readonly onReassign?: (to: ListeningV2PartNumber) => void;
  readonly onRetry?: () => void;
  readonly onCopyFix?: () => void;
  readonly onOpenInlineExternal?: () => void;
  readonly onToggleRecovery: () => void;
  readonly onRecoveryChange: (val: string) => void;
  readonly onSaveRecovery: () => void;
}> = ({
  cp, mode, targetIntent, busy, isSelected, isRecovering, recoveryJson, recoveryErrors,
  onToggle, onReassign, onRetry, onCopyFix, onOpenInlineExternal, onToggleRecovery, onRecoveryChange, onSaveRecovery,
}) => {
  const routeExternal = cp.routingHint?.route === 'external-ai';
  const showCheckbox = mode === 'in-app' && Boolean(onToggle) && (cp.status === 'pending' || cp.status === 'failed');
  const showRecoveryActions = cp.status === 'failed' || (routeExternal && cp.status !== 'ready');
  const statusText = cp.status === 'ready' && cp.questionCount !== undefined
    ? `Ready · ${cp.questionCount} Q`
    : STATUS_LABELS[cp.status];

  return (
    <div
      data-testid={mode === 'in-app' ? `lisv2-inapp-part-${cp.partNumber}` : `lisv2-external-part-${cp.partNumber}`}
      className="lisv2-import-part-row"
    >
      <div className="lisv2-import-part-main">
        <div className="lisv2-import-part-left">
          {showCheckbox && onToggle ? (
            <label className="lisv2-import-part-check">
              <input
                type="checkbox"
                checked={routeExternal ? false : isSelected}
                disabled={busy || routeExternal}
                onChange={(e) => onToggle(e.target.checked)}
              />
              <span>Part {cp.partNumber}</span>
            </label>
          ) : (
            <strong className="lisv2-import-part-name">Part {cp.partNumber}</strong>
          )}
          {cp.expectedRange && (
            <span className="lisv2-import-part-range">Q{cp.expectedRange.start}–{cp.expectedRange.end}</span>
          )}
          {routeExternal && cp.status !== 'ready' && (
            <span data-testid={`lisv2-part-route-external-badge-${cp.partNumber}`} className="lisv2-import-pill lisv2-import-pill-warn">
              External AI
            </span>
          )}
        </div>

        <div className="lisv2-import-part-right">
          {mode === 'in-app' && targetIntent.mode === 'full-test' && cp.status === 'pending' && onReassign && (
            <select
              aria-label={`Assign Part number for Part ${cp.partNumber}`}
              className="lisv2-studio-select lisv2-import-slot-select"
              value={cp.partNumber}
              disabled={busy}
              onChange={(e) => onReassign(Number(e.target.value) as ListeningV2PartNumber)}
            >
              {PART_NUMBERS.map((n) => <option key={n} value={n}>Part {n}</option>)}
            </select>
          )}
          <span className="lisv2-import-status" data-status={cp.status}>{statusText}</span>
        </div>
      </div>

      <PartLedgerAnnotations cp={cp} />

      {showRecoveryActions && (
        <div className="lisv2-import-part-recovery">
          {cp.status === 'failed' && <div role="alert" className="lisv2-import-part-error">{cp.errorMessage ?? 'Validation failed.'}</div>}
          {routeExternal && cp.routingHint?.reason && (
            <div className="lisv2-import-part-warn">{cp.routingHint.reason}</div>
          )}
          <div className="lisv2-import-inline-actions">
            {cp.status === 'failed' && onRetry && !routeExternal && (
              <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid={`lisv2-inapp-retry-part-${cp.partNumber}`} disabled={busy} onClick={onRetry}>
                Retry
              </button>
            )}
            {cp.status === 'failed' && onCopyFix && (
              <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid={`lisv2-part-copy-fix-prompt-${cp.partNumber}`} disabled={busy} onClick={onCopyFix}>
                Fix prompt
              </button>
            )}
            {routeExternal && onOpenInlineExternal && (
              <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid={`lisv2-part-route-external-btn-${cp.partNumber}`} disabled={busy} onClick={onOpenInlineExternal}>
                External AI
              </button>
            )}
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-compact"
              data-testid={mode === 'in-app' ? `lisv2-inapp-paste-json-toggle-${cp.partNumber}` : `lisv2-part-paste-json-toggle-${cp.partNumber}`}
              disabled={busy}
              onClick={onToggleRecovery}
            >
              Paste JSON
            </button>
          </div>
        </div>
      )}

      {isRecovering && (
        <PartRecoveryBox
          partNumber={cp.partNumber}
          mode={mode}
          showPromptCopy={mode === 'in-app'}
          value={recoveryJson}
          errors={recoveryErrors}
          onChange={onRecoveryChange}
          onSave={onSaveRecovery}
        />
      )}
    </div>
  );
};

export const ListeningV2ImportPartStatusList: React.FC<ListeningV2ImportPartStatusListProps> = ({
  checkpoints, targetIntent, busy, mode, selectedParts, onTogglePart, onReassignPart, onRetryPart, onCopyFixPrompt, onRouteExternal, onRecoverJson,
}) => {
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [recoveryJson, setRecoveryJson] = useState('');
  const [recoveryErrors, setRecoveryErrors] = useState<readonly ListeningV2ImportIssue[]>([]);

  return (
    <div
      data-testid={mode === 'in-app' ? 'lisv2-inapp-checkpoints' : 'lisv2-external-part-status-list'}
      className="lisv2-import-part-ledger"
    >
      {checkpoints.map((cp, idx) => {
        const cardKey = cp.cardId ?? `${mode}-${idx}-p${cp.partNumber}`;
        return (
          <PartLedgerRow
            key={cardKey}
            cp={cp}
            mode={mode}
            targetIntent={targetIntent}
            busy={busy}
            isSelected={Boolean(selectedParts?.has(cp.partNumber))}
            isRecovering={recoveryKey === cardKey}
            recoveryJson={recoveryJson}
            recoveryErrors={recoveryErrors}
            onToggle={onTogglePart ? (checked) => onTogglePart(cp.partNumber, checked) : undefined}
            onReassign={onReassignPart ? (to) => onReassignPart(cp.partNumber, to) : undefined}
            onRetry={onRetryPart ? () => onRetryPart(cp.partNumber) : undefined}
            onCopyFix={onCopyFixPrompt ? () => onCopyFixPrompt(cp) : undefined}
            onOpenInlineExternal={onRouteExternal ? () => {
              onRouteExternal(cp);
              setRecoveryKey(cardKey);
              setRecoveryJson('');
              setRecoveryErrors([]);
            } : undefined}
            onToggleRecovery={() => {
              setRecoveryKey(recoveryKey === cardKey ? null : cardKey);
              setRecoveryJson('');
              setRecoveryErrors([]);
            }}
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
};
