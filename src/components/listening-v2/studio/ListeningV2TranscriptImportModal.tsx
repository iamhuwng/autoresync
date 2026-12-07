import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { allocateListeningV2TranscriptSegments } from '../../../services/listening-v2/import/listeningV2ImportCompiler';
import { parseListeningV2TranscriptImportJson } from '../../../services/listening-v2/import/listeningV2ImportParser';
import { buildListeningV2TranscriptPrompt } from '../../../services/listening-v2/import/listeningV2ImportPrompt';
import { parsePlainTextTranscriptToIr } from '../../../services/listening-v2/import/listeningV2TranscriptPlainText';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';

export interface ListeningV2TranscriptImportModalProps {
  readonly open: boolean;
  readonly partNumber: ListeningV2PartNumber;
  readonly existingSegmentCount: number;
  readonly getCurrentDocument: () => ListeningV2Document;
  readonly onCommitTranscript: (nextDoc: ListeningV2Document) => Promise<boolean>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onClose: () => void;
}

const TranscriptModeInput: React.FC<{
  readonly inputMode: 'json' | 'plain';
  readonly rawJson: string;
  readonly plainScript: string;
  readonly plainError: string | null;
  readonly onCopyPrompt: () => void;
  readonly onRawJsonChange: (v: string) => void;
  readonly onPlainChange: (v: string) => void;
}> = ({ inputMode, rawJson, plainScript, plainError, onCopyPrompt, onRawJsonChange, onPlainChange }) =>
  inputMode === 'json' ? (
    <>
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
        <span style={{ fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
          Copy prompt into your AI tool (best for timestamps or scans), then paste <code>lisv2-transcript-v1</code> JSON.
        </span>
        <button type="button" className="lisv2-studio-btn" data-testid="lisv2-transcript-copy-prompt-btn" onClick={onCopyPrompt}>
          Copy Transcript Prompt
        </button>
      </div>
      <textarea
        data-testid="lisv2-transcript-import-input" aria-label="Paste transcript JSON" rows={7}
        className="lisv2-studio-textarea" style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
        placeholder='{"schema":"lisv2-transcript-v1","segments":[{"startSeconds":0,"speaker":"Host","text":"..."}]}'
        value={rawJson} onChange={(e) => onRawJsonChange(e.target.value)}
      />
    </>
  ) : (
    <>
      <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
        Paste plain dialogue lines (e.g. <code>Receptionist: Good morning...</code>). Converted deterministically with <code>startSeconds: 0</code> in exact spoken order.
      </p>
      <textarea
        data-testid="lisv2-transcript-plain-input" aria-label="Paste plain audioscript" rows={7}
        className="lisv2-studio-textarea" style={{ fontSize: '0.75rem' }}
        placeholder={'Receptionist: Good morning, Westside Sports Centre.\nCaller: Hi, I would like to join the gym.'}
        value={plainScript} onChange={(e) => onPlainChange(e.target.value)}
      />
      {plainError && (
        <div role="alert" data-testid="lisv2-transcript-import-errors" className="lisv2-studio-subcard" style={{ background: 'var(--studio-danger-bg)', borderColor: 'var(--studio-danger-border)', color: 'var(--studio-danger)', fontSize: '0.75rem' }}>
          {plainError}
        </div>
      )}
    </>
  );

export const ListeningV2TranscriptImportModal: React.FC<ListeningV2TranscriptImportModalProps> = ({
  open, partNumber, existingSegmentCount, getCurrentDocument, onCommitTranscript, onTrackAction, onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [inputMode, setInputMode] = useState<'json' | 'plain'>('json');
  const [rawJson, setRawJson] = useState('');
  const [plainScript, setPlainScript] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [applying, setApplying] = useState(false);

  const handleSafeClose = () => { if (!applying) onClose(); };
  useFocusTrap({ active: open, containerRef: panelRef, onClose: handleSafeClose });
  useEffect(() => {
    if (open) { setInputMode('json'); setRawJson(''); setPlainScript(''); setConfirmReplace(false); }
  }, [open]);

  const promptText = useMemo(() => buildListeningV2TranscriptPrompt({ partNumber }), [partNumber]);
  const plainConverted = useMemo(() => (inputMode === 'plain' && plainScript.trim() ? parsePlainTextTranscriptToIr(plainScript) : null), [inputMode, plainScript]);
  const effectiveJson = inputMode === 'plain' ? (plainConverted?.ok ? plainConverted.json : '') : rawJson;
  const parsed = useMemo(() => (effectiveJson.trim() ? parseListeningV2TranscriptImportJson(effectiveJson) : null), [effectiveJson]);
  if (!open) return null;

  const needsReplaceConfirm = existingSegmentCount > 0;
  const canApply = Boolean(!applying && parsed?.ok && (!needsReplaceConfirm || confirmReplace));

  const handleCopyPrompt = async () => {
    onTrackAction?.('listeningV2StudioTranscriptCopyPrompt', { partNumber });
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(promptText);
        toast.success('Transcript prompt copied to clipboard.');
      } else toast.error('Clipboard access is unavailable.');
    } catch { toast.error('Could not copy transcript prompt.'); }
  };

  const handleApply = async () => {
    if (!parsed?.ok) return;
    const liveDoc = getCurrentDocument();
    const liveHasTranscript = (liveDoc.parts.find((p) => p.partNumber === partNumber)?.transcript?.length ?? 0) > 0;
    if (liveHasTranscript && !confirmReplace) { toast.warning(`Confirm replacing the existing transcript in Part ${partNumber}.`); return; }
    const allocated = allocateListeningV2TranscriptSegments(liveDoc, parsed.data.segments);
    const nextDoc: ListeningV2Document = {
      ...liveDoc,
      parts: liveDoc.parts.map((p) => (p.partNumber === partNumber ? { ...p, transcript: allocated } : p)) as unknown as ListeningV2Document['parts'],
    };
    setApplying(true);
    try {
      if (!(await onCommitTranscript(nextDoc))) return;
      onTrackAction?.('listeningV2StudioTranscriptImportApply', { partNumber, segmentCount: allocated.length, replacedExisting: liveHasTranscript, mode: inputMode });
      toast.success(`Imported ${allocated.length} transcript segment(s) into Part ${partNumber}.`);
      onClose();
    } finally { setApplying(false); }
  };

  return (
    <div className="lisv2-studio-backdrop" role="dialog" aria-modal="true" aria-label={`Import Part ${partNumber} Transcript JSON`} onClick={handleSafeClose}>
      <div ref={panelRef} className="lisv2-studio-modal" data-testid="lisv2-transcript-import-modal" style={{ maxWidth: '580px', width: '92vw' }} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '1.0625rem' }}>Import Part {partNumber} Transcript</h2>
          <button type="button" className="lisv2-studio-btn" onClick={handleSafeClose} disabled={applying}>Close</button>
        </div>
        <div role="tablist" aria-label="Transcript import mode" className="lisv2-studio-row" style={{ gap: '0.4rem' }}>
          <button type="button" role="tab" aria-selected={inputMode === 'json'} data-testid="lisv2-transcript-mode-json" className={`lisv2-studio-btn ${inputMode === 'json' ? 'lisv2-studio-btn-primary' : ''}`} onClick={() => setInputMode('json')}>
            Copy Prompt / Paste JSON
          </button>
          <button type="button" role="tab" aria-selected={inputMode === 'plain'} data-testid="lisv2-transcript-mode-plain" className={`lisv2-studio-btn ${inputMode === 'plain' ? 'lisv2-studio-btn-primary' : ''}`} onClick={() => { setInputMode('plain'); onTrackAction?.('listeningV2StudioTranscriptPlainTextConvert', { partNumber }); }}>
            Plain Script Paste (No AI)
          </button>
        </div>
        <TranscriptModeInput
          inputMode={inputMode} rawJson={rawJson} plainScript={plainScript}
          plainError={plainConverted && !plainConverted.ok ? plainConverted.error : null}
          onCopyPrompt={() => void handleCopyPrompt()} onRawJsonChange={setRawJson} onPlainChange={setPlainScript}
        />
        {parsed && !parsed.ok && (
          <div role="alert" data-testid="lisv2-transcript-import-errors" className="lisv2-studio-subcard" style={{ background: 'var(--studio-danger-bg)', borderColor: 'var(--studio-danger-border)', color: 'var(--studio-danger)', fontSize: '0.75rem' }}>
            <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
              {parsed.errors.slice(0, 6).map((err, idx) => <li key={`${err.path}-${idx}`}><code>{err.path}</code>: {err.message}</li>)}
            </ul>
          </div>
        )}
        {parsed?.ok && <div style={{ fontSize: '0.8125rem', color: 'var(--accent-text)' }} data-testid="lisv2-transcript-import-preview">Ready: <strong>{parsed.data.segments.length}</strong> spoken segment(s) validated.</div>}
        {needsReplaceConfirm && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.8125rem' }}>
            <input type="checkbox" data-testid="lisv2-transcript-replace-confirm" checked={confirmReplace} onChange={(e) => setConfirmReplace(e.target.checked)} />
            Replace existing {existingSegmentCount} transcript segment(s) in Part {partNumber}
          </label>
        )}
        <div className="lisv2-studio-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="lisv2-studio-btn" onClick={handleSafeClose} disabled={applying}>Cancel</button>
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" data-testid="lisv2-transcript-apply-btn" disabled={!canApply} onClick={() => void handleApply()}>
            {applying ? 'Applying…' : 'Apply Transcript'}
          </button>
        </div>
      </div>
    </div>
  );
};
