// Reading V2 Studio boundary: this shell owns canonical draft authoring for V2 only.
// Runtime, launch, results, and legacy Reading editor payloads must stay outside this component.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { storage } from '../../../core/platform/storage';
import {
  readingV2Ids,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2PassageParagraph,
  type ReadingV2StimulusId,
  type ReadingV2TaskGroup,
} from '../../../types/readingV2.types';
import type { ReadingV2CanonicalTaskType } from '../../../types/readingV2Taxonomy';
import {
  countReadingV2QuestionSlots,
  readingV2InteractionQuestionCount,
} from '../../../services/reading-v2/readingV2Numbering.service';
import type { ReadingV2DerivedProjection } from '../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2AutoSplitDuplicateWarning } from '../../../services/reading-v2/readingV2PublishPipeline.service';
import {
  convertReadingV2PassageBlock,
  createBlankReadingV2Document,
  createDefaultReadingV2StudioMetadata,
  createManualReadingV2TaskGroup,
  createQuestionForTaskGroup,
  createReadingV2ManualPassage,
  duplicateTaskGroup,
  ensurePassageDocument,
  getFirstPassageStimulusId,
  getFirstTaskGroupId,
  getPassageIdsByNumber,
  getPassageText,
  getSectionIdForStimulus,
  normalizeStructuredDocumentThroughEditorBlocks,
  removeInteraction,
  removeReadingV2ManualPassage,
  removeTaskGroup,
  reorderReadingV2LinkedStimuli,
  reorderReadingV2TopLevelTaskGroups,
  updateInteractionWithAnswerKeyCleanup,
  updateOptionSet,
  updateReadingV2PassageText,
  updateReadingV2PassageTitle,
  updateTaskGroup,
} from '../../../services/reading-v2/readingV2StudioMutations';
import {
  evaluateReadingV2AuthoringReadiness,
  recordReadingV2AuthoredInstructionEdit,
  type ReadingV2AuthoringSourceRecord,
  type ReadingV2FindingTarget,
} from '../../../services/reading-v2/readingV2AuthoringQuality.service';
import {
  getNextReadingV2AuthoringFinding,
  orderReadingV2AuthoringFindings,
  resolveReadingV2IssueJumpTarget,
  type ReadingV2IssueJumpTarget,
} from '../../../services/reading-v2/readingV2IssueRouter';
import {
  mapReadingV2AuthoringFindingsToReviewIssues,
  type ReadingV2ReviewIssue,
} from '../../../services/reading-v2/readingV2ReviewIssueMapping.service';
import { AddQuestionGroupModal } from './AddQuestionGroupModal';
import {
  getReadingV2BuildTaskTypeLabel,
  type ReadingV2BuildPassageSlot,
  type ReadingV2QuestionLinkTarget,
} from './readingV2StudioTaskMeta';
import type { ReadingV2StudioMetadata } from './ReadingV2MetadataPanel';
import { ReadingV2PreviewOverlay } from './ReadingV2PreviewOverlay';
import { ReadingV2DuplicateWarningPanel } from './ReadingV2DuplicateWarningPanel';
import {
  classifyReadingV2ReviewIssues,
  ReadingV2ReviewIssuesPanel,
} from './ReadingV2ReviewIssuesPanel';
import {
  hasReadingV2SourceResolution,
  ReadingV2SourceResolutionActions,
  type ReadingV2SourceResolutionKind,
} from './ReadingV2SourceResolutionActions';
import { applyReadingV2SourceResolution } from './readingV2SourceResolution';
import { ReadingV2StudioTopBar } from './ReadingV2StudioTopBar';
import { ReadingV2PassageSidebar } from './ReadingV2PassageSidebar';
import { ReadingV2StudioGroupCard } from './ReadingV2StudioGroupCard';
import { ReadingV2ImportModal, type ReadingV2StudioImportApplyPayload } from './ReadingV2ImportModal';
import { useReadingV2TabLease } from './useReadingV2TabLease';
import { useReadingV2UndoHistory, useReadingV2UndoShortcuts } from './useReadingV2UndoHistory';
import { READING_V2_STUDIO_OPERATIONAL_STATES } from './ReadingV2StudioOperationalStates';
import type {
  ReadingV2StudioActionMetadata,
  ReadingV2StudioPublishResult,
  ReadingV2StudioShellProps,
  ReadingV2StudioWorkflowSnapshot,
} from './readingV2StudioShellTypes';
import { toast } from '../../modern/ToastNotification';
import './styles/readingV2StudioTokens.css';
import './styles/readingV2StudioAmbient.css';
import './styles/readingV2StudioSidebar.css';
import './styles/readingV2StudioContent.css';
import './styles/readingV2StudioOverlays.css';

export type {
  ReadingV2ReturnContext,
  ReadingV2StudioActionHandler,
  ReadingV2StudioActionMetadata,
  ReadingV2StudioConflictDuplicateResult,
  ReadingV2StudioConflictReloadResult,
  ReadingV2StudioExtractionRequest,
  ReadingV2StudioExtractionResult,
  ReadingV2StudioMode,
  ReadingV2StudioPublishResult,
  ReadingV2StudioSaveResult,
  ReadingV2StudioShellProps,
  ReadingV2StudioTab,
  ReadingV2StudioWorkflowSnapshot,
} from './readingV2StudioShellTypes';

export {
  convertReadingV2PassageBlock,
  createManualReadingV2TaskGroup,
  createReadingV2ManualPassage,
  removeTaskGroup,
  reorderReadingV2LinkedStimuli,
  reorderReadingV2TopLevelTaskGroups,
  updateReadingV2PassageText,
};

const THEME_STORAGE_KEY = 'reading_v2_studio_theme';
const EMPTY_SOURCE_EVIDENCE: readonly ReadingV2AuthoringSourceRecord[] = [];

const announcementTitle = (value: string | undefined, fallback: string): string =>
  value?.trim() ? value.trim() : fallback;

const announceReadingV2PublishSuccess = (
  snapshot: ReadingV2StudioWorkflowSnapshot,
  result: ReadingV2StudioPublishResult,
) => {
  const masterTitle = announcementTitle(snapshot.metadata.title || snapshot.document.title, 'Untitled Reading V2 test');
  toast.success(`Published "${masterTitle}". It is now visible in My Content.`);
  result.generatedReadingPassages?.forEach((passage) => {
    toast.success(`Created Reading Passage "${announcementTitle(passage.title, 'Untitled Reading Passage')}" from "${masterTitle}".`);
  });
  const warnCount = result.duplicateWarnings?.filter((w) => w.result.shouldWarn && w.result.matches.length > 0).length ?? 0;
  if (warnCount > 0) toast.warning(`Similar passages found in your library (${warnCount}). Publish succeeded.`);
};

const isTypingElement = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

const getChangedFieldSignature = (
  prev: Record<string, unknown> | undefined,
  next: Record<string, unknown>,
): string => {
  if (!prev) return 'new';
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const changed: string[] = [];
  keys.forEach((key) => {
    if (prev[key] !== next[key] && JSON.stringify(prev[key]) !== JSON.stringify(next[key])) {
      changed.push(key);
    }
  });
  return changed.sort().join(',') || 'same';
};

interface PendingJumpFocus {
  readonly jump: ReadingV2IssueJumpTarget;
  readonly action?: ReadingV2ReviewIssue['action'];
  readonly issueId: string;
}

