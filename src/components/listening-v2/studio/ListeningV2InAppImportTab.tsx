import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IconKey, IconUpload, IconX } from '@tabler/icons-react';
import { toast } from '../../modern';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { getFileInputAccept } from '../../../services/file-extractor/file.extractor';
import { buildListeningV2FixPrompt } from '../../../services/listening-v2/import/listeningV2ImportFixPrompt';
import {
  analyzeListeningV2Source,
  filterAnswerKeyRowsForRange,
  getIeltsPartPriorRange,
  type ListeningV2SourceChannel,
} from '../../../services/listening-v2/import/listeningV2ImportSourceZones';
import {
  applyExternalJsonToPartCheckpoint,
  extractListeningSourceFromFile,
  extractSingleListeningV2Part,
  mergeListeningV2CheckpointsToIR,
  runListeningV2SequentialImport,
  type ListeningV2ImportPartCheckpoint,
} from '../../../services/listening-v2/import/listeningV2ImportSession';
import type { ListeningV2PdfOcrProgress } from '../../../services/listening-v2/import/listeningV2PdfOcr';
import type {
  ListeningV2ImportIRv1,
  ListeningV2ImportIssue,
  ListeningV2ImportTargetIntent,
} from '../../../services/listening-v2/import/listeningV2Import.types';
import { ListeningV2AnswerKeyPopover } from './ListeningV2AnswerKeyPopover';
import { ListeningV2ImportPartStatusList } from './ListeningV2ImportPartStatusList';
import { ListeningV2ImportProgressOverlay } from './ListeningV2ImportProgressOverlay';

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

function getAnswerKeyFieldMeta(targetIntent: ListeningV2ImportTargetIntent) {
  if (targetIntent.mode === 'slot') {
    const { start, end } = getIeltsPartPriorRange(targetIntent.targetSlot);
    return { label: `Part ${targetIntent.targetSlot} answer key (Q${start}–${end})`, placeholder: `${start}. Taylor\n${start + 1}. Deluxe` };
  }
  if (targetIntent.mode === 'standalone-part') {
    return { label: 'Part 1 answer key (Q1–10)', placeholder: '1. Taylor\n2. Deluxe' };
  }
  return { label: 'Full test answer key (Q1–40)', placeholder: '1. Taylor\n2. Deluxe\n11. B\n31. climate' };
}

function computeScopedAnswerKey(
  checkpoint: Pick<ListeningV2ImportPartCheckpoint, 'partNumber' | 'expectedRange'>,
  answerKeyText: string,
  totalParts: number,
  scopeSinglePartToPriorRange: boolean,
): string | undefined {
  const trimmed = answerKeyText.trim();
  if (!trimmed) return undefined;
  if (checkpoint.expectedRange) return filterAnswerKeyRowsForRange(trimmed, checkpoint.expectedRange);
  if (totalParts > 1) return filterAnswerKeyRowsForRange(trimmed, getIeltsPartPriorRange(checkpoint.partNumber));
  if (scopeSinglePartToPriorRange) return filterAnswerKeyRowsForRange(trimmed, getIeltsPartPriorRange(checkpoint.partNumber)) ?? trimmed;
  return filterAnswerKeyRowsForRange(trimmed, null);
}

function buildCheckpointsFromSource(
  rawText: string,
  targetIntent: ListeningV2ImportTargetIntent,
  sourceChannel: ListeningV2SourceChannel,
  existingAnswerKey: string,
) {
  const defaultPartNumber: ListeningV2PartNumber = targetIntent.mode === 'slot' ? targetIntent.targetSlot : 1;
  const analysis = analyzeListeningV2Source(rawText, {
    defaultPartNumber, sourceChannel, externalAnswerKeyText: existingAnswerKey.trim() || undefined,
    scopeSinglePartToPriorRange: targetIntent.mode === 'slot',
  });
  const checkpoints: ListeningV2ImportPartCheckpoint[] = analysis.parts.map((part, idx) => ({
    cardId: `inapp-${idx}-p${part.partNumber}`, partNumber: part.partNumber, sourceText: part.text, status: 'pending', attempts: 0,
    ...(part.filteredAnswerKey ? { filteredAnswerKey: part.filteredAnswerKey } : {}),
    ...(part.expectedRange ? { expectedRange: { start: part.expectedRange.start, end: part.expectedRange.end } } : {}),
    routingHint: part.routingHint,
  }));
  const eligible = checkpoints.filter((c) => c.routingHint?.route !== 'external-ai');
  let defaultSelected: Set<ListeningV2PartNumber>;
  if (targetIntent.mode === 'slot') {
    const slotMatch = eligible.find((c) => c.partNumber === targetIntent.targetSlot);
    defaultSelected = new Set(slotMatch ? [slotMatch.partNumber] : eligible[0] ? [eligible[0].partNumber] : []);
  } else if (targetIntent.mode === 'standalone-part') {
    defaultSelected = new Set(eligible[0] ? [eligible[0].partNumber] : []);
  } else {
    defaultSelected = new Set(eligible.map((c) => c.partNumber));
  }
  return {
    checkpoints, defaultSelected, detectedAnswerKey: analysis.answerKeyZone, detectedAudioscript: analysis.audioscriptZone,
    usedExplicitMultiPartHeadings: analysis.usedExplicitHeadings && analysis.parts.length > 1,
  };
}

