import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IconUpload } from '@tabler/icons-react';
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

function getAnswerKeyFieldMeta(targetIntent: ListeningV2ImportTargetIntent): {
  readonly label: string;
  readonly placeholder: string;
} {
  if (targetIntent.mode === 'slot') {
    const { start, end } = getIeltsPartPriorRange(targetIntent.targetSlot);
    return {
      label: `Optional Part ${targetIntent.targetSlot} Answer Key (Q${start}–${end})`,
      placeholder: `${start}. Taylor\n${start + 1}. Deluxe`,
    };
  }
  if (targetIntent.mode === 'standalone-part') {
    return {
      label: 'Optional Part 1 Answer Key (Q1–10)',
      placeholder: '1. Taylor\n2. Deluxe',
    };
  }
  return {
    label: 'Optional Full Test Answer Key (Q1–40)',
    placeholder: '1. Taylor\n2. Deluxe\n11. B\n31. climate',
  };
}

function computeScopedAnswerKeyForCheckpoint(
  checkpoint: Pick<ListeningV2ImportPartCheckpoint, 'partNumber' | 'expectedRange'>,
  answerKeyText: string,
  totalParts: number,
  scopeSinglePartToPriorRange: boolean,
): string | undefined {
  const trimmed = answerKeyText.trim();
  if (!trimmed) return undefined;
  if (checkpoint.expectedRange) {
    return filterAnswerKeyRowsForRange(trimmed, checkpoint.expectedRange);
  }
  if (totalParts > 1) {
    return filterAnswerKeyRowsForRange(trimmed, getIeltsPartPriorRange(checkpoint.partNumber));
  }
  if (scopeSinglePartToPriorRange) {
    const priorScoped = filterAnswerKeyRowsForRange(trimmed, getIeltsPartPriorRange(checkpoint.partNumber));
    return priorScoped ?? trimmed;
  }
  return filterAnswerKeyRowsForRange(trimmed, null);
}

