import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2ReviewIssue } from '../../../services/listening-v2/listeningV2Validation.service';
import {
  applyImportToListeningV2Document,
  type ListeningV2ImportSummary,
} from '../../../services/listening-v2/import/listeningV2ImportCompiler';
import {
  buildListeningV2ImportPrompt,
  LISTENING_V2_IMPORT_PROMPT_VERSION,
} from '../../../services/listening-v2/import/listeningV2ImportPrompt';
import type {
  ListeningV2ImportIRv1,
  ListeningV2ImportIssue,
  ListeningV2ImportTargetIntent,
} from '../../../services/listening-v2/import/listeningV2Import.types';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';
import { ImportStatusCards, ListeningV2ExternalImportTab } from './ListeningV2ExternalImportTab';
import { ListeningV2InAppImportTab } from './ListeningV2InAppImportTab';

export interface ListeningV2ImportModalProps {
  readonly open: boolean;
  readonly scopeMode: 'full-test' | 'part';
  readonly activePartNumber: ListeningV2PartNumber;
  readonly initialTab?: 'external' | 'in-app';
  readonly initialTargetSlot?: ListeningV2PartNumber;
  readonly doc: ListeningV2Document;
  readonly getCurrentDocument: () => ListeningV2Document;
  readonly onCommitImport: (nextDoc: ListeningV2Document, summary: ListeningV2ImportSummary, sessionReportIssues: readonly ListeningV2ReviewIssue[]) => Promise<boolean>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onClose: () => void;
}

const PART_NUMBERS: readonly ListeningV2PartNumber[] = [1, 2, 3, 4];

