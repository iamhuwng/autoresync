import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useClipboard } from '../../../core/platform/hooks/useClipboard';
import { toast } from '../../modern';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import {
  LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
  LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
  type ListeningV2MultiPartTranscriptPartEntry,
} from '../../../services/listening-v2/import/listeningV2Import.types';
import { allocateListeningV2MultiPartTranscripts } from '../../../services/listening-v2/import/listeningV2ImportCompiler';
import { buildListeningV2TranscriptPrompt } from '../../../services/listening-v2/import/listeningV2ImportPrompt';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';
import {
  inspectTranscriptImportTargets,
  resolveTranscriptImportPlan,
  type TranscriptInputMode,
  type TranscriptScope,
} from './listeningV2TranscriptImportPlan';

export interface ListeningV2TranscriptImportModalProps {
  readonly open: boolean;
  readonly partNumber: ListeningV2PartNumber;
  readonly scopeMode?: 'full-test' | 'part';
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly getCurrentDocument: () => ListeningV2Document;
  readonly onCommitTranscript: (nextDoc: ListeningV2Document) => Promise<boolean>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onClose: () => void;
}

type TranscriptDialogProps = Omit<ListeningV2TranscriptImportModalProps, 'open'>;

function formatPartConflictSummary(conflicts: readonly { partNumber: ListeningV2PartNumber; count: number }[]): string {
  if (conflicts.length === 1) {
    const { partNumber, count } = conflicts[0]!;
    return `Replace existing ${count} transcript segment(s) in Part ${partNumber}`;
  }

  const labels = conflicts.map(({ partNumber, count }) => `Part ${partNumber} (${count})`);
  const last = labels.pop();
  return `Replace existing transcripts in ${labels.join(', ')}${labels.length > 1 ? ',' : ''} and ${last}`;
}

function useTranscriptImport({
  partNumber,
  scopeMode,
  ieltsPartType,
  getCurrentDocument,
  onCommitTranscript,
  onTrackAction,
  onClose,
}: TranscriptDialogProps) {
  const [targetScope, setTargetScope] = useState<TranscriptScope>('single');
  const [inputMode, setInputMode] = useState<TranscriptInputMode>('json');
  const [sources, setSources] = useState({ json: '', plain: '' });
  const [confirmedSignature, setConfirmedSignature] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [, refreshTargets] = useReducer((version: number) => version + 1, 0);
  const { writeText } = useClipboard();

  const doc = getCurrentDocument();
  const canImportAll = scopeMode !== 'part' && doc.parts.length > 1;
  const scope = canImportAll ? targetScope : 'single';
  const displayPartNumber = (scopeMode === 'part' ? ieltsPartType : undefined) ?? partNumber;
  const source = sources[inputMode];
  const plan = useMemo(
    () => resolveTranscriptImportPlan(source, inputMode, scope, canImportAll, partNumber),
    [source, inputMode, scope, canImportAll, partNumber],
  );
  const targets = plan.kind === 'ready' ? inspectTranscriptImportTargets(doc, plan.entries, scope, inputMode, source) : null;
  const signature = targets?.signature;
  const confirmed = signature !== undefined && confirmedSignature === signature;

  useEffect(() => {
    setConfirmedSignature(null);
  }, [signature]);

  const changeScope = (nextScope: TranscriptScope) => {
    if (nextScope === scope) return;
    setTargetScope(nextScope);
    setConfirmedSignature(null);
    onTrackAction?.('listeningV2StudioTranscriptScopeChange', { partNumber, targetScope: nextScope });
  };

  const changeMode = (nextMode: TranscriptInputMode) => {
    if (nextMode === inputMode) return;
    setInputMode(nextMode);
    setConfirmedSignature(null);
    if (nextMode === 'plain') onTrackAction?.('listeningV2StudioTranscriptPlainTextConvert', { partNumber, targetScope: scope });
  };

  const copyPrompt = async () => {
    onTrackAction?.('listeningV2StudioTranscriptCopyPrompt', { partNumber, targetScope: scope });
    const prompt = buildListeningV2TranscriptPrompt(scope === 'all'
      ? { mode: 'all-parts' }
      : { mode: 'single-part', partNumber, displayPartNumber });
    try {
      if (await writeText(prompt)) {
        toast.success(scope === 'all' ? 'All-parts transcript prompt copied to clipboard.' : 'Transcript prompt copied to clipboard.');
        return;
      }
    } catch { /* Report clipboard failures through the shared toast. */ }
    toast.error('Could not copy transcript prompt.');
  };

  const apply = async () => {
    if (applying || plan.kind !== 'ready' || !targets) return;
    const liveDoc = getCurrentDocument();
    const liveTargets = inspectTranscriptImportTargets(liveDoc, plan.entries, scope, inputMode, source);
    if (liveTargets?.signature !== targets.signature || (liveTargets.conflicts.length > 0 && !confirmed)) {
      setConfirmedSignature(null);
      refreshTargets();
      toast.warning(liveTargets?.conflicts.length
        ? 'The transcript targets or contents changed. Review them and confirm replacement before applying.'
        : 'The transcript targets changed. Review the updated import before applying.');
      return;
    }

    const { nextDoc } = allocateListeningV2MultiPartTranscripts(liveDoc, plan.entries);
    setApplying(true);
    try {
      if (!(await onCommitTranscript(nextDoc))) return;
      announceTranscriptImport(plan.entries, { inputMode, partNumber, displayPartNumber, scope, replacedExisting: liveTargets.conflicts.length > 0 }, onTrackAction);
      onClose();
    } finally {
      setApplying(false);
    }
  };

  return {
    applying, apply, canImportAll, changeMode, changeScope, confirmed, copyPrompt, displayPartNumber,
    doc, inputMode, inputRef, plan, scope, source, targets,
    confirm: (checked: boolean) => setConfirmedSignature(checked ? signature ?? null : null),
    changeSource: (value: string) => {
      setConfirmedSignature(null);
      setSources((current) => ({ ...current, [inputMode]: value }));
    },
  };
}

