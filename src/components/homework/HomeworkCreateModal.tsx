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
import { ScheduleQuickPresets } from './ScheduleQuickPresets';
import { DateTimeCalendar } from '../common/DateTimeCalendar';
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
import {
  createBookHomeworkAssignmentIntent,
  type BookHomeworkAssignmentPreviewSource,
} from '../../services/book-homework/bookHomeworkAssignmentIntent';
import {
  createBookHomeworkAssignmentViaWorker,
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
import { resolveTagChipStyle } from './homeworkTagColors';
import { parsePositiveIntegerDraft, validateCreateHomeworkInput, validateHomeworkSchedule } from './homeworkValidation';
import {
  isDefinitiveBookHomeworkRejection,
  matchBookHomeworkRecovery,
  type BookHomeworkRecoveryState,
  type BookRecoveryStore,
} from './bookRecoveryStore';

export type { BookHomeworkRecoveryState };

export interface HomeworkCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (committedAssignmentId?: string) => void | boolean | Promise<void | boolean>;
  preselectedMaterialId?: string;
  preselectedMaterial?: Material;
  preselectedMaterialFilter?: 'all' | 'test' | 'thcs-test' | 'reading-passage' | 'reading-passage-set' | 'book';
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
  };
  onPreviousMaterial?: () => void;
  onEditBatchItem?: (index: number, currentDraft?: CreateHomeworkInput & { contentRef?: HomeworkContentRef }) => void;
  onConfigureNext?: (input: CreateHomeworkInput & { contentRef?: HomeworkContentRef }) =>
    boolean | void | Promise<boolean | void>;
  onSubmitHomework?: (input: CreateHomeworkInput & { contentRef?: HomeworkContentRef }) => Promise<void>;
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
  bookHomeworkRecovery?: BookHomeworkRecoveryState | null;
  onBookHomeworkRecoveryChange?: (state: BookHomeworkRecoveryState | null) => void;
  bookRecoveryStore?: BookRecoveryStore;
}