function resetStaleCheckpointsWithAnswerKey(
  prev: readonly ListeningV2ImportPartCheckpoint[],
  answerKeyText: string,
  scopeSinglePartToPriorRange: boolean,
): readonly ListeningV2ImportPartCheckpoint[] {
  return prev.map((cp) => {
    const filteredAnswerKey = computeScopedAnswerKey(cp, answerKeyText, prev.length, scopeSinglePartToPriorRange);
    const base = cp.status === 'ready' || cp.status === 'failed'
      ? { cardId: cp.cardId, partNumber: cp.partNumber, sourceText: cp.sourceText, status: 'pending' as const, attempts: 0, expectedRange: cp.expectedRange, routingHint: cp.routingHint }
      : { ...cp };
    if (filteredAnswerKey) return { ...base, filteredAnswerKey };
    const { filteredAnswerKey: _removed, ...withoutKey } = base;
    return withoutKey;
  });
}

function announceExtractionOutcome(updated: readonly ListeningV2ImportPartCheckpoint[], onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void) {
  if (updated.some((c) => c.status === 'failed' && c.errorCode === 'ai_quota_exhausted')) {
    onTrackAction?.('listeningV2StudioImportQuotaHalt', { readyCount: updated.filter((c) => c.status === 'ready').length });
    toast.warning('Daily Workers AI quota exhausted (resets 00:00 UTC). Completed Parts are kept — continue in External AI.');
    return;
  }
  const okC = updated.filter((c) => c.status === 'ready').length;
  const failC = updated.filter((c) => c.status === 'failed').length;
  if (failC > 0) toast.warning(`Extracted ${okC} Part(s); ${failC} Part(s) need attention.`);
  else if (okC > 0) toast.success(`Extracted ${okC} Part(s) ready to apply.`);
}

async function copyTextSafe(text: string, successMsg: string, errorMsg: string) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toast.success(successMsg);
    } else toast.error('Clipboard access is unavailable.');
  } catch { toast.error(errorMsg); }
}

const replaceCheckpointByPart = (prev: readonly ListeningV2ImportPartCheckpoint[], partNumber: ListeningV2PartNumber, nextItem: ListeningV2ImportPartCheckpoint) =>
  prev.map((c) => (c.partNumber === partNumber ? nextItem : c));

const mergeUpdatedCheckpoints = (prev: readonly ListeningV2ImportPartCheckpoint[], nextSel: readonly ListeningV2ImportPartCheckpoint[]) => {
  const map = new Map(nextSel.map((c) => [c.partNumber, c]));
  return prev.map((c) => map.get(c.partNumber) ?? c);
};

