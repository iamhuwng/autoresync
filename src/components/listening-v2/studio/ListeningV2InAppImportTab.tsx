import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { getFileInputAccept } from '../../../services/file-extractor/file.extractor';
import { buildListeningV2FixPrompt } from '../../../services/listening-v2/import/listeningV2ImportFixPrompt';
import { analyzeListeningV2Source, type ListeningV2SourceChannel } from '../../../services/listening-v2/import/listeningV2ImportSourceZones';
import {
  applyExternalJsonToPartCheckpoint,
  extractListeningSourceFromFile,
  extractSingleListeningV2Part,
  mergeListeningV2CheckpointsToIR,
  runListeningV2SequentialImport,
  type ListeningV2ImportPartCheckpoint,
} from '../../../services/listening-v2/import/listeningV2ImportSession';
import type {
  ListeningV2ImportIRv1,
  ListeningV2ImportIssue,
  ListeningV2ImportTargetIntent,
} from '../../../services/listening-v2/import/listeningV2Import.types';
import { ListeningV2ImportPartStatusList } from './ListeningV2ImportPartStatusList';

export interface ListeningV2InAppImportTabProps {
  readonly targetIntent: ListeningV2ImportTargetIntent;
  readonly applying: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onReadyCountChange: (count: number) => void;
  readonly onSwitchToExternal: (partNumber?: ListeningV2PartNumber) => void;
  readonly onApplyIr: (ir: ListeningV2ImportIRv1, source: 'in-app-ai', extraWarnings: readonly ListeningV2ImportIssue[], isPartial: boolean) => Promise<void>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onCancel: () => void;
}

function buildCheckpointsFromSource(rawText: string, defaultPartNumber: ListeningV2PartNumber, sourceChannel: ListeningV2SourceChannel, existingAnswerKey: string) {
  const analysis = analyzeListeningV2Source(rawText, { defaultPartNumber, sourceChannel, externalAnswerKeyText: existingAnswerKey.trim() || undefined });
  const checkpoints: ListeningV2ImportPartCheckpoint[] = analysis.parts.map((part, idx) => ({
    cardId: `inapp-${idx}-p${part.partNumber}`,
    partNumber: part.partNumber, sourceText: part.text, status: 'pending', attempts: 0,
    ...(part.filteredAnswerKey ? { filteredAnswerKey: part.filteredAnswerKey } : {}),
    ...(part.expectedRange ? { expectedRange: { start: part.expectedRange.start, end: part.expectedRange.end } } : {}),
    routingHint: part.routingHint,
  }));
  const defaultSelected = new Set<ListeningV2PartNumber>(checkpoints.filter((c) => c.routingHint?.route !== 'external-ai').map((c) => c.partNumber));
  return { checkpoints, defaultSelected, detectedAnswerKey: analysis.answerKeyZone, detectedAudioscript: analysis.audioscriptZone };
}

function reassignCheckpointPart(checkpoints: readonly ListeningV2ImportPartCheckpoint[], selectedParts: ReadonlySet<ListeningV2PartNumber>, from: ListeningV2PartNumber, to: ListeningV2PartNumber) {
  if (checkpoints.some((other) => other.partNumber === to)) return null;
  const nextSelected = new Set(selectedParts);
  if (nextSelected.delete(from)) nextSelected.add(to);
  return { checkpoints: checkpoints.map((item) => (item.partNumber === from ? { ...item, partNumber: to } : item)), selectedParts: nextSelected };
}

function resetStaleCheckpoints(prev: readonly ListeningV2ImportPartCheckpoint[]): readonly ListeningV2ImportPartCheckpoint[] {
  return prev.map((cp) => (cp.status === 'ready' || cp.status === 'failed'
    ? { cardId: cp.cardId, partNumber: cp.partNumber, sourceText: cp.sourceText, status: 'pending', attempts: 0, expectedRange: cp.expectedRange, routingHint: cp.routingHint }
    : cp));
}

