import { useEffect, useMemo, useRef, useState } from 'react';
import { useClipboard } from '../../../core/platform/hooks/useClipboard';
import { toast } from '../../modern/ToastNotification';
import type { ReadingV2Document, ReadingV2DocumentId, ReadingV2DraftRecord } from '../../../types/readingV2.types';
import { READING_V2_EXTERNAL_AI_PROMPT } from '../../../services/reading-v2/readingV2ExternalAiPrompt.service';
import {
  generateReadingV2AutoImportCandidate,
  type ReadingV2AutoImportDiagnostic,
} from '../../../services/reading-v2/readingV2AutoImport.service';
import {
  createReadingV2ImportCandidateFromText,
  normalizeReadingV2ImportCandidate,
  resolveReadingV2ImportReview,
  type ReadingV2ImportCandidate,
} from '../../../services/reading-v2/readingV2ImportNormalization.service';
import {
  createReadingV2AuthoringSourceRecord,
  createReadingV2ImportAuthoringContext,
  type ReadingV2AuthoringSourceRecord,
} from '../../../services/reading-v2/readingV2AuthoringQuality.service';
import { countReadingV2QuestionSlots } from '../../../services/reading-v2/readingV2Numbering.service';

export interface ReadingV2StudioImportApplyPayload {
  readonly document: ReadingV2Document;
  readonly authoringContext: NonNullable<ReadingV2DraftRecord['authoringContext']>;
  readonly sourceRecord: ReadingV2AuthoringSourceRecord;
  readonly importMode: 'auto' | 'structured';
  readonly passageCount: number;
  readonly questionCount: number;
}

export interface ReadingV2ImportModalProps {
  readonly open: boolean;
  readonly existingQuestionCount: number;
  readonly hasExistingContent?: boolean;
  readonly materialKind?: string;
  readonly ownerId: string;
  readonly currentDocumentId: ReadingV2DocumentId;
  readonly onApplyImport: (payload: ReadingV2StudioImportApplyPayload) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onClose: () => void;
}

interface PreparedImportPreview {
  readonly candidate: ReadingV2ImportCandidate;
  readonly document: ReadingV2Document;
  readonly passageCount: number;
  readonly questionCount: number;
  readonly warnings: readonly string[];
  readonly importMode: 'auto' | 'structured';
}

