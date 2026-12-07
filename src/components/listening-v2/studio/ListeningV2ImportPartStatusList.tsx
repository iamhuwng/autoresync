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

const STATUS_META: Record<ListeningV2ImportPartCheckpoint['status'], { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'var(--studio-muted)' },
  extracting: { label: 'Extracting…', color: 'var(--accent-text)' },
  retrying: { label: 'Retrying…', color: 'var(--studio-warn)' },
  ready: { label: 'Ready', color: 'var(--accent-text)' },
  failed: { label: 'Failed', color: 'var(--studio-danger)' },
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
  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
    {showPromptCopy && (
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between', fontSize: '0.75rem' }}>
        <span style={{ color: 'var(--studio-muted)' }}>Copy Part {partNumber} prompt into your External AI, then paste JSON below:</span>
        <button
          type="button" className="lisv2-studio-btn" data-testid={`lisv2-part-copy-external-prompt-${partNumber}`}
          onClick={() => {
            const prompt = buildListeningV2ImportPrompt({ profile: 'external', mode: 'single-part', partNumber });
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(prompt).then(() => toast.success(`Part ${partNumber} External AI prompt copied.`));
            }
          }}
        >
          Copy Part {partNumber} Prompt
        </button>
      </div>
    )}
    <textarea
      data-testid={mode === 'in-app' ? `lisv2-inapp-recovery-json-${partNumber}` : `lisv2-part-paste-json-input-${partNumber}`}
      rows={4} className="lisv2-studio-textarea" style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
      placeholder={`Paste lisv2-import-v1 JSON for Part ${partNumber}`} value={value} onChange={(e) => onChange(e.target.value)}
    />
    {errors.length > 0 && <div role="alert" style={{ fontSize: '0.75rem', color: 'var(--studio-danger)' }}>{errors[0]?.message}</div>}
    <div className="lisv2-studio-row" style={{ justifyContent: 'flex-end' }}>
      <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" data-testid={mode === 'in-app' ? `lisv2-inapp-recovery-save-${partNumber}` : `lisv2-part-paste-json-save-${partNumber}`} onClick={onSave}>
        Validate &amp; Save Part {partNumber}
      </button>
    </div>
  </div>
);

