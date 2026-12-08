// @ts-nocheck
// Reading V2 Studio boundary: this shell owns canonical draft authoring for V2 only.
// Runtime, launch, results, and legacy Reading editor payloads must stay outside this component.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useClipboard } from '../../../core/platform';
import { READING_V2_ENGINE } from '../../../config/readingV2FeatureFlags';
import { FEATURE_IDS } from '../../../config/featureRegistry';
import {
  READING_V2_SCHEMA_VERSION,
  readingV2Ids,
  type ReadingV2Document,
  type ReadingV2DraftRecord,
  type ReadingV2Interaction,
  type ReadingV2PassageParagraph,
  type ReadingV2StimulusId,
  type ReadingV2TaskGroup,
  type ReadingV2TaskGroupId,
} from '../../../types/readingV2.types';
import {
  READING_V2_TASK_TAXONOMY,
  type ReadingV2CanonicalTaskType,
} from '../../../types/readingV2Taxonomy';
import { readReadingV2InstructionFacts } from '../../../services/reading-v2/readingV2InstructionTemplates.service';
import {
  countReadingV2QuestionSlots,
  deriveReadingV2VisibleNumbers,
  readingV2InteractionQuestionCount,
} from '../../../services/reading-v2/readingV2Numbering.service';
import type { ReadingV2DerivedProjection } from '../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2AutoSplitDuplicateWarning,
} from '../../../services/reading-v2/readingV2PublishPipeline.service';
import type { ReadingV2DuplicateMatch } from '../../../services/reading-v2/readingV2PassageDuplicateGuard.service';
import { writeReadingV2AuditEvent } from '../../../services/reading-v2/readingV2AuditTrail.service';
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
  getReadingV2StudioModeLabel,
  getSectionIdForStimulus,
  normalizeStructuredDocumentThroughEditorBlocks,
  removeInteraction,
  removeReadingV2ManualPassage,
  removeTaskGroup,
  reorderReadingV2LinkedStimuli,
  reorderReadingV2TopLevelTaskGroups,
  summarizeStructuredTaskState,
  updateInteractionWithAnswerKeyCleanup,
  updateOptionSet,
  updateReadingV2PassageText,
  updateReadingV2PassageTitle,
  updateTaskGroup,
} from '../../../services/reading-v2/readingV2StudioMutations';
import { readingV2StudioRepository, type ReadingV2StudioWorkflowOrigin } from '../../../services/reading-v2/readingV2StudioWorkflow.service';
import {
  buildReadingV2TeacherImportDiagnostics,
  buildReadingV2StudioParsingDiagnostics,
  formatReadingV2StudioParsingDiagnostics,
} from '../../../services/reading-v2/readingV2StudioParsingDiagnostics.service';
import {
  evaluateReadingV2AuthoringReadiness,
  bindReadingV2SourceRequirement,
  getReadingV2SourceBankTargets,
  interpretReadingV2SourceRequirement,
  recordReadingV2AuthoredInstructionEdit,
  resolveReadingV2AnswerKeyRow,
  restoreReadingV2SourceInstruction,
  correctReadingV2PassageSourceSpan,
  correctReadingV2SourceQuestionRange,
  resolveReadingV2SourceBankRequirement,
  associateReadingV2ImportedContent,
  type ReadingV2AuthoringSourceRecord,
} from '../../../services/reading-v2/readingV2AuthoringQuality.service';
import { mapReadingV2AuthoringFindingsToReviewIssues, type ReadingV2ReviewIssue } from '../../../services/reading-v2/readingV2ReviewIssueMapping.service';
import {
  ReadingV2BuildWorkspace,
  getReadingV2BuildTaskTypeLabel,
  type ReadingV2BuildPassageSlot,
  type ReadingV2QuestionLinkTarget,
} from './ReadingV2BuildWorkspace';
import { ReadingV2DeveloperDetailsModal } from './ReadingV2DeveloperDetailsModal';
import type { ReadingV2ImportCandidate } from './ReadingV2ImportReviewPanel';
import { ReadingV2MetadataPanel, type ReadingV2StudioMetadata } from './ReadingV2MetadataPanel';
import { ReadingV2PassageAssetPanel } from './ReadingV2PassageAssetPanel';
import { ReadingV2PreviewOverlay } from './ReadingV2PreviewOverlay';
import { ReadingV2DuplicateWarningPanel } from './ReadingV2DuplicateWarningPanel';
import {
  type ReadingV2TeacherStudioStep,
} from './ReadingV2TeacherStudioPanels';
import {
  READING_V2_STUDIO_OPERATIONAL_STATES,
  type ReadingV2StudioOperationalStateId,
} from './ReadingV2StudioOperationalStates';
import { toast } from '../../modern/ToastNotification';
import './ReadingV2StudioShell.css';

export type ReadingV2StudioMode =
  | 'create-blank'
  | 'create-from-import'
  | 'create-from-auto'
  | 'resume-draft'
  | 'revise-published'
  | 'duplicate-material'
  | 'extract-task-group-material';

export type ReadingV2StudioTab = ReadingV2TeacherStudioStep;

export interface ReadingV2ReturnContext {
  readonly surface: 'teacher-lobby' | 'material-profile' | 'direct-studio-route';
  readonly label: string;
}

export interface ReadingV2StudioActionMetadata {
  readonly [key: string]: unknown;
  readonly mode: ReadingV2StudioMode;
  readonly tab?: ReadingV2StudioTab;
  readonly step?: ReadingV2TeacherStudioStep;
  readonly host?: 'page' | 'modal';
  readonly outcome?: string;
  readonly draftId?: string;
  readonly materialId?: string;
  readonly revision?: number;
  readonly taskType?: ReadingV2CanonicalTaskType;
}

export type ReadingV2StudioActionHandler = (
  actionName: string,
  metadata?: ReadingV2StudioActionMetadata,
) => void;

export interface ReadingV2StudioWorkflowSnapshot {
  readonly draftId: string;
  readonly materialId?: string;
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly revision: number;
  readonly returnContext?: string;
}

export interface ReadingV2StudioSaveResult {
  readonly revision: number;
}

export interface ReadingV2StudioConflictReloadResult {
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly resolvedSourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly revision: number;
}

export interface ReadingV2StudioConflictDuplicateResult {
  readonly draftId: string;
  readonly materialId?: string;
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly resolvedSourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly revision: number;
}

export interface ReadingV2StudioExtractionRequest {
  readonly taskGroupIds: readonly ReadingV2TaskGroupId[];
  readonly materialKind: 'task-group-material' | 'extracted-task-group-material';
}

export interface ReadingV2StudioExtractionResult {
  readonly draftId: string;
  readonly materialId?: string;
  readonly document: ReadingV2Document;
  readonly metadata: ReadingV2StudioMetadata;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly resolvedSourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly revision: number;
}

export interface ReadingV2StudioPublishResult {
  readonly snapshotVersionId: string;
  readonly materialId?: string;
  readonly publicationBase?: import('../../../types/readingV2.types').ReadingV2AuthoringPublicationBase;
  readonly draftRevision?: number;
  readonly firebaseCommitStatus?: 'committed' | 'already-committed';
  readonly firebaseCommitPath?: string;
  readonly firebaseOperationCount?: number;
  readonly publishOutcome?: 'success' | 'partial-failure';
  readonly duplicateWarnings?: readonly ReadingV2AutoSplitDuplicateWarning[];
  readonly generatedReadingPassages?: readonly {
    readonly materialId: string;
    readonly snapshotVersionId: string;
    readonly title: string;
  }[];
}

const announcementTitle = (value: string | undefined, fallback: string): string => {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
};

const announceReadingV2PublishSuccess = (
  snapshot: ReadingV2StudioWorkflowSnapshot,
  result: ReadingV2StudioPublishResult,
) => {
  const masterTitle = announcementTitle(snapshot.metadata.title || snapshot.document.title, 'Untitled Reading V2 test');

  toast.success(`Published "${masterTitle}". It is now visible in My Content.`);
  result.generatedReadingPassages?.forEach((passage) => {
    toast.success(`Created Reading Passage "${announcementTitle(passage.title, 'Untitled Reading Passage')}" from "${masterTitle}".`);
  });
};

const getInitialStudioStep = (mode: ReadingV2StudioMode): ReadingV2TeacherStudioStep =>
  mode === 'create-from-import' || mode === 'create-from-auto' ? 'Passages' : 'Test Info';

const EMPTY_SOURCE_EVIDENCE: readonly ReadingV2AuthoringSourceRecord[] = [];

export {
  convertReadingV2PassageBlock,
  createManualReadingV2TaskGroup,
  createReadingV2ManualPassage,
  removeTaskGroup,
  reorderReadingV2LinkedStimuli,
  reorderReadingV2TopLevelTaskGroups,
  updateReadingV2PassageText,
};

export interface ReadingV2StudioShellProps {
  readonly mode: ReadingV2StudioMode;
  readonly document?: ReadingV2Document;
  readonly metadata?: Partial<ReadingV2StudioMetadata>;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly workflowOrigin?: ReadingV2StudioWorkflowOrigin;
  readonly resolvedSourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly actorId?: string;
  readonly returnContext?: ReadingV2ReturnContext;
  readonly host?: 'page' | 'modal';
  readonly operationalState?: ReadingV2StudioOperationalStateId;
  readonly importCandidate?: ReadingV2ImportCandidate;
  readonly draftId?: string;
  readonly materialId?: string;
  readonly revision?: number;
  readonly saveState?: 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
  readonly saveError?: string | null;
  readonly onAction?: ReadingV2StudioActionHandler;
  readonly onSaveDraft?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioSaveResult | Promise<ReadingV2StudioSaveResult>;
  readonly onDraftChange?: (snapshot: ReadingV2StudioWorkflowSnapshot) => void;
  readonly onReloadLatest?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioConflictReloadResult | Promise<ReadingV2StudioConflictReloadResult>;
  readonly onDuplicateDraft?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioConflictDuplicateResult | Promise<ReadingV2StudioConflictDuplicateResult>;
  readonly onPreview?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2DerivedProjection | Promise<ReadingV2DerivedProjection>;
  readonly onPublish?: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioPublishResult | Promise<ReadingV2StudioPublishResult>;
  readonly onPublishSuccess?: (
    snapshot: ReadingV2StudioWorkflowSnapshot,
    result: ReadingV2StudioPublishResult,
  ) => void;
  readonly onDiscard?: (snapshot: ReadingV2StudioWorkflowSnapshot) => void | Promise<void>;
  readonly onExtract?: (
    snapshot: ReadingV2StudioWorkflowSnapshot,
    request: ReadingV2StudioExtractionRequest,
  ) => ReadingV2StudioExtractionResult | Promise<ReadingV2StudioExtractionResult>;
  readonly onExit?: () => void;
}