function announceTranscriptImport(
  entries: readonly ListeningV2MultiPartTranscriptPartEntry[],
  options: {
    inputMode: TranscriptInputMode;
    partNumber: ListeningV2PartNumber;
    displayPartNumber: ListeningV2PartNumber;
    scope: TranscriptScope;
    replacedExisting: boolean;
  },
  onTrackAction: TranscriptDialogProps['onTrackAction'],
) {
  const partNumbers = entries.map(({ partNumber }) => partNumber);
  const segmentCount = entries.reduce((sum, entry) => sum + entry.segments.length, 0);
  onTrackAction?.('listeningV2StudioTranscriptImportApply', {
    partNumber: options.partNumber,
    targetScope: options.scope,
    partNumbers,
    segmentCount,
    replacedExisting: options.replacedExisting,
    mode: options.inputMode,
  });
  const destination = entries.length > 1
    ? `across ${entries.length} part(s): Parts ${partNumbers.join(', ')}`
    : `into Part ${options.scope === 'all' ? partNumbers[0] : options.displayPartNumber}`;
  toast.success(`Imported ${segmentCount} transcript segment(s) ${destination}.`);
}

type TranscriptImport = ReturnType<typeof useTranscriptImport>;

function TranscriptImportControls({ state }: { state: TranscriptImport }) {
  return (
    <>
      {state.canImportAll && (
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--studio-muted)' }}>Target scope</span>
          <div role="group" aria-label="Transcript target scope" className="lisv2-soft-seg">
            <button type="button" aria-pressed={state.scope === 'single'} data-testid="lisv2-transcript-scope-single"
              className="lisv2-soft-seg-btn" disabled={state.applying} onClick={() => state.changeScope('single')}>
              Part {state.displayPartNumber} only
            </button>
            <button type="button" aria-pressed={state.scope === 'all'} data-testid="lisv2-transcript-scope-all"
              className="lisv2-soft-seg-btn" disabled={state.applying} onClick={() => state.changeScope('all')}>
              All 4 Parts (1–4)
            </button>
          </div>
        </div>
      )}
      <div role="group" aria-label="Transcript import mode" className="lisv2-studio-row">
        <button type="button" aria-pressed={state.inputMode === 'json'} data-testid="lisv2-transcript-mode-json"
          className={`lisv2-studio-btn ${state.inputMode === 'json' ? 'lisv2-studio-btn-primary' : ''}`}
          disabled={state.applying} onClick={() => state.changeMode('json')}>
          Copy Prompt / Paste JSON
        </button>
        <button type="button" aria-pressed={state.inputMode === 'plain'} data-testid="lisv2-transcript-mode-plain"
          className={`lisv2-studio-btn ${state.inputMode === 'plain' ? 'lisv2-studio-btn-primary' : ''}`}
          disabled={state.applying} onClick={() => state.changeMode('plain')}>
          Plain Script Paste (No AI)
        </button>
      </div>
    </>
  );
}