const ImportTargetFieldset: React.FC<{
  readonly scopeMode: 'full-test' | 'part';
  readonly doc: ListeningV2Document;
  readonly targetMode: 'full-test' | 'slot';
  readonly targetSlot: ListeningV2PartNumber;
  readonly onChangeMode: (mode: 'full-test' | 'slot') => void;
  readonly onChangeSlot: (slot: ListeningV2PartNumber) => void;
}> = ({ scopeMode, doc, targetMode, targetSlot, onChangeMode, onChangeSlot }) => (
  <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
    <legend style={{ fontWeight: 600, fontSize: '0.8125rem', marginBottom: '0.35rem' }}>Import Target</legend>
    {scopeMode === 'part' ? (
      <div style={{ fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
        Standalone Listening Part (Part 1 slot {doc.parts[0].taskGroupIds.length === 0 && !doc.parts[0].libraryPin ? '— empty' : '— already populated'})
      </div>
    ) : (
      <div className="lisv2-studio-row" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8125rem' }}>
          <input type="radio" name="lisv2-import-target" checked={targetMode === 'full-test'} onChange={() => onChangeMode('full-test')} />
          Full Test (Parts 1–4)
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8125rem' }}>
          <input type="radio" name="lisv2-import-target" checked={targetMode === 'slot'} onChange={() => onChangeMode('slot')} />
          Single Empty Part
        </label>
        {targetMode === 'slot' && (
          <select aria-label="Target Part slot" className="lisv2-studio-select" value={targetSlot} onChange={(e) => onChangeSlot(Number(e.target.value) as ListeningV2PartNumber)}>
            {PART_NUMBERS.map((slot) => {
              const part = doc.parts[slot - 1];
              const status = part?.libraryPin ? 'pinned' : part && part.taskGroupIds.length > 0 ? 'populated' : 'empty';
              return <option key={slot} value={slot}>Part {slot} ({status})</option>;
            })}
          </select>
        )}
      </div>
    )}
  </fieldset>
);

const ImportModalHeaderAndTabs: React.FC<{
  readonly activeTab: 'external' | 'in-app';
  readonly modalBusy: boolean;
  readonly confirmingClose: boolean;
  readonly readyUnappliedCount: number;
  readonly onSafeClose: () => void;
  readonly onKeepEditing: () => void;
  readonly onDiscardAndClose: () => void;
  readonly onSelectTab: (tab: 'external' | 'in-app') => void;
}> = ({ activeTab, modalBusy, confirmingClose, readyUnappliedCount, onSafeClose, onKeepEditing, onDiscardAndClose, onSelectTab }) => (
  <>
    <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
      <h2 style={{ margin: 0, fontSize: '1.125rem' }}>Import Listening Content</h2>
      <button type="button" className="lisv2-studio-btn" onClick={onSafeClose} disabled={modalBusy}>Close</button>
    </div>
    {confirmingClose && (
      <div role="alert" data-testid="lisv2-import-close-confirm" className="lisv2-studio-subcard" style={{ background: 'var(--studio-warn-bg)', borderColor: 'var(--studio-warn-border)', color: 'var(--studio-warn)', fontSize: '0.8125rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <span>You have {readyUnappliedCount} ready Part(s) not yet applied to Studio. Close and discard?</span>
        <div className="lisv2-studio-row" style={{ gap: '0.4rem' }}>
          <button type="button" className="lisv2-studio-btn" onClick={onKeepEditing}>Keep editing</button>
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-danger" data-testid="lisv2-import-discard-close-btn" onClick={onDiscardAndClose}>Discard &amp; Close</button>
        </div>
      </div>
    )}
    <div role="tablist" aria-label="Import workflow mode" className="lisv2-studio-row" style={{ gap: '0.4rem' }}>
      <button type="button" role="tab" aria-selected={activeTab === 'external'} data-testid="lisv2-import-tab-external" className={`lisv2-studio-btn ${activeTab === 'external' ? 'lisv2-studio-btn-primary' : ''}`} disabled={modalBusy} onClick={() => onSelectTab('external')}>
        External AI (Copy Prompt / Paste JSON)
      </button>
      <button type="button" role="tab" aria-selected={activeTab === 'in-app'} data-testid="lisv2-import-tab-inapp" className={`lisv2-studio-btn ${activeTab === 'in-app' ? 'lisv2-studio-btn-primary' : ''}`} disabled={modalBusy} onClick={() => onSelectTab('in-app')}>
        In-App Text Import (Workers AI)
      </button>
    </div>
  </>
);

function pickInitialTarget(scopeMode: 'full-test' | 'part', activePartNumber: ListeningV2PartNumber, doc: ListeningV2Document, presetSlot?: ListeningV2PartNumber) {
  if (scopeMode === 'part') return { mode: 'slot' as const, slot: 1 as ListeningV2PartNumber };
  if (presetSlot) return { mode: 'slot' as const, slot: presetSlot };
  if (doc.parts.every((p) => p.taskGroupIds.length === 0 && !p.libraryPin)) return { mode: 'full-test' as const, slot: activePartNumber };
  const active = doc.parts[activePartNumber - 1];
  const firstEmpty = doc.parts.find((p) => p.taskGroupIds.length === 0 && !p.libraryPin);
  return { mode: 'slot' as const, slot: active && active.taskGroupIds.length === 0 && !active.libraryPin ? activePartNumber : (firstEmpty?.partNumber ?? activePartNumber) };
}

function countReplacedTranscriptParts(doc: ListeningV2Document, irParts: readonly { partNumber: ListeningV2PartNumber; transcript?: readonly unknown[] }[], targetIntent: ListeningV2ImportTargetIntent): number {
  let count = 0;
  for (const irPart of irParts) {
    if (!irPart.transcript?.length) continue;
    const slot = targetIntent.mode === 'standalone-part' ? 1 : targetIntent.mode === 'slot' ? targetIntent.targetSlot : irPart.partNumber;
    if ((doc.parts[slot - 1]?.transcript?.length ?? 0) > 0) count += 1;
  }
  return count;
}

async function copyPromptToClipboard(promptText: string) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(promptText);
      toast.success('Import prompt copied to clipboard.');
    } else toast.error('Clipboard access is unavailable. Expand "View prompt text" to copy manually.');
  } catch { toast.error('Could not copy prompt to clipboard.'); }
}

export const ListeningV2ImportModal: React.FC<ListeningV2ImportModalProps> = ({
  open, scopeMode, activePartNumber, initialTab, initialTargetSlot, doc, getCurrentDocument, onCommitImport, onTrackAction, onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [activeTab, setActiveTab] = useState<'external' | 'in-app'>('external');
  const [targetMode, setTargetMode] = useState<'full-test' | 'slot'>('full-test');
  const [targetSlot, setTargetSlot] = useState<ListeningV2PartNumber>(activePartNumber);
  const [rawJson, setRawJson] = useState('');
  const [applying, setApplying] = useState(false);
  const [inAppBusy, setInAppBusy] = useState(false);
  const [externalReadyCount, setExternalReadyCount] = useState(0);
  const [inAppReadyCount, setInAppReadyCount] = useState(0);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [confirmedTranscriptKey, setConfirmedTranscriptKey] = useState<string | null>(null);
  const [liveApplyErrors, setLiveApplyErrors] = useState<readonly ListeningV2ImportIssue[]>([]);

  const modalBusy = applying || inAppBusy;
  const readyUnappliedCount = externalReadyCount + inAppReadyCount;
  const handleSafeClose = () => {
    if (modalBusy) return;
    if (readyUnappliedCount > 0) {
      setConfirmingClose(true);
      return;
    }
    setConfirmingClose(false);
    onClose();
  };
  useFocusTrap({ active: open, containerRef: panelRef, onClose: handleSafeClose });

  useEffect(() => {
    if (!open) return;
    const init = pickInitialTarget(scopeMode, activePartNumber, getCurrentDocument(), initialTargetSlot);
    setActiveTab(initialTab ?? 'external'); setTargetMode(init.mode); setTargetSlot(init.slot);
    setRawJson(''); setInAppBusy(false); setExternalReadyCount(0); setInAppReadyCount(0);
    setConfirmingClose(false); setConfirmedTranscriptKey(null); setLiveApplyErrors([]);
  }, [open, scopeMode, activePartNumber, initialTab, initialTargetSlot]);

  const targetIntent: ListeningV2ImportTargetIntent = useMemo(
    () => (scopeMode === 'part' ? { mode: 'standalone-part' } : targetMode === 'full-test' ? { mode: 'full-test' } : { mode: 'slot', targetSlot }),
    [scopeMode, targetMode, targetSlot],
  );
  const targetConfirmScope = `${activeTab}:${targetIntent.mode}:${targetIntent.mode === 'slot' ? targetIntent.targetSlot : 'all'}`;
  const confirmTranscriptReplace = confirmedTranscriptKey === targetConfirmScope;
  const promptText = useMemo(
    () => buildListeningV2ImportPrompt({ profile: 'external', mode: targetIntent.mode === 'full-test' ? 'full-test' : 'single-part', partNumber: targetIntent.mode === 'slot' ? targetIntent.targetSlot : undefined }),
    [targetIntent],
  );
  if (!open) return null;

  const commitValidatedIr = async (ir: ListeningV2ImportIRv1, source: 'external' | 'in-app-ai', extraWarnings: readonly ListeningV2ImportIssue[], isPartial: boolean) => {
    setLiveApplyErrors([]);
    const liveDoc = getCurrentDocument();
    if (countReplacedTranscriptParts(liveDoc, ir.parts, targetIntent) > 0 && !confirmTranscriptReplace) {
      setLiveApplyErrors([{ path: '$.parts', code: 'confirm_transcript_replace', message: 'Confirm replacing the existing Part transcript before applying.', severity: 'error' }]);
      return;
    }
    const compiled = applyImportToListeningV2Document(liveDoc, ir, targetIntent);
    if (!compiled.ok) { setLiveApplyErrors(compiled.errors); return; }
    const evidenceIssues: ListeningV2ReviewIssue[] = extraWarnings
      .filter((w) => w.code === 'ielts_part_prior_mismatch')
      .map((w) => ({
        code: 'import-evidence' as const,
        detailCode: w.code,
        severity: 'suggestion' as const,
        message: `Import evidence: ${w.message}`,
        ...(w.partNumber ? { partNumber: w.partNumber } : {}),
      }));
    setApplying(true);
    try {
      if (!(await onCommitImport(compiled.document, compiled.summary, [...compiled.sessionReportIssues, ...evidenceIssues]))) return;
      const meta = { mode: targetIntent.mode, partCount: compiled.summary.partCount, groupCount: compiled.summary.groupCount, questionCount: compiled.summary.questionCount, missingAnswerCount: compiled.summary.missingAnswerCount, answerReviewCount: compiled.summary.answerReviewCount, isPartial };
      onTrackAction?.(source === 'in-app-ai' ? 'listeningV2StudioInAppImportApply' : 'listeningV2StudioImportApply', meta);
      if (isPartial || targetIntent.mode === 'slot') onTrackAction?.('listeningV2StudioImportPartApply', meta);
      toast.success(`Imported ${compiled.summary.questionCount} question(s) across ${compiled.summary.partCount} Part(s).`);
      onClose();
    } finally { setApplying(false); }
  };

  return (
    <div className="lisv2-studio-backdrop" role="dialog" aria-modal="true" aria-label="Import Listening V2 JSON" onClick={handleSafeClose}>
      <div ref={panelRef} className="lisv2-studio-modal" data-testid="lisv2-import-modal" style={{ maxWidth: '700px', width: '92vw', maxHeight: '88vh', overflowY: 'auto' }} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <ImportModalHeaderAndTabs
          activeTab={activeTab} modalBusy={modalBusy} confirmingClose={confirmingClose} readyUnappliedCount={readyUnappliedCount}
          onSafeClose={handleSafeClose} onKeepEditing={() => setConfirmingClose(false)} onDiscardAndClose={() => { setConfirmingClose(false); onClose(); }}
          onSelectTab={(tab) => { setActiveTab(tab); setLiveApplyErrors([]); onTrackAction?.('listeningV2StudioImportSwitchTab', { tab }); }}
        />
        <ImportTargetFieldset scopeMode={scopeMode} doc={doc} targetMode={targetMode} targetSlot={targetSlot} onChangeMode={(m) => { setTargetMode(m); setConfirmedTranscriptKey(null); setLiveApplyErrors([]); }} onChangeSlot={(s) => { setTargetSlot(s); setConfirmedTranscriptKey(null); setLiveApplyErrors([]); }} />
        <div style={{ display: activeTab === 'external' ? 'contents' : 'none' }}>
          <ListeningV2ExternalImportTab
            doc={doc} targetIntent={targetIntent} promptText={promptText} rawJson={rawJson}
            liveApplyErrors={liveApplyErrors} confirmTranscriptReplace={confirmTranscriptReplace} modalBusy={modalBusy} applying={applying}
            onCopy={() => { onTrackAction?.('listeningV2StudioImportCopyPrompt', { mode: targetIntent.mode, promptVersion: LISTENING_V2_IMPORT_PROMPT_VERSION }); void copyPromptToClipboard(promptText); }}
            onJsonChange={(v) => { setRawJson(v); setConfirmedTranscriptKey(null); if (liveApplyErrors.length > 0) setLiveApplyErrors([]); }}
            onToggleConfirmTranscript={(checked) => setConfirmedTranscriptKey(checked ? targetConfirmScope : null)}
            onReadyCountChange={setExternalReadyCount} onTrackAction={onTrackAction} onCancel={handleSafeClose} onApplyIr={commitValidatedIr}
          />
        </div>
        <div style={{ display: activeTab === 'in-app' ? 'flex' : 'none', flexDirection: 'column', gap: '0.5rem' }}>
          {liveApplyErrors.length > 0 && <ImportStatusCards errors={liveApplyErrors} warnings={[]} summary={null} />}
          {liveApplyErrors.some((e) => e.code === 'confirm_transcript_replace') && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.8125rem' }}>
              <input type="checkbox" data-testid="lisv2-inapp-replace-transcript-confirm" checked={confirmTranscriptReplace} onChange={(e) => setConfirmedTranscriptKey(e.target.checked ? targetConfirmScope : null)} />
              Confirm replacing existing transcript in target Part(s)
            </label>
          )}
          <ListeningV2InAppImportTab
            targetIntent={targetIntent} applying={applying} onBusyChange={setInAppBusy} onReadyCountChange={setInAppReadyCount}
            onSwitchToExternal={() => { setActiveTab('external'); }}
            onApplyIr={commitValidatedIr} onTrackAction={onTrackAction} onCancel={handleSafeClose}
          />
        </div>
      </div>
    </div>
  );
};
