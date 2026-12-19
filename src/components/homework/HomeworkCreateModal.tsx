import { useState, useEffect, useMemo, useRef, useId, useSyncExternalStore } from 'react';
import { getAuth } from 'firebase/auth';
import { get, ref } from 'firebase/database';
import { useAuth } from '../../contexts/AuthContext';
import { database } from '../../services/firebase';
import { isMaterialBooksEnabled, normalizePrd0052FeatureFlagMode } from '../../config/readingV2FeatureFlags';
import {
  BOOK_ACTIVITY_ROLLOUT_GATES,
  getBookActivityRolloutGateModes,
  isBookActivityRolloutGateEnabled,
} from '../../config/bookActivityRolloutGates';
import {
  createBookAssemblyPreviewClient,
  type BookAssemblyCurrentPublication,
} from '../../services/book-assembly/assemblyPublication.client';
import { HomeworkModalShell, type HomeworkModalStep } from './HomeworkModalShell';
import { HomeworkConfigPanel, type HomeworkTemplateOption } from './HomeworkConfigPanel';
import { HomeworkTagChips } from './HomeworkTagChips';
import { StudentGroupSelector } from './StudentGroupSelector';
import { AntiCheatConfigSection, summarizeAntiCheatConfig } from './AntiCheatConfigSection';
import { IntegrityModeSelector, type HomeworkIntegrityModeValue } from './integrity/IntegrityModeSelector';
import { homeworkServerAuthorityEnabled } from '../../services/homeworkAttemptClient';
import {
  ScheduleRangeCalendar,
  createDefaultStartDate,
  formatScheduleDuration,
} from '../common/ScheduleRangeCalendar';
import { useHomeworkTags } from '../../hooks/useHomeworkTags';
import { createHomework, type CreateHomeworkInput } from '../../services/homeworkManager';
import { notifyCommittedEvent } from '../../services/notificationProducerClient';
import { createTemplate, getTemplatesByTeacher } from '../../services/homeworkTemplateService';
import {
  createReadingPassageHomeworkSnapshot,
  createReadingPassageSetHomework,
  type ReadingPassageHomeworkCandidate,
} from '../../services/reading-v2/readingV2PassageHomework.service';
import type {
  HomeworkConfig,
  HomeworkContentRef,
  HomeworkMaterialSkill,
  HomeworkMaterialType,
  HomeworkTarget,
  ReadingPassageHomeworkSet,
  ReadingPassageHomeworkSnapshot,
} from '../../types/homework.types';
import type { AntiCheatConfig } from '../../types/integrity.types';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import BookHomeworkPreviewPanel, {
  type BookHomeworkPreviewActionsHandle,
  type BookHomeworkPreviewFooterState,
  type BookHomeworkScheduleEditor,
} from './BookHomeworkPreviewPanel';
import BookScheduleEditor from './BookScheduleEditor';
import type { BookHomeworkPreviewDraft } from '../../services/book-homework/bookHomeworkPreview.service';
import type { BookHomeworkAssignmentPreviewSource } from '../../services/book-homework/bookHomeworkAssignmentIntent';
import {
  createBookHomeworkPreviewSource,
  createHomeworkAssignmentViaWorker,
} from '../../services/homeworkAssignmentClient';
import {
  externalAudioPrivateHomeworkOptedIn,
  externalAudioPublicListeningOptedIn,
  resolveExternalAudioOrigin,
} from '../../services/externalAudioClient';
import { resolvePreset, getContextDefaults } from '../../utils/antiCheatPresets';
// @ts-ignore - JS service
import queryOptimizer from '../../services/firebaseQueryOptimizer';
import { getClasses, getClass } from '../../services/classManager';
import { THCSHomeworkAssignDialog } from '../thcs-editor/THCSHomeworkAssignDialog';
import TemplateSaveModal from './TemplateSaveModal';
import { toast } from '../modern/ToastNotification';
import { hasGoogleDriveAudio } from '../../services/retirement/retiredMaterialClassifier';
import './HomeworkCreateModal.css';
import { parsePositiveIntegerDraft, validateCreateHomeworkInput, validateHomeworkSchedule } from './homeworkValidation';
import {
  createBookRecoveryStore,
  matchBookHomeworkRecovery,
  type BookRecoveryStore,
} from './bookRecoveryStore';
import {
  ExternalNotificationPlanPanel,
  buildNotificationAudience,
  dispatchExternalNotificationSafely,
  useExternalNotificationClassRoster,
  type ActiveSavedGroupContext,
} from '../notifications/external';
import type { ResolvedNotificationPlan } from '../../services/externalNotifications';
import type { BulkHomeworkDraftInput } from './bulkHomeworkSession';
import {
  buildClassHomeworkLessonBuckets,
  computeSuggestedLessonDueDateMs,
  formatLessonBucketOptionLabel,
  parseLessonHomeworkTags,
  replaceLessonHomeworkTags,
  stripInternalHomeworkTags,
  type ClassHomeworkLessonBucket,
} from '../../pages/teacher-classes/classHomeworkLessons';
import { isTeacherScheduleWorkerConfigured } from '../../services/teacherSchedule.service';
import { getClassAttendance } from '../../services/classScheduleAttendance.service';

export interface HomeworkCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (committedAssignmentId?: string) => void | boolean | Promise<void | boolean>;
  preselectedMaterialId?: string;
  preselectedMaterial?: Material;
  preselectedMaterialFilter?: 'all' | 'test' | 'thcs-test' | 'reading-passage' | 'reading-passage-set' | 'book';
  initialTags?: readonly string[];
  lessonContextLabel?: string;
  defaultDueDateMs?: number;
  readBookCurrentPublication?: (bookId: string) => Promise<BookAssemblyCurrentPublication | null>;
  preselectedTarget?: HomeworkTarget;
  onTargetConfirmed?: (target: HomeworkTarget) => void;
  skipTargetSelection?: boolean;
  nextButtonLabel?: string;
  batchProgress?: {
    current: number;
    total: number;
  };
  configuredBatchItems?: readonly CreateHomeworkInput[];
  batchCurrentIndex?: number;
  initialDraft?: {
    availableFrom?: Date | null;
    dueDate?: Date | null;
    config?: HomeworkConfig;
    antiCheatConfig?: AntiCheatConfig;
    instructions?: string;
    tags?: string[];
    thcsConfig?: CreateHomeworkInput['thcsConfig'];
    externalNotificationPlan?: ResolvedNotificationPlan | null;
  };
  onPreviousMaterial?: () => void;
  onEditBatchItem?: (index: number, currentDraft?: BulkHomeworkDraftInput) => void;
  onConfigureNext?: (input: BulkHomeworkDraftInput) =>
    boolean | void | Promise<boolean | void>;
  onSubmitHomework?: (input: BulkHomeworkDraftInput) => Promise<void>;
  preselectedReadingPassage?: ReadingPassageHomeworkCandidate;
  preselectedReadingPassageSet?: {
    title: string;
    passages: readonly ReadingPassageHomeworkCandidate[];
  };
  preselectedContentRef?: HomeworkContentRef;
  createHomeworkAssignment?: (input: CreateHomeworkInput & { contentRef?: HomeworkContentRef }) => Promise<string>;
  preselectedBookHomework?: BookHomeworkAssignmentPreviewSource;
  bookHomeworkHandoff?: {
    bookId: string;
    unitKey: string;
    bookTitle: string;
  };
  loadBookHomeworkPreviewSource?: typeof createBookHomeworkPreviewSource;
  onBookHomeworkConfirm?: (draft: BookHomeworkPreviewDraft) => Promise<string | void> | string | void;
  onBookHomeworkForkBeforeAssign?: () => void;
  bookRecoveryStore?: BookRecoveryStore;
}

type Step = 'material' | 'assign' | 'review';

interface Material {
  id: string;
  title: string;
  type: HomeworkMaterialType | 'book';
  skill: HomeworkMaterialSkill | 'mixed';
  questionCount?: number;
  duration?: number;
  soloConfig?: {
    timerMinutes?: number;
    maxAttempts?: number;
  };
  timerMinutes?: number;
  maxAttempts?: number;
  // THCS-specific
  testType?: string;
  gradeLevel?: number;
  timerMode?: 'strict' | 'informational' | 'none';
  versionKey?: string;
  isPublicLibrary?: boolean;
  listeningVersionId?: string;
  readingPassageSnapshot?: ReadingPassageHomeworkSnapshot;
  readingPassageSet?: ReadingPassageHomeworkSet;
}

interface ClassItem {
  id: string;
  name: string;
  studentCount?: number;
}

interface Student {
  id: string;
  name: string;
  email: string;
}

const createDefaultHomeworkAntiCheatConfig = (): AntiCheatConfig => ({
  ...resolvePreset('standard'),
  ...getContextDefaults('homework'),
});

const isOwnedMaterial = (material: any, userId?: string) =>
  material.ownerId === userId ||
  material.createdBy === userId ||
  (!material.ownerId && !material.createdBy);

const mapMaterialRecord = (material: any, isPublicLibrary: boolean): Material => {
  const changelogKeys =
    material._changelog && typeof material._changelog === 'object'
      ? Object.keys(material._changelog)
      : [];
  const versionKey =
    material.versionKey ??
    material.metadata?.versionKey ??
    (changelogKeys.length > 0 ? changelogKeys[changelogKeys.length - 1] : undefined);

  return {
    id: material.id,
    title:
      material.testType === 'THCS-THPT'
        ? material.metadata?.title || material.title || 'Untitled'
        : material.title || 'Untitled',
    type: material.testType === 'THCS-THPT' ? ('thcs-test' as const) : material.type || 'test',
    skill: material.skill || 'reading',
    questionCount:
      material.testType === 'THCS-THPT'
        ? (material.sections || []).reduce((sum: number, section: any) => sum + (section.questions?.length || 0), 0)
        : material.questions?.length || 0,
    duration: material.testType === 'THCS-THPT' ? material.metadata?.duration : material.duration,
    soloConfig: material.soloConfig,
    testType: material.testType,
    gradeLevel: material.metadata?.gradeLevel,
    timerMode: material.metadata?.timerMode,
    versionKey,
    isPublicLibrary,
    listeningVersionId:
      String(material.skill).toLowerCase() === 'listening'
        ? material.versionId ?? material.publishedSnapshotVersionId
        : undefined,
  };
};

const READING_PASSAGE_SET_PRESELECTED_ID = 'reading-passage-set:selected';

const mapReadingPassageCandidate = (candidate: ReadingPassageHomeworkCandidate): Material => {
  const snapshot = createReadingPassageHomeworkSnapshot(candidate);

  return {
    id: snapshot.passageMaterialId,
    title: snapshot.titleSnapshot,
    type: 'reading-passage',
    skill: 'reading',
    questionCount: snapshot.questionCount,
    readingPassageSnapshot: snapshot,
  };
};

const normalizeHomeworkContentRef = (
  material: Material,
  contentRef: HomeworkContentRef | undefined,
): HomeworkContentRef | undefined => {
  if (material.type === 'reading-passage' && material.readingPassageSnapshot) {
    return {
      contentKind: 'reading_passage',
      contentId: material.readingPassageSnapshot.passageMaterialId,
      version: material.readingPassageSnapshot.snapshotVersionId,
      title: material.readingPassageSnapshot.titleSnapshot,
      source: 'reading-v2',
    };
  }

  return contentRef;
};

const mapReadingPassageSet = (input: {
  title: string;
  passages: readonly ReadingPassageHomeworkCandidate[];
}): Material => {
  const readingPassageSet = createReadingPassageSetHomework(input.passages, input.title);

  return {
    id: READING_PASSAGE_SET_PRESELECTED_ID,
    title: readingPassageSet.titleSnapshot,
    type: 'reading-passage-set',
    skill: 'reading',
    questionCount: readingPassageSet.items.reduce((sum, item) => sum + item.questionCount, 0),
    readingPassageSet,
  };
};

const getMaterialTypeBadge = (material: Pick<Material, 'type' | 'skill'>): string => {
  if (material.type === 'thcs-test') return 'THCS-THPT';
  if (material.type === 'book') return 'PDF Book';
  if (material.type === 'reading-passage') return 'Reading Passage';
  if (material.type === 'reading-passage-set') return 'Passage Set';
  if (material.skill === 'writing') return 'IELTS Writing';
  if (material.skill === 'listening') return 'IELTS Listening';
  if (material.skill === 'reading') return 'IELTS Reading';
  return material.type;
};

const formatMaterialItemCount = (
  material: Pick<Material, 'skill' | 'questionCount'>,
): string | null => {
  if (!material.questionCount) return null;
  const unit = material.skill === 'writing' ? 'task' : 'question';
  return `${material.questionCount} ${material.questionCount === 1 ? unit : `${unit}s`}`;
};

const formatThcsLatePolicy = (
  policy: string | undefined,
  penaltyPercent?: number,
): string => {
  switch (policy) {
    case 'accept':
      return 'Accept (no late badge)';
    case 'accept-late':
      return 'Accept (marked as Late)';
    case 'reject':
      return 'Reject after deadline';
    case 'penalty':
      return `Penalty (-${penaltyPercent ?? 10}%)`;
    default:
      return 'Accept (marked as Late)';
  }
};