const createSourceId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `import-${crypto.randomUUID()}`
    : `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function prepareCandidatePreview(
  candidate: ReadingV2ImportCandidate,
  importMode: 'auto' | 'structured',
  currentDocumentId: ReadingV2DocumentId,
): PreparedImportPreview {
  const normalized = normalizeReadingV2ImportCandidate(candidate);
  const resolved = importMode === 'auto' ? resolveReadingV2ImportReview(normalized.document) : normalized.document;
  const document: ReadingV2Document = { ...resolved, documentId: currentDocumentId };
  return {
    candidate,
    document,
    passageCount: document.sectionIds.length,
    questionCount: countReadingV2QuestionSlots(Object.values(document.interactions)),
    warnings: [...candidate.uncertaintyMarkers, ...candidate.publishBlockingPlaceholders],
    importMode,
  };
}

export function ReadingV2ImportModal({
  open,
  existingQuestionCount,
  hasExistingContent,
  materialKind,
  ownerId,
  currentDocumentId,
  onApplyImport,
  onTrackAction,
  onClose,
}: ReadingV2ImportModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);
  const autoRunningRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const { writeText } = useClipboard();

  const [activeTab, setActiveTab] = useState<'auto' | 'structured'>('auto');
  const [autoRawText, setAutoRawText] = useState('');
  const [autoSourceName, setAutoSourceName] = useState('');
  const [autoRunning, setAutoRunning] = useState(false);
  autoRunningRef.current = autoRunning;
  const [autoError, setAutoError] = useState<string | null>(null);
  const [autoDiagnostics, setAutoDiagnostics] = useState<readonly ReadingV2AutoImportDiagnostic[]>([]);
  const [autoPreview, setAutoPreview] = useState<PreparedImportPreview | null>(null);
  const [structuredText, setStructuredText] = useState('');
  const [structuredAnswerKey, setStructuredAnswerKey] = useState('');
  const [structuredError, setStructuredError] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  useEffect(() => {
    requestSeqRef.current += 1;
    if (!open) return undefined;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let active = true;
    setActiveTab('auto');
    setAutoRawText('');
    setAutoSourceName('');
    setAutoRunning(false);
    setAutoError(null);
    setAutoDiagnostics([]);
    setAutoPreview(null);
    setStructuredText('');
    setStructuredAnswerKey('');
    setStructuredError(null);
    setConfirmReplace(false);
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!active) return;
      if (event.key === 'Escape' && !autoRunningRef.current) { event.stopPropagation(); onCloseRef.current(); return; }
      if (event.key !== 'Tab') return;
      const root = panelRef.current;
      if (!root) return;
      const focusables = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])'));
      if (focusables.length === 0) { event.preventDefault(); return; }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const idx = focusables.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && idx <= 0) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (idx === -1 || idx === focusables.length - 1)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      active = false;
      requestSeqRef.current += 1;
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [open, currentDocumentId]);

  const structuredPreview = useMemo<{ preview: PreparedImportPreview | null; error: string | null }>(() => {
    const trimmed = structuredText.trim();
    if (!trimmed) return { preview: null, error: null };
    try {
      const candidate = createReadingV2ImportCandidateFromText({
        text: trimmed,
        answerKeyText: structuredAnswerKey.trim() || undefined,
        sourceKind: 'pasted-text',
      });
      return { preview: prepareCandidatePreview(candidate, 'structured', currentDocumentId), error: null };
    } catch (error) {
      return {
        preview: null,
        error: error instanceof Error ? error.message : 'Could not parse the structured AI output.',
      };
    }
  }, [structuredText, structuredAnswerKey, currentDocumentId]);

  if (!open) return null;

  const activePreview = activeTab === 'auto' ? autoPreview : structuredPreview.preview;
  const standaloneMultiPassageError = materialKind === 'reading-passage' && activePreview && activePreview.passageCount > 1
    ? 'Standalone Reading Passages can only import a single passage. Use a Full Reading Test for multi-passage imports.'
    : null;
  const needsReplaceConfirm = Boolean(hasExistingContent || existingQuestionCount > 0);
  const canApply = Boolean(activePreview) && !standaloneMultiPassageError && !autoRunning && (!needsReplaceConfirm || confirmReplace);

  const handleCopyPrompt = async () => {
    const copied = await writeText(READING_V2_EXTERNAL_AI_PROMPT);
    onTrackAction?.('importMaterial', { outcome: copied ? 'copy-prompt-success' : 'copy-prompt-failure' });
    if (copied) toast.success('External AI import prompt copied to clipboard.');
    else toast.error('Clipboard access is unavailable. Expand "View prompt text" below to copy manually.');
  };

  const handleRunAutoImport = async () => {
    const rawTestText = autoRawText.trim();
    if (!rawTestText) {
      setAutoError('Paste raw Reading test text before running Auto Import.');
      return;
    }
    const reqId = requestSeqRef.current + 1;
    requestSeqRef.current = reqId;
    setAutoRunning(true);
    setAutoError(null);
    setAutoDiagnostics([]);
    setAutoPreview(null);
    setConfirmReplace(false);
    onTrackAction?.('importMaterial', { outcome: 'auto-import-run', sourceLength: rawTestText.length });

    try {
      const result = await generateReadingV2AutoImportCandidate(
        { rawTestText, sourceName: autoSourceName.trim() || undefined },
        { pipelineLane: 'v4-full-doc', forceV4Pipeline: true },
      );
      if (requestSeqRef.current !== reqId) return;
      setAutoDiagnostics(result.diagnostics ?? []);
      if (!result.success || !result.candidate) {
        const message = result.error ?? 'Auto Import could not process this reading text.';
        setAutoError(message);
        toast.error(message);
        return;
      }
      setAutoPreview(prepareCandidatePreview(result.candidate, 'auto', currentDocumentId));
    } catch (error) {
      if (requestSeqRef.current !== reqId) return;
      const message = error instanceof Error ? error.message : 'Auto Import failed unexpectedly.';
      setAutoError(message);
      toast.error(message);
    } finally {
      if (requestSeqRef.current === reqId) setAutoRunning(false);
    }
  };

  const handleApply = () => {
    if (!activePreview || !canApply) return;
    try {
      const sourceId = createSourceId();
      const sourceRecord = createReadingV2AuthoringSourceRecord({
        sourceId,
        ownerId: ownerId || 'teacher',
        createdAt: new Date().toISOString(),
        candidate: activePreview.candidate,
      });
      const authoringContext = createReadingV2ImportAuthoringContext({
        sourceId,
        candidate: activePreview.candidate,
        document: activePreview.document,
      });
      onApplyImport({
        document: activePreview.document,
        authoringContext,
        sourceRecord,
        importMode: activePreview.importMode,
        passageCount: activePreview.passageCount,
        questionCount: activePreview.questionCount,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not apply the imported draft.';
      if (activeTab === 'auto') setAutoError(message);
      else setStructuredError(message);
      toast.error(message);
    }
  };

  const autoWarningCount = autoDiagnostics.filter((d) => d.severity === 'warning').length;

  return (
    <div className="rv2-modal-backdrop" role="dialog" aria-modal="true" aria-label="Import Reading Content" onClick={() => { if (!autoRunning) onClose(); }}>
      <div ref={panelRef} className="rv2-modal rv2-import-modal" data-testid="rv2-import-modal" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <div className="rv2-modal-header">
          <h2>Import Reading Content</h2>
          <button type="button" className="rv2-soft-btn is-xs is-outlined" data-testid="rv2-import-close-btn" disabled={autoRunning} onClick={onClose}>
            Close
          </button>
        </div>

        <div className="rv2-import-tabs" role="tablist" aria-label="Reading import mode">
          <button
            type="button" role="tab" aria-selected={activeTab === 'auto'} data-testid="rv2-import-tab-auto"
            className={`rv2-soft-btn is-xs ${activeTab === 'auto' ? 'is-primary' : 'is-outlined'}`}
            disabled={autoRunning} onClick={() => { setActiveTab('auto'); setConfirmReplace(false); }}
          >
            Auto Import (Raw Reading Text)
          </button>
          <button
            type="button" role="tab" aria-selected={activeTab === 'structured'} data-testid="rv2-import-tab-structured"
            className={`rv2-soft-btn is-xs ${activeTab === 'structured' ? 'is-primary' : 'is-outlined'}`}
            disabled={autoRunning} onClick={() => { setActiveTab('structured'); setConfirmReplace(false); }}
          >
            Paste Structured AI Output
          </button>
        </div>

        {activeTab === 'auto' ? (
          <div className="rv2-import-panel" data-testid="rv2-import-auto-panel">
            <label className="rv2-import-field">
              <span>Source Name (optional)</span>
              <input type="text" data-testid="rv2-import-source-name-input" placeholder="e.g. Cambridge 18 Test 2 Reading" value={autoSourceName} disabled={autoRunning} onChange={(e) => setAutoSourceName(e.currentTarget.value)} />
            </label>
            <label className="rv2-import-field">
              <span>Raw IELTS Reading Text (passages, questions, and optional answer key)</span>
              <textarea
                rows={7} data-testid="rv2-import-auto-input" placeholder="Paste raw reading passages, questions, and answer key here..."
                value={autoRawText} disabled={autoRunning}
                onChange={(e) => { setAutoRawText(e.currentTarget.value); setAutoError(null); setAutoPreview(null); setConfirmReplace(false); }}
              />
            </label>
            <div className="rv2-import-inline-actions">
              <button type="button" className="rv2-soft-btn is-xs is-primary" data-testid="rv2-import-auto-run-btn" disabled={autoRunning || !autoRawText.trim()} onClick={() => void handleRunAutoImport()}>
                {autoRunning ? 'Analyzing…' : 'Analyze with Auto Import'}
              </button>
            </div>
            {autoError ? <div className="rv2-studio-banner" data-tone="danger" role="alert" data-testid="rv2-import-auto-error"><span>{autoError}</span></div> : null}
            {autoWarningCount > 0 && !autoError ? (
              <div className="rv2-import-note" data-testid="rv2-import-auto-diagnostics">
                {autoWarningCount} import warning(s) will be surfaced in Review Issues after apply.
              </div>
            ) : null}
          </div>
        ) : (
          <div className="rv2-import-panel" data-testid="rv2-import-structured-panel">
            <div className="rv2-import-inline-actions">
              <button type="button" className="rv2-soft-btn is-xs is-outlined" data-testid="rv2-import-copy-prompt-btn" onClick={() => void handleCopyPrompt()}>
                Copy External AI Prompt
              </button>
            </div>
            <details className="rv2-modal-category">
              <summary>View prompt text</summary>
              <pre className="rv2-import-prompt-pre">{READING_V2_EXTERNAL_AI_PROMPT}</pre>
            </details>
            <label className="rv2-import-field">
              <span>Structured AI Output (JSON or Markdown)</span>
              <textarea
                rows={7} data-testid="rv2-import-structured-input" placeholder="Paste structured AI output here..." value={structuredText}
                onChange={(e) => { setStructuredText(e.currentTarget.value); setStructuredError(null); setConfirmReplace(false); }}
              />
            </label>
            <label className="rv2-import-field">
              <span>Teacher Answer Key (optional override)</span>
              <textarea
                rows={3} data-testid="rv2-import-answer-key-input" placeholder="1 TRUE&#10;2 FALSE" value={structuredAnswerKey}
                onChange={(e) => { setStructuredAnswerKey(e.currentTarget.value); setConfirmReplace(false); }}
              />
            </label>
            {structuredError || structuredPreview.error ? (
              <div className="rv2-studio-banner" data-tone="danger" role="alert" data-testid="rv2-import-structured-error">
                <span>{structuredError ?? structuredPreview.error}</span>
              </div>
            ) : null}
          </div>
        )}

        {activePreview ? (
          <div className="rv2-import-preview" data-testid="rv2-import-preview-summary">
            <strong>
              Ready to import: {activePreview.passageCount} {activePreview.passageCount === 1 ? 'passage' : 'passages'}, {activePreview.questionCount} {activePreview.questionCount === 1 ? 'question' : 'questions'}
            </strong>
            {activePreview.warnings.length > 0 ? <span className="rv2-import-note">{activePreview.warnings.length} review item(s) will open in Studio Review Issues.</span> : null}
          </div>
        ) : null}

        {standaloneMultiPassageError ? (
          <div className="rv2-studio-banner" data-tone="danger" role="alert" data-testid="rv2-import-standalone-error">
            <span>{standaloneMultiPassageError}</span>
          </div>
        ) : null}

        {needsReplaceConfirm && activePreview && !standaloneMultiPassageError ? (
          <label className="rv2-import-confirm" data-testid="rv2-import-replace-confirm-label">
            <input type="checkbox" data-testid="rv2-import-replace-confirm" checked={confirmReplace} onChange={(e) => setConfirmReplace(e.currentTarget.checked)} />
            <span>
              {existingQuestionCount > 0
                ? `Replace current draft content (${existingQuestionCount} ${existingQuestionCount === 1 ? 'question' : 'questions'}). You can undo this import with Ctrl/Cmd+Z.`
                : 'Replace current authored passage content. You can undo this import with Ctrl/Cmd+Z.'}
            </span>
          </label>
        ) : null}

        <div className="rv2-modal-footer">
          <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={autoRunning} onClick={onClose}>Cancel</button>
          <button type="button" className="rv2-soft-btn is-xs is-primary" data-testid="rv2-import-apply-btn" disabled={!canApply} onClick={handleApply}>
            Apply to Studio
          </button>
        </div>
      </div>
    </div>
  );
}