const PartStatusCard: React.FC<{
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
  const meta = STATUS_META[cp.status];
  const routeExternal = cp.routingHint?.route === 'external-ai';
  const reviews = cp.answerReviews ?? [];
  const missingKeys = cp.missingAnswerCount ?? 0;

  return (
    <div data-testid={mode === 'in-app' ? `lisv2-inapp-part-${cp.partNumber}` : `lisv2-external-part-${cp.partNumber}`} className="lisv2-studio-subcard" style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
        <div className="lisv2-studio-row" style={{ gap: '0.4rem' }}>
          {mode === 'in-app' && onToggle ? (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8125rem', fontWeight: 600 }}>
              <input type="checkbox" checked={routeExternal ? false : isSelected} disabled={busy || routeExternal} onChange={(e) => onToggle(e.target.checked)} />
              Part {cp.partNumber}
            </label>
          ) : <strong style={{ fontSize: '0.8125rem' }}>Part {cp.partNumber}</strong>}
          {cp.expectedRange && <span style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>Q{cp.expectedRange.start}–{cp.expectedRange.end}</span>}
          {routeExternal && cp.status !== 'ready' && <span data-testid={`lisv2-part-route-external-badge-${cp.partNumber}`} className="lisv2-studio-meta-pill" data-tone="warn">Use External AI</span>}
        </div>
        <div className="lisv2-studio-row" style={{ gap: '0.4rem' }}>
          {mode === 'in-app' && targetIntent.mode === 'full-test' && cp.status === 'pending' && onReassign && (
            <select aria-label={`Assign Part number for Part ${cp.partNumber}`} className="lisv2-studio-select" value={cp.partNumber} disabled={busy} onChange={(e) => onReassign(Number(e.target.value) as ListeningV2PartNumber)}>
              {PART_NUMBERS.map((n) => <option key={n} value={n}>Part {n}</option>)}
            </select>
          )}
          <span style={{ fontSize: '0.75rem', fontWeight: 600, color: meta.color }}>
            {meta.label}{cp.status === 'ready' && cp.questionCount !== undefined ? ` (${cp.questionCount} Q)` : ''}
          </span>
        </div>
      </div>

      {cp.status === 'ready' && (missingKeys > 0 || reviews.length > 0) && (
        <div style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
          {[missingKeys > 0 ? `Missing keys: ${missingKeys}` : '', reviews.length > 0 ? `Answer review items: ${reviews.length}` : ''].filter(Boolean).join(' · ')}
        </div>
      )}

      {cp.status === 'ready' && reviews.length > 0 && (
        <ul data-testid={`lisv2-part-answer-reviews-${cp.partNumber}`} style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.75rem', color: 'var(--studio-warn)' }}>
          {reviews.slice(0, 5).map((rev, idx) => <li key={`${rev.code}-${idx}`}>{rev.message}</li>)}
          {reviews.length > 5 && <li>+{reviews.length - 5} more answer review item(s)</li>}
        </ul>
      )}

      {routeExternal && cp.status !== 'ready' && cp.routingHint && (
        <div style={{ fontSize: '0.75rem', color: 'var(--studio-warn)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <span>{cp.routingHint.reason}</span>
          {onOpenInlineExternal && <button type="button" className="lisv2-studio-btn" data-testid={`lisv2-part-route-external-btn-${cp.partNumber}`} disabled={busy} onClick={onOpenInlineExternal}>Open External AI</button>}
        </div>
      )}

      {cp.notes && cp.notes.length > 0 && (
        <ul data-testid={`lisv2-part-notes-${cp.partNumber}`} style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
          {cp.notes.slice(0, 4).map((note, idx) => <li key={idx}>AI note: {note}</li>)}
        </ul>
      )}

      {cp.warnings && cp.warnings.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.75rem', color: 'var(--studio-warn)' }}>
          {cp.warnings.slice(0, 3).map((w, idx) => <li key={`${w.code}-${idx}`}>{w.message}</li>)}
        </ul>
      )}

      {(cp.status === 'failed' || (mode === 'in-app' && cp.status === 'pending')) && (
        <div style={{ fontSize: '0.75rem', color: cp.status === 'failed' ? 'var(--studio-danger)' : 'var(--studio-muted)' }}>
          {cp.status === 'failed' && <div role="alert">{cp.errorMessage ?? 'Validation failed.'}</div>}
          <div className="lisv2-studio-row" style={{ marginTop: '0.35rem', gap: '0.4rem', flexWrap: 'wrap' }}>
            {cp.status === 'failed' && onRetry && !routeExternal && <button type="button" className="lisv2-studio-btn" data-testid={`lisv2-inapp-retry-part-${cp.partNumber}`} disabled={busy} onClick={onRetry}>Retry Part {cp.partNumber}</button>}
            {cp.status === 'failed' && onCopyFix && <button type="button" className="lisv2-studio-btn" data-testid={`lisv2-part-copy-fix-prompt-${cp.partNumber}`} disabled={busy} onClick={onCopyFix}>Copy fix prompt</button>}
            <button type="button" className="lisv2-studio-btn" data-testid={mode === 'in-app' ? `lisv2-inapp-paste-json-toggle-${cp.partNumber}` : `lisv2-part-paste-json-toggle-${cp.partNumber}`} disabled={busy} onClick={onToggleRecovery}>
              Paste JSON for this Part
            </button>
          </div>
        </div>
      )}

      {isRecovering && (
        <PartRecoveryBox partNumber={cp.partNumber} mode={mode} showPromptCopy={mode === 'in-app'} value={recoveryJson} errors={recoveryErrors} onChange={onRecoveryChange} onSave={onSaveRecovery} />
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
    <div data-testid={mode === 'in-app' ? 'lisv2-inapp-checkpoints' : 'lisv2-external-part-status-list'} style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
      <strong style={{ fontSize: '0.8125rem' }}>{mode === 'in-app' ? 'Part Checkpoints' : 'Parsed Parts'}</strong>
      {checkpoints.map((cp, idx) => {
        const cardKey = cp.cardId ?? `${mode}-${idx}-p${cp.partNumber}`;
        return (
          <PartStatusCard
            key={cardKey} cp={cp} mode={mode} targetIntent={targetIntent} busy={busy}
            isSelected={Boolean(selectedParts?.has(cp.partNumber))} isRecovering={recoveryKey === cardKey}
            recoveryJson={recoveryJson} recoveryErrors={recoveryErrors}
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
};