type Step = 'material' | 'target' | 'config' | 'review';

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
  bookHomeworkRecovery,
  onBookHomeworkRecoveryChange,
  bookRecoveryStore,
}: HomeworkCreateModalProps) {
  const { user, profile } = useAuth();
  const { tags: availableTags } = useHomeworkTags();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework);

  const writingAttemptsId = useId();
  const writingTimerId = useId();
  const instructionsId = useId();
  const materialSearchId = useId();
  const bookStudentSearchId = useId();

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
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classesLoading, setClassesLoading] = useState(false);
  const [classesError, setClassesError] = useState<string | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentsLoaded, setStudentsLoaded] = useState(false);
  const [showStudentSelector, setShowStudentSelector] = useState(false);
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
  const [availableFrom, setAvailableFrom] = useState<Date | null>(
    () => initialDraft?.availableFrom ?? null,
  );
  const [dueDate, setDueDate] = useState<Date | null>(() => initialDraft?.dueDate ?? null);
  const [instructions, setInstructions] = useState(() => initialDraft?.instructions ?? '');
  const [selectedTags, setSelectedTags] = useState<string[]>(() => initialDraft?.tags ?? []);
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
  const bookHomeworkCommandIds = useRef<BookHomeworkRecoveryState | null>(null);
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
  const advancingRef = useRef(false);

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

  const storeBookRecovery = useSyncExternalStore(
    (onStoreChange) => (bookRecoveryStore ? bookRecoveryStore.subscribe(onStoreChange) : () => {}),
    () => (bookRecoveryStore ? bookRecoveryStore.getState() : null),
    () => (bookRecoveryStore ? bookRecoveryStore.getState() : null),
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
  const recoveredBookHomework = bookRecoveryStore
    ? storeBookRecovery
    : bookHomeworkRecovery === undefined
      ? bookHomeworkCommandIds.current
      : bookHomeworkRecovery;
  const contextBookId =
    preselectedBookHomework?.delivery.book.bookId ?? effectiveBookHomeworkHandoff?.bookId;
  const activeBookHomeworkRecovery = matchBookHomeworkRecovery(recoveredBookHomework, {
    ownerId: user?.uid,
    bookId: contextBookId,
    contextKey: bookHomeworkContextKey,
    source: preselectedBookHomework ?? bookHomeworkSource,
  });
  const setBookHomeworkRecovery = (next: BookHomeworkRecoveryState | null): void => {
    bookHomeworkCommandIds.current = next;
    if (bookRecoveryStore) {
      bookRecoveryStore.setState(next);
    } else if (bookHomeworkRecovery !== undefined) {
      onBookHomeworkRecoveryChange?.(next);
    }
    const retryable = Boolean(next);
    bookHomeworkRetryReady.current = false;
    if (isMountedRef.current) {
      setBookHomeworkRetryAvailable(retryable && isOpen);
    }
  };

  // Reset cleanly whenever modal transitions from open -> closed externally
  useEffect(() => {
    if (wasOpenRef.current && !isOpen) {
      resetFormState();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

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

  // Load saved templates for round-trip apply/save in standard Configure step
  useEffect(() => {
    if (!isOpen || !user?.uid || (currentStep !== 'config' && !showTemplateSaveModal)) {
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
    const hasExternalBookRecovery = Boolean(bookRecoveryStore) || bookHomeworkRecovery !== undefined;
    if (
      !hasExternalBookRecovery &&
      bookHomeworkCommandIds.current?.contextKey !== bookHomeworkContextKey
    ) {
      bookHomeworkCommandIds.current = null;
    }
    setBookHomeworkRetryAvailable(Boolean(isOpen && activeBookHomeworkRecovery));
  }, [activeBookHomeworkRecovery, bookHomeworkContextKey, bookHomeworkRecovery, bookRecoveryStore, isOpen]);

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
      setCurrentStep((prev) =>
        prev === 'material' ? (skipTargetSelection ? 'config' : 'target') : prev,
      );
    }
  }, [effectivePreselectedMaterialId, isOpen, materials, skipTargetSelection]);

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
      tags: selectedTags,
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
        setSelectedClass(null);
        setSelectedStudents([]);
        setStudents([]);
        setBookStudentSearch('');
        setSelectedBookHandoff({
          bookId: material.id,
          bookTitle: material.title,
          unitKey: unitKeys[0]!,
          availableUnitKeys: unitKeys,
        });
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

    setCurrentStep(skipTargetSelection ? 'config' : 'target');
  };

  const advanceFromTarget = (explicitClass?: ClassItem) => {
    const target: HomeworkTarget | null = explicitClass
      ? { type: 'class', classId: explicitClass.id, className: explicitClass.name }
      : getSelectedTarget();
    if (!target) return;
    trackAction('confirmHomeworkTarget', { targetType: target.type });
    onTargetConfirmed?.(target);
    setCurrentStep('config');
  };

  const handleNext = async () => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    setIsAdvancing(true);
    setError(null);
    try {
      if (currentStep === 'material' && selectedMaterial) {
        await advanceFromMaterial(selectedMaterial);
      } else if (currentStep === 'target' && isTargetValid()) {
        advanceFromTarget();
      } else if (currentStep === 'config' && isConfigValid()) {
        try {
          trackAction('configureHomework', { materialType: selectedMaterial?.type });
          const assignmentInput = buildAssignmentInput();
          if (onConfigureNext && assignmentInput) {
            const handled = await onConfigureNext(assignmentInput);
            if (handled) {
              return;
            }
          }
          setCurrentStep('review');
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
    if (currentStep === 'review') setCurrentStep('config');
    else if (currentStep === 'config') setCurrentStep('target');
    else if (currentStep === 'target') setCurrentStep('material');
  };

  const handleThcsConfigure = async (
    input: CreateHomeworkInput & { contentRef?: HomeworkContentRef },
  ) => {
    trackAction('configureHomework', { materialType: 'thcs-test' });
    if (await onConfigureNext?.(input)) return true;
    setConfiguredThcsInput(input);
    setAvailableFrom(input.availableFrom ?? null);
    setDueDate(input.dueDate);
    setConfig(input.config);
    setInstructions(input.instructions || '');
    setCurrentStep('review');
    return true;
  };

  const handleSubmit = async () => {
    if (!selectedMaterial || !isTargetValid() || !isConfigValid()) {
      setError('Please complete all required fields.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const homeworkInput = buildHomeworkInput();
      const assignmentInput = buildAssignmentInput();
      if (!homeworkInput || !assignmentInput) {
        setError('Please select a class or at least one student.');
        setSubmitting(false);
        return;
      }
      const finalValidationErrors = validateCreateHomeworkInput(homeworkInput, { requireFutureDueDate: true });
      if (finalValidationErrors.length > 0) {
        setError(finalValidationErrors[0]);
        setSubmitting(false);
        return;
      }

      let committedAssignmentId: string | undefined;
      if (onSubmitHomework) {
        await onSubmitHomework(assignmentInput);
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
          homeworkId = await createHomework(homeworkInput);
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
      }

      const shouldClose = (await onSuccess(committedAssignmentId)) !== false;
      if (shouldClose) {
        handleClose(true);
      }
    } catch (err) {
      console.error('Error creating homework:', err);
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to create homework. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const renderBookScheduleEditor: BookHomeworkScheduleEditor = (props) => (
    <BookScheduleEditor {...props} />
  );

  const invalidateBookHomeworkPreview = (): void => {
    bookPreviewRequestId.current += 1;
    setBookHomeworkSource(null);
    setBookPreviewLoading(false);
  };

  const handleBookClassChange = async (classId: string): Promise<void> => {
    invalidateBookHomeworkPreview();
    const requestId = ++bookStudentsRequestId.current;
    const nextClass = classes.find((entry) => entry.id === classId) || null;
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

  const handleBookHomeworkConfirm = async (draft: BookHomeworkPreviewDraft): Promise<void> => {
    if (bookHomeworkSubmitInFlight.current || bookRecoveryStore?.isInFlight()) return;
    bookHomeworkSubmitInFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      let committedAssignmentId: string | undefined;
      if (onBookHomeworkConfirm) {
        const confirmed = await onBookHomeworkConfirm(draft);
        if (typeof confirmed === 'string' && confirmed) {
          committedAssignmentId = confirmed;
        }
      } else if (bookRecoveryStore) {
        const source = preselectedBookHomework || bookHomeworkSource;
        if (!source || !user?.uid) {
          throw new Error(
            'Book Homework assignment requires an authenticated teacher and trusted preview context.',
          );
        }
        const commitResult = await bookRecoveryStore.runCommit({
          ownerId: user.uid,
          source,
          draft,
          contextKey: bookHomeworkContextKey,
          retryReady: bookHomeworkRetryReady.current,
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
      } else {
        const source = preselectedBookHomework || bookHomeworkSource;
        if (!source || !user?.uid) {
          throw new Error(
            'Book Homework assignment requires an authenticated teacher and trusted preview context.',
          );
        }
        if (source.identity.ownerId !== user.uid) {
          throw new Error(
            'Book Homework preview belongs to a different teacher. No assignment was created.',
          );
        }
        const cached = activeBookHomeworkRecovery;
        if (
          cached &&
          cached.outcome !== 'pending' &&
          !bookHomeworkRetryReady.current &&
          JSON.stringify(draft) !== JSON.stringify(cached.draft)
        ) {
          throw new Error(
            'The previous Book Homework assignment outcome is uncertain. Retry the exact same policy and schedule before changing intent.',
          );
        }
        const command =
          cached?.command ??
          createBookHomeworkAssignmentIntent({
            source,
            draft,
          });
        const recovery: BookHomeworkRecoveryState = cached ?? {
          ownerId: user.uid,
          bookId: source.delivery.book.bookId,
          assignmentId: command.assignmentId,
          command,
          draft,
          source,
          contextKey: bookHomeworkContextKey,
          outcome: 'pending',
          notice: 'Book Homework assignment is being submitted.',
        };
        setBookHomeworkRecovery(recovery);
        const result = await createBookHomeworkAssignmentViaWorker(command);
        if (result.status === 'committed_projection_pending') {
          const notice =
            'Book Homework assignment committed, delivery sync pending. Retry synchronization before treating it as student-ready.';
          setBookHomeworkRecovery({ ...recovery, outcome: 'committed_projection_pending', notice });
          setError(notice);
          toast.warning(notice);
          return;
        }
        committedAssignmentId = result.assignmentId || recovery.assignmentId;
      }
      if (!bookRecoveryStore) {
        setBookHomeworkRecovery(null);
      }
      toast.success(
        onBookHomeworkConfirm
          ? 'Book Homework preview confirmed for assignment handoff.'
          : 'Book Homework assignment created.',
      );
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
      if (!bookRecoveryStore) {
        const previous = activeBookHomeworkRecovery ?? bookHomeworkCommandIds.current;
        if (previous) {
          const retryNotice =
            'The previous Book Homework assignment is still unresolved. Retry the exact submitted command.';
          bookHomeworkRetryReady.current = false;
          setBookHomeworkRecovery(
            previous.outcome !== 'pending' || !isDefinitiveBookHomeworkRejection(err)
              ? { ...previous, outcome: 'ambiguous', notice: retryNotice }
              : null,
          );
        }
      }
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
    void handleBookHomeworkConfirm(cached.draft);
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
    if (
      bookHomeworkRecovery === undefined &&
      bookHomeworkCommandIds.current?.outcome !== 'ambiguous' &&
      bookHomeworkCommandIds.current?.outcome !== 'committed_projection_pending'
    ) {
      bookHomeworkCommandIds.current = null;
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
    setSelectedStudents([]);
    setStudentsLoaded(false);
    setShowStudentSelector(false);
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
    setAvailableFrom(null);
    setDueDate(null);
    setInstructions('');
    setSelectedTags([]);
    setConfiguredThcsInput(null);
    setThcsConfigValid(false);
    setThcsBlockingReason(null);
    advancingRef.current = false;
    setIsAdvancing(false);
    setShowTemplateSaveModal(false);
    setTemplateSubmitting(false);
    setTemplateSaveError(null);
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

  const activeBookHomeworkSource = preselectedBookHomework || bookHomeworkSource;
  const isBookHomeworkFlow = Boolean(activeBookHomeworkSource || effectiveBookHomeworkHandoff);

  // Adaptive stepper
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
    if (!skipTargetSelection) {
      stepDefs.push({ id: 'target', label: 'Target' });
    }
    stepDefs.push({ id: 'config', label: 'Configure' });
    stepDefs.push({ id: 'review', label: 'Review' });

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
    if (stepId === 'material' || stepId === 'target' || stepId === 'config' || stepId === 'review') {
      setError(null);
      setCurrentStep(stepId);
    }
  };

  const modalTitle = isBookHomeworkFlow
    ? 'Assign Book Homework'
    : hasPreselectedMaterial
      ? 'Assign Homework'
      : 'Create Homework Assignment';

  // Header badges stay minimal; material-type badge lives cleanly in Context Summary Strip
  const headerBadges = (
    <>
      {isBookHomeworkFlow && preselectedBookHomework ? (
        <span className="hw-badge hw-badge--accent">PDF Book</span>
      ) : null}
      {batchProgress ? (
        <span className="hw-badge hw-badge--accent">
          Material {batchProgress.current} of {batchProgress.total}
        </span>
      ) : null}
    </>
  );

  const canGoBack =
    currentStep === 'review' ||
    (currentStep === 'config' && !skipTargetSelection) ||
    (currentStep === 'target' && !hasPreselectedMaterial);

  const footerSummary = (() => {
    if (currentStep === 'material' || currentStep === 'target') return null;
    const targetText =
      targetType === 'class' && selectedClass
        ? `Class: ${selectedClass.name}`
        : selectedStudents.length > 0
          ? `${selectedStudents.length} student${selectedStudents.length === 1 ? '' : 's'}`
          : null;
    const dueText = dueDate
      ? `Due: ${dueDate.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })}`
      : null;
    return [targetText, dueText].filter(Boolean).join(' · ') || null;
  })();

  const allBatchAssignmentsForReview = (() => {
    if (!configuredBatchItems || configuredBatchItems.length === 0) return null;
    const currentInput = buildHomeworkInput();
    if (!currentInput) return [...configuredBatchItems];
    const before = configuredBatchItems.slice(0, batchCurrentIndex);
    const after = configuredBatchItems.slice(batchCurrentIndex);
    return [...before, currentInput, ...after];
  })();

  const submitLabel =
    allBatchAssignmentsForReview && allBatchAssignmentsForReview.length > 1
      ? `Create ${allBatchAssignmentsForReview.length} Assignments`
      : 'Create Homework';

  const readinessHint = (() => {
    if (currentStep === 'material' && !selectedMaterial) return 'Select a material to continue.';
    if (currentStep === 'target' && !isTargetValid()) return 'Select a class or at least one student to continue.';
    if (currentStep === 'config') {
      if (isEmbeddedThcsFlow) return thcsConfigValid ? null : thcsBlockingReason || 'Complete the THCS schedule and policy settings.';
      return isConfigValid() ? null : scheduleBlockingError || numericConfigError || 'Complete the required schedule and policy settings.';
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
        <button
          type="button"
          className="hw-btn hw-btn--secondary"
          onClick={() => handleClose()}
          disabled={submitting}
        >
          Cancel
        </button>
        {readinessHint ? (
          <span role="status" className="hw-footer-summary hw-footer-summary--hint">
            {readinessHint}
          </span>
        ) : footerSummary ? (
          <span className="hw-footer-summary">{footerSummary}</span>
        ) : null}
      </div>

      <div className="hw-modal-footer-actions">
        {currentStep === 'config' && skipTargetSelection && onPreviousMaterial ? (
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={onPreviousMaterial}
            disabled={submitting}
          >
            ← Previous material
          </button>
        ) : canGoBack ? (
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={handleBack}
            disabled={submitting}
          >
            ← Back
          </button>
        ) : null}

        {currentStep !== 'review' ? (
          <button
            className="hw-btn hw-btn--primary"
            type={currentStep === 'config' && isEmbeddedThcsFlow ? 'submit' : 'button'}
            form={currentStep === 'config' && isEmbeddedThcsFlow ? 'thcs-homework-config' : undefined}
            onClick={currentStep === 'config' && isEmbeddedThcsFlow ? undefined : () => void handleNext()}
            disabled={
              loadingBookPublication ||
              (currentStep === 'material' && !selectedMaterial) ||
              (currentStep === 'target' && (classesLoading || !isTargetValid())) ||
              isAdvancing ||
              (currentStep === 'config' &&
                (isEmbeddedThcsFlow ? !thcsConfigValid : !isConfigValid()))
            }
          >
            {loadingBookPublication
              ? 'Checking book...'
              : currentStep === 'config'
                ? nextButtonLabel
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

  return (
    <>
      <HomeworkModalShell
        isOpen={isOpen}
        onClose={() => handleClose()}
        disabledClose={submitting || bookHomeworkSubmitInFlight.current}
        closeOnBackdropClick={currentStep === 'material' && !isBookHomeworkFlow && !batchProgress}
        title={modalTitle}
        headerBadges={headerBadges}
        size="lg"
        overlayClassName="homework-create-modal-overlay"
        modalClassName="homework-create-modal"
        steps={adaptiveSteps}
        onStepClick={handleStepClick}
        banner={banner}
        footer={footer}
      >
        {activeBookHomeworkSource ? (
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
            {/* Persistent Context Summary Strip for all steps after Material selection */}
            {selectedMaterial && currentStep !== 'material' ? (
              <div className="hw-context-strip">
                <div className="hw-context-strip-main">
                  <h3 className="hw-context-strip-title">{selectedMaterial.title}</h3>
                  <div className="hw-context-strip-meta">
                    <span className="hw-badge hw-badge--accent">
                      {getMaterialTypeBadge(selectedMaterial)}
                    </span>
                    {selectedMaterial.isPublicLibrary ? (
                      <span className="hw-badge">Public Library</span>
                    ) : null}
                    {selectedMaterial.gradeLevel ? (
                      <span className="hw-badge">Grade {selectedMaterial.gradeLevel}</span>
                    ) : null}
                    {selectedMaterial.readingPassageSet ? (
                      <span>
                        {selectedMaterial.readingPassageSet.items.length}{' '}
                        {selectedMaterial.readingPassageSet.items.length === 1 ? 'passage' : 'passages'}
                      </span>
                    ) : null}
                    {formatMaterialItemCount(selectedMaterial) ? (
                      <span>{formatMaterialItemCount(selectedMaterial)}</span>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Step 1: Material Selection */}
            {currentStep === 'material' ? (
              <div className="hw-step-content">
                <h3 className="hw-step-heading">Select Material</h3>

                <div className="hw-material-toolbar">
                  <div className="hw-material-search">
                    <label htmlFor={materialSearchId} className="hw-sr-only">
                      Search materials
                    </label>
                    <input
                      id={materialSearchId}
                      type="search"
                      className="hw-input"
                      placeholder="Search materials by title..."
                      value={materialSearch}
                      onChange={(e) => setMaterialSearch(e.target.value)}
                    />
                  </div>
                  <div className="hw-filter-group" role="group" aria-label="Filter materials">
                    <button
                      type="button"
                      aria-pressed={materialFilter === 'all'}
                      className={`hw-filter-pill${materialFilter === 'all' ? ' is-active' : ''}`}
                      onClick={() => setMaterialFilter('all')}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      aria-pressed={materialFilter === 'test'}
                      className={`hw-filter-pill${materialFilter === 'test' ? ' is-active' : ''}`}
                      onClick={() => setMaterialFilter('test')}
                    >
                      Tests
                    </button>
                    <button
                      type="button"
                      aria-pressed={materialFilter === 'thcs-test'}
                      className={`hw-filter-pill${materialFilter === 'thcs-test' ? ' is-active' : ''}`}
                      onClick={() => setMaterialFilter('thcs-test')}
                    >
                      THCS-THPT
                    </button>
                    {showBooksPicker ? (
                      <button
                        type="button"
                        aria-pressed={materialFilter === 'book'}
                        className={`hw-filter-pill${materialFilter === 'book' ? ' is-active' : ''}`}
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
                      return (
                        <button
                          key={material.id}
                          type="button"
                          className={`hw-selectable-row${isSelected ? ' is-selected' : ''}`}
                          aria-pressed={isSelected}
                          onClick={() => setSelectedMaterial(material)}
                          onDoubleClick={() => {
                            setSelectedMaterial(material);
                            void advanceFromMaterial(material);
                          }}
                        >
                          <span className="hw-selectable-info">
                            <span className="hw-selectable-title">{material.title}</span>
                            <span className="hw-selectable-meta">
                              <span className="hw-badge">{getMaterialTypeBadge(material)}</span>
                              {material.isPublicLibrary ? (
                                <span className="hw-badge hw-badge--accent">Public Library</span>
                              ) : null}
                              {material.type === 'thcs-test' && material.gradeLevel ? (
                                <span className="hw-badge">Grade {material.gradeLevel}</span>
                              ) : null}
                              {formatMaterialItemCount(material) ? (
                                <span>{formatMaterialItemCount(material)}</span>
                              ) : null}
                            </span>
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

            {/* Step 2: Target Selection */}
            {currentStep === 'target' ? (
              <div className="hw-step-content">
                <h3 className="hw-step-heading">Select Target</h3>

                <div className="hw-segmented" role="group" aria-label="Assignment target type">
                  <button
                    type="button"
                    className={`hw-segmented-btn${targetType === 'class' ? ' is-active' : ''}`}
                    aria-pressed={targetType === 'class'}
                    onClick={() => setTargetType('class')}
                  >
                    Assign to Class
                  </button>
                  <button
                    type="button"
                    className={`hw-segmented-btn${targetType === 'students' ? ' is-active' : ''}`}
                    aria-pressed={targetType === 'students'}
                    onClick={() => setTargetType('students')}
                  >
                    Assign to Students
                  </button>
                </div>

                {targetType === 'class' ? (
                  classesLoading ? (
                    <div className="hw-empty-state">Loading classes...</div>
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
                    <div className="hw-empty-state">No classes found. Create a class or assign to individual students.</div>
                  ) : (
                    <div className="hw-selectable-grid">
                      {classes.map((cls) => {
                        const isSelected = selectedClass?.id === cls.id;
                        return (
                          <button
                            key={cls.id}
                            type="button"
                            className={`hw-selectable-row${isSelected ? ' is-selected' : ''}`}
                            aria-pressed={isSelected}
                            onClick={() => setSelectedClass(cls)}
                            onDoubleClick={() => {
                              setSelectedClass(cls);
                              advanceFromTarget(cls);
                            }}
                          >
                            <span className="hw-selectable-info">
                              <span className="hw-selectable-title">{cls.name}</span>
                              <span className="hw-selectable-meta">
                                {cls.studentCount ?? 0} students
                              </span>
                            </span>
                            {isSelected ? (
                              <span className="hw-selected-check" aria-hidden="true">
                                ✓
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : null}

                {targetType === 'students' ? (
                  <div className="hw-student-picker-box">
                    <div className="hw-student-picker-copy">
                      <span className="hw-student-picker-title">Individual students or saved group</span>
                      <span className="hw-hint">
                        {studentsLoading
                          ? 'Loading class rosters...'
                          : selectedStudents.length > 0
                            ? `${selectedStudents.length} student${selectedStudents.length !== 1 ? 's' : ''} selected.`
                            : 'No students selected yet.'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="hw-btn hw-btn--primary"
                      disabled={studentsLoading}
                      onClick={() => setShowStudentSelector(true)}
                    >
                      {studentsLoading
                        ? 'Loading...'
                        : `Select Students (${selectedStudents.length})`}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Step 3: Configuration (In-shell THCS — stays mounted across target/config/review to preserve state) */}
            {isEmbeddedThcsFlow && selectedMaterial && currentStep !== 'material' ? (
              <div className="hw-step-content" hidden={currentStep !== 'config'}>
                <h3 className="hw-step-heading">Configure Settings</h3>
                <THCSHomeworkAssignDialog
                  isOpen
                  embedded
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
                    initialDraft
                      ? { availableFrom: initialDraft.availableFrom, dueDate: initialDraft.dueDate }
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
                  onConfigureNext={handleThcsConfigure}
                />
              </div>
            ) : null}

            {/* Step 3: Configuration (Standard, Reading Passage, Passage Set, Writing) */}
            {currentStep === 'config' && !isEmbeddedThcsFlow ? (
              <div className="hw-step-content">
                <h3 className="hw-step-heading">Configure Settings</h3>

                {/* Shared Schedule section with 1-click quick presets */}
                <section className="hw-section">
                  <div className="hw-section-header">
                    <h4 className="hw-section-eyebrow">Schedule</h4>
                    <ScheduleQuickPresets
                      baseDate={availableFrom}
                      value={dueDate}
                      onSelect={setDueDate}
                      disabled={submitting}
                    />
                  </div>
                  <div className="hw-field-grid">
                    <DateTimeCalendar
                      label="Available From"
                      value={availableFrom}
                      onChange={setAvailableFrom}
                      defaultTime={{ hours: 0, minutes: 0 }}
                    />
                    <DateTimeCalendar
                      label="Due Date"
                      value={dueDate}
                      onChange={setDueDate}
                      required
                      defaultTime={{ hours: 23, minutes: 59 }}
                      minDate={scheduleValidation.minDate}
                    />
                  </div>
                  {scheduleActiveError ? (
                    <div role="alert" className="hw-banner hw-banner--error">
                      {scheduleActiveError}
                    </div>
                  ) : null}
                </section>

                {/* Assessment Policy section (Writing vs Standard) */}
                <section className="hw-section">
                  <h4 className="hw-section-eyebrow">
                    {isWritingMaterial ? 'Writing Assessment Policy' : 'Assessment Policy'}
                  </h4>

                  {isWritingMaterial ? (
                    <>
                      <fieldset className="hw-fieldset">
                        <legend>Late Submission Policy</legend>
                        <div className="hw-radio-grid--2">
                          <label
                            className={`hw-radio-option${config.lateSubmissionAllowed ? ' hw-radio-option--selected' : ''}`}
                          >
                            <input
                              type="radio"
                              name="latePolicy"
                              checked={config.lateSubmissionAllowed}
                              onChange={() => setConfig({ ...config, lateSubmissionAllowed: true })}
                            />
                            <span className="hw-radio-copy">
                              <span className="hw-radio-title">Allow late — mark as late</span>
                              <span className="hw-radio-hint">
                                Submissions accepted after due date and flagged for review.
                              </span>
                            </span>
                          </label>
                          <label
                            className={`hw-radio-option${!config.lateSubmissionAllowed ? ' hw-radio-option--selected' : ''}`}
                          >
                            <input
                              type="radio"
                              name="latePolicy"
                              checked={!config.lateSubmissionAllowed}
                              onChange={() => setConfig({ ...config, lateSubmissionAllowed: false })}
                            />
                            <span className="hw-radio-copy">
                              <span className="hw-radio-title">Hard deadline — block submissions</span>
                              <span className="hw-radio-hint">
                                Submissions lock automatically after the due date.
                              </span>
                            </span>
                          </label>
                        </div>
                      </fieldset>

                      <div className="hw-field-grid">
                        <div className="hw-field">
                          <label htmlFor={writingAttemptsId} className="hw-label">
                            Re-attempts
                          </label>
                          <select
                            id={writingAttemptsId}
                            className="hw-select"
                            value={writingAttemptsText}
                            onChange={(e) => {
                              const v = e.target.value;
                              setWritingAttemptsText(v);
                              const parsed = parsePositiveIntegerDraft(v, { label: 'Re-attempts', min: 1, max: 3 });
                              if (!parsed.error) setConfig({ ...config, maxAttempts: parsed.value });
                            }}
                            aria-invalid={Boolean(writingAttemptsResult.error)}
                            aria-describedby={writingAttemptsResult.error ? `${writingAttemptsId}-error` : undefined}
                          >
                            <option value="1">1 attempt only</option>
                            <option value="2">2 attempts</option>
                            <option value="3">3 attempts</option>
                            <option value="">Unlimited</option>
                          </select>
                          {writingAttemptsResult.error ? <p id={`${writingAttemptsId}-error`} role="alert" className="hw-field-error">{writingAttemptsResult.error}</p> : null}
                          <p className="hw-hint">
                            Re-attempts pre-load the student&apos;s previous essay for revision.
                          </p>
                        </div>

                        <div className="hw-field">
                          <label htmlFor={writingTimerId} className="hw-label">
                            Time Limit (minutes)
                          </label>
                          <input
                            id={writingTimerId}
                            type="number"
                            step="1"
                            className="hw-input"
                            value={writingTimerText}
                            onChange={(e) => {
                              const v = e.target.value.trim();
                              setWritingTimerText(v);
                              const parsed = parsePositiveIntegerDraft(v, { label: 'Time limit' });
                              if (!parsed.error) setConfig({ ...config, timerMinutes: parsed.value });
                            }}
                            placeholder="No time limit (recommended: 60)"
                            min="1"
                            aria-invalid={Boolean(writingTimerResult.error)}
                            aria-describedby={writingTimerResult.error ? `${writingTimerId}-error` : undefined}
                          />
                          {writingTimerResult.error ? <p id={`${writingTimerId}-error`} role="alert" className="hw-field-error">{writingTimerResult.error}</p> : null}
                          <p className="hw-hint">
                            Recommended: 60 minutes for full-test, 20–40 for a single task.
                          </p>
                        </div>
                      </div>
                    </>
                  ) : (
                    <HomeworkConfigPanel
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
                </section>

                {/* Integrity / Anti-Cheat accordion (no redundant eyebrow) */}
                <section className="hw-section">
                  <AntiCheatConfigSection
                    config={antiCheatConfig}
                    onChange={setAntiCheatConfig}
                  />
                </section>

                {/* Instructions & Tags section */}
                <section className="hw-section">
                  <h4 className="hw-section-eyebrow">Instructions &amp; Organization</h4>

                  <div className="hw-field">
                    <label htmlFor={instructionsId} className="hw-label">
                      Instructions (optional)
                    </label>
                    <textarea
                      id={instructionsId}
                      className="hw-textarea"
                      placeholder="Add instructions for students..."
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      rows={2}
                    />
                  </div>

                  {availableTags.length > 0 ? (
                    <div className="hw-field">
                      <span className="hw-label">Tags (optional)</span>
                      <div className="hw-tag-picker">
                        {availableTags.map((tag) => {
                          const isSelected = selectedTags.includes(tag.id);
                          const colors = resolveTagChipStyle(tag.color, isSelected);
                          return (
                            <button
                              key={tag.id}
                              type="button"
                              aria-label={`Toggle tag ${tag.label}`}
                              aria-pressed={isSelected}
                              className="hw-tag-chip"
                              onClick={() => toggleTagSelection(tag.id)}
                              style={{
                                border: `1px solid ${colors.border}`,
                                background: colors.background,
                                color: colors.text,
                              }}
                            >
                              {tag.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </section>
              </div>
            ) : null}

            {/* Step 4: Review (supports both single and full N-item Bulk Review) */}
            {currentStep === 'review' ? (
              <div className="hw-step-content">
                <h3 className="hw-step-heading">
                  {allBatchAssignmentsForReview && allBatchAssignmentsForReview.length > 1
                    ? `Review ${allBatchAssignmentsForReview.length} Assignments`
                    : 'Review Assignment'}
                </h3>

                {allBatchAssignmentsForReview && allBatchAssignmentsForReview.length > 1 ? (
                  <ol className="hw-batch-review-list" aria-label="Configured assignments">
                    {allBatchAssignmentsForReview.map((item, idx) => (
                      <li key={`${item.materialId}-${idx}`} className="hw-batch-review-row">
                        <div className="hw-batch-review-main">
                          <span className="hw-badge">{idx + 1}</span>
                          <span className="hw-batch-review-title">{item.materialTitle}</span>
                          <span className="hw-badge hw-badge--accent">
                            {getMaterialTypeBadge({
                              type: item.materialType || 'test',
                              skill: item.materialSkill || 'reading',
                            })}
                          </span>
                        </div>
                        <div className="hw-batch-review-meta">
                          <span>
                            Due: {item.dueDate.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })}
                            {' · '}
                            {item.config.timerMinutes ? `${item.config.timerMinutes}m` : 'No timer'}
                            {' · '}
                            {item.config.maxAttempts ? `${item.config.maxAttempts} att.` : 'Unlimited'}
                          </span>
                          {idx === batchCurrentIndex || onEditBatchItem ? (
                            <button
                              type="button"
                              className="hw-btn hw-btn--ghost hw-btn--sm"
                              aria-label={`Edit ${item.materialTitle}`}
                              onClick={() => {
                                if (idx === batchCurrentIndex) {
                                  setCurrentStep('config');
                                  return;
                                }
                                onEditBatchItem?.(idx, buildAssignmentInput() ?? undefined);
                              }}
                            >
                              Edit
                            </button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : null}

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
                    <dt>Available From</dt>
                    <dd>{availableFrom ? availableFrom.toLocaleString() : 'Immediately'}</dd>
                  </div>

                  <div className="hw-review-item">
                    <dt>Due Date</dt>
                    <dd>{dueDate ? dueDate.toLocaleString() : 'Not set'}</dd>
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

                  {selectedTags.length > 0 ? (
                    <div className="hw-review-item hw-review-item--full">
                      <dt>Tags</dt>
                      <dd style={{ marginTop: '0.35rem' }}>
                        <HomeworkTagChips tags={selectedTags} allTags={availableTags} />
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
              </div>
            ) : null}
          </>
        )}
      </HomeworkModalShell>

      {showStudentSelector ? (
        <StudentGroupSelector
          teacherId={user!.uid}
          availableStudents={students}
          selectedStudentIds={selectedStudents}
          onSelectionChange={setSelectedStudents}
          onClose={() => setShowStudentSelector(false)}
        />
      ) : null}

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
