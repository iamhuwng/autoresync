import React, { useEffect, useMemo, useState } from 'react';
import { toast } from '../../modern';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import {
  applyImportToListeningV2Document,
  type ListeningV2ImportSummary,
} from '../../../services/listening-v2/import/listeningV2ImportCompiler';
import { buildListeningV2FixPrompt } from '../../../services/listening-v2/import/listeningV2ImportFixPrompt';
import {
  applyExternalJsonToPartCheckpoint,
  buildCheckpointsFromExternalPaste,
  mergeListeningV2CheckpointsToIR,
  type ListeningV2ImportPartCheckpoint,
} from '../../../services/listening-v2/import/listeningV2ImportSession';
import type {
  ListeningV2ImportIRv1,
  ListeningV2ImportIssue,
  ListeningV2ImportTargetIntent,
} from '../../../services/listening-v2/import/listeningV2Import.types';
import { ListeningV2ImportPartStatusList } from './ListeningV2ImportPartStatusList';

export const ImportStatusCards: React.FC<{
  readonly errors: readonly ListeningV2ImportIssue[];
  readonly warnings: readonly ListeningV2ImportIssue[];
  readonly summary: ListeningV2ImportSummary | null;
}> = ({ errors, warnings, summary }) => (
  <>
    {errors.length > 0 && (
      <div role="alert" data-testid="lisv2-import-errors" className="lisv2-import-alert-block lisv2-import-banner-danger">
        <strong className="lisv2-import-alert-title">Validation issues ({errors.length})</strong>
        <ul className="lisv2-import-note-list is-danger">
          {errors.slice(0, 10).map((err, idx) => (
            <li key={`${err.path}-${err.code}-${idx}`}>
              <code>{err.path}</code>: {err.message}
            </li>
          ))}
        </ul>
      </div>
    )}
    {summary && errors.length === 0 && (
      <div data-testid="lisv2-import-preview-summary" className="lisv2-import-alert-block lisv2-import-banner-accent">
        <div className="lisv2-import-summary-line">
          <strong>{summary.partCount} part{summary.partCount === 1 ? '' : 's'}</strong>
          {' · '}
          <strong>{summary.questionCount} question{summary.questionCount === 1 ? '' : 's'}</strong>
          {summary.missingAnswerCount > 0 && <> · {summary.missingAnswerCount} missing key{summary.missingAnswerCount === 1 ? '' : 's'}</>}
          {summary.answerReviewCount > 0 && <> · {summary.answerReviewCount} review{summary.answerReviewCount === 1 ? '' : 's'}</>}
          {summary.noteCount > 0 && <> · {summary.noteCount} note{summary.noteCount === 1 ? '' : 's'}</>}
        </div>
        {warnings.length > 0 && (
          <ul className="lisv2-import-note-list is-warn">
            {warnings.slice(0, 5).map((w, idx) => <li key={`${w.path}-${idx}`}>{w.message}</li>)}
          </ul>
        )}
      </div>
    )}
  </>
);

const ExternalPromptAndJsonSteps: React.FC<{
  readonly promptText: string;
  readonly rawJson: string;
  readonly onCopy: () => void;
  readonly onJsonChange: (v: string) => void;
}> = ({ promptText, rawJson, onCopy, onJsonChange }) => (
  <>
    <div className="lisv2-import-step-bar">
      <span className="lisv2-import-step-label">1. Prompt</span>
      <div className="lisv2-import-inline-actions">
        <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid="lisv2-import-copy-prompt-btn" onClick={onCopy}>
          Copy prompt
        </button>
      </div>
    </div>
    <details className="lisv2-import-disclosure lisv2-import-prompt-disclosure">
      <summary className="lisv2-import-disclosure-summary">View</summary>
      <div className="lisv2-import-disclosure-body">
        <textarea
          readOnly
          rows={6}
          className="lisv2-studio-textarea lisv2-import-textarea lisv2-import-mono"
          aria-label="Generated import prompt"
          value={promptText}
        />
      </div>
    </details>
    <div className="lisv2-import-field">
      <label htmlFor="lisv2-import-json-textarea" className="lisv2-import-step-label">2. Paste JSON</label>
      <textarea
        id="lisv2-import-json-textarea"
        data-testid="lisv2-import-json-input"
        aria-label="Paste Listening V2 import JSON"
        rows={6}
        className="lisv2-studio-textarea lisv2-import-textarea lisv2-import-mono"
        placeholder='{"schema":"lisv2-import-v1","parts":[...]}'
        value={rawJson}
        onChange={(e) => onJsonChange(e.target.value)}
      />
    </div>
  </>
);