const InAppTopActionBar: React.FC<{
  readonly busy: boolean; readonly extractingFile: boolean; readonly runningAi: boolean; readonly uploadedFileName: string | null;
  readonly answerKeyStatus: 'detected' | 'added' | null; readonly answerKeyOpen: boolean; readonly answerKeyBtnRef: React.RefObject<HTMLButtonElement | null>;
  readonly onFileInputChange: (event: React.ChangeEvent<HTMLInputElement>) => void; readonly onClearFile: () => void; readonly onToggleAnswerKey: () => void;
}> = ({
  busy, extractingFile, runningAi, uploadedFileName, answerKeyStatus, answerKeyOpen, answerKeyBtnRef,
  onFileInputChange, onClearFile, onToggleAnswerKey,
}) => {
  const triggerLabel = extractingFile ? 'Reading file…' : runningAi ? 'Structuring…' : uploadedFileName ? 'Change file' : 'Choose file';
  return (
    <div className="lisv2-import-upload-row">
      <div className="lisv2-import-upload-left">
        <div className="lisv2-file-picker">
          <input id="lisv2-inapp-file-input" data-testid="lisv2-inapp-file-input" className="lisv2-sr-only" type="file" accept={getFileInputAccept()} disabled={busy} onChange={onFileInputChange} />
          <label htmlFor="lisv2-inapp-file-input" className="lisv2-file-silver-btn" data-testid="lisv2-inapp-file-trigger" data-disabled={busy ? 'true' : undefined}>
            <IconUpload size={15} stroke={1.9} aria-hidden="true" />
            <span>{triggerLabel}</span>
          </label>
        </div>
        {uploadedFileName ? (
          <div className="lisv2-import-file-chip">
            <span className="lisv2-import-file-name" data-testid="lisv2-inapp-file-name">{uploadedFileName}</span>
            {!busy && (
              <button type="button" className="lisv2-import-clear-file-btn" data-testid="lisv2-inapp-clear-file-btn" aria-label="Clear uploaded file" onClick={onClearFile}>
                <IconX size={13} stroke={2} aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <span className="lisv2-import-format-hint">.pdf · .docx · .txt · .md</span>
        )}
      </div>

      <button
        ref={answerKeyBtnRef}
        type="button"
        className={`lisv2-studio-btn lisv2-studio-btn-compact lisv2-import-key-btn ${answerKeyStatus ? 'has-key' : ''}`}
        data-testid="lisv2-inapp-answer-key-btn"
        aria-expanded={answerKeyOpen}
        aria-controls="lisv2-answer-key-popover"
        disabled={busy}
        onClick={onToggleAnswerKey}
      >
        <IconKey size={14} stroke={1.9} aria-hidden="true" />
        <span>{answerKeyStatus ? `Answer key · ${answerKeyStatus}` : 'Answer key'}</span>
      </button>
    </div>
  );
};

function useInAppImportRunners(params: {
  readonly busy: boolean; readonly rawSourceText: string; readonly sourceChannel: ListeningV2SourceChannel;
  readonly answerKeyText: string; readonly answerKeyOrigin: 'none' | 'detected' | 'manual';
  readonly checkpoints: readonly ListeningV2ImportPartCheckpoint[]; readonly selectedParts: ReadonlySet<ListeningV2PartNumber>;
  readonly mountedRef: React.MutableRefObject<boolean>; readonly abortRef: React.MutableRefObject<AbortController | null>; readonly fileAbortRef: React.MutableRefObject<AbortController | null>;
  readonly setCheckpoints: React.Dispatch<React.SetStateAction<readonly ListeningV2ImportPartCheckpoint[]>>;
  readonly setFileError: (err: string | null) => void; readonly setFileOcrProgress: (progress: ListeningV2PdfOcrProgress | null) => void;
  readonly setExtractingFile: (v: boolean) => void; readonly setRunningAi: (v: boolean) => void; readonly setStructuringTotal: (v: number) => void;
  readonly setRetryingPartNumber: (p: ListeningV2PartNumber | null) => void; readonly setUploadedFileName: (name: string | null) => void;
  readonly setSourceChannel: (ch: ListeningV2SourceChannel) => void; readonly setRawSourceText: (text: string) => void;
  readonly syncDetectedParts: (text: string, ch: ListeningV2SourceChannel, replaceKey: boolean) => ReturnType<typeof buildCheckpointsFromSource>;
  readonly onBusyChange: (busy: boolean) => void; readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}) {
  const {
    busy, rawSourceText, sourceChannel, answerKeyText, answerKeyOrigin, checkpoints, selectedParts,
    mountedRef, abortRef, fileAbortRef, setCheckpoints, setFileError, setFileOcrProgress,
    setExtractingFile, setRunningAi, setStructuringTotal, setRetryingPartNumber, setUploadedFileName,
    setSourceChannel, setRawSourceText, syncDetectedParts, onBusyChange, onTrackAction,
  } = params;

  const runStructuringSequence = async (toRun: readonly ListeningV2ImportPartCheckpoint[], effectiveKey: string | undefined) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setRetryingPartNumber(null); setStructuringTotal(toRun.length); setRunningAi(true); onBusyChange(true);
    onTrackAction?.('listeningV2StudioInAppImportRun', { partCount: toRun.length, hasAnswerKey: Boolean(effectiveKey) });
    try {
      const updated = await runListeningV2SequentialImport({
        checkpoints: toRun, answerKeyText: effectiveKey, deps: { signal: controller.signal },
        onCheckpointUpdate: (nextSel) => { if (mountedRef.current) setCheckpoints((prev) => mergeUpdatedCheckpoints(prev, nextSel)); },
      });
      if (!mountedRef.current) return;
      setCheckpoints((prev) => mergeUpdatedCheckpoints(prev, updated));
      if (controller.signal.aborted) {
        const okC = updated.filter((c) => c.status === 'ready').length;
        toast.info(okC > 0 ? `Structuring stopped. ${okC} ready Part(s) preserved.` : 'Structuring stopped.');
      } else announceExtractionOutcome(updated, onTrackAction);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) { setRunningAi(false); setStructuringTotal(0); onBusyChange(false); }
    }
  };

  const processFile = async (file: File) => {
    fileAbortRef.current?.abort();
    const controller = new AbortController();
    fileAbortRef.current = controller;
    setFileError(null); setFileOcrProgress(null); setExtractingFile(true); onBusyChange(true);
    let handedOff = false;
    try {
      const result = await extractListeningSourceFromFile(file, { signal: controller.signal, onOcrProgress: setFileOcrProgress });
      if (!mountedRef.current) return;
      onTrackAction?.('listeningV2StudioInAppImportUploadFile', {
        extension: file.name.split('.').pop()?.toLowerCase() ?? 'unknown', ok: result.ok,
        ...(result.ok && result.channel === 'pdf-ocr' ? { ocrPageCount: result.ocrPageCount } : {}),
      });
      if (!result.ok) {
        if (result.code === 'aborted') { toast.info('Scanned PDF OCR stopped.'); return; }
        setFileError(result.error); toast.error(result.error); return;
      }
      setUploadedFileName(file.name); setSourceChannel(result.channel); setRawSourceText(result.text);
      const built = syncDetectedParts(result.text, result.channel, true);
      const effectiveKey = (answerKeyOrigin === 'manual' ? answerKeyText.trim() : '') || built.detectedAnswerKey || undefined;
      const toRun = built.checkpoints.filter((c) => built.defaultSelected.has(c.partNumber) && c.routingHint?.route !== 'external-ai');
      if (toRun.length > 0) {
        handedOff = true;
        if (fileAbortRef.current === controller) fileAbortRef.current = null;
        setFileOcrProgress(null); setExtractingFile(false);
        await runStructuringSequence(toRun, effectiveKey);
      }
    } finally {
      if (fileAbortRef.current === controller) fileAbortRef.current = null;
      if (mountedRef.current && !handedOff) { setFileOcrProgress(null); setExtractingFile(false); onBusyChange(false); }
    }
  };

  const handleRunExtraction = async () => {
    const built = checkpoints.length === 0 && rawSourceText.trim() ? syncDetectedParts(rawSourceText, sourceChannel, true) : null;
    const active = built?.checkpoints ?? checkpoints;
    const activeSelected = built?.defaultSelected ?? selectedParts;
    const effectiveKey = built
      ? (answerKeyOrigin === 'manual' ? answerKeyText.trim() : '') || built.detectedAnswerKey || undefined
      : answerKeyText.trim() || undefined;
    const toRun = active.filter((c) => activeSelected.has(c.partNumber) && c.routingHint?.route !== 'external-ai' && c.status === 'pending');
    if (toRun.length === 0) { toast.warning('Select at least one in-app Part to extract (or use External AI for routed Parts).'); return; }
    await runStructuringSequence(toRun, effectiveKey);
  };

  const runSinglePartRecovery = async (partNumber: ListeningV2PartNumber, mode: 'manual-retry' | 'edited-source', editedSourceText?: string) => {
    const target = checkpoints.find((c) => c.partNumber === partNumber);
    if (!target || busy || target.routingHint?.route === 'external-ai') return;
    const nextCheckpoint = mode === 'edited-source' && editedSourceText !== undefined ? { ...target, sourceText: editedSourceText } : target;
    const controller = new AbortController();
    abortRef.current = controller;
    setRetryingPartNumber(partNumber); setStructuringTotal(1); setRunningAi(true); onBusyChange(true);
    onTrackAction?.(mode === 'edited-source' ? 'listeningV2StudioInAppImportEditSourceRetry' : 'listeningV2StudioInAppImportRetryPart', { partNumber });
    try {
      const updated = await extractSingleListeningV2Part({
        checkpoint: nextCheckpoint, answerKeyText: answerKeyText.trim() || undefined, mode, deps: { signal: controller.signal },
        onProgress: (nextItem) => { if (mountedRef.current) setCheckpoints((prev) => replaceCheckpointByPart(prev, partNumber, nextItem)); },
      });
      if (!mountedRef.current) return;
      setCheckpoints((prev) => replaceCheckpointByPart(prev, partNumber, updated));
      if (controller.signal.aborted) toast.info('Structuring stopped.');
      else if (updated.status === 'ready') toast.success(`Part ${partNumber} extracted and ready.`);
      else toast.warning(`Part ${partNumber} still needs attention.`);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) { setRunningAi(false); setStructuringTotal(0); setRetryingPartNumber(null); onBusyChange(false); }
    }
  };

  return { processFile, handleRunExtraction, runSinglePartRecovery };
}

