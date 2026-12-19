/**
 * TestCreationModal
 *
 * Main modal shell component for the Test Creation Wizard.
 * Implements the active Reading V2, Listening, Writing, and THCS creation flows
 * on a native <dialog> shell with LisV2 warm-matte .tm-* primitives and
 * Option A (Branching Tree) entry.
 *
 * @module TestCreationModal
 */

import React, { useState, useCallback, useEffect, useLayoutEffect, useId, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    IconArrowsShuffle,
    IconBook2,
    IconCheck,
    IconChevronLeft,
    IconChevronRight,
    IconClipboardList,
    IconDeviceFloppy,
    IconFileDescription,
    IconFileImport,
    IconFilePlus,
    IconHeadphones,
    IconHeadset,
    IconKey,
    IconLayoutGrid,
    IconLibrary,
    IconMicrophone,
    IconPencil,
    IconPhoto,
    IconSchool,
    IconSend,
    IconSparkles,
    IconTarget,
    IconX,
} from '@tabler/icons-react';
import '../teacher-ui/TeacherMaterialsModals.css';
import { TeacherDialogToastHost } from '../teacher-ui/TeacherDialogToastHost';
import { TeacherConfirmDialog } from '../teacher-ui/TeacherConfirmDialog';
import { toast } from '../modern/ToastNotification';
import { prefetchReadingV2Studio } from '../../utils/prefetchReadingV2Studio';
import MetadataStep from './MetadataStep';
import {
    WritingMetadataStep,
    WritingFormatStep,
    WritingContentStep,
    type WritingMetadataFields,
    type WritingTaskFields,
    type WritingFormat,
} from './WritingStepsContent';
import {
    type TestType,
    type SkillType,
    type ModalStep,
    type ModalStepData,
    type DraftMetadata,
    READING_V2_STEP_ORDER,
    LISTENING_STEP_ORDER,
    WRITING_STEP_ORDER,
    INITIAL_MODAL_DATA,
    DEFAULT_DRAFT_METADATA,
    generateDefaultTitle,
} from '../../types/draft.types';
import { buildRoute } from '../../constants/routes';
import { useClipboard } from '../../core/platform';
import { useAuth } from '../../hooks/useAuth';
import {
    saveWritingDraft,
    publishWritingTest,
} from '../../services/writingTestService';
import { READING_V2_EXTERNAL_AI_PROMPT } from '../../services/reading-v2/readingV2ExternalAiPrompt.service';
import { createReadingV2ImportCandidateFromText } from '../../services/reading-v2/readingV2ImportNormalization.service';
import {
    generateReadingV2AutoImportCandidate,
    type ReadingV2AutoImportDiagnostic,
    type ReadingV2AutoPipelineLane,
} from '../../services/reading-v2/readingV2AutoImport.service';
import { resolveMaterialTestTypeIdsFromLegacyTestType } from '../../services/materialCatalog/materialTestTypeMapping.service';
import type {
    WritingTask,
    WritingTask1Type,
    WritingTask2Type,
    WritingTestMetadata,
} from '../../types/ielts-writing.types';
import { THCSTestEditorSurface } from '../../pages/THCSTestEditorPage';
import ListeningTestBuilder, {
    type ListeningBuilderHeaderState,
    type ListeningBuilderStep,
} from '../../skills/listening/builders/ListeningTestBuilder';
import type { WizardStep } from '../thcs-editor/THCSWizardStepper';
import { isReadingV2TeacherRouteExposureAllowed } from '../../config/readingV2FeatureFlags';

type ListeningCreationMode = 'image';
type ListeningBuilderDifficulty = 'Beginner' | 'Intermediate' | 'Advanced';
type ListeningBuilderMetadataInput = {
    title: string;
    type: 'IELTS' | 'Custom';
    skill: 'Listening';
    duration: number;
    difficulty: ListeningBuilderDifficulty;
    description: string;
    tags: string[];
    targetBand: string;
};

type ReadingV2StartMode =
    | 'create-blank'
    | 'create-from-import'
    | 'create-from-auto'
    | 'create-from-existing-passages';

const LISTENING_DEFAULT_DURATION_MINUTES = 30;

const hasOwn = <TObject extends object>(object: TObject, key: PropertyKey): boolean => (
    Object.prototype.hasOwnProperty.call(object, key)
);

const hasMeaningfulMetadataValue = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'string') return value.trim().length > 0;
    return value !== undefined && value !== null;
};

const getDefaultMetadataDuration = (skillType: SkillType | null): number => (
    skillType === 'listening'
        ? LISTENING_DEFAULT_DURATION_MINUTES
        : DEFAULT_DRAFT_METADATA.duration
);

const isPointerOutsideDialog = (event: PointerEvent, dialog: HTMLDialogElement): boolean => {
    const rect = dialog.getBoundingClientRect();
    return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
    );
};

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

export interface TestCreationModalProps {
    /** Whether the modal is opened */
    opened: boolean;
    /** Callback when modal is closed */
    onClose: () => void;
    /** Optional initial step (for resuming) */
    initialStep?: ModalStep;
    /** Optional initial data (for resuming) */
    initialData?: Partial<ModalStepData>;
    /** Optional feature/action tracking bridge from the host page */
    onAction?: (actionName: string, metadata?: Record<string, unknown>) => void;
    /** Starts the Reading V2 draft-master flow from existing published Reading Passages. */
    onCreateReadingV2FromExistingPassages?: (metadata: ReadingV2ExistingPassagesInitialMetadata) => void;
}

export interface ReadingV2ExistingPassagesInitialMetadata {
    readonly title: string;
    readonly durationMinutes: number;
    readonly difficulty?: string;
    readonly targetBand?: string;
    readonly description: string;
    readonly tags: readonly string[];
    readonly ownerId?: string;
    readonly provenanceSummary: string;
    readonly primaryTestTypeId?: string;
    readonly testTypeIds: readonly string[];
}

const READING_V2_AUTO_IMPORT_DIAG_PREFIX = '[Diag][ReadingV2AutoImport]';
const READING_V2_AUTO_ACTIVE_PIPELINE_LANE: ReadingV2AutoPipelineLane = 'v4-full-doc';
const READING_V2_AUTO_SECRET_PATTERN = /\b(?:AIza[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{12,})\b/g;
const READING_V2_AUTO_WINDOWS_PATH_PATTERN = /[A-Z]:\\[^:\n\r"]+/g;

const sanitizeReadingV2AutoDiagString = (value: string): string =>
    value
        .replace(READING_V2_AUTO_SECRET_PATTERN, '[redacted-key]')
        .replace(READING_V2_AUTO_WINDOWS_PATH_PATTERN, '[redacted-windows-path]');

const sanitizeReadingV2AutoDiagValue = (value: unknown): unknown => {
    if (typeof value === 'string') {
        return sanitizeReadingV2AutoDiagString(value);
    }

    if (Array.isArray(value)) {
        return value.map(sanitizeReadingV2AutoDiagValue);
    }

    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value as Record<string, unknown>)
                .map(([key, nested]) => [key, sanitizeReadingV2AutoDiagValue(nested)])
        );
    }

    return value;
};

const sanitizeReadingV2AutoDiagnostics = (
    diagnostics: readonly ReadingV2AutoImportDiagnostic[]
): readonly ReadingV2AutoImportDiagnostic[] =>
    diagnostics.map((diagnostic) => ({
        ...diagnostic,
        message: sanitizeReadingV2AutoDiagString(diagnostic.message),
    }));

const readingV2AutoDiagnosticLogDetails = (
    diagnostics: readonly ReadingV2AutoImportDiagnostic[]
): readonly Record<string, unknown>[] =>
    diagnostics.slice(0, 12).map((diagnostic) => ({
        code: diagnostic.code,
        severity: diagnostic.severity,
        message: diagnostic.message,
        passageNumber: diagnostic.passageNumber,
        questionNumber: diagnostic.questionNumber,
        stage: diagnostic.stage,
        groupRange: diagnostic.groupRange,
        sourceRange: diagnostic.sourceRange,
        verifierIssueCodes: diagnostic.verifierIssueCodes,
        repairScopes: diagnostic.repairScopes,
        providerResult: diagnostic.providerResult,
        verifierResult: diagnostic.verifierResult,
    }));

const logReadingV2AutoImportDiag = (event: string, payload: Record<string, unknown>): void => {
    if (!import.meta.env.DEV || import.meta.env.MODE === 'test') {
        return;
    }

    console.log(`${READING_V2_AUTO_IMPORT_DIAG_PREFIX} ${event}`, sanitizeReadingV2AutoDiagValue(payload));
};

interface ReadingV2AutoDiagnosticLogEntry {
    timestamp: string;
    event: string;
    payload: unknown;
}

interface StepConfig {
    id: ModalStep;
    label: string;
    description: string;
    icon: React.ReactNode;
}

// ═══════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════

const STEP_CONFIGS: StepConfig[] = [
    {
        id: 'type',
        label: 'Test Type',
        description: 'Choose the exam format',
        icon: <IconClipboardList size={18} aria-hidden="true" />,
    },
    {
        id: 'skill',
        label: 'Skill',
        description: 'Select the skill to test',
        icon: <IconTarget size={18} aria-hidden="true" />,
    },
    {
        id: 'metadata',
        label: 'Details',
        description: 'Add test information',
        icon: <IconFileDescription size={18} aria-hidden="true" />,
    },
];

/** Writing-specific step configs */
const WRITING_STEP_CONFIGS: StepConfig[] = [
    {
        id: 'type',
        label: 'Test Type',
        description: 'Choose the exam format',
        icon: <IconClipboardList size={18} aria-hidden="true" />,
    },
    {
        id: 'skill',
        label: 'Skill',
        description: 'Select the skill to test',
        icon: <IconTarget size={18} aria-hidden="true" />,
    },
    {
        id: 'writing-metadata',
        label: 'Details',
        description: 'Add test information',
        icon: <IconFileDescription size={18} aria-hidden="true" />,
    },
    {
        id: 'writing-format',
        label: 'Format',
        description: 'Choose test format',
        icon: <IconLayoutGrid size={18} aria-hidden="true" />,
    },
    {
        id: 'writing-content',
        label: 'Content',
        description: 'Add prompts & tasks',
        icon: <IconPencil size={18} aria-hidden="true" />,
    },
];

/** Reading V2-specific entry configs */
const READING_V2_STEP_CONFIGS: StepConfig[] = [
    {
        id: 'type',
        label: 'Test Type',
        description: 'Choose the exam format',
        icon: <IconClipboardList size={18} aria-hidden="true" />,
    },
    {
        id: 'skill',
        label: 'Skill',
        description: 'Select the skill to test',
        icon: <IconTarget size={18} aria-hidden="true" />,
    },
    {
        id: 'metadata',
        label: 'Details',
        description: 'Add Reading V2 information',
        icon: <IconFileDescription size={18} aria-hidden="true" />,
    },
    {
        id: 'reading-v2-start',
        label: 'Start',
        description: 'Choose how to build the test',
        icon: <IconBook2 size={18} aria-hidden="true" />,
    },
    {
        id: 'reading-v2-import',
        label: 'Paste Import',
        description: 'Prepare source text and answer key',
        icon: <IconFileImport size={18} aria-hidden="true" />,
    },
    {
        id: 'reading-v2-auto',
        label: 'Auto',
        description: 'Generate a source-verified Auto V4 draft',
        icon: <IconSparkles size={18} aria-hidden="true" />,
    },
];

/** Listening-specific entry configs */
const LISTENING_STEP_CONFIGS: StepConfig[] = [
    {
        id: 'type',
        label: 'Test Type',
        description: 'Choose the exam format',
        icon: <IconClipboardList size={18} aria-hidden="true" />,
    },
    {
        id: 'skill',
        label: 'Skill',
        description: 'Select the skill to test',
        icon: <IconTarget size={18} aria-hidden="true" />,
    },
    {
        id: 'metadata',
        label: 'Details',
        description: 'Add Listening information',
        icon: <IconFileDescription size={18} aria-hidden="true" />,
    },
    {
        id: 'listening-mode',
        label: 'Mode',
        description: 'Choose how to build the test',
        icon: <IconHeadphones size={18} aria-hidden="true" />,
    },
    {
        id: 'listening-builder',
        label: 'Build',
        description: 'Upload audio, add questions, and publish',
        icon: <IconHeadset size={18} aria-hidden="true" />,
    },
];

const DEFAULT_THCS_STEP_CONFIGS: WizardStep[] = [
    { label: 'Test Setup', icon: '1' },
    { label: 'Build Test', icon: '2' },
    { label: 'Answer Key', icon: '3' },
    { label: 'Review & Publish', icon: '4' },
];