function countReplacedTranscripts(
  doc: ListeningV2Document,
  irParts: readonly { partNumber: ListeningV2PartNumber; transcript?: readonly unknown[] }[],
  targetIntent: ListeningV2ImportTargetIntent,
): number {
  let count = 0;
  for (const irPart of irParts) {
    if (!irPart.transcript?.length) continue;
    const slot = targetIntent.mode === 'standalone-part' ? 1 : targetIntent.mode === 'slot' ? targetIntent.targetSlot : irPart.partNumber;
    if ((doc.parts[slot - 1]?.transcript?.length ?? 0) > 0) count += 1;
  }
  return count;
}

export interface ListeningV2ExternalImportTabProps {
  readonly doc: ListeningV2Document;
  readonly targetIntent: ListeningV2ImportTargetIntent;
  readonly promptText: string;
  readonly rawJson: string;
  readonly liveApplyErrors: readonly ListeningV2ImportIssue[];
  readonly confirmTranscriptReplace: boolean;
  readonly modalBusy: boolean;
  readonly applying: boolean;
  readonly onCopy: () => void;
  readonly onJsonChange: (value: string) => void;
  readonly onToggleConfirmTranscript: (checked: boolean) => void;
  readonly onReadyCountChange: (count: number) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onCancel: () => void;
  readonly onApplyIr: (ir: ListeningV2ImportIRv1, source: 'external', extraWarnings: readonly ListeningV2ImportIssue[], isPartial: boolean) => Promise<void>;
}