const InAppCenterStage: React.FC<{
  readonly isProcessing: boolean; readonly isResultStage: boolean; readonly allPartsReady: boolean; readonly isDragOver: boolean; readonly busy: boolean;
  readonly rawSourceText: string; readonly checkpoints: readonly ListeningV2ImportPartCheckpoint[]; readonly selectedParts: ReadonlySet<ListeningV2PartNumber>;
  readonly targetIntent: ListeningV2ImportTargetIntent; readonly readyCount: number; readonly readyQuestionCount: number; readonly totalMissingKeys: number;
  readonly detectedAudioscript: string | null; readonly mergedReadyIr: ListeningV2ImportIRv1 | null; readonly extractingFile: boolean; readonly runningAi: boolean;
  readonly fileOcrProgress: ListeningV2PdfOcrProgress | null; readonly sourceChannel: ListeningV2SourceChannel; readonly structuringTotal: number;
  readonly retryingPartNumber: ListeningV2PartNumber | null; readonly onDragState: (v: boolean) => void; readonly onDropFile: (file: File) => void;
  readonly onSourceChange: (val: string) => void; readonly onTogglePart: (p: ListeningV2PartNumber, checked: boolean) => void;
  readonly onRetryPart: (p: ListeningV2PartNumber) => void; readonly onEditSourceRetry: (p: ListeningV2PartNumber, edited: string) => void;
  readonly onCopyFixPrompt: (cp: ListeningV2ImportPartCheckpoint) => void; readonly onRouteExternal: (cp: ListeningV2ImportPartCheckpoint) => void;
  readonly onRecoverJson: (cardKey: string, partNumber: ListeningV2PartNumber, rawJson: string) => readonly ListeningV2ImportIssue[] | null; readonly onStop: () => void;
}> = ({
  isProcessing, isResultStage, allPartsReady, isDragOver, busy, rawSourceText, checkpoints, selectedParts, targetIntent,
  readyCount, readyQuestionCount, totalMissingKeys, detectedAudioscript, mergedReadyIr, extractingFile, runningAi,
  fileOcrProgress, sourceChannel, structuringTotal, retryingPartNumber, onDragState, onDropFile, onSourceChange,
  onTogglePart, onRetryPart, onEditSourceRetry, onCopyFixPrompt, onRouteExternal, onRecoverJson, onStop,
}) => (
  <div className={`lisv2-import-stage ${isProcessing ? 'is-processing' : ''}`}>
    <div className="lisv2-import-stage-content" aria-hidden={isProcessing ? 'true' : undefined}>
      {!isResultStage ? (
        <div
          className={`lisv2-import-dropzone ${isDragOver ? 'is-dragover' : ''}`}
          onDragOver={(e) => { e.preventDefault(); if (!busy) onDragState(true); }}
          onDragLeave={() => onDragState(false)}
          onDrop={(e) => { e.preventDefault(); onDragState(false); if (!busy && e.dataTransfer.files?.[0]) onDropFile(e.dataTransfer.files[0]); }}
        >
          <textarea
            data-testid="lisv2-inapp-source-input" aria-label="Raw Listening source text" rows={6}
            className="lisv2-studio-textarea lisv2-import-textarea lisv2-import-canvas-textarea"
            placeholder="Drop a file here or paste test text…"
            value={rawSourceText} disabled={busy} onChange={(e) => onSourceChange(e.target.value)}
          />
          {checkpoints.length > 0 && (
            <ListeningV2ImportPartStatusList
              mode="in-app" checkpoints={checkpoints} selectedParts={selectedParts} targetIntent={targetIntent} busy={busy}
              onTogglePart={onTogglePart} onRecoverJson={onRecoverJson}
            />
          )}
        </div>
      ) : (
        <div className="lisv2-import-result-stage">
          <ListeningV2ImportPartStatusList
            mode="in-app" checkpoints={checkpoints} selectedParts={selectedParts} targetIntent={targetIntent} busy={busy}
            onTogglePart={onTogglePart} onRetryPart={onRetryPart} onEditSourceRetry={onEditSourceRetry}
            onCopyFixPrompt={onCopyFixPrompt} onRouteExternal={onRouteExternal} onRecoverJson={onRecoverJson}
          />
          {allPartsReady && (
            <div role="status" data-testid="lisv2-inapp-ready-banner" className="lisv2-import-ready-card">
              <div className="lisv2-import-ready-copy">
                <strong className="lisv2-import-ready-headline">
                  {readyCount} part{readyCount === 1 ? '' : 's'} · {readyQuestionCount} question{readyQuestionCount === 1 ? '' : 's'} ready
                </strong>
                {totalMissingKeys > 0 && <span className="lisv2-import-ready-sub">Missing keys can be added in Studio after applying.</span>}
              </div>
              <div className="lisv2-import-inline-actions">
                {detectedAudioscript && (
                  <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid="lisv2-inapp-copy-audioscript-btn" onClick={() => void copyTextSafe(detectedAudioscript, 'Audioscript copied.', 'Could not copy audioscript.')}>
                    Copy audioscript
                  </button>
                )}
                {mergedReadyIr && (
                  <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid="lisv2-inapp-copy-json-btn" onClick={() => void copyTextSafe(JSON.stringify(mergedReadyIr, null, 2), 'Structured Listening V2 JSON copied.', 'Could not copy structured JSON.')}>
                    Copy JSON
                  </button>
                )}
              </div>
            </div>
          )}
          {!allPartsReady && detectedAudioscript && (
            <div data-testid="lisv2-inapp-audioscript-notice" className="lisv2-import-banner lisv2-import-banner-subtle">
              <span>Audioscript separated</span>
              <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid="lisv2-inapp-copy-audioscript-btn" onClick={() => void copyTextSafe(detectedAudioscript, 'Audioscript copied.', 'Could not copy audioscript.')}>
                Copy audioscript
              </button>
            </div>
          )}
        </div>
      )}
    </div>
    {isProcessing && (
      <ListeningV2ImportProgressOverlay
        extractingFile={extractingFile} runningAi={runningAi} fileOcrProgress={fileOcrProgress}
        lastUploadChannel={sourceChannel} structuringTotal={structuringTotal} retryingPartNumber={retryingPartNumber}
        checkpoints={checkpoints} onStop={onStop}
      />
    )}
  </div>
);