function buildCheckpointsFromSource(
  rawText: string,
  targetIntent: ListeningV2ImportTargetIntent,
  sourceChannel: ListeningV2SourceChannel,
  existingAnswerKey: string,
) {
  const defaultPartNumber: ListeningV2PartNumber = targetIntent.mode === 'slot' ? targetIntent.targetSlot : 1;
  const scopeSinglePartToPriorRange = targetIntent.mode === 'slot';
  const analysis = analyzeListeningV2Source(rawText, {
    defaultPartNumber,
    sourceChannel,
    externalAnswerKeyText: existingAnswerKey.trim() || undefined,
    scopeSinglePartToPriorRange,
  });
  const checkpoints: ListeningV2ImportPartCheckpoint[] = analysis.parts.map((part, idx) => ({
    cardId: `inapp-${idx}-p${part.partNumber}`,
    partNumber: part.partNumber, sourceText: part.text, status: 'pending', attempts: 0,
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
    checkpoints,
    defaultSelected,
    detectedAnswerKey: analysis.answerKeyZone,
    detectedAudioscript: analysis.audioscriptZone,
    usedExplicitMultiPartHeadings: analysis.usedExplicitHeadings && analysis.parts.length > 1,
  };
}

function reassignCheckpointPart(checkpoints: readonly ListeningV2ImportPartCheckpoint[], selectedParts: ReadonlySet<ListeningV2PartNumber>, from: ListeningV2PartNumber, to: ListeningV2PartNumber) {
  if (checkpoints.some((other) => other.partNumber === to)) return null;
  const nextSelected = new Set(selectedParts);
  if (nextSelected.delete(from)) nextSelected.add(to);
  return { checkpoints: checkpoints.map((item) => (item.partNumber === from ? { ...item, partNumber: to } : item)), selectedParts: nextSelected };
}

function resetStaleCheckpointsWithAnswerKey(
  prev: readonly ListeningV2ImportPartCheckpoint[],
  answerKeyText: string,
  scopeSinglePartToPriorRange: boolean,
): readonly ListeningV2ImportPartCheckpoint[] {
  return prev.map((cp) => {
    const filteredAnswerKey = computeScopedAnswerKeyForCheckpoint(
      cp,
      answerKeyText,
      prev.length,
      scopeSinglePartToPriorRange,
    );
    const base = cp.status === 'ready' || cp.status === 'failed'
      ? {
          cardId: cp.cardId,
          partNumber: cp.partNumber,
          sourceText: cp.sourceText,
          status: 'pending' as const,
          attempts: 0,
          expectedRange: cp.expectedRange,
          routingHint: cp.routingHint,
        }
      : { ...cp };
    if (filteredAnswerKey) {
      return { ...base, filteredAnswerKey };
    }
    const { filteredAnswerKey: _removed, ...withoutKey } = base;
    return withoutKey;
  });
}

const InAppSourceCard: React.FC<{
  readonly busy: boolean;
  readonly extractingFile: boolean;
  readonly runningAi: boolean;
  readonly fileOcrProgress: ListeningV2PdfOcrProgress | null;
  readonly structuringTotal: number;
  readonly uploadedFileName: string | null;
  readonly fileError: string | null;
  readonly rawSourceText: string;
  readonly stagedCount: number;
  readonly detectedAudioscript: string | null;
  readonly quotaHalted: boolean;
  readonly readyCount: number;
  readonly readyQuestionCount: number;
  readonly canCopyReadyJson: boolean;
  readonly answerKeyText: string;
  readonly answerKeyLabel: string;
  readonly answerKeyPlaceholder: string;
  readonly onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  readonly onStopFileOcr: () => void;
  readonly onStopStructuring: () => void;
  readonly onCopyReadyJson: () => void;
  readonly onSourceChange: (value: string) => void;
  readonly onDetectParts: () => void;
  readonly onAnswerKeyChange: (value: string) => void;
  readonly onQuotaSwitchExternal: () => void;
  readonly onFileErrorSwitchExternal: () => void;
}> = ({
  busy, extractingFile, runningAi, fileOcrProgress, structuringTotal, uploadedFileName, fileError, rawSourceText,
  stagedCount, detectedAudioscript, quotaHalted, readyCount, readyQuestionCount, canCopyReadyJson,
  answerKeyText, answerKeyLabel, answerKeyPlaceholder, onFileChange, onStopFileOcr, onStopStructuring,
  onCopyReadyJson, onSourceChange, onDetectParts, onAnswerKeyChange, onQuotaSwitchExternal, onFileErrorSwitchExternal,
}) => (
  <>
    <div className="lisv2-studio-subcard" style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
        <span style={{ fontWeight: 600, fontSize: '0.8125rem' }}>Source File (.txt, .md, .docx, .pdf)</span>
        <div className="lisv2-file-picker">
          <input
            id="lisv2-inapp-file-input"
            data-testid="lisv2-inapp-file-input"
            className="lisv2-sr-only"
            type="file"
            accept={getFileInputAccept()}
            disabled={busy}
            onChange={onFileChange}
          />
          <label
            htmlFor="lisv2-inapp-file-input"
            className="lisv2-file-silver-btn"
            data-testid="lisv2-inapp-file-trigger"
            data-disabled={busy ? 'true' : undefined}
          >
            <IconUpload size={15} stroke={1.9} aria-hidden="true" />
            <span>{extractingFile ? 'Reading file…' : runningAi ? 'Structuring…' : uploadedFileName ? 'Change file' : 'Choose file'}</span>
          </label>
        </div>
      </div>
      {extractingFile && fileOcrProgress && (
        <div
          role="status"
          aria-live="polite"
          data-testid="lisv2-inapp-ocr-progress"
          className="lisv2-studio-row"
          style={{ justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.75rem', color: 'var(--accent-text)' }}
        >
          <span>
            Step 1/2 · Reading scanned PDF with AI (page {fileOcrProgress.currentPage} of {fileOcrProgress.totalPages})…
          </span>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            data-testid="lisv2-inapp-ocr-stop-btn"
            onClick={onStopFileOcr}
          >
            Stop
          </button>
        </div>
      )}
      {!extractingFile && runningAi && (
        <div
          role="status"
          aria-live="polite"
          data-testid="lisv2-inapp-structuring-progress"
          className="lisv2-studio-row"
          style={{ justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.75rem', color: 'var(--accent-text)' }}
        >
          <span>
            Structuring Listening Parts for Studio ({readyCount} of {Math.max(structuringTotal, stagedCount, 1)} ready)…
          </span>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            data-testid="lisv2-inapp-structuring-stop-btn"
            onClick={onStopStructuring}
          >
            Stop
          </button>
        </div>
      )}
      {!busy && readyCount > 0 && canCopyReadyJson && (
        <div
          role="status"
          data-testid="lisv2-inapp-ready-banner"
          className="lisv2-studio-row"
          style={{
            justifyContent: 'space-between',
            gap: '0.5rem',
            flexWrap: 'wrap',
            padding: '0.45rem 0.6rem',
            borderRadius: '6px',
            background: 'var(--accent-wash)',
            border: '1px solid var(--hairline)',
            fontSize: '0.75rem',
            color: 'var(--accent-text)',
          }}
        >
          <span>
            <strong>Ready for Studio:</strong> {readyCount} Part(s) ({readyQuestionCount} question{readyQuestionCount === 1 ? '' : 's'}) structured. Click <strong>Apply Ready Parts ({readyCount})</strong> below.
          </span>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            data-testid="lisv2-inapp-copy-json-btn"
            onClick={onCopyReadyJson}
          >
            Copy JSON
          </button>
        </div>
      )}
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
      <label htmlFor="lisv2-inapp-answer-key" style={{ fontWeight: 600, fontSize: '0.8125rem' }}>{answerKeyLabel}</label>
      <textarea id="lisv2-inapp-answer-key" data-testid="lisv2-inapp-answer-key-input" rows={3} className="lisv2-studio-textarea" style={{ fontSize: '0.75rem', fontFamily: 'monospace' }} placeholder={answerKeyPlaceholder} value={answerKeyText} disabled={busy} onChange={(e) => onAnswerKeyChange(e.target.value)} />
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
  const scopeSinglePartToPriorRange = targetIntent.mode === 'slot';
  const answerKeyFieldMeta = useMemo(() => getAnswerKeyFieldMeta(targetIntent), [targetIntent]);
  const abortRef = useRef<AbortController | null>(null);
  const fileAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const [rawSourceText, setRawSourceText] = useState('');
  const [sourceChannel, setSourceChannel] = useState<ListeningV2SourceChannel>('paste');
  const [answerKeyText, setAnswerKeyText] = useState('');
  const [answerKeyOrigin, setAnswerKeyOrigin] = useState<'none' | 'detected' | 'manual'>('none');
  const [detectedAudioscript, setDetectedAudioscript] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [extractingFile, setExtractingFile] = useState(false);
  const [fileOcrProgress, setFileOcrProgress] = useState<ListeningV2PdfOcrProgress | null>(null);
  const [runningAi, setRunningAi] = useState(false);
  const [structuringTotal, setStructuringTotal] = useState(0);
  const [checkpoints, setCheckpoints] = useState<readonly ListeningV2ImportPartCheckpoint[]>([]);
  const [usedExplicitMultiPartHeadings, setUsedExplicitMultiPartHeadings] = useState(false);
  const [selectedParts, setSelectedParts] = useState<ReadonlySet<ListeningV2PartNumber>>(new Set([1, 2, 3, 4]));
  const busy = extractingFile || runningAi || applying;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      fileAbortRef.current?.abort();
    };
  }, []);

  const readyCount = checkpoints.filter((c) => c.status === 'ready').length;
  const readyQuestionCount = checkpoints.reduce((sum, c) => sum + (c.status === 'ready' ? (c.questionCount ?? 0) : 0), 0);
  const failedCount = checkpoints.filter((c) => c.status === 'failed').length;
  const quotaHalted = checkpoints.some((c) => c.status === 'failed' && c.errorCode === 'ai_quota_exhausted');
  const mergedReadyIr = useMemo(() => mergeListeningV2CheckpointsToIR(checkpoints), [checkpoints]);
  useEffect(() => { onReadyCountChange(readyCount); }, [readyCount, onReadyCountChange]);

  // Keep staged single-part checkpoints and filtered answer key aligned when targetIntent changes
  const prevIntentKeyRef = useRef(`${targetIntent.mode}:${defaultPart}`);
  useEffect(() => {
    const intentKey = `${targetIntent.mode}:${defaultPart}`;
    if (prevIntentKeyRef.current === intentKey) return;
    prevIntentKeyRef.current = intentKey;
    if (busy || usedExplicitMultiPartHeadings || checkpoints.length === 0 || !rawSourceText.trim()) return;
    const built = buildCheckpointsFromSource(rawSourceText, targetIntent, sourceChannel, answerKeyOrigin === 'manual' ? answerKeyText : '');
    setCheckpoints(built.checkpoints); setSelectedParts(built.defaultSelected); setUsedExplicitMultiPartHeadings(built.usedExplicitMultiPartHeadings);
  }, [targetIntent, defaultPart, busy, usedExplicitMultiPartHeadings, checkpoints.length, rawSourceText, sourceChannel, answerKeyOrigin, answerKeyText]);

  const syncDetectedParts = (text: string, channel: ListeningV2SourceChannel, replaceDetectedKey: boolean, trackManual = false) => {
    setFileError(null);
    const built = buildCheckpointsFromSource(text, targetIntent, channel, answerKeyOrigin === 'manual' ? answerKeyText : '');
    setCheckpoints(built.checkpoints); setSelectedParts(built.defaultSelected); setUsedExplicitMultiPartHeadings(built.usedExplicitMultiPartHeadings); setDetectedAudioscript(built.detectedAudioscript ?? null);
    if (replaceDetectedKey && answerKeyOrigin !== 'manual') {
      setAnswerKeyText(built.detectedAnswerKey ?? ''); setAnswerKeyOrigin(built.detectedAnswerKey ? 'detected' : 'none');
    }
    if (trackManual) onTrackAction?.('listeningV2StudioInAppImportDetectParts', { partCount: built.checkpoints.length });
    return built;
  };

  const runStructuringSequence = async (
    toRun: readonly ListeningV2ImportPartCheckpoint[],
    effectiveKey: string | undefined,
  ) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setStructuringTotal(toRun.length);
    setRunningAi(true);
    onBusyChange(true);
    onTrackAction?.('listeningV2StudioInAppImportRun', { partCount: toRun.length, hasAnswerKey: Boolean(effectiveKey) });
    try {
      const updated = await runListeningV2SequentialImport({
        checkpoints: toRun, answerKeyText: effectiveKey, deps: { signal: controller.signal },
        onCheckpointUpdate: (nextSel) => {
          if (mountedRef.current) setCheckpoints((prev) => mergeUpdatedCheckpoints(prev, nextSel));
        },
      });
      if (!mountedRef.current) return;
      setCheckpoints((prev) => mergeUpdatedCheckpoints(prev, updated));
      if (controller.signal.aborted) {
        const okC = updated.filter((c) => c.status === 'ready').length;
        toast.info(okC > 0 ? `Structuring stopped. ${okC} ready Part(s) preserved.` : 'Structuring stopped.');
      } else {
        announceExtractionOutcome(updated, onTrackAction);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) {
        setRunningAi(false); setStructuringTotal(0); onBusyChange(false);
      }
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = event.currentTarget;
    const file = inputEl.files?.[0];
    if (!file) return;
    fileAbortRef.current?.abort();
    const controller = new AbortController();
    fileAbortRef.current = controller;
    setFileError(null); setFileOcrProgress(null); setExtractingFile(true); onBusyChange(true);
    let handedOffToStructuring = false;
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
      if (result.channel === 'pdf-ocr') {
        const effectiveKey = (answerKeyOrigin === 'manual' ? answerKeyText.trim() : '') || built.detectedAnswerKey || undefined;
        const toRun = built.checkpoints.filter((c) => built.defaultSelected.has(c.partNumber) && c.routingHint?.route !== 'external-ai');
        if (toRun.length > 0) {
          handedOffToStructuring = true;
          if (fileAbortRef.current === controller) fileAbortRef.current = null;
          setFileOcrProgress(null); setExtractingFile(false);
          await runStructuringSequence(toRun, effectiveKey);
          return;
        }
      }
      toast.success(result.channel === 'pdf-ocr' && result.ocrPageCount
        ? `Extracted text from "${file.name}" (${result.ocrPageCount} scanned page(s) read with AI).`
        : `Extracted text from "${file.name}".`);
    } finally {
      if (fileAbortRef.current === controller) fileAbortRef.current = null;
      if (mountedRef.current && !handedOffToStructuring) {
        setFileOcrProgress(null); setExtractingFile(false); onBusyChange(false);
      }
      inputEl.value = '';
    }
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
    await runStructuringSequence(toRun, effectiveKey);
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
      <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>Upload a <code>.txt</code>, <code>.md</code>, <code>.docx</code> (tables preserved), or <code>.pdf</code> (text or scanned), or paste raw text. Audioscripts are separated automatically.</p>
      <InAppSourceCard
        busy={busy}
        extractingFile={extractingFile}
        runningAi={runningAi}
        fileOcrProgress={fileOcrProgress}
        structuringTotal={structuringTotal}
        uploadedFileName={uploadedFileName}
        fileError={fileError}
        rawSourceText={rawSourceText}
        stagedCount={checkpoints.length}
        detectedAudioscript={detectedAudioscript}
        quotaHalted={quotaHalted}
        readyCount={readyCount}
        readyQuestionCount={readyQuestionCount}
        canCopyReadyJson={Boolean(mergedReadyIr)}
        answerKeyText={answerKeyText}
        answerKeyLabel={answerKeyFieldMeta.label}
        answerKeyPlaceholder={answerKeyFieldMeta.placeholder}
        onFileChange={(e) => void handleFileChange(e)}
        onStopFileOcr={() => fileAbortRef.current?.abort()}
        onStopStructuring={() => abortRef.current?.abort()}
        onCopyReadyJson={() => {
          if (!mergedReadyIr) return;
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(JSON.stringify(mergedReadyIr, null, 2))
              .then(() => toast.success('Structured Listening V2 JSON copied to clipboard.'))
              .catch(() => toast.error('Could not copy structured JSON.'));
          } else {
            toast.error('Clipboard access is unavailable.');
          }
        }}
        onSourceChange={(v) => { setFileError(null); setRawSourceText(v); setSourceChannel('paste'); if (checkpoints.length > 0) setCheckpoints([]); setUsedExplicitMultiPartHeadings(false); setDetectedAudioscript(null); if (answerKeyOrigin === 'detected') { setAnswerKeyText(''); setAnswerKeyOrigin('none'); } }}
        onDetectParts={() => syncDetectedParts(rawSourceText, sourceChannel, answerKeyOrigin !== 'manual', true)}
        onAnswerKeyChange={(v) => { setAnswerKeyText(v); setAnswerKeyOrigin(v.trim() ? 'manual' : 'none'); setCheckpoints((prev) => resetStaleCheckpointsWithAnswerKey(prev, v, scopeSinglePartToPriorRange)); }}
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