export function ReadingV2StudioShell({
  mode,
  document: documentOverride,
  metadata: metadataOverrides,
  authoringContext: authoringContextOverride,
  workflowOrigin: workflowOriginOverride,
  resolvedSourceEvidence = EMPTY_SOURCE_EVIDENCE,
  actorId,
  returnContext = { surface: 'direct-studio-route', label: 'Studio route' },
  host = 'page',
  operationalState = 'ready',
  draftId,
  materialId,
  revision = 0,
  saveState = 'idle',
  saveError,
  onAction,
  onLeaseChange,
  onSaveDraft,
  onDraftChange,
  onReloadLatest,
  onDuplicateDraft,
  onPreview,
  onPublish,
  onPublishSuccess,
  onExit,
}: ReadingV2StudioShellProps) {
  const initialDocument = useMemo(() => documentOverride ?? createBlankReadingV2Document(), [documentOverride]);
  const initialMetadata = useMemo(() => createDefaultReadingV2StudioMetadata(metadataOverrides), [metadataOverrides]);

  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [draftDocument, setDraftDocument] = useState<ReadingV2Document>(initialDocument);
  const [metadata, setMetadata] = useState<ReadingV2StudioMetadata>(initialMetadata);
  const [authoringContext, setAuthoringContext] = useState(authoringContextOverride);
  const [sourceEvidence, setSourceEvidence] = useState(resolvedSourceEvidence);
  const [workflowOrigin, setWorkflowOrigin] = useState(workflowOriginOverride ?? { mode });
  const [currentDraftId, setCurrentDraftId] = useState(draftId ?? initialDocument.documentId);
  const [currentMaterialId, setCurrentMaterialId] = useState(materialId);
  const [currentRevision, setCurrentRevision] = useState(revision);
  const [previewProjection, setPreviewProjection] = useState<ReadingV2DerivedProjection | null>(null);
  const [workflowMessage, setWorkflowMessage] = useState<string | null>(null);
  const [localSaveError, setLocalSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const workflowBusyRef = useRef(false);
  const [publishState, setPublishState] = useState<
    'idle' | 'pending' | 'success' | 'failure' | 'partial-failure' | 'permission-denied' | 'retry'
  >('idle');
  const [duplicateWarnings, setDuplicateWarnings] = useState<readonly ReadingV2AutoSplitDuplicateWarning[]>([]);
  const [exitPending, setExitPending] = useState(false);
  const [addGroupModalOpen, setAddGroupModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importReplaced, setImportReplaced] = useState(false);
  const [reviewIssuesOpen, setReviewIssuesOpen] = useState(false);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [lastSteppedFindingId, setLastSteppedFindingId] = useState<string | null>(null);
  const lastSteppedIndexRef = useRef<number | undefined>(undefined);
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null);
  const [pendingJumpFocus, setPendingJumpFocus] = useState<PendingJumpFocus | null>(null);
  const [passageFocusRequest, setPassageFocusRequest] = useState(0);
  const draftChangeHydratedRef = useRef(false);
  const draftPropsSyncRef = useRef(false);
  const latestDocumentRef = useRef(draftDocument);
  latestDocumentRef.current = draftDocument;
  const latestMetaRef = useRef({
    title: metadata.title,
    authoringContext,
    sourceEvidence,
    selectedPassageId: null as ReadingV2StimulusId | null,
    selectedTaskGroupId: null as string | null,
    selectedQuestionLink: null as ReadingV2QuestionLinkTarget | null,
  });
  const undoHistory = useReadingV2UndoHistory();
  const tabLease = useReadingV2TabLease(currentDraftId);
  const [selectedTaskGroupId, setSelectedTaskGroupId] = useState<string | null | undefined>(() => getFirstTaskGroupId(initialDocument));
  const [selectedPassageId, setSelectedPassageId] = useState<ReadingV2StimulusId | null>(() => getFirstPassageStimulusId(initialDocument));
  const [selectedQuestionLink, setSelectedQuestionLink] = useState<ReadingV2QuestionLinkTarget | null>(null);
  latestMetaRef.current = {
    title: metadata.title,
    authoringContext,
    sourceEvidence,
    selectedPassageId,
    selectedTaskGroupId: selectedTaskGroupId ?? null,
    selectedQuestionLink,
  };

  useEffect(() => {
    let active = true;
    void storage.get<'light' | 'dark'>(THEME_STORAGE_KEY).then((stored) => {
      if (active && (stored === 'light' || stored === 'dark')) setTheme(stored);
    });
    return () => { active = false; };
  }, []);

  const handleToggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    void storage.set(THEME_STORAGE_KEY, next);
  };

  const orderedTaskGroups = useMemo(
    () =>
      draftDocument.sectionIds.flatMap((sectionId) => {
        const section = draftDocument.sections[sectionId];
        return section
          ? section.taskGroupIds
              .map((id) => draftDocument.taskGroups[id])
              .filter((g): g is ReadingV2TaskGroup => g !== undefined)
          : [];
      }),
    [draftDocument],
  );

  const authoringNumbers = useMemo(() => {
    let nextNumber = 1;
    return orderedTaskGroups.flatMap((taskGroup) =>
      taskGroup.interactionIds.map((interactionId) => {
        const displayNumber = nextNumber;
        const interaction = draftDocument.interactions[interactionId];
        const displayNumberEnd = displayNumber + (interaction ? readingV2InteractionQuestionCount(interaction) : 1) - 1;
        nextNumber = displayNumberEnd + 1;
        return {
          interactionId,
          displayNumber,
          ...(displayNumberEnd > displayNumber ? { displayNumberEnd } : {}),
          label: displayNumberEnd > displayNumber ? `Q${displayNumber}-${displayNumberEnd}` : `Q${displayNumber}`,
        };
      }),
    );
  }, [draftDocument.interactions, orderedTaskGroups]);

  const numberByInteractionId = useMemo(
    () => new Map(authoringNumbers.map((item) => [item.interactionId, item.displayNumber])),
    [authoringNumbers],
  );

  const selectedPassageSectionId = getSectionIdForStimulus(draftDocument, selectedPassageId) ?? draftDocument.sectionIds[0];
  const selectedPassageNumber = Math.max(
    1,
    selectedPassageSectionId ? draftDocument.sectionIds.indexOf(selectedPassageSectionId) + 1 : 1,
  );

  const passageSlots = useMemo<readonly ReadingV2BuildPassageSlot[]>(
    () =>
      Array.from({ length: Math.max(1, draftDocument.sectionIds.length) }, (_, index) => {
        const passageNumber = index + 1;
        const sectionId = draftDocument.sectionIds[index];
        const section = sectionId ? draftDocument.sections[sectionId] : undefined;
        const stimulusId = section?.stimulusIds[0];
        const stimulus = stimulusId ? draftDocument.stimuli[stimulusId] : undefined;
        const text = getPassageText(stimulus);
        const title = stimulus?.title ?? section?.title ?? '';
        const questionGroups = section
          ? section.taskGroupIds.map((id) => draftDocument.taskGroups[id]).filter((g): g is ReadingV2TaskGroup => g !== undefined)
          : [];
        return {
          passageNumber,
          sectionId,
          stimulusId,
          title,
          text,
          paragraphs: stimulus?.content.kind === 'passage-content' ? stimulus.content.paragraphs : [],
          hasTitle: title.trim().length > 0,
          hasText: text.trim().length > 0,
          questionGroupCount: questionGroups.length,
          questionCount: questionGroups.reduce(
            (total, tg) =>
              total +
              countReadingV2QuestionSlots(
                tg.interactionIds.flatMap((id) => (draftDocument.interactions[id] ? [draftDocument.interactions[id]!] : [])),
              ),
            0,
          ),
        };
      }),
    [draftDocument],
  );

  const totalQuestions = useMemo(() => passageSlots.reduce((sum, s) => sum + s.questionCount, 0), [passageSlots]);
  const hasExistingContent = useMemo(
    () =>
      totalQuestions > 0 ||
      passageSlots.some((slot) => slot.hasText || (slot.hasTitle && !/^passage\s+\d+$/i.test(slot.title.trim()))),
    [totalQuestions, passageSlots],
  );
  const selectedPassageTaskGroups = selectedPassageSectionId
    ? orderedTaskGroups.filter((group) => group.sectionId === selectedPassageSectionId)
    : [];
  const activeExpandedGroupId =
    selectedTaskGroupId === null
      ? null
      : selectedTaskGroupId && selectedPassageTaskGroups.some((g) => g.taskGroupId === selectedTaskGroupId)
        ? selectedTaskGroupId
        : selectedPassageTaskGroups[0]?.taskGroupId ?? null;
  const canEditPassageCollection =
    metadata.materialKind !== 'reading-passage' &&
    (mode === 'create-blank' || mode === 'create-from-import' || mode === 'create-from-auto');

  const readiness = useMemo(
    () => evaluateReadingV2AuthoringReadiness({ document: draftDocument, metadata, authoringContext }, sourceEvidence),
    [draftDocument, metadata, authoringContext, sourceEvidence],
  );
  const orderedFindings = useMemo(() => orderReadingV2AuthoringFindings(readiness.findings), [readiness.findings]);
  const reviewIssues = useMemo(
    () => mapReadingV2AuthoringFindingsToReviewIssues(orderedFindings, draftDocument),
    [orderedFindings, draftDocument],
  );
  const triageBuckets = useMemo(() => classifyReadingV2ReviewIssues(reviewIssues), [reviewIssues]);
  const stateContract = READING_V2_STUDIO_OPERATIONAL_STATES[operationalState];
  const publishBlocked = !readiness.canPublish;
  const saveBlocked = Boolean(
    operationalState === 'conflict' || saveState === 'conflict' || saveState === 'error' || saveError || localSaveError,
  );
  const leaseLocked = !tabLease.hasLease;
  const leaseLockedRef = useRef(leaseLocked);
  leaseLockedRef.current = leaseLocked;
  const editingLocked = workflowBusy || publishState === 'pending' || leaseLocked;

  useEffect(() => {
    onLeaseChange?.(leaseLocked);
  }, [leaseLocked, onLeaseChange]);

  useEffect(() => {
    draftPropsSyncRef.current = true;
    latestDocumentRef.current = initialDocument;
    setDraftDocument(initialDocument);
    setCurrentDraftId(draftId ?? initialDocument.documentId);
    setSelectedTaskGroupId(getFirstTaskGroupId(initialDocument));
    setSelectedPassageId(getFirstPassageStimulusId(initialDocument));
    setSelectedQuestionLink(null);
    setImportReplaced(false);
    undoHistory.resetHistory();
  }, [draftId, initialDocument, undoHistory.resetHistory]);

  useEffect(() => { setCurrentMaterialId(materialId); }, [materialId]);
  useEffect(() => { setMetadata(initialMetadata); }, [initialMetadata]);
  useEffect(() => { setAuthoringContext(authoringContextOverride); }, [authoringContextOverride]);
  useEffect(() => { setSourceEvidence(resolvedSourceEvidence); }, [resolvedSourceEvidence]);
  useEffect(() => { setWorkflowOrigin(workflowOriginOverride ?? { mode }); }, [workflowOriginOverride, mode]);
  useEffect(() => { setCurrentRevision(revision); }, [revision]);

  const emitAction = useCallback(
    (actionName: string, metadataPatch: Partial<ReadingV2StudioActionMetadata> = {}) => {
      onAction?.(actionName, {
        mode,
        host,
        draftId: currentDraftId,
        materialId: currentMaterialId,
        returnSurface: returnContext.surface,
        returnLabel: returnContext.label,
        revision: currentRevision,
        ...metadataPatch,
      });
    },
    [onAction, mode, host, currentDraftId, currentMaterialId, returnContext.surface, returnContext.label, currentRevision],
  );

  const workflowSnapshot = (): ReadingV2StudioWorkflowSnapshot => ({
    draftId: currentDraftId,
    materialId: currentMaterialId,
    document: draftDocument,
    metadata,
    authoringContext,
    ...(sourceEvidence.length > 0 ? { sourceRecords: sourceEvidence } : {}),
    ...(importReplaced ? { replaceImportSource: true } : {}),
    workflowOrigin,
    revision: currentRevision,
    returnContext: returnContext.surface,
  });

  useEffect(() => {
    if (draftPropsSyncRef.current) {
      draftPropsSyncRef.current = false;
      draftChangeHydratedRef.current = true;
      return;
    }
    if (!draftChangeHydratedRef.current) {
      draftChangeHydratedRef.current = true;
      return;
    }
    if (leaseLockedRef.current) return;
    onDraftChange?.(workflowSnapshot());
  }, [draftDocument, metadata, authoringContext]);

  const jumpToTarget = useCallback(
    (jump: ReadingV2IssueJumpTarget, issueId: string, action?: ReadingV2ReviewIssue['action']) => {
      if (jump.passageNumber !== undefined && jump.passageNumber !== selectedPassageNumber) {
        const ensured = ensurePassageDocument(draftDocument, jump.passageNumber);
        setDraftDocument(ensured.document);
        setSelectedPassageId(ensured.stimulusId ?? getFirstPassageStimulusId(ensured.document));
      } else if (jump.stimulusId) {
        setSelectedPassageId(readingV2Ids.stimulusId(jump.stimulusId));
      }
      if (jump.taskGroupId) {
        setSelectedTaskGroupId(jump.taskGroupId);
        setHighlightedGroupId(jump.taskGroupId);
      }
      if (jump.targetKind === 'passage-title' || jump.targetKind === 'passage-text') setSidebarCollapsed(false);
      if (jump.targetKind === 'passage-header' && action === 'add' && !jump.taskGroupId) {
        setAddGroupModalOpen(true);
        emitAction('openModal', { outcome: 'add-question-group-opened' });
      }
      setReviewIssuesOpen(false);
      setPendingJumpFocus({ jump, action, issueId });
    },
    [draftDocument, selectedPassageNumber, emitAction],
  );

  const handleIssueActivate = useCallback(
    (issue: ReadingV2ReviewIssue) => {
      const jump = resolveReadingV2IssueJumpTarget(draftDocument, {
        code: issue.type,
        target: { ...issue.target, field: issue.target.field as ReadingV2FindingTarget['field'] },
      });
      setLastSteppedFindingId(issue.id);
      const idx = orderedFindings.findIndex((f) => f.id === issue.id);
      if (idx >= 0) lastSteppedIndexRef.current = idx;
      jumpToTarget(jump, issue.id, issue.action);
      emitAction('reviewIssueNavigate', { issueId: issue.id, issueType: issue.type });
    },
    [draftDocument, orderedFindings, jumpToTarget, emitAction],
  );

  const handleNextReviewIssue = useCallback(() => {
    const nextFinding = getNextReadingV2AuthoringFinding(orderedFindings, lastSteppedFindingId, lastSteppedIndexRef.current);
    if (!nextFinding) return;
    const nextIdx = orderedFindings.findIndex((f) => f.id === nextFinding.id);
    setLastSteppedFindingId(nextFinding.id);
    lastSteppedIndexRef.current = nextIdx >= 0 ? nextIdx : undefined;
    setSelectedIssueId(nextFinding.id);
    jumpToTarget(resolveReadingV2IssueJumpTarget(draftDocument, nextFinding), nextFinding.id, nextFinding.action);
    emitAction('reviewIssueNavigate', { issueId: nextFinding.id, issueType: nextFinding.code });
  }, [orderedFindings, lastSteppedFindingId, draftDocument, jumpToTarget, emitAction]);

  const commitDocumentChange = useCallback(
    (
      updater: ReadingV2Document | ((current: ReadingV2Document) => ReadingV2Document),
      options: { readonly label: string; readonly coalesceKey?: string },
    ): ReadingV2Document => {
      if (leaseLocked) return latestDocumentRef.current;
      const prev = latestDocumentRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next === prev) return prev;
      undoHistory.recordSnapshot(prev, { ...options, meta: latestMetaRef.current });
      latestDocumentRef.current = next;
      setDraftDocument(next);
      return next;
    },
    [leaseLocked, undoHistory.recordSnapshot],
  );

  const applyRestoredDocument = useCallback((restored: { readonly doc: ReadingV2Document; readonly meta?: typeof latestMetaRef.current }) => {
    const { doc, meta } = restored;
    latestDocumentRef.current = doc;
    setDraftDocument(doc);
    if (meta) {
      if (meta.title !== undefined) {
        setMetadata((current) => (meta.title !== current.title ? { ...current, title: meta.title! } : current));
      }
      if (meta.authoringContext !== latestMetaRef.current.authoringContext) {
        setImportReplaced(true);
      }
      setAuthoringContext(meta.authoringContext);
      if (meta.sourceEvidence !== undefined) setSourceEvidence(meta.sourceEvidence);
      setSelectedPassageId(meta.selectedPassageId && doc.stimuli[meta.selectedPassageId] ? meta.selectedPassageId : getFirstPassageStimulusId(doc));
      if (meta.selectedTaskGroupId === null) {
        setSelectedTaskGroupId(null);
      } else {
        setSelectedTaskGroupId(meta.selectedTaskGroupId && doc.taskGroups[meta.selectedTaskGroupId] ? meta.selectedTaskGroupId : getFirstTaskGroupId(doc));
      }
      const link = meta.selectedQuestionLink ?? null;
      const validLink = link && (!link.taskGroupId || doc.taskGroups[link.taskGroupId]) ? link : null;
      setSelectedQuestionLink(validLink);
    } else {
      setMetadata((current) => (doc.title !== current.title ? { ...current, title: doc.title } : current));
      setSelectedPassageId((current) => (current && doc.stimuli[current] ? current : getFirstPassageStimulusId(doc)));
      setSelectedTaskGroupId((current) => (current === null ? null : current && doc.taskGroups[current] ? current : getFirstTaskGroupId(doc)));
      setSelectedQuestionLink(null);
    }
  }, []);

  const handleUndo = useCallback(() => {
    if (editingLocked) return;
    const restored = undoHistory.undo(latestDocumentRef.current, latestMetaRef.current);
    if (!restored) return;
    applyRestoredDocument(restored);
    emitAction('answerKeyEdit', { outcome: 'undo', label: restored.label });
    toast.info(`Undid: ${restored.label}`);
  }, [applyRestoredDocument, editingLocked, emitAction, undoHistory]);

  const handleRedo = useCallback(() => {
    if (editingLocked) return;
    const restored = undoHistory.redo(latestDocumentRef.current, latestMetaRef.current);
    if (!restored) return;
    applyRestoredDocument(restored);
    emitAction('answerKeyEdit', { outcome: 'redo', label: restored.label });
    toast.info(`Redid: ${restored.label}`);
  }, [applyRestoredDocument, editingLocked, emitAction, undoHistory]);

  useReadingV2UndoShortcuts({
    enabled: !editingLocked && !addGroupModalOpen && !importModalOpen && !reviewIssuesOpen && !previewProjection,
    canUndo: undoHistory.canUndo,
    canRedo: undoHistory.canRedo,
    onUndo: handleUndo,
    onRedo: handleRedo,
  });

  useEffect(() => {
    let active = true;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!active) return;
      if (
        (event.key === 'j' || event.key === 'J') &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isTypingElement(event.target) &&
        !addGroupModalOpen &&
        !importModalOpen &&
        !previewProjection &&
        orderedFindings.length > 0
      ) {
        event.preventDefault();
        handleNextReviewIssue();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      active = false;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [orderedFindings.length, handleNextReviewIssue, addGroupModalOpen, importModalOpen, previewProjection]);

  useEffect(() => {
    if (!pendingJumpFocus) return;
    const { jump } = pendingJumpFocus;
    if (jump.targetKind === 'document-title' || jump.targetKind === 'document-top-bar') {
      window.document.querySelector<HTMLInputElement>('[data-testid="rv2-studio-title-input"]')?.focus();
    } else if (jump.targetKind === 'passage-title') {
      window.document.querySelector<HTMLInputElement>('input[aria-label="Passage title"]')?.focus();
    } else if (jump.targetKind === 'passage-text') {
      setPassageFocusRequest((current) => current + 1);
    } else if (jump.taskGroupId) {
      const card = Array.from(window.document.querySelectorAll<HTMLElement>('[data-task-group-id]')).find(
        (el) => el.dataset.taskGroupId === jump.taskGroupId,
      );
      if (card) {
        let targetEl = jump.optionId
          ? Array.from(card.querySelectorAll<HTMLElement>('[data-option-id]')).find((el) => el.dataset.optionId === jump.optionId)
          : undefined;
        if (!targetEl) {
          const fields = Array.from(card.querySelectorAll<HTMLElement>('input, textarea, select, [contenteditable="true"], [data-answer-target]'));
          const qNum = jump.interactionId ? numberByInteractionId.get(readingV2Ids.interactionId(jump.interactionId)) : undefined;
          targetEl =
            fields.find((element) => {
              const label = element.getAttribute('aria-label') ?? element.getAttribute('data-answer-target') ?? '';
              if (jump.targetKind === 'task-group-instructions') return /instruction/i.test(label);
              if (jump.targetKind === 'option-set') return /^Option .+ text$|option /i.test(label);
              const matchesQ = qNum === undefined || new RegExp(`(?:Question|Statement) ${qNum}(?:\\D|$)`).test(label);
              return jump.targetKind === 'interaction-answer' ? matchesQ && /answer|correct/i.test(label) : jump.targetKind === 'task-group-structure' && qNum !== undefined ? matchesQ && /paragraph link/i.test(label) : matchesQ;
            }) ?? fields.find((element) => qNum !== undefined && new RegExp(`(?:Question|Statement) ${qNum}(?:\\D|$)`).test(element.getAttribute('aria-label') ?? '')) ?? fields[0];
        }
        targetEl?.focus();
        targetEl?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
      }
    }
    setPendingJumpFocus(null);
  }, [pendingJumpFocus, selectedPassageNumber, activeExpandedGroupId, numberByInteractionId]);

  const handleSaveDraft = async () => {
    if (leaseLocked) return;
    emitAction('saveDraft', { outcome: 'requested', revision: currentRevision });
    if (!onSaveDraft) return;
    setSaving(true);
    try {
      const result = await onSaveDraft(workflowSnapshot());
      setCurrentRevision(result.revision);
      setLocalSaveError(null);
      toast.success('Saved draft.');
      emitAction('saveDraft', { outcome: 'success', revision: result.revision });
    } catch (error) {
      setLocalSaveError(error instanceof Error ? error.message : 'Could not save this draft. Your edits are still here.');
      toast.error('Could not save this draft. Your edits are still here.');
      emitAction('saveDraft', { outcome: 'failure', revision: currentRevision });
    } finally {
      setSaving(false);
    }
  };

  const handleReloadLatest = async () => {
    if (workflowBusyRef.current) return;
    emitAction('conflictRecovery', { outcome: 'reload-latest-requested' });
    if (!onReloadLatest) { setWorkflowMessage('Reload latest needs a draft repository handler.'); return; }
    workflowBusyRef.current = true;
    setWorkflowBusy(true);
    try {
      const result = await onReloadLatest(workflowSnapshot());
      draftPropsSyncRef.current = true;
      latestDocumentRef.current = result.document;
      setDraftDocument(result.document);
      setMetadata(result.metadata);
      setAuthoringContext(result.authoringContext);
      setSourceEvidence(result.resolvedSourceEvidence ?? []);
      setWorkflowOrigin(result.workflowOrigin ?? { mode });
      setCurrentRevision(result.revision);
      setImportReplaced(false);
      setLocalSaveError(null);
      undoHistory.resetHistory();
      toast.success('Reloaded the latest saved draft.');
      emitAction('conflictRecovery', { outcome: 'reload-latest-success', revision: result.revision });
    } catch {
      toast.error('Could not reload the draft. Your edits are still here.');
      emitAction('conflictRecovery', { outcome: 'reload-latest-failure' });
    } finally {
      workflowBusyRef.current = false;
      setWorkflowBusy(false);
    }
  };

  const handleDuplicateDraft = async () => {
    if (workflowBusyRef.current) return;
    emitAction('conflictRecovery', { outcome: 'duplicate-draft-requested' });
    if (!onDuplicateDraft) { setWorkflowMessage('Duplicate draft needs a draft repository handler.'); return; }
    const snapshot = workflowSnapshot();
    workflowBusyRef.current = true;
    setWorkflowBusy(true);
    try {
      const result = await onDuplicateDraft(snapshot);
      setCurrentDraftId(result.draftId);
      setCurrentMaterialId(result.materialId);
      latestDocumentRef.current = result.document;
      setDraftDocument(result.document);
      setMetadata(result.metadata);
      setAuthoringContext(result.authoringContext);
      setSourceEvidence(result.resolvedSourceEvidence ?? []);
      setWorkflowOrigin(result.workflowOrigin ?? { mode: 'duplicate-material' });
      setCurrentRevision(result.revision);
      setLocalSaveError(null);
      undoHistory.resetHistory();
      toast.success('Saved your edits as a new draft.');
      emitAction('conflictRecovery', { outcome: 'duplicate-draft-success', draftId: result.draftId, revision: result.revision });
    } catch {
      toast.error('Could not save a copy. Your edits are still here.');
      emitAction('conflictRecovery', { outcome: 'duplicate-draft-failure' });
    } finally {
      workflowBusyRef.current = false;
      setWorkflowBusy(false);
    }
  };

  const handlePreview = async () => {
    emitAction('preview', { outcome: 'requested' });
    if (!onPreview) { emitAction('preview', { outcome: 'teacher-local-only' }); return; }
    try {
      setPreviewProjection(await onPreview(workflowSnapshot()));
      setWorkflowMessage('Preview generated from the current test.');
      emitAction('preview', { outcome: 'teacher-local-only' });
    } catch {
      toast.error('Preview failed because the current draft cannot generate a safe projection.');
      emitAction('preview', { outcome: 'failure' });
    }
  };

  const handlePublish = async () => {
    if (workflowBusyRef.current || publishState === 'pending' || leaseLocked) return;
    emitAction('publish', { outcome: publishBlocked ? 'blocked' : 'requested' });
    if (saveBlocked) { setPublishState('retry'); emitAction('publish', { outcome: 'blocked-by-save-state' }); return; }
    if (publishBlocked) { setPublishState('failure'); return; }
    if (!onPublish) { emitAction('publish', { outcome: 'handoff-to-task-5' }); setPublishState('retry'); return; }
    workflowBusyRef.current = true;
    setWorkflowBusy(true);
    setPublishState('pending');
    try {
      const snapshot = workflowSnapshot();
      const result = await onPublish(snapshot);
      setDuplicateWarnings(result.duplicateWarnings ?? []);
      if (result.publishOutcome === 'partial-failure') {
        setPublishState('partial-failure');
        toast.warning('Publish partially failed. You can retry without changing the draft.');
        emitAction('publish', { outcome: 'partial-failure' });
        return;
      }
      setPublishState('success');
      if (result.publicationBase) {
        setWorkflowOrigin((c) => ({ ...c, sourceSnapshotVersionId: result.snapshotVersionId, publicationBase: result.publicationBase }));
      }
      if (result.materialId) setCurrentMaterialId(result.materialId);
      if (result.draftRevision !== undefined) setCurrentRevision(result.draftRevision);
      emitAction('publish', { outcome: 'success' });
      announceReadingV2PublishSuccess(snapshot, result);
      onPublishSuccess?.(snapshot, result);
    } catch (error) {
      const permissionDenied = /permission|denied/i.test(error instanceof Error ? error.message : '');
      setPublishState(permissionDenied ? 'permission-denied' : 'failure');
      toast.error(permissionDenied ? 'Publish permission denied. The previous live snapshot remains active.' : 'Publish failed. The previous live snapshot remains active.');
      emitAction('publish', { outcome: permissionDenied ? 'permission-denied' : 'failure' });
    } finally {
      workflowBusyRef.current = false;
      setWorkflowBusy(false);
    }
  };

  const handleSourceResolution = async (issue: ReadingV2ReviewIssue, kind: ReadingV2SourceResolutionKind, selection: string | readonly string[]) => {
    if (!authoringContext || saving || editingLocked) return;
    let nextContextChanged = false;
    try {
      const resolved = applyReadingV2SourceResolution({
        document: draftDocument,
        authoringContext,
        sourceEvidence,
        selectedPassageSectionId,
        actorId: actorId || metadata.ownerId || 'teacher',
        issue,
        kind,
        selection,
      });
      if (!resolved) return;
      nextContextChanged = resolved.nextContext !== authoringContext;
      commitDocumentChange(resolved.nextDocument, { label: 'Resolved source issue' });
      setAuthoringContext(resolved.nextContext);
      if (resolved.focusTaskGroupId) setSelectedTaskGroupId(resolved.focusTaskGroupId);
      if (resolved.focusStimulusId) setSelectedPassageId(readingV2Ids.stimulusId(resolved.focusStimulusId));
      emitAction(resolved.actionName, { outcome: 'updated', issueId: issue.id });
      if (onSaveDraft) {
        setSaving(true);
        const saved = await onSaveDraft({ ...workflowSnapshot(), document: resolved.nextDocument, authoringContext: resolved.nextContext });
        setCurrentRevision(saved.revision);
        setLocalSaveError(null);
        toast.success('Saved source resolution.');
        emitAction(resolved.actionName, { outcome: 'saved', issueId: issue.id, revision: saved.revision });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this source association.');
      if (nextContextChanged) setLocalSaveError('Could not save the source correction. Your edits are still here.');
    } finally {
      setSaving(false);
    }
  };

  const handleSelectPassage = (passageNumber: number) => {
    const ensured = ensurePassageDocument(draftDocument, passageNumber);
    setDraftDocument(ensured.document);
    setSelectedPassageId(ensured.stimulusId ?? getFirstPassageStimulusId(ensured.document));
    setSelectedTaskGroupId(ensured.sectionId ? ensured.document.sections[ensured.sectionId]?.taskGroupIds[0] ?? undefined : undefined);
    emitAction('metadataEdit', { outcome: `passage-${passageNumber}-selected` });
  };

  const handleAddPassage = () => {
    const passageNumber = Math.max(1, draftDocument.sectionIds.length) + 1;
    const ensured = ensurePassageDocument(draftDocument, passageNumber);
    commitDocumentChange(ensured.document, { label: `Added Passage ${passageNumber}` });
    setSelectedPassageId(ensured.stimulusId ?? getFirstPassageStimulusId(ensured.document));
    setSelectedTaskGroupId(undefined);
    toast.info(`Passage ${passageNumber} added.`);
    emitAction('metadataEdit', { outcome: `passage-${passageNumber}-added` });
  };

  const handleRemovePassage = (passageNumber: number) => {
    const result = removeReadingV2ManualPassage(draftDocument, passageNumber);
    if (!result.removed) {
      toast.warning(result.reason === 'passage-has-question-groups' ? 'Remove the question groups in this passage before deleting it.' : 'At least one passage is required.');
      return;
    }
    const ids = getPassageIdsByNumber(result.document, Math.min(passageNumber, Math.max(1, result.document.sectionIds.length)));
    commitDocumentChange(result.document, { label: `Removed Passage ${passageNumber}` });
    setSelectedPassageId(ids.stimulusId ?? getFirstPassageStimulusId(result.document));
    setSelectedTaskGroupId(ids.sectionId ? result.document.sections[ids.sectionId]?.taskGroupIds[0] ?? undefined : undefined);
    toast.info(`Passage ${passageNumber} removed.`);
    emitAction('metadataEdit', { outcome: `passage-${passageNumber}-removed` });
  };

  const handleMovePassage = (passageNumber: number, direction: 'left' | 'right') => {
    const from = passageNumber - 1;
    const to = direction === 'left' ? from - 1 : from + 1;
    if (from < 0 || to < 0 || to >= draftDocument.sectionIds.length) return;
    const nextSectionIds = [...draftDocument.sectionIds];
    const [moved] = nextSectionIds.splice(from, 1);
    if (!moved) return;
    nextSectionIds.splice(to, 0, moved);
    commitDocumentChange((current) => ({ ...current, sectionIds: nextSectionIds }), { label: `Moved Passage ${passageNumber}` });
    emitAction('metadataEdit', { outcome: `passage-moved-${direction}` });
  };

  const handleAddTaskGroup = (taskType: ReadingV2CanonicalTaskType) => {
    const nextDocument = createManualReadingV2TaskGroup(draftDocument, taskType, getSectionIdForStimulus(draftDocument, selectedPassageId));
    const nextGroupId = Object.keys(nextDocument.taskGroups).find((id) => !draftDocument.taskGroups[id]);
    commitDocumentChange(nextDocument, { label: `Added ${getReadingV2BuildTaskTypeLabel(taskType)} group` });
    setSelectedTaskGroupId(nextGroupId ?? selectedTaskGroupId);
    setAddGroupModalOpen(false);
    toast.info(`${getReadingV2BuildTaskTypeLabel(taskType)} question group added.`);
    emitAction('answerKeyEdit', { outcome: 'manual-question-group-created', taskType });
  };

  const handleMoveGroupInPassage = (taskGroupId: string, direction: 'up' | 'down') => {
    if (!selectedPassageSectionId) return;
    const section = draftDocument.sections[selectedPassageSectionId];
    if (!section) return;
    const cur = section.taskGroupIds.indexOf(readingV2Ids.taskGroupId(taskGroupId));
    const next = direction === 'up' ? cur - 1 : cur + 1;
    if (cur < 0 || next < 0 || next >= section.taskGroupIds.length) return;
    commitDocumentChange(reorderReadingV2TopLevelTaskGroups(draftDocument, selectedPassageSectionId, cur, next), { label: 'Reordered question groups' });
    emitAction('answerKeyEdit', { outcome: `task-group-moved-${direction}` });
  };

  const handleApplyImport = (payload: ReadingV2StudioImportApplyPayload) => {
    if (leaseLocked) return;
    const importedTitle = payload.document.title.trim();
    const keepTitle = metadata.title.trim() && !/^untitled/i.test(metadata.title.trim());
    const nextDocument = keepTitle ? { ...payload.document, title: metadata.title } : payload.document;
    commitDocumentChange(nextDocument, { label: 'Imported reading content' });
    setAuthoringContext(payload.authoringContext);
    setSourceEvidence((prev) => [...prev, payload.sourceRecord]);
    setImportReplaced(true);
    if (!keepTitle && importedTitle) {
      setMetadata((prev) => ({ ...prev, title: importedTitle }));
    }
    setSelectedPassageId(getFirstPassageStimulusId(nextDocument));
    setSelectedTaskGroupId(getFirstTaskGroupId(nextDocument));
    setSelectedQuestionLink(null);
    setImportModalOpen(false);
    emitAction('importMaterial', {
      outcome: payload.importMode,
      passageCount: payload.passageCount,
      questionCount: payload.questionCount,
    });
    toast.success(`Imported ${payload.questionCount} question(s) across ${payload.passageCount} passage(s).`);
  };

  const getGroupRange = (taskGroup: ReadingV2TaskGroup): string => {
    const nums = taskGroup.interactionIds.map((id) => numberByInteractionId.get(id)).filter((n): n is number => n !== undefined);
    if (nums.length === 0) return 'Questions not numbered';
    return nums[0] === nums[nums.length - 1] ? `Question ${nums[0]}` : `Questions ${nums[0]}-${nums[nums.length - 1]}`;
  };

  const selectedAnchor = selectedQuestionLink?.anchorId
    ? draftDocument.anchors[readingV2Ids.anchorId(selectedQuestionLink.anchorId)]
    : undefined;
  const selectedAnchorLabel = selectedAnchor && selectedAnchor.stimulusId === selectedPassageId
    ? selectedAnchor.label || selectedAnchor.anchorId
    : undefined;

  return (
    <main className="rv2-studio-root reading-v2-studio reading-v2-studio--build" data-host={host} data-mode={mode} data-theme={theme} data-studio-theme={theme}>
      <div className="rv2-amb-grid" data-sidebar-hidden={sidebarCollapsed ? 'true' : 'false'} inert={importModalOpen ? true : undefined}>
        <ReadingV2StudioTopBar
          metadata={metadata}
          totalQuestions={totalQuestions}
          isPublishedRevision={mode === 'revise-published'}
          publishState={publishState}
          saveState={saving ? 'saving' : saveState}
          saveBlocked={saveBlocked}
          publishBlocked={publishBlocked || leaseLocked}
          workflowBusy={workflowBusy || leaseLocked}
          blockerCount={triageBuckets.blockers.length}
          suggestionCount={triageBuckets.suggestions.length}
          importNoteCount={triageBuckets.importNotes.length}
          theme={theme}
          sidebarCollapsed={sidebarCollapsed}
          onToggleTheme={handleToggleTheme}
          onExpandSidebar={() => setSidebarCollapsed(false)}
          onBack={() => setExitPending(true)}
          onMetadataChange={(nextMetadata) => {
            setMetadata(nextMetadata);
            if (nextMetadata.title !== metadata.title) {
              commitDocumentChange((c) => ({ ...c, title: nextMetadata.title }), { label: 'Edited title', coalesceKey: 'doc:title' });
            }
            emitAction('metadataEdit', { outcome: nextMetadata.title !== metadata.title ? 'workspaceTitleChange' : 'workspaceMetadataChange', visibility: nextMetadata.visibility });
          }}
          onOpenReviewIssues={() => { setReviewIssuesOpen(true); emitAction('reviewIssuesOpen', { issueCount: reviewIssues.length }); }}
          onNextReviewIssue={handleNextReviewIssue}
          onSaveDraft={() => void handleSaveDraft()}
          onPreview={() => void handlePreview()}
          onPublish={() => void handlePublish()}
          onSettingsToggle={(open) => emitAction('settingsEdit', { outcome: open ? 'opened' : 'closed' })}
          canUndo={undoHistory.canUndo}
          canRedo={undoHistory.canRedo}
          lastUndoLabel={undoHistory.lastUndoLabel}
          lastRedoLabel={undoHistory.lastRedoLabel}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onOpenImport={() => { setImportModalOpen(true); emitAction('openModal', { outcome: 'import-modal-opened' }); }}
        />

        <ReadingV2PassageSidebar
          document={draftDocument}
          passageSlots={passageSlots}
          selectedPassageNumber={selectedPassageNumber}
          canEditPassageCollection={canEditPassageCollection}
          editingLocked={editingLocked}
          passageFocusRequest={passageFocusRequest}
          selectedAnchorLabel={selectedAnchorLabel}
          onCollapseSidebar={() => setSidebarCollapsed(true)}
          onSelectPassage={handleSelectPassage}
          onAddPassage={canEditPassageCollection ? handleAddPassage : undefined}
          onRemovePassage={canEditPassageCollection ? handleRemovePassage : undefined}
          onMovePassage={handleMovePassage}
          onPassageTitleChange={(num, title) => {
            const next = updateReadingV2PassageTitle(draftDocument, num, title);
            commitDocumentChange(next, { label: `Edited Passage ${num} title`, coalesceKey: `passage:${num}:title` });
            setSelectedPassageId(getPassageIdsByNumber(next, num).stimulusId ?? selectedPassageId);
            emitAction('metadataEdit', { outcome: `passage-${num}-title-updated` });
          }}
          onPassageTextChange={(num, paragraphs: readonly ReadingV2PassageParagraph[]) => {
            const next = updateReadingV2PassageText(draftDocument, num, paragraphs);
            if (!next) {
              toast.error('Could not edit this passage. Keep blocks linked to questions and try again.');
              return false;
            }
            commitDocumentChange(next, { label: `Edited Passage ${num} text`, coalesceKey: `passage:${num}:text` });
            setSelectedPassageId(getPassageIdsByNumber(next, num).stimulusId ?? selectedPassageId);
            emitAction('metadataEdit', { outcome: `passage-${num}-text-updated` });
            return true;
          }}
          onDocumentChange={(nextDoc) => commitDocumentChange(normalizeStructuredDocumentThroughEditorBlocks(nextDoc).document, { label: 'Edited passage content' })}
          onPassageEditorAction={(action, meta) => emitAction('passageEditorAction', { outcome: action, ...meta })}
        />

        <div className="rv2-amb-main">
          {tabLease.otherTabActive ? (
            <section className="rv2-studio-banner" data-tone="warn" role="status" data-testid="rv2-tab-lease-banner" aria-label="Another tab active">
              <span>Another browser tab currently holds the editing lease for this draft. Take over before saving to avoid overwriting edits.</span>
              <div className="rv2-studio-banner-actions">
                <button
                  type="button"
                  className="rv2-soft-btn is-xs is-primary"
                  data-testid="rv2-tab-lease-takeover-btn"
                  onClick={() => {
                    tabLease.takeOver();
                    emitAction('operationalStateAction', { outcome: 'tab-lease-take-over' });
                    if (onReloadLatest) {
                      void handleReloadLatest();
                    } else {
                      toast.info('Took over editing in this tab.');
                    }
                  }}
                >
                  Take over editing
                </button>
              </div>
            </section>
          ) : null}

          {exitPending ? (
            <section className="rv2-studio-banner" data-tone="warn" aria-label="Exit confirmation">
              <span>Leave Reading V2 Studio? Save your draft first if you want to keep recent changes.</span>
              <div className="rv2-studio-banner-actions">
                <button type="button" className="rv2-soft-btn is-xs is-outlined" onClick={() => setExitPending(false)}>Stay</button>
                <button type="button" className="rv2-soft-btn is-xs is-danger" onClick={() => { setExitPending(false); emitAction('exitStudio', { outcome: 'requested' }); onExit?.(); }}>
                  Leave Workspace
                </button>
              </div>
            </section>
          ) : null}

          {saveBlocked ? (
            <section className="rv2-studio-banner" data-tone="danger" role="alert" aria-label="Draft save recovery">
              <span>{saveError ?? localSaveError ?? 'This draft has a newer saved version or could not be saved. Your local edits are still here.'}</span>
              <div className="rv2-studio-banner-actions">
                {onDuplicateDraft ? <button type="button" className="rv2-soft-btn is-xs is-primary" disabled={editingLocked} onClick={() => void handleDuplicateDraft()}>Keep as a copy</button> : null}
                {onReloadLatest ? <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={editingLocked} onClick={() => void handleReloadLatest()}>Reload latest</button> : null}
              </div>
            </section>
          ) : null}

          {stateContract.actionLabel && operationalState !== 'conflict' ? (
            <section className="rv2-studio-banner" data-tone="warn" role="status">
              <span>{workflowMessage ?? stateContract.message}</span>
              <button type="button" className="rv2-soft-btn is-xs is-outlined" onClick={() => emitAction('operationalStateAction', { outcome: operationalState })}>
                {stateContract.actionLabel}
              </button>
            </section>
          ) : null}

          <ReadingV2DuplicateWarningPanel warnings={duplicateWarnings} />

          <section
            className="rv2-editorial-sheet"
            aria-label={`Passage ${selectedPassageNumber} question groups`}
            inert={editingLocked ? true : undefined}
          >
            <div className="rv2-sheet-nav">
              <div className="rv2-sheet-heading">
                <h2>Passage {selectedPassageNumber} Questions</h2>
                <span className="rv2-sheet-meta">{selectedPassageTaskGroups.length} {selectedPassageTaskGroups.length === 1 ? 'group' : 'groups'}</span>
              </div>
              <button type="button" className="rv2-soft-btn is-xs is-primary" data-testid="rv2-add-question-group-btn" disabled={editingLocked} onClick={() => { setAddGroupModalOpen(true); emitAction('openModal', { outcome: 'add-question-group-opened' }); }}>
                + Add Question Group
              </button>
            </div>

            <div className="rv2-sheet-body">
              {selectedPassageTaskGroups.length === 0 ? (
                <div className="rv2-sheet-empty">
                  <p>No question groups in Passage {selectedPassageNumber} yet.</p>
                  <button type="button" className="rv2-soft-btn is-xs is-primary" disabled={editingLocked} onClick={() => { setAddGroupModalOpen(true); emitAction('openModal', { outcome: 'add-question-group-opened' }); }}>
                    Add Question Group
                  </button>
                </div>
              ) : (
                selectedPassageTaskGroups.map((taskGroup, groupIndex) => {
                  const groupInteractions = taskGroup.interactionIds
                    .map((id) => draftDocument.interactions[id])
                    .filter((item): item is ReadingV2Interaction => item !== undefined);
                  const primaryOptionSetId = taskGroup.optionSetRefs[0];
                  const optionSet = primaryOptionSetId ? draftDocument.optionSets[primaryOptionSetId] : undefined;
                  const groupIssues = reviewIssues.filter(
                    (issue) =>
                      issue.target.taskGroupId === taskGroup.taskGroupId ||
                      (issue.target.interactionId && taskGroup.interactionIds.includes(readingV2Ids.interactionId(issue.target.interactionId))),
                  );

                  return (
                    <ReadingV2StudioGroupCard
                      key={taskGroup.taskGroupId}
                      document={draftDocument}
                      taskGroup={taskGroup}
                      groupIndex={groupIndex}
                      totalGroupsInPassage={selectedPassageTaskGroups.length}
                      interactions={groupInteractions}
                      optionSet={optionSet}
                      optionSets={draftDocument.optionSets}
                      visibleRange={getGroupRange(taskGroup)}
                      numberByInteractionId={numberByInteractionId}
                      authoringNumbers={authoringNumbers}
                      expanded={activeExpandedGroupId === taskGroup.taskGroupId}
                      highlighted={highlightedGroupId === taskGroup.taskGroupId}
                      editingLocked={editingLocked}
                      selectedQuestionLink={selectedQuestionLink}
                      reviewIssues={groupIssues}
                      onToggleExpand={() =>
                        setSelectedTaskGroupId(
                          activeExpandedGroupId === taskGroup.taskGroupId ? null : taskGroup.taskGroupId,
                        )
                      }
                      onMoveGroup={(dir) => handleMoveGroupInPassage(taskGroup.taskGroupId, dir)}
                      onTaskGroupChange={(tg) => {
                        const prevGroup = latestDocumentRef.current.taskGroups[tg.taskGroupId] as unknown as Record<string, unknown> | undefined;
                        const fieldSig = getChangedFieldSignature(prevGroup, tg as unknown as Record<string, unknown>);
                        const nextDoc = updateTaskGroup(draftDocument, tg);
                        if (authoringContext) setAuthoringContext(recordReadingV2AuthoredInstructionEdit(authoringContext, draftDocument, nextDoc, tg.taskGroupId, actorId ?? metadata.ownerId ?? 'teacher', new Date().toISOString()));
                        commitDocumentChange((c) => updateTaskGroup(c, tg), { label: 'Edited question group', coalesceKey: `tg:${tg.taskGroupId}:${fieldSig}` });
                        emitAction('answerKeyEdit', { outcome: 'task-group-updated' });
                      }}
                      onInteractionChange={(interaction) => {
                        const prevItem = latestDocumentRef.current.interactions[interaction.interactionId] as unknown as Record<string, unknown> | undefined;
                        const fieldSig = getChangedFieldSignature(prevItem, interaction as unknown as Record<string, unknown>);
                        commitDocumentChange((c) => updateInteractionWithAnswerKeyCleanup(c, interaction), { label: 'Edited question', coalesceKey: `q:${interaction.interactionId}:${fieldSig}` });
                        emitAction('answerKeyEdit', { outcome: 'interaction-updated' });
                      }}
                      onInteractionRemove={(id, group) => commitDocumentChange((c) => removeInteraction(c, id, group), { label: 'Removed question' })}
                      onOptionSetChange={(os) => commitDocumentChange((c) => updateOptionSet(c, os), { label: 'Edited options', coalesceKey: `opt:${os.optionSetId}` })}
                      onDocumentChange={(nextDoc) => {
                        const normalizedDoc = normalizeStructuredDocumentThroughEditorBlocks(nextDoc).document;
                        if (authoringContext) {
                          setAuthoringContext(
                            recordReadingV2AuthoredInstructionEdit(
                              authoringContext,
                              draftDocument,
                              normalizedDoc,
                              taskGroup.taskGroupId,
                              actorId ?? metadata.ownerId ?? 'teacher',
                              new Date().toISOString(),
                            ),
                          );
                        }
                        commitDocumentChange(normalizedDoc, { label: 'Edited structured task', coalesceKey: `struct:${taskGroup.taskGroupId}` });
                      }}
                      onTableCompletionAction={(outcome, meta) => emitAction('tableCompletionEdit', { outcome, ...meta })}
                      onReviewIssueActivate={(issue) => { setSelectedIssueId(issue.id); setReviewIssuesOpen(true); emitAction('reviewIssuesOpen', { issueId: issue.id, issueCount: reviewIssues.length }); }}
                      onQuestionLinkNavigation={(target) => {
                        setSelectedQuestionLink(target);
                        if (target.taskGroupId) setSelectedTaskGroupId(target.taskGroupId);
                        const anchor = target.anchorId ? draftDocument.anchors[readingV2Ids.anchorId(target.anchorId)] : undefined;
                        if (anchor?.stimulusId) {
                          setSelectedPassageId(anchor.stimulusId);
                          setSidebarCollapsed(false);
                        }
                        emitAction('questionLinkNavigate', { outcome: target.source, anchorId: target.anchorId, interactionId: target.interactionId, taskGroupId: target.taskGroupId });
                      }}
                      onQuestionLinkRepair={(outcome, meta) => emitAction('questionLinkRepair', { outcome, ...meta })}
                      onAddQuestion={(group) => {
                        commitDocumentChange(createQuestionForTaskGroup(draftDocument, group).document, { label: 'Added question' });
                        setSelectedTaskGroupId(group.taskGroupId);
                        emitAction('answerKeyEdit', { outcome: 'question-added' });
                      }}
                      onDuplicateQuestionGroup={(group) => {
                        const res = duplicateTaskGroup(draftDocument, group, getReadingV2BuildTaskTypeLabel(group.officialTaskType));
                        commitDocumentChange(res.document, { label: 'Duplicated question group' });
                        setSelectedTaskGroupId(res.taskGroupId);
                        toast.info(`${getReadingV2BuildTaskTypeLabel(group.officialTaskType)} question group duplicated.`);
                        emitAction('answerKeyEdit', { outcome: 'question-group-duplicated', taskType: group.officialTaskType });
                      }}
                      onDeleteQuestionGroup={(group) => {
                        const nextDoc = removeTaskGroup(draftDocument, group);
                        const remainingInPassage = selectedPassageSectionId
                          ? nextDoc.sections[selectedPassageSectionId]?.taskGroupIds[0]
                          : undefined;
                        commitDocumentChange(nextDoc, { label: 'Deleted question group' });
                        setSelectedTaskGroupId(remainingInPassage ?? getFirstTaskGroupId(nextDoc));
                        toast.info(`${getReadingV2BuildTaskTypeLabel(group.officialTaskType)} question group deleted.`);
                        emitAction('answerKeyEdit', { outcome: 'question-group-deleted', taskType: group.officialTaskType });
                      }}
                    />
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>

      <ReadingV2ReviewIssuesPanel
        issues={reviewIssues}
        selectedIssueId={selectedIssueId}
        open={reviewIssuesOpen}
        onOpenChange={(open) => { setReviewIssuesOpen(open); emitAction(open ? 'reviewIssuesOpen' : 'reviewIssuesClose', { issueCount: reviewIssues.length }); }}
        onIssueActivate={handleIssueActivate}
        renderResolution={(issue) =>
          hasReadingV2SourceResolution(issue, authoringContext) ? (
            <ReadingV2SourceResolutionActions
              issue={issue}
              document={draftDocument}
              authoringContext={authoringContext}
              sourceEvidence={sourceEvidence}
              orderedTaskGroups={orderedTaskGroups}
              authoringNumbers={authoringNumbers}
              passageSlots={passageSlots}
              canEditPassageCollection={canEditPassageCollection}
              saving={saving || editingLocked}
              onResolve={(targetIssue, kind, selection) => void handleSourceResolution(targetIssue, kind, selection)}
            />
          ) : undefined
        }
      />

      {addGroupModalOpen ? (
        <AddQuestionGroupModal
          onClose={() => { setAddGroupModalOpen(false); emitAction('openModal', { outcome: 'add-question-group-closed' }); }}
          onContinue={handleAddTaskGroup}
        />
      ) : null}

      <ReadingV2ImportModal
        open={importModalOpen}
        existingQuestionCount={totalQuestions}
        hasExistingContent={hasExistingContent}
        materialKind={metadata.materialKind}
        ownerId={metadata.ownerId || actorId || 'teacher'}
        currentDocumentId={draftDocument.documentId}
        onApplyImport={handleApplyImport}
        onTrackAction={(action, meta) => emitAction(action, meta)}
        onClose={() => setImportModalOpen(false)}
      />

      {previewProjection ? <ReadingV2PreviewOverlay projection={previewProjection} onClose={() => setPreviewProjection(null)} /> : null}
    </main>
  );
}