const DIAG_PREFIX = '[Diag][ReadingV2Studio]';

const logStudioDiagnostic = (
  event: string,
  payload: Record<string, unknown>,
): void => {
  if (!import.meta.env.DEV || import.meta.env.MODE === 'test') {
    return;
  }

  console.log(`${DIAG_PREFIX} ${event}`, payload);
};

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
  importCandidate,
  draftId,
  materialId,
  revision = 0,
  saveState = 'idle',
  saveError,
  onAction,
  onSaveDraft,
  onDraftChange,
  onReloadLatest,
  onDuplicateDraft,
  onPreview,
  onPublish,
  onPublishSuccess,
  onExtract,
  onExit,
}: ReadingV2StudioShellProps) {
  const { writeText: writeClipboardText } = useClipboard();
  const initialDocument = useMemo(
    () => documentOverride ?? createBlankReadingV2Document(),
    [documentOverride],
  );
  const initialMetadata = useMemo(
    () => createDefaultReadingV2StudioMetadata(metadataOverrides),
    [metadataOverrides],
  );
  const [activeStep, setActiveStep] = useState<ReadingV2TeacherStudioStep>(() => getInitialStudioStep(mode));
  const [draftDocument, setDraftDocument] = useState<ReadingV2Document>(initialDocument);
  const [currentImportCandidate, setCurrentImportCandidate] = useState(importCandidate);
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
  const [lastPublishCommitPath, setLastPublishCommitPath] = useState<string | null>(null);
  const [duplicateWarnings, setDuplicateWarnings] = useState<readonly ReadingV2AutoSplitDuplicateWarning[]>([]);
  const [showDeveloperDetails, setShowDeveloperDetails] = useState(false);
  const [diagnosticCopyState, setDiagnosticCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [extractionTaskGroupIds, setExtractionTaskGroupIds] = useState<readonly ReadingV2TaskGroupId[]>([]);
  const [extractionMaterialKind, setExtractionMaterialKind] = useState<
    ReadingV2StudioExtractionRequest['materialKind']
  >('extracted-task-group-material');
  const draftChangeHydratedRef = useRef(false);
  const draftPropsSyncRef = useRef(false);
  const [selectedTaskGroupId, setSelectedTaskGroupId] = useState<string | null>(() =>
    getFirstTaskGroupId(initialDocument),
  );
  const [selectedPassageId, setSelectedPassageId] = useState<ReadingV2StimulusId | null>(() =>
    getFirstPassageStimulusId(initialDocument),
  );
  const [selectedQuestionLink, setSelectedQuestionLink] = useState<ReadingV2QuestionLinkTarget | null>(null);

  const orderedTaskGroups = useMemo(
    () =>
      draftDocument.sectionIds.flatMap((sectionId) => {
        const section = draftDocument.sections[sectionId];
        return section
          ? section.taskGroupIds
              .map((taskGroupId) => draftDocument.taskGroups[taskGroupId])
              .filter((taskGroup): taskGroup is ReadingV2TaskGroup => taskGroup !== undefined)
          : [];
      }),
    [draftDocument],
  );
  const visibleNumbers = useMemo(
    () => deriveReadingV2VisibleNumbers(orderedTaskGroups, draftDocument.interactions),
    [draftDocument.interactions, orderedTaskGroups],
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
  const selectedTaskGroup = selectedTaskGroupId ? draftDocument.taskGroups[selectedTaskGroupId] : orderedTaskGroups[0];
  const selectedPassageSectionId = getSectionIdForStimulus(draftDocument, selectedPassageId);
  const selectedPassageNumber = Math.max(
    1,
    selectedPassageSectionId ? draftDocument.sectionIds.indexOf(selectedPassageSectionId) + 1 : 1,
  );
  const passageSlots = useMemo<readonly ReadingV2BuildPassageSlot[]>(() =>
    Array.from({ length: Math.max(1, draftDocument.sectionIds.length) }, (_, index) => {
      const passageNumber = index + 1;
      const sectionId = draftDocument.sectionIds[index];
      const section = sectionId ? draftDocument.sections[sectionId] : undefined;
      const stimulusId = section?.stimulusIds[0];
      const stimulus = stimulusId ? draftDocument.stimuli[stimulusId] : undefined;
      const text = getPassageText(stimulus);
      const title = stimulus?.title ?? section?.title ?? '';
      const questionGroups = section
        ? section.taskGroupIds
            .map((taskGroupId) => draftDocument.taskGroups[taskGroupId])
            .filter((taskGroup): taskGroup is ReadingV2TaskGroup => taskGroup !== undefined)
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
          (total, taskGroup) => total + countReadingV2QuestionSlots(
            taskGroup.interactionIds.flatMap((interactionId) => {
              const interaction = draftDocument.interactions[interactionId];
              return interaction ? [interaction] : [];
            }),
          ),
          0,
        ),
      };
    }),
  [draftDocument]);
  const selectedPassageTaskGroups = selectedPassageSectionId
    ? orderedTaskGroups.filter((taskGroup) => taskGroup.sectionId === selectedPassageSectionId)
    : [];
  const canEditPassageCollection =
    metadata.materialKind !== 'reading-passage' &&
    (mode === 'create-blank' || mode === 'create-from-import' || mode === 'create-from-auto');
  const selectedExtractionTaskGroupIds =
    extractionTaskGroupIds.length > 0
      ? extractionTaskGroupIds
      : selectedTaskGroup
        ? [selectedTaskGroup.taskGroupId]
        : [];
  const readiness = useMemo(() => evaluateReadingV2AuthoringReadiness({ document: draftDocument, metadata, authoringContext }, sourceEvidence), [draftDocument, metadata, authoringContext, sourceEvidence]);
  const validationResult = readiness.validationResult;
  const reviewIssues = useMemo(() => mapReadingV2AuthoringFindingsToReviewIssues(readiness.findings, draftDocument), [readiness.findings, draftDocument]);
  const teacherImportDiagnostics = useMemo(() => buildReadingV2TeacherImportDiagnostics({
    document: draftDocument,
    metadata,
    importCandidate: currentImportCandidate,
    validationResult,
    mode,
    activeStep,
    draftId: currentDraftId,
    materialId: currentMaterialId,
    revision: currentRevision,
  }), [
    activeStep,
    currentDraftId,
    currentImportCandidate,
    currentMaterialId,
    currentRevision,
    draftDocument,
    metadata,
    mode,
    validationResult,
  ]);
  const hasImportCandidate = currentImportCandidate !== undefined;
  const stateContract = READING_V2_STUDIO_OPERATIONAL_STATES[operationalState];
  const publishBlocked = !readiness.canPublish;
  useEffect(() => {
    setActiveStep(getInitialStudioStep(mode));
  }, [mode]);

  useEffect(() => {
    draftPropsSyncRef.current = true;
    setDraftDocument(initialDocument);
    setCurrentDraftId(draftId ?? initialDocument.documentId);
    setSelectedTaskGroupId(getFirstTaskGroupId(initialDocument));
    setSelectedPassageId(getFirstPassageStimulusId(initialDocument));
    setSelectedQuestionLink(null);
    setExtractionTaskGroupIds([]);
  }, [draftId, initialDocument]);

  useEffect(() => {
    setCurrentMaterialId(materialId);
  }, [materialId]);

  useEffect(() => {
    setCurrentImportCandidate(importCandidate);
  }, [importCandidate]);

  useEffect(() => {
    setMetadata(initialMetadata);
  }, [initialMetadata]);

  useEffect(() => { setAuthoringContext(authoringContextOverride); }, [authoringContextOverride]);
  useEffect(() => { setSourceEvidence(resolvedSourceEvidence); }, [resolvedSourceEvidence]);
  useEffect(() => { setWorkflowOrigin(workflowOriginOverride ?? { mode }); }, [workflowOriginOverride, mode]);

  useEffect(() => {
    setCurrentRevision(revision);
  }, [revision]);

  useEffect(() => {
    setDiagnosticCopyState('idle');
  }, [currentImportCandidate, draftDocument, metadata]);

  useEffect(() => {
    logStudioDiagnostic('studio_context_ready', {
      mode,
      host,
      activeStep,
      taskGroupCount: orderedTaskGroups.length,
      validationIssueCount: validationResult.issues.length,
      publishBlocked,
    });
  }, [activeStep, host, mode, orderedTaskGroups.length, publishBlocked, validationResult.issues.length]);

  const emitAction = (actionName: string, metadataPatch: Partial<ReadingV2StudioActionMetadata> = {}) => {
    onAction?.(actionName, {
      mode,
      tab: activeStep,
      step: activeStep,
      host,
      draftId: currentDraftId,
      materialId: currentMaterialId,
      returnSurface: returnContext.surface,
      returnLabel: returnContext.label,
      revision: currentRevision,
      ...metadataPatch,
    });
  };

  const workflowSnapshot = (): ReadingV2StudioWorkflowSnapshot => ({
    draftId: currentDraftId,
    materialId: currentMaterialId,
    document: draftDocument,
    metadata,
    authoringContext,
    workflowOrigin,
    revision: currentRevision,
    returnContext: returnContext.surface,
  });

  const emitDuplicateWarningAction = (
    actionName: string,
    match: ReadingV2DuplicateMatch,
    warning: ReadingV2AutoSplitDuplicateWarning,
  ) => {
    emitAction(actionName, {
      passageMaterialId: warning.passageMaterialId,
      materialId: match.materialId,
      duplicateMaterialId: match.materialId,
      duplicateState: match.state,
      similarity: match.combinedSimilarityPercent,
      combinedSimilarityPercent: match.combinedSimilarityPercent,
      source: 'studio_publish_duplicate_warning',
    });

    const auditActionByFeatureAction = {
      reading_passage_duplicate_use_existing: 'reading_duplicate_warning_existing_used',
      reading_passage_duplicate_restore_and_use: 'reading_duplicate_warning_restore_used',
      reading_passage_duplicate_create_new_anyway: 'reading_duplicate_warning_bypassed',
    } as const;
    const auditAction = auditActionByFeatureAction[actionName as keyof typeof auditActionByFeatureAction];

    if (!auditAction) {
      return;
    }

    const createdAt = new Date().toISOString();
    const actorUserId = actorId || metadata.ownerId;
    if (!actorUserId) {
      toast.error('Sign in again before choosing how to use this passage.');
      return;
    }
    const eventId = `${currentDraftId}:${auditAction}:${warning.passageMaterialId}:${match.materialId}:${Date.now()}`;

    void writeReadingV2AuditEvent({
      eventId,
      createdAt,
      actorUserId,
      actorRole: 'teacher',
      action: auditAction,
      entityType: 'duplicate-warning',
      entityId: `${warning.passageMaterialId}:${match.materialId}`,
      ownerId: metadata.ownerId,
      materialId: warning.passageMaterialId,
      titleSnapshot: match.title,
      before: {
        duplicateMaterialId: match.materialId,
        duplicateState: match.state,
        similarity: match.combinedSimilarityPercent,
      },
      after: {
        decision: actionName,
      },
      correlationId: eventId,
      sourceFeatureId: FEATURE_IDS.readingV2Studio,
      sourceRoute: `reading-v2-studio:${returnContext.surface}`,
    }).catch((error) => {
      emitAction('reading_passage_duplicate_audit_failed', {
        passageMaterialId: warning.passageMaterialId,
        duplicateMaterialId: match.materialId,
        message: error instanceof Error ? error.message : 'unknown',
        source: 'studio_publish_duplicate_warning',
      });
    });
  };

  const handleCopyParsingDiagnostics = async () => {
    const importSourceKind = currentImportCandidate?.sourceKind
      ?? sourceEvidence.find((source) => authoringContext?.origin.kind === 'import' && source.sourceId === authoringContext.origin.sourceId)?.sourceKind
      ?? sourceEvidence[0]?.sourceKind ?? 'none';
    const diagnostics = buildReadingV2StudioParsingDiagnostics({
      document: draftDocument,
      metadata,
      importCandidate: currentImportCandidate,
      authoringContext,
      resolvedSourceEvidence: sourceEvidence,
      authoringReadiness: readiness,
      validationResult,
      mode,
      activeStep,
      draftId: currentDraftId,
      materialId: currentMaterialId,
      revision: currentRevision,
    });
    const text = formatReadingV2StudioParsingDiagnostics(diagnostics);
    const copied = await writeClipboardText(text);
    setDiagnosticCopyState(copied ? 'copied' : 'failed');
    setWorkflowMessage(copied ? 'Parsing diagnostics copied.' : 'Parsing diagnostics could not be copied.');
    logStudioDiagnostic('parsing_diagnostics_exported', {
      copied,
      mode,
      activeStep,
      importSourceKind,
      validationIssueCount: validationResult.issues.length,
    });
    emitAction('copyParsingDiagnostics', {
      outcome: copied ? 'success' : 'failure',
      importSourceKind,
      validationIssueCount: validationResult.issues.length,
    });
  };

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

    onDraftChange?.(workflowSnapshot());
  }, [draftDocument, metadata, authoringContext]);

  const handleSaveDraft = async () => {
    emitAction('saveDraft', { outcome: 'requested', revision: currentRevision });

    if (!onSaveDraft) {
      return;
    }

    setSaving(true);
    try {
      const result = await onSaveDraft(workflowSnapshot());
      setCurrentRevision(result.revision);
      setLocalSaveError(null);
      toast.success('Saved draft.');
      emitAction('saveDraft', { outcome: 'success', revision: result.revision });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save this draft. Your edits are still here.';
      setLocalSaveError(message);
      toast.error('Could not save this draft. Your edits are still here.');
      emitAction('saveDraft', { outcome: 'failure', revision: currentRevision });
    } finally {
      setSaving(false);
    }
  };

  const handleReloadLatest = async () => {
    if (workflowBusyRef.current) return;
    emitAction('conflictRecovery', { outcome: 'reload-latest-requested' });

    if (!onReloadLatest) {
      setWorkflowMessage('Reload latest needs a draft repository handler.');
      return;
    }

    workflowBusyRef.current = true;
    setWorkflowBusy(true);
    try {
      const result = await onReloadLatest(workflowSnapshot());
      setDraftDocument(result.document);
      setMetadata(result.metadata);
      setAuthoringContext(result.authoringContext);
      setSourceEvidence(result.resolvedSourceEvidence ?? []);
      setWorkflowOrigin(result.workflowOrigin ?? { mode });
      setCurrentRevision(result.revision);
      setLocalSaveError(null);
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

    if (!onDuplicateDraft) {
      setWorkflowMessage('Duplicate draft needs a draft repository handler.');
      return;
    }

    const snapshot = workflowSnapshot();
    workflowBusyRef.current = true;
    setWorkflowBusy(true);
    try {
      const result = await onDuplicateDraft(snapshot);
      setCurrentDraftId(result.draftId);
      setCurrentMaterialId(result.materialId);
      setDraftDocument(result.document);
      setMetadata(result.metadata);
      setAuthoringContext(result.authoringContext);
      setSourceEvidence(result.resolvedSourceEvidence ?? []);
      setWorkflowOrigin(result.workflowOrigin ?? { mode: 'duplicate-material' });
      setCurrentRevision(result.revision);
      setLocalSaveError(null);
      toast.success('Saved your edits as a new draft.');
      emitAction('conflictRecovery', {
        outcome: 'duplicate-draft-success',
        draftId: result.draftId,
        revision: result.revision,
      });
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

    if (!onPreview) {
      emitAction('preview', { outcome: 'teacher-local-only' });
      return;
    }

    try {
      const projection = await onPreview(workflowSnapshot());
      setPreviewProjection(projection);
      setWorkflowMessage('Preview generated from the current test.');
      emitAction('preview', { outcome: 'teacher-local-only' });
    } catch {
      setWorkflowMessage('Preview failed because the current draft cannot generate a safe projection.');
      emitAction('preview', { outcome: 'failure' });
    }
  };

  const handlePublish = async () => {
    if (workflowBusyRef.current || publishState === 'pending') return;
    emitAction('publish', { outcome: publishBlocked ? 'blocked' : 'requested' });

    if (saveState === 'error' || saveState === 'conflict' || saveError || localSaveError) {
      setWorkflowMessage('Resolve the draft save issue before publishing. Your local edits are still here.');
      setPublishState('retry');
      emitAction('publish', { outcome: 'blocked-by-save-state' });
      return;
    }

    if (publishBlocked) {
      setWorkflowMessage('Publish blocked. Fix the checklist items before publishing.');
      setPublishState('failure');
      return;
    }

    if (!onPublish) {
      emitAction('publish', { outcome: 'handoff-to-task-5' });
      setWorkflowMessage('Publish needs a configured publish connection before students can use this test.');
      setPublishState('retry');
      return;
    }

    workflowBusyRef.current = true;
    setWorkflowBusy(true);
    setPublishState('pending');
    setWorkflowMessage('Publishing. Preparing the test for students.');

    try {
      const snapshot = workflowSnapshot();
      const result = await onPublish(snapshot);
      const nextDuplicateWarnings = result.duplicateWarnings ?? [];
      setLastPublishCommitPath(result.firebaseCommitPath ?? null);
      setDuplicateWarnings(nextDuplicateWarnings);
      nextDuplicateWarnings.forEach((warning) => {
        warning.result.matches.forEach((match) => {
          emitDuplicateWarningAction('reading_passage_duplicate_warning_shown', match, warning);
        });
      });

      if (result.publishOutcome === 'partial-failure') {
        setPublishState('partial-failure');
        setWorkflowMessage('Publish partially failed. You can retry without changing the draft.');
        emitAction('publish', { outcome: 'partial-failure' });
        return;
      }

      setPublishState('success');
      setWorkflowMessage('Published successfully.');
      if (result.publicationBase) {
        setWorkflowOrigin((current) => ({
          ...current,
          sourceSnapshotVersionId: result.snapshotVersionId,
          publicationBase: result.publicationBase,
        }));
      }
      if (result.materialId) setCurrentMaterialId(result.materialId);
      if (result.draftRevision !== undefined) setCurrentRevision(result.draftRevision);
      emitAction('publish', { outcome: 'success' });
      announceReadingV2PublishSuccess(snapshot, result);
      onPublishSuccess?.(snapshot, result);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const permissionDenied = /permission|denied/i.test(message);
      if (!import.meta.env.VITEST) {
        console.error('[Diag][ReadingV2Studio] publish_failed', {
          message,
          name: error instanceof Error ? error.name : typeof error,
          materialId,
          draftId,
        });
      }
      setPublishState(permissionDenied ? 'permission-denied' : 'failure');
      setWorkflowMessage(
        permissionDenied
          ? 'Publish permission denied. The previous live snapshot remains active and the write can be retried.'
          : 'Publish failed. The previous live snapshot remains active.',
      );
      emitAction('publish', { outcome: permissionDenied ? 'permission-denied' : 'failure' });
    } finally {
      workflowBusyRef.current = false;
      setWorkflowBusy(false);
    }
  };

  const toggleExtractionTaskGroup = (taskGroupId: ReadingV2TaskGroupId, checked: boolean) => {
    setExtractionTaskGroupIds((current) => {
      const currentSet = new Set(current);
      if (checked) {
        currentSet.add(taskGroupId);
      } else {
        currentSet.delete(taskGroupId);
      }
      return Array.from(currentSet).map(readingV2Ids.taskGroupId);
    });
  };

  const handleExtract = async () => {
    if (workflowBusyRef.current) return;
    emitAction('extractTaskGroupMaterial', { outcome: 'requested' });

    if (!onExtract) {
      setWorkflowMessage('Extraction needs a task-group material adapter.');
      emitAction('extractTaskGroupMaterial', { outcome: 'adapter-missing' });
      return;
    }

    const snapshot = workflowSnapshot();
    workflowBusyRef.current = true;
    setWorkflowBusy(true);
    try {
      const result = await onExtract(snapshot, {
        taskGroupIds: selectedExtractionTaskGroupIds.map(readingV2Ids.taskGroupId),
        materialKind: extractionMaterialKind,
      });
      setCurrentDraftId(result.draftId);
      setCurrentMaterialId(result.materialId);
      setDraftDocument(result.document);
      setCurrentRevision(result.revision);
      setSelectedTaskGroupId(getFirstTaskGroupId(result.document));
      setMetadata(result.metadata);
      setAuthoringContext(result.authoringContext);
      setSourceEvidence(result.resolvedSourceEvidence ?? []);
      setWorkflowOrigin(result.workflowOrigin ?? { mode: 'extract-task-group-material' });
      toast.success('Created an extracted draft.');
      emitAction('extractTaskGroupMaterial', {
        outcome: 'opened-extracted-draft',
        draftId: result.draftId,
        revision: result.revision,
      });
    } catch {
      toast.error('Could not create the extracted draft. Your edits are still here.');
      emitAction('extractTaskGroupMaterial', { outcome: 'failure' });
    } finally {
      workflowBusyRef.current = false;
      setWorkflowBusy(false);
    }
  };

  const handleQuestionLinkNavigation = (target: ReadingV2QuestionLinkTarget) => {
    const interaction = target.interactionId ? draftDocument.interactions[target.interactionId] : undefined;
    const taskGroupId = target.taskGroupId ?? interaction?.taskGroupId;
    const taskGroup = taskGroupId ? draftDocument.taskGroups[taskGroupId] : undefined;
    const anchor = target.anchorId ? draftDocument.anchors[target.anchorId] : undefined;
    const sectionId = anchor?.stimulusId
      ? getSectionIdForStimulus(draftDocument, anchor.stimulusId)
      : taskGroup?.sectionId;
    const stimulusId = anchor?.stimulusId ?? (sectionId ? draftDocument.sections[sectionId]?.stimulusIds[0] : undefined);

    setSelectedQuestionLink({
      ...target,
      interactionId: target.interactionId ?? interaction?.interactionId,
      taskGroupId,
    });

    if (taskGroupId) {
      setSelectedTaskGroupId(taskGroupId);
    }

    if (stimulusId) {
      setSelectedPassageId(stimulusId);
    }

    setWorkflowMessage('Highlighted linked question and source block.');
    emitAction('questionLinkNavigate', {
      outcome: target.source,
      anchorId: target.anchorId,
      interactionId: target.interactionId,
      taskGroupId,
    });
  };

  const handleQuestionLinkRepair = (
    outcome: string,
    metadataPatch: Record<string, string | number | boolean | undefined> = {},
  ) => {
    setWorkflowMessage(null);
    emitAction('questionLinkRepair', {
      outcome,
      ...metadataPatch,
    });
  };

  const handleSelectPassage = (passageNumber: number) => {
    const ensured = ensurePassageDocument(draftDocument, passageNumber);
    setDraftDocument(ensured.document);
    setSelectedPassageId(ensured.stimulusId ?? getFirstPassageStimulusId(ensured.document));
    setSelectedTaskGroupId(ensured.sectionId ? ensured.document.sections[ensured.sectionId]?.taskGroupIds[0] ?? null : null);
    emitAction('metadataEdit', { outcome: `passage-${passageNumber}-selected` });
  };

  const handleAddPassage = () => {
    const passageNumber = Math.max(1, draftDocument.sectionIds.length) + 1;
    const ensured = ensurePassageDocument(draftDocument, passageNumber);
    setDraftDocument(ensured.document);
    setSelectedPassageId(ensured.stimulusId ?? getFirstPassageStimulusId(ensured.document));
    setSelectedTaskGroupId(null);
    setWorkflowMessage(`Passage ${passageNumber} added.`);
    emitAction('metadataEdit', { outcome: `passage-${passageNumber}-added` });
  };

  const handleRemovePassage = (passageNumber: number) => {
    const result = removeReadingV2ManualPassage(draftDocument, passageNumber);

    if (!result.removed) {
      setWorkflowMessage(
        result.reason === 'passage-has-question-groups'
          ? 'Remove the question groups in this passage before deleting it.'
          : 'At least one passage is required.',
      );
      emitAction('metadataEdit', { outcome: `passage-${passageNumber}-remove-blocked`, reason: result.reason });
      return;
    }

    const nextPassageNumber = Math.min(passageNumber, Math.max(1, result.document.sectionIds.length));
    const ids = getPassageIdsByNumber(result.document, nextPassageNumber);
    setDraftDocument(result.document);
    setSelectedPassageId(ids.stimulusId ?? getFirstPassageStimulusId(result.document));
    setSelectedTaskGroupId(ids.sectionId ? result.document.sections[ids.sectionId]?.taskGroupIds[0] ?? null : null);
    setWorkflowMessage(`Passage ${passageNumber} removed.`);
    emitAction('metadataEdit', { outcome: `passage-${passageNumber}-removed` });
  };

  const handlePassageTitleChange = (passageNumber: number, title: string) => {
    const nextDocument = updateReadingV2PassageTitle(draftDocument, passageNumber, title);
    const ids = getPassageIdsByNumber(nextDocument, passageNumber);
    setDraftDocument(nextDocument);
    setSelectedPassageId(ids.stimulusId ?? selectedPassageId);
    emitAction('metadataEdit', { outcome: `passage-${passageNumber}-title-updated` });
  };

  const handlePassageTextChange = (passageNumber: number, paragraphs: readonly ReadingV2PassageParagraph[]) => {
    const nextDocument = updateReadingV2PassageText(draftDocument, passageNumber, paragraphs);
    if (!nextDocument) {
      toast.error('Could not edit this passage. Keep blocks linked to questions and try again.');
      emitAction('metadataEdit', { outcome: `passage-${passageNumber}-text-blocked` });
      return false;
    }
    const text = paragraphs.map((paragraph) => paragraph.text).join('\n\n');
    const ids = getPassageIdsByNumber(nextDocument, passageNumber);
    setDraftDocument(nextDocument);
    setSelectedPassageId(ids.stimulusId ?? selectedPassageId);
    logStudioDiagnostic('passage_editor_text_changed', {
      passageNumber,
      stimulusId: ids.stimulusId,
      characterCount: text.length,
      paragraphCount: text.trim().length > 0 ? text.split(/\n{2,}/).length : 0,
      hasInlineFormattingMarkers: /\*\*[^*]+\*\*|__[^_]+__|_[^_\n]+_/.test(text),
    });
    emitAction('metadataEdit', { outcome: `passage-${passageNumber}-text-updated` });
    return true;
  };

  const handleAddTaskGroup = (taskType: ReadingV2CanonicalTaskType) => {
    const sectionId = getSectionIdForStimulus(draftDocument, selectedPassageId);
    const nextDocument = createManualReadingV2TaskGroup(draftDocument, taskType, sectionId);
    const nextGroupId = Object.keys(nextDocument.taskGroups).find((taskGroupId) => !draftDocument.taskGroups[taskGroupId]);
    const nextGroup = nextGroupId ? nextDocument.taskGroups[nextGroupId] : undefined;
    setDraftDocument(nextDocument);
    setSelectedTaskGroupId(nextGroupId ?? selectedTaskGroupId);
    setWorkflowMessage(`${getReadingV2BuildTaskTypeLabel(taskType)} question group added.`);
    logStudioDiagnostic('task_group_created', {
      taskType,
      taskGroupId: nextGroupId,
      questionCount: nextGroup?.interactionIds.length ?? 0,
      ...summarizeStructuredTaskState(nextDocument),
    });
    emitAction('answerKeyEdit', { outcome: 'manual-question-group-created', taskType });
  };

  const handleReorderTaskGroup = (direction: 'up' | 'down') => {
    const firstSectionId = draftDocument.sectionIds[0];
    const section = firstSectionId ? draftDocument.sections[firstSectionId] : undefined;

    if (!firstSectionId || !section || !selectedTaskGroupId) {
      return;
    }

    const currentIndex = section.taskGroupIds.indexOf(readingV2Ids.taskGroupId(selectedTaskGroupId));
    const nextIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    const nextDocument = reorderReadingV2TopLevelTaskGroups(draftDocument, firstSectionId, currentIndex, nextIndex);
    setDraftDocument(nextDocument);
    emitAction('answerKeyEdit', { outcome: `task-group-moved-${direction}` });
  };

  const handleAddQuestionToGroup = (taskGroup: ReadingV2TaskGroup) => {
    const result = createQuestionForTaskGroup(draftDocument, taskGroup);
    setDraftDocument(result.document);
    setSelectedTaskGroupId(taskGroup.taskGroupId);
    setWorkflowMessage('Question added to group.');
    emitAction('answerKeyEdit', { outcome: 'question-added' });
  };

  const handleDeleteQuestionGroup = (taskGroup: ReadingV2TaskGroup) => {
    const nextDocument = removeTaskGroup(draftDocument, taskGroup);
    const nextSelectedTaskGroupId = getFirstTaskGroupId(nextDocument);
    setDraftDocument(nextDocument);
    setSelectedTaskGroupId(nextSelectedTaskGroupId);
    setWorkflowMessage(`${getReadingV2BuildTaskTypeLabel(taskGroup.officialTaskType)} question group deleted.`);
    emitAction('answerKeyEdit', { outcome: 'question-group-deleted', taskType: taskGroup.officialTaskType });
  };

  const handleDuplicateQuestionGroup = (taskGroup: ReadingV2TaskGroup) => {
    const result = duplicateTaskGroup(
      draftDocument,
      taskGroup,
      getReadingV2BuildTaskTypeLabel(taskGroup.officialTaskType),
    );
    const nextGroup = result.document.taskGroups[result.taskGroupId];
    setDraftDocument(result.document);
    setSelectedTaskGroupId(result.taskGroupId);
    setWorkflowMessage(`${getReadingV2BuildTaskTypeLabel(taskGroup.officialTaskType)} question group duplicated.`);
    logStudioDiagnostic('task_group_duplicated', {
      sourceTaskGroupId: taskGroup.taskGroupId,
      taskGroupId: result.taskGroupId,
      taskType: taskGroup.officialTaskType,
      questionCount: nextGroup?.interactionIds.length ?? 0,
      ...summarizeStructuredTaskState(result.document),
    });
    emitAction('answerKeyEdit', { outcome: 'question-group-duplicated', taskType: taskGroup.officialTaskType });
  };

  const handleDocumentChange = (nextDocument: ReadingV2Document) => {
    const normalization = normalizeStructuredDocumentThroughEditorBlocks(nextDocument);
    const structuredState = summarizeStructuredTaskState(normalization.document);
    if (
      structuredState.tableGroupCount > 0
      || structuredState.flowchartGroupCount > 0
      || structuredState.diagramGroupCount > 0
    ) {
      logStudioDiagnostic('structured_document_changed', {
        ...structuredState,
        editorBlockNormalized: normalization.normalized,
        editorBlockIssueCount: normalization.issueCount,
        firstEditorBlockIssue: normalization.firstIssue,
      });
    }
    setDraftDocument(normalization.document);
  };

  const handleOpenQuestionGroupModal = () => {
    emitAction('openModal', { outcome: 'add-question-group-opened' });
  };

  const handleCloseQuestionGroupModal = () => {
    emitAction('openModal', { outcome: 'add-question-group-closed' });
  };

  const handleExitWorkspace = () => {
    emitAction('exitStudio', { outcome: 'requested' });
    onExit?.();
  };

  const handleReorderStimulus = (
    sectionId: string,
    stimulusId: string,
    direction: 'up' | 'down',
  ) => {
    const section = draftDocument.sections[sectionId];

    if (!section) {
      return;
    }

    const currentIndex = section.stimulusIds.indexOf(readingV2Ids.stimulusId(stimulusId));
    const nextIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;

    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= section.stimulusIds.length) {
      return;
    }

    setDraftDocument(reorderReadingV2LinkedStimuli(draftDocument, sectionId, currentIndex, nextIndex));
    emitAction('metadataEdit', { outcome: `stimulus-moved-${direction}` });
  };

  const handleTaskGroupChange = (taskGroup: ReadingV2TaskGroup) => {
    const nextDocument = updateTaskGroup(draftDocument, taskGroup);
    if (authoringContext) setAuthoringContext(recordReadingV2AuthoredInstructionEdit(authoringContext, draftDocument, nextDocument,
      taskGroup.taskGroupId, actorId, new Date().toISOString()));
    setDraftDocument((current) => updateTaskGroup(current, taskGroup));
    emitAction('answerKeyEdit', { outcome: 'task-group-updated' });
  };

  const handleInteractionChange = (interaction: ReadingV2Interaction) => {
    const originalTaskGroup = draftDocument.taskGroups[interaction.taskGroupId];
    logStudioDiagnostic('interaction_answer_key_changed', {
      taskType: originalTaskGroup?.officialTaskType,
      taskGroupId: interaction.taskGroupId,
      interactionId: interaction.interactionId,
      answerCount: interaction.scoringRule.acceptableAnswers?.filter((answer) => answer.trim().length > 0).length ?? 0,
      placeholder: interaction.placeholder === true,
    });
    setDraftDocument((current) => updateInteractionWithAnswerKeyCleanup(current, interaction));
    emitAction('answerKeyEdit', { outcome: 'interaction-updated' });
  };

  const handleSourceResolution = async (issue: ReadingV2ReviewIssue, kind: 'add' | 'link' | 'interpret' | 'associate' | 'exclude' | 'restore-instruction' | 'passage-span' | 'question-range', selection: string | readonly string[]) => {
    if (!authoringContext || saving) return;
    const requirementId = issue.target.sourceRequirementId ?? selection;
    const requirement = authoringContext.requirements.find((item) => item.requirementId === requirementId);
    if (!requirement && kind !== 'associate') return;
    let nextDocument = draftDocument;
    let nextContext = authoringContext;
    const { questionRange, passageNumber, field, sourceRequirementId, ...stableTarget } = issue.target;
    let target = stableTarget;
    try {
      if (kind === 'exclude') {
        nextContext = resolveReadingV2AnswerKeyRow(authoringContext, requirementId, draftDocument, actorId, new Date().toISOString());
      } else if (kind === 'restore-instruction') {
        nextDocument = restoreReadingV2SourceInstruction(authoringContext, requirementId, draftDocument);
      } else if (kind === 'passage-span') {
        const source = sourceEvidence.find((entry) => entry.sourceId === requirement.sourceId);
        if (!source) throw new Error('Reload the supplied source before correcting its passage span.');
        nextContext = correctReadingV2PassageSourceSpan(authoringContext, requirementId, selection as readonly string[], draftDocument, source, actorId, new Date().toISOString());
      } else if (kind === 'question-range') {
        const source = sourceEvidence.find((entry) => entry.sourceId === requirement.sourceId);
        if (!source) throw new Error('Reload the supplied source before correcting its range.');
        const [start, end] = String(selection).split('-').map(Number);
        nextContext = correctReadingV2SourceQuestionRange(authoringContext, requirementId, start, end, source, actorId, new Date().toISOString());
      } else if (kind === 'associate') {
        const sourceId = authoringContext.origin.kind === 'import' ? authoringContext.origin.sourceId : undefined;
        const source = sourceEvidence.find((item) => item.sourceId === sourceId);
        if (!source || !actorId) throw new Error('The supplied source must be loaded before linking this content.');
        nextContext = associateReadingV2ImportedContent(authoringContext, {
          target, sourceId: source.sourceId, lineIds: selection as readonly string[], actorId, updatedAt: new Date().toISOString(),
        }, draftDocument, source);
      } else if (kind === 'interpret') {
        const group = target.taskGroupId ? draftDocument.taskGroups[target.taskGroupId] : undefined;
        if ((!group && requirement.kind !== 'instruction') || !actorId) throw new Error('Sign in again before changing this source interpretation.');
        const authoredBankItems = requirement.kind === 'bank' && group
          ? group.optionSetRefs.flatMap((optionSetId) => draftDocument.optionSets[optionSetId]?.options ?? [])
              .map((option) => ({ label: option.label, text: option.text, optionId: option.optionId }))
          : undefined;
        nextContext = interpretReadingV2SourceRequirement(authoringContext, {
          requirementId,
          ...(requirement.kind === 'bank' || requirement.kind === 'instruction' ? {} : { taskType: group!.officialTaskType }),
          ...(authoredBankItems ? { bankItems: authoredBankItems } : {}),
          actorId, updatedAt: new Date().toISOString(),
        }, draftDocument, sourceEvidence.find((source) => source.sourceId === requirement.sourceId));
      } else {
        if (kind === 'add') {
          if (requirement.kind === 'passage') {
            const created = ensurePassageDocument(draftDocument, draftDocument.sectionIds.length + 1);
            nextDocument = created.document;
            target = { sectionId: created.sectionId, stimulusId: created.stimulusId };
          } else {
            let group = selection.startsWith('group:') ? draftDocument.taskGroups[selection.slice(6)] : undefined;
            if (!group) {
              const taskType = selection.slice(4) as ReadingV2CanonicalTaskType;
              if (!selection.startsWith('new:') || !READING_V2_TASK_TAXONOMY[taskType]) throw new Error('Choose a question group or a question type.');
              nextDocument = createManualReadingV2TaskGroup(draftDocument, taskType, requirement.sourceSectionId ? readingV2Ids.sectionId(requirement.sourceSectionId) : selectedPassageSectionId);
              group = Object.values(nextDocument.taskGroups).find((item) => !draftDocument.taskGroups[item.taskGroupId]);
              if (!group) throw new Error('Could not create a question group.');
              target = { taskGroupId: group.taskGroupId, interactionId: group.interactionIds[0], sectionId: group.sectionId, answerSlotIndex: 0 };
            } else {
              const created = createQuestionForTaskGroup(draftDocument, group);
              nextDocument = created.document;
              target = { taskGroupId: group.taskGroupId, interactionId: created.interactionId, sectionId: group.sectionId, answerSlotIndex: 0 };
            }
          }
        } else if (issue.target.sourceRequirementId) {
          if (requirement.kind === 'passage') {
            target = { stimulusId: selection, sectionId: getSectionIdForStimulus(draftDocument, selection) };
          } else if (requirement.kind === 'bank' || requirement.kind === 'instruction') {
            const group = draftDocument.taskGroups[selection];
            target = { taskGroupId: selection, sectionId: group?.sectionId };
          } else {
            const [interactionId, slot] = selection.split('#slot:');
            const interaction = draftDocument.interactions[interactionId];
            const group = interaction && draftDocument.taskGroups[interaction.taskGroupId];
            target = { interactionId, taskGroupId: group?.taskGroupId, sectionId: group?.sectionId, ...(slot !== undefined ? { answerSlotIndex: Number(slot) } : {}) };
          }
        }
        nextContext = bindReadingV2SourceRequirement(
          authoringContext,
          requirementId,
          target,
          nextDocument,
          sourceEvidence.find((source) => source.sourceId === requirement?.sourceId),
        );
      }
      setDraftDocument(nextDocument);
      setAuthoringContext(nextContext);
      if (target.taskGroupId) setSelectedTaskGroupId(target.taskGroupId);
      const stimulusId = target.stimulusId ?? (target.sectionId ? nextDocument.sections[target.sectionId]?.stimulusIds[0] : undefined);
      if (stimulusId) setSelectedPassageId(stimulusId);
      const scopeCorrection = kind === 'exclude' || kind === 'question-range' || kind === 'passage-span';
      const action = kind === 'add' ? 'sourceRequirementAdd' : kind === 'interpret' || kind === 'restore-instruction' ? 'sourceInterpretationChange' : scopeCorrection ? 'sourceScopeCorrection' : 'sourceRequirementLink';
      emitAction(action, { outcome: 'updated', issueId: issue.id });
      if (onSaveDraft) {
        setSaving(true);
        const saved = await onSaveDraft({ ...workflowSnapshot(), document: nextDocument, authoringContext: nextContext });
        setCurrentRevision(saved.revision);
        setLocalSaveError(null);
        toast.success(kind === 'interpret' || kind === 'restore-instruction' ? 'Saved source interpretation.' : scopeCorrection ? 'Saved source scope correction.' : 'Saved source association.');
        emitAction(action, { outcome: 'saved', issueId: issue.id, revision: saved.revision });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not update this source association.';
      toast.error(message);
      if (nextContext !== authoringContext) setLocalSaveError('Could not save the source correction. Your edits are still here.');
      emitAction(kind === 'interpret' ? 'sourceInterpretationChange' : kind === 'add' ? 'sourceRequirementAdd' : kind === 'exclude' ? 'sourceScopeCorrection' : 'sourceRequirementLink', { outcome: 'failure', issueId: issue.id });
    } finally {
      setSaving(false);
    }
  };

  const renderIssueResolution = (issue: ReadingV2ReviewIssue) => {
    const isBankIssue = issue.type === 'source-bank-missing'
      || issue.type === 'source-bank-mismatch'
      || issue.type === 'source-bank-association-invalid';
    if (!isBankIssue && ((issue.action === 'edit' && issue.type !== 'source-passage-incomplete') || (!issue.target.sourceRequirementId && issue.action === 'add'))) return undefined;
    if (!authoringContext) return undefined;
    if (issue.type === 'source-unavailable') return (
      <p>The supplied source could not be loaded. Save your edits, then reopen this draft to load it again.</p>
    );
    if (issue.action === 'exclude' && issue.target.sourceRequirementId) return (
      <div className="reading-v2-build__source-actions">
        <p>{issue.target.interactionId ? 'Compare the supplied row with the authored answer. Choosing the authored answer keeps the question and its marking checks.' : 'This supplied answer-key row has no question in this import. Exclude this row only if it belongs outside the selected test.'}</p>
        {issue.target.interactionId ? <p>Authored answer: {draftDocument.interactions[issue.target.interactionId]?.scoringRule.acceptableAnswers?.join(' / ') || 'Missing'}</p> : null}
        <button className="reading-v2-studio__button" type="button" disabled={saving} onClick={() => void handleSourceResolution(issue, 'exclude', '')}>
          {issue.target.interactionId ? 'Use authored answer' : 'This row is outside this test'}
        </button>
      </div>
    );
    const requirement = authoringContext.requirements.find((item) => item.requirementId === issue.target.sourceRequirementId);
    const group = issue.target.taskGroupId ? draftDocument.taskGroups[issue.target.taskGroupId] : undefined;
    const source = requirement
      ? sourceEvidence.find((item) => item.sourceId === requirement.sourceId)
      : undefined;
    if (issue.type === 'source-passage-incomplete' && requirement?.sourcePassageNumber !== undefined) return (
      <p>Restore the supplied passage text in the passage editor.</p>
    );
    if (issue.type === 'source-passage-incomplete' && source && requirement) return (
      <form className="reading-v2-build__source-actions" onSubmit={(event) => {
        event.preventDefault();
        const lineIds = new FormData(event.currentTarget).getAll('passageLines').filter((value): value is string => typeof value === 'string');
        void handleSourceResolution(issue, 'passage-span', lineIds);
      }}>
        <p>Restore the supplied text in the passage editor. If the source span was detected incorrectly, select the lines that form this passage.</p>
        <label>Source passage lines
          <select name="passageLines" multiple required size={6} defaultValue={[...requirement.lineIds]} aria-label="Source passage lines">
            {source.lineIndex.filter((line) => requirement.lineIds.includes(line.lineId) && line.rawText.trim()).map((line) => <option key={line.lineId} value={line.lineId}>{line.lineNumber}. {line.rawText}</option>)}
          </select>
        </label>
        <button className="reading-v2-studio__button" type="submit" disabled={saving}>Correct passage source span</button>
      </form>
    );
    const expectedBankRequirement = requirement?.kind === 'bank' && source
      ? resolveReadingV2SourceBankRequirement(requirement, source)
      : requirement;
    const occupiedBankGroupIds = new Set(
      authoringContext.requirements
        .filter((item) => item.kind === 'bank' && item.requirementId !== requirement?.requirementId)
        .map((item) => item.target?.taskGroupId)
        .filter((taskGroupId): taskGroupId is string => Boolean(taskGroupId)),
    );
    const bankTargets = expectedBankRequirement?.kind === 'bank'
      ? getReadingV2SourceBankTargets(draftDocument, expectedBankRequirement)
        .filter(({ group: candidate }) => !occupiedBankGroupIds.has(candidate.taskGroupId)
          || candidate.taskGroupId === issue.target.taskGroupId)
      : [];
    const bankGroupLabel = (candidate: ReadingV2TaskGroup): string => {
      if (candidate.groupTitle?.trim()) return candidate.groupTitle.trim();
      const numbers = candidate.interactionIds
        .map((interactionId) => authoringNumbers.find((number) => number.interactionId === interactionId)?.displayNumber)
        .filter((number): number is number => typeof number === 'number');
      if (!numbers.length) return getReadingV2BuildTaskTypeLabel(candidate.officialTaskType);
      const first = numbers[0]!;
      const last = numbers[numbers.length - 1]!;
      return first === last ? `Question ${first}` : `Questions ${first}-${last}`;
    };
    const exactBankTargets = bankTargets.filter(({ matchesSource }) => matchesSource);
    const renderBankAssociation = bankTargets.length > 0 ? (
      <div className="reading-v2-build__source-actions" aria-label="Answer bank association">
        <p>Choose the compatible question group for this supplied answer bank.</p>
        {exactBankTargets.length === 1 ? (
          <button
            className="reading-v2-studio__button reading-v2-studio__button--primary"
            type="button"
            disabled={saving}
            onClick={() => void handleSourceResolution(issue, 'link', exactBankTargets[0]!.group.taskGroupId)}
          >
            Link to {bankGroupLabel(exactBankTargets[0]!.group)}
          </button>
        ) : (
          <form onSubmit={(event) => {
            event.preventDefault();
            const selected = new FormData(event.currentTarget).get('bankTarget');
            if (typeof selected === 'string' && selected) void handleSourceResolution(issue, 'link', selected);
          }}>
            <label>
              Compatible question group
              <select name="bankTarget" required defaultValue="" aria-label="Compatible question group">
                <option value="" disabled>Choose…</option>
                {bankTargets.map(({ group: candidate }) => (
                  <option key={candidate.taskGroupId} value={candidate.taskGroupId}>{bankGroupLabel(candidate)}</option>
                ))}
              </select>
            </label>
            <button className="reading-v2-studio__button" type="submit" disabled={saving}>Change association</button>
          </form>
        )}
      </div>
    ) : null;
    if (issue.type === 'source-bank-mismatch' && requirement && group) {
      const expected = expectedBankRequirement ?? requirement;
      const optionSets = group.optionSetRefs.map((id) => draftDocument.optionSets[id]).filter(Boolean);
      const options = optionSets.flatMap((optionSet) => optionSet.options);
      const expectedItems = expected.bankItems ?? [];
      let sourceOffset = 0;
      const rows = optionSets.map((optionSet, index) => {
        const currentChoices = optionSet.options;
        const sourceChoices = expectedItems.length === options.length
          ? expectedItems.slice(sourceOffset, sourceOffset + currentChoices.length)
          : expectedItems;
        sourceOffset += currentChoices.length;
        const interactionId = group.interactionIds[index];
        const questionLabel = authoringNumbers.find((entry) => entry.interactionId === interactionId)?.label
          ?? `Question ${index + 1}`;
        return { questionLabel, sourceChoices, currentChoices };
      });
      const canConfirm = Boolean(source && optionSets.length && optionSets.every((optionSet) => {
        const labels = new Set(optionSet.options.map((option) => option.label.trim().toLowerCase()));
        return optionSet.options.length > 0 && labels.size === optionSet.options.length
          && optionSet.options.every((option) => option.label.trim() && option.text.trim());
      }));
      return (
        <div className="reading-v2-build__source-actions">
          {renderBankAssociation}
          <table className="reading-v2-review-issues__bank">
            <caption>Compare source and current answer choices</caption>
            <thead><tr><th scope="col">Question</th><th scope="col">Source choices</th><th scope="col">Current choices</th></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.questionLabel}>
              <th scope="row">{row.questionLabel}</th>
              <td>{row.sourceChoices.length ? row.sourceChoices.map((choice) => `${choice.label}: ${choice.text}`).join(' | ') : 'No source choices found'}</td>
              <td>{row.currentChoices.length ? row.currentChoices.map((choice) => `${choice.label}: ${choice.text || 'Empty'}`).join(' | ') : 'No current choices'}</td>
            </tr>)}</tbody>
          </table>
          <p>{canConfirm ? 'If the current choices are correct, approve them to resolve this review. Each question still needs unique labels and non-empty text.' : 'Give each question unique labels and non-empty text for its choices before approving this review.'}</p>
          <button className="reading-v2-studio__button" type="button" disabled={saving || !canConfirm} onClick={() => void handleSourceResolution(issue, 'interpret', '')}>Approve current answer bank</button>
        </div>
      );
    }
    if (isBankIssue && renderBankAssociation) return renderBankAssociation;
    if (issue.type === 'source-bank-association-invalid') {
      return <p>No compatible question group is available for this answer bank. Create or restore the matching question group, then relink this source.</p>;
    }
    if (issue.type === 'source-instruction-mismatch' && issue.target.sourceRequirementId) return (
      <div className="reading-v2-build__source-actions">
        {group ? <p>Current rules: {group.answerRule.wordLimit !== undefined ? `${group.answerRule.wordLimit} word(s). ` : ''}{group.answerRule.responseShape.kind === 'multi-select' ? `Choose ${group.answerRule.responseShape.selectionLimit} answers. ` : ''}{readReadingV2InstructionFacts(group.instructionBlocks.map((block) => block.text).join('\n')).numberAllowance === 'optional' ? 'One number may accompany the words. ' : ''}{group.answerRule.responseShape.kind === 'binary-judgement' ? `${group.answerRule.responseShape.vocabulary}. ` : ''}{group.answerRule.optionReuse ? `Option reuse ${group.answerRule.optionReuse}.` : ''}</p> : null}
        <button className="reading-v2-studio__button" type="button" disabled={saving || !group} onClick={() => void handleSourceResolution(issue, 'restore-instruction', '')}>
          Restore supplied rules
        </button>
        <button className="reading-v2-studio__button" type="button" disabled={saving} onClick={() => void handleSourceResolution(issue, 'interpret', '')}>
          Use current response rules
        </button>
      </div>
    );
    if (isBankIssue) return undefined;
    if (issue.type === 'source-content-unbound') {
      const sourceId = authoringContext.origin.kind === 'import' ? authoringContext.origin.sourceId : undefined;
      const source = sourceEvidence.find((item) => item.sourceId === sourceId);
      const currentText = issue.target.interactionId ? draftDocument.interactions[issue.target.interactionId]?.promptText
        : issue.target.stimulusId ? getPassageText(draftDocument.stimuli[issue.target.stimulusId]) : '';
      return source ? (
        <form className="reading-v2-build__source-actions" onSubmit={(event) => {
          event.preventDefault();
          const lines = new FormData(event.currentTarget).getAll('sourceLineIds').filter((value): value is string => typeof value === 'string');
          void handleSourceResolution(issue, 'associate', lines);
        }}>
          <p>{currentText}</p>
          <label>Supplied source lines
            <select name="sourceLineIds" aria-label="Supplied source lines" required multiple size={6}>
              {source.lineIndex.filter((line) => line.rawText.trim()).map((line) => <option key={line.lineId} value={line.lineId}>{line.lineNumber}. {line.rawText}</option>)}
            </select>
          </label>
          <button className="reading-v2-studio__button" type="submit" disabled={saving}>Link supplied content</button>
        </form>
      ) : <p>Save your edits, then reopen this draft to load the supplied source.</p>;
    }
    if (issue.action === 'interpret' && group) return (
      <button className="reading-v2-studio__button" type="button" disabled={saving} onClick={() => void handleSourceResolution(issue, 'interpret', '')}>Use this task type</button>
    );
    const availableRequirements = authoringContext.requirements.filter((item) =>
      authoringContext.scope.requirementIds.includes(item.requirementId)
      && (issue.target.interactionId ? item.kind === 'question' || item.kind === 'answer-slot' : issue.target.taskGroupId ? item.kind === 'bank' : item.kind === 'passage'));
    const linkTargets = requirement?.kind === 'passage'
      ? passageSlots.filter((passage) => passage.stimulusId).map((passage) => ({ id: passage.stimulusId, label: `Passage ${passage.passageNumber}: ${passage.title || 'Untitled'}` }))
      : requirement?.kind === 'bank' || requirement?.kind === 'instruction'
        ? orderedTaskGroups.map((item) => ({ id: item.taskGroupId, label: item.groupTitle || getReadingV2BuildTaskTypeLabel(item.officialTaskType) }))
        : authoringNumbers
          .filter((number) => {
            if (!requirement?.sourceSectionId) return true;
            const sectionId = draftDocument.taskGroups[draftDocument.interactions[number.interactionId]?.taskGroupId ?? '']?.sectionId;
            return sectionId === requirement.sourceSectionId;
          })
          .flatMap((number) => requirement?.kind === 'answer-slot' || requirement?.kind === 'question' ? Array.from(
            { length: draftDocument.interactions[number.interactionId]?.reviewLabel.answerSlotCount ?? 1 },
            (_value, slot) => ({ id: `${number.interactionId}#slot:${slot}`, label: `Question ${number.displayNumber + slot}, answer slot ${slot + 1}` }),
          ) : [{ id: number.interactionId, label: `Question ${number.displayNumber}` }]);
    return (
      <fieldset className="reading-v2-build__source-actions" disabled={saving} key={issue.id}>
        <form onSubmit={(event) => {
          event.preventDefault();
          const selected = new FormData(event.currentTarget).get('target');
          if (typeof selected === 'string' && selected) void handleSourceResolution(issue, 'link', selected);
        }}>
          <label>{requirement ? 'Link existing content' : 'Supplied source item'}
            <select name="target" required defaultValue="" aria-label={requirement ? 'Link existing content' : 'Supplied source item'}>
              <option value="" disabled>Choose…</option>
              {requirement ? linkTargets.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)
                : availableRequirements.map((item, index) => <option key={item.requirementId} value={item.requirementId}>{item.kind === 'answer-slot' ? 'Answer slot' : item.kind === 'question' ? 'Question' : item.kind === 'passage' ? 'Passage' : 'Answer bank'} {index + 1}</option>)}
            </select>
          </label>
          <button className="reading-v2-studio__button" type="submit">{requirement?.kind === 'passage' ? 'Link existing passage' : requirement?.kind === 'bank' ? 'Link existing answer bank' : 'Link existing questions'}</button>
        </form>
        {requirement && requirement.kind !== 'bank' && (requirement.kind !== 'passage' || canEditPassageCollection) ? (
          <form onSubmit={(event) => {
            event.preventDefault();
            const selected = new FormData(event.currentTarget).get('destination');
            void handleSourceResolution(issue, 'add', typeof selected === 'string' ? selected : '');
          }}>
            {requirement.kind !== 'passage' ? <label>Add to
              <select name="destination" required defaultValue="" aria-label="Add questions to">
                <option value="" disabled>Choose a question group or type…</option>
                <optgroup label="Existing question groups">{orderedTaskGroups.filter((item) => !requirement.sourceSectionId || item.sectionId === requirement.sourceSectionId).map((item) => <option key={item.taskGroupId} value={`group:${item.taskGroupId}`}>{item.groupTitle || getReadingV2BuildTaskTypeLabel(item.officialTaskType)}</option>)}</optgroup>
                <optgroup label="New question group">{Object.keys(READING_V2_TASK_TAXONOMY).map((taskType) => <option key={taskType} value={`new:${taskType}`}>{getReadingV2BuildTaskTypeLabel(taskType as ReadingV2CanonicalTaskType)}</option>)}</optgroup>
              </select>
            </label> : null}
            <button className="reading-v2-studio__button" type="submit">{requirement.kind === 'passage' ? 'Add passage' : 'Add questions'}</button>
          </form>
        ) : null}
        {requirement && source && ['question', 'answer-slot'].includes(requirement.kind)
          && source.lineIndex.some((line) => requirement.lineIds.includes(line.lineId) && /Questions?\s+\d+\s*[-–—]\s*\d+/i.test(line.rawText)) ? (
          <form onSubmit={(event) => {
            event.preventDefault();
            const range = new FormData(event.currentTarget).get('sourceRange');
            if (typeof range === 'string') void handleSourceResolution(issue, 'question-range', range);
          }}>
            <label>Correct source question range
              <input name="sourceRange" required pattern="[0-9]+-[0-9]+" placeholder="1-40" aria-label="Correct source question range" />
            </label>
            <button className="reading-v2-studio__button" type="submit">Correct source range</button>
          </form>
        ) : null}
      </fieldset>
    );
  };

  const handleOperationalStateAction = () => {
    emitAction('operationalStateAction', {
      outcome: operationalState,
    });
  };

  const handleTableCompletionAction = (
    outcome: string,
    metadata: Record<string, string | number | boolean | undefined> = {},
  ) => {
    logStudioDiagnostic('table_completion_action', {
      outcome,
      taskGroupId: metadata.taskGroupId,
      rowCount: metadata.rowCount,
      blankCount: metadata.blankCount,
      selectedCellCount: metadata.selectedCellCount,
    });
    emitAction('tableCompletionEdit', {
      outcome,
      ...metadata,
    });
  };

  const handlePassageEditorAction = (
    action: string,
    actionMetadata: Record<string, string | number | boolean | undefined> = {},
  ) => {
    logStudioDiagnostic('passage_editor_action', {
      action,
      passageNumber: actionMetadata.passageNumber,
      stimulusId: actionMetadata.stimulusId,
    });
    emitAction('passageEditorAction', { outcome: action, ...actionMetadata });
  };

  const handleBuildWorkspaceMetadataChange = (nextMetadata: ReadingV2StudioMetadata) => {
    setMetadata(nextMetadata);
    if (nextMetadata.title !== metadata.title) setDraftDocument((current) => ({ ...current, title: nextMetadata.title }));
    emitAction('metadataEdit', {
      outcome: nextMetadata.title !== metadata.title
        ? 'workspaceTitleChange'
        : 'workspaceVisibilityChange',
      visibility: nextMetadata.visibility,
    });
  };

  return (
    <main className="reading-v2-studio reading-v2-studio--build" data-host={host} data-mode={mode}>
      <ReadingV2BuildWorkspace
        document={draftDocument}
        metadata={metadata}
        modeLabel={getReadingV2StudioModeLabel(mode)}
        passageSlots={passageSlots}
        selectedPassageNumber={selectedPassageNumber}
        selectedPassageTaskGroups={selectedPassageTaskGroups}
        allTaskGroups={orderedTaskGroups}
        interactions={draftDocument.interactions}
        optionSets={draftDocument.optionSets}
        authoringNumbers={authoringNumbers}
        selectedTaskGroupId={selectedTaskGroup?.taskGroupId}
        selectedQuestionLink={selectedQuestionLink}
        reviewIssues={reviewIssues}
        publishBlocked={publishBlocked}
        workflowMessage={workflowMessage}
        publishState={publishState}
        workflowBusy={workflowBusy}
        saveState={saving ? 'saving' : saveState}
        saveError={saveError ?? localSaveError}
        saveConflict={operationalState === 'conflict' || saveState === 'conflict'}
        onKeepAsCopy={onDuplicateDraft ? () => void handleDuplicateDraft() : undefined}
        onReloadLatest={onReloadLatest ? () => void handleReloadLatest() : undefined}
        operationalActionLabel={stateContract.actionLabel && operationalState !== 'conflict' ? stateContract.actionLabel : undefined}
        onSaveDraft={() => void handleSaveDraft()}
        onPreview={() => void handlePreview()}
        onPublish={() => void handlePublish()}
        onExit={handleExitWorkspace}
        onOperationalAction={handleOperationalStateAction}
        onToolbarMoreToggle={(outcome) => emitAction('toolbarMoreMenu', { outcome })}
        onSelectPassage={handleSelectPassage}
        onAddPassage={canEditPassageCollection ? handleAddPassage : undefined}
        onRemovePassage={canEditPassageCollection ? handleRemovePassage : undefined}
        onMetadataChange={handleBuildWorkspaceMetadataChange}
        onPassageTitleChange={handlePassageTitleChange}
        onPassageTextChange={handlePassageTextChange}
        onAddQuestionGroup={handleAddTaskGroup}
        onSelectTaskGroup={(taskGroupId) => setSelectedTaskGroupId(taskGroupId)}
        onTaskGroupChange={handleTaskGroupChange}
        onInteractionChange={handleInteractionChange}
        onInteractionRemove={(interactionId, taskGroup) =>
          setDraftDocument((current) => removeInteraction(current, interactionId, taskGroup))
        }
        onOptionSetChange={(optionSet) =>
          setDraftDocument((current) => updateOptionSet(current, optionSet))
        }
        onDocumentChange={handleDocumentChange}
        onPassageEditorAction={handlePassageEditorAction}
        onTableCompletionAction={handleTableCompletionAction}
        onQuestionLinkNavigation={handleQuestionLinkNavigation}
        onQuestionLinkRepair={handleQuestionLinkRepair}
        onReviewIssuesAction={(action, actionMetadata) => emitAction(action, {
          outcome: actionMetadata?.outcome,
          issueId: actionMetadata?.issueId,
          issueType: actionMetadata?.issueType,
          questionStart: actionMetadata?.questionStart,
          questionEnd: actionMetadata?.questionEnd,
          issueCount: actionMetadata?.issueCount,
        })}
        renderIssueResolution={renderIssueResolution}
        onAddQuestion={handleAddQuestionToGroup}
        onDuplicateQuestionGroup={handleDuplicateQuestionGroup}
        onDeleteQuestionGroup={handleDeleteQuestionGroup}
        onOpenQuestionGroupModal={handleOpenQuestionGroupModal}
        onCloseQuestionGroupModal={handleCloseQuestionGroupModal}
      />

      <ReadingV2DuplicateWarningPanel
        warnings={duplicateWarnings}
        onUseExisting={(match, warning) =>
          emitDuplicateWarningAction('reading_passage_duplicate_use_existing', match, warning)
        }
        onRestoreAndUse={(match, warning) =>
          emitDuplicateWarningAction('reading_passage_duplicate_restore_and_use', match, warning)
        }
        onCreateNewAnyway={(match, warning) =>
          emitDuplicateWarningAction('reading_passage_duplicate_create_new_anyway', match, warning)
        }
      />

      {mode === 'revise-published' ? (
        <section className="reading-v2-build__revision-note" aria-label="Published revision safety">
          <h2>Published Version Safety</h2>
          <p>The live material remains active until this draft is published again.</p>
        </section>
      ) : null}

      <section className="reading-v2-studio__advanced" aria-label="Developer details">
        <div className="reading-v2-studio__advanced-actions">
          <button
            className="reading-v2-studio__button reading-v2-studio__button--quiet"
            type="button"
            onClick={() => void handleCopyParsingDiagnostics()}
          >
            Copy parsing diagnostics
          </button>
          <button
            className="reading-v2-studio__button reading-v2-studio__button--quiet"
            type="button"
            aria-expanded={showDeveloperDetails}
            onClick={() => setShowDeveloperDetails(true)}
          >
            Developer details
          </button>
        </div>
        {diagnosticCopyState !== 'idle' ? (
          <p
            className={diagnosticCopyState === 'copied' ? 'reading-v2-studio__copy-status' : 'reading-v2-alert'}
            role="status"
          >
            {diagnosticCopyState === 'copied'
              ? 'Parsing diagnostics copied.'
              : 'Parsing diagnostics could not be copied.'}
          </p>
        ) : null}
      </section>

      <details className="reading-v2-studio__advanced" onToggle={(event) => { if (event.currentTarget.open) emitAction('settingsEdit', { outcome: 'opened' }); }}>
        <summary>Test settings and extraction</summary>
        <fieldset disabled={workflowBusy || saving} inert={workflowBusy || saving}>
      <section className="reading-v2-studio__metadata" aria-label="Metadata readiness">
        <ReadingV2MetadataPanel
          metadata={metadata}
          onMetadataChange={(nextMetadata) => {
            setMetadata(nextMetadata);
            if (nextMetadata.title !== metadata.title) setDraftDocument((current) => ({ ...current, title: nextMetadata.title }));
            emitAction('metadataEdit');
          }}
        />
      </section>

      <section className="reading-v2-studio__columns" aria-label="Two-column Studio workspace">
        <aside className="reading-v2-studio__left" aria-label="Left column stimulus and reference">
          <div className="reading-v2-studio__panel-heading">
            <div>
              <p>Context</p>
              <h2>Structure Outline</h2>
            </div>
          </div>
          <ol className="reading-v2-studio__outline" aria-label="Structure outline">
            {draftDocument.sectionIds.map((sectionId) => {
              const section = draftDocument.sections[sectionId];
              return section ? (
                <li key={section.sectionId}>
                  {section.title}
                  <ul>
                    {section.stimulusIds.map((stimulusId, stimulusIndex) => {
                      const stimulusTitle = draftDocument.stimuli[stimulusId]?.title ?? stimulusId;
                      return (
                        <li key={stimulusId}>
                          <span>{stimulusTitle}</span>
                          <button
                            className="reading-v2-studio__button reading-v2-studio__button--quiet"
                            type="button"
                            disabled={stimulusIndex === 0}
                            onClick={() => handleReorderStimulus(section.sectionId, stimulusId, 'up')}
                          >
                            Move stimulus {stimulusTitle} up
                          </button>
                          <button
                            className="reading-v2-studio__button reading-v2-studio__button--quiet"
                            type="button"
                            disabled={stimulusIndex === section.stimulusIds.length - 1}
                            onClick={() => handleReorderStimulus(section.sectionId, stimulusId, 'down')}
                          >
                            Move stimulus {stimulusTitle} down
                          </button>
                        </li>
                      );
                    })}
                    {section.taskGroupIds.map((taskGroupId) => (
                      <li key={taskGroupId}>{draftDocument.taskGroups[taskGroupId]?.groupTitle ?? taskGroupId}</li>
                    ))}
                  </ul>
                </li>
              ) : null;
            })}
          </ol>
          <ReadingV2PassageAssetPanel
            repository={readingV2StudioRepository}
            ownerId={metadata.ownerId}
            document={draftDocument}
            onDocumentChange={handleDocumentChange}
            onInspectProvenance={() => emitAction('inspectProvenance')}
            onExtract={() => void handleExtract()}
          />
          <section className="reading-v2-editor-section" aria-label="Extraction scope">
            <h3>Extraction Scope</h3>
            <label>
              Material kind
              <select
                aria-label="Extraction material kind"
                value={extractionMaterialKind}
                onChange={(event) =>
                  setExtractionMaterialKind(event.currentTarget.value as ReadingV2StudioExtractionRequest['materialKind'])
                }
              >
                <option value="extracted-task-group-material">Extracted task-group material</option>
                <option value="task-group-material">Task-group material</option>
              </select>
            </label>
            <fieldset>
              <legend>Selected task groups</legend>
              {orderedTaskGroups.map((taskGroup) => (
                <label key={taskGroup.taskGroupId}>
                  <input
                    aria-label={`Extract ${taskGroup.groupTitle ?? taskGroup.officialTaskType}`}
                    type="checkbox"
                    checked={selectedExtractionTaskGroupIds.includes(taskGroup.taskGroupId)}
                    onChange={(event) => toggleExtractionTaskGroup(taskGroup.taskGroupId, event.currentTarget.checked)}
                  />
                  {taskGroup.groupTitle ?? taskGroup.officialTaskType}
                </label>
              ))}
            </fieldset>
            <section aria-label="Extraction metadata confirmation">
              <h4>Confirm Extraction Metadata</h4>
              <dl>
                <dt>Title</dt>
                <dd>{metadata.title || draftDocument.title}</dd>
                <dt>Material kind</dt>
                <dd>{extractionMaterialKind}</dd>
                <dt>Duration</dt>
                <dd>{metadata.durationMinutes} minutes</dd>
                <dt>Difficulty</dt>
                <dd>{metadata.difficulty}</dd>
                <dt>Target band</dt>
                <dd>{metadata.targetBand}</dd>
                <dt>Visibility</dt>
                <dd>{metadata.visibility}</dd>
              </dl>
            </section>
            <button className="reading-v2-studio__button" type="button" onClick={() => void handleExtract()}>
              Create Extracted Draft
            </button>
          </section>
        </aside>

      </section>
        </fieldset>
      </details>

      <ReadingV2DeveloperDetailsModal
        open={showDeveloperDetails}
        onClose={() => setShowDeveloperDetails(false)}
      >
        {hasImportCandidate ? (
          <details onToggle={(event) => { if (event.currentTarget.open) emitAction('inspectImportEvidence'); }}>
            <summary>Import diagnostics</summary>
            <pre>{JSON.stringify(teacherImportDiagnostics, null, 2)}</pre>
          </details>
        ) : null}
        <section className="reading-v2-studio__state-card" aria-label="Draft autosave and conflict recovery">
          <h2>Draft Autosave</h2>
          <p>Revision: <strong>{currentRevision}</strong></p>
          <p>Mode: {getReadingV2StudioModeLabel(mode)} | Schema v{READING_V2_SCHEMA_VERSION} | Engine: {READING_V2_ENGINE}</p>
          {lastPublishCommitPath ? <p>Firebase commit path: {lastPublishCommitPath}</p> : null}

        </section>


      </ReadingV2DeveloperDetailsModal>

      {previewProjection ? (
        <ReadingV2PreviewOverlay
          projection={previewProjection}
          onClose={() => setPreviewProjection(null)}
        />
      ) : null}
    </main>
  );
}