function useInAppImportState(targetIntent: ListeningV2ImportTargetIntent, onReadyCountChange: (count: number) => void) {
  const defaultPart: ListeningV2PartNumber = targetIntent.mode === 'slot' ? targetIntent.targetSlot : 1;
  const [rawSourceText, setRawSourceText] = useState('');
  const [sourceChannel, setSourceChannel] = useState<ListeningV2SourceChannel>('paste');
  const [answerKeyText, setAnswerKeyText] = useState('');
  const [answerKeyOrigin, setAnswerKeyOrigin] = useState<'none' | 'detected' | 'manual'>('none');
  const [answerKeyOpen, setAnswerKeyOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [detectedAudioscript, setDetectedAudioscript] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [extractingFile, setExtractingFile] = useState(false);
  const [fileOcrProgress, setFileOcrProgress] = useState<ListeningV2PdfOcrProgress | null>(null);
  const [runningAi, setRunningAi] = useState(false);
  const [structuringTotal, setStructuringTotal] = useState(0);
  const [retryingPartNumber, setRetryingPartNumber] = useState<ListeningV2PartNumber | null>(null);
  const [checkpoints, setCheckpoints] = useState<readonly ListeningV2ImportPartCheckpoint[]>([]);
  const [usedExplicitMultiPartHeadings, setUsedExplicitMultiPartHeadings] = useState(false);
  const [selectedParts, setSelectedParts] = useState<ReadonlySet<ListeningV2PartNumber>>(new Set([1, 2, 3, 4]));

  const readyCount = checkpoints.filter((c) => c.status === 'ready').length;
  useEffect(() => { onReadyCountChange(readyCount); }, [readyCount, onReadyCountChange]);

  const prevIntentKeyRef = useRef(`${targetIntent.mode}:${defaultPart}`);
  useEffect(() => {
    const intentKey = `${targetIntent.mode}:${defaultPart}`;
    if (prevIntentKeyRef.current === intentKey) return;
    prevIntentKeyRef.current = intentKey;
    if (extractingFile || runningAi || usedExplicitMultiPartHeadings || checkpoints.length === 0 || !rawSourceText.trim()) return;
    const built = buildCheckpointsFromSource(rawSourceText, targetIntent, sourceChannel, answerKeyOrigin === 'manual' ? answerKeyText : '');
    setCheckpoints(built.checkpoints); setSelectedParts(built.defaultSelected); setUsedExplicitMultiPartHeadings(built.usedExplicitMultiPartHeadings);
  }, [targetIntent, defaultPart, extractingFile, runningAi, usedExplicitMultiPartHeadings, checkpoints.length, rawSourceText, sourceChannel, answerKeyOrigin, answerKeyText]);

  return {
    rawSourceText, setRawSourceText, sourceChannel, setSourceChannel, answerKeyText, setAnswerKeyText,
    answerKeyOrigin, setAnswerKeyOrigin, answerKeyOpen, setAnswerKeyOpen, isDragOver, setIsDragOver,
    detectedAudioscript, setDetectedAudioscript, uploadedFileName, setUploadedFileName, fileError, setFileError,
    extractingFile, setExtractingFile, fileOcrProgress, setFileOcrProgress, runningAi, setRunningAi,
    structuringTotal, setStructuringTotal, retryingPartNumber, setRetryingPartNumber, checkpoints, setCheckpoints,
    setUsedExplicitMultiPartHeadings, selectedParts, setSelectedParts, readyCount,
  };
}

export const ListeningV2InAppImportTab: React.FC<ListeningV2InAppImportTabProps> = ({
  targetIntent, applying, onBusyChange, onReadyCountChange, onSwitchToExternal, onApplyIr, onTrackAction, onCancel,
}) => {
  const answerKeyFieldMeta = useMemo(() => getAnswerKeyFieldMeta(targetIntent), [targetIntent]);
  const abortRef = useRef<AbortController | null>(null);
  const fileAbortRef = useRef<AbortController | null>(null);
  const answerKeyBtnRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef(true);
  const s = useInAppImportState(targetIntent, onReadyCountChange);

  const isProcessing = s.extractingFile || s.runningAi;
  const busy = isProcessing || applying;
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; abortRef.current?.abort(); fileAbortRef.current?.abort(); }; }, []);

  const readyQuestionCount = s.checkpoints.reduce((sum, c) => sum + (c.status === 'ready' ? (c.questionCount ?? 0) : 0), 0);
  const totalMissingKeys = s.checkpoints.reduce((sum, c) => sum + (c.status === 'ready' ? (c.missingAnswerCount ?? 0) : 0), 0);
  const failedCount = s.checkpoints.filter((c) => c.status === 'failed').length;
  const routedExternalCount = s.checkpoints.filter((c) => c.routingHint?.route === 'external-ai' && c.status !== 'ready').length;
  const quotaHalted = s.checkpoints.some((c) => c.status === 'failed' && c.errorCode === 'ai_quota_exhausted');
  const mergedReadyIr = useMemo(() => mergeListeningV2CheckpointsToIR(s.checkpoints), [s.checkpoints]);

  const syncDetectedParts = (text: string, channel: ListeningV2SourceChannel, replaceDetectedKey: boolean) => {
    s.setFileError(null);
    const built = buildCheckpointsFromSource(text, targetIntent, channel, s.answerKeyOrigin === 'manual' ? s.answerKeyText : '');
    s.setCheckpoints(built.checkpoints); s.setSelectedParts(built.defaultSelected); s.setUsedExplicitMultiPartHeadings(built.usedExplicitMultiPartHeadings); s.setDetectedAudioscript(built.detectedAudioscript ?? null);
    if (replaceDetectedKey && s.answerKeyOrigin !== 'manual') {
      s.setAnswerKeyText(built.detectedAnswerKey ?? ''); s.setAnswerKeyOrigin(built.detectedAnswerKey ? 'detected' : 'none');
    }
    return built;
  };

  const { processFile, handleRunExtraction, runSinglePartRecovery } = useInAppImportRunners({
    busy, rawSourceText: s.rawSourceText, sourceChannel: s.sourceChannel, answerKeyText: s.answerKeyText, answerKeyOrigin: s.answerKeyOrigin,
    checkpoints: s.checkpoints, selectedParts: s.selectedParts, mountedRef, abortRef, fileAbortRef,
    setCheckpoints: s.setCheckpoints, setFileError: s.setFileError, setFileOcrProgress: s.setFileOcrProgress,
    setExtractingFile: s.setExtractingFile, setRunningAi: s.setRunningAi, setStructuringTotal: s.setStructuringTotal,
    setRetryingPartNumber: s.setRetryingPartNumber, setUploadedFileName: s.setUploadedFileName,
    setSourceChannel: s.setSourceChannel, setRawSourceText: s.setRawSourceText, syncDetectedParts, onBusyChange, onTrackAction,
  });

  const handleSourceChange = (value: string) => {
    s.setFileError(null); s.setUploadedFileName(null); s.setRawSourceText(value); s.setSourceChannel('paste');
    if (!value.trim()) {
      s.setCheckpoints([]); s.setUsedExplicitMultiPartHeadings(false); s.setDetectedAudioscript(null);
      if (s.answerKeyOrigin === 'detected') { s.setAnswerKeyText(''); s.setAnswerKeyOrigin('none'); }
      return;
    }
    syncDetectedParts(value, 'paste', s.answerKeyOrigin !== 'manual');
  };

  const handleClearFile = () => { handleSourceChange(''); };

  const handleRecoverJson = (_cardKey: string, partNumber: ListeningV2PartNumber, rawJson: string) => {
    const target = s.checkpoints.find((c) => c.partNumber === partNumber);
    if (!target) return null;
    const res = applyExternalJsonToPartCheckpoint(target, rawJson, s.answerKeyText.trim() || undefined, s.checkpoints);
    if (!res.ok) return res.errors;
    s.setCheckpoints((prev) => replaceCheckpointByPart(prev, partNumber, res.checkpoint));
    onTrackAction?.('listeningV2StudioInAppImportRecoverJson', { partNumber });
    toast.success(`Part ${partNumber} recovered from External AI JSON.`);
    return null;
  };

  const isResultStage = s.readyCount > 0 || failedCount > 0 || routedExternalCount > 0;
  const allPartsReady = isResultStage && failedCount === 0 && routedExternalCount === 0 && s.readyCount > 0;
  const hasSelectedPending = s.checkpoints.some((c) => s.selectedParts.has(c.partNumber) && c.routingHint?.route !== 'external-ai' && c.status === 'pending');
  const showRun = hasSelectedPending || (!isResultStage && Boolean(s.rawSourceText.trim()));
  const answerKeyStatus = s.answerKeyText.trim() ? (s.answerKeyOrigin === 'detected' ? 'detected' : 'added') : null;

  return (
    <div data-testid="lisv2-inapp-import-tab" className="lisv2-import-stack">
      <InAppTopActionBar
        busy={busy} extractingFile={s.extractingFile} runningAi={s.runningAi} uploadedFileName={s.uploadedFileName}
        answerKeyStatus={answerKeyStatus} answerKeyOpen={s.answerKeyOpen} answerKeyBtnRef={answerKeyBtnRef}
        onFileInputChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void processFile(file); }}
        onClearFile={handleClearFile} onToggleAnswerKey={() => s.setAnswerKeyOpen((prev) => !prev)}
      />
      <ListeningV2AnswerKeyPopover
        open={s.answerKeyOpen} onClose={() => s.setAnswerKeyOpen(false)} anchorRef={answerKeyBtnRef}
        label={answerKeyFieldMeta.label} placeholder={answerKeyFieldMeta.placeholder} value={s.answerKeyText} busy={busy}
        onChange={(v) => { s.setAnswerKeyText(v); s.setAnswerKeyOrigin(v.trim() ? 'manual' : 'none'); s.setCheckpoints((prev) => resetStaleCheckpointsWithAnswerKey(prev, v, targetIntent.mode === 'slot')); }}
      />
      {s.fileError && (
        <div role="alert" data-testid="lisv2-inapp-file-error" className="lisv2-import-banner lisv2-import-banner-danger">
          <span>{s.fileError}</span>
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid="lisv2-inapp-file-error-external-btn" onClick={() => { onTrackAction?.('listeningV2StudioImportRouteExternal', { reason: 'file_extract_failed' }); onSwitchToExternal(); }}>External AI</button>
        </div>
      )}
      {quotaHalted && (
        <div role="alert" data-testid="lisv2-inapp-quota-halt-banner" className="lisv2-import-banner lisv2-import-banner-warn">
          <span>Daily AI limit reached ({s.readyCount} ready kept)</span>
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" data-testid="lisv2-inapp-quota-external-btn" onClick={() => { onTrackAction?.('listeningV2StudioImportRouteExternal', { reason: 'quota_exhausted' }); onSwitchToExternal(); }}>External AI</button>
        </div>
      )}
      <InAppCenterStage
        isProcessing={isProcessing} isResultStage={isResultStage} allPartsReady={allPartsReady} isDragOver={s.isDragOver}
        busy={busy} rawSourceText={s.rawSourceText} checkpoints={s.checkpoints} selectedParts={s.selectedParts}
        targetIntent={targetIntent} readyCount={s.readyCount} readyQuestionCount={readyQuestionCount}
        totalMissingKeys={totalMissingKeys} detectedAudioscript={s.detectedAudioscript} mergedReadyIr={mergedReadyIr}
        extractingFile={s.extractingFile} runningAi={s.runningAi} fileOcrProgress={s.fileOcrProgress}
        sourceChannel={s.sourceChannel} structuringTotal={s.structuringTotal} retryingPartNumber={s.retryingPartNumber}
        onDragState={s.setIsDragOver} onDropFile={(file) => void processFile(file)} onSourceChange={handleSourceChange}
        onTogglePart={(p, checked) => { const next = new Set(s.selectedParts); if (checked) next.add(p); else next.delete(p); s.setSelectedParts(next); }}
        onRetryPart={(p) => void runSinglePartRecovery(p, 'manual-retry')}
        onEditSourceRetry={(p, edited) => void runSinglePartRecovery(p, 'edited-source', edited)}
        onCopyFixPrompt={(cp) => { onTrackAction?.('listeningV2StudioImportFixPromptCopy', { partNumber: cp.partNumber, tab: 'in-app' }); void copyTextSafe(buildListeningV2FixPrompt({ partNumber: cp.partNumber, issues: cp.issues ?? [], expectedQuestions: cp.expectedRange }), `Fix prompt for Part ${cp.partNumber} copied.`, 'Could not copy fix prompt.'); }}
        onRouteExternal={(cp) => onTrackAction?.('listeningV2StudioImportRouteExternal', { partNumber: cp.partNumber, code: cp.routingHint?.code })}
        onRecoverJson={handleRecoverJson} onStop={() => { if (s.extractingFile) fileAbortRef.current?.abort(); else abortRef.current?.abort(); }}
      />
      <div className="lisv2-import-footer">
        <button type="button" className="lisv2-studio-btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <div className="lisv2-import-footer-actions">
          {showRun && <button type="button" className="lisv2-studio-btn" data-testid="lisv2-inapp-run-btn" disabled={busy || (!hasSelectedPending && !s.rawSourceText.trim())} onClick={() => void handleRunExtraction()}>{s.runningAi ? 'Extracting…' : 'Extract'}</button>}
          <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" data-testid="lisv2-inapp-apply-btn" disabled={busy || !mergedReadyIr} onClick={() => { if (mergedReadyIr) void onApplyIr(mergedReadyIr, 'in-app-ai', s.checkpoints.flatMap((c) => c.warnings ?? []), failedCount > 0 || s.readyCount < s.checkpoints.length); }}>{applying ? 'Applying…' : `Apply (${s.readyCount})`}</button>
        </div>
      </div>
    </div>
  );
};