const THCS_HEADER_ICONS: React.ReactNode[] = [
    <IconClipboardList key="setup" size={18} aria-hidden="true" />,
    <IconPencil key="build" size={18} aria-hidden="true" />,
    <IconKey key="key" size={18} aria-hidden="true" />,
    <IconCheck key="review" size={18} aria-hidden="true" />,
];

/** Default writing task fields */
const DEFAULT_WRITING_TASK1: WritingTaskFields = {
    taskType: 'line-graph',
    promptText: '',
    wordMinimum: 150,
    recommendedTimeMinutes: 20,
    showModelAnswerToStudent: false,
};

const DEFAULT_WRITING_TASK2: WritingTaskFields = {
    taskType: 'opinion',
    promptText: '',
    wordMinimum: 250,
    recommendedTimeMinutes: 40,
    showModelAnswerToStudent: false,
};

const createDefaultWritingTitle = (): string => {
    const now = new Date();
    const month = now.toLocaleString('en-US', { month: 'long' });
    return `IELTS Writing Test - ${month} ${now.getFullYear()}`;
};

// ═══════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════

const TestCreationModal: React.FC<TestCreationModalProps> = ({
    opened,
    onClose,
    initialStep = 'type',
    initialData,
    onAction,
    onCreateReadingV2FromExistingPassages,
}) => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const titleId = useId();
    const closingInternallyRef = useRef(false);

    // ─── State ───────────────────────────────────────────────────
    const [currentStep, setCurrentStep] = useState<ModalStep>(initialStep);
    const [stepData, setStepData] = useState<ModalStepData>({
        ...INITIAL_MODAL_DATA,
        ...initialData,
    });
    const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
    const [showCloseConfirmation, setShowCloseConfirmation] = useState(false);
    const contentRef = useRef<HTMLDivElement>(null);

    const [isThcsFlow, setIsThcsFlow] = useState(false);
    const [thcsHasUnsavedChanges, setThcsHasUnsavedChanges] = useState(false);
    const [thcsStep, setThcsStep] = useState(0);
    const [thcsWideLayout, setThcsWideLayout] = useState(false);
    const [thcsExpandedLayout, setThcsExpandedLayout] = useState(false);
    const [thcsStepConfigs, setThcsStepConfigs] = useState<WizardStep[]>(DEFAULT_THCS_STEP_CONFIGS);
    const [readingV2ImportSource, setReadingV2ImportSource] = useState('');
    const [readingV2ImportError, setReadingV2ImportError] = useState<string | null>(null);
    const [readingV2PromptCopied, setReadingV2PromptCopied] = useState(false);
    const [readingV2PromptFallbackVisible, setReadingV2PromptFallbackVisible] = useState(false);
    const [readingV2AutoSource, setReadingV2AutoSource] = useState('');
    const [readingV2AutoError, setReadingV2AutoError] = useState<string | null>(null);
    const [readingV2AutoDiagnostics, setReadingV2AutoDiagnostics] = useState<readonly ReadingV2AutoImportDiagnostic[]>([]);
    const [readingV2AutoDiagnosticLogs, setReadingV2AutoDiagnosticLogs] = useState<readonly ReadingV2AutoDiagnosticLogEntry[]>([]);
    const [readingV2AutoLogsCopied, setReadingV2AutoLogsCopied] = useState(false);
    const [readingV2AutoProcessing, setReadingV2AutoProcessing] = useState(false);
    const readingV2AutoRequestIdRef = useRef(0);
    const { writeText: writeClipboardText } = useClipboard();

    // Listening-specific State
    const [listeningCreationMode, setListeningCreationMode] = useState<ListeningCreationMode>('image');
    const [listeningHasUnsavedChanges, setListeningHasUnsavedChanges] = useState(false);
    const [listeningBuilderHeader, setListeningBuilderHeader] = useState<ListeningBuilderHeaderState>({
        title: 'Audio',
        subtitle: 'Upload one file per section',
        step: 'audio',
        displayMode: 'image',
    });
    const [listeningBuilderHeaderActions, setListeningBuilderHeaderActions] = useState<React.ReactNode>(null);

    // ─── Writing-specific State ───────────────────────────────────
    const [writingMeta, setWritingMeta] = useState<WritingMetadataFields>({
        title: '',
        duration: 60,
    });
    const [writingFormat, setWritingFormat] = useState<WritingFormat | undefined>(undefined);
    const [writingTask1, setWritingTask1] = useState<WritingTaskFields>({ ...DEFAULT_WRITING_TASK1 });
    const [writingTask2, setWritingTask2] = useState<WritingTaskFields>({ ...DEFAULT_WRITING_TASK2 });
    const [writingPublishing, setWritingPublishing] = useState(false);
    const [writingSaving, setWritingSaving] = useState(false);
    const [writingDraftId, setWritingDraftId] = useState<string | undefined>(undefined);

    // ─── Step transition helper ──────────────────────────────────
    const scheduleStepTransition = useCallback((nextStep: ModalStep) => {
        setCurrentStep(nextStep);
    }, []);

    // ─── Derived State ───────────────────────────────────────────
    const isWritingFlow = stepData.skillType === 'writing';
    const isReadingV2Flow = stepData.skillType === 'reading-v2';
    const isListeningFlow = stepData.skillType === 'listening';
    const activeStepOrder = isWritingFlow
        ? WRITING_STEP_ORDER
        : isReadingV2Flow
            ? READING_V2_STEP_ORDER
            : isListeningFlow
                ? LISTENING_STEP_ORDER
                : (['type', 'skill', 'metadata'] as ModalStep[]);
    const activeStepConfigs = isWritingFlow
        ? WRITING_STEP_CONFIGS
        : isReadingV2Flow
            ? READING_V2_STEP_CONFIGS
            : isListeningFlow
                ? LISTENING_STEP_CONFIGS
                : STEP_CONFIGS;
    const currentStepIndex = activeStepOrder.indexOf(currentStep);
    const totalSteps = activeStepOrder.length;
    const currentStepConfig = activeStepConfigs.find((s) => s.id === currentStep);
    const isListeningBuilderStep = currentStep === 'listening-builder';

    // ─── Validation Logic ────────────────────────────────────────
    const canProceed = useCallback((): boolean => {
        switch (currentStep) {
            case 'type':
                return stepData.testType !== null;
            case 'skill':
                return stepData.skillType !== null;
            case 'metadata':
                return (stepData.metadata?.title?.trim().length ?? 0) > 0;
            case 'writing-metadata':
                return writingMeta.title.trim().length > 0 && writingMeta.duration > 0;
            case 'writing-format':
                return writingFormat !== undefined;
            case 'writing-content': {
                if (writingFormat === 'task1-only') return writingTask1.promptText.trim().length > 0;
                if (writingFormat === 'task2-only') return writingTask2.promptText.trim().length > 0;
                return writingTask1.promptText.trim().length > 0 && writingTask2.promptText.trim().length > 0;
            }
            default:
                return false;
        }
    }, [currentStep, stepData, writingMeta, writingFormat, writingTask1, writingTask2]);

    // ─── Navigation Handlers ─────────────────────────────────────
    const handleBack = useCallback(() => {
        if (currentStep === 'reading-v2-auto') {
            scheduleStepTransition('reading-v2-start');
            return;
        }

        const prevIndex = currentStepIndex - 1;
        const prevStep = activeStepOrder[prevIndex];
        if (prevIndex >= 0 && prevStep) {
            scheduleStepTransition(prevStep);
        }
    }, [currentStep, currentStepIndex, activeStepOrder, scheduleStepTransition]);

    const handleNext = useCallback(() => {
        const nextIndex = currentStepIndex + 1;
        const nextStep = activeStepOrder[nextIndex];
        if (canProceed() && nextIndex < totalSteps && nextStep) {
            scheduleStepTransition(nextStep);
        }
    }, [canProceed, currentStepIndex, totalSteps, activeStepOrder, scheduleStepTransition]);

    // ─── Step Data Handlers ──────────────────────────────────────
    const updateStepData = useCallback((updates: Partial<ModalStepData>, options?: { markDirty?: boolean }) => {
        setStepData((prev) => ({ ...prev, ...updates }));
        if (options?.markDirty !== false) {
            setHasUnsavedChanges(true);
        }
    }, []);

    const metadataIsEffectivelyPristine = useCallback(() => {
        const metadata = stepData.metadata || {};
        const expectedTitle = stepData.testType && stepData.skillType
            ? generateDefaultTitle(stepData.testType, stepData.skillType)
            : '';
        const expectedDuration = getDefaultMetadataDuration(stepData.skillType);
        const title = metadata.title?.trim() || '';

        if (hasOwn(metadata, 'title') && title !== expectedTitle) {
            return false;
        }

        if (hasOwn(metadata, 'duration')
            && metadata.duration !== undefined
            && metadata.duration !== expectedDuration) {
            return false;
        }

        if (stepData.format !== INITIAL_MODAL_DATA.format) {
            return false;
        }

        const optionalFields: Array<keyof DraftMetadata> = [
            'targetBand',
            'cefrLevel',
            'difficulty',
            'description',
            'tags',
        ];

        return optionalFields.every((field) => !hasMeaningfulMetadataValue(metadata[field]));
    }, [
        stepData.format,
        stepData.metadata,
        stepData.skillType,
        stepData.testType,
    ]);

    const handleTypeSelect = useCallback((testType: TestType) => {
        if (testType === 'THCS-THPT') {
            updateStepData({ testType }, { markDirty: false });
            setIsThcsFlow(true);
            setThcsHasUnsavedChanges(false);
            return;
        }
        updateStepData({ testType }, { markDirty: false });
        scheduleStepTransition('skill');
    }, [scheduleStepTransition, updateStepData]);

    const handleSkillSelect = useCallback((skillType: SkillType, explicitTestType?: TestType) => {
        const resolvedTestType = explicitTestType ?? stepData.testType ?? 'IELTS';

        if (skillType === 'reading-v2') {
            const nextMetadata = {
                ...stepData.metadata,
                title: stepData.metadata?.title || generateDefaultTitle(resolvedTestType, skillType),
            };
            updateStepData({ testType: resolvedTestType, skillType, metadata: nextMetadata }, { markDirty: false });
            onAction?.('selectReadingV2Skill', { testType: resolvedTestType });
            scheduleStepTransition('metadata');
            return;
        }

        if (skillType === 'listening') {
            const nextMetadata = {
                ...stepData.metadata,
                title: stepData.metadata?.title || generateDefaultTitle(resolvedTestType, skillType),
            };
            updateStepData({ testType: resolvedTestType, skillType, metadata: nextMetadata }, { markDirty: false });
            onAction?.('selectListeningSkill', { testType: resolvedTestType });
            scheduleStepTransition('metadata');
            return;
        }

        updateStepData({ testType: resolvedTestType, skillType }, { markDirty: false });

        if (skillType === 'writing') {
            setWritingMeta((prev) => ({
                ...prev,
                title: prev.title || createDefaultWritingTitle(),
            }));
            scheduleStepTransition('writing-metadata');
            return;
        }

        const defaultTitle = generateDefaultTitle(resolvedTestType, skillType);
        updateStepData({ testType: resolvedTestType, metadata: { title: defaultTitle } }, { markDirty: false });
        scheduleStepTransition('metadata');
    }, [updateStepData, onAction, scheduleStepTransition, stepData.metadata, stepData.testType]);

    const createReadingV2InitialMetadata = useCallback((overrides?: {
        testType?: TestType | null;
        metadata?: Partial<DraftMetadata>;
    }) => {
        const resolvedTestType = overrides?.testType ?? stepData.testType ?? 'IELTS';
        const metadata = overrides?.metadata ?? stepData.metadata ?? {};
        const testTypeIds = resolveMaterialTestTypeIdsFromLegacyTestType(resolvedTestType);

        return {
            title: metadata.title || generateDefaultTitle(resolvedTestType, 'reading-v2'),
            durationMinutes: metadata.duration || DEFAULT_DRAFT_METADATA.duration,
            difficulty: metadata.difficulty?.toLowerCase(),
            targetBand: metadata.targetBand ? `Band ${metadata.targetBand}` : undefined,
            description: metadata.description || '',
            tags: metadata.tags || [],
            ownerId: user?.uid,
            provenanceSummary: 'Started from Test Creation Modal metadata step',
            primaryTestTypeId: testTypeIds[0],
            testTypeIds,
        };
    }, [stepData.metadata, stepData.testType, user?.uid]);

    const createListeningInitialMetadata = useCallback((overrides?: {
        testType?: TestType | null;
        metadata?: Partial<DraftMetadata>;
    }): ListeningBuilderMetadataInput => {
        const resolvedTestType = overrides?.testType ?? stepData.testType ?? 'IELTS';
        const metadata = overrides?.metadata ?? stepData.metadata ?? {};
        const difficulty: ListeningBuilderDifficulty = metadata.difficulty === 'Beginner'
            || metadata.difficulty === 'Intermediate'
            || metadata.difficulty === 'Advanced'
            ? metadata.difficulty
            : 'Intermediate';

        return {
            title: metadata.title || generateDefaultTitle(resolvedTestType, 'listening'),
            type: resolvedTestType === 'IELTS' ? 'IELTS' : 'Custom',
            skill: 'Listening',
            duration: metadata.duration || LISTENING_DEFAULT_DURATION_MINUTES,
            difficulty,
            description: metadata.description || '',
            tags: metadata.tags || [],
            targetBand: metadata.targetBand || '',
        };
    }, [stepData.metadata, stepData.testType]);

    const handleListeningStart = useCallback((displayMode: ListeningCreationMode, explicitTestType?: TestType) => {
        const resolvedTestType = explicitTestType ?? stepData.testType ?? 'IELTS';
        const nextMetadata = explicitTestType
            ? {
                ...stepData.metadata,
                title: stepData.metadata?.title || generateDefaultTitle(resolvedTestType, 'listening'),
                duration: stepData.metadata?.duration || LISTENING_DEFAULT_DURATION_MINUTES,
            }
            : stepData.metadata;

        if (explicitTestType) {
            updateStepData({ testType: resolvedTestType, skillType: 'listening', metadata: nextMetadata }, { markDirty: false });
        }

        const initialMetadata = createListeningInitialMetadata({
            testType: resolvedTestType,
            metadata: nextMetadata,
        });

        onAction?.('startListeningCreationMode', {
            source: 'test_creation_modal',
            testType: resolvedTestType,
            displayMode,
            titleLength: initialMetadata.title.length,
            durationMinutes: initialMetadata.duration,
        });
        setListeningCreationMode(displayMode);
        setListeningBuilderHeader({
            title: 'Audio',
            subtitle: 'Upload one file per section',
            step: 'audio',
            displayMode,
        });
        setListeningBuilderHeaderActions(null);
        setListeningHasUnsavedChanges(false);
        scheduleStepTransition('listening-builder');
    }, [createListeningInitialMetadata, onAction, scheduleStepTransition, stepData.metadata, stepData.testType, updateStepData]);

    const handleStartListeningV2Studio = useCallback((explicitTestType?: TestType) => {
        const resolvedTestType = explicitTestType ?? stepData.testType ?? 'IELTS';
        const initialMetadata = createListeningInitialMetadata({ testType: resolvedTestType });
        onAction?.('startListeningCreationMode', {
            source: 'test_creation_modal',
            testType: resolvedTestType,
            displayMode: 'listening-v2-studio',
            titleLength: initialMetadata.title.length,
            durationMinutes: initialMetadata.duration,
        });
        onClose();
        navigate(buildRoute('TEACHER_LISTENING_V2_CREATE'), {
            state: { initialMetadata },
        });
    }, [createListeningInitialMetadata, navigate, onAction, onClose, stepData.testType]);

    const appendReadingV2AutoDiagnosticLog = useCallback((event: string, payload: Record<string, unknown>) => {
        setReadingV2AutoDiagnosticLogs((prev) => [
            ...prev,
            {
                timestamp: new Date().toISOString(),
                event,
                payload: sanitizeReadingV2AutoDiagValue(payload),
            },
        ].slice(-250));
    }, []);

    const copyReadingV2AutoDiagnosticLogs = useCallback(async () => {
        const sourceText = readingV2AutoSource.trim();
        const payload = {
            version: 1,
            copiedAt: new Date().toISOString(),
            surface: 'test_creation_modal.reading_v2_auto',
            state: {
                currentStep,
                processing: readingV2AutoProcessing,
                hasError: Boolean(readingV2AutoError),
                sourceLength: sourceText.length,
                sourceLineCount: sourceText ? sourceText.split('\n').filter((line) => line.trim()).length : 0,
                diagnosticCount: readingV2AutoDiagnostics.length,
                requestId: readingV2AutoRequestIdRef.current,
                testType: stepData.testType,
                titleLength: createReadingV2InitialMetadata().title.length,
            },
            error: readingV2AutoError ? sanitizeReadingV2AutoDiagString(readingV2AutoError) : null,
            diagnostics: readingV2AutoDiagnostics,
            events: readingV2AutoDiagnosticLogs,
        };
        const copied = await writeClipboardText(JSON.stringify(payload, null, 2));

        appendReadingV2AutoDiagnosticLog(copied ? 'diagnostic_logs_copied' : 'diagnostic_logs_copy_failed', {
            eventCount: readingV2AutoDiagnosticLogs.length,
            diagnosticCount: readingV2AutoDiagnostics.length,
        });
        onAction?.('copyReadingV2AutoDiagnostics', {
            source: 'test_creation_modal',
            testType: stepData.testType,
            outcome: copied ? 'success' : 'failure',
            eventCount: readingV2AutoDiagnosticLogs.length,
            diagnosticCount: readingV2AutoDiagnostics.length,
        });

        if (copied) {
            setReadingV2AutoLogsCopied(true);
            window.setTimeout(() => setReadingV2AutoLogsCopied(false), 2000);
        }
    }, [
        appendReadingV2AutoDiagnosticLog,
        createReadingV2InitialMetadata,
        currentStep,
        onAction,
        readingV2AutoDiagnostics,
        readingV2AutoDiagnosticLogs,
        readingV2AutoError,
        readingV2AutoProcessing,
        readingV2AutoSource,
        stepData.testType,
        writeClipboardText,
    ]);

    const handleReadingV2Start = useCallback((mode: ReadingV2StartMode, explicitTestType?: TestType) => {
        const resolvedTestType = explicitTestType ?? stepData.testType ?? 'IELTS';
        const nextMetadata = explicitTestType
            ? {
                ...stepData.metadata,
                title: stepData.metadata?.title || generateDefaultTitle(resolvedTestType, 'reading-v2'),
            }
            : stepData.metadata;

        if (explicitTestType) {
            updateStepData({ testType: resolvedTestType, skillType: 'reading-v2', metadata: nextMetadata }, { markDirty: false });
        }

        const initialMetadata = createReadingV2InitialMetadata({
            testType: resolvedTestType,
            metadata: nextMetadata,
        });

        if (mode === 'create-from-existing-passages') {
            onAction?.('startReadingV2ExistingPassages', {
                source: 'test_creation_modal',
                testType: resolvedTestType,
                titleLength: initialMetadata.title.length,
                durationMinutes: initialMetadata.durationMinutes,
            });
            onClose();
            onCreateReadingV2FromExistingPassages?.(initialMetadata);
            return;
        }

        if (mode === 'create-from-import') {
            onAction?.('startReadingV2Import', {
                source: 'test_creation_modal',
                testType: resolvedTestType,
                titleLength: initialMetadata.title.length,
                durationMinutes: initialMetadata.durationMinutes,
            });
            setReadingV2ImportError(null);
            setReadingV2PromptFallbackVisible(false);
            scheduleStepTransition('reading-v2-import');
            return;
        }

        if (mode === 'create-from-auto') {
            onAction?.('startReadingV2AutoImport', {
                source: 'test_creation_modal',
                testType: resolvedTestType,
                titleLength: initialMetadata.title.length,
                durationMinutes: initialMetadata.durationMinutes,
            });
            setReadingV2AutoError(null);
            setReadingV2AutoDiagnostics([]);
            setReadingV2AutoDiagnosticLogs([]);
            setReadingV2AutoLogsCopied(false);
            setReadingV2AutoProcessing(false);
            scheduleStepTransition('reading-v2-auto');
            return;
        }

        onAction?.('startReadingV2Blank', {
            source: 'test_creation_modal',
            testType: resolvedTestType,
            titleLength: initialMetadata.title.length,
            durationMinutes: initialMetadata.durationMinutes,
        });
        onClose();
        navigate(buildRoute('TEACHER_READING_V2_CREATE'), {
            state: {
                entryPoint: 'test-creation-modal',
                testType: resolvedTestType,
                skill: 'Reading V2',
                startMode: mode,
                initialMetadata,
            },
        });
    }, [
        createReadingV2InitialMetadata,
        navigate,
        onAction,
        onClose,
        onCreateReadingV2FromExistingPassages,
        scheduleStepTransition,
        stepData.metadata,
        stepData.testType,
        updateStepData,
    ]);

    const handleDirectWritingFormat = useCallback((format: WritingFormat) => {
        updateStepData({ testType: 'IELTS', skillType: 'writing' }, { markDirty: false });
        setWritingMeta((prev) => ({
            ...prev,
            title: prev.title || createDefaultWritingTitle(),
        }));
        setWritingFormat(format);
        scheduleStepTransition('writing-content');
    }, [scheduleStepTransition, updateStepData]);

    const handleCopyReadingV2ImportPrompt = useCallback(async () => {
        const copied = await writeClipboardText(READING_V2_EXTERNAL_AI_PROMPT);

        if (copied) {
            setReadingV2PromptCopied(true);
            setReadingV2ImportError(null);
            setReadingV2PromptFallbackVisible(false);
            onAction?.('copyReadingV2ImportPrompt', {
                source: 'test_creation_modal',
                testType: stepData.testType,
                outcome: 'success',
            });
            window.setTimeout(() => setReadingV2PromptCopied(false), 2000);
            return;
        }

        setReadingV2PromptFallbackVisible(true);
        setReadingV2ImportError('Copy failed. Select and copy the prompt shown below.');
        onAction?.('copyReadingV2ImportPrompt', {
            source: 'test_creation_modal',
            testType: stepData.testType,
            outcome: 'failure',
        });
    }, [onAction, stepData.testType, writeClipboardText]);

    const handleClearReadingV2ImportSetup = useCallback(() => {
        setReadingV2ImportSource('');
        setReadingV2ImportError(null);
        setReadingV2PromptCopied(false);
        setReadingV2PromptFallbackVisible(false);
        setHasUnsavedChanges(false);
        onAction?.('clearReadingV2ImportSetup', {
            source: 'test_creation_modal',
            testType: stepData.testType,
        });
    }, [onAction, stepData.testType]);

    const handleClearReadingV2AutoImportSetup = useCallback(() => {
        setReadingV2AutoSource('');
        setReadingV2AutoError(null);
        setReadingV2AutoDiagnostics([]);
        setReadingV2AutoDiagnosticLogs([]);
        setReadingV2AutoLogsCopied(false);
        setHasUnsavedChanges(false);
        onAction?.('clearReadingV2AutoImportSetup', {
            source: 'test_creation_modal',
            testType: stepData.testType,
        });
    }, [onAction, stepData.testType]);

    const handleReadingV2ImportParse = useCallback(() => {
        const sourceText = readingV2ImportSource.trim();

        if (!sourceText) {
            setReadingV2ImportError('Paste passages and questions before opening Studio review.');
            return;
        }

        const initialMetadata = createReadingV2InitialMetadata();
        const initialImportCandidate = createReadingV2ImportCandidateFromText({
            text: sourceText,
            sourceKind: 'pasted-text',
        });

        onAction?.('parseReadingV2ImportSetup', {
            source: 'test_creation_modal',
            testType: stepData.testType,
            titleLength: initialMetadata.title.length,
            sourceLength: sourceText.length,
        });
        onClose();
        navigate(buildRoute('TEACHER_READING_V2_IMPORT'), {
            state: {
                entryPoint: 'test-creation-modal',
                testType: stepData.testType,
                skill: 'Reading V2',
                startMode: 'create-from-import',
                initialMetadata,
                initialImportCandidate,
            },
        });
    }, [
        createReadingV2InitialMetadata,
        navigate,
        onAction,
        onClose,
        readingV2ImportSource,
        stepData.testType,
    ]);

    const handleReadingV2AutoImportParse = useCallback(async () => {
        const sourceText = readingV2AutoSource.trim();

        if (!sourceText) {
            setReadingV2AutoError('Paste raw Reading test text before using Auto.');
            setReadingV2AutoDiagnostics([]);
            appendReadingV2AutoDiagnosticLog('blocked_empty_input', {
                source: 'test_creation_modal',
                testType: stepData.testType,
            });
            logReadingV2AutoImportDiag('blocked_empty_input', {
                source: 'test_creation_modal',
                testType: stepData.testType,
            });
            return;
        }

        const initialMetadata = createReadingV2InitialMetadata();
        const requestId = readingV2AutoRequestIdRef.current + 1;
        const providerLabel = 'auto-v4';
        const autoImportOptions = {
            onDiagnosticEvent: appendReadingV2AutoDiagnosticLog,
        };
        readingV2AutoRequestIdRef.current = requestId;
        setReadingV2AutoProcessing(true);
        setReadingV2AutoError(null);
        setReadingV2AutoDiagnostics([]);
        appendReadingV2AutoDiagnosticLog('submit_requested', {
            requestId,
            source: 'test_creation_modal',
            testType: stepData.testType,
            titleLength: initialMetadata.title.length,
            sourceLength: sourceText.length,
            provider: providerLabel,
            pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
        });
        logReadingV2AutoImportDiag('submit_requested', {
            requestId,
            source: 'test_creation_modal',
            testType: stepData.testType,
            titleLength: initialMetadata.title.length,
            sourceLength: sourceText.length,
            provider: providerLabel,
            pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
        });
        onAction?.('submitReadingV2AutoImport', {
            source: 'test_creation_modal',
            testType: stepData.testType,
            titleLength: initialMetadata.title.length,
            sourceLength: sourceText.length,
            provider: providerLabel,
            pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
        });

        try {
            const result = await generateReadingV2AutoImportCandidate({
                rawTestText: sourceText,
                sourceName: initialMetadata.title || 'Auto V4 import',
            }, autoImportOptions);

            if (readingV2AutoRequestIdRef.current !== requestId) {
                appendReadingV2AutoDiagnosticLog('stale_result_ignored', {
                    requestId,
                    activeRequestId: readingV2AutoRequestIdRef.current,
                });
                logReadingV2AutoImportDiag('stale_result_ignored', {
                    requestId,
                    activeRequestId: readingV2AutoRequestIdRef.current,
                });
                return;
            }

            const safeDiagnostics = sanitizeReadingV2AutoDiagnostics(result.diagnostics);
            setReadingV2AutoProcessing(false);
            setReadingV2AutoDiagnostics(safeDiagnostics);
            const safeResultError = result.success
                ? null
                : sanitizeReadingV2AutoDiagString(result.error ?? 'Auto V4 import failed');
            appendReadingV2AutoDiagnosticLog('submit_result', {
                requestId,
                success: result.success,
                reviewStatus: result.reviewStatus ?? (result.success ? 'ready' : 'blocked'),
                provider: result.provider,
                model: result.model,
                pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
                diagnosticCount: safeDiagnostics.length,
                blockingDiagnosticCount: safeDiagnostics.filter((diagnostic) => diagnostic.severity === 'error').length,
                reviewDiagnosticCount: safeDiagnostics.filter((diagnostic) => diagnostic.severity === 'warning').length,
                diagnosticDetails: readingV2AutoDiagnosticLogDetails(safeDiagnostics),
                error: safeResultError,
                passageCount: result.success ? result.passageCount : undefined,
                questionCount: result.success ? result.questionCount : undefined,
            });
            logReadingV2AutoImportDiag('submit_result', {
                requestId,
                success: result.success,
                reviewStatus: result.reviewStatus ?? (result.success ? 'ready' : 'blocked'),
                provider: result.provider,
                model: result.model,
                pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
                diagnosticCount: safeDiagnostics.length,
                blockingDiagnosticCount: safeDiagnostics.filter((diagnostic) => diagnostic.severity === 'error').length,
                reviewDiagnosticCount: safeDiagnostics.filter((diagnostic) => diagnostic.severity === 'warning').length,
                diagnosticDetails: readingV2AutoDiagnosticLogDetails(safeDiagnostics),
                error: safeResultError,
                passageCount: result.success ? result.passageCount : undefined,
                questionCount: result.success ? result.questionCount : undefined,
            });

            if (!result.success) {
                setReadingV2AutoError(safeResultError);
                appendReadingV2AutoDiagnosticLog('submit_failed', {
                    requestId,
                    error: safeResultError,
                    diagnosticCount: safeDiagnostics.length,
                    diagnosticCodes: safeDiagnostics.map((diagnostic) => diagnostic.code),
                    diagnosticDetails: readingV2AutoDiagnosticLogDetails(safeDiagnostics),
                });
                logReadingV2AutoImportDiag('submit_failed', {
                    requestId,
                    error: safeResultError,
                    diagnosticCount: safeDiagnostics.length,
                    diagnosticCodes: safeDiagnostics.map((diagnostic) => diagnostic.code),
                    diagnosticDetails: readingV2AutoDiagnosticLogDetails(safeDiagnostics),
                });
                onAction?.('failReadingV2AutoImport', {
                    source: 'test_creation_modal',
                    testType: stepData.testType,
                    provider: result.provider,
                    pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
                    error: safeResultError,
                    diagnosticCount: safeDiagnostics.length,
                });
                return;
            }

            onAction?.('completeReadingV2AutoImport', {
                source: 'test_creation_modal',
                testType: stepData.testType,
                provider: result.provider,
                model: result.model,
                pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
                passageCount: result.passageCount,
                questionCount: result.questionCount,
                diagnosticCount: safeDiagnostics.length,
                answerKeyDetected: Boolean(result.answerKeyText),
            });
            appendReadingV2AutoDiagnosticLog('submit_completed', {
                requestId,
                reviewStatus: result.reviewStatus ?? 'ready',
                pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
                passageCount: result.passageCount,
                questionCount: result.questionCount,
                diagnosticCount: safeDiagnostics.length,
                blockingDiagnosticCount: safeDiagnostics.filter((diagnostic) => diagnostic.severity === 'error').length,
                reviewDiagnosticCount: safeDiagnostics.filter((diagnostic) => diagnostic.severity === 'warning').length,
                diagnosticDetails: readingV2AutoDiagnosticLogDetails(safeDiagnostics),
                answerKeyDetected: Boolean(result.answerKeyText),
            });
            logReadingV2AutoImportDiag('submit_completed', {
                requestId,
                reviewStatus: result.reviewStatus ?? 'ready',
                pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
                passageCount: result.passageCount,
                questionCount: result.questionCount,
                diagnosticCount: safeDiagnostics.length,
                blockingDiagnosticCount: safeDiagnostics.filter((diagnostic) => diagnostic.severity === 'error').length,
                reviewDiagnosticCount: safeDiagnostics.filter((diagnostic) => diagnostic.severity === 'warning').length,
                diagnosticDetails: readingV2AutoDiagnosticLogDetails(safeDiagnostics),
                answerKeyDetected: Boolean(result.answerKeyText),
            });
            onClose();
            navigate(buildRoute('TEACHER_READING_V2_IMPORT'), {
                state: {
                    entryPoint: 'test-creation-modal',
                    testType: stepData.testType,
                    skill: 'Reading V2',
                    startMode: 'create-from-auto',
                    initialMetadata: {
                        ...initialMetadata,
                        provenanceSummary: 'Generated from Auto V4 source-verified import in Test Creation Modal',
                    },
                    initialImportCandidate: result.candidate,
                },
            });
        } catch (error) {
            if (readingV2AutoRequestIdRef.current !== requestId) {
                appendReadingV2AutoDiagnosticLog('stale_exception_ignored', {
                    requestId,
                    activeRequestId: readingV2AutoRequestIdRef.current,
                });
                logReadingV2AutoImportDiag('stale_exception_ignored', {
                    requestId,
                    activeRequestId: readingV2AutoRequestIdRef.current,
                });
                return;
            }

            const message = error instanceof Error
                ? sanitizeReadingV2AutoDiagString(error.message)
                : 'Auto V4 import failed.';
            setReadingV2AutoProcessing(false);
            setReadingV2AutoError(message);
            setReadingV2AutoDiagnostics([]);
            appendReadingV2AutoDiagnosticLog('submit_exception', {
                requestId,
                error: message,
            });
            logReadingV2AutoImportDiag('submit_exception', {
                requestId,
                error: message,
            });
            onAction?.('failReadingV2AutoImport', {
                source: 'test_creation_modal',
                testType: stepData.testType,
                provider: providerLabel,
                pipelineLane: READING_V2_AUTO_ACTIVE_PIPELINE_LANE,
                error: message,
            });
        }
    }, [
        appendReadingV2AutoDiagnosticLog,
        createReadingV2InitialMetadata,
        navigate,
        onAction,
        onClose,
        readingV2AutoSource,
        stepData.testType,
    ]);

    // ─── Close Handlers ──────────────────────────────────────────
    const isSetupSelectionOnlyStep = currentStep === 'type' || currentStep === 'skill';
    const isGeneratedMetadataOnlyStep = currentStep === 'metadata' && metadataIsEffectivelyPristine();
    const shouldConfirmClose = isThcsFlow
        ? thcsHasUnsavedChanges
        : (
            readingV2AutoProcessing
            || (isListeningBuilderStep && listeningHasUnsavedChanges)
            || (
                hasUnsavedChanges
                && currentStepIndex > 0
                && !isSetupSelectionOnlyStep
                && !isGeneratedMetadataOnlyStep
            )
        );
    const shouldConfirmCloseRef = useRef(shouldConfirmClose);
    shouldConfirmCloseRef.current = shouldConfirmClose;

    const handleCloseRequest = useCallback(() => {
        if (shouldConfirmClose) {
            setShowCloseConfirmation(true);
            return;
        }
        onClose();
    }, [onClose, shouldConfirmClose]);

    const resetModalState = useCallback(() => {
        setCurrentStep('type');
        setStepData({ ...INITIAL_MODAL_DATA });
        setHasUnsavedChanges(false);
        setIsThcsFlow(false);
        setThcsHasUnsavedChanges(false);
        setThcsStep(0);
        setThcsWideLayout(false);
        setThcsExpandedLayout(false);
        setThcsStepConfigs(DEFAULT_THCS_STEP_CONFIGS);
        setReadingV2ImportSource('');
        setReadingV2ImportError(null);
        setReadingV2PromptCopied(false);
        setReadingV2PromptFallbackVisible(false);
        setReadingV2AutoSource('');
        setReadingV2AutoError(null);
        setReadingV2AutoDiagnostics([]);
        setReadingV2AutoProcessing(false);
        setListeningCreationMode('image');
        setListeningBuilderHeader({
            title: 'Audio',
            subtitle: 'Upload one file per section',
            step: 'audio',
            displayMode: 'image',
        });
        setListeningBuilderHeaderActions(null);
        setListeningHasUnsavedChanges(false);
        readingV2AutoRequestIdRef.current += 1;
    }, []);

    const handleConfirmClose = useCallback(() => {
        setShowCloseConfirmation(false);
        resetModalState();
        onClose();
    }, [onClose, resetModalState]);

    const handleThcsFlowPublished = useCallback(() => {
        resetModalState();
        onClose();
    }, [onClose, resetModalState]);

    // ─── Native <dialog> Lifecycle ───────────────────────────────
    useLayoutEffect(() => {
        if (!opened) return;
        const dialog = dialogRef.current;
        if (!dialog) return;

        closingInternallyRef.current = false;
        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) {
                dialog.showModal();
            }
        } else {
            dialog.setAttribute('open', '');
        }

        return () => {
            closingInternallyRef.current = true;
            if (!dialog.open) return;
            if (typeof dialog.close === 'function') {
                dialog.close();
            } else {
                dialog.removeAttribute('open');
            }
        };
    }, [opened]);

    useEffect(() => {
        if (!opened) return;
        const dialog = dialogRef.current;
        if (!dialog) return;

        const handleCancel = (event: Event) => {
            event.preventDefault();
            handleCloseRequest();
        };

        const handleNativeClose = () => {
            if (closingInternallyRef.current || !dialog.isConnected || dialog.open) return;
            dialog.returnValue = '';
            onClose();
        };

        dialog.addEventListener('cancel', handleCancel);
        dialog.addEventListener('close', handleNativeClose);

        const supportsClosedBy =
            typeof HTMLDialogElement !== 'undefined' &&
            'closedBy' in HTMLDialogElement.prototype;

        let pressedOutside = false;
        const handlePointerDown = (event: PointerEvent) => {
            pressedOutside = isPointerOutsideDialog(event, dialog);
        };
        const handlePointerUp = (event: PointerEvent) => {
            if (pressedOutside && !shouldConfirmCloseRef.current && isPointerOutsideDialog(event, dialog)) {
                if (typeof dialog.close === 'function') {
                    dialog.close();
                } else {
                    dialog.removeAttribute('open');
                    onClose();
                }
            }
            pressedOutside = false;
        };

        if (!supportsClosedBy) {
            dialog.addEventListener('pointerdown', handlePointerDown);
            dialog.addEventListener('pointerup', handlePointerUp);
        }

        return () => {
            dialog.removeEventListener('cancel', handleCancel);
            dialog.removeEventListener('close', handleNativeClose);
            if (!supportsClosedBy) {
                dialog.removeEventListener('pointerdown', handlePointerDown);
                dialog.removeEventListener('pointerup', handlePointerUp);
            }
        };
    }, [opened, handleCloseRequest, onClose]);

    // ─── Reset on modal open ─────────────────────────────────────
    useEffect(() => {
        if (opened) {
            const initialWritingMetadata = initialData?.writingMetadata;
            const initialWritingFormat = initialData?.writingFormat;
            const initialWritingTasks = initialData?.writingTasks;
            setCurrentStep(initialStep);
            setStepData({ ...INITIAL_MODAL_DATA, ...initialData });
            setHasUnsavedChanges(false);
            setShowCloseConfirmation(false);
            setIsThcsFlow(false);
            setThcsHasUnsavedChanges(false);
            setThcsStep(0);
            setThcsWideLayout(false);
            setThcsExpandedLayout(false);
            setReadingV2ImportSource('');
            setReadingV2ImportError(null);
            setReadingV2PromptCopied(false);
            setReadingV2PromptFallbackVisible(false);
            setListeningCreationMode('image');
            setListeningBuilderHeader({
                title: 'Audio',
                subtitle: 'Upload one file per section',
                step: 'audio',
                displayMode: 'image',
            });
            setListeningBuilderHeaderActions(null);
            setListeningHasUnsavedChanges(false);
            setWritingMeta({
                title: initialWritingMetadata?.title || '',
                description: initialWritingMetadata?.description,
                duration: initialWritingMetadata?.duration || 60,
                difficulty: initialWritingMetadata?.difficulty,
                targetBand: initialWritingMetadata?.targetBand,
                tags: initialWritingMetadata?.tags,
            });
            setWritingFormat(initialWritingFormat);
            setWritingTask1({
                ...DEFAULT_WRITING_TASK1,
                ...(initialWritingTasks?.task1 || {}),
            });
            setWritingTask2({
                ...DEFAULT_WRITING_TASK2,
                ...(initialWritingTasks?.task2 || {}),
            });
            setWritingPublishing(false);
            setWritingSaving(false);
        }
    }, [opened, initialStep, initialData]);

    // ─── Progress Rail ───────────────────────────────────────────
    const renderProgressRail = (labels: string[], activeIndex: number) => {
        const clampedIndex = Math.max(0, activeIndex);
        const percent = labels.length > 0
            ? Math.round(((clampedIndex + 1) / labels.length) * 100)
            : 0;

        return (
            <div className="tm-progress-rail">
                <div className="tm-progress-track">
                    <div className="tm-progress-fill" style={{ width: `${percent}%` }} />
                </div>
                <ol className="tm-progress-dots" aria-label="Creation steps">
                    {labels.map((label, index) => {
                        const isActive = index === clampedIndex;
                        const isDone = index < clampedIndex;
                        return (
                            <li
                                key={`${label}-${index}`}
                                className={`tm-progress-dot ${
                                    isActive
                                        ? 'is-active'
                                        : isDone
                                            ? 'is-done'
                                            : ''
                                }`.trim()}
                                aria-current={isActive ? 'step' : undefined}
                                title={`Step ${index + 1}: ${label}`}
                            >
                                {index + 1}. {label}
                            </li>
                        );
                    })}
                </ol>
            </div>
        );
    };

    const THCS_STEP_LABELS = thcsStepConfigs.map((step) => step.label);

    const renderListeningBuilderNav = () => {
        const navSteps: Array<{ key: string; label: string; matches: ListeningBuilderStep[] }> = [
            { key: 'audio', label: 'Audio', matches: ['audio'] },
            { key: 'questions-images', label: 'Images', matches: ['questions-images'] },
            { key: 'questions', label: 'Answer key', matches: ['questions'] },
            { key: 'review', label: 'Review', matches: ['review'] },
        ];
        const activeIndex = Math.max(0, navSteps.findIndex((step) => step.matches.includes(listeningBuilderHeader.step)));

        return (
            <div
                aria-label="Listening builder steps"
                className="tm-seg"
                style={{ overflowX: 'auto', flexShrink: 0 }}
            >
                {navSteps.map((step, index) => {
                    const isActive = step.matches.includes(listeningBuilderHeader.step);
                    const isDone = index < activeIndex;
                    return (
                        <div
                            key={step.key}
                            aria-current={isActive ? 'step' : undefined}
                            className={`tm-seg__item ${isActive ? 'is-active' : ''}`.trim()}
                            style={{
                                cursor: 'default',
                                color: isDone ? 'var(--teacher-accent, #3f6a58)' : undefined,
                            }}
                        >
                            {step.label}
                        </div>
                    );
                })}
            </div>
        );
    };

    const getListeningVisibleStep = () => {
        if (!isListeningFlow) return null;

        const builderStepNumbers: Record<ListeningBuilderStep, number> = {
            'mode-select': 4,
            audio: 5,
            'questions-images': 6,
            questions: 7,
            review: 8,
        };

        if (isListeningBuilderStep) {
            return { current: builderStepNumbers[listeningBuilderHeader.step], total: 8 };
        }

        const modalStepNumbers: Partial<Record<ModalStep, number>> = {
            type: 1,
            skill: 2,
            metadata: 3,
            'listening-mode': 4,
        };

        return { current: modalStepNumbers[currentStep] ?? currentStepIndex + 1, total: 8 };
    };

    const renderHeader = () => {
        const listeningStep = getListeningVisibleStep();
        let subtitleText: string;
        if (isListeningBuilderStep) {
            subtitleText = `${listeningBuilderHeader.subtitle} - Step ${listeningStep?.current ?? currentStepIndex + 1} of ${listeningStep?.total ?? totalSteps}`;
        } else if (isListeningFlow && listeningStep) {
            subtitleText = `${currentStepConfig?.description} - Step ${listeningStep.current} of ${listeningStep.total}`;
        } else if (isThcsFlow) {
            subtitleText = `${THCS_STEP_LABELS[thcsStep] ?? 'Test Setup'} · Step ${thcsStep + 1} of 4`;
        } else {
            subtitleText = `${currentStepConfig?.description} - Step ${currentStepIndex + 1} of ${totalSteps}`;
        }

        const headerIcon = isListeningBuilderStep
            ? <IconHeadset size={18} aria-hidden="true" />
            : isThcsFlow
                ? (THCS_HEADER_ICONS[thcsStep] ?? <IconClipboardList size={18} aria-hidden="true" />)
                : currentStepConfig?.icon;

        return (
            <div className="tm-header" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div className="tm-header__lead">
                        <span
                            aria-hidden="true"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: 34,
                                height: 34,
                                borderRadius: 9,
                                background: 'var(--teacher-accent-soft, #e7f0e4)',
                                color: 'var(--teacher-accent, #3f6a58)',
                                flexShrink: 0,
                            }}
                        >
                            {headerIcon}
                        </span>
                        <div className="tm-header__titles">
                            <h2 id={titleId} className="tm-title">
                                {isListeningBuilderStep
                                    ? listeningBuilderHeader.title
                                    : isThcsFlow ? 'THCS-THPT Test' : currentStepConfig?.label}
                            </h2>
                            <p className="tm-subtitle">{subtitleText}</p>
                        </div>
                    </div>

                    <div className="tm-header__right">
                        {isListeningBuilderStep ? (
                            <>
                                {renderListeningBuilderNav()}
                                {listeningBuilderHeaderActions}
                            </>
                        ) : null}

                        <button
                            type="button"
                            className="tm-close-btn"
                            onClick={handleCloseRequest}
                            aria-label="Close modal"
                        >
                            <IconX size={18} aria-hidden="true" />
                        </button>
                    </div>
                </div>

                {isListeningBuilderStep
                    ? null
                    : isThcsFlow
                        ? renderProgressRail(THCS_STEP_LABELS, thcsStep)
                        : renderProgressRail(activeStepConfigs.map((step) => step.label), currentStepIndex)}
            </div>
        );
    };

    const renderStepContent = () => {
        if (isThcsFlow) {
            return (
                <THCSTestEditorSurface
                    presentation="embedded"
                    onExit={handleCloseRequest}
                    onPublished={handleThcsFlowPublished}
                    onDirtyChange={setThcsHasUnsavedChanges}
                    onStepChange={setThcsStep}
                    onWideLayoutChange={setThcsWideLayout}
                    onExpandedLayoutChange={setThcsExpandedLayout}
                    onStepConfigChange={setThcsStepConfigs}
                />
            );
        }

        const contentStyle: React.CSSProperties = isListeningBuilderStep ? {
            display: 'flex',
            flex: 1,
            flexDirection: 'column',
            minHeight: 0,
            overflow: 'hidden',
        } : {};

        switch (currentStep) {
            case 'type':
                return (
                    <div style={contentStyle}>
                        <TypeSelectionBranchStep
                            selectedType={stepData.testType}
                            onSelectType={handleTypeSelect}
                            onSelectSkill={(skill) => handleSkillSelect(skill, 'IELTS')}
                            onReadingV2DirectStart={(mode) => handleReadingV2Start(mode, 'IELTS')}
                            onListeningDirectV2Studio={() => handleStartListeningV2Studio('IELTS')}
                            onListeningDirectImage={() => handleListeningStart('image', 'IELTS')}
                            onWritingDirectFormat={handleDirectWritingFormat}
                        />
                    </div>
                );
            case 'skill':
                return (
                    <div style={contentStyle}>
                        <SkillSelectionStep
                            testType={stepData.testType!}
                            selectedSkill={stepData.skillType}
                            onSelect={(skill) => handleSkillSelect(skill)}
                        />
                    </div>
                );
            case 'metadata':
                return (
                    <div style={contentStyle}>
                        <MetadataStep
                            metadata={stepData.metadata}
                            format={stepData.format}
                            testType={stepData.testType}
                            skillType={stepData.skillType}
                            onUpdate={(metadata, format) => updateStepData({ metadata, format })}
                        />
                    </div>
                );
            case 'reading-v2-start':
                return (
                    <div style={contentStyle}>
                        <ReadingV2StartStep
                            metadata={stepData.metadata}
                            onStartBlank={() => handleReadingV2Start('create-blank')}
                            onStartImport={() => handleReadingV2Start('create-from-import')}
                            onStartAuto={() => handleReadingV2Start('create-from-auto')}
                            onStartExistingPassages={() => handleReadingV2Start('create-from-existing-passages')}
                        />
                    </div>
                );
            case 'reading-v2-import':
                return (
                    <div style={contentStyle}>
                        <ReadingV2ImportSetupStep
                            sourceText={readingV2ImportSource}
                            error={readingV2ImportError}
                            promptCopied={readingV2PromptCopied}
                            promptFallbackVisible={readingV2PromptFallbackVisible}
                            promptText={READING_V2_EXTERNAL_AI_PROMPT}
                            onSourceTextChange={(value) => {
                                setReadingV2ImportSource(value);
                                setReadingV2ImportError(null);
                                setHasUnsavedChanges(true);
                            }}
                            onCopyPrompt={handleCopyReadingV2ImportPrompt}
                            onClear={handleClearReadingV2ImportSetup}
                        />
                    </div>
                );
            case 'reading-v2-auto':
                return (
                    <div style={contentStyle}>
                        <ReadingV2AutoImportStep
                            sourceText={readingV2AutoSource}
                            error={readingV2AutoError}
                            diagnostics={readingV2AutoDiagnostics}
                            diagnosticLogCount={readingV2AutoDiagnosticLogs.length}
                            diagnosticLogsCopied={readingV2AutoLogsCopied}
                            processing={readingV2AutoProcessing}
                            onSourceTextChange={(value) => {
                                setReadingV2AutoSource(value);
                                setReadingV2AutoError(null);
                                setReadingV2AutoDiagnostics([]);
                                setReadingV2AutoLogsCopied(false);
                                setHasUnsavedChanges(true);
                            }}
                            onClear={handleClearReadingV2AutoImportSetup}
                            onCopyDiagnostics={copyReadingV2AutoDiagnosticLogs}
                        />
                    </div>
                );
            case 'listening-mode':
                return (
                    <div style={contentStyle}>
                        <ListeningModeStep
                            metadata={stepData.metadata}
                            onStartImage={() => handleListeningStart('image')}
                            onStartListeningV2Studio={() => handleStartListeningV2Studio()}
                        />
                    </div>
                );
            case 'listening-builder':
                return (
                    <div style={contentStyle}>
                        <ListeningTestBuilder
                            presentation="embedded"
                            initialMetadata={createListeningInitialMetadata()}
                            initialDisplayMode={listeningCreationMode}
                            initialStep="audio"
                            onExit={() => {
                                setListeningBuilderHeaderActions(null);
                                setCurrentStep('listening-mode');
                            }}
                            onPublished={() => {
                                setListeningHasUnsavedChanges(false);
                                setListeningBuilderHeaderActions(null);
                                onClose();
                            }}
                            onDirtyChange={setListeningHasUnsavedChanges}
                            onHeaderChange={setListeningBuilderHeader}
                            onHeaderActionsChange={setListeningBuilderHeaderActions}
                        />
                    </div>
                );
            case 'writing-metadata':
                return (
                    <div style={contentStyle}>
                        <WritingMetadataStep
                            metadata={writingMeta}
                            onChange={(nextMeta) => {
                                setWritingMeta(nextMeta);
                                setHasUnsavedChanges(true);
                            }}
                        />
                    </div>
                );
            case 'writing-format':
                return (
                    <div style={contentStyle}>
                        <WritingFormatStep
                            selectedFormat={writingFormat}
                            onSelect={(nextFormat) => {
                                setWritingFormat(nextFormat);
                                setHasUnsavedChanges(true);
                            }}
                        />
                    </div>
                );
            case 'writing-content':
                return (
                    <div style={contentStyle}>
                        <WritingContentStep
                            format={writingFormat || 'full-test'}
                            task1={writingTask1}
                            task2={writingTask2}
                            onTask1Change={(nextTask1) => {
                                setWritingTask1(nextTask1);
                                setHasUnsavedChanges(true);
                            }}
                            onTask2Change={(nextTask2) => {
                                setWritingTask2(nextTask2);
                                setHasUnsavedChanges(true);
                            }}
                        />
                    </div>
                );
            default:
                return null;
        }
    };

    // ─── Writing Save / Publish ─────────────────────────────────
    const buildActiveWritingTasks = useCallback((): WritingTask[] => {
        const activeTasks: WritingTask[] = [];
        if (writingFormat !== 'task2-only') {
            const { _imageKey: _unusedKey1, ...t1 } = writingTask1;
            void _unusedKey1;
            activeTasks.push({
                ...t1,
                taskNumber: 1,
                taskType: t1.taskType as WritingTask1Type,
            });
        }
        if (writingFormat !== 'task1-only') {
            const { _imageKey: _unusedKey2, ...t2 } = writingTask2;
            void _unusedKey2;
            activeTasks.push({
                ...t2,
                taskNumber: 2,
                taskType: t2.taskType as WritingTask2Type,
            });
        }
        return activeTasks;
    }, [writingFormat, writingTask1, writingTask2]);

    const handleWritingSave = useCallback(async () => {
        const userId = user?.uid;
        if (!userId) return;
        setWritingSaving(true);
        try {
            const activeTasks = buildActiveWritingTasks();
            const meta: WritingTestMetadata = {
                title: writingMeta.title,
                description: writingMeta.description,
                duration: writingMeta.duration,
                format: writingFormat || 'full-test',
                difficulty: writingMeta.difficulty,
                targetBand: writingMeta.targetBand,
                tags: writingMeta.tags,
            };
            const result = await saveWritingDraft(userId, {
                id: writingDraftId,
                metadata: meta,
                tasks: activeTasks,
            });
            if (result.success) {
                if (result.draftId) {
                    setWritingDraftId(result.draftId);
                }
                const titleLabel = writingMeta.title.trim() || 'Untitled Writing Test';
                toast.success(`Saved draft "${titleLabel}".`);
            } else {
                toast.error(result.error || 'Could not save writing draft.');
            }
        } catch (err) {
            console.error('Writing save error:', err);
            toast.error('Could not save writing draft. Please try again.');
        } finally {
            setWritingSaving(false);
        }
    }, [user, writingMeta, writingFormat, writingDraftId, buildActiveWritingTasks]);

    const handleWritingPublish = useCallback(async () => {
        const userId = user?.uid;
        if (!userId) return;
        setWritingPublishing(true);
        try {
            const activeTasks = buildActiveWritingTasks();
            const meta: WritingTestMetadata = {
                title: writingMeta.title,
                description: writingMeta.description,
                duration: writingMeta.duration,
                format: writingFormat || 'full-test',
                difficulty: writingMeta.difficulty,
                targetBand: writingMeta.targetBand,
                tags: writingMeta.tags,
            };
            const result = await publishWritingTest({
                id: writingDraftId || '',
                userId,
                testType: 'IELTS',
                skill: 'Writing',
                metadata: meta,
                tasks: activeTasks,
                status: 'published',
                createdAt: new Date(),
                updatedAt: new Date(),
            });
            if (result.success) {
                if (result.draftId) {
                    setWritingDraftId(result.draftId);
                }
                const titleLabel = writingMeta.title.trim() || 'Untitled Writing Test';
                toast.success(`Published "${titleLabel}". It is now visible in My Content.`);
                onClose();
                setCurrentStep('type');
                setStepData({ ...INITIAL_MODAL_DATA });
                setWritingMeta({ title: '', duration: 60 });
                setWritingFormat(undefined);
                setWritingTask1({ ...DEFAULT_WRITING_TASK1 });
                setWritingTask2({ ...DEFAULT_WRITING_TASK2 });
                setWritingDraftId(undefined);
                navigate(buildRoute('TEACHER_MATERIALS'));
            } else {
                toast.error(`Failed to publish: ${result.error || 'Unknown error'}`);
            }
        } catch (err) {
            console.error('Writing publish error:', err);
            toast.error('An error occurred while publishing.');
        } finally {
            setWritingPublishing(false);
        }
    }, [user, writingMeta, writingFormat, writingDraftId, onClose, navigate, buildActiveWritingTasks]);

    const renderFooter = () => {
        if (isThcsFlow || isListeningBuilderStep) {
            return null;
        }

        if (currentStep === 'reading-v2-import') {
            return (
                <div className="tm-footer">
                    <button type="button" className="tm-btn" onClick={handleBack}>
                        <IconChevronLeft size={16} aria-hidden="true" />
                        Back
                    </button>
                    <div className="tm-footer__actions">
                        <button type="button" className="tm-btn" onClick={handleCloseRequest}>
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="tm-btn tm-btn--primary"
                            onClick={handleReadingV2ImportParse}
                            disabled={readingV2ImportSource.trim().length === 0}
                        >
                            Parse & Review in Studio
                            <IconChevronRight size={16} aria-hidden="true" />
                        </button>
                    </div>
                </div>
            );
        }

        if (currentStep === 'reading-v2-auto') {
            return (
                <div className="tm-footer">
                    <button
                        type="button"
                        className="tm-btn"
                        onClick={handleBack}
                        disabled={readingV2AutoProcessing}
                    >
                        <IconChevronLeft size={16} aria-hidden="true" />
                        Back
                    </button>
                    {readingV2AutoError ? (
                        <div
                            aria-label="Reading V2 Auto footer status"
                            aria-live="polite"
                            className="tm-callout tm-callout--error"
                            style={{ flex: '1 1 14rem', minWidth: 0, maxWidth: '28rem', padding: '7px 10px', fontSize: '0.76rem' }}
                        >
                            {readingV2AutoError}
                        </div>
                    ) : null}
                    <div className="tm-footer__actions">
                        <button
                            type="button"
                            className="tm-btn"
                            onClick={handleCloseRequest}
                            disabled={readingV2AutoProcessing}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="tm-btn tm-btn--primary"
                            onClick={handleReadingV2AutoImportParse}
                            disabled={readingV2AutoProcessing || readingV2AutoSource.trim().length === 0}
                        >
                            {readingV2AutoProcessing ? 'Processing...' : 'Process with Auto V4'}
                            {!readingV2AutoProcessing ? <IconChevronRight size={16} aria-hidden="true" /> : null}
                        </button>
                    </div>
                </div>
            );
        }

        if (currentStep === 'writing-content') {
            return (
                <div className="tm-footer">
                    <button type="button" className="tm-btn" onClick={handleBack}>
                        <IconChevronLeft size={16} aria-hidden="true" />
                        Back
                    </button>
                    <div className="tm-footer__actions">
                        {writingSaving && (
                            <span className="tm-muted" style={{ fontStyle: 'italic' }}>Saving...</span>
                        )}
                        <button
                            type="button"
                            className="tm-btn"
                            onClick={handleWritingSave}
                            disabled={writingSaving}
                        >
                            <IconDeviceFloppy size={15} aria-hidden="true" />
                            Save Draft
                        </button>
                        <button
                            type="button"
                            className="tm-btn tm-btn--primary"
                            onClick={handleWritingPublish}
                            disabled={writingPublishing || !canProceed()}
                        >
                            <IconSend size={15} aria-hidden="true" />
                            {writingPublishing ? 'Publishing...' : 'Publish Test'}
                        </button>
                    </div>
                </div>
            );
        }

        return (
            <div className="tm-footer">
                <div>
                    {currentStepIndex > 0 && (
                        <button type="button" className="tm-btn" onClick={handleBack}>
                            <IconChevronLeft size={16} aria-hidden="true" />
                            Back
                        </button>
                    )}
                </div>

                <div className="tm-footer__actions">
                    <button type="button" className="tm-btn" onClick={handleCloseRequest}>
                        Cancel
                    </button>

                    {(currentStep === 'metadata'
                        || currentStep === 'writing-metadata'
                        || currentStep === 'writing-format') && (
                        <button
                            type="button"
                            className="tm-btn tm-btn--primary"
                            onClick={handleNext}
                            disabled={!canProceed()}
                        >
                            Continue
                            <IconChevronRight size={16} aria-hidden="true" />
                        </button>
                    )}
                </div>
            </div>
        );
    };

    // ═══════════════════════════════════════════════════════════════
    // MAIN RENDER
    // ═══════════════════════════════════════════════════════════════

    if (!opened) {
        return null;
    }

    const modalSizeClass = isListeningBuilderStep
        ? 'tm-modal--xl'
        : isThcsFlow
            ? (thcsWideLayout ? 'tm-modal--wide' : thcsExpandedLayout ? 'tm-modal--xl' : 'tm-modal--lg')
            : 'tm-modal--lg';

    const dialogAttrs = {
        closedby: readingV2AutoProcessing || writingPublishing || writingSaving || showCloseConfirmation
            ? 'none'
            : shouldConfirmClose
                ? 'closerequest'
                : 'any',
    } as Record<string, unknown>;

    return (
        <>
            <dialog
                ref={dialogRef}
                className={`tm-modal ${modalSizeClass}`}
                aria-labelledby={titleId}
                {...dialogAttrs}
            >
                <TeacherDialogToastHost active={opened && !showCloseConfirmation} />
                {renderHeader()}
                <div
                    ref={contentRef}
                    className={`tm-body ${isThcsFlow || isListeningBuilderStep ? 'tm-body--flush' : ''}`.trim()}
                >
                    {renderStepContent()}
                </div>
                {renderFooter()}
            </dialog>

            <TeacherConfirmDialog
                open={showCloseConfirmation}
                title="Discard Changes?"
                message="You have unsaved changes. Are you sure you want to close?"
                confirmLabel="Discard"
                cancelLabel="Keep Working"
                tone="danger"
                onConfirm={handleConfirmClose}
                onCancel={() => setShowCloseConfirmation(false)}
            />
        </>
    );
};