const InAppSourceCard: React.FC<{
  readonly busy: boolean;
  readonly uploadedFileName: string | null;
  readonly fileError: string | null;
  readonly rawSourceText: string;
  readonly stagedCount: number;
  readonly detectedAudioscript: string | null;
  readonly quotaHalted: boolean;
  readonly readyCount: number;
  readonly answerKeyText: string;
  readonly onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  readonly onSourceChange: (value: string) => void;
  readonly onDetectParts: () => void;
  readonly onAnswerKeyChange: (value: string) => void;
  readonly onQuotaSwitchExternal: () => void;
  readonly onFileErrorSwitchExternal: () => void;
}> = ({
  busy, uploadedFileName, fileError, rawSourceText, stagedCount, detectedAudioscript, quotaHalted, readyCount,
  answerKeyText, onFileChange, onSourceChange, onDetectParts, onAnswerKeyChange, onQuotaSwitchExternal,
  onFileErrorSwitchExternal,
}) => (
  <>
    <div className="lisv2-studio-subcard" style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <label htmlFor="lisv2-inapp-file-input" style={{ fontWeight: 600, fontSize: '0.8125rem' }}>Source File (.txt, .md, .docx, .pdf)</label>
        <input id="lisv2-inapp-file-input" data-testid="lisv2-inapp-file-input" type="file" accept={getFileInputAccept()} disabled={busy} onChange={onFileChange} style={{ fontSize: '0.75rem' }} />
      </div>
      {uploadedFileName && <div data-testid="lisv2-inapp-file-name" style={{ fontSize: '0.75rem', color: 'var(--accent-text)' }}>Loaded: <strong>{uploadedFileName}</strong></div>}
      {fileError && (
        <div
          role="alert"
          data-testid="lisv2-inapp-file-error"
          style={{
            fontSize: '0.75rem',
            color: 'var(--studio-danger)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            flexWrap: 'wrap',
          }}
        >
          <span>{fileError}</span>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            data-testid="lisv2-inapp-file-error-external-btn"
            onClick={onFileErrorSwitchExternal}
          >
            Use External AI instead
          </button>
        </div>
      )}
      <textarea
        data-testid="lisv2-inapp-source-input" aria-label="Raw Listening source text" rows={5}
        className="lisv2-studio-textarea" style={{ fontSize: '0.75rem' }}
        placeholder="Paste raw IELTS Listening test text here (Part/Section 1..4, Answer Key, and Audioscript zones auto-detected)..."
        value={rawSourceText} disabled={busy} onChange={(e) => onSourceChange(e.target.value)}
      />
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
        <span style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
          {stagedCount > 0 ? `${stagedCount} Part(s) staged` : 'Click Detect Parts to preview zones and routing'}
        </span>
        <button type="button" className="lisv2-studio-btn" data-testid="lisv2-inapp-detect-parts-btn" disabled={busy || !rawSourceText.trim()} onClick={onDetectParts}>Detect Parts</button>
      </div>
    </div>
    {detectedAudioscript && (
      <div data-testid="lisv2-inapp-audioscript-notice" className="lisv2-studio-subcard" style={{ background: 'var(--sheet-subtle)', fontSize: '0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <span>Audioscript zone detected and excluded from question extraction ($0 AI cost). Paste it into Audio &amp; Script Desk → Plain Script Paste.</span>
        <button type="button" className="lisv2-studio-btn" onClick={() => { if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) void navigator.clipboard.writeText(detectedAudioscript).then(() => toast.success('Audioscript copied for Plain Script Transcript import.')); }}>
          Copy Audioscript
        </button>
      </div>
    )}
    {quotaHalted && (
      <div role="alert" data-testid="lisv2-inapp-quota-halt-banner" className="lisv2-studio-subcard" style={{ background: 'var(--studio-warn-bg)', borderColor: 'var(--studio-warn-border)', color: 'var(--studio-warn)', fontSize: '0.8125rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <span>Daily Workers AI quota reached (resets at 00:00 UTC). Your {readyCount} completed Part(s) are preserved.</span>
        <button type="button" className="lisv2-studio-btn" data-testid="lisv2-inapp-quota-external-btn" onClick={onQuotaSwitchExternal}>Continue in External AI</button>
      </div>
    )}
    <div className="lisv2-studio-field">
      <label htmlFor="lisv2-inapp-answer-key" style={{ fontWeight: 600, fontSize: '0.8125rem' }}>Optional Answer Key (filtered per Part)</label>
      <textarea id="lisv2-inapp-answer-key" data-testid="lisv2-inapp-answer-key-input" rows={3} className="lisv2-studio-textarea" style={{ fontSize: '0.75rem', fontFamily: 'monospace' }} placeholder="1. Taylor&#10;2. Deluxe" value={answerKeyText} disabled={busy} onChange={(e) => onAnswerKeyChange(e.target.value)} />
    </div>
  </>
);

function announceExtractionOutcome(
  updated: readonly ListeningV2ImportPartCheckpoint[],
  onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void,
): void {
  if (updated.some((c) => c.status === 'failed' && c.errorCode === 'ai_quota_exhausted')) {
    onTrackAction?.('listeningV2StudioImportQuotaHalt', { readyCount: updated.filter((c) => c.status === 'ready').length });
    toast.warning('Daily Workers AI quota exhausted (resets 00:00 UTC). Completed Parts are kept — continue in External AI.');
    return;
  }
  const okC = updated.filter((c) => c.status === 'ready').length;
  const failC = updated.filter((c) => c.status === 'failed').length;
  if (failC > 0) toast.warning(`Extracted ${okC} Part(s); ${failC} Part(s) need retry or External JSON.`);
  else if (okC > 0) toast.success(`Extracted ${okC} Part(s) ready to apply.`);
}

async function copyPartFixPrompt(
  cp: ListeningV2ImportPartCheckpoint,
  onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void,
) {
  onTrackAction?.('listeningV2StudioImportFixPromptCopy', { partNumber: cp.partNumber, tab: 'in-app' });
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(buildListeningV2FixPrompt({ partNumber: cp.partNumber, issues: cp.issues ?? [], expectedQuestions: cp.expectedRange }));
      toast.success(`Fix prompt for Part ${cp.partNumber} copied to clipboard.`);
    } else toast.error('Clipboard access is unavailable.');
  } catch { toast.error('Could not copy fix prompt.'); }
}

const InAppActionFooter: React.FC<{
  readonly busy: boolean;
  readonly runningAi: boolean;
  readonly applying: boolean;
  readonly canRun: boolean;
  readonly canApply: boolean;
  readonly readyCount: number;
  readonly onCancel: () => void;
  readonly onStop: () => void;
  readonly onRun: () => void;
  readonly onApply: () => void;
}> = ({ busy, runningAi, applying, canRun, canApply, readyCount, onCancel, onStop, onRun, onApply }) => (
  <div className="lisv2-studio-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
    <button type="button" className="lisv2-studio-btn" onClick={onCancel} disabled={busy}>Cancel</button>
    <div className="lisv2-studio-row" style={{ gap: '0.5rem' }}>
      {runningAi && <button type="button" className="lisv2-studio-btn" data-testid="lisv2-inapp-cancel-run-btn" onClick={onStop}>Stop</button>}
      <button type="button" className="lisv2-studio-btn" data-testid="lisv2-inapp-run-btn" disabled={busy || !canRun} onClick={onRun}>
        {runningAi ? 'Extracting…' : 'Extract with Workers AI'}
      </button>
      <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" data-testid="lisv2-inapp-apply-btn" disabled={busy || !canApply} onClick={onApply}>
        {applying ? 'Applying…' : `Apply Ready Parts (${readyCount})`}
      </button>
    </div>
  </div>
);

function replaceCheckpointByPart(
  prev: readonly ListeningV2ImportPartCheckpoint[],
  partNumber: ListeningV2PartNumber,
  nextItem: ListeningV2ImportPartCheckpoint,
): readonly ListeningV2ImportPartCheckpoint[] {
  return prev.map((c) => (c.partNumber === partNumber ? nextItem : c));
}

function mergeUpdatedCheckpoints(
  prev: readonly ListeningV2ImportPartCheckpoint[],
  nextSel: readonly ListeningV2ImportPartCheckpoint[],
): readonly ListeningV2ImportPartCheckpoint[] {
  const map = new Map(nextSel.map((c) => [c.partNumber, c]));
  return prev.map((c) => map.get(c.partNumber) ?? c);
}

export const ListeningV2InAppImportTab: React.FC<ListeningV2InAppImportTabProps> = ({
  targetIntent, applying, onBusyChange, onReadyCountChange, onSwitchToExternal, onApplyIr, onTrackAction, onCancel,
}) => {
  const defaultPart: ListeningV2PartNumber = targetIntent.mode === 'slot' ? targetIntent.targetSlot : 1;
  const abortRef = useRef<AbortController | null>(null);
  const [rawSourceText, setRawSourceText] = useState('');
  const [sourceChannel, setSourceChannel] = useState<ListeningV2SourceChannel>('paste');
  const [answerKeyText, setAnswerKeyText] = useState('');
  const [answerKeyOrigin, setAnswerKeyOrigin] = useState<'none' | 'detected' | 'manual'>('none');
  const [detectedAudioscript, setDetectedAudioscript] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [extractingFile, setExtractingFile] = useState(false);
  const [runningAi, setRunningAi] = useState(false);
  const [checkpoints, setCheckpoints] = useState<readonly ListeningV2ImportPartCheckpoint[]>([]);
  const [selectedParts, setSelectedParts] = useState<ReadonlySet<ListeningV2PartNumber>>(new Set([1, 2, 3, 4]));
  const busy = extractingFile || runningAi || applying;

  const readyCount = checkpoints.filter((c) => c.status === 'ready').length;
  const failedCount = checkpoints.filter((c) => c.status === 'failed').length;
  const quotaHalted = checkpoints.some((c) => c.status === 'failed' && c.errorCode === 'ai_quota_exhausted');
  const mergedReadyIr = useMemo(() => mergeListeningV2CheckpointsToIR(checkpoints), [checkpoints]);
  useEffect(() => { onReadyCountChange(readyCount); }, [readyCount, onReadyCountChange]);

  const syncDetectedParts = (text: string, channel: ListeningV2SourceChannel, replaceDetectedKey: boolean, trackManual = false) => {
    setFileError(null);
    const built = buildCheckpointsFromSource(text, defaultPart, channel, answerKeyOrigin === 'manual' ? answerKeyText : '');
    setCheckpoints(built.checkpoints); setSelectedParts(built.defaultSelected); setDetectedAudioscript(built.detectedAudioscript ?? null);
    if (replaceDetectedKey && answerKeyOrigin !== 'manual') {
      setAnswerKeyText(built.detectedAnswerKey ?? ''); setAnswerKeyOrigin(built.detectedAnswerKey ? 'detected' : 'none');
    }
    if (trackManual) onTrackAction?.('listeningV2StudioInAppImportDetectParts', { partCount: built.checkpoints.length });
    return built;
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileError(null); setExtractingFile(true); onBusyChange(true);
    try {
      const result = await extractListeningSourceFromFile(file);
      onTrackAction?.('listeningV2StudioInAppImportUploadFile', { extension: file.name.split('.').pop()?.toLowerCase() ?? 'unknown', ok: result.ok });
      if (!result.ok) { setFileError(result.error); toast.error(result.error); return; }
      setUploadedFileName(file.name); setSourceChannel(result.channel); setRawSourceText(result.text); syncDetectedParts(result.text, result.channel, true);
      toast.success(`Extracted text from "${file.name}".`);
    } finally { setExtractingFile(false); onBusyChange(false); event.target.value = ''; }
  };

  const handleRunExtraction = async () => {
    const built = checkpoints.length === 0 && rawSourceText.trim() ? syncDetectedParts(rawSourceText, sourceChannel, true, false) : null;
    const active = built?.checkpoints ?? checkpoints;
    const activeSelected = built?.defaultSelected ?? selectedParts;
    const effectiveKey = built
      ? (answerKeyOrigin === 'manual' ? answerKeyText.trim() : '') || built.detectedAnswerKey || undefined
      : answerKeyText.trim() || undefined;
    const toRun = active.filter((c) => activeSelected.has(c.partNumber) && c.routingHint?.route !== 'external-ai');
    if (toRun.length === 0) { toast.warning('Select at least one in-app Part to extract (or use External AI for routed Parts).'); return; }
    const controller = new AbortController(); abortRef.current = controller; setRunningAi(true); onBusyChange(true);
    onTrackAction?.('listeningV2StudioInAppImportRun', { partCount: toRun.length, hasAnswerKey: Boolean(effectiveKey) });
    try {
      const updated = await runListeningV2SequentialImport({
        checkpoints: toRun, answerKeyText: effectiveKey, deps: { signal: controller.signal },
        onCheckpointUpdate: (nextSel) => setCheckpoints((prev) => mergeUpdatedCheckpoints(prev, nextSel)),
      });
      announceExtractionOutcome(updated, onTrackAction);
    } finally { abortRef.current = null; setRunningAi(false); onBusyChange(false); }
  };

  const handleRetryPart = async (partNumber: ListeningV2PartNumber) => {
    const target = checkpoints.find((c) => c.partNumber === partNumber);
    if (!target || busy || target.routingHint?.route === 'external-ai') return;
    const controller = new AbortController(); abortRef.current = controller; setRunningAi(true); onBusyChange(true);
    onTrackAction?.('listeningV2StudioInAppImportRetryPart', { partNumber });
    try {
      const updated = await extractSingleListeningV2Part({
        checkpoint: target, answerKeyText: answerKeyText.trim() || undefined, deps: { signal: controller.signal },
        onProgress: (nextItem) => setCheckpoints((prev) => replaceCheckpointByPart(prev, partNumber, nextItem)),
      });
      setCheckpoints((prev) => replaceCheckpointByPart(prev, partNumber, updated));
      if (updated.status === 'ready') toast.success(`Part ${partNumber} extracted and ready.`);
      else toast.error(updated.errorMessage ?? `Part ${partNumber} extraction failed.`);
    } finally { abortRef.current = null; setRunningAi(false); onBusyChange(false); }
  };

  const handleRecoverJson = (_cardKey: string, partNumber: ListeningV2PartNumber, rawJson: string) => {
    const target = checkpoints.find((c) => c.partNumber === partNumber);
    if (!target) return null;
    const res = applyExternalJsonToPartCheckpoint(target, rawJson, answerKeyText.trim() || undefined, checkpoints);
    if (!res.ok) return res.errors;
    setCheckpoints((prev) => replaceCheckpointByPart(prev, partNumber, res.checkpoint));
    onTrackAction?.('listeningV2StudioInAppImportRecoverJson', { partNumber });
    toast.success(`Part ${partNumber} recovered from External AI JSON.`);
    return null;
  };

  return (
    <div data-testid="lisv2-inapp-import-tab" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>Upload a <code>.txt</code>, <code>.md</code>, <code>.docx</code> (tables preserved), or text-layer <code>.pdf</code>, or paste raw text. Audioscripts are separated automatically.</p>
      <InAppSourceCard
        busy={busy} uploadedFileName={uploadedFileName} fileError={fileError} rawSourceText={rawSourceText}
        stagedCount={checkpoints.length} detectedAudioscript={detectedAudioscript} quotaHalted={quotaHalted}
        readyCount={readyCount} answerKeyText={answerKeyText} onFileChange={(e) => void handleFileChange(e)}
        onSourceChange={(v) => { setFileError(null); setRawSourceText(v); setSourceChannel('paste'); if (checkpoints.length > 0) setCheckpoints([]); setDetectedAudioscript(null); if (answerKeyOrigin === 'detected') { setAnswerKeyText(''); setAnswerKeyOrigin('none'); } }}
        onDetectParts={() => syncDetectedParts(rawSourceText, sourceChannel, answerKeyOrigin !== 'manual', true)}
        onAnswerKeyChange={(v) => { setAnswerKeyText(v); setAnswerKeyOrigin(v.trim() ? 'manual' : 'none'); setCheckpoints(resetStaleCheckpoints); }}
        onQuotaSwitchExternal={() => { onTrackAction?.('listeningV2StudioImportRouteExternal', { reason: 'quota_exhausted' }); onSwitchToExternal(); }}
        onFileErrorSwitchExternal={() => { onTrackAction?.('listeningV2StudioImportRouteExternal', { reason: 'file_extract_failed' }); onSwitchToExternal(); }}
      />
      {checkpoints.length > 0 && (
        <ListeningV2ImportPartStatusList
          mode="in-app" checkpoints={checkpoints} selectedParts={selectedParts} targetIntent={targetIntent} busy={busy}
          onTogglePart={(p, checked) => { const next = new Set(selectedParts); if (checked) next.add(p); else next.delete(p); setSelectedParts(next); }}
          onReassignPart={(from, to) => { const next = reassignCheckpointPart(checkpoints, selectedParts, from, to); if (next) { setCheckpoints(next.checkpoints); setSelectedParts(next.selectedParts); onTrackAction?.('listeningV2StudioInAppImportReassignPart', { from, to }); } }}
          onRetryPart={(p) => void handleRetryPart(p)} onCopyFixPrompt={(cp) => void copyPartFixPrompt(cp, onTrackAction)}
          onRouteExternal={(cp) => { onTrackAction?.('listeningV2StudioImportRouteExternal', { partNumber: cp.partNumber, code: cp.routingHint?.code }); }}
          onRecoverJson={handleRecoverJson}
        />
      )}
      <InAppActionFooter
        busy={busy} runningAi={runningAi} applying={applying} canRun={Boolean(rawSourceText.trim() || checkpoints.length > 0)}
        canApply={Boolean(mergedReadyIr)} readyCount={readyCount} onCancel={onCancel} onStop={() => abortRef.current?.abort()}
        onRun={() => void handleRunExtraction()}
        onApply={() => { if (mergedReadyIr) void onApplyIr(mergedReadyIr, 'in-app-ai', checkpoints.flatMap((c) => c.warnings ?? []), failedCount > 0 || readyCount < checkpoints.length); }}
      />
    </div>
  );
};