export const ListeningV2ExternalImportTab: React.FC<ListeningV2ExternalImportTabProps> = ({
  doc, targetIntent, promptText, rawJson, liveApplyErrors, confirmTranscriptReplace,
  modalBusy, applying, onCopy, onJsonChange, onToggleConfirmTranscript, onReadyCountChange, onTrackAction, onCancel, onApplyIr,
}) => {
  const [overrides, setOverrides] = useState<Readonly<Record<string, ListeningV2ImportPartCheckpoint>>>({});
  useEffect(() => { setOverrides({}); }, [rawJson]);

  const session = useMemo(() => (rawJson.trim() ? buildCheckpointsFromExternalPaste(rawJson) : null), [rawJson]);
  const checkpoints = useMemo(
    () => (session ? session.checkpoints.map((cp, idx) => overrides[cp.cardId ?? `external-${idx}-p${cp.partNumber}`] ?? cp) : []),
    [session, overrides],
  );
  const mergedIr = useMemo(
    () => mergeListeningV2CheckpointsToIR(checkpoints, session?.globalNotes),
    [checkpoints, session?.globalNotes],
  );
  const readyCount = checkpoints.filter((c) => c.status === 'ready').length;
  const failedCount = checkpoints.filter((c) => c.status === 'failed').length;
  useEffect(() => { onReadyCountChange(readyCount); }, [readyCount, onReadyCountChange]);

  const preview = useMemo(() => {
    if (!mergedIr) return null;
    const compiled = applyImportToListeningV2Document(doc, mergedIr, targetIntent);
    if (!compiled.ok) return { ok: false as const, errors: compiled.errors, warnings: compiled.warnings, replacedTranscriptParts: 0 };
    const instructionWarnings: ListeningV2ImportIssue[] = compiled.validation.suggestions
      .filter((s) => s.code === 'standalone-instruction-question-range')
      .map((s) => ({ path: '$.parts[0].groups', code: s.code, message: s.message, severity: 'warning' }));
    return { ok: true as const, summary: compiled.summary, warnings: [...(session?.warnings ?? []), ...compiled.warnings, ...instructionWarnings], replacedTranscriptParts: countReplacedTranscripts(doc, mergedIr.parts, targetIntent) };
  }, [mergedIr, doc, targetIntent, session]);

  const rootErrors = session?.rootErrors ?? [];
  const displayedErrors = liveApplyErrors.length > 0 ? liveApplyErrors : rootErrors.length > 0 ? rootErrors : preview && !preview.ok ? preview.errors : [];
  const needsTranscriptConfirm = Boolean(preview?.ok && preview.replacedTranscriptParts > 0);
  const canApply = Boolean(!modalBusy && mergedIr && preview?.ok && rootErrors.length === 0 && (!needsTranscriptConfirm || confirmTranscriptReplace));

  const handleCopyFixPrompt = async (cp: ListeningV2ImportPartCheckpoint) => {
    const prompt = buildListeningV2FixPrompt({ partNumber: cp.partNumber, issues: cp.issues ?? [], expectedQuestions: cp.expectedRange });
    onTrackAction?.('listeningV2StudioImportFixPromptCopy', { partNumber: cp.partNumber, tab: 'external' });
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(prompt);
        toast.success(`Fix prompt for Part ${cp.partNumber} copied.`);
      } else toast.error('Clipboard access is unavailable.');
    } catch { toast.error('Could not copy fix prompt.'); }
  };

  const handleRecoverPartJson = (cardKey: string, partNumber: ListeningV2PartNumber, partJson: string) => {
    const target = checkpoints.find((c, idx) => (c.cardId ?? `external-${idx}-p${c.partNumber}`) === cardKey);
    if (!target) return null;
    const res = applyExternalJsonToPartCheckpoint(target, partJson, undefined, checkpoints);
    if (!res.ok) return res.errors;
    setOverrides((prev) => ({ ...prev, [cardKey]: res.checkpoint }));
    toast.success(`Part ${partNumber} validated and ready.`);
    return null;
  };

  const applyLabel = applying ? 'Applying…' : failedCount > 0 && readyCount > 0 ? `Apply (${readyCount}/${checkpoints.length})` : 'Apply';

  return (
    <div className="lisv2-import-stack">
      <ExternalPromptAndJsonSteps promptText={promptText} rawJson={rawJson} onCopy={onCopy} onJsonChange={onJsonChange} />
      <ImportStatusCards errors={displayedErrors} warnings={preview?.warnings ?? []} summary={preview?.ok ? preview.summary : null} />
      {checkpoints.length > 0 && (
        <ListeningV2ImportPartStatusList
          mode="external" checkpoints={checkpoints} targetIntent={targetIntent} busy={modalBusy}
          onCopyFixPrompt={(cp) => void handleCopyFixPrompt(cp)} onRecoverJson={handleRecoverPartJson}
        />
      )}
      {needsTranscriptConfirm && (
        <label className="lisv2-import-checkbox-row">
          <input type="checkbox" data-testid="lisv2-import-replace-transcript-confirm" checked={confirmTranscriptReplace} onChange={(e) => onToggleConfirmTranscript(e.target.checked)} />
          <span>Replace existing transcript in {preview?.replacedTranscriptParts ?? 0} target Part(s)</span>
        </label>
      )}
      <div className="lisv2-import-footer">
        <button type="button" className="lisv2-studio-btn" onClick={onCancel} disabled={modalBusy}>Cancel</button>
        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-primary"
          data-testid="lisv2-import-apply-btn"
          disabled={!canApply}
          onClick={() => { if (mergedIr) void onApplyIr(mergedIr, 'external', checkpoints.flatMap((c) => c.warnings ?? []), failedCount > 0); }}
        >
          {applyLabel}
        </button>
      </div>
    </div>
  );
};