// ═══════════════════════════════════════════════════════════════
// OPTION A — BRANCHING TREE (TavrixUI agent-team adaptation)
// ═══════════════════════════════════════════════════════════════

interface TypeSelectionBranchStepProps {
    selectedType: TestType | null;
    onSelectType: (type: TestType) => void;
    onSelectSkill: (skill: SkillType) => void;
    onReadingV2DirectStart: (mode: ReadingV2StartMode) => void;
    onListeningDirectV2Studio: () => void;
    onListeningDirectImage: () => void;
    onWritingDirectFormat: (format: WritingFormat) => void;
}

const UPCOMING_TYPES: { id: TestType; label: string; description: string }[] = [
    { id: 'TOEIC', label: 'TOEIC', description: 'Test of English for International Communication' },
    { id: 'SAT', label: 'SAT', description: 'Scholastic Assessment Test' },
    { id: 'Custom', label: 'Custom Test', description: 'Create a custom test with any question types' },
];

const TypeSelectionBranchStep: React.FC<TypeSelectionBranchStepProps> = ({
    selectedType,
    onSelectType,
    onSelectSkill,
    onReadingV2DirectStart,
    onListeningDirectV2Studio,
    onListeningDirectImage,
    onWritingDirectFormat,
}) => {
    const readingV2Available = isReadingV2TeacherRouteExposureAllowed();

    return (
        <div className="tm-branch-root">
            {/* Root Exam Selector */}
            <div className="tm-seg" role="group" aria-label="Exam format">
                <button
                    type="button"
                    className={`tm-seg__item ${selectedType !== 'THCS-THPT' ? 'is-active' : ''}`.trim()}
                    aria-pressed={selectedType !== 'THCS-THPT'}
                    onClick={() => onSelectType('IELTS')}
                >
                    <span>IELTS</span>
                </button>
                <button
                    type="button"
                    className={`tm-seg__item ${selectedType === 'THCS-THPT' ? 'is-active' : ''}`.trim()}
                    aria-pressed={selectedType === 'THCS-THPT'}
                    onClick={() => onSelectType('THCS-THPT')}
                >
                    <IconSchool size={15} aria-hidden="true" />
                    <span>THCS-THPT</span>
                </button>
            </div>

            <p className="tm-muted" style={{ marginTop: 6, textAlign: 'center' }}>
                International English Language Testing System
            </p>

            {/* Hairline SVG Branch Connector */}
            <svg
                className="tm-branch-svg"
                viewBox="0 0 600 28"
                preserveAspectRatio="none"
                aria-hidden="true"
            >
                <path
                    d="M300 0 V14 M100 14 H500 M100 14 V28 M300 14 V28 M500 14 V28"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.25"
                />
            </svg>

            {/* 3 Active IELTS Skill Nodes */}
            <div className="tm-branch-grid">
                {/* Reading V2 Node */}
                <div className={`tm-branch-node ${!readingV2Available ? 'is-disabled' : ''}`.trim()}>
                    <button
                        type="button"
                        className="tm-branch-node__trigger"
                        disabled={!readingV2Available}
                        onClick={() => readingV2Available && onSelectSkill('reading-v2')}
                        onFocus={() => readingV2Available && prefetchReadingV2Studio()}
                        onMouseEnter={() => readingV2Available && prefetchReadingV2Studio()}
                    >
                        <div className="tm-branch-node__head">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                                <IconBook2 size={17} aria-hidden="true" style={{ color: 'var(--teacher-accent, #3f6a58)' }} />
                                <span className="tm-branch-node__title">Reading V2</span>
                            </span>
                            {readingV2Available ? (
                                <IconChevronRight size={15} aria-hidden="true" style={{ color: 'var(--teacher-muted, #63685e)' }} />
                            ) : (
                                <span className="tm-pill">Unavailable</span>
                            )}
                        </div>
                        <p className="tm-muted" style={{ marginTop: 4, fontSize: '0.76rem' }}>
                            Passages, question groups & Studio review
                        </p>
                    </button>

                    {readingV2Available && (
                        <div className="tm-branch-actions">
                            <button
                                type="button"
                                className="tm-btn tm-btn--xs"
                                onClick={() => onReadingV2DirectStart('create-from-auto')}
                                onFocus={prefetchReadingV2Studio}
                                onMouseEnter={prefetchReadingV2Studio}
                            >
                                Auto V4
                            </button>
                            <button
                                type="button"
                                className="tm-btn tm-btn--xs"
                                onClick={() => onReadingV2DirectStart('create-from-import')}
                                onFocus={prefetchReadingV2Studio}
                                onMouseEnter={prefetchReadingV2Studio}
                            >
                                Paste Text
                            </button>
                            <button
                                type="button"
                                className="tm-btn tm-btn--xs"
                                onClick={() => onReadingV2DirectStart('create-blank')}
                                onFocus={prefetchReadingV2Studio}
                                onMouseEnter={prefetchReadingV2Studio}
                            >
                                Blank
                            </button>
                            <button
                                type="button"
                                className="tm-btn tm-btn--xs"
                                onClick={() => onReadingV2DirectStart('create-from-existing-passages')}
                            >
                                Passages
                            </button>
                        </div>
                    )}
                </div>

                {/* Listening Node */}
                <div className="tm-branch-node">
                    <button
                        type="button"
                        className="tm-branch-node__trigger"
                        onClick={() => onSelectSkill('listening')}
                    >
                        <div className="tm-branch-node__head">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                                <IconHeadphones size={17} aria-hidden="true" style={{ color: 'var(--teacher-accent, #3f6a58)' }} />
                                <span className="tm-branch-node__title">Listening</span>
                            </span>
                            <IconChevronRight size={15} aria-hidden="true" style={{ color: 'var(--teacher-muted, #63685e)' }} />
                        </div>
                        <p className="tm-muted" style={{ marginTop: 4, fontSize: '0.76rem' }}>
                            Audio tracks, sections & answer keys
                        </p>
                    </button>

                    <div className="tm-branch-actions">
                        <button
                            type="button"
                            className="tm-btn tm-btn--xs"
                            onClick={onListeningDirectV2Studio}
                        >
                            V2 Studio
                        </button>
                        <button
                            type="button"
                            className="tm-btn tm-btn--xs"
                            onClick={onListeningDirectImage}
                        >
                            Image Builder
                        </button>
                    </div>
                </div>

                {/* Writing Node */}
                <div className="tm-branch-node">
                    <button
                        type="button"
                        className="tm-branch-node__trigger"
                        onClick={() => onSelectSkill('writing')}
                    >
                        <div className="tm-branch-node__head">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                                <IconPencil size={17} aria-hidden="true" style={{ color: 'var(--teacher-accent, #3f6a58)' }} />
                                <span className="tm-branch-node__title">Writing</span>
                            </span>
                            <IconChevronRight size={15} aria-hidden="true" style={{ color: 'var(--teacher-muted, #63685e)' }} />
                        </div>
                        <p className="tm-muted" style={{ marginTop: 4, fontSize: '0.76rem' }}>
                            Task 1 visuals, Task 2 essays & rubrics
                        </p>
                    </button>

                    <div className="tm-branch-actions">
                        <button
                            type="button"
                            className="tm-btn tm-btn--xs"
                            onClick={() => onWritingDirectFormat('full-test')}
                        >
                            Full Test
                        </button>
                        <button
                            type="button"
                            className="tm-btn tm-btn--xs"
                            onClick={() => onWritingDirectFormat('task1-only')}
                        >
                            Task 1
                        </button>
                        <button
                            type="button"
                            className="tm-btn tm-btn--xs"
                            onClick={() => onWritingDirectFormat('task2-only')}
                        >
                            Task 2
                        </button>
                    </div>
                </div>
            </div>

            {/* Quiet Upcoming Formats Strip */}
            <div className="tm-upcoming-strip" aria-label="Upcoming exam formats">
                <span>Other exam formats</span>
                <div className="tm-upcoming-list">
                    {UPCOMING_TYPES.map((type) => (
                        <span
                            key={type.id}
                            title={type.description}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        >
                            <span style={{ fontWeight: 600, color: 'var(--teacher-muted, #63685e)' }}>
                                {type.label}
                            </span>
                            <span className="tm-pill">COMING SOON</span>
                        </span>
                    ))}
                </div>
            </div>
        </div>
    );
};