export function HomeworkCreateModal({
  isOpen,
  onClose,
  onSuccess,
  preselectedMaterialId,
  preselectedMaterial,
  preselectedMaterialFilter,
  initialTags,
  lessonContextLabel,
  defaultDueDateMs,
  preselectedTarget,
  onTargetConfirmed,
  skipTargetSelection = false,
  nextButtonLabel = 'Next →',
  batchProgress,
  configuredBatchItems,
  batchCurrentIndex = 0,
  initialDraft,
  onPreviousMaterial,
  onEditBatchItem,
  onConfigureNext,
  onSubmitHomework,
  preselectedReadingPassage,
  preselectedReadingPassageSet,
  preselectedContentRef,
  createHomeworkAssignment,
  preselectedBookHomework,
  bookHomeworkHandoff,
  readBookCurrentPublication,
  loadBookHomeworkPreviewSource = createBookHomeworkPreviewSource,
  onBookHomeworkConfirm,
  onBookHomeworkForkBeforeAssign,
  bookRecoveryStore,
}: HomeworkCreateModalProps) {
  const { user, profile } = useAuth();
  const { tags: availableTags } = useHomeworkTags();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework);

  const writingAttemptsId = useId();
  const writingTimerId = useId();
  const instructionsId = useId();
  const materialSearchId = useId();
  const classSearchId = useId();
  const bookStudentSearchId = useId();
  const classLessonSelectId = useId();
  const materialSearchRef = useRef<HTMLInputElement>(null);

  // Step management
  const [currentStep, setCurrentStep] = useState<Step>('material');

  // Material selection
  const [selectedMaterial, setSelectedMaterial] = useState<Material | null>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [materialSearch, setMaterialSearch] = useState('');
  const [materialFilter, setMaterialFilter] = useState<
    'all' | 'test' | 'thcs-test' | 'reading-passage' | 'reading-passage-set' | 'book'
  >('all');
  const [selectedBookHandoff, setSelectedBookHandoff] = useState<{
    bookId: string;
    bookTitle: string;
    unitKey: string;
    availableUnitKeys: readonly string[];
  } | null>(null);
  const [loadingBookPublication, setLoadingBookPublication] = useState(false);

  // Target selection
  const [targetType, setTargetType] = useState<'class' | 'students'>('class');
  const [selectedClass, setSelectedClass] = useState<ClassItem | null>(null);
  const [classSearch, setClassSearch] = useState('');
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
  const [activeSavedGroup, setActiveSavedGroup] = useState<ActiveSavedGroupContext | null>(() => {
    const audience = initialDraft?.externalNotificationPlan?.audience;
    return audience?.kind === 'saved_group'
      ? { id: audience.groupId, name: audience.groupName ?? audience.groupId, persistedStudentIds: audience.persistedStudentIds }
      : null;
  });
  const [bookExternalSchedule, setBookExternalSchedule] = useState<{
    availableFrom?: string;
    finalDueAt?: string;
  }>({});
  const externalNotificationPlanRef = useRef<ResolvedNotificationPlan | null>(null);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classesLoading, setClassesLoading] = useState(false);
  const [classesError, setClassesError] = useState<string | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentsLoaded, setStudentsLoaded] = useState(false);
  const [bookStudentSearch, setBookStudentSearch] = useState('');
  const [bookHomeworkSource, setBookHomeworkSource] = useState<BookHomeworkAssignmentPreviewSource | null>(null);
  const [bookStudentsLoading, setBookStudentsLoading] = useState(false);
  const [bookPreviewLoading, setBookPreviewLoading] = useState(false);
  const bookPreviewActionsRef = useRef<BookHomeworkPreviewActionsHandle | null>(null);
  const [bookPreviewFooterState, setBookPreviewFooterState] = useState<BookHomeworkPreviewFooterState>({
    canConfirm: false,
    targetRefreshing: false,
  });

  // Configuration (seed from initialDraft when continuing a bulk batch)
  const [config, setConfig] = useState<HomeworkConfig>(() =>
    initialDraft?.config
      ? { ...initialDraft.config }
      : {
          timerMinutes: null,
          maxAttempts: null,
          feedbackTiming: 'after_completion',
          lateSubmissionAllowed: false,
        },
  );
  const [antiCheatConfig, setAntiCheatConfig] = useState<AntiCheatConfig>(() =>
    initialDraft?.antiCheatConfig
      ? { ...initialDraft.antiCheatConfig }
      : createDefaultHomeworkAntiCheatConfig(),
  );
  const [integrityMode, setIntegrityMode] = useState<HomeworkIntegrityModeValue>('monitored');
  const normalizedInitialTags = useMemo(
    () => (initialTags ?? []).map((tag) => tag.trim()).filter(Boolean),
    [initialTags],
  );
  const initialTagsKey = normalizedInitialTags.join('|');
  const initialParsedLesson = useMemo(
    () => parseLessonHomeworkTags(normalizedInitialTags),
    [normalizedInitialTags],
  );
  const initialUserTags = useMemo(
    () => stripInternalHomeworkTags(normalizedInitialTags),
    [normalizedInitialTags],
  );
  const defaultDueDateFromProp =
    typeof defaultDueDateMs === 'number' && Number.isFinite(defaultDueDateMs) && defaultDueDateMs > 0
      ? new Date(defaultDueDateMs)
      : null;

  const [availableFrom, setAvailableFrom] = useState<Date | null>(
    () => initialDraft?.availableFrom ?? createDefaultStartDate(),
  );
  const [dueDate, setDueDate] = useState<Date | null>(
    () => initialDraft?.dueDate ?? defaultDueDateFromProp,
  );
  const [thcsScheduleSummary, setThcsScheduleSummary] = useState<{
    availableFrom: Date | null;
    dueDate: Date | null;
  }>(() => ({
    availableFrom: initialDraft?.availableFrom ?? createDefaultStartDate(),
    dueDate: initialDraft?.dueDate ?? defaultDueDateFromProp,
  }));
  const [instructions, setInstructions] = useState(() => initialDraft?.instructions ?? '');
  const [selectedTags, setSelectedTags] = useState<string[]>(() =>
    stripInternalHomeworkTags(initialDraft?.tags ?? []),
  );
  const [linkToLesson, setLinkToLesson] = useState<boolean>(
    () => normalizedInitialTags.length > 0,
  );
  const [classLessonBuckets, setClassLessonBuckets] = useState<ClassHomeworkLessonBucket[]>([]);
  const [classLessonsLoading, setClassLessonsLoading] = useState(false);
  const [selectedLessonOccurrenceId, setSelectedLessonOccurrenceId] = useState<string>(
    () => initialParsedLesson.occurrenceId ?? '',
  );
  const lessonFetchSeqRef = useRef(0);
  const userEditedLessonRef = useRef(false);
  const lastLessonClassIdRef = useRef<string | undefined>(undefined);
  const userEditedDueDateRef = useRef(false);
  const [writingTimerText, setWritingTimerText] = useState(() =>
    initialDraft?.config?.timerMinutes == null ? '' : String(initialDraft.config.timerMinutes),
  );
  const [writingAttemptsText, setWritingAttemptsText] = useState(() =>
    initialDraft?.config?.maxAttempts == null ? '' : String(initialDraft.config.maxAttempts),
  );

  // Saved templates for round-trip apply/save
  const [savedTemplates, setSavedTemplates] = useState<HomeworkTemplateOption[]>([]);

  // UI state
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [configuredThcsInput, setConfiguredThcsInput] = useState<CreateHomeworkInput | null>(null);
  const [thcsConfigValid, setThcsConfigValid] = useState(false);
  const [thcsBlockingReason, setThcsBlockingReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showTemplateSaveModal, setShowTemplateSaveModal] = useState(false);
  const [templateSubmitting, setTemplateSubmitting] = useState(false);
  const [fallbackBookRecoveryStore] = useState<BookRecoveryStore>(() => createBookRecoveryStore());
  const effectiveBookRecoveryStore = bookRecoveryStore ?? fallbackBookRecoveryStore;
  const bookStudentsRequestId = useRef(0);
  const bookPreviewRequestId = useRef(0);
  const bookHomeworkSubmitInFlight = useRef(false);
  const bookHomeworkRetryReady = useRef(false);
  const wasOpenRef = useRef(isOpen);
  const [bookHomeworkRetryAvailable, setBookHomeworkRetryAvailable] = useState(false);
  const [templateSaveError, setTemplateSaveError] = useState<string | null>(null);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [standardConfigValid, setStandardConfigValid] = useState(true);
  const [configBlockingReason, setConfigBlockingReason] = useState<string | null>(null);
  const [optionalOpen, setOptionalOpen] = useState(false);
  const advancingRef = useRef(false);
  const optionalScrollTimerRef = useRef<number | null>(null);
  const assignStepRef = useRef<HTMLDivElement>(null);
  const prevStepRef = useRef<Step>(currentStep);

  useEffect(() => {
    return () => {
      if (optionalScrollTimerRef.current !== null) {
        window.clearTimeout(optionalScrollTimerRef.current);
        optionalScrollTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (prevStepRef.current === 'material' && currentStep === 'assign' && isOpen) {
      requestAnimationFrame(() => {
        const container = assignStepRef.current;
        if (!container) return;
        const firstInteractive = container.querySelector<HTMLElement>(
          'input:not([disabled]):not([type="hidden"]), button:not([disabled]), select:not([disabled])',
        );
        (firstInteractive ?? container).focus({ preventScroll: true });
      });
    }
    prevStepRef.current = currentStep;
  }, [currentStep, isOpen]);

  useEffect(() => {
    advancingRef.current = false;
    setIsAdvancing(false);
    setStandardConfigValid(true);
    setConfigBlockingReason(null);
    setConfiguredThcsInput(null);
  }, [selectedMaterial?.id, initialDraft?.dueDate?.getTime(), initialDraft?.availableFrom?.getTime()]);

  const showBooksPicker =
    isMaterialBooksEnabled(normalizePrd0052FeatureFlagMode(import.meta.env.VITE_MATERIAL_BOOKS)) &&
    isBookActivityRolloutGateEnabled(
      BOOK_ACTIVITY_ROLLOUT_GATES.assignPlace,
      getBookActivityRolloutGateModes(import.meta.env),
    ) &&
    !onConfigureNext;

  const recoveredBookHomework = useSyncExternalStore(
    (onStoreChange) => effectiveBookRecoveryStore.subscribe(onStoreChange),
    () => effectiveBookRecoveryStore.getState(),
    () => effectiveBookRecoveryStore.getState(),
  );
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const effectiveBookHomeworkHandoff = bookHomeworkHandoff ?? selectedBookHandoff;
  const bookHomeworkContextKey = preselectedBookHomework
    ? [
        'source',
        preselectedBookHomework.identity.createdByCommandId,
        preselectedBookHomework.identity.manifestVersionId,
        preselectedBookHomework.delivery.bindingId,
        preselectedBookHomework.delivery.bindingRevision,
        preselectedBookHomework.classId || '',
        (preselectedBookHomework.selectedRecipientIds || []).join(','),
      ].join(':')
    : effectiveBookHomeworkHandoff
      ? [
          'handoff',
          effectiveBookHomeworkHandoff.bookId,
          effectiveBookHomeworkHandoff.unitKey,
          effectiveBookHomeworkHandoff.bookTitle,
          selectedClass?.id || '',
          selectedStudents.join(','),
        ].join(':')
      : 'none';
  const contextBookId =
    preselectedBookHomework?.delivery.book.bookId ?? effectiveBookHomeworkHandoff?.bookId;
  const activeBookHomeworkRecovery = matchBookHomeworkRecovery(recoveredBookHomework, {
    ownerId: user?.uid,
    bookId: contextBookId,
    contextKey: bookHomeworkContextKey,
    source: preselectedBookHomework ?? bookHomeworkSource,
  });

  // Reset cleanly whenever modal transitions from open -> closed externally,
  // and seed lesson-context tags + suggested due date on closed -> open transitions.
  useEffect(() => {
    if (wasOpenRef.current && !isOpen) {
      resetFormState();
    } else if (!wasOpenRef.current && isOpen) {
      userEditedDueDateRef.current = false;
      userEditedLessonRef.current = false;
      setLinkToLesson(normalizedInitialTags.length > 0);
      setSelectedLessonOccurrenceId(initialParsedLesson.occurrenceId ?? '');
      if (
        !initialDraft?.dueDate &&
        typeof defaultDueDateMs === 'number' &&
        Number.isFinite(defaultDueDateMs) &&
        defaultDueDateMs > 0
      ) {
        const seededDue = new Date(defaultDueDateMs);
        setDueDate(seededDue);
        setThcsScheduleSummary((prev) => ({ ...prev, dueDate: seededDue }));
      }
    }
    wasOpenRef.current = isOpen;
  }, [
    isOpen,
    defaultDueDateMs,
    initialTagsKey,
    initialDraft?.dueDate,
    initialParsedLesson.occurrenceId,
    normalizedInitialTags.length,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    if (!userEditedLessonRef.current) {
      setLinkToLesson(normalizedInitialTags.length > 0);
      if (initialParsedLesson.occurrenceId) {
        setSelectedLessonOccurrenceId(initialParsedLesson.occurrenceId);
      }
    }
  }, [isOpen, initialTagsKey, initialParsedLesson.occurrenceId, normalizedInitialTags.length]);

  useEffect(() => {
    if (!isOpen || initialDraft?.dueDate || userEditedDueDateRef.current) return;
    if (typeof defaultDueDateMs === 'number' && Number.isFinite(defaultDueDateMs) && defaultDueDateMs > 0) {
      const seededDue = new Date(defaultDueDateMs);
      setDueDate(seededDue);
      setThcsScheduleSummary((prev) => ({ ...prev, dueDate: seededDue }));
    }
  }, [defaultDueDateMs, initialDraft?.dueDate, isOpen]);

  const activeLessonClassId =
    targetType === 'class'
      ? selectedClass?.id ?? (preselectedTarget?.type === 'class' ? preselectedTarget.classId : undefined)
      : undefined;

  useEffect(() => {
    const prevClassId = lastLessonClassIdRef.current;
    lastLessonClassIdRef.current = activeLessonClassId;
    if (prevClassId !== undefined && prevClassId !== activeLessonClassId) {
      userEditedLessonRef.current = false;
    }

    const reqSeq = ++lessonFetchSeqRef.current;
    if (!isOpen || !activeLessonClassId || !isTeacherScheduleWorkerConfigured()) {
      setClassLessonBuckets([]);
      setClassLessonsLoading(false);
      return;
    }

    let cancelled = false;
    setClassLessonsLoading(true);

    void getClassAttendance(activeLessonClassId)
      .then((ledger) => {
        if (cancelled || !isMountedRef.current || reqSeq !== lessonFetchSeqRef.current) return;
        const built = buildClassHomeworkLessonBuckets({
          items: [],
          occurrences: ledger.sessions,
          lessonNotes: ledger.lessonNotes,
        });
        const lessonOnly = built.buckets.filter(
          (bucket) => bucket.kind === 'lesson' && Boolean(bucket.occurrenceId && bucket.localDate),
        );
        setClassLessonBuckets(lessonOnly);

        if (lessonOnly.length === 0) {
          if (!userEditedLessonRef.current && !initialParsedLesson.occurrenceId) {
            setSelectedLessonOccurrenceId('');
          }
          return;
        }

        if (!userEditedLessonRef.current) {
          const preselectedMatchesClass =
            Boolean(initialParsedLesson.occurrenceId) &&
            lessonOnly.some((bucket) => bucket.occurrenceId === initialParsedLesson.occurrenceId);

          if (preselectedMatchesClass && initialParsedLesson.occurrenceId) {
            setSelectedLessonOccurrenceId(initialParsedLesson.occurrenceId);
            setLinkToLesson(true);
          } else if (
            built.currentLessonKey &&
            lessonOnly.some((bucket) => bucket.occurrenceId === built.currentLessonKey)
          ) {
            setSelectedLessonOccurrenceId(built.currentLessonKey);
            setLinkToLesson(true);
            const currentBucket = lessonOnly.find(
              (bucket) => bucket.occurrenceId === built.currentLessonKey,
            );
            if (
              currentBucket &&
              !initialDraft?.dueDate &&
              !userEditedDueDateRef.current &&
              !(typeof defaultDueDateMs === 'number' && Number.isFinite(defaultDueDateMs) && defaultDueDateMs > 0)
            ) {
              const suggestedDue = new Date(computeSuggestedLessonDueDateMs(currentBucket));
              setDueDate(suggestedDue);
              setThcsScheduleSummary((prev) => ({ ...prev, dueDate: suggestedDue }));
            }
          } else {
            setSelectedLessonOccurrenceId('');
            setLinkToLesson(false);
          }
        }
      })
      .catch(() => {
        if (cancelled || !isMountedRef.current || reqSeq !== lessonFetchSeqRef.current) return;
        setClassLessonBuckets([]);
      })
      .finally(() => {
        if (!cancelled && isMountedRef.current && reqSeq === lessonFetchSeqRef.current) {
          setClassLessonsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeLessonClassId,
    defaultDueDateMs,
    initialDraft?.dueDate,
    initialParsedLesson.occurrenceId,
    isOpen,
  ]);

  const selectedLessonBucket = useMemo(
    () =>
      targetType === 'class' && selectedLessonOccurrenceId
        ? classLessonBuckets.find((bucket) => bucket.occurrenceId === selectedLessonOccurrenceId) ?? null
        : null,
    [classLessonBuckets, selectedLessonOccurrenceId, targetType],
  );

  const handleClassLessonChange = (nextOccurrenceId: string) => {
    userEditedLessonRef.current = true;
    setSelectedLessonOccurrenceId(nextOccurrenceId);
    setLinkToLesson(Boolean(nextOccurrenceId));
    if (!nextOccurrenceId) return;
    const matched = classLessonBuckets.find((bucket) => bucket.occurrenceId === nextOccurrenceId);
    if (matched && !userEditedDueDateRef.current) {
      const suggestedDue = new Date(computeSuggestedLessonDueDateMs(matched));
      setDueDate(suggestedDue);
      setThcsScheduleSummary((prev) => ({ ...prev, dueDate: suggestedDue }));
    }
  };

  const getResolvedLessonTagTarget = (): { occurrenceId: string; localDate: string } | null => {
    if (targetType !== 'class') return null;
    if (selectedLessonBucket?.occurrenceId && selectedLessonBucket.localDate) {
      return {
        occurrenceId: selectedLessonBucket.occurrenceId,
        localDate: selectedLessonBucket.localDate,
      };
    }
    if (
      linkToLesson &&
      selectedLessonOccurrenceId &&
      initialParsedLesson.occurrenceId === selectedLessonOccurrenceId
    ) {
      return {
        occurrenceId: initialParsedLesson.occurrenceId,
        localDate: initialParsedLesson.localDate ?? '',
      };
    }
    return null;
  };

  const handleDueDateChange = (nextDueDate: Date | null) => {
    userEditedDueDateRef.current = true;
    setDueDate(nextDueDate);
  };

  // Load materials and classes on open (students are lazy-loaded only if needed)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const run = async () => {
      if (!preselectedBookHomework && !bookHomeworkHandoff) {
        await Promise.all([
          loadMaterials(() => cancelled),
          !skipTargetSelection ? loadClasses(() => cancelled) : Promise.resolve(),
        ]);
      } else if (bookHomeworkHandoff) {
        await loadClasses(() => cancelled);
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [isOpen, preselectedBookHomework, bookHomeworkHandoff, skipTargetSelection]);

  // Lazy + parallel student fetch when teacher switches to Individual Students
  useEffect(() => {
    if (
      !isOpen ||
      targetType !== 'students' ||
      studentsLoaded ||
      preselectedBookHomework ||
      Boolean(effectiveBookHomeworkHandoff)
    ) {
      return;
    }

    let cancelled = false;
    const fetchStudents = async () => {
      setStudentsLoading(true);
      try {
        const sourceClasses =
          classes.length > 0
            ? classes
            : (await getClasses(user?.uid)).map((c) => ({
                id: c.id,
                name: c.name,
                studentCount: c.studentCount ?? 0,
              }));
        if (cancelled) return;

        const fullClasses = await Promise.all(sourceClasses.map((cls) => getClass(cls.id)));
        if (cancelled) return;

        const studentMap = new Map<string, Student>();
        for (const fullClass of fullClasses) {
          if (!fullClass?.students) continue;
          for (const [studentId, studentData] of Object.entries(fullClass.students)) {
            const canonicalStudentId = studentData.uid || studentId;
            if (!studentMap.has(canonicalStudentId)) {
              studentMap.set(canonicalStudentId, {
                id: canonicalStudentId,
                name: studentData.name || canonicalStudentId,
                email: studentData.email || '',
              });
            }
          }
        }
        setStudents(Array.from(studentMap.values()));
        setStudentsLoaded(true);
      } catch (err) {
        if (!cancelled) console.error('Error loading students:', err);
      } finally {
        if (!cancelled) setStudentsLoading(false);
      }
    };

    void fetchStudents();
    return () => {
      cancelled = true;
    };
  }, [classes, effectiveBookHomeworkHandoff, isOpen, preselectedBookHomework, studentsLoaded, targetType, user?.uid]);

  // Load saved templates for round-trip apply/save in Split Desk Optional settings
  useEffect(() => {
    if (!isOpen || !user?.uid || (currentStep !== 'assign' && !showTemplateSaveModal)) {
      return;
    }

    let cancelled = false;
    const loadTemplates = async () => {
      try {
        const existingTemplates = await getTemplatesByTeacher(user.uid);
        if (!cancelled) {
          setSavedTemplates(
            existingTemplates.map((t) => ({
              id: t.id,
              name: t.name,
              config: t.config,
            })),
          );
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Error loading templates:', err);
        }
      }
    };

    void loadTemplates();
    return () => {
      cancelled = true;
    };
  }, [currentStep, isOpen, showTemplateSaveModal, user?.uid]);

  useEffect(() => {
    if (
      !bookRecoveryStore &&
      fallbackBookRecoveryStore.getState()?.contextKey !== bookHomeworkContextKey
    ) {
      fallbackBookRecoveryStore.clear();
    }
    setBookHomeworkRetryAvailable(Boolean(isOpen && activeBookHomeworkRecovery));
  }, [activeBookHomeworkRecovery, bookHomeworkContextKey, bookRecoveryStore, fallbackBookRecoveryStore, isOpen]);

  useEffect(() => {
    bookPreviewRequestId.current += 1;
    setBookHomeworkSource(null);
    setBookPreviewLoading(false);
    return () => {
      bookPreviewRequestId.current += 1;
    };
  }, [bookHomeworkContextKey, isOpen]);

  useEffect(() => {
    const source = preselectedBookHomework || bookHomeworkSource;
    if (!isOpen || !source) return;
    trackAction('bookHomeworkPreviewOpened', {
      bookId: source.delivery.book.bookId,
      publicationId: source.delivery.book.publicationId,
    });
  }, [isOpen, preselectedBookHomework, bookHomeworkSource, trackAction]);

  const effectivePreselectedMaterialId = preselectedMaterial
    ? preselectedMaterial.id
    : preselectedReadingPassage
      ? preselectedReadingPassage.materialId
      : preselectedReadingPassageSet
        ? READING_PASSAGE_SET_PRESELECTED_ID
        : preselectedMaterialId;

  const hasPreselectedMaterial = Boolean(effectivePreselectedMaterialId);

  useEffect(() => {
    if (!isOpen || !effectivePreselectedMaterialId || materials.length === 0) return;
    const material = materials.find((m) => m.id === effectivePreselectedMaterialId);
    if (material) {
      setSelectedMaterial(material);
      setCurrentStep((prev) => (prev === 'material' ? 'assign' : prev));
    }
  }, [effectivePreselectedMaterialId, isOpen, materials]);

  // Auto-focus material search when browsing materials
  useEffect(() => {
    if (isOpen && currentStep === 'material' && !hasPreselectedMaterial) {
      materialSearchRef.current?.focus({ preventScroll: true });
    }
  }, [currentStep, hasPreselectedMaterial, isOpen]);

  useEffect(() => {
    if (!isOpen || !preselectedTarget) return;

    if (preselectedTarget.type === 'class') {
      setTargetType('class');
      setSelectedClass({
        id: preselectedTarget.classId,
        name: preselectedTarget.className || 'Unknown Class',
      });
      setSelectedStudents([]);
      return;
    }

    if (preselectedTarget.type === 'students') {
      setTargetType('students');
      setSelectedClass(null);
      setSelectedStudents([...preselectedTarget.studentIds]);
    }
  }, [isOpen, preselectedTarget]);

  useEffect(() => {
    if (!isOpen) return;

    const nextFilter =
      preselectedMaterialFilter === 'book' && !showBooksPicker
        ? 'all'
        : preselectedMaterialFilter || 'all';
    setMaterialFilter(nextFilter);
  }, [isOpen, preselectedMaterialFilter, showBooksPicker]);

  const loadMaterials = async (isCancelled: () => boolean = () => false) => {
    setLoading(true);
    try {
      if (preselectedReadingPassage) {
        if (!isCancelled()) setMaterials([mapReadingPassageCandidate(preselectedReadingPassage)]);
        return;
      }

      if (preselectedReadingPassageSet) {
        if (!isCancelled()) setMaterials([mapReadingPassageSet(preselectedReadingPassageSet)]);
        return;
      }

      if (preselectedMaterial) {
        if (!isCancelled()) setMaterials([preselectedMaterial]);
        return;
      }

      const tests = await queryOptimizer.getAllTests();
      if (isCancelled()) return;

      const visibleMaterials = tests
        .filter((material: any) => material.solo_enabled !== false)
        .filter((material: any) => !hasGoogleDriveAudio(material))
        .filter((material: any) => {
          const isOwned = isOwnedMaterial(material, user?.uid);
          const isPublicLibrary = material.isPublic === true && !isOwned;
          return isOwned || isPublicLibrary;
        })
        .map((material: any) =>
          mapMaterialRecord(
            material,
            material.isPublic === true && !isOwnedMaterial(material, user?.uid),
          ),
        );

      let ownedBookMaterials: Material[] = [];
      if (showBooksPicker && user?.uid) {
        try {
          const booksSnap = await get(ref(database, `material_catalog/book_indexes/by_owner/${user.uid}`));
          const rawBooks = booksSnap.exists() ? (booksSnap.val() as Record<string, any> | null) : null;
          if (rawBooks && typeof rawBooks === 'object') {
            ownedBookMaterials = Object.entries(rawBooks)
              .filter(([, entry]) => entry && entry.bookMode === 'pdf' && entry.status !== 'archived')
              .map(([bookId, entry]) => ({
                id: typeof entry.bookId === 'string' && entry.bookId ? entry.bookId : bookId,
                title:
                  typeof entry.title === 'string' && entry.title.trim()
                    ? entry.title
                    : 'Untitled PDF Book',
                type: 'book' as const,
                skill: 'mixed' as const,
              }));
          }
        } catch (bookErr) {
          console.warn('Could not load owned PDF books:', bookErr);
        }
      }

      if (!isCancelled()) {
        setMaterials([...visibleMaterials, ...ownedBookMaterials]);
      }
    } catch (err) {
      if (!isCancelled()) {
        console.error('Error loading materials:', err);
        setError(err instanceof Error ? err.message : 'Failed to load materials');
      }
    } finally {
      if (!isCancelled()) setLoading(false);
    }
  };

  const loadClasses = async (isCancelled: () => boolean = () => false) => {
    setClassesLoading(true);
    setClassesError(null);
    try {
      const classData = await getClasses(user?.uid);
      if (isCancelled()) return;
      const mapped = classData.map((c) => ({
        id: c.id,
        name: c.name,
        studentCount: c.studentCount ?? 0,
      }));
      setClasses(mapped);
      // Auto-select when teacher has exactly 1 class and no target was preselected (standard flow)
      if (!preselectedTarget && !bookHomeworkHandoff && mapped.length === 1) {
        setSelectedClass((current) => current ?? mapped[0]!);
      }
    } catch (err) {
      if (!isCancelled()) {
        console.error('Error loading classes:', err);
        setClassesError('Could not load classes. Please try again.');
      }
    } finally {
      if (!isCancelled()) setClassesLoading(false);
    }
  };

  const getSelectedTarget = (): HomeworkTarget | null => {
    if (targetType === 'class' && selectedClass) {
      return {
        type: 'class',
        classId: selectedClass.id,
        className: selectedClass.name,
      };
    }

    if (targetType === 'students' && selectedStudents.length > 0) {
      const preselectedStudentNames =
        preselectedTarget?.type === 'students' ? preselectedTarget.studentNames || [] : [];
      return {
        type: 'students',
        studentIds: selectedStudents,
        studentNames: selectedStudents.map((id, index) => {
          const student = students.find((s) => s.id === id);
          return student?.name || preselectedStudentNames[index] || id;
        }),
      };
    }

    return null;
  };

  const isTargetValid = () => {
    if (targetType === 'class') return selectedClass !== null;
    if (targetType === 'students') return selectedStudents.length > 0;
    return false;
  };

  const isEmbeddedThcsFlow = selectedMaterial?.type === 'thcs-test';
  const isWritingMaterial = selectedMaterial?.skill === 'writing';

  const scheduleValidation = validateHomeworkSchedule({ availableFrom, dueDate, requireFutureDueDate: true });
  const scheduleBlockingError = scheduleValidation.errors[0] ?? null;
  const scheduleActiveError = scheduleValidation.activeErrors[0] ?? null;
  const writingTimerResult = parsePositiveIntegerDraft(writingTimerText, { label: 'Time limit' });
  const writingAttemptsResult = parsePositiveIntegerDraft(writingAttemptsText, { label: 'Re-attempts', min: 1, max: 3 });
  const numericConfigError = isWritingMaterial
    ? writingTimerResult.error ?? writingAttemptsResult.error
    : configBlockingReason;

  useEffect(() => {
    if (numericConfigError) {
      setOptionalOpen(true);
    }
  }, [numericConfigError]);
  const isConfigValid = () => scheduleValidation.errors.length === 0 &&
    (isEmbeddedThcsFlow || (isWritingMaterial
      ? !numericConfigError
      : standardConfigValid));

  const buildHomeworkInput = (): CreateHomeworkInput | null => {
    if (selectedMaterial?.type === 'thcs-test' && configuredThcsInput) {
      return configuredThcsInput;
    }
    if (!selectedMaterial || selectedMaterial.type === 'book' || !isTargetValid() || !isConfigValid() || !dueDate) {
      return null;
    }

    const target = getSelectedTarget();
    if (!target || !user?.uid) {
      return null;
    }

    const mergedTags = replaceLessonHomeworkTags(
      [...initialUserTags, ...selectedTags],
      getResolvedLessonTagTarget(),
    );

    return {
      materialId: selectedMaterial.id,
      materialTitle: selectedMaterial.title,
      materialType: selectedMaterial.type,
      materialSkill: selectedMaterial.skill === 'mixed' ? 'reading' : selectedMaterial.skill,
      teacherId: user.uid,
      target,
      config,
      availableFrom: availableFrom ?? new Date(),
      dueDate,
      instructions,
      tags: mergedTags,
      integrityMode,
      antiCheatConfig,
      readingPassageSnapshot: selectedMaterial.readingPassageSnapshot,
      readingPassageSet: selectedMaterial.readingPassageSet,
    };
  };

  const buildAssignmentInput = (): (CreateHomeworkInput & { contentRef?: HomeworkContentRef }) | null => {
    const homeworkInput = buildHomeworkInput();
    if (!homeworkInput || !selectedMaterial) return null;

    return {
      ...homeworkInput,
      contentRef: normalizeHomeworkContentRef(selectedMaterial, preselectedContentRef),
    };
  };

  const advanceFromMaterial = async (material: Material) => {
    setError(null);
    if (material.type === 'book' && !onConfigureNext) {
      setLoadingBookPublication(true);
      try {
        const reader =
          readBookCurrentPublication ??
          (() => {
            const workerOrigin = import.meta.env.VITE_BOOK_ASSEMBLY_WORKER_URL?.trim();
            if (!workerOrigin) return null;
            return createBookAssemblyPreviewClient({
              baseUrl: workerOrigin,
              getIdToken: async () => getAuth().currentUser?.getIdToken() ?? '',
            }).readCurrentPublication;
          })();
        if (!reader) {
          toast.error('Book publication service is not configured.');
          return;
        }
        const publication = await reader(material.id);
        if (!publication || publication.units.length === 0) {
          toast.warning('Publish at least one Unit in this Book before assigning it as homework.');
          return;
        }
        const unitKeys = publication.units.map((unit) => unit.unitKey);
        trackAction('selectBookHomeworkMaterial', {
          bookId: material.id,
          unitCount: unitKeys.length,
        });
        invalidateBookHomeworkPreview();
        setSelectedStudents([]);
        setStudents([]);
        setBookStudentSearch('');
        setSelectedBookHandoff({
          bookId: material.id,
          bookTitle: material.title,
          unitKey: unitKeys[0]!,
          availableUnitKeys: unitKeys,
        });
        if (preselectedTarget?.type === 'class' && preselectedTarget.classId) {
          const lockedEntry: ClassItem = {
            id: preselectedTarget.classId,
            name: preselectedTarget.className || 'Selected class',
          };
          setClasses((prev) =>
            prev.some((entry) => entry.id === lockedEntry.id) ? prev : [lockedEntry, ...prev],
          );
          void handleBookClassChange(lockedEntry.id, lockedEntry);
        } else {
          setSelectedClass(null);
        }
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Could not verify Book publication status.';
        toast.error(message);
        setError(message);
      } finally {
        setLoadingBookPublication(false);
      }
      return;
    }

    setCurrentStep('assign');
  };

  const isBatchMode = Boolean(
    batchProgress || onConfigureNext || (configuredBatchItems && configuredBatchItems.length > 0),
  );

  const commitAssignmentInput = async (
    assignmentInput: CreateHomeworkInput & { contentRef?: HomeworkContentRef },
  ) => {
    if (!selectedMaterial) return;
    const capturedPlan = externalNotificationPlanRef.current;
    setSubmitting(true);
    setError(null);

    try {
      const finalValidationErrors = validateCreateHomeworkInput(assignmentInput, {
        requireFutureDueDate: true,
      });
      if (finalValidationErrors.length > 0) {
        setError(finalValidationErrors[0]);
        setSubmitting(false);
        return;
      }

      let committedAssignmentId: string | undefined;
      if (onSubmitHomework) {
        await onSubmitHomework({ ...assignmentInput, externalNotificationPlan: capturedPlan });
      } else {
        let homeworkId: string;
        if (createHomeworkAssignment) {
          homeworkId = await createHomeworkAssignment(assignmentInput);
        } else if (
          selectedMaterial.listeningVersionId &&
          (externalAudioPrivateHomeworkOptedIn() || externalAudioPublicListeningOptedIn()) &&
          resolveExternalAudioOrigin(profile)
        ) {
          homeworkId = await createHomeworkAssignmentViaWorker({
            ...assignmentInput,
            contentRef: {
              contentKind: 'ielts_listening',
              contentId: selectedMaterial.id,
              version: selectedMaterial.listeningVersionId,
              title: selectedMaterial.title,
            },
          });
        } else {
          homeworkId = await createHomework(assignmentInput);
        }
        committedAssignmentId = homeworkId;

        if (selectedMaterial.type === 'thcs-test') {
          trackAction('assignHomework', { homeworkId, materialType: 'thcs-test' });
          void notifyCommittedEvent({ eventKind: 'thcs-homework-assigned', homeworkId }).catch(
            (err) => console.warn('[THCSHomework] Notification failed:', err),
          );
          toast.success('Homework assigned.');
        } else {
          trackAction('submitHomework', { homeworkId, materialType: selectedMaterial.type });
          toast.success('Homework assignment created.');
        }
        void dispatchExternalNotificationSafely({
          homeworkId,
          homeworkTitle: assignmentInput.materialTitle,
          plan: capturedPlan,
          homeworkFlow: selectedMaterial.type === 'thcs-test' ? 'thcs' : 'standard',
        });
      }

      const shouldClose = (await onSuccess(committedAssignmentId)) !== false;
      if (shouldClose) {
        handleClose(true);
      }
    } catch (err) {
      console.error('Error creating homework:', err);
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to create homework. Please try again.';
      setError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleNext = async () => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    setIsAdvancing(true);
    setError(null);
    try {
      if (currentStep === 'material' && selectedMaterial) {
        await advanceFromMaterial(selectedMaterial);
      } else if (currentStep === 'assign' && isTargetValid() && isConfigValid()) {
        try {
          const target = getSelectedTarget();
          if (target && !skipTargetSelection) {
            trackAction('confirmHomeworkTarget', { targetType: target.type });
            onTargetConfirmed?.(target);
          }
          trackAction('configureHomework', { materialType: selectedMaterial?.type });
          const assignmentInput = buildAssignmentInput();
          if (!assignmentInput) return;

          if (isBatchMode) {
            if (onConfigureNext) {
              const handled = await onConfigureNext({
                ...assignmentInput,
                externalNotificationPlan: externalNotificationPlanRef.current,
              });
              if (handled) {
                return;
              }
            }
            setCurrentStep('review');
          } else {
            await commitAssignmentInput(assignmentInput);
          }
        } catch (err) {
          setError(
            err instanceof Error && err.message
              ? err.message
              : 'Could not save these homework settings. Please try again.',
          );
        }
      }
    } finally {
      advancingRef.current = false;
      setIsAdvancing(false);
    }
  };

  const handleBack = () => {
    setError(null);
    if (currentStep === 'review') setCurrentStep('assign');
    else if (currentStep === 'assign' && !hasPreselectedMaterial) setCurrentStep('material');
  };

  const handleThcsConfigure = async (
    input: CreateHomeworkInput & { contentRef?: HomeworkContentRef },
  ) => {
    const capturedPlan = externalNotificationPlanRef.current;
    const mergedTags = replaceLessonHomeworkTags(
      [...initialUserTags, ...(input.tags ?? selectedTags)],
      getResolvedLessonTagTarget(),
    );
    const enrichedInput: CreateHomeworkInput & { contentRef?: HomeworkContentRef } =
      mergedTags.length > 0 ? { ...input, tags: mergedTags } : input;

    if (!skipTargetSelection && enrichedInput.target) {
      trackAction('confirmHomeworkTarget', { targetType: enrichedInput.target.type });
      onTargetConfirmed?.(enrichedInput.target);
    }
    trackAction('configureHomework', { materialType: 'thcs-test' });
    if (isBatchMode) {
      if (await onConfigureNext?.({ ...enrichedInput, externalNotificationPlan: capturedPlan })) return true;
      setConfiguredThcsInput(enrichedInput);
      setAvailableFrom(enrichedInput.availableFrom ?? null);
      setDueDate(enrichedInput.dueDate);
      setConfig(enrichedInput.config);
      setInstructions(enrichedInput.instructions || '');
      setCurrentStep('review');
      return true;
    }
    await commitAssignmentInput(enrichedInput);
    return true;
  };

  const handleSubmit = async () => {
    if (!selectedMaterial || !isTargetValid() || !isConfigValid()) {
      setError('Please complete all required fields.');
      return;
    }

    const assignmentInput = buildAssignmentInput();
    if (!assignmentInput) {
      setError('Please select a class or at least one student.');
      return;
    }
    await commitAssignmentInput(assignmentInput);
  };

  const renderBookScheduleEditor: BookHomeworkScheduleEditor = (props) => (
    <BookScheduleEditor {...props} />
  );

  const invalidateBookHomeworkPreview = (): void => {
    bookPreviewRequestId.current += 1;
    setBookHomeworkSource(null);
    setBookPreviewLoading(false);
  };

  const handleBookClassChange = async (
    classId: string,
    fallbackClass?: ClassItem,
  ): Promise<void> => {
    invalidateBookHomeworkPreview();
    const requestId = ++bookStudentsRequestId.current;
    const nextClass = classes.find((entry) => entry.id === classId) || fallbackClass || null;
    setSelectedClass(nextClass);
    setSelectedStudents([]);
    setStudents([]);
    setBookStudentSearch('');
    setError(null);
    if (!nextClass) {
      setBookStudentsLoading(false);
      return;
    }

    setBookStudentsLoading(true);
    try {
      const fullClass = await getClass(nextClass.id);
      if (requestId !== bookStudentsRequestId.current) return;
      const activeStudents = Object.entries(fullClass?.students || {})
        .filter(([, student]) => !student.status || student.status === 'active')
        .map(([studentId, student]) => ({
          id: student.id || student.uid || studentId,
          name: student.name || student.uid || studentId,
          email: student.email || '',
        }));
      setStudents(activeStudents);
    } catch (err) {
      if (requestId !== bookStudentsRequestId.current) return;
      console.error('Error loading Book Homework students:', err);
      setError(err instanceof Error ? err.message : 'Failed to load class students');
    } finally {
      if (requestId === bookStudentsRequestId.current) {
        setBookStudentsLoading(false);
      }
    }
  };

  const handleBookStudentToggle = (studentId: string, checked: boolean): void => {
    invalidateBookHomeworkPreview();
    setSelectedStudents((current) =>
      checked
        ? current.filter((id) => id !== studentId)
        : current.length < 30
          ? [...current, studentId]
          : current,
    );
  };

  const handleBookHomeworkPreviewLoad = async (): Promise<void> => {
    if (!effectiveBookHomeworkHandoff || !selectedClass || selectedStudents.length === 0) return;

    const requestId = ++bookPreviewRequestId.current;
    const classId = selectedClass.id;
    const recipientIds = [...selectedStudents];
    setBookPreviewLoading(true);
    setError(null);
    try {
      const source = await loadBookHomeworkPreviewSource({
        bookId: effectiveBookHomeworkHandoff.bookId,
        target: {
          kind: 'unit',
          bookId: effectiveBookHomeworkHandoff.bookId,
          nodeKey: effectiveBookHomeworkHandoff.unitKey,
        },
        classId,
        selectedRecipientIds: recipientIds,
        title: effectiveBookHomeworkHandoff.bookTitle,
      });
      if (requestId !== bookPreviewRequestId.current) return;
      setBookHomeworkSource(source);
    } catch (err) {
      if (requestId !== bookPreviewRequestId.current) return;
      const message = err instanceof Error ? err.message : 'Failed to load Book Homework preview.';
      setError(message);
      toast.error(message);
    } finally {
      if (requestId === bookPreviewRequestId.current) {
        setBookPreviewLoading(false);
      }
    }
  };

  const handleBookHomeworkCancel = (): void => {
    if (bookHomeworkSubmitInFlight.current) return;
    toast.info('Book Homework preview canceled; no assignment or Delivery binding changed.');
    handleClose();
  };

  const handleBookHomeworkConfirm = async (
    draft: BookHomeworkPreviewDraft,
    options?: { allowPendingRetry?: boolean },
  ): Promise<void> => {
    if (
      bookHomeworkSubmitInFlight.current ||
      (!options?.allowPendingRetry && effectiveBookRecoveryStore.isInFlight())
    ) {
      return;
    }
    bookHomeworkSubmitInFlight.current = true;
    const capturedPlan = externalNotificationPlanRef.current;
    setSubmitting(true);
    setError(null);
    try {
      let committedAssignmentId: string | undefined;
      if (onBookHomeworkConfirm) {
        const confirmed = await onBookHomeworkConfirm(draft);
        if (typeof confirmed === 'string' && confirmed) {
          committedAssignmentId = confirmed;
        }
      } else {
        const source = preselectedBookHomework || bookHomeworkSource;
        if (!source || !user?.uid) {
          throw new Error(
            'Book Homework assignment requires an authenticated teacher and trusted preview context.',
          );
        }
        const commitResult = await effectiveBookRecoveryStore.runCommit({
          ownerId: user.uid,
          source,
          draft,
          contextKey: bookHomeworkContextKey,
          retryReady: bookHomeworkRetryReady.current,
          allowPendingRetry: options?.allowPendingRetry,
        });
        if (commitResult.status === 'already_in_flight') {
          return;
        }
        if (commitResult.status === 'committed_projection_pending') {
          if (isMountedRef.current) {
            bookHomeworkRetryReady.current = false;
            setBookHomeworkRetryAvailable(isOpen);
            setError(commitResult.notice);
          }
          toast.warning(commitResult.notice);
          return;
        }
        if (commitResult.status === 'failed') {
          if (isMountedRef.current) {
            bookHomeworkRetryReady.current = false;
            setBookHomeworkRetryAvailable(Boolean(commitResult.recovery) && isOpen);
            setError(commitResult.error.message);
          }
          toast.error(commitResult.error.message);
          return;
        }
        committedAssignmentId = commitResult.assignmentId;
      }
      toast.success(
        onBookHomeworkConfirm
          ? 'Book Homework preview confirmed for assignment handoff.'
          : 'Book Homework assignment created.',
      );
      if (committedAssignmentId) {
        void dispatchExternalNotificationSafely({
          homeworkId: committedAssignmentId,
          homeworkTitle:
            preselectedBookHomework?.bookTitle ||
            bookHomeworkSource?.bookTitle ||
            effectiveBookHomeworkHandoff?.bookTitle ||
            'Book Homework',
          plan: capturedPlan,
          homeworkFlow: 'book',
        });
      }
      onSuccess(committedAssignmentId);
      if (isMountedRef.current) {
        handleClose(true);
      }
    } catch (err) {
      const message =
        err instanceof Error && err.message ? err.message : 'Book Homework assignment handoff failed.';
      if (isMountedRef.current) {
        setError(message);
      }
      toast.error(message);
    } finally {
      bookHomeworkSubmitInFlight.current = false;
      if (isMountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleSaveAsTemplate = () => {
    setTemplateSaveError(null);
    setShowTemplateSaveModal(true);
  };

  const handleApplyTemplate = (template: HomeworkTemplateOption) => {
    setConfig({ ...template.config });
    setWritingTimerText(
      template.config.timerMinutes == null ? '' : String(template.config.timerMinutes),
    );
    setWritingAttemptsText(
      template.config.maxAttempts == null ? '' : String(template.config.maxAttempts),
    );
    toast.info(`Applied template "${template.name}".`);
  };

  const handleExactBookHomeworkRetry = (): void => {
    const cached = activeBookHomeworkRecovery;
    if (!cached || bookHomeworkSubmitInFlight.current) return;
    void handleBookHomeworkConfirm(cached.draft, { allowPendingRetry: true });
  };

  const toggleTagSelection = (tagId: string) => {
    setSelectedTags((currentTags) =>
      currentTags.includes(tagId)
        ? currentTags.filter((currentTag) => currentTag !== tagId)
        : [...currentTags, tagId],
    );
  };

  const handleTemplateSaveSubmit = async ({
    name,
    description,
  }: {
    name: string;
    description: string;
  }) => {
    if (!user?.uid) {
      setTemplateSaveError('You must be signed in to save a template.');
      return;
    }

    setTemplateSubmitting(true);
    setTemplateSaveError(null);

    try {
      const existingTemplates = await getTemplatesByTeacher(user.uid);
      const normalizedName = name.trim().toLocaleLowerCase();
      const duplicate = existingTemplates.some(
        (template) => template.name.trim().toLocaleLowerCase() === normalizedName,
      );

      if (duplicate) {
        setTemplateSaveError('A template with this name already exists.');
        return;
      }

      const id = await createTemplate(user.uid, name.trim(), config, description.trim() || undefined);
      setShowTemplateSaveModal(false);
      setSavedTemplates((current) => [...current, { id, name: name.trim(), config }]);
      toast.success(`Saved template "${name.trim()}".`);
    } catch (err) {
      console.error('Error saving template:', err);
      const message = err instanceof Error ? err.message : 'Failed to save template.';
      setTemplateSaveError(message);
      toast.error('Failed to save template.');
    } finally {
      setTemplateSubmitting(false);
    }
  };

  const resetFormState = () => {
    bookStudentsRequestId.current += 1;
    bookPreviewRequestId.current += 1;
    if (!bookRecoveryStore) {
      const fallbackState = fallbackBookRecoveryStore.getState();
      if (
        fallbackState &&
        fallbackState.outcome !== 'ambiguous' &&
        fallbackState.outcome !== 'committed_projection_pending'
      ) {
        fallbackBookRecoveryStore.clear();
      }
    }
    setBookHomeworkSource(null);
    setSelectedBookHandoff(null);
    setLoadingBookPublication(false);
    setBookStudentsLoading(false);
    setBookPreviewLoading(false);
    setBookStudentSearch('');
    setCurrentStep('material');
    setSelectedMaterial(null);
    setMaterialFilter('all');
    setMaterialSearch('');
    setTargetType('class');
    setSelectedClass(null);
    setClassSearch('');
    setSelectedStudents([]);
    setActiveSavedGroup(null);
    setBookExternalSchedule({});
    externalNotificationPlanRef.current = null;
    setStudentsLoaded(false);
    setConfig({
      timerMinutes: null,
      maxAttempts: null,
      feedbackTiming: 'after_completion',
      lateSubmissionAllowed: false,
    });
    setWritingTimerText('');
    setWritingAttemptsText('');
    setStandardConfigValid(true);
    setConfigBlockingReason(null);
    setAntiCheatConfig(createDefaultHomeworkAntiCheatConfig());
    const freshStart = createDefaultStartDate();
    setAvailableFrom(freshStart);
    setDueDate(null);
    setThcsScheduleSummary({ availableFrom: freshStart, dueDate: null });
    setInstructions('');
    setSelectedTags([]);
    setLinkToLesson(false);
    setClassLessonBuckets([]);
    setClassLessonsLoading(false);
    setSelectedLessonOccurrenceId('');
    userEditedLessonRef.current = false;
    lastLessonClassIdRef.current = undefined;
    userEditedDueDateRef.current = false;
    setConfiguredThcsInput(null);
    setThcsConfigValid(false);
    setThcsBlockingReason(null);
    advancingRef.current = false;
    setIsAdvancing(false);
    setShowTemplateSaveModal(false);
    setTemplateSubmitting(false);
    setTemplateSaveError(null);
    setOptionalOpen(false);
    if (optionalScrollTimerRef.current !== null) {
      window.clearTimeout(optionalScrollTimerRef.current);
      optionalScrollTimerRef.current = null;
    }
    setError(null);
  };

  const handleClose = (force = false) => {
    if (!force && (submitting || bookHomeworkSubmitInFlight.current)) return;
    resetFormState();
    onClose();
  };

  const embeddedThcsTarget = useMemo(
    () => getSelectedTarget(),
    [targetType, selectedClass, selectedStudents, students, preselectedTarget],
  );

  const activeBookHomeworkSource = preselectedBookHomework || bookHomeworkSource;
  const notificationClassId = activeBookHomeworkSource
    ? (activeBookHomeworkSource.selectedRecipientIds?.length ? undefined : activeBookHomeworkSource.classId)
    : targetType === 'class' ? selectedClass?.id : undefined;
  const notificationClassStudentIds = useExternalNotificationClassRoster(
    isOpen ? notificationClassId : undefined,
    user?.uid,
  );
  const notificationClass = selectedClass
    ? { ...selectedClass, studentIds: notificationClassStudentIds }
    : null;

  if (!isOpen) return null;

  const filteredMaterials = materials.filter((m) => {
    const matchesSearch = (m.title || '').toLowerCase().includes(materialSearch.toLowerCase());
    const matchesFilter = materialFilter === 'all' || m.type === materialFilter;
    return matchesSearch && matchesFilter;
  });

  const filteredBookStudents = bookStudentSearch.trim()
    ? students.filter((s) =>
        s.name.toLowerCase().includes(bookStudentSearch.trim().toLowerCase()),
      )
    : students;

  const filteredClasses = classSearch.trim()
    ? classes.filter((cls) => cls.name.toLowerCase().includes(classSearch.trim().toLowerCase()))
    : classes;

  const isBookHomeworkFlow = Boolean(activeBookHomeworkSource || effectiveBookHomeworkHandoff);

  // Adaptive stepper — hidden on single-screen preselected Split Desk; shown for Browse / Batch / Book flows
  const adaptiveSteps: HomeworkModalStep[] = (() => {
    if (isBookHomeworkFlow) {
      if (preselectedBookHomework) return [];
      const steps: HomeworkModalStep[] = [];
      if (!bookHomeworkHandoff) {
        steps.push({ id: 'material', label: 'Material', status: 'completed' });
      }
      steps.push({
        id: 'recipients',
        label: 'Recipients',
        status: activeBookHomeworkSource ? 'completed' : 'active',
      });
      steps.push({
        id: 'preview',
        label: 'Preview & Schedule',
        status: activeBookHomeworkSource ? 'active' : 'upcoming',
      });
      return steps;
    }

    const stepDefs: Array<{ id: Step; label: string }> = [];
    if (!hasPreselectedMaterial) {
      stepDefs.push({ id: 'material', label: 'Material' });
    }
    stepDefs.push({ id: 'assign', label: isBatchMode ? 'Configure' : 'Assign' });
    if (isBatchMode) {
      stepDefs.push({ id: 'review', label: 'Review' });
    }

    if (stepDefs.length <= 1) return [];

    const activeIndex = stepDefs.findIndex((s) => s.id === currentStep);
    return stepDefs.map((step, index) => ({
      id: step.id,
      label: step.label,
      status:
        index < activeIndex ? 'completed' : index === activeIndex ? 'active' : 'upcoming',
    }));
  })();

  const handleStepClick = (stepId: string) => {
    if (submitting) return;
    if (isBookHomeworkFlow) {
      if (stepId === 'recipients' && activeBookHomeworkSource) {
        invalidateBookHomeworkPreview();
      } else if (stepId === 'material' && !bookHomeworkHandoff && selectedBookHandoff) {
        invalidateBookHomeworkPreview();
        setSelectedClass(null);
        setSelectedStudents([]);
        setStudents([]);
        setSelectedBookHandoff(null);
      }
      return;
    }
    if (stepId === 'material' || stepId === 'assign' || stepId === 'review') {
      setError(null);
      setCurrentStep(stepId);
    }
  };

  const allBatchAssignmentsForReview = (() => {
    if (!configuredBatchItems || configuredBatchItems.length === 0) return null;
    const currentInput = buildHomeworkInput();
    if (!currentInput) return [...configuredBatchItems];
    const before = configuredBatchItems.slice(0, batchCurrentIndex);
    const after = configuredBatchItems.slice(batchCurrentIndex);
    return [...before, currentInput, ...after];
  })();

  const targetSummaryText =
    targetType === 'class' && selectedClass
      ? selectedClass.name
      : selectedStudents.length > 0
        ? `${selectedStudents.length} student${selectedStudents.length === 1 ? '' : 's'}`
        : null;

  const activeStartForSummary = isEmbeddedThcsFlow
    ? thcsScheduleSummary.availableFrom
    : availableFrom;
  const activeDueForSummary = isEmbeddedThcsFlow ? thcsScheduleSummary.dueDate : dueDate;

  const modalTitle = isBookHomeworkFlow
    ? 'Assign Book Homework'
    : currentStep === 'assign' && selectedMaterial
      ? selectedMaterial.title
      : currentStep === 'review'
        ? allBatchAssignmentsForReview && allBatchAssignmentsForReview.length > 1
          ? `Review ${allBatchAssignmentsForReview.length} Assignments`
          : 'Review Assignment'
        : 'Create Homework Assignment';

  const modalSubtitle = (() => {
    if (isBookHomeworkFlow) return undefined;
    if (currentStep === 'material') {
      return 'Choose a test, reading passage, or published PDF book.';
    }
    if (currentStep === 'assign' && selectedMaterial) {
      const typeLabel = getMaterialTypeBadge(selectedMaterial);
      const trailingParts = [
        selectedMaterial.isPublicLibrary ? 'Public Library' : null,
        selectedMaterial.gradeLevel ? `Grade ${selectedMaterial.gradeLevel}` : null,
        selectedMaterial.readingPassageSet
          ? `${selectedMaterial.readingPassageSet.items.length} ${
              selectedMaterial.readingPassageSet.items.length === 1 ? 'passage' : 'passages'
            }`
          : null,
        formatMaterialItemCount(selectedMaterial),
        batchProgress
          ? `Material ${batchProgress.current} of ${batchProgress.total}`
          : 'Assign homework',
        skipTargetSelection && targetSummaryText ? `For ${targetSummaryText}` : null,
      ].filter(Boolean);
      return (
        <>
          <span className="hw-sd-meta-dot" aria-hidden="true" />
          <span className="hw-sd-meta-type">{typeLabel}</span>
          {trailingParts.map((part, index) => (
            <span key={`${part}-${index}`}>· {part}</span>
          ))}
        </>
      );
    }
    if (currentStep === 'review' && targetSummaryText) {
      return `For ${targetSummaryText}`;
    }
    return undefined;
  })();

  const headerBadges =
    isBookHomeworkFlow && preselectedBookHomework ? (
      <span className="hw-badge hw-badge--accent">PDF Book</span>
    ) : null;

  const canGoBack =
    currentStep === 'review' || (currentStep === 'assign' && !hasPreselectedMaterial);

  const footerSummary = (() => {
    if (currentStep === 'material') return null;
    if (currentStep === 'review' && allBatchAssignmentsForReview && allBatchAssignmentsForReview.length > 1) {
      return [
        `${allBatchAssignmentsForReview.length} assignments`,
        targetSummaryText,
      ]
        .filter(Boolean)
        .join(' · ');
    }
    const dueText = activeDueForSummary
      ? activeDueForSummary.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
      : null;
    const durationText =
      activeStartForSummary && activeDueForSummary
        ? formatScheduleDuration(activeStartForSummary, activeDueForSummary)
        : null;
    const windowText = dueText
      ? `Due ${dueText}${durationText ? ` (${durationText})` : ''}`
      : null;
    return [targetSummaryText, windowText].filter(Boolean).join(' · ') || null;
  })();

  const submitLabel =
    allBatchAssignmentsForReview && allBatchAssignmentsForReview.length > 1
      ? `Create ${allBatchAssignmentsForReview.length} Assignments`
      : 'Create Homework';

  const assignStepPrimaryLabel = isBatchMode ? nextButtonLabel : 'Assign Homework';

  const readinessHint = (() => {
    if (currentStep === 'material' && !selectedMaterial) return 'Select a material to continue.';
    if (currentStep === 'assign') {
      if (!skipTargetSelection && !isTargetValid()) {
        return 'Select a class or at least one student.';
      }
      if (isEmbeddedThcsFlow) {
        return thcsConfigValid
          ? null
          : thcsBlockingReason || 'Choose a due date to assign.';
      }
      return isConfigValid()
        ? null
        : scheduleBlockingError || numericConfigError || 'Choose a due date to assign.';
    }
    if (currentStep === 'review' && submitting) return 'Creating homework assignments...';
    return null;
  })();

  const bookReadinessHint = !selectedClass
    ? 'Select a class to view students.'
    : selectedStudents.length === 0
      ? 'Select at least one student to load the preview.'
      : null;

  const footer = activeBookHomeworkSource ? (
    <>
      <div className="hw-modal-footer-meta">
        {effectiveBookHomeworkHandoff ? (
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={() => invalidateBookHomeworkPreview()}
            disabled={submitting || bookPreviewFooterState.targetRefreshing}
          >
            ← Recipients
          </button>
        ) : (
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={() => bookPreviewActionsRef.current?.cancel()}
            disabled={submitting}
          >
            Cancel preview
          </button>
        )}
      </div>
      <div className="hw-modal-footer-actions">
        {effectiveBookHomeworkHandoff ? (
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={() => bookPreviewActionsRef.current?.cancel()}
            disabled={submitting}
          >
            Cancel preview
          </button>
        ) : null}
        <button
          type="button"
          className="hw-btn hw-btn--primary"
          onClick={() => bookPreviewActionsRef.current?.confirm()}
          disabled={
            submitting ||
            bookPreviewFooterState.targetRefreshing ||
            !bookPreviewFooterState.canConfirm
          }
        >
          {submitting ? 'Confirming...' : 'Confirm preview for assignment handoff'}
        </button>
      </div>
    </>
  ) : effectiveBookHomeworkHandoff ? (
    <>
      <div className="hw-modal-footer-meta">
        {!bookHomeworkHandoff && selectedBookHandoff ? (
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={() => {
              invalidateBookHomeworkPreview();
              setSelectedClass(null);
              setSelectedStudents([]);
              setStudents([]);
              setSelectedBookHandoff(null);
            }}
            disabled={bookPreviewLoading || submitting}
          >
            ← Back to materials
          </button>
        ) : (
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={() => handleClose()}
            disabled={submitting}
          >
            Cancel
          </button>
        )}
        {selectedClass ? (
          <span className="hw-footer-summary">
            {selectedClass.name} · {selectedStudents.length}/30 selected
          </span>
        ) : null}
        {bookReadinessHint ? (
          <span role="status" className="hw-footer-summary hw-footer-summary--hint">
            {bookReadinessHint}
          </span>
        ) : null}
      </div>
      <div className="hw-modal-footer-actions">
        {!bookHomeworkHandoff && selectedBookHandoff ? (
          <button
            type="button"
            className="hw-btn hw-btn--ghost"
            onClick={() => handleClose()}
            disabled={submitting}
          >
            Cancel
          </button>
        ) : null}
        <button
          type="button"
          className="hw-btn hw-btn--primary"
          onClick={() => void handleBookHomeworkPreviewLoad()}
          disabled={bookPreviewLoading || bookStudentsLoading || selectedStudents.length === 0}
        >
          {bookPreviewLoading ? 'Loading preview...' : 'Load Preview →'}
        </button>
      </div>
    </>
  ) : (
    <>
      <div className="hw-modal-footer-meta">
        {readinessHint ? (
          <span role="status" className="hw-footer-summary hw-footer-summary--hint">
            {readinessHint}
          </span>
        ) : footerSummary ? (
          <span className="hw-footer-summary">{footerSummary}</span>
        ) : null}
      </div>

      <div className="hw-modal-footer-actions">
        {currentStep === 'assign' && skipTargetSelection && onPreviousMaterial ? (
          <button
            type="button"
            className="hw-btn hw-btn--ghost"
            onClick={onPreviousMaterial}
            disabled={submitting}
          >
            ← Previous material
          </button>
        ) : canGoBack ? (
          <button
            type="button"
            className="hw-btn hw-btn--ghost"
            onClick={handleBack}
            disabled={submitting}
          >
            ← Back
          </button>
        ) : null}

        <button
          type="button"
          className="hw-btn hw-btn--ghost"
          onClick={() => handleClose()}
          disabled={submitting}
        >
          Cancel
        </button>

        {currentStep !== 'review' ? (
          <button
            className="hw-btn hw-btn--primary"
            type={currentStep === 'assign' && isEmbeddedThcsFlow ? 'submit' : 'button'}
            form={currentStep === 'assign' && isEmbeddedThcsFlow ? 'thcs-homework-config' : undefined}
            onClick={
              currentStep === 'assign' && isEmbeddedThcsFlow ? undefined : () => void handleNext()
            }
            disabled={
              loadingBookPublication ||
              submitting ||
              isAdvancing ||
              (currentStep === 'material' && !selectedMaterial) ||
              (currentStep === 'assign' &&
                ((!skipTargetSelection && (classesLoading || !isTargetValid())) ||
                  (isEmbeddedThcsFlow ? !thcsConfigValid : !isConfigValid())))
            }
          >
            {loadingBookPublication
              ? 'Checking book...'
              : submitting
                ? 'Assigning...'
                : currentStep === 'assign'
                  ? assignStepPrimaryLabel
                  : 'Next →'}
          </button>
        ) : (
          <button
            type="button"
            className="hw-btn hw-btn--primary"
            onClick={() => void handleSubmit()}
            disabled={submitting}
          >
            {submitting ? 'Creating...' : submitLabel}
          </button>
        )}
      </div>
    </>
  );

  const banner = (
    <>
      {error ? (
        <div role="alert" className="hw-banner hw-banner--error hw-banner--flush">
          {error}
        </div>
      ) : null}
      {bookHomeworkRetryAvailable && activeBookHomeworkRecovery ? (
        <div role="status" className="hw-banner hw-banner--warning hw-banner--flush">
          <span>{activeBookHomeworkRecovery.notice}</span>
          <button
            type="button"
            className="hw-btn hw-btn--secondary hw-btn--sm"
            onClick={handleExactBookHomeworkRetry}
            disabled={submitting}
          >
            {activeBookHomeworkRecovery.outcome === 'committed_projection_pending'
              ? 'Retry delivery synchronization'
              : 'Retry exact assignment'}
          </button>
        </div>
      ) : null}
    </>
  );

  const reviewFeedbackLabel = (() => {
    if (isEmbeddedThcsFlow && configuredThcsInput?.thcsConfig?.feedbackTiming === 'manual') {
      return 'Manual release by teacher';
    }
    if (config.feedbackTiming === 'immediate') return 'After each question';
    if (config.feedbackTiming === 'after_completion') return 'After completion';
    if (config.feedbackTiming === 'after_deadline') return 'After deadline';
    return 'Score only';
  })();

  const reviewTimerLabel = (() => {
    if (isEmbeddedThcsFlow && configuredThcsInput?.thcsConfig?.timerModeOverride === 'none') {
      return 'No timer';
    }
    return config.timerMinutes ? `${config.timerMinutes} minutes` : 'No limit';
  })();

  const optionalSettingsSummary = (() => {
    const parts = [
      config.timerMinutes ? `${config.timerMinutes}m limit` : 'No timer',
      config.maxAttempts ? `${config.maxAttempts} att.` : 'Unlimited attempts',
      config.lateSubmissionAllowed ? 'Late allowed' : 'Hard deadline',
      `Anti-cheat: ${summarizeAntiCheatConfig(antiCheatConfig).toLowerCase()}`,
      instructions.trim() ? 'Note added' : null,
      selectedTags.length > 0
        ? `${selectedTags.length} tag${selectedTags.length === 1 ? '' : 's'}`
        : null,
    ].filter(Boolean);
    return parts.join(' · ');
  })();

  const selectedLessonDisplayLabel =
    targetType === 'class'
      ? selectedLessonBucket
        ? formatLessonBucketOptionLabel(selectedLessonBucket)
        : linkToLesson && lessonContextLabel
          ? lessonContextLabel
          : null
      : null;

  const lessonLinkPill =
    targetType === 'class' && activeLessonClassId && classLessonBuckets.length > 0 ? (
      <div
        data-testid="hw-class-lesson-picker"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.32rem',
          marginBottom: '0.65rem',
        }}
      >
        <label
          htmlFor={classLessonSelectId}
          className="hw-label"
          style={{ marginBottom: 0, fontSize: '0.78rem' }}
        >
          Link to class lesson
        </label>
        <select
          id={classLessonSelectId}
          className="hw-sd-line-select"
          aria-label="Link to class lesson"
          value={selectedLessonOccurrenceId}
          disabled={submitting || classLessonsLoading}
          onChange={(event) => handleClassLessonChange(event.target.value)}
        >
          <option value="">General / Not tied to a lesson</option>
          {classLessonBuckets.map((bucket) => {
            const baseLabel = formatLessonBucketOptionLabel(bucket);
            const suffix = bucket.isCurrent ? ' (Current)' : '';
            return (
              <option key={bucket.occurrenceId} value={bucket.occurrenceId}>
                {baseLabel}{suffix}
              </option>
            );
          })}
        </select>
      </div>
    ) : targetType === 'class' && linkToLesson && normalizedInitialTags.length > 0 ? (
      <div
        data-testid="hw-lesson-context-pill"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.45rem',
          alignSelf: 'flex-start',
          padding: '0.28rem 0.45rem 0.28rem 0.72rem',
          borderRadius: '999px',
          background: '#e7f0e4',
          borderWidth: '1px',
          borderStyle: 'solid',
          borderColor: 'rgba(63, 106, 88, 0.22)',
          color: '#2d4f41',
          fontSize: '0.76rem',
          fontWeight: 600,
          lineHeight: 1.25,
        }}
      >
        <span>Linked to {lessonContextLabel || 'selected lesson'}</span>
        <button
          type="button"
          aria-label="Unlink from lesson"
          title="Unlink from lesson (save as general homework)"
          onClick={() => {
            userEditedLessonRef.current = true;
            setSelectedLessonOccurrenceId('');
            setLinkToLesson(false);
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '20px',
            height: '20px',
            padding: 0,
            border: 0,
            borderRadius: '999px',
            background: 'rgba(63, 106, 88, 0.14)',
            color: '#2d4f41',
            fontSize: '0.85rem',
            lineHeight: 1,
            cursor: 'pointer',
          }}
        >
          ×
        </button>
      </div>
    ) : null;

  const audienceRosterContent = (
    <div className="hw-sd-roster-col">
      <div className="hw-sd-radio-row" role="radiogroup" aria-label="Assignment target type">
        <label className={`hw-sd-radio${targetType === 'class' ? ' is-on' : ''}`}>
          <input
            type="radio"
            name="hw-target-type"
            checked={targetType === 'class'}
            onChange={() => {
              setTargetType('class');
              setActiveSavedGroup(null);
            }}
          />
          <span>Class</span>
        </label>
        <label className={`hw-sd-radio${targetType === 'students' ? ' is-on' : ''}`}>
          <input
            type="radio"
            name="hw-target-type"
            checked={targetType === 'students'}
            onChange={() => setTargetType('students')}
          />
          <span>
            Students
            {selectedStudents.length > 0 ? (
              <>
                {' '}
                <span className="hw-sd-tab-count">{selectedStudents.length}</span>
              </>
            ) : null}
          </span>
        </label>
      </div>

      {targetType === 'class' ? (
        classesLoading ? (
          <p className="hw-sd-roster-empty">Loading classes...</p>
        ) : classesError ? (
          <div role="alert" className="hw-banner hw-banner--error">
            <span>{classesError}</span>
            <button
              type="button"
              className="hw-btn hw-btn--secondary hw-btn--sm"
              onClick={() => void loadClasses()}
            >
              Retry
            </button>
          </div>
        ) : classes.length === 0 ? (
          <p className="hw-sd-roster-empty">
            No classes found. Create a class or switch to Students.
          </p>
        ) : (
          <>
            {classes.length > 6 ? (
              <div className="hw-sd-search-line">
                <svg
                  className="hw-sd-search-icon"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
                <label htmlFor={classSearchId} className="hw-sr-only">
                  Filter classes
                </label>
                <input
                  id={classSearchId}
                  type="search"
                  className="hw-sd-search-input"
                  placeholder="Filter classes..."
                  value={classSearch}
                  onChange={(e) => setClassSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                    }
                  }}
                />
              </div>
            ) : null}
            <div className="hw-sd-roster" role="radiogroup" aria-label="Classes">
              {filteredClasses.length === 0 ? (
                <p className="hw-sd-roster-empty">No classes matching &ldquo;{classSearch.trim()}&rdquo;.</p>
              ) : (
                filteredClasses.map((cls) => {
                  const isSelected = selectedClass?.id === cls.id;
                  return (
                    <label
                      key={cls.id}
                      className={`hw-sd-row${isSelected ? ' is-checked' : ''}`}
                    >
                      <input
                        type="radio"
                        name="hw-selected-class"
                        checked={isSelected}
                        onChange={() => setSelectedClass(cls)}
                      />
                      <span className="hw-sd-row__name">{cls.name}</span>
                      <span className="hw-sd-row__meta">
                        {cls.studentCount ?? 0}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </>
        )
      ) : (
        <StudentGroupSelector
          inline
          autoFocusSearch
          teacherId={user?.uid || ''}
          availableStudents={students}
          selectedStudentIds={selectedStudents}
          onSelectionChange={setSelectedStudents}
          onActiveGroupChange={(group) =>
            setActiveSavedGroup(
              group
                ? { id: group.id, name: group.name, persistedStudentIds: group.studentIds }
                : null,
            )
          }
          studentsLoading={studentsLoading}
        />
      )}
    </div>
  );

  const assignReadinessSteps =
    !isBookHomeworkFlow && !isBatchMode
      ? [
          {
            id: 'material',
            label: 'Material',
            done: Boolean(selectedMaterial),
            clickable: currentStep === 'assign' && !hasPreselectedMaterial,
            onClick: () => handleStepClick('material'),
          },
          { id: 'audience', label: 'Audience', done: skipTargetSelection || isTargetValid() },
          {
            id: 'due',
            label: 'Due date',
            done: Boolean(isEmbeddedThcsFlow ? thcsScheduleSummary.dueDate : dueDate),
          },
        ]
      : undefined;

  return (
    <>
      <HomeworkModalShell
        isOpen={isOpen}
        onClose={() => handleClose()}
        disabledClose={submitting || bookHomeworkSubmitInFlight.current}
        closeOnBackdropClick={currentStep === 'material' && !isBookHomeworkFlow && !batchProgress}
        title={modalTitle}
        subtitle={modalSubtitle}
        headerBadges={headerBadges}
        size="lg"
        flushBody={!isBookHomeworkFlow && currentStep === 'assign'}
        overlayClassName="homework-create-modal-overlay"
        modalClassName="homework-create-modal"
        steps={assignReadinessSteps ? undefined : adaptiveSteps}
        onStepClick={handleStepClick}
        readinessSteps={assignReadinessSteps}
        banner={banner}
        footer={footer}
      >
        {activeBookHomeworkSource ? (
          <>
            <BookHomeworkPreviewPanel
              source={activeBookHomeworkSource}
              renderScheduleEditor={renderBookScheduleEditor}
              onConfirm={handleBookHomeworkConfirm}
              onCancel={handleBookHomeworkCancel}
              onBack={effectiveBookHomeworkHandoff ? () => invalidateBookHomeworkPreview() : undefined}
              onForkBeforeAssign={onBookHomeworkForkBeforeAssign}
              onAction={trackAction}
              hideActions
              actionsRef={bookPreviewActionsRef}
              onFooterStateChange={setBookPreviewFooterState}
              onScheduleChange={setBookExternalSchedule}
              loadTargetPreview={
                effectiveBookHomeworkHandoff && selectedClass
                  ? (target) =>
                      loadBookHomeworkPreviewSource({
                        bookId: effectiveBookHomeworkHandoff.bookId,
                        target,
                        classId: selectedClass.id,
                        selectedRecipientIds: selectedStudents,
                        title: effectiveBookHomeworkHandoff.bookTitle,
                      })
                  : undefined
              }
            />
            <ExternalNotificationPlanPanel
              teacherId={user?.uid || ''}
              audience={buildNotificationAudience({
                targetType:
                  activeBookHomeworkSource.classId &&
                  (!activeBookHomeworkSource.selectedRecipientIds ||
                    activeBookHomeworkSource.selectedRecipientIds.length === 0)
                    ? 'class'
                    : 'students',
                selectedClass: activeBookHomeworkSource.classId
                  ? {
                      id: activeBookHomeworkSource.classId,
                      name: selectedClass?.name || activeBookHomeworkSource.classId,
                      studentIds: notificationClassStudentIds,
                    }
                  : selectedClass,
                selectedStudents:
                  activeBookHomeworkSource.selectedRecipientIds ?? selectedStudents,
              })}
              homeworkFlow="book"
              homeworkTitle={
                activeBookHomeworkSource.bookTitle ||
                effectiveBookHomeworkHandoff?.bookTitle ||
                'Book Homework'
              }
              finalDueAt={bookExternalSchedule.finalDueAt}
              scheduledAvailableFrom={
                bookExternalSchedule.availableFrom
                  ? Date.parse(bookExternalSchedule.availableFrom) || undefined
                  : undefined
              }
              onPlanChange={(nextPlan) => {
                externalNotificationPlanRef.current = nextPlan;
              }}
            />
          </>
        ) : effectiveBookHomeworkHandoff ? (
          <div className="hw-step-content">
            <div className="hw-context-strip">
              <div className="hw-context-strip-main">
                <h3 className="hw-context-strip-title">{effectiveBookHomeworkHandoff.bookTitle}</h3>
                <div className="hw-context-strip-meta">
                  <span className="hw-badge hw-badge--accent">PDF Book</span>
                  <span>Unit: {effectiveBookHomeworkHandoff.unitKey}</span>
                </div>
              </div>
            </div>

            {!bookHomeworkHandoff &&
            selectedBookHandoff &&
            selectedBookHandoff.availableUnitKeys.length > 1 ? (
              <div className="hw-field">
                <label className="hw-label" htmlFor="book-homework-unit">
                  Published unit
                </label>
                <select
                  id="book-homework-unit"
                  aria-label="Published unit"
                  className="hw-select"
                  value={selectedBookHandoff.unitKey}
                  onChange={(event) => {
                    invalidateBookHomeworkPreview();
                    const nextUnitKey = event.currentTarget.value;
                    setSelectedBookHandoff((current) =>
                      current ? { ...current, unitKey: nextUnitKey } : null,
                    );
                  }}
                >
                  {selectedBookHandoff.availableUnitKeys.map((unitKey) => (
                    <option key={unitKey} value={unitKey}>
                      {unitKey}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="hw-field">
              <label className="hw-label" htmlFor="book-homework-class">
                Class <span className="hw-required" aria-hidden="true">*</span>
              </label>
              <select
                id="book-homework-class"
                aria-label="Book Homework class"
                className="hw-select"
                value={selectedClass?.id || ''}
                onChange={(event) => void handleBookClassChange(event.target.value)}
                disabled={classesLoading}
              >
                <option value="">{classesLoading ? 'Loading classes...' : 'Select a class'}</option>
                {classes.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </div>

            {selectedClass ? (
              <fieldset className="hw-fieldset">
                <legend>
                  Students (up to 30 per Book assignment — {selectedStudents.length} selected)
                </legend>
                {students.length > 0 && !bookStudentsLoading ? (
                  <div className="hw-book-roster-header">
                    <div className="hw-material-search">
                      <label htmlFor={bookStudentSearchId} className="hw-sr-only">
                        Search class students
                      </label>
                      <input
                        id={bookStudentSearchId}
                        type="search"
                        className="hw-input"
                        placeholder="Filter students..."
                        value={bookStudentSearch}
                        onChange={(e) => setBookStudentSearch(e.target.value)}
                      />
                    </div>
                    <div className="hw-book-roster-actions">
                      <button
                        type="button"
                        className="hw-btn hw-btn--ghost hw-btn--sm"
                        onClick={() => {
                          invalidateBookHomeworkPreview();
                          setSelectedStudents(filteredBookStudents.slice(0, 30).map((s) => s.id));
                        }}
                      >
                        Select {Math.min(30, filteredBookStudents.length)}
                      </button>
                      {selectedStudents.length > 0 ? (
                        <button
                          type="button"
                          className="hw-btn hw-btn--ghost hw-btn--sm"
                          onClick={() => {
                            invalidateBookHomeworkPreview();
                            setSelectedStudents([]);
                          }}
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {bookStudentsLoading ? (
                  <div className="hw-empty-state">Loading students...</div>
                ) : filteredBookStudents.length === 0 ? (
                  <div className="hw-empty-state">No active students found.</div>
                ) : (
                  <div className="hw-book-roster">
                    {filteredBookStudents.map((student) => {
                      const checked = selectedStudents.includes(student.id);
                      const limitReached = selectedStudents.length >= 30 && !checked;
                      return (
                        <label key={student.id} className="hw-checkbox-row">
                          <input
                            type="checkbox"
                            aria-label={student.name}
                            checked={checked}
                            disabled={limitReached}
                            onChange={() => handleBookStudentToggle(student.id, checked)}
                          />
                          <span className="hw-checkbox-title">{student.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </fieldset>
            ) : null}
          </div>
        ) : (
          <>
            {/* Step 1: Material Selection (Browse mode only) */}
            {currentStep === 'material' ? (
              <div className="hw-step-content">
                <h3 className="hw-sr-only">Select Material</h3>

                <div className="hw-material-toolbar">
                  <div className="hw-material-search hw-sd-search-line">
                    <svg
                      className="hw-sd-search-icon"
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      aria-hidden="true"
                    >
                      <circle cx="11" cy="11" r="7" />
                      <path d="m21 21-4.3-4.3" />
                    </svg>
                    <label htmlFor={materialSearchId} className="hw-sr-only">
                      Search materials
                    </label>
                    <input
                      ref={materialSearchRef}
                      id={materialSearchId}
                      type="search"
                      className="hw-sd-search-input"
                      placeholder="Search materials by title..."
                      value={materialSearch}
                      onChange={(e) => setMaterialSearch(e.target.value)}
                    />
                  </div>
                  <div className="hw-filter-group" role="group" aria-label="Filter materials">
                    <button
                      type="button"
                      aria-pressed={materialFilter === 'all'}
                      className={`hw-filter-link${materialFilter === 'all' ? ' is-active' : ''}`}
                      onClick={() => setMaterialFilter('all')}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      aria-pressed={materialFilter === 'test'}
                      className={`hw-filter-link${materialFilter === 'test' ? ' is-active' : ''}`}
                      onClick={() => setMaterialFilter('test')}
                    >
                      Tests
                    </button>
                    <button
                      type="button"
                      aria-pressed={materialFilter === 'thcs-test'}
                      className={`hw-filter-link${materialFilter === 'thcs-test' ? ' is-active' : ''}`}
                      onClick={() => setMaterialFilter('thcs-test')}
                    >
                      THCS-THPT
                    </button>
                    {showBooksPicker ? (
                      <button
                        type="button"
                        aria-pressed={materialFilter === 'book'}
                        className={`hw-filter-link${materialFilter === 'book' ? ' is-active' : ''}`}
                        onClick={() => setMaterialFilter('book')}
                      >
                        Books
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="hw-selectable-list">
                  {loading ? (
                    <div className="hw-empty-state">Loading materials...</div>
                  ) : filteredMaterials.length === 0 ? (
                    <div className="hw-empty-state">No materials found.</div>
                  ) : (
                    filteredMaterials.map((material) => {
                      const isSelected = selectedMaterial?.id === material.id;
                      const metaParts = [
                        getMaterialTypeBadge(material),
                        material.isPublicLibrary ? 'Public Library' : null,
                        material.type === 'thcs-test' && material.gradeLevel
                          ? `Grade ${material.gradeLevel}`
                          : null,
                        formatMaterialItemCount(material),
                      ].filter(Boolean);

                      return (
                        <button
                          key={material.id}
                          type="button"
                          className={`hw-selectable-row${isSelected ? ' is-selected' : ''}`}
                          aria-pressed={isSelected}
                          title={material.title}
                          onClick={() => setSelectedMaterial(material)}
                          onDoubleClick={() => {
                            setSelectedMaterial(material);
                            void advanceFromMaterial(material);
                          }}
                        >
                          <span className="hw-selectable-info">
                            <span className="hw-selectable-title">{material.title}</span>
                            <span className="hw-selectable-meta">{metaParts.join(' · ')}</span>
                          </span>
                          {isSelected ? (
                            <span className="hw-selected-check" aria-hidden="true">
                              ✓
                            </span>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : null}

            {/* Split Desk Assign Step — In-shell THCS (stays mounted across assign/review to preserve state) */}
            {isEmbeddedThcsFlow && selectedMaterial && currentStep !== 'material' ? (
              <div
                ref={assignStepRef}
                tabIndex={-1}
                className="hw-step-content"
                hidden={currentStep !== 'assign'}
              >
                {lessonLinkPill ? (
                  <div style={{ padding: '0.75rem 1.35rem 0' }}>{lessonLinkPill}</div>
                ) : null}
                <THCSHomeworkAssignDialog
                  isOpen
                  embedded
                  audienceSlot={!skipTargetSelection ? audienceRosterContent : undefined}
                  onClose={() => handleClose()}
                  testId={selectedMaterial.id}
                  testTitle={selectedMaterial.title}
                  testMetadata={{
                    duration: selectedMaterial.duration,
                    gradeLevel: selectedMaterial.gradeLevel,
                    timerMode: selectedMaterial.timerMode,
                  }}
                  versionKey={selectedMaterial.versionKey ?? preselectedContentRef?.version}
                  contentRef={preselectedContentRef}
                  preselectedTarget={embeddedThcsTarget || undefined}
                  skipTargetSelection
                  initialSchedule={
                    initialDraft || defaultDueDateFromProp || dueDate
                      ? {
                          availableFrom: initialDraft?.availableFrom ?? availableFrom,
                          dueDate: dueDate ?? initialDraft?.dueDate ?? defaultDueDateFromProp,
                        }
                      : undefined
                  }
                  initialDraft={
                    initialDraft
                      ? {
                          availableFrom: initialDraft.availableFrom,
                          dueDate: initialDraft.dueDate,
                          instructions: initialDraft.instructions,
                          antiCheatConfig: initialDraft.antiCheatConfig,
                          thcsConfig: initialDraft.thcsConfig,
                        }
                      : undefined
                  }
                  onValidityChange={(valid, reason) => {
                    setThcsConfigValid(valid);
                    setThcsBlockingReason(reason ?? null);
                  }}
                  onScheduleSummaryChange={setThcsScheduleSummary}
                  onConfigureNext={handleThcsConfigure}
                />
                <ExternalNotificationPlanPanel
                  teacherId={user?.uid || ''}
                  audience={buildNotificationAudience({
                    targetType,
                    selectedClass: notificationClass,
                    selectedStudents,
                    activeSavedGroup,
                  })}
                  homeworkFlow="thcs"
                  homeworkTitle={selectedMaterial.title}
                  initialPlan={initialDraft?.externalNotificationPlan}
                  dueAt={thcsScheduleSummary.dueDate?.getTime() ?? null}
                  scheduledAvailableFrom={thcsScheduleSummary.availableFrom?.getTime()}
                  onPlanChange={(nextPlan) => {
                    externalNotificationPlanRef.current = nextPlan;
                  }}
                />
              </div>
            ) : null}

            {/* Split Desk Assign Step — Standard, Reading Passage, Passage Set, Writing */}
            {currentStep === 'assign' && !isEmbeddedThcsFlow ? (
              <div ref={assignStepRef} tabIndex={-1}>
                {!skipTargetSelection ? (
                  <div className="hw-split-desk">
                    <section className="hw-split-desk__left" aria-label="Assign to">
                      {audienceRosterContent}
                    </section>
                    <section className="hw-split-desk__right" aria-label="Schedule">
                      {lessonLinkPill}
                      <ScheduleRangeCalendar
                        startDate={availableFrom}
                        dueDate={dueDate}
                        onStartDateChange={setAvailableFrom}
                        onDueDateChange={handleDueDateChange}
                        minDate={scheduleValidation.minDate}
                        disabled={submitting}
                        error={scheduleActiveError}
                        layout="stacked"
                      />
                    </section>
                  </div>
                ) : (
                  <div className="hw-split-desk-locked">
                    {lessonLinkPill}
                    <ScheduleRangeCalendar
                      startDate={availableFrom}
                      dueDate={dueDate}
                      onStartDateChange={setAvailableFrom}
                      onDueDateChange={handleDueDateChange}
                      minDate={scheduleValidation.minDate}
                      disabled={submitting}
                      error={scheduleActiveError}
                      layout="side-by-side"
                    />
                  </div>
                )}

                <ExternalNotificationPlanPanel
                  teacherId={user?.uid || ''}
                  audience={buildNotificationAudience({
                    targetType,
                    selectedClass: notificationClass,
                    selectedStudents,
                    activeSavedGroup,
                  })}
                  homeworkFlow="standard"
                  homeworkTitle={selectedMaterial?.title || 'Homework'}
                  initialPlan={externalNotificationPlanRef.current ?? initialDraft?.externalNotificationPlan}
                  dueAt={dueDate?.getTime() ?? null}
                  scheduledAvailableFrom={availableFrom?.getTime()}
                  onPlanChange={(nextPlan) => {
                    externalNotificationPlanRef.current = nextPlan;
                  }}
                />

                {/* Single Full-Width Optional Settings Disclosure */}
                <details
                  className="hw-sd-opt"
                  open={optionalOpen}
                  onToggle={(event) => {
                    const detailsEl = event.currentTarget;
                    const nextOpen = detailsEl.open;
                    setOptionalOpen(nextOpen);
                    if (optionalScrollTimerRef.current !== null) {
                      window.clearTimeout(optionalScrollTimerRef.current);
                      optionalScrollTimerRef.current = null;
                    }
                    if (nextOpen) {
                      const prefersReducedMotion =
                        typeof window.matchMedia === 'function' &&
                        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                      const scrollSummary = () => {
                        optionalScrollTimerRef.current = null;
                        if (detailsEl.isConnected && detailsEl.open) {
                          detailsEl.querySelector('summary')?.scrollIntoView({
                            behavior: prefersReducedMotion ? 'auto' : 'smooth',
                            block: 'start',
                          });
                        }
                      };
                      if (prefersReducedMotion) {
                        scrollSummary();
                      } else {
                        optionalScrollTimerRef.current = window.setTimeout(scrollSummary, 230);
                      }
                    }
                  }}
                >
                  <summary>
                    <span className="hw-sd-opt__dot" aria-hidden="true" />
                    <span className="hw-sd-opt__title">Optional settings</span>
                    <span className="hw-sd-opt__preview">{optionalSettingsSummary}</span>
                  </summary>
                  <div className="hw-sd-opt__body">
                    <div className="hw-sd-opt__group">
                      <h4 className="hw-sd-opt__group-title">
                        {isWritingMaterial ? 'Writing Policy' : 'Assessment Policy'}
                      </h4>

                      {isWritingMaterial ? (
                        <>
                          <div className="hw-field-grid">
                            <div className="hw-field">
                              <label htmlFor={writingAttemptsId} className="hw-label">
                                Re-attempts
                              </label>
                              <select
                                id={writingAttemptsId}
                                className="hw-sd-line-select"
                                value={writingAttemptsText}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  setWritingAttemptsText(v);
                                  const parsed = parsePositiveIntegerDraft(v, {
                                    label: 'Re-attempts',
                                    min: 1,
                                    max: 3,
                                  });
                                  if (!parsed.error) setConfig({ ...config, maxAttempts: parsed.value });
                                }}
                                aria-invalid={Boolean(writingAttemptsResult.error)}
                                aria-describedby={
                                  writingAttemptsResult.error
                                    ? `${writingAttemptsId}-error`
                                    : undefined
                                }
                              >
                                <option value="1">1 attempt only</option>
                                <option value="2">2 attempts</option>
                                <option value="3">3 attempts</option>
                                <option value="">Unlimited</option>
                              </select>
                              {writingAttemptsResult.error ? (
                                <p
                                  id={`${writingAttemptsId}-error`}
                                  role="alert"
                                  className="hw-field-error"
                                >
                                  {writingAttemptsResult.error}
                                </p>
                              ) : null}
                            </div>

                            <div className="hw-field">
                              <label htmlFor={writingTimerId} className="hw-label">
                                Time Limit (minutes)
                              </label>
                              <input
                                id={writingTimerId}
                                type="number"
                                step="1"
                                className="hw-sd-line-input"
                                value={writingTimerText}
                                onChange={(e) => {
                                  const v = e.target.value.trim();
                                  setWritingTimerText(v);
                                  const parsed = parsePositiveIntegerDraft(v, {
                                    label: 'Time limit',
                                  });
                                  if (!parsed.error)
                                    setConfig({ ...config, timerMinutes: parsed.value });
                                }}
                                placeholder="No limit (rec. 60)"
                                min="1"
                                aria-invalid={Boolean(writingTimerResult.error)}
                                aria-describedby={
                                  writingTimerResult.error ? `${writingTimerId}-error` : undefined
                                }
                              />
                              {writingTimerResult.error ? (
                                <p
                                  id={`${writingTimerId}-error`}
                                  role="alert"
                                  className="hw-field-error"
                                >
                                  {writingTimerResult.error}
                                </p>
                              ) : null}
                            </div>
                          </div>

                          <fieldset className="hw-fieldset">
                            <legend>Late Submission Policy</legend>
                            <div className="hw-sd-radio-grid">
                              <label
                                className={`hw-sd-row${config.lateSubmissionAllowed ? ' is-checked' : ''}`}
                              >
                                <input
                                  type="radio"
                                  name="latePolicy"
                                  checked={config.lateSubmissionAllowed}
                                  onChange={() =>
                                    setConfig({ ...config, lateSubmissionAllowed: true })
                                  }
                                />
                                <span className="hw-sd-row__name">Allow late — mark as late</span>
                              </label>
                              <label
                                className={`hw-sd-row${!config.lateSubmissionAllowed ? ' is-checked' : ''}`}
                              >
                                <input
                                  type="radio"
                                  name="latePolicy"
                                  checked={!config.lateSubmissionAllowed}
                                  onChange={() =>
                                    setConfig({ ...config, lateSubmissionAllowed: false })
                                  }
                                />
                                <span className="hw-sd-row__name">Hard deadline — block after due</span>
                              </label>
                            </div>
                          </fieldset>
                        </>
                      ) : (
                        <HomeworkConfigPanel
                          frameless
                          config={config}
                          onChange={setConfig}
                          materialDefaults={selectedMaterial?.soloConfig}
                          templates={savedTemplates}
                          onApplyTemplate={handleApplyTemplate}
                          onSaveAsTemplate={handleSaveAsTemplate}
                          onValidityChange={(valid, reason) => {
                            setStandardConfigValid(valid);
                            setConfigBlockingReason(reason ?? null);
                          }}
                        />
                      )}
                    </div>

                    <div className="hw-sd-opt__group">
                      <h4 className="hw-sd-opt__group-title">Integrity Mode</h4>
                      <IntegrityModeSelector
                        value={integrityMode}
                        onChange={setIntegrityMode}
                      />
                    </div>

                    {!homeworkServerAuthorityEnabled() ? (
                      <div className="hw-sd-opt__group">
                        <h4 className="hw-sd-opt__group-title">Integrity &amp; Anti-Cheat</h4>
                        <AntiCheatConfigSection
                          embedded
                          config={antiCheatConfig}
                          onChange={setAntiCheatConfig}
                        />
                      </div>
                    ) : null}

                    <div className="hw-sd-opt__group">
                      <h4 className="hw-sd-opt__group-title">
                        {availableTags.length > 0 ? 'Instructions & Tags' : 'Instructions'}
                      </h4>
                      <div className="hw-field">
                        <label htmlFor={instructionsId} className="hw-label">
                          Instructions (optional)
                        </label>
                        <textarea
                          id={instructionsId}
                          className="hw-sd-line-textarea"
                          placeholder="Add instructions for students..."
                          value={instructions}
                          onChange={(e) => setInstructions(e.target.value)}
                          rows={2}
                        />
                      </div>

                      {availableTags.length > 0 ? (
                        <div className="hw-field">
                          <span className="hw-label">Tags (optional)</span>
                          <div className="hw-sd-tags" role="group" aria-label="Homework tags">
                            {availableTags.map((tag) => {
                              const isSelected = selectedTags.includes(tag.id);
                              return (
                                <label key={tag.id} className="hw-sd-tag-item">
                                  <input
                                    type="checkbox"
                                    aria-label={`Toggle tag ${tag.label}`}
                                    checked={isSelected}
                                    onChange={() => toggleTagSelection(tag.id)}
                                  />
                                  <span
                                    className="hw-sd-tag-dot"
                                    style={{ background: tag.color || '#3f6a58' }}
                                    aria-hidden="true"
                                  />
                                  <span>{tag.label}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </details>
              </div>
            ) : null}

            {/* Batch Review Step (multi-material bulk assignment) */}
            {currentStep === 'review' ? (
              <div className="hw-step-content">
                {allBatchAssignmentsForReview && allBatchAssignmentsForReview.length > 1 ? (
                  <ol className="hw-batch-review-list" aria-label="Configured assignments">
                    {allBatchAssignmentsForReview.map((item, idx) => {
                      const startLabel = item.availableFrom
                        ? item.availableFrom.toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'Now';
                      const dueLabel = item.dueDate.toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      });
                      const lateLabel = item.thcsConfig
                        ? formatThcsLatePolicy(
                            item.thcsConfig.lateSubmissionPolicy,
                            item.thcsConfig.penaltyPercent,
                          )
                        : item.config.lateSubmissionAllowed
                          ? 'Late allowed'
                          : 'Hard deadline';
                      const feedbackLabel =
                        item.materialSkill === 'writing'
                          ? null
                          : item.config.feedbackTiming === 'immediate'
                            ? 'Immediate feedback'
                            : item.config.feedbackTiming === 'after_deadline'
                              ? 'Feedback after deadline'
                              : item.config.feedbackTiming === 'never'
                                ? 'Score only'
                                : 'Feedback after completion';
                      const itemTagLabels = stripInternalHomeworkTags(item.tags || [])
                        .map((tagId) => availableTags.find((t) => t.id === tagId)?.label || tagId)
                        .filter(Boolean);

                      return (
                        <li key={`${item.materialId}-${idx}`} className="hw-batch-review-row">
                          <div className="hw-batch-review-top">
                            <div className="hw-batch-review-main">
                              <span className="hw-batch-review-idx">{idx + 1}.</span>
                              <span className="hw-batch-review-title">{item.materialTitle}</span>
                              <span className="hw-batch-review-type">
                                {getMaterialTypeBadge({
                                  type: item.materialType || 'test',
                                  skill: item.materialSkill || 'reading',
                                })}
                              </span>
                            </div>
                            <div className="hw-batch-review-meta">
                              <span className="hw-batch-review-schedule">
                                {startLabel} → {dueLabel}
                              </span>
                              {idx === batchCurrentIndex || onEditBatchItem ? (
                                <button
                                  type="button"
                                  className="hw-sd-text-link"
                                  aria-label={`Edit ${item.materialTitle}`}
                                  onClick={() => {
                                    trackAction('configureHomework', {
                                      action: 'editBatchItem',
                                      index: idx,
                                      materialId: item.materialId,
                                    });
                                    if (idx === batchCurrentIndex) {
                                      setCurrentStep('assign');
                                      return;
                                    }
                                    const assignmentInput = buildAssignmentInput();
                                    onEditBatchItem?.(idx, assignmentInput ? {
                                      ...assignmentInput,
                                      externalNotificationPlan: externalNotificationPlanRef.current,
                                    } : undefined);
                                  }}
                                >
                                  Edit
                                </button>
                              ) : null}
                            </div>
                          </div>
                          <div className="hw-batch-review-sub">
                            <span>
                              {[
                                item.config.timerMinutes
                                  ? `${item.config.timerMinutes}m timer`
                                  : 'No timer',
                                item.config.maxAttempts
                                  ? `${item.config.maxAttempts} att.`
                                  : 'Unlimited',
                                lateLabel,
                                feedbackLabel,
                                item.antiCheatConfig?.preset
                                  ? `Anti-cheat: ${item.antiCheatConfig.preset}`
                                  : null,
                                item.thcsConfig
                                  ? item.thcsConfig.pinToVersion
                                    ? 'Pinned version'
                                    : 'Latest version'
                                  : null,
                                itemTagLabels.length > 0
                                  ? `Tags: ${itemTagLabels.join(', ')}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                            {item.instructions ? (
                              <span className="hw-batch-review-note">
                                Note: {item.instructions}
                              </span>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                <dl className="hw-review-grid">
                  <div className="hw-review-item">
                    <dt>Material</dt>
                    <dd>{selectedMaterial?.title}</dd>
                  </div>

                  <div className="hw-review-item">
                    <dt>Target</dt>
                    <dd>
                      {targetType === 'class' && selectedClass
                        ? `Class: ${selectedClass.name}`
                        : `${selectedStudents.length} student(s)`}
                    </dd>
                  </div>

                  <div className="hw-review-item">
                    <dt>Schedule</dt>
                    <dd>
                      {availableFrom
                        ? availableFrom.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
                        : 'Now'}{' '}
                      →{' '}
                      {dueDate
                        ? dueDate.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
                        : 'Not set'}
                    </dd>
                  </div>

                  <div className="hw-review-item">
                    <dt>Time Limit</dt>
                    <dd>{reviewTimerLabel}</dd>
                  </div>

                  <div className="hw-review-item">
                    <dt>Max Attempts</dt>
                    <dd>{config.maxAttempts || 'Unlimited'}</dd>
                  </div>

                  <div className="hw-review-item">
                    <dt>Late Submission</dt>
                    <dd>
                      {isEmbeddedThcsFlow
                        ? formatThcsLatePolicy(
                            configuredThcsInput?.thcsConfig?.lateSubmissionPolicy,
                            configuredThcsInput?.thcsConfig?.penaltyPercent,
                          )
                        : config.lateSubmissionAllowed
                          ? 'Allowed (marked as late)'
                          : 'Blocked after deadline'}
                    </dd>
                  </div>

                  <div className="hw-review-item">
                    <dt>Integrity</dt>
                    <dd>
                      {summarizeAntiCheatConfig(
                        isEmbeddedThcsFlow ? configuredThcsInput?.antiCheatConfig : antiCheatConfig,
                      )}
                    </dd>
                  </div>

                  {!isWritingMaterial ? (
                    <div className="hw-review-item">
                      <dt>Feedback</dt>
                      <dd>{reviewFeedbackLabel}</dd>
                    </div>
                  ) : null}

                  {isEmbeddedThcsFlow && configuredThcsInput?.thcsConfig ? (
                    <div className="hw-review-item">
                      <dt>Version Pinning</dt>
                      <dd>
                        {configuredThcsInput.thcsConfig.pinToVersion
                          ? configuredThcsInput.thcsConfig.versionKey
                            ? `Pinned (${configuredThcsInput.thcsConfig.versionKey})`
                            : 'Pinned to current version'
                          : 'Always latest version'}
                      </dd>
                    </div>
                  ) : null}

                  {selectedLessonDisplayLabel ? (
                    <div className="hw-review-item">
                      <dt>Lesson</dt>
                      <dd>{selectedLessonDisplayLabel}</dd>
                    </div>
                  ) : null}

                  {selectedTags.length > 0 ? (
                    <div className="hw-review-item hw-review-item--full">
                      <dt>Tags</dt>
                      <dd style={{ marginTop: '0.35rem' }}>
                        <HomeworkTagChips
                          tags={stripInternalHomeworkTags(selectedTags)}
                          allTags={availableTags}
                        />
                      </dd>
                    </div>
                  ) : null}

                  {instructions ? (
                    <div className="hw-review-item hw-review-item--full">
                      <dt>Instructions</dt>
                      <dd className="hw-review-instructions">{instructions}</dd>
                    </div>
                  ) : null}
                </dl>
                )}
              </div>
            ) : null}
          </>
        )}
      </HomeworkModalShell>

      <TemplateSaveModal
        isOpen={showTemplateSaveModal}
        submitting={templateSubmitting}
        error={templateSaveError}
        existingTemplateNames={savedTemplates.map((t) => t.name)}
        onClose={() => {
          if (!templateSubmitting) {
            setShowTemplateSaveModal(false);
            setTemplateSaveError(null);
          }
        }}
        onSubmit={handleTemplateSaveSubmit}
      />
    </>
  );
}