function TranscriptImportInput({ state }: { state: TranscriptImport }) {
  const isJson = state.inputMode === 'json';
  const isAllParts = state.scope === 'all';
  const schema = isAllParts ? LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA : LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA;
  return (
    <>
      {isJson ? (
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <span style={{ fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
            Copy the prompt into your AI tool, then paste <code>{schema}</code> JSON.
          </span>
          <button type="button" className="lisv2-studio-btn" data-testid="lisv2-transcript-copy-prompt-btn"
            disabled={state.applying} onClick={() => void state.copyPrompt()}>
            {isAllParts ? 'Copy All-Parts Prompt' : 'Copy Transcript Prompt'}
          </button>
        </div>
      ) : (
        <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
          {isAllParts
            ? 'Start each part with a Part 1–4 or Section 1–4 heading. Include timestamps and speaker names where available.'
            : 'Paste dialogue for this Part. Include timestamps and speaker names where available.'}
        </p>
      )}
      <textarea
        key={state.inputMode}
        ref={state.inputRef}
        data-testid={isJson ? 'lisv2-transcript-import-input' : 'lisv2-transcript-plain-input'}
        aria-label={isJson ? 'Paste transcript JSON' : 'Paste plain audioscript'}
        rows={7}
        className="lisv2-studio-textarea"
        style={{ fontFamily: isJson ? 'monospace' : undefined, fontSize: '0.75rem' }}
        value={state.source}
        disabled={state.applying}
        onChange={(event) => state.changeSource(event.target.value)}
      />
    </>
  );
}

function TranscriptImportFeedback({ state }: { state: TranscriptImport }) {
  const { plan, scope, targets, doc } = state;
  if (plan.kind === 'empty') return null;
  if (plan.kind === 'error' || !targets) {
    const messages = plan.kind === 'error' ? plan.messages : ['One or more target Parts are missing from this draft.'];
    const switchTo = plan.kind === 'error' ? plan.switchTo : undefined;
    return (
      <div className="lisv2-studio-subcard" data-testid="lisv2-transcript-import-errors"
        style={{ background: 'var(--studio-danger-bg)', borderColor: 'var(--studio-danger-border)', color: 'var(--studio-danger)' }}>
        <ul role="alert" style={{ margin: 0, paddingInlineStart: '1.1rem', fontSize: '0.8125rem' }}>
          {messages.map((message, index) => <li key={index}>{message}</li>)}
        </ul>
        {switchTo && (
          <button type="button" className="lisv2-studio-btn" onClick={() => {
            state.inputRef.current?.focus({ preventScroll: true });
            state.changeScope(switchTo);
          }}>
            {switchTo === 'all' ? 'Switch to All 4 Parts' : `Switch to Part ${state.displayPartNumber} only`}
          </button>
        )}
      </div>
    );
  }

  const total = plan.entries.reduce((sum, entry) => sum + entry.segments.length, 0);
  const unchanged = doc.parts.filter((part) => !plan.entries.some((entry) => entry.partNumber === part.partNumber));
  return (
    <div data-testid="lisv2-transcript-import-preview" style={{ fontSize: '0.8125rem', color: 'var(--accent-text)' }}>
      <div>
        Ready: <strong>{total}</strong> spoken segment(s) validated
        {scope === 'all' && <> across <strong>{plan.entries.length}</strong> part(s)</>}.
      </div>
      {scope === 'all' && (
        <div className="lisv2-studio-row">
          {plan.entries.map((entry) => <span key={entry.partNumber}>Part {entry.partNumber}: {entry.segments.length}</span>)}
          {unchanged.length > 0 && (
            <span style={{ color: 'var(--studio-muted)' }}>
              Unchanged: {unchanged.map(({ partNumber }) => `Part ${partNumber}`).join(', ')}.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function TranscriptImportDialog(props: TranscriptDialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const state = useTranscriptImport(props);
  const heading = state.scope === 'all' ? 'Import All Parts Transcript (Parts 1–4)' : `Import Part ${state.displayPartNumber} Transcript`;
  const close = () => { if (!state.applying) props.onClose(); };
  useFocusTrap({ active: true, containerRef: panelRef, onClose: close });
  const conflicts = state.targets?.conflicts ?? [];
  const canApply = state.targets && !state.applying && (!conflicts.length || state.confirmed);

  return (
    <div className="lisv2-studio-backdrop" role="dialog" aria-modal="true" aria-label={heading} onClick={close}>
      <div ref={panelRef} className="lisv2-studio-modal" data-testid="lisv2-transcript-import-modal"
        style={{ maxWidth: '600px', width: '92vw' }} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '1.0625rem' }}>{heading}</h2>
          <button type="button" className="lisv2-studio-btn" onClick={close} disabled={state.applying}>Close</button>
        </div>
        <TranscriptImportControls state={state} />
        <TranscriptImportInput state={state} />
        <TranscriptImportFeedback state={state} />
        {conflicts.length > 0 && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.8125rem' }}>
            <input type="checkbox" data-testid="lisv2-transcript-replace-confirm" checked={state.confirmed}
              disabled={state.applying} onChange={(event) => state.confirm(event.target.checked)} />
            {formatPartConflictSummary(state.scope === 'all' ? conflicts
              : conflicts.map(({ count }) => ({ partNumber: state.displayPartNumber, count })))}
          </label>
        )}
        <div className="lisv2-studio-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="lisv2-studio-btn" onClick={close} disabled={state.applying}>Cancel</button>
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" data-testid="lisv2-transcript-apply-btn"
            disabled={!canApply} onClick={() => void state.apply()}>
            {state.applying ? 'Applying…' : 'Apply Transcript'}
          </button>
        </div>
      </div>
    </div>
  );
}

export const ListeningV2TranscriptImportModal: React.FC<ListeningV2TranscriptImportModalProps> = ({ open, ...props }) =>
  open ? <TranscriptImportDialog {...props} /> : null;