// ═══════════════════════════════════════════════════════════════
// SKILL SELECTION STEP
// ═══════════════════════════════════════════════════════════════

interface SkillSelectionStepProps {
    testType: TestType;
    selectedSkill: SkillType | null;
    onSelect: (skill: SkillType) => void;
}

const getSkillOptions = (testType: TestType): {
    skill: SkillType;
    label: string;
    icon: React.ReactNode;
    available: boolean;
}[] => {
    if (testType !== 'IELTS') {
        return [];
    }
    return [
        { skill: 'reading-v2', label: 'Reading V2', icon: <IconBook2 size={22} aria-hidden="true" />, available: isReadingV2TeacherRouteExposureAllowed() },
        { skill: 'listening', label: 'Listening', icon: <IconHeadphones size={22} aria-hidden="true" />, available: true },
        { skill: 'writing', label: 'Writing', icon: <IconPencil size={22} aria-hidden="true" />, available: true },
        { skill: 'speaking', label: 'Speaking', icon: <IconMicrophone size={22} aria-hidden="true" />, available: false },
        { skill: 'mixed', label: 'Mixed Test', icon: <IconArrowsShuffle size={22} aria-hidden="true" />, available: false },
    ];
};

const SkillSelectionStep: React.FC<SkillSelectionStepProps> = ({ testType, selectedSkill, onSelect }) => {
    const skills = getSkillOptions(testType);

    return (
        <div className="tm-stack">
            <p className="tm-muted">
                Select the skill section for your {testType} test
            </p>
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
                    gap: 10,
                }}
            >
                {skills.map(({ skill, label, icon, available }) => {
                    const isSelected = skill === selectedSkill;
                    return (
                        <button
                            key={skill}
                            type="button"
                            disabled={!available}
                            onClick={() => available && onSelect(skill)}
                            className={`tm-branch-node ${isSelected ? 'is-selected' : ''} ${!available ? 'is-disabled' : ''}`.trim()}
                            style={{
                                alignItems: 'center',
                                textAlign: 'center',
                                cursor: available ? 'pointer' : 'not-allowed',
                                padding: '16px 12px',
                            }}
                        >
                            <span
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: 40,
                                    height: 40,
                                    borderRadius: 10,
                                    background: available
                                        ? 'var(--teacher-accent-soft, #e7f0e4)'
                                        : 'var(--teacher-subtle, #f3f1ea)',
                                    color: available
                                        ? 'var(--teacher-accent, #3f6a58)'
                                        : 'var(--teacher-muted, #63685e)',
                                }}
                            >
                                {icon}
                            </span>
                            <span className="tm-branch-node__title">{label}</span>
                            {!available && <span className="tm-pill">Coming Soon</span>}
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

// ═══════════════════════════════════════════════════════════════
// LISTENING MODE STEP
// ═══════════════════════════════════════════════════════════════

interface ListeningModeStepProps {
    metadata: Partial<DraftMetadata>;
    onStartImage: () => void;
    onStartListeningV2Studio: () => void;
}

const LISTENING_MODE_OPTIONS = [
    {
        id: 'listening-v2-studio',
        title: 'Listening V2 Studio',
        description: 'Author Inspera-grade IELTS Listening tests across all 13 question types with live preview.',
        actionLabel: 'Open Studio',
        icon: <IconHeadset size={20} aria-hidden="true" />,
    },
    {
        id: 'image',
        title: 'Create using Image',
        description: 'Upload audio first, then set question images and answer keys by range.',
        actionLabel: 'Use Image',
        icon: <IconPhoto size={20} aria-hidden="true" />,
    },
] as const;

const ListeningModeStep: React.FC<ListeningModeStepProps> = ({
    metadata,
    onStartImage,
    onStartListeningV2Studio,
}) => {
    const summaryItems = [
        metadata.title || 'Untitled Listening test',
        `${metadata.duration || LISTENING_DEFAULT_DURATION_MINUTES} minutes`,
        metadata.targetBand ? `Band ${metadata.targetBand}` : null,
    ].filter(Boolean);

    return (
        <div className="tm-stack">
            <div className="tm-callout tm-callout--sage" style={{ flexDirection: 'column', gap: 2 }}>
                <strong style={{ fontSize: '0.9rem', color: 'var(--teacher-heading, #384a3b)' }}>
                    Listening setup ready
                </strong>
                <p className="tm-muted">{summaryItems.join(' - ')}</p>
            </div>

            <div className="tm-branch-grid tm-branch-grid--2">
                {LISTENING_MODE_OPTIONS.map((option) => {
                    const start = option.id === 'listening-v2-studio'
                        ? onStartListeningV2Studio
                        : onStartImage;

                    return (
                        <button
                            key={option.id}
                            type="button"
                            onClick={start}
                            className="tm-branch-node"
                            style={{ cursor: 'pointer', minHeight: 156 }}
                        >
                            <span
                                style={{
                                    width: 38,
                                    height: 38,
                                    borderRadius: 9,
                                    background: 'var(--teacher-accent-soft, #e7f0e4)',
                                    color: 'var(--teacher-accent, #3f6a58)',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                }}
                            >
                                {option.icon}
                            </span>
                            <div>
                                <div className="tm-branch-node__title" style={{ fontSize: '0.96rem' }}>
                                    {option.title}
                                </div>
                                <p className="tm-muted" style={{ marginTop: 4 }}>
                                    {option.description}
                                </p>
                            </div>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--teacher-accent, #3f6a58)', fontWeight: 600, fontSize: '0.82rem' }}>
                                {option.actionLabel}
                                <IconChevronRight size={15} aria-hidden="true" />
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

// ═══════════════════════════════════════════════════════════════
// READING V2 START STEP
// ═══════════════════════════════════════════════════════════════

interface ReadingV2StartStepProps {
    metadata: Partial<DraftMetadata>;
    onStartBlank: () => void;
    onStartImport: () => void;
    onStartAuto: () => void;
    onStartExistingPassages: () => void;
}

const READING_V2_START_OPTIONS = [
    {
        id: 'paste',
        title: 'Paste Text',
        description: 'Import a reading test or passage, then review the detected structure in Studio.',
        actionLabel: 'Paste Text',
        icon: <IconFileImport size={20} aria-hidden="true" />,
    },
    {
        id: 'auto',
        title: 'Auto',
        description: 'Paste one raw test text block and let Auto V4 prepare a source-verified Studio draft.',
        actionLabel: 'Auto',
        icon: <IconSparkles size={20} aria-hidden="true" />,
    },
    {
        id: 'blank',
        title: 'Create New Test',
        description: 'Start with an empty Reading V2 test and build passages, groups, and answers manually.',
        actionLabel: 'Create New Test',
        icon: <IconFilePlus size={20} aria-hidden="true" />,
    },
    {
        id: 'existing-passages',
        title: 'Existing Reading Passages',
        description: 'Create an unpublished draft master from selected published Reading Passages.',
        actionLabel: 'Use existing Reading Passages',
        icon: <IconLibrary size={20} aria-hidden="true" />,
    },
] as const;

const ReadingV2StartStep: React.FC<ReadingV2StartStepProps> = ({
    metadata,
    onStartBlank,
    onStartImport,
    onStartAuto,
    onStartExistingPassages,
}) => {
    const summaryItems = [
        metadata.title || 'Untitled Reading V2 test',
        `${metadata.duration || DEFAULT_DRAFT_METADATA.duration} minutes`,
        metadata.targetBand ? `Band ${metadata.targetBand}` : null,
    ].filter(Boolean);

    return (
        <div className="tm-stack">
            <div className="tm-callout tm-callout--sage" style={{ flexDirection: 'column', gap: 2 }}>
                <strong style={{ fontSize: '0.9rem', color: 'var(--teacher-heading, #384a3b)' }}>
                    Reading V2 setup ready
                </strong>
                <p className="tm-muted">{summaryItems.join(' - ')}</p>
            </div>

            <div className="tm-branch-grid tm-branch-grid--2">
                {READING_V2_START_OPTIONS.map((option) => {
                    const start = option.id === 'paste'
                        ? onStartImport
                        : option.id === 'auto'
                            ? onStartAuto
                            : option.id === 'existing-passages'
                                ? onStartExistingPassages
                                : onStartBlank;

                    return (
                        <button
                            key={option.id}
                            type="button"
                            onClick={start}
                            onFocus={prefetchReadingV2Studio}
                            onMouseEnter={prefetchReadingV2Studio}
                            className="tm-branch-node"
                            style={{ cursor: 'pointer', minHeight: 152 }}
                        >
                            <span
                                style={{
                                    width: 38,
                                    height: 38,
                                    borderRadius: 9,
                                    background: 'var(--teacher-accent-soft, #e7f0e4)',
                                    color: 'var(--teacher-accent, #3f6a58)',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                }}
                            >
                                {option.icon}
                            </span>
                            <div>
                                <div className="tm-branch-node__title" style={{ fontSize: '0.96rem' }}>
                                    {option.title}
                                </div>
                                <p className="tm-muted" style={{ marginTop: 4 }}>
                                    {option.description}
                                </p>
                            </div>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--teacher-accent, #3f6a58)', fontWeight: 600, fontSize: '0.82rem' }}>
                                {option.actionLabel}
                                <IconChevronRight size={15} aria-hidden="true" />
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

// ═══════════════════════════════════════════════════════════════
// READING V2 PASTE IMPORT STEP
// ═══════════════════════════════════════════════════════════════

interface ReadingV2ImportSetupStepProps {
    sourceText: string;
    error: string | null;
    promptCopied: boolean;
    promptFallbackVisible: boolean;
    promptText: string;
    onSourceTextChange: (value: string) => void;
    onCopyPrompt: () => void;
    onClear: () => void;
}

const ReadingV2ImportSetupStep: React.FC<ReadingV2ImportSetupStepProps> = ({
    sourceText,
    error,
    promptCopied,
    promptFallbackVisible,
    promptText,
    onSourceTextChange,
    onCopyPrompt,
    onClear,
}) => {
    const sourceLineCount = sourceText.split('\n').filter((line) => line.trim()).length;

    return (
        <div className="tm-stack">
            <div>
                <div className="tm-label" style={{ fontSize: '0.96rem' }}>
                    Paste Reading V2 source
                </div>
                <p className="tm-muted" style={{ marginTop: 3 }}>
                    Prepare the processed source here first. Studio opens after parse so you can review passages, questions, and answer keys in the editor.
                </p>
            </div>

            <div className="tm-callout tm-callout--sage" style={{ alignItems: 'center' }}>
                <span
                    aria-hidden="true"
                    style={{
                        width: 32,
                        height: 32,
                        borderRadius: 8,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'var(--teacher-surface, #fffefa)',
                        color: 'var(--teacher-accent, #3f6a58)',
                        flexShrink: 0,
                    }}
                >
                    <IconSparkles size={16} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--teacher-heading, #384a3b)' }}>
                        Copy the prompt for external AI, include the teacher answer key with that AI request, then paste the processed source below.
                    </div>
                    <p className="tm-muted" style={{ fontSize: '0.76rem', marginTop: 2 }}>
                        The processed output must already contain the answer key bindings.
                    </p>
                </div>
                <button type="button" className="tm-btn tm-btn--primary tm-btn--sm" onClick={onCopyPrompt}>
                    {promptCopied ? 'Copied' : 'Copy Prompt'}
                </button>
            </div>

            {promptFallbackVisible ? (
                <label className="tm-field">
                    <span className="tm-label">External AI prompt</span>
                    <textarea
                        aria-label="Reading V2 external AI prompt"
                        className="tm-textarea tm-textarea--mono"
                        readOnly
                        value={promptText}
                        onFocus={(event) => event.currentTarget.select()}
                        style={{ minHeight: 160 }}
                    />
                </label>
            ) : null}

            <label className="tm-field">
                <span className="tm-label">Processed source</span>
                <textarea
                    aria-label="Reading V2 passages and questions"
                    className="tm-textarea tm-textarea--mono"
                    value={sourceText}
                    onChange={(event) => onSourceTextChange(event.currentTarget.value)}
                    placeholder={'Paste the AI-processed Reading V2 source here.\n\nIt should include passages, task instructions, question numbers, options, tables, flowcharts, diagrams, and answer-key bindings where present.'}
                    style={{ minHeight: 340 }}
                />
            </label>

            {error ? (
                <div role="alert" className="tm-callout tm-callout--error">
                    {error}
                </div>
            ) : null}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <p className="tm-muted">
                    {sourceLineCount > 0 ? `${sourceLineCount} source lines ready` : 'Paste passages and questions to continue'}
                </p>
                <button
                    type="button"
                    className="tm-btn tm-btn--sm"
                    onClick={onClear}
                    disabled={sourceText.trim().length === 0}
                >
                    Clear
                </button>
            </div>
        </div>
    );
};

// ═══════════════════════════════════════════════════════════════
// READING V2 AUTO IMPORT STEP
// ═══════════════════════════════════════════════════════════════

interface ReadingV2AutoImportStepProps {
    sourceText: string;
    error: string | null;
    diagnostics: readonly ReadingV2AutoImportDiagnostic[];
    diagnosticLogCount: number;
    diagnosticLogsCopied: boolean;
    processing: boolean;
    onSourceTextChange: (value: string) => void;
    onClear: () => void;
    onCopyDiagnostics: () => void;
}

const ReadingV2AutoImportStep: React.FC<ReadingV2AutoImportStepProps> = ({
    sourceText,
    error,
    diagnostics,
    diagnosticLogCount,
    diagnosticLogsCopied,
    processing,
    onSourceTextChange,
    onClear,
    onCopyDiagnostics,
}) => {
    const sourceLineCount = sourceText.split('\n').filter((line) => line.trim()).length;
    const blockingDiagnostics = diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length;
    const warningDiagnostics = diagnostics.filter((diagnostic) => diagnostic.severity === 'warning').length;

    return (
        <div className="tm-stack">
            <div>
                <div className="tm-label" style={{ fontSize: '0.96rem' }}>
                    Auto Reading V2 source
                </div>
                <p className="tm-muted" style={{ marginTop: 3 }}>
                    Paste the raw test text once. Auto V4 prepares a Studio draft, then Studio stays the review and repair surface.
                </p>
            </div>

            <div className="tm-callout tm-callout--sage" style={{ alignItems: 'center' }}>
                <span
                    aria-hidden="true"
                    style={{
                        width: 32,
                        height: 32,
                        borderRadius: 8,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: 'var(--teacher-surface, #fffefa)',
                        color: 'var(--teacher-accent, #3f6a58)',
                        flexShrink: 0,
                    }}
                >
                    <IconSparkles size={16} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--teacher-heading, #384a3b)' }}>
                        Auto V4 import
                    </div>
                    <p className="tm-muted" style={{ fontSize: '0.76rem', marginTop: 2 }}>
                        Answers are accepted only when an answer-key section is present in the pasted source.
                    </p>
                </div>
                {processing ? (
                    <span className="tm-thinking-pill" role="status" aria-live="polite">
                        <span className="tm-spin-ring" aria-hidden="true" />
                        Processing
                    </span>
                ) : null}
            </div>

            <label className="tm-field">
                <span className="tm-label">Raw test text</span>
                <textarea
                    aria-label="Reading V2 Auto raw test text"
                    className="tm-textarea tm-textarea--mono"
                    value={sourceText}
                    disabled={processing}
                    onChange={(event) => onSourceTextChange(event.currentTarget.value)}
                    placeholder={'Paste the complete raw IELTS Reading test here, including passages, questions, option banks, tables, diagrams, and the answer key when present.'}
                    style={{ minHeight: 340 }}
                />
            </label>

            {error ? (
                <div role="alert" className="tm-callout tm-callout--error">
                    {error}
                </div>
            ) : null}

            {diagnostics.length > 0 ? (
                <div
                    aria-label="Reading V2 Auto diagnostics"
                    className={`tm-callout ${blockingDiagnostics > 0 ? 'tm-callout--error' : 'tm-callout--warm'}`}
                    style={{ flexDirection: 'column', gap: 6 }}
                >
                    <strong style={{ fontSize: '0.82rem' }}>
                        {blockingDiagnostics > 0
                            ? `${blockingDiagnostics} blocking Auto issue${blockingDiagnostics === 1 ? '' : 's'}`
                            : `${warningDiagnostics} Studio review item${warningDiagnostics === 1 ? '' : 's'}`}
                    </strong>
                    {diagnostics.slice(0, 5).map((diagnostic, index) => (
                        <p key={`${diagnostic.code}-${index}`} className="tm-muted" style={{ color: 'inherit', fontSize: '0.78rem' }}>
                            {diagnostic.message}
                        </p>
                    ))}
                </div>
            ) : null}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                {processing ? (
                    <span className="tm-thinking-pill">
                        <span className="tm-spin-ring" aria-hidden="true" />
                        Auto V4 is preparing the Studio draft...
                    </span>
                ) : (
                    <p className="tm-muted">
                        {sourceLineCount > 0
                            ? `${sourceLineCount} raw source lines ready`
                            : 'Paste raw test text to continue'}
                    </p>
                )}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        className="tm-btn tm-btn--sm"
                        onClick={onCopyDiagnostics}
                        disabled={processing && diagnosticLogCount === 0}
                    >
                        {diagnosticLogsCopied ? 'Copied logs' : 'Diagnostic logs'}
                    </button>
                    <button
                        type="button"
                        className="tm-btn tm-btn--sm"
                        onClick={onClear}
                        disabled={processing || sourceText.trim().length === 0}
                    >
                        Clear
                    </button>
                </div>
            </div>
        </div>
    );
};

export default TestCreationModal;
