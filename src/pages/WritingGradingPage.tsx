import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import type { RouteName } from '../constants/routes';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
    IconArrowLeft,
    IconArrowRight,
    IconChecklist,
    IconCircleCheckFilled,
    IconCircleXFilled,
    IconCloudCheck,
    IconCloudUpload,
    IconZoomIn,
} from '@tabler/icons-react';
import { storage, sessionStore, useScreenSize } from '../core/platform';
import { RichContent } from '../core/components/RichContent';
import { NativeDialog } from '../components/assignment/NativeDialog';
import { TeacherStateBlock } from '../components/teacher-ui/TeacherStateBlock';
import { toast } from '../components/modern/ToastNotification';
import { useTeacherNavigationGuard } from '../context/TeacherShellContext';
import {
    buildOriginBackLabel,
    createTeacherOriginState,
    readTeacherOriginState,
} from '../utils/teacherOriginState';
import {
    getWritingSubmissionForGrading,
    saveGradingDraft,
    publishGrading,
    discardPrivateDraft,
} from '../services/writingSubmissionService';
import {
    WRITING_GRADING_LOCK_HEARTBEAT_MS,
    acquireWritingGradingLock,
    cancelWritingGradingLockDisconnect,
    getWritingGradingLock,
    releaseWritingGradingLock,
    renewWritingGradingLock,
    subscribeWritingGradingLock,
    type WritingGradingLock,
} from '../services/writingGradingLockService';
import {
    DEFAULT_QUICK_COMMENT_PRESETS,
    addTeacherQuickCommentPreset,
    deleteTeacherQuickCommentPreset,
    getTeacherQuickCommentPresets,
    updateTeacherQuickCommentPreset,
} from '../services/writingQuickCommentPresetService';
import {
    getWritingTestTaskReferences,
    type WritingTestTaskReference,
} from '../services/writingTestService';
import {
    getOrCreateWritingSuggestionCache,
    getWritingSuggestionCache,
    updateWritingSuggestionReviewStatus,
} from '../services/writingSuggestionService';
import AIMaintenanceBanner from '../components/ai/AIMaintenanceBanner';
import EssayEditor, {
    type CorrectionMarkSelection,
    type EssayMarksReconcilePayload,
    type EssaySelectionState,
    type EssayEditorHandle,
    type QuickCommentSelectionSnapshot,
} from '../components/writing-grading/EssayEditor';
import CommentSidebar, { type PendingCommentDraft } from '../components/writing-grading/CommentSidebar';
import CommentConnectorBridge from '../components/writing-grading/CommentConnectorBridge';
import type { ActiveGradingOverlay } from '../components/writing-grading/gradingOverlayTypes';
import QuickCommentsDialog from '../components/writing-grading/QuickCommentsDialog';
import CorrectionPopup from '../components/writing-grading/CorrectionPopup';
import CriteriaScoringPanel from '../components/writing-grading/CriteriaScoringPanel';
import WritingSuggestionsPanel from '../components/writing-grading/WritingSuggestionsPanel';
import WritingSuggestionsReviewModal, {
    type SuggestionApprovalOverride,
} from '../components/writing-grading/WritingSuggestionsReviewModal';
import TabbedFeedbackEditor, {
    type FeedbackContent,
    type FeedbackTab,
} from '../components/writing-grading/TabbedFeedbackEditor';
import VoidTaskButton from '../components/writing-grading/VoidTaskButton';
import GradingAuditTrail from '../components/writing-grading/GradingAuditTrail';
import { formatWritingRubricNotes } from '../components/writing-results/writingResultSurface';
import { IntegrityLevelChip } from '../components/homework/integrity/IntegrityLevelChip';
import { IntegrityReportDrawer } from '../components/homework/integrity/IntegrityReportDrawer';
import {
    adaptLegacyIntegrityToV2,
    getHomeworkIntegrityReportByAttempt,
    type HomeworkIntegrityReportDoc,
} from '../services/homeworkIntegrityTeacherService';
import type {
    CommentCategoryId,
    GradingComment,
    GradingCorrection,
    PublishedWritingGrading,
    QuickCommentPreset,
    WritingGradingDraft,
    WritingSubmission,
    WritingSubmissionForGrading,
    WritingSuggestionCacheDoc,
    WritingSuggestionItem,
    WritingSuggestionReviewLink,
} from '../types/ielts-writing.types';
import { COMMENT_CATEGORIES, COMMENT_HIGHLIGHT_COLOR } from '../types/ielts-writing.types';
import {
    extractCorrectionsFromMarkedContent,
    normalizeCorrectionSelection,
    normalizeTaskCorrections,
    removeCorrectionRecord,
    upsertCorrectionRecord,
} from '../utils/writingCorrections';
import {
    evaluateWritingSubmissionReadiness,
    isMeaningfulHtml,
} from '../utils/writingGradingReadiness';
import { mapPlainTextRangeToDocRange } from '../utils/writingTipTapJson';
import {
    buildDraftFromPageState,
    buildTaskStates,
    calculateLiveOverallBand,
    calculateLiveTaskBand,
    computeCommentOrderById,
    convertPlainTextToCommentHtml,
    createReadinessTaskInput,
    createSessionId,
    formatVietnamDateTime,
    formatVietnamTimeHHmm,
    getDraftStorageKey,
    getInitialActiveWritingTask,
    getTabSessionStorageKey,
    humanizeMarkingStatus,
    humanizeSubmissionContext,
    isVersionConflictError,
    serializePendingCommentDrafts,
    type CommentAnchorPosition,
    type LocalDraftBackup,
    type TaskEditorState,
    type TaskScores,
    type WritingGradingLocationState,
} from './writing-grading/writingGradingState';
import '../styles/teacher-workspace.css';
import './WritingGradingPage.css';

type PanelTab = 'prompt' | 'comments' | 'suggestions' | 'scoring';
type PageMode = 'review' | 'editing';

interface PendingQuickCommentCommand {
    taskNumber: 1 | 2;
    preset: QuickCommentPreset;
    from: number;
    to: number;
    selectedText: string;
    docRevision: number;
    anchorViewportTop?: number | null;
    nonce: number;
}

interface PendingCorrectionCommand {
    taskNumber: 1 | 2;
    action: 'apply' | 'remove';
    from: number;
    to: number;
    correctionId?: string;
    correctionText?: string;
    nonce: number;
}

interface PendingCommentMutationCommand {
    taskNumber: 1 | 2;
    action: 'remove' | 'apply';
    commentId: string;
    color: string;
    from: number;
    to: number;
    nonce: number;
}

interface PendingSuggestionFocusCommand {
    taskNumber: 1 | 2;
    from: number;
    to: number;
    nonce: number;
}

type PendingLeaveIntent =
    | { type: 'queue' }
    | { type: 'route'; route: RouteName; reason?: string }
    | { type: 'logout' };

function renderReadinessIcon(isReady: boolean) {
    return isReady
        ? <IconCircleCheckFilled size={14} stroke={1.9} aria-hidden="true" />
        : <IconCircleXFilled size={14} stroke={1.9} aria-hidden="true" />;
}

function getNextCommentHighlightColor() {
    return COMMENT_HIGHLIGHT_COLOR;
}

function escapeAttrValue(value: string): string {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        return CSS.escape(value);
    }
    return value.replace(/["\\]/g, '\\$&');
}

function stripHtmlPlain(html: string): string {
    return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function remapCommentCategoryForTask(categoryId: CommentCategoryId, taskNumber: 1 | 2): CommentCategoryId {
    if (taskNumber === 1 && categoryId === 'tr') return 'ta';
    if (taskNumber === 2 && categoryId === 'ta') return 'tr';
    return categoryId;
}

function getQuickCommentRecentStorageKey(teacherId: string): string {
    return `writing_quick_comment_recent_${teacherId}`;
}

function isOutsideEssayEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tagName = target.tagName;
    if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
        return true;
    }
    const editableAncestor = target.closest('[contenteditable="true"]');
    if (editableAncestor && !editableAncestor.closest('#essay-editor-content')) {
        return true;
    }
    return false;
}

function isHardLockLossError(errorMessage?: string): boolean {
    if (!errorMessage) return false;
    const normalized = errorMessage.toLowerCase();
    return normalized.includes('locked by')
        || normalized.includes('expired')
        || normalized.includes('another session')
        || normalized.includes('another teacher')
        || normalized.includes('no longer owned');
}

export default function WritingGradingPage() {
    const { submissionId } = useParams<{ submissionId: string }>();
    const location = useLocation();
    const { user, logout } = useAuth();
    const { navigateTo } = useAppNavigate();
    const { trackAction } = useFeatureTracking(FEATURE_IDS.grading);
    const screenSize = useScreenSize();

    const rawLocationState = (location.state ?? null) as (WritingGradingLocationState & Record<string, unknown>) | null;
    const gradingIntent = rawLocationState?.gradingIntent;
    const queueSubmissionIds = useMemo(
        () => (Array.isArray(rawLocationState?.queueSubmissionIds)
            ? rawLocationState.queueSubmissionIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
            : []),
        [rawLocationState?.queueSubmissionIds],
    );
    const nextQueueSubmissionId = useMemo(() => {
        if (!submissionId || queueSubmissionIds.length === 0) return null;
        const idx = queueSubmissionIds.indexOf(submissionId);
        if (idx < 0 || idx >= queueSubmissionIds.length - 1) return null;
        return queueSubmissionIds[idx + 1] ?? null;
    }, [queueSubmissionIds, submissionId]);

    const queuePositionLabel = useMemo(() => {
        if (!submissionId || queueSubmissionIds.length === 0) return null;
        const idx = queueSubmissionIds.indexOf(submissionId);
        return idx >= 0 ? `Submission ${idx + 1} of ${queueSubmissionIds.length}` : null;
    }, [queueSubmissionIds, submissionId]);

    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const backToOriginLabel = useMemo(
        () => buildOriginBackLabel(originState, 'Grading'),
        [originState],
    );

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [submission, setSubmission] = useState<WritingSubmission | null>(null);
    const [integrityReportV2, setIntegrityReportV2] = useState<HomeworkIntegrityReportDoc | null>(null);
    const [integrityDrawerOpen, setIntegrityDrawerOpen] = useState(false);

    useEffect(() => {
        const hwSubId = submission?.context?.type === 'homework'
            ? submission.context.homeworkSubmissionId
            : undefined;
        if (!hwSubId) {
            setIntegrityReportV2(null);
            return;
        }
        let cancelled = false;
        void getHomeworkIntegrityReportByAttempt(hwSubId)
            .then((doc) => {
                if (cancelled) return;
                if (doc) {
                    setIntegrityReportV2(doc);
                } else if (typeof submission?.pasteAttemptCount === 'number' && submission.pasteAttemptCount > 0) {
                    setIntegrityReportV2(adaptLegacyIntegrityToV2({
                        violationCount: submission.pasteAttemptCount,
                        totalEvents: submission.pasteAttemptCount,
                        tabSwitchCount: 0,
                        totalTimeAwayMs: 0,
                        copyAttempts: 0,
                        pasteAttempts: submission.pasteAttemptCount,
                        rightClickAttempts: 0,
                        fullscreenExitCount: 0,
                        keyboardShortcutAttempts: 0,
                        riskLevel: submission.pasteAttemptCount >= 3 ? 'high' : 'medium',
                        forceSubmitted: false,
                        forceSubmittedBy: null,
                        eventCount: submission.pasteAttemptCount,
                        eventSummary: `${submission.pasteAttemptCount} paste attempt(s)`,
                    }, {
                        attemptId: hwSubId,
                        homeworkId: submission.context.homeworkId,
                        studentId: submission.studentId,
                    }));
                } else {
                    setIntegrityReportV2(null);
                }
            })
            .catch(() => {
                if (!cancelled) setIntegrityReportV2(null);
            });
        return () => {
            cancelled = true;
        };
    }, [submission?.context?.homeworkId, submission?.context?.homeworkSubmissionId, submission?.context?.type, submission?.pasteAttemptCount, submission?.studentId]);
    const [publishedGrading, setPublishedGrading] = useState<PublishedWritingGrading | null>(null);
    const [serverDraft, setServerDraft] = useState<WritingGradingDraft | null>(null);
    const [taskStates, setTaskStates] = useState<Partial<Record<1 | 2, TaskEditorState>>>({});
    const [testTaskReferences, setTestTaskReferences] = useState<Partial<Record<1 | 2, WritingTestTaskReference>>>({});
    const [mode, setMode] = useState<PageMode>('review');
    const [panelTab, setPanelTab] = useState<PanelTab>('comments');
    const [editorViewMode, setEditorViewMode] = useState<'marked' | 'original'>('marked');
    const [activeTask, setActiveTask] = useState<1 | 2>(1);
    const [reviewFeedbackTab, setReviewFeedbackTab] = useState<string>('taskSummary');
    const [focusedCommentId, setFocusedCommentId] = useState<string | null>(null);
    const [focusedCorrectionId, setFocusedCorrectionId] = useState<string | null>(null);
    const [focusedCommentAnchorViewportTop, setFocusedCommentAnchorViewportTop] = useState<number | null>(null);
    const [focusedCommentRequestKey, setFocusedCommentRequestKey] = useState(0);
    const [commentFocusOrigin, setCommentFocusOrigin] = useState<'essay' | 'rail'>('essay');
    const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);
    const [anchorPositions, setAnchorPositions] = useState<CommentAnchorPosition[]>([]);
    const [editorScrollTop, setEditorScrollTop] = useState(0);
    const [hasSelectionInEditor, setHasSelectionInEditor] = useState(false);
    const [editorSelectionState, setEditorSelectionState] = useState<EssaySelectionState>({
        hasSelection: false,
        from: null,
        to: null,
        selectedText: '',
        containsComment: false,
        containsCorrection: false,
    });
    const [quickCommentPresets, setQuickCommentPresets] = useState<QuickCommentPreset[]>(DEFAULT_QUICK_COMMENT_PRESETS);
    const [recentQuickCommentIds, setRecentQuickCommentIds] = useState<string[]>([]);
    const [quickCommentSnapshot, setQuickCommentSnapshot] = useState<QuickCommentSelectionSnapshot | null>(null);
    const [activeOverlay, setActiveOverlay] = useState<ActiveGradingOverlay>(null);
    const [lastUsedCommentCategory, setLastUsedCommentCategory] = useState<CommentCategoryId>('uncategorized');
    const quickCommentsOpen = activeOverlay?.kind === 'quick-comments';
    const bandGuideOpen = activeOverlay?.kind === 'band-guide';
    const [dirty, setDirty] = useState(false);
    const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
    const [recoveredLocalBackup, setRecoveredLocalBackup] = useState(false);
    const [autosaveRetryCount, setAutosaveRetryCount] = useState(0);
    const [saving, setSaving] = useState(false);
    const [publishing, setPublishing] = useState(false);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const [lockInfo, setLockInfo] = useState<WritingGradingLock | null>(null);
    const [lockConflict, setLockConflict] = useState<WritingGradingLock | null>(null);
    const [pendingCommentDrafts, setPendingCommentDrafts] = useState<Partial<Record<1 | 2, PendingCommentDraft>>>({});
    const [pendingQuickComment, setPendingQuickComment] = useState<PendingQuickCommentCommand | null>(null);
    const [pendingCorrection, setPendingCorrection] = useState<PendingCorrectionCommand | null>(null);
    const [pendingCommentMutation, setPendingCommentMutation] = useState<PendingCommentMutationCommand | null>(null);
    const [pendingSuggestionFocus, setPendingSuggestionFocus] = useState<PendingSuggestionFocusCommand | null>(null);
    const [suggestionCache, setSuggestionCache] = useState<WritingSuggestionCacheDoc | null>(null);
    const [suggestionsCacheLoading, setSuggestionsCacheLoading] = useState(false);
    const [suggestionsLoading, setSuggestionsLoading] = useState(false);
    const [suggestionsReloading, setSuggestionsReloading] = useState(false);
    const [suggestionReviewOpen, setSuggestionReviewOpen] = useState(false);
    const [correctionRequest, setCorrectionRequest] = useState<{
        mode: 'create' | 'edit';
        correctionId?: string;
        from: number;
        to: number;
        selectedText: string;
        correctionText: string;
        position: { top: number; left: number };
    } | null>(null);
    const [promptImageFailedTask, setPromptImageFailedTask] = useState<Partial<Record<1 | 2, boolean>>>({});
    const [promptLightboxOpen, setPromptLightboxOpen] = useState(false);
    const [feedbackFocusRequest, setFeedbackFocusRequest] = useState<{ tab: FeedbackTab; nonce: number } | null>(null);
    const [auditExpandNonce, setAuditExpandNonce] = useState(0);
    const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
    const [leaveDialogSaving, setLeaveDialogSaving] = useState(false);
    const [pendingLeaveIntent, setPendingLeaveIntent] = useState<PendingLeaveIntent>({ type: 'queue' });
    const [takeoverReason, setTakeoverReason] = useState('');
    const [takeoverDialogOpen, setTakeoverDialogOpen] = useState(false);
    const [takeoverSubmitting, setTakeoverSubmitting] = useState(false);
    const [regradeReason, setRegradeReason] = useState('');
    const [regradeDialogOpen, setRegradeDialogOpen] = useState(false);
    const [regradeAdvanceNext, setRegradeAdvanceNext] = useState(false);
    const [regradeError, setRegradeError] = useState<string | null>(null);
    const [savedPendingCommentDraftSignature, setSavedPendingCommentDraftSignature] = useState(() => serializePendingCommentDrafts({}));
    const [editorHydrationNonce, setEditorHydrationNonce] = useState(0);

    const viewportRef = useRef<HTMLDivElement>(null);
    const pageRef = useRef<HTMLDivElement>(null);
    const layoutRef = useRef<HTMLElement>(null);
    const sessionIdRef = useRef(createSessionId());
    const saveQueueRef = useRef(Promise.resolve());
    const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const consecutiveHeartbeatFailuresRef = useRef(0);
    const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const editRevisionRef = useRef(0);
    const mutationNonceRef = useRef(0);
    const quickCommentNonceRef = useRef(0);
    const correctionNonceRef = useRef(0);
    const suggestionFocusNonceRef = useRef(0);
    const feedbackFocusNonceRef = useRef(0);
    const dirtyRef = useRef(false);
    const hasUnsavedChangesRef = useRef(false);
    const suggestionGenerationActiveRef = useRef(false);
    const savedPendingCommentDraftSignatureRef = useRef(savedPendingCommentDraftSignature);
    const modeRef = useRef<PageMode>('review');
    const submissionRef = useRef<WritingSubmission | null>(null);
    const publishedGradingRef = useRef<PublishedWritingGrading | null>(null);
    const serverDraftRef = useRef<WritingGradingDraft | null>(null);
    const taskStatesRef = useRef<Partial<Record<1 | 2, TaskEditorState>>>({});
    const lockInfoRef = useRef<WritingGradingLock | null>(null);
    const pendingCommentDraftsRef = useRef<Partial<Record<1 | 2, PendingCommentDraft>>>({});
    const previousActiveTaskRef = useRef<1 | 2>(activeTask);
    const essayEditorRef = useRef<EssayEditorHandle>(null);
    const activeOverlayRef = useRef<ActiveGradingOverlay>(null);
    const overlayTriggerRef = useRef<HTMLElement | null>(null);
    const composerEscapeHandlerRef = useRef<(() => boolean) | null>(null);
    const focusedCommentIdRef = useRef<string | null>(null);
    const hasNativeModalOpenRef = useRef(false);
    const activeUndoToastIdsRef = useRef<Set<string>>(new Set());
    const lastUndoToastIdRef = useRef<string | null>(null);

    const registerComposerEscapeHandler = useCallback((handler: (() => boolean) | null) => {
        composerEscapeHandlerRef.current = handler;
    }, []);

    const dismissTrackedUndoToasts = useCallback(() => {
        activeUndoToastIdsRef.current.forEach((id) => {
            toast.dismiss(id);
        });
        activeUndoToastIdsRef.current.clear();
        lastUndoToastIdRef.current = null;
    }, []);

    const showSingleUndoToast = useCallback((message: string, onUndo: () => void) => {
        if (lastUndoToastIdRef.current) {
            toast.dismiss(lastUndoToastIdRef.current);
            activeUndoToastIdsRef.current.delete(lastUndoToastIdRef.current);
            lastUndoToastIdRef.current = null;
        }

        const toastId = `wgp-undo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        let invoked = false;
        activeUndoToastIdsRef.current.add(toastId);
        lastUndoToastIdRef.current = toastId;

        toast.show({
            id: toastId,
            title: 'Comment updated',
            message,
            tone: 'info',
            action: {
                label: 'Undo',
                onClick: () => {
                    if (invoked || modeRef.current !== 'editing') {
                        return;
                    }
                    invoked = true;
                    toast.dismiss(toastId);
                    activeUndoToastIdsRef.current.delete(toastId);
                    if (lastUndoToastIdRef.current === toastId) {
                        lastUndoToastIdRef.current = null;
                    }
                    onUndo();
                },
            },
        });
    }, []);

    const openOverlay = useCallback((nextOverlay: ActiveGradingOverlay, triggerEl?: HTMLElement | null) => {
        if (nextOverlay === null) {
            setActiveOverlay(null);
            activeOverlayRef.current = null;
            overlayTriggerRef.current = null;
            setQuickCommentSnapshot(null);
            return;
        }
        overlayTriggerRef.current = triggerEl
            ?? (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null);
        if (nextOverlay.kind !== 'correction-popup') {
            setCorrectionRequest(null);
            setFocusedCorrectionId(null);
        }
        if (nextOverlay.kind !== 'quick-comments') {
            setQuickCommentSnapshot(null);
        }
        activeOverlayRef.current = nextOverlay;
        setActiveOverlay(nextOverlay);
    }, []);

    const closeOverlay = useCallback((options?: { restoreFocus?: boolean }) => {
        const previousOverlay = activeOverlayRef.current;
        const triggerToRestore = overlayTriggerRef.current;
        activeOverlayRef.current = null;
        overlayTriggerRef.current = null;
        setActiveOverlay(null);

        if (previousOverlay?.kind === 'correction-popup') {
            setCorrectionRequest(null);
            setFocusedCorrectionId(null);
        }
        if (previousOverlay?.kind === 'quick-comments') {
            setQuickCommentSnapshot(null);
        }
        if (options?.restoreFocus && triggerToRestore && triggerToRestore.isConnected) {
            triggerToRestore.focus({ preventScroll: true });
        }
    }, []);

    const handleQuickCommentsOpenChange = useCallback((nextOpen: boolean) => {
        if (nextOpen) {
            const snapshot = essayEditorRef.current?.captureSelectionSnapshot() ?? null;
            setQuickCommentSnapshot(snapshot);
            const trigger = pageRef.current?.querySelector<HTMLElement>('#quick-comments-fab') ?? null;
            openOverlay({ kind: 'quick-comments' }, trigger);
        } else {
            setQuickCommentSnapshot(null);
            if (activeOverlayRef.current?.kind === 'quick-comments') {
                closeOverlay({ restoreFocus: false });
            }
        }
    }, [closeOverlay, openOverlay]);

    const handleToggleBandGuide = useCallback((nextOpen: boolean, triggerEl: HTMLButtonElement | null) => {
        trackAction('toggleBandGuide', { submissionId, taskNumber: activeTask, open: nextOpen });
        if (nextOpen) {
            openOverlay({ kind: 'band-guide' }, triggerEl);
        } else if (activeOverlayRef.current?.kind === 'band-guide') {
            closeOverlay({ restoreFocus: false });
        }
    }, [activeTask, closeOverlay, openOverlay, submissionId, trackAction]);

    useEffect(() => {
        activeOverlayRef.current = activeOverlay;
    }, [activeOverlay]);

    useEffect(() => {
        focusedCommentIdRef.current = focusedCommentId;
    }, [focusedCommentId]);

    useEffect(() => {
        hasNativeModalOpenRef.current = Boolean(
            leaveDialogOpen
            || takeoverDialogOpen
            || regradeDialogOpen
            || suggestionReviewOpen
            || promptLightboxOpen,
        );
    }, [leaveDialogOpen, promptLightboxOpen, regradeDialogOpen, suggestionReviewOpen, takeoverDialogOpen]);

    // Dismiss tracked undo toasts on submission change or exit to review mode (never toast.clear() in production)
    useEffect(() => {
        if (mode !== 'editing') {
            dismissTrackedUndoToasts();
        }
    }, [dismissTrackedUndoToasts, mode]);

    useEffect(() => {
        dismissTrackedUndoToasts();
    }, [dismissTrackedUndoToasts, submissionId]);

    // Contract 2 — Single capture-phase Escape priority stack
    useEffect(() => {
        const handleEscapeCapture = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') {
                return;
            }

            // Priority 1: Native modal <dialog> open — yield completely
            if (hasNativeModalOpenRef.current || document.querySelector('dialog[open]')) {
                return;
            }

            // Priority 2: Active overlay open — close overlay and restore trigger focus
            if (activeOverlayRef.current !== null) {
                event.preventDefault();
                event.stopPropagation();
                closeOverlay({ restoreFocus: true });
                return;
            }

            // Priority 3: Open CommentComposer (mode="new" or inline mode="edit")
            if (composerEscapeHandlerRef.current) {
                event.preventDefault();
                event.stopPropagation();
                const discarded = composerEscapeHandlerRef.current();
                if (discarded && focusedCommentIdRef.current) {
                    essayEditorRef.current?.focusCommentMark(focusedCommentIdRef.current);
                }
                return;
            }

            // Priority 4: Focused CommentCard in rail — clear focus and return focus to essay mark
            if (focusedCommentIdRef.current) {
                const targetCommentId = focusedCommentIdRef.current;
                event.preventDefault();
                event.stopPropagation();
                setFocusedCommentId(null);
                setFocusedCommentAnchorViewportTop(null);
                essayEditorRef.current?.focusCommentMark(targetCommentId);
            }
        };

        document.addEventListener('keydown', handleEscapeCapture, { capture: true });
        return () => document.removeEventListener('keydown', handleEscapeCapture, { capture: true });
    }, [closeOverlay]);

    useEffect(() => {
        dirtyRef.current = dirty;
    }, [dirty]);

    useEffect(() => {
        savedPendingCommentDraftSignatureRef.current = savedPendingCommentDraftSignature;
    }, [savedPendingCommentDraftSignature]);

    useEffect(() => {
        if (previousActiveTaskRef.current === activeTask) {
            return;
        }

        previousActiveTaskRef.current = activeTask;
        setReviewFeedbackTab('taskSummary');
        setLastUsedCommentCategory((current) => remapCommentCategoryForTask(current, activeTask));
    }, [activeTask]);

    useEffect(() => {
        hasUnsavedChangesRef.current = dirty
            || serializePendingCommentDrafts(pendingCommentDrafts) !== savedPendingCommentDraftSignatureRef.current;
    }, [dirty, pendingCommentDrafts]);

    useEffect(() => {
        modeRef.current = mode;
    }, [mode]);

    useEffect(() => {
        submissionRef.current = submission;
    }, [submission]);

    useEffect(() => {
        publishedGradingRef.current = publishedGrading;
    }, [publishedGrading]);

    useEffect(() => {
        serverDraftRef.current = serverDraft;
    }, [serverDraft]);

    useEffect(() => {
        taskStatesRef.current = taskStates;
    }, [taskStates]);

    useEffect(() => {
        lockInfoRef.current = lockInfo;
    }, [lockInfo]);

    useEffect(() => {
        pendingCommentDraftsRef.current = pendingCommentDrafts;
    }, [pendingCommentDrafts]);

    const showStatus = useCallback((message: string) => {
        setStatusMessage(message);
        if (statusTimerRef.current) {
            clearTimeout(statusTimerRef.current);
        }
        statusTimerRef.current = setTimeout(() => setStatusMessage(null), 4000);
    }, []);

    const handleLogout = useCallback(async () => {
        try {
            await logout();
            navigateTo('LOGIN', undefined, { replace: true });
        } catch (logoutError) {
            console.error('Logout error:', logoutError);
        }
    }, [logout, navigateTo]);

    const openLeaveWarning = useCallback((
        source: 'back-to-queue' | 'header-navigation' | 'logout',
        intent: PendingLeaveIntent,
    ) => {
        const hasUnsaved = modeRef.current === 'editing' && hasUnsavedChangesRef.current;
        const generating = suggestionGenerationActiveRef.current;
        if (!hasUnsaved && !generating) {
            return false;
        }

        trackAction('showSuggestionLeaveWarning', {
            submissionId,
            taskNumber: activeTask,
            reason: generating
                ? (hasUnsaved ? 'unsaved-and-generating' : 'generating')
                : 'unsaved-only',
            source,
        });
        setPendingLeaveIntent(intent);
        setLeaveDialogOpen(true);
        return true;
    }, [activeTask, submissionId, trackAction]);

    const buildCurrentDraft = useCallback(() => {
        if (!submissionId || !user?.uid) {
            return null;
        }

        const draft = buildDraftFromPageState(
            submissionId,
            user.uid,
            user.displayName || user.email || 'Teacher',
            taskStatesRef.current,
            pendingCommentDraftsRef.current,
            serverDraftRef.current,
        );

        draft.basedOnPublishedVersion = serverDraftRef.current?.basedOnPublishedVersion
            ?? publishedGradingRef.current?.auditVersion
            ?? 0;

        return draft;
    }, [submissionId, user?.displayName, user?.email, user?.uid]);

    const setTaskState = useCallback((taskNumber: 1 | 2, updater: (current: TaskEditorState) => TaskEditorState) => {
        editRevisionRef.current += 1;
        setTaskStates((current) => {
            const existing = current[taskNumber];
            if (!existing) return current;
            return { ...current, [taskNumber]: updater(existing) };
        });
        setDirty(true);
    }, []);

    const setPendingCommentDraft = useCallback((taskNumber: 1 | 2, draft: PendingCommentDraft | null) => {
        editRevisionRef.current += 1;
        setPendingCommentDrafts((current) => {
            if (!draft) {
                if (!current[taskNumber]) {
                    return current;
                }

                const next = { ...current };
                delete next[taskNumber];
                return next;
            }

            return {
                ...current,
                [taskNumber]: draft,
            };
        });
    }, []);

    const activeTaskState = taskStates[activeTask];
    const activePendingCommentDraft = pendingCommentDrafts[activeTask] || null;
    const taskCount = submission?.tasks.length || 1;
    const ownsDraft = Boolean(user?.uid && serverDraft?.ownerTeacherId === user.uid);
    const foreignDraftOwnerId = submission?.gradingDraftMeta?.ownerTeacherId;
    const hasForeignDraft = Boolean(foreignDraftOwnerId && foreignDraftOwnerId !== user?.uid);
    const hasUnsavedPendingCommentDrafts = serializePendingCommentDrafts(pendingCommentDrafts) !== savedPendingCommentDraftSignature;
    const hasUnsavedChanges = dirty || hasUnsavedPendingCommentDrafts;
    const currentLockIsOwned = Boolean(
        user?.uid
        && lockInfo?.teacherId === user.uid
        && lockInfo.sessionId === sessionIdRef.current
        && lockInfo.expiresAt > Date.now()
    );
    const isSameTeacherOtherTabLock = Boolean(
        user?.uid
        && lockConflict
        && lockConflict.teacherId === user.uid
        && lockConflict.sessionId !== sessionIdRef.current
        && lockConflict.expiresAt > Date.now()
    );

    const commentOrderById = useMemo(
        () => computeCommentOrderById(activeTaskState?.comments || []),
        [activeTaskState?.comments],
    );

    const activeCommentCount = useMemo(
        () => (activeTaskState?.comments || []).filter((comment) => comment.status === 'active').length,
        [activeTaskState?.comments],
    );

    const pendingSuggestionCount = useMemo(() => {
        const taskResult = suggestionCache?.perTask?.[activeTask];
        if (!taskResult) return 0;
        const all = [
            ...taskResult.grammar.comments,
            ...taskResult.grammar.corrections,
            ...taskResult.vocabularyExpression.comments,
            ...taskResult.vocabularyExpression.corrections,
        ];
        return all.filter((item) => item.reviewStatus === 'pending').length;
    }, [activeTask, suggestionCache]);

    const liveTaskBand = useMemo(
        () => (activeTaskState ? calculateLiveTaskBand(activeTaskState) : null),
        [activeTaskState],
    );

    const liveOverallBand = useMemo(
        () => (submission ? calculateLiveOverallBand(taskStates, submission.testMeta.format) : null),
        [submission, taskStates],
    );

    const submissionReadiness = useMemo(() => {
        const readinessTasks = Object.values(taskStates)
            .filter((task): task is TaskEditorState => Boolean(task))
            .map((task) => createReadinessTaskInput(task, Boolean(pendingCommentDrafts[task.taskNumber])));

        return evaluateWritingSubmissionReadiness(readinessTasks);
    }, [pendingCommentDrafts, taskStates]);
    const activeTaskReadiness = submissionReadiness.tasks[activeTask];
    const incompleteSiblingTaskNumber = useMemo<1 | 2 | null>(() => {
        for (const task of Object.values(taskStates)) {
            if (!task || task.taskNumber === activeTask) continue;
            const readiness = submissionReadiness.tasks[task.taskNumber];
            if (readiness && !readiness.publishReady) {
                return task.taskNumber;
            }
        }
        return null;
    }, [activeTask, submissionReadiness.tasks, taskStates]);

    const hasAnyPendingCommentDraft = submissionReadiness.hasAnyPendingCommentDraft;
    const hasPublishBlockingError = !submissionReadiness.canPublish;
    const suggestionApprovalBlockedReason = mode !== 'editing'
        ? 'Open the grading session to approve suggestions into comments or corrections.'
        : editorViewMode === 'original'
            ? 'Switch back to Marked view to approve suggestions.'
            : activeTaskState?.isVoided
                ? 'Unvoid this task before approving suggestions.'
                : hasAnyPendingCommentDraft
                    ? 'Finish or cancel the open comment before approving another suggestion.'
                    : correctionRequest
                        ? 'Finish or cancel the open correction before approving another suggestion.'
                        : null;
    const suggestionApprovalBlocked = Boolean(suggestionApprovalBlockedReason);
    const activeSuggestionRunState = suggestionCache?.runStateByTask?.[activeTask] || null;
    const suggestionGenerationActive = suggestionsLoading || suggestionsReloading || activeSuggestionRunState?.status === 'generating';
    const suggestionCanGenerateMore = activeSuggestionRunState?.lastRunHasMorePotential === true
        || (activeSuggestionRunState?.status === 'incomplete' && activeSuggestionRunState?.lastRunHasMorePotential == null);
    const leaveWarningMode = suggestionGenerationActive
        ? (hasUnsavedChanges ? 'unsaved-and-generating' : 'generating-only')
        : 'unsaved-only';

    useEffect(() => {
        suggestionGenerationActiveRef.current = suggestionGenerationActive;
    }, [suggestionGenerationActive]);

    const clearTaskScopedTransientState = useCallback(() => {
        setFocusedCommentId(null);
        setFocusedCorrectionId(null);
        setFocusedCommentAnchorViewportTop(null);
        setHoveredCommentId(null);
        setAnchorPositions([]);
        setHasSelectionInEditor(false);
        activeOverlayRef.current = null;
        overlayTriggerRef.current = null;
        setActiveOverlay(null);
        setEditorSelectionState({
            hasSelection: false,
            from: null,
            to: null,
            selectedText: '',
            containsComment: false,
            containsCorrection: false,
        });
        setPendingQuickComment(null);
        setQuickCommentSnapshot(null);
        setPendingCorrection(null);
        setPendingCommentMutation(null);
        setPendingSuggestionFocus(null);
        setCorrectionRequest(null);
        setSuggestionReviewOpen(false);
    }, []);

    const resetFromGradingSource = useCallback((
        nextSubmission: WritingSubmission,
        nextPublished: PublishedWritingGrading | null,
        nextDraft: WritingGradingDraft | null
    ) => {
        const source = nextDraft?.perTask || nextPublished?.perTask;
        setTaskStates(buildTaskStates(nextSubmission, source));
        setPublishedGrading(nextPublished);
        setServerDraft(nextDraft);
        setLastSavedAt(nextDraft?.updatedAt ?? null);
        setSubmission(nextSubmission);
        setPendingCommentDrafts(nextDraft?.pendingCommentDrafts ?? {});
        setSavedPendingCommentDraftSignature(serializePendingCommentDrafts(nextDraft?.pendingCommentDrafts ?? {}));
        setEditorHydrationNonce((current) => current + 1);
        setActiveTask((current) => getInitialActiveWritingTask(nextSubmission, current));
        clearTaskScopedTransientState();
        setEditorViewMode('marked');
        setDirty(false);
        setAutosaveRetryCount(0);
    }, [clearTaskScopedTransientState]);

    const releaseLock = useCallback(async () => {
        const currentLock = lockInfoRef.current;
        if (!submissionId || !user?.uid || !currentLock) {
            return;
        }

        const owned = (
            currentLock.teacherId === user.uid
            && currentLock.sessionId === sessionIdRef.current
        );
        if (!owned) {
            return;
        }

        lockInfoRef.current = null;
        setLockInfo(null);
        await releaseWritingGradingLock(submissionId, user.uid, sessionIdRef.current).catch(() => undefined);
    }, [submissionId, user?.uid]);

    const acquireLock = useCallback(async (options?: { forceSameTeacherTakeover?: boolean }) => {
        if (!submissionId || !user?.uid) {
            return false;
        }

        const response = await acquireWritingGradingLock({
            submissionId,
            teacherId: user.uid,
            teacherName: user.displayName || user.email || 'Teacher',
            sessionId: sessionIdRef.current,
            forceSameTeacherTakeover: options?.forceSameTeacherTakeover,
        });

        if (!response.success || !response.lock) {
            setLockConflict(response.conflict || null);
            return false;
        }

        consecutiveHeartbeatFailuresRef.current = 0;
        setLockInfo(response.lock);
        setLockConflict(null);
        trackAction(options?.forceSameTeacherTakeover ? 'takeoverOwnLock' : 'acquireLock', {
            submissionId,
            mode: modeRef.current,
        });
        return true;
    }, [submissionId, trackAction, user?.displayName, user?.email, user?.uid]);

    // Initial load: resolve tab-stable session ID, submission, presets, local backup, and real lock state.
    useEffect(() => {
        if (!submissionId || !user?.uid) {
            return;
        }

        let isActive = true;

        const load = async () => {
            setLoading(true);
            setError(null);
            setRecoveredLocalBackup(false);
            setPromptImageFailedTask({});

            try {
                // Establish tab-stable session ID before inspecting or acquiring locks
                try {
                    const existingTabId = await sessionStore?.getString?.(getTabSessionStorageKey());
                    if (existingTabId) {
                        sessionIdRef.current = existingTabId;
                    } else {
                        await sessionStore?.set?.(getTabSessionStorageKey(), sessionIdRef.current);
                    }
                } catch {
                    // Fallback to in-memory sessionIdRef
                }

                const [gradingResult, presets, localBackup, initialLock, savedRecentPresets] = await Promise.all([
                    getWritingSubmissionForGrading(submissionId, user.uid),
                    getTeacherQuickCommentPresets(user.uid),
                    storage.get<LocalDraftBackup>(getDraftStorageKey(submissionId)),
                    getWritingGradingLock(submissionId).catch(() => null),
                    storage.get<string[]>(getQuickCommentRecentStorageKey(user.uid)).catch(() => null),
                ]);

                if (!gradingResult.success || !gradingResult.data) {
                    throw new Error(gradingResult.error || 'Failed to load writing submission');
                }

                if (!isActive) {
                    return;
                }

                if (Array.isArray(savedRecentPresets)) {
                    setRecentQuickCommentIds(
                        savedRecentPresets
                            .filter((id): id is string => typeof id === 'string' && id.length > 0)
                            .slice(0, 3),
                    );
                } else {
                    setRecentQuickCommentIds([]);
                }

                const data: WritingSubmissionForGrading = gradingResult.data;
                const serverOwnedDraft = data.gradingDraft;
                const published = data.publishedGrading || data.submission.publishedGrading || null;
                const backupMatches = Boolean(
                    localBackup
                    && localBackup.submissionId === submissionId
                    && localBackup.draft.ownerTeacherId === user.uid
                    && localBackup.draft.basedOnPublishedVersion === (published?.auditVersion ?? 0)
                    && localBackup.savedAt > (serverOwnedDraft?.updatedAt ?? 0)
                );
                const preferredDraft = backupMatches ? localBackup!.draft : serverOwnedDraft;
                const nextHasForeignDraft = Boolean(
                    data.submission.gradingDraftMeta?.ownerTeacherId
                    && data.submission.gradingDraftMeta.ownerTeacherId !== user.uid
                );

                setQuickCommentPresets(presets);
                resetFromGradingSource(data.submission, published, preferredDraft);

                if (backupMatches) {
                    setRecoveredLocalBackup(true);
                    setDirty(true);
                }

                // Best-effort read-time fallback for older submissions missing snapshotted modelAnswer / rubricNotes
                const needsReferenceFallback = data.submission.tasks.some(
                    (task) => !task.modelAnswer && !task.rubricNotes && !task.promptImageCaption,
                );
                if (needsReferenceFallback && data.submission.testMeta?.testId) {
                    void getWritingTestTaskReferences(data.submission.testMeta.testId).then((refs) => {
                        if (isActive && Object.keys(refs).length > 0) {
                            setTestTaskReferences(refs);
                        }
                    });
                } else {
                    setTestTaskReferences({});
                }

                const now = Date.now();
                const hasLiveConflict = Boolean(
                    initialLock
                    && initialLock.expiresAt > now
                    && (initialLock.teacherId !== user.uid || initialLock.sessionId !== sessionIdRef.current)
                );

                const shouldAutoEnterEditing = (
                    (gradingIntent === 'grade' || gradingIntent === 'resume' || gradingIntent === 'import')
                    && !nextHasForeignDraft
                    && !hasLiveConflict
                );

                if (shouldAutoEnterEditing) {
                    const lockResult = await acquireWritingGradingLock({
                        submissionId,
                        teacherId: user.uid,
                        teacherName: user.displayName || user.email || 'Teacher',
                        sessionId: sessionIdRef.current,
                    });
                    if (!isActive) return;

                    if (lockResult.success && lockResult.lock) {
                        consecutiveHeartbeatFailuresRef.current = 0;
                        setLockInfo(lockResult.lock);
                        setLockConflict(null);
                        setMode('editing');
                        trackAction('openSubmission', {
                            submissionId: data.submission.id,
                            state: data.submission.markingStatus,
                            intent: gradingIntent,
                        });
                    } else {
                        setLockConflict(lockResult.conflict || (hasLiveConflict ? initialLock : null));
                        setMode('review');
                    }
                } else {
                    setLockConflict(hasLiveConflict ? initialLock : null);
                    setMode('review');
                }
            } catch (loadError) {
                if (!isActive) {
                    return;
                }
                setError(loadError instanceof Error ? loadError.message : 'Failed to load writing grading page');
            } finally {
                if (isActive) {
                    setLoading(false);
                }
            }
        };

        void load();

        return () => {
            isActive = false;
        };
    }, [gradingIntent, resetFromGradingSource, submissionId, trackAction, user?.displayName, user?.email, user?.uid]);

    // Passive AI suggestion cache fetch ONLY on [activeTask, submission?.id] — never auto-generates or re-fires on autosave!
    useEffect(() => {
        const currentSubmissionId = submission?.id;
        if (!currentSubmissionId) {
            setSuggestionCache(null);
            setSuggestionsCacheLoading(false);
            setSuggestionsLoading(false);
            setSuggestionsReloading(false);
            setSuggestionReviewOpen(false);
            return;
        }

        let cancelled = false;
        setSuggestionsCacheLoading(true);

        void getWritingSuggestionCache(currentSubmissionId)
            .then((cached) => {
                if (cancelled) return;
                setSuggestionCache(cached);
                setSuggestionsCacheLoading(false);
            })
            .catch(() => {
                if (cancelled) return;
                setSuggestionsCacheLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [activeTask, submission?.id]);

    const loadSuggestions = useCallback(async (options: { force?: boolean; source?: 'open' | 'force' | 'continue' } = {}) => {
        const currentSubmission = submissionRef.current;
        if (!currentSubmission) {
            return;
        }

        suggestionGenerationActiveRef.current = true;

        if (options.force) {
            setSuggestionsReloading(true);
            trackAction('reloadSuggestions', { submissionId: currentSubmission.id });
            trackAction(options.source === 'continue' ? 'generateMoreSuggestions' : 'generateSuggestions', {
                submissionId: currentSubmission.id,
                source: options.source || 'force',
                taskNumber: activeTask,
            });
        } else {
            setSuggestionsLoading(true);
            trackAction('generateSuggestions', {
                submissionId: currentSubmission.id,
                source: options.source || 'open',
                taskNumber: activeTask,
            });
        }

        const result = await getOrCreateWritingSuggestionCache(currentSubmission, {
            taskNumber: activeTask,
            force: options.force,
            source: options.source,
            sessionId: sessionIdRef.current,
        });
        if (result.success) {
            setSuggestionCache(result.data);
        } else {
            setSuggestionCache({
                submissionId: currentSubmission.id,
                status: 'failed',
                updatedAt: Date.now(),
                error: result.error,
                perTask: {},
                generatedFromEssayHashByTask: {},
                reviewStateByTask: {},
                runStateByTask: {},
            });
        }

        if (options.force) {
            setSuggestionsReloading(false);
        } else {
            setSuggestionsLoading(false);
        }
        suggestionGenerationActiveRef.current = false;
    }, [activeTask, trackAction]);

    const persistSuggestionReviewStatus = useCallback(async (
        suggestion: WritingSuggestionItem,
        status: 'pending' | 'approved' | 'dismissed',
        actionName: 'approveSuggestion' | 'dismissSuggestion' | 'restoreSuggestion',
        reviewLink?: WritingSuggestionReviewLink | null,
    ) => {
        const currentSubmission = submissionRef.current;
        if (!currentSubmission) {
            return false;
        }

        const result = await updateWritingSuggestionReviewStatus(
            currentSubmission.id,
            suggestion.taskNumber,
            suggestion.reviewKey,
            status,
            reviewLink,
        );

        if (!result.success) {
            showStatus(result.error || 'Failed to update suggestion review state.');
            return false;
        }

        setSuggestionCache(result.data);
        trackAction(actionName, {
            submissionId: currentSubmission.id,
            taskNumber: suggestion.taskNumber,
            focus: suggestion.focus,
            kind: suggestion.kind,
        });
        return true;
    }, [showStatus, trackAction]);

    const openSuggestionReview = useCallback((source: 'tab' | 'summary') => {
        if (!submissionRef.current) {
            return;
        }

        setSuggestionReviewOpen(true);
        trackAction('openSuggestionReview', {
            submissionId: submissionRef.current.id,
            taskNumber: activeTask,
            source,
        });
    }, [activeTask, trackAction]);

    const closeSuggestionReview = useCallback(() => {
        const currentSubmission = submissionRef.current;
        if (!suggestionReviewOpen) {
            return;
        }

        setSuggestionReviewOpen(false);
        if (!currentSubmission) {
            return;
        }

        trackAction('closeSuggestionReview', {
            submissionId: currentSubmission.id,
            taskNumber: activeTask,
        });
    }, [activeTask, suggestionReviewOpen, trackAction]);

    const reloadLatestGradingState = useCallback(async () => {
        if (!submissionId || !user?.uid) {
            return false;
        }

        const gradingResult = await getWritingSubmissionForGrading(submissionId, user.uid);
        if (!gradingResult.success || !gradingResult.data) {
            return false;
        }

        const data: WritingSubmissionForGrading = gradingResult.data;
        const published = data.publishedGrading || data.submission.publishedGrading || null;
        resetFromGradingSource(data.submission, published, data.gradingDraft);
        setRecoveredLocalBackup(false);
        setMode('review');
        showStatus('The grading state changed on another session. Latest data has been reloaded.');
        return true;
    }, [resetFromGradingSource, showStatus, submissionId, user?.uid]);

    const handleDismissLocalBackup = useCallback(async () => {
        if (!submissionId) return;
        await storage.remove(getDraftStorageKey(submissionId)).catch(() => undefined);
        setRecoveredLocalBackup(false);
        await reloadLatestGradingState();
        toast.info('Local unsaved backup discarded.');
    }, [reloadLatestGradingState, submissionId]);

    const startEditing = useCallback(async (
        reason: 'pending-review' | 'resume-draft' | 'start-regrade',
        options?: { forceSameTeacherTakeover?: boolean },
    ) => {
        if (!submission || !user?.uid) {
            return;
        }

        if (submission.gradingDraftMeta?.ownerTeacherId && submission.gradingDraftMeta.ownerTeacherId !== user.uid) {
            const latestLock = await getWritingGradingLock(submission.id);
            setLockConflict(latestLock);
            return;
        }

        const locked = await acquireLock({ forceSameTeacherTakeover: options?.forceSameTeacherTakeover });
        if (!locked) {
            return;
        }

        if (reason === 'start-regrade' && publishedGrading && !ownsDraft) {
            const nextTaskStates = buildTaskStates(submission, publishedGrading.perTask);
            const seededDraft = buildDraftFromPageState(
                submission.id,
                user.uid,
                user.displayName || user.email || 'Teacher',
                nextTaskStates,
                {},
            );
            seededDraft.basedOnPublishedVersion = publishedGrading.auditVersion;
            resetFromGradingSource(submission, publishedGrading, seededDraft);
        }

        setMode('editing');
        trackAction(reason === 'start-regrade' ? 'startRegrade' : 'openSubmission', {
            submissionId: submission.id,
            state: submission.markingStatus,
        });
    }, [
        acquireLock,
        ownsDraft,
        publishedGrading,
        resetFromGradingSource,
        submission,
        trackAction,
        user?.displayName,
        user?.email,
        user?.uid,
    ]);

    const saveLocalBackup = useCallback(async () => {
        if (!submissionId || !user?.uid || !hasUnsavedChangesRef.current) {
            return;
        }

        const draft = buildCurrentDraft();
        if (!draft) {
            return;
        }

        await storage.set(getDraftStorageKey(submissionId), {
            submissionId,
            draft,
            savedAt: Date.now(),
        } satisfies LocalDraftBackup);
    }, [buildCurrentDraft, submissionId, user?.uid]);

    const enqueueWrite = useCallback(async <T,>(job: () => Promise<T>) => {
        const next = saveQueueRef.current.then(job, job);
        saveQueueRef.current = next.then(() => undefined, () => undefined);
        return next;
    }, []);

    const persistDraft = useCallback(async (
        source: 'manual' | 'autosave',
        options?: { trackingSource?: 'manual' | 'autosave' | 'shortcut' },
    ) => {
        if (!submissionId || !submission || !user?.uid || !hasUnsavedChangesRef.current) {
            return true;
        }

        const currentLock = lockInfoRef.current;
        const ownsLiveLock = Boolean(
            currentLock
            && currentLock.teacherId === user.uid
            && currentLock.sessionId === sessionIdRef.current
            && currentLock.expiresAt > Date.now()
        );

        if (modeRef.current !== 'editing' || !ownsLiveLock) {
            await saveLocalBackup();
            return false;
        }

        return enqueueWrite(async () => {
            setSaving(true);
            const snapshotRevision = editRevisionRef.current;
            try {
                await saveLocalBackup();

                const draft = buildCurrentDraft();
                if (!draft) {
                    throw new Error('Unable to build draft snapshot');
                }

                const response = await saveGradingDraft(submissionId, draft, {
                    expectedDraftVersion: serverDraftRef.current?.version ?? null,
                    expectedPublishedVersion: publishedGradingRef.current?.auditVersion ?? 0,
                });

                if (!response.success || !response.data) {
                    const errorMessage = response.error || 'Failed to save draft';
                    if (isVersionConflictError(errorMessage)) {
                        await reloadLatestGradingState();
                    }
                    throw new Error(errorMessage);
                }

                setServerDraft(response.data);
                setLastSavedAt(response.data.updatedAt || Date.now());
                setSavedPendingCommentDraftSignature(serializePendingCommentDrafts(response.data.pendingCommentDrafts ?? {}));
                setSubmission((current) => current ? ({
                    ...current,
                    gradingDraftMeta: {
                        ownerTeacherId: response.data!.ownerTeacherId,
                        ownerTeacherName: response.data!.ownerTeacherName,
                        version: response.data!.version,
                        basedOnPublishedVersion: response.data!.basedOnPublishedVersion,
                        updatedAt: response.data!.updatedAt,
                    },
                    markingStatus: current.markingStatus === 'graded' ? 'graded' : 'pending-review',
                }) : current);

                // Only clear dirty flag if no newer edits occurred while save was in-flight
                if (editRevisionRef.current === snapshotRevision) {
                    setDirty(false);
                }
                setRecoveredLocalBackup(false);
                setAutosaveRetryCount(0);
                showStatus(source === 'autosave' ? 'Draft autosaved' : 'Draft saved');
                if (source === 'manual') {
                    toast.success('Draft saved.');
                }
                trackAction('saveDraft', { submissionId, source: options?.trackingSource ?? source });
                return true;
            } catch (saveError) {
                if (source === 'manual') {
                    toast.error(saveError instanceof Error ? saveError.message : 'Failed to save draft.');
                }
                throw saveError;
            } finally {
                setSaving(false);
            }
        });
    }, [
        buildCurrentDraft,
        enqueueWrite,
        reloadLatestGradingState,
        saveLocalBackup,
        showStatus,
        submission,
        submissionId,
        trackAction,
        user?.uid,
    ]);

    const navigateToNextInQueue = useCallback((nextId: string) => {
        navigateTo('TEACHER_GRADING_DETAIL', { submissionId: nextId }, {
            state: {
                ...(originState ? createTeacherOriginState(originState) : {}),
                gradingIntent: 'grade',
                queueSubmissionIds,
            },
        });
    }, [navigateTo, originState, queueSubmissionIds]);

    const executePublish = useCallback(async (reason?: string, options?: { advanceToNext?: boolean }) => {
        if (!submissionId || !submission || !user?.uid) {
            return;
        }

        if (!currentLockIsOwned) {
            showStatus('Your grading lock is not active. Reacquire it before publishing.');
            return;
        }

        if (hasPublishBlockingError) {
            showStatus(submissionReadiness.firstBlockingReason || 'Complete all non-voided scores and summaries before publishing.');
            return;
        }

        if (autosaveTimerRef.current) {
            clearTimeout(autosaveTimerRef.current);
            autosaveTimerRef.current = null;
        }

        setPublishing(true);

        try {
            let publishedOk = false;
            await enqueueWrite(async () => {
                const draft = buildCurrentDraft();
                if (!draft) {
                    throw new Error('Unable to build draft snapshot');
                }

                const response = await publishGrading(submissionId, draft, {
                    expectedDraftVersion: serverDraftRef.current?.version ?? null,
                    expectedPublishedVersion: publishedGradingRef.current?.auditVersion ?? 0,
                    reason: reason || undefined,
                });

                if (!response.success || !response.data) {
                    const errorMessage = response.error || 'Failed to publish grading';
                    if (isVersionConflictError(errorMessage)) {
                        await reloadLatestGradingState();
                    }
                    throw new Error(errorMessage);
                }

                const nextPublished = response.data;
                setPublishedGrading(nextPublished);
                setServerDraft(null);
                setLastSavedAt(null);
                setSubmission((current) => current ? ({
                    ...current,
                    publishedGrading: nextPublished,
                    gradingDraftMeta: null,
                    markingStatus: 'graded',
                }) : current);
                setDirty(false);
                setRecoveredLocalBackup(false);
                await storage.remove(getDraftStorageKey(submissionId));
                await releaseLock();
                setMode('review');
                showStatus('Grading published');
                if (response.projectionSynced === false) {
                    toast.warning('Grading published, but the result summary projection will sync later.');
                } else {
                    toast.success('Grading published.');
                }
                trackAction(options?.advanceToNext ? 'publishAndNext' : 'submitGrading', {
                    submissionId,
                    auditVersion: nextPublished.auditVersion,
                });
                publishedOk = true;
            });

            if (publishedOk && options?.advanceToNext && nextQueueSubmissionId) {
                navigateToNextInQueue(nextQueueSubmissionId);
            }
        } catch (publishError) {
            const errorMessage = publishError instanceof Error ? publishError.message : 'Failed to publish grading';
            showStatus(errorMessage);
            toast.error(errorMessage);
        } finally {
            setPublishing(false);
        }
    }, [
        buildCurrentDraft,
        currentLockIsOwned,
        enqueueWrite,
        hasPublishBlockingError,
        navigateToNextInQueue,
        nextQueueSubmissionId,
        releaseLock,
        reloadLatestGradingState,
        showStatus,
        submission,
        submissionId,
        submissionReadiness.firstBlockingReason,
        trackAction,
        user?.uid,
    ]);

    const handlePublish = useCallback(async (options?: { advanceToNext?: boolean }) => {
        if (publishedGradingRef.current) {
            setRegradeReason('');
            setRegradeError(null);
            setRegradeAdvanceNext(Boolean(options?.advanceToNext));
            setRegradeDialogOpen(true);
            return;
        }

        await executePublish(undefined, options);
    }, [executePublish]);

    const handleDiscardTakeover = useCallback(async () => {
        if (!submission || !user?.uid || !submission.gradingDraftMeta?.ownerTeacherId || submission.gradingDraftMeta.ownerTeacherId === user.uid) {
            return;
        }

        const latestLock = await getWritingGradingLock(submission.id);
        if (latestLock && latestLock.expiresAt > Date.now() && latestLock.teacherId !== user.uid) {
            setLockConflict(latestLock);
            showStatus('Another teacher still has an active lock. Takeover is blocked until the lock expires.');
            return;
        }
        setTakeoverReason('');
        setTakeoverDialogOpen(true);
    }, [showStatus, submission, user?.uid]);

    const confirmDiscardTakeover = useCallback(async () => {
        if (!submission || !user?.uid) {
            return;
        }

        const reason = takeoverReason.trim();
        if (!reason) {
            showStatus('A takeover reason is required.');
            return;
        }

        setTakeoverSubmitting(true);
        try {
            const discardResult = await discardPrivateDraft(submission.id, {
                actorTeacherId: user.uid,
                actorTeacherName: user.displayName || user.email || 'Teacher',
                reason,
            });

            if (!discardResult.success) {
                const errorMessage = discardResult.error || 'Failed to discard the private draft';
                showStatus(errorMessage);
                toast.error(errorMessage);
                return;
            }

            setTakeoverDialogOpen(false);
            setSubmission((current) => current ? ({ ...current, gradingDraftMeta: null }) : current);
            trackAction('discardDraftTakeover', { submissionId: submission.id });
            const locked = await acquireLock();
            if (!locked) {
                return;
            }

            setMode('editing');
            showStatus('Private draft discarded. You now own the grading draft.');
            toast.success('Private draft discarded. You now own the grading draft.');
        } finally {
            setTakeoverSubmitting(false);
        }
    }, [
        acquireLock,
        showStatus,
        submission,
        takeoverReason,
        trackAction,
        user?.displayName,
        user?.email,
        user?.uid,
    ]);

    // Live lock watch + resilient lock heartbeat (Rule #6: uses refs for hot values; saves local backup + tolerates 1 transient blip)
    useEffect(() => {
        if (mode !== 'editing') {
            if (heartbeatTimerRef.current) {
                clearInterval(heartbeatTimerRef.current);
                heartbeatTimerRef.current = null;
            }
            return;
        }

        if (!submissionId || !user?.uid) {
            return;
        }

        let cancelled = false;
        const unsubscribeLock = subscribeWritingGradingLock(submissionId, (liveLock) => {
            if (cancelled || modeRef.current !== 'editing') {
                return;
            }

            if (liveLock && (liveLock.teacherId !== user.uid || liveLock.sessionId !== sessionIdRef.current)) {
                lockInfoRef.current = null;
                setLockInfo(null);
                setLockConflict(liveLock);
                setMode('review');
                void cancelWritingGradingLockDisconnect(submissionId).catch(() => undefined);
                void saveLocalBackup().catch(() => undefined);
                trackAction('lockExpired', { submissionId });
                const takeoverMessage = liveLock.teacherId === user.uid
                    ? 'This submission was opened in another browser tab. Unsaved edits were backed up locally.'
                    : 'Another teacher took over grading this submission. Unsaved edits were backed up locally.';
                showStatus(takeoverMessage);
                toast.warning(takeoverMessage);
            }
        });

        if (!heartbeatTimerRef.current) {
            heartbeatTimerRef.current = setInterval(() => {
                const currentLock = lockInfoRef.current;
                if (!currentLock || currentLock.teacherId !== user.uid || currentLock.sessionId !== sessionIdRef.current) {
                    return;
                }

                const teacherName = currentLock.teacherName || user.displayName || user.email || 'Teacher';
                void renewWritingGradingLock(submissionId, user.uid, sessionIdRef.current, teacherName)
                    .then(async (result) => {
                        if (cancelled || modeRef.current !== 'editing') {
                            return;
                        }

                        if (result.success && result.lock) {
                            consecutiveHeartbeatFailuresRef.current = 0;
                            setLockInfo(result.lock);
                            return;
                        }

                        await saveLocalBackup().catch(() => undefined);
                        if (cancelled || modeRef.current !== 'editing') {
                            return;
                        }

                        consecutiveHeartbeatFailuresRef.current += 1;
                        const hardLoss = isHardLockLossError(result.error);

                        if (hardLoss || consecutiveHeartbeatFailuresRef.current >= 2) {
                            lockInfoRef.current = null;
                            setLockInfo(null);
                            if (result.conflict) {
                                setLockConflict(result.conflict);
                            }
                            setMode('review');
                            trackAction('lockExpired', { submissionId });
                            const lockError = result.error || 'Your grading lock expired. Unsaved edits were backed up locally.';
                            showStatus(lockError);
                            toast.warning(lockError);
                        } else {
                            showStatus('Connection hiccup renewing lock — retrying...');
                        }
                    })
                    .catch(async () => {
                        if (cancelled || modeRef.current !== 'editing') {
                            return;
                        }

                        await saveLocalBackup().catch(() => undefined);
                        if (cancelled || modeRef.current !== 'editing') {
                            return;
                        }

                        consecutiveHeartbeatFailuresRef.current += 1;
                        if (consecutiveHeartbeatFailuresRef.current >= 2) {
                            lockInfoRef.current = null;
                            setLockInfo(null);
                            setMode('review');
                            trackAction('lockExpired', { submissionId });
                            toast.warning('Unable to renew grading lock. Unsaved edits were backed up locally.');
                        }
                    });
            }, WRITING_GRADING_LOCK_HEARTBEAT_MS);
        }

        return () => {
            cancelled = true;
            unsubscribeLock();
            if (heartbeatTimerRef.current) {
                clearInterval(heartbeatTimerRef.current);
                heartbeatTimerRef.current = null;
            }
        };
    }, [mode, saveLocalBackup, showStatus, submissionId, trackAction, user?.displayName, user?.email, user?.uid]);

    // Autosave with exponential-like retry backoff so failures don't silently kill autosave forever
    useEffect(() => {
        if (mode !== 'editing' || !hasUnsavedChanges) {
            if (autosaveTimerRef.current) {
                clearTimeout(autosaveTimerRef.current);
                autosaveTimerRef.current = null;
            }
            return;
        }

        const delayMs = autosaveRetryCount === 0
            ? 30_000
            : Math.min(60_000, 15_000 * autosaveRetryCount);

        autosaveTimerRef.current = setTimeout(() => {
            void persistDraft('autosave').catch((saveError) => {
                setAutosaveRetryCount((count) => count + 1);
                showStatus(
                    saveError instanceof Error
                        ? `Autosave failed (${saveError.message}) — retrying shortly`
                        : 'Autosave failed — retrying shortly',
                );
            });
        }, delayMs);

        return () => {
            if (autosaveTimerRef.current) {
                clearTimeout(autosaveTimerRef.current);
                autosaveTimerRef.current = null;
            }
        };
    }, [autosaveRetryCount, hasUnsavedChanges, mode, persistDraft, showStatus]);

    useEffect(() => {
        const handleBeforeUnload = (event: BeforeUnloadEvent) => {
            const hasUnsaved = modeRef.current === 'editing' && hasUnsavedChangesRef.current;
            const generatingSuggestions = suggestionGenerationActiveRef.current;
            if (!hasUnsaved && !generatingSuggestions) {
                return;
            }

            event.preventDefault();
            event.returnValue = '';
            if (generatingSuggestions) {
                trackAction('showSuggestionLeaveWarning', {
                    submissionId,
                    taskNumber: activeTask,
                    reason: hasUnsaved ? 'unsaved-and-generating' : 'generating',
                    source: 'beforeunload',
                });
            }
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [activeTask, submissionId, trackAction]);

    useEffect(() => () => {
        if (statusTimerRef.current) {
            clearTimeout(statusTimerRef.current);
        }
        if (heartbeatTimerRef.current) {
            clearInterval(heartbeatTimerRef.current);
        }
        if (autosaveTimerRef.current) {
            clearTimeout(autosaveTimerRef.current);
        }
        dismissTrackedUndoToasts();
        void releaseLock();
    }, [dismissTrackedUndoToasts, releaseLock]);

    const handleEditorSelectionStateChange = useCallback((selection: EssaySelectionState) => {
        setEditorSelectionState(selection);
        setHasSelectionInEditor(selection.hasSelection);
    }, []);

    // Measure essay mark anchor coordinates for gutter markers & initial alignment
    useEffect(() => {
        const editorContainer = pageRef.current?.querySelector('#essay-editor-container') as HTMLElement | null;
        if (!editorContainer) {
            return;
        }

        const updatePositions = () => {
            const bodyEl = (editorContainer.querySelector('.essay-editor-body') as HTMLElement | null) ?? editorContainer;
            const bodyRect = bodyEl.getBoundingClientRect();
            const containerRect = editorContainer.getBoundingClientRect();

            const nextAnchors = (activeTaskState?.comments || [])
                .filter((comment) => comment.status !== 'deleted')
                .map((comment) => ({
                    id: comment.id,
                    selector: `[data-comment-id="${escapeAttrValue(comment.id)}"]`,
                }))
                .map(({ id, selector }) => {
                    const mark = editorContainer.querySelector(selector) as HTMLElement | null;
                    if (!mark) {
                        return null;
                    }

                    const markRect = mark.getBoundingClientRect();
                    // Measure relative to .essay-editor-body (which contains .essay-editor-gutter and scrolls with the text)
                    const anchorTop = Math.max(0, Math.round(markRect.top - bodyRect.top));
                    return {
                        commentId: id,
                        anchorTop,
                        anchorRight: markRect.right - containerRect.left,
                        anchorCenterY: anchorTop + (markRect.height / 2),
                        anchorViewportTop: markRect.top,
                    } satisfies CommentAnchorPosition;
                })
                .filter((item): item is CommentAnchorPosition => Boolean(item));

            setAnchorPositions(nextAnchors);
            setEditorScrollTop(editorContainer.scrollTop);
        };

        const viewportContainer = viewportRef.current;
        const raf = requestAnimationFrame(updatePositions);
        editorContainer.addEventListener('scroll', updatePositions, { passive: true });
        viewportContainer?.addEventListener('scroll', updatePositions, { passive: true });
        window.addEventListener('resize', updatePositions);

        return () => {
            cancelAnimationFrame(raf);
            editorContainer.removeEventListener('scroll', updatePositions);
            viewportContainer?.removeEventListener('scroll', updatePositions);
            window.removeEventListener('resize', updatePositions);
        };
    }, [activeTaskState?.comments, activeTaskState?.markedContent, activeTask, focusedCommentId, hoveredCommentId, mode, panelTab]);

    const handleTaskChange = useCallback((taskNumber: 1 | 2) => {
        if (taskNumber === activeTask) {
            return;
        }

        dismissTrackedUndoToasts();
        clearTaskScopedTransientState();
        setActiveTask(taskNumber);
        trackAction('switchTask', { submissionId, taskNumber });
    }, [activeTask, clearTaskScopedTransientState, dismissTrackedUndoToasts, submissionId, trackAction]);

    // Decision #3: Clicking Suggestions tab switches to the Suggestions tab WITHOUT hijacking with modal
    const handlePanelTabChange = useCallback((nextTab: PanelTab) => {
        if (nextTab !== panelTab) {
            trackAction('switchTab', { submissionId, tab: nextTab });
            if (nextTab === 'suggestions') {
                trackAction('viewSuggestions', { submissionId, taskNumber: activeTask });
            }
        }
        setPanelTab(nextTab);
    }, [activeTask, panelTab, submissionId, trackAction]);

    const resolveCommentAnchorViewportTop = useCallback((
        commentId: string | null,
        explicitAnchorViewportTop?: number | null,
    ) => {
        if (!commentId) {
            return null;
        }

        if (explicitAnchorViewportTop !== undefined) {
            return explicitAnchorViewportTop;
        }

        return anchorPositions.find((position) => position.commentId === commentId)?.anchorViewportTop ?? null;
    }, [anchorPositions]);

    const focusCommentInRail = useCallback((
        commentId: string | null,
        options?: {
            anchorViewportTop?: number | null;
            openCommentsTab?: boolean;
            dismissCorrectionRequest?: boolean;
            origin?: 'essay' | 'rail';
        },
    ) => {
        setCommentFocusOrigin(options?.origin ?? 'essay');
        setFocusedCommentId(commentId);
        setFocusedCorrectionId(null);
        setFocusedCommentAnchorViewportTop(
            resolveCommentAnchorViewportTop(commentId, options?.anchorViewportTop),
        );
        setFocusedCommentRequestKey((current) => current + 1);

        if (options?.dismissCorrectionRequest !== false) {
            setCorrectionRequest(null);
            if (activeOverlayRef.current?.kind === 'correction-popup') {
                activeOverlayRef.current = null;
                overlayTriggerRef.current = null;
                setActiveOverlay(null);
            }
        }

        if (commentId && options?.openCommentsTab !== false) {
            setPanelTab('comments');
        }
    }, [resolveCommentAnchorViewportTop]);

    // Bidirectional 2-column sync: clicking a card or stepping in Column 2 scrolls the essay mark into view in Column 1!
    const handleFocusCommentFromRail = useCallback((
        commentId: string | null,
        options?: { scrollEssay?: boolean },
    ) => {
        if (commentId && options?.scrollEssay) {
            essayEditorRef.current?.scrollToComment(commentId);
        }
        focusCommentInRail(commentId, {
            openCommentsTab: false,
            origin: 'rail',
        });
    }, [focusCommentInRail]);

    const isCommentCardVisible = useCallback((commentId: string): boolean => {
        if (!screenSize.isDesktop || panelTab !== 'comments') {
            return false;
        }
        const layout = layoutRef.current;
        if (!layout) {
            return false;
        }
        const viewport = layout.querySelector('[data-comments-viewport="true"]') as HTMLElement | null;
        if (!viewport) {
            return false;
        }
        const card = viewport.querySelector(`[data-comment-id="${escapeAttrValue(commentId)}"]`) as HTMLElement | null;
        if (!card) {
            return false;
        }
        const viewportRect = viewport.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        if (cardRect.height <= 0 || viewportRect.height <= 0) {
            return false;
        }
        return cardRect.top >= viewportRect.top - 4 && cardRect.bottom <= viewportRect.bottom + 4;
    }, [panelTab, screenSize.isDesktop]);

    const handleViewModeChange = useCallback((viewMode: 'marked' | 'original') => {
        setEditorViewMode(viewMode);
        trackAction('toggleOriginalView', { submissionId, viewMode });
        if (viewMode === 'original' && panelTab === 'comments') {
            setPanelTab('prompt');
        }
    }, [panelTab, submissionId, trackAction]);

    const updateCommentState = useCallback((
        commentId: string,
        updater: (comment: GradingComment) => GradingComment
    ) => {
        setTaskState(activeTask, (current) => ({
            ...current,
            comments: current.comments.map((comment) => comment.id === commentId ? updater(comment) : comment),
        }));
    }, [activeTask, setTaskState]);

    const handleEditComment = useCallback((commentId: string, newText: string) => {
        updateCommentState(commentId, (comment) => ({
            ...comment,
            text: newText,
            updatedAt: Date.now(),
        }));
        trackAction('editComment', { submissionId, taskNumber: activeTask, commentId });
    }, [activeTask, submissionId, trackAction, updateCommentState]);

    const pushCommentMutation = useCallback((comment: GradingComment, action: 'remove' | 'apply') => {
        mutationNonceRef.current += 1;
        const category = COMMENT_CATEGORIES[comment.categoryId] || COMMENT_CATEGORIES.uncategorized;
        setPendingCommentMutation({
            taskNumber: comment.taskNumber,
            action,
            commentId: comment.id,
            color: category.color || COMMENT_HIGHLIGHT_COLOR,
            from: comment.from,
            to: comment.to,
            nonce: mutationNonceRef.current,
        });
    }, []);

    // Contract 1 — Undo/Redo Provenance & Status-Preserving Reconciliation
    const handleMarksReconcile = useCallback((payload: EssayMarksReconcilePayload) => {
        const { previousCommentIds, presentCommentIds, presentCorrectionIds, docJson } = payload;

        if (
            focusedCommentIdRef.current
            && !presentCommentIds.has(focusedCommentIdRef.current)
            && previousCommentIds.has(focusedCommentIdRef.current)
        ) {
            setFocusedCommentId(null);
            setFocusedCommentAnchorViewportTop(null);
        }

        setTaskState(activeTask, (current) => {
            const now = Date.now();
            const nextComments = current.comments.map((comment) => {
                const isPresent = presentCommentIds.has(comment.id);
                const wasPresent = previousCommentIds.has(comment.id);

                // Restored mark: reopen resolved/deleted back to active
                if (isPresent && !wasPresent && (comment.status === 'resolved' || comment.status === 'deleted')) {
                    return {
                        ...comment,
                        status: 'active' as const,
                        resolvedAt: undefined,
                        deletedAt: undefined,
                        updatedAt: now,
                    };
                }

                // Removed active mark: transition to deleted
                if (!isPresent && wasPresent && comment.status === 'active') {
                    return {
                        ...comment,
                        status: 'deleted' as const,
                        deletedAt: now,
                        updatedAt: now,
                    };
                }

                // Unchanged comments (including resolved/deleted) stay strictly untouched
                return comment;
            });

            const keptCorrectionsById = new Map<string, GradingCorrection>(
                current.corrections
                    .filter((correction) => presentCorrectionIds.has(correction.id))
                    .map((correction) => [correction.id, correction]),
            );

            const extractedCorrections = extractCorrectionsFromMarkedContent(docJson, activeTask, {
                createdAt: now,
                updatedAt: now,
            });

            const mergedById = new Map<string, GradingCorrection>(keptCorrectionsById);
            extractedCorrections.forEach((extracted) => {
                if (!presentCorrectionIds.has(extracted.id)) {
                    return;
                }
                const existing = mergedById.get(extracted.id);
                if (existing) {
                    mergedById.set(extracted.id, {
                        ...extracted,
                        createdAt: existing.createdAt,
                        updatedAt: existing.updatedAt,
                    });
                } else {
                    mergedById.set(extracted.id, extracted);
                }
            });

            const nextCorrections = [...mergedById.values()].sort((left, right) => {
                if (left.from !== right.from) return left.from - right.from;
                if (left.to !== right.to) return left.to - right.to;
                return left.id.localeCompare(right.id);
            });

            return {
                ...current,
                comments: nextComments,
                corrections: nextCorrections,
            };
        });

        // Validate any open pending comment draft against live doc bounds and anchor text
        const activeDraft = pendingCommentDraftsRef.current[activeTask];
        if (activeDraft) {
            const liveDoc = essayEditorRef.current?.getDoc();
            if (liveDoc) {
                const boundsValid = 0 <= activeDraft.from
                    && activeDraft.from < activeDraft.to
                    && activeDraft.to <= liveDoc.content.size;
                const textMatches = boundsValid
                    && liveDoc.textBetween(activeDraft.from, activeDraft.to, ' ') === activeDraft.anchorText;
                if (!textMatches) {
                    setPendingCommentDraft(activeTask, null);
                    showStatus('Pending comment draft was cleared because the essay markup changed.');
                }
            }
        }
    }, [activeTask, setPendingCommentDraft, setTaskState, showStatus]);

    const createSavedComment = useCallback((
        draft: PendingCommentDraft,
        html: string,
        preset?: QuickCommentPreset,
        options?: {
            focusInSidebar?: boolean;
            source?: 'comment-tool' | 'quick-comment' | 'suggestion' | 'correction-popup';
        }
    ) => {
        const categoryId = preset?.categoryId || draft.categoryId;
        const category = COMMENT_CATEGORIES[categoryId] || COMMENT_CATEGORIES.uncategorized;
        const now = Date.now();
        const nextComment: GradingComment = {
            id: draft.commentId,
            taskNumber: draft.taskNumber,
            text: html,
            categoryId,
            categoryLabel: preset?.categoryLabel || category.label,
            color: category.color || getNextCommentHighlightColor(),
            status: 'active',
            anchorText: draft.anchorText,
            from: draft.from,
            to: draft.to,
            createdAt: now,
            updatedAt: now,
        };

        setTaskState(draft.taskNumber, (current) => ({
            ...current,
            comments: [...current.comments, nextComment],
        }));
        setLastUsedCommentCategory(categoryId);
        setPendingCommentDraft(draft.taskNumber, null);
        if (options?.focusInSidebar === false) {
            setFocusedCommentId(null);
            setFocusedCommentAnchorViewportTop(null);
        } else {
            focusCommentInRail(nextComment.id, {
                anchorViewportTop: draft.anchorViewportTop ?? null,
            });
        }
        pushCommentMutation(nextComment, 'apply');
        trackAction('addComment', {
            submissionId,
            taskNumber: draft.taskNumber,
            preset: preset?.id || null,
            source: options?.source || (preset ? 'quick-comment' : 'comment-tool'),
        });
    }, [
        focusCommentInRail,
        pushCommentMutation,
        setPendingCommentDraft,
        setTaskState,
        submissionId,
        trackAction,
    ]);

    const handleAddComment = useCallback((
        selectedText: string,
        from: number,
        to: number,
        commentId: string,
        anchorViewportTop: number | null,
        preset?: QuickCommentPreset
    ) => {
        const existingPendingDraft = pendingCommentDraftsRef.current[activeTask];
        if (existingPendingDraft) {
            setPanelTab('comments');
            showStatus('Finish or cancel the open comment before starting another one.');
            return;
        }

        if (preset) {
            createSavedComment({
                commentId,
                taskNumber: activeTask,
                anchorText: selectedText,
                from,
                to,
                anchorViewportTop,
                categoryId: preset.categoryId,
                html: preset.text,
            }, preset.text, preset, { source: 'quick-comment' });
            return;
        }

        setPanelTab('comments');
        setFocusedCommentId(null);
        setFocusedCorrectionId(null);
        setFocusedCommentAnchorViewportTop(anchorViewportTop);
        setPendingCommentDraft(activeTask, {
            commentId,
            taskNumber: activeTask,
            anchorText: selectedText,
            from,
            to,
            anchorViewportTop,
            categoryId: remapCommentCategoryForTask(lastUsedCommentCategory, activeTask),
            html: '',
        });
    }, [activeTask, createSavedComment, lastUsedCommentCategory, setPendingCommentDraft, showStatus]);

    const reopenCommentForTask = useCallback((taskNumber: 1 | 2, commentId: string) => {
        const comment = taskStatesRef.current[taskNumber]?.comments.find((entry) => entry.id === commentId);
        if (!comment) {
            return;
        }

        setTaskState(taskNumber, (current) => ({
            ...current,
            comments: current.comments.map((entry) => (entry.id === commentId
                ? {
                    ...entry,
                    status: 'active' as const,
                    resolvedAt: undefined,
                    updatedAt: Date.now(),
                }
                : entry)),
        }));
        pushCommentMutation(comment, 'apply');
        trackAction('reopenComment', { submissionId, taskNumber, commentId });
    }, [pushCommentMutation, setTaskState, submissionId, trackAction]);

    const recoverCommentForTask = useCallback((taskNumber: 1 | 2, commentId: string) => {
        const comment = taskStatesRef.current[taskNumber]?.comments.find((entry) => entry.id === commentId);
        if (!comment) {
            return;
        }

        setTaskState(taskNumber, (current) => ({
            ...current,
            comments: current.comments.map((entry) => (entry.id === commentId
                ? {
                    ...entry,
                    status: 'active' as const,
                    deletedAt: undefined,
                    resolvedAt: undefined,
                    updatedAt: Date.now(),
                }
                : entry)),
        }));
        pushCommentMutation(comment, 'apply');
        trackAction('recoverComment', { submissionId, taskNumber, commentId });
    }, [pushCommentMutation, setTaskState, submissionId, trackAction]);

    const handleResolveComment = useCallback((commentId: string) => {
        const comment = taskStatesRef.current[activeTask]?.comments.find((entry) => entry.id === commentId);
        if (!comment) {
            return;
        }

        const taskForUndo = activeTask;
        updateCommentState(commentId, (current) => ({
            ...current,
            status: 'resolved',
            resolvedAt: Date.now(),
            updatedAt: Date.now(),
        }));
        pushCommentMutation(comment, 'remove');
        if (focusedCommentIdRef.current === commentId) {
            setFocusedCommentId(null);
            setFocusedCommentAnchorViewportTop(null);
        }
        trackAction('resolveComment', { submissionId, taskNumber: activeTask });
        showSingleUndoToast('Comment resolved.', () => {
            reopenCommentForTask(taskForUndo, commentId);
        });
    }, [activeTask, pushCommentMutation, reopenCommentForTask, showSingleUndoToast, submissionId, trackAction, updateCommentState]);

    const handleDeleteComment = useCallback((commentId: string) => {
        const comment = taskStatesRef.current[activeTask]?.comments.find((entry) => entry.id === commentId);
        if (!comment) {
            return;
        }

        const taskForUndo = activeTask;
        updateCommentState(commentId, (current) => ({
            ...current,
            status: 'deleted',
            deletedAt: Date.now(),
            updatedAt: Date.now(),
        }));
        pushCommentMutation(comment, 'remove');
        if (focusedCommentIdRef.current === commentId) {
            setFocusedCommentId(null);
            setFocusedCommentAnchorViewportTop(null);
        }
        trackAction('deleteComment', { submissionId, taskNumber: activeTask });
        showSingleUndoToast('Comment deleted.', () => {
            recoverCommentForTask(taskForUndo, commentId);
        });
    }, [activeTask, pushCommentMutation, recoverCommentForTask, showSingleUndoToast, submissionId, trackAction, updateCommentState]);

    const handleRecoverComment = useCallback((commentId: string) => {
        recoverCommentForTask(activeTask, commentId);
    }, [activeTask, recoverCommentForTask]);

    const handleReopenComment = useCallback((commentId: string) => {
        reopenCommentForTask(activeTask, commentId);
    }, [activeTask, reopenCommentForTask]);

    const handleCategoryChange = useCallback((commentId: string, categoryId: CommentCategoryId) => {
        const category = COMMENT_CATEGORIES[categoryId] || COMMENT_CATEGORIES.uncategorized;
        updateCommentState(commentId, (current) => ({
            ...current,
            categoryId,
            categoryLabel: category.label,
            color: category.color || COMMENT_HIGHLIGHT_COLOR,
            updatedAt: Date.now(),
        }));
        setLastUsedCommentCategory(categoryId);

        const comment = taskStatesRef.current[activeTask]?.comments.find((entry) => entry.id === commentId);
        if (comment) {
            pushCommentMutation({ ...comment, categoryId, color: category.color || COMMENT_HIGHLIGHT_COLOR }, 'apply');
        }
        trackAction('changeCommentCategory', { submissionId, taskNumber: activeTask, commentId, categoryId });
    }, [activeTask, pushCommentMutation, submissionId, trackAction, updateCommentState]);

    const handlePendingCommentChange = useCallback((html: string) => {
        if (!activePendingCommentDraft) {
            return;
        }

        setPendingCommentDraft(activeTask, {
            ...activePendingCommentDraft,
            html,
        });
    }, [activePendingCommentDraft, activeTask, setPendingCommentDraft]);

    const handlePendingCommentCategoryChange = useCallback((categoryId: CommentCategoryId) => {
        setLastUsedCommentCategory(categoryId);
        if (!activePendingCommentDraft) {
            return;
        }

        setPendingCommentDraft(activeTask, {
            ...activePendingCommentDraft,
            categoryId,
        });
    }, [activePendingCommentDraft, activeTask, setPendingCommentDraft]);

    const handleCancelPendingComment = useCallback(() => {
        setPendingCommentDraft(activeTask, null);
    }, [activeTask, setPendingCommentDraft]);

    const handleSavePendingComment = useCallback((html: string, categoryId: CommentCategoryId) => {
        if (!activePendingCommentDraft) {
            return;
        }

        if (!isMeaningfulHtml(html)) {
            showStatus('Comment text cannot be empty.');
            return;
        }

        createSavedComment({
            ...activePendingCommentDraft,
            categoryId,
            html,
        }, html);
    }, [activePendingCommentDraft, createSavedComment, showStatus]);

    const handleTaskScoresChange = useCallback((taskNumber: 1 | 2, scores: TaskScores) => {
        setTaskState(taskNumber, (current) => {
            const next = { ...current, scores };
            next.taskBand = calculateLiveTaskBand(next);
            return next;
        });
    }, [setTaskState]);

    const handleTaskFeedbackChange = useCallback((taskNumber: 1 | 2, feedback: FeedbackContent) => {
        setTaskState(taskNumber, (current) => ({
            ...current,
            feedback,
        }));
    }, [setTaskState]);

    const handleVoidTask = useCallback((taskNumber: 1 | 2, reason: string) => {
        setTaskState(taskNumber, (current) => ({
            ...current,
            isVoided: true,
            voidReason: reason,
            taskBand: null,
        }));
        trackAction('voidTask', { submissionId, taskNumber });
        toast.warning(`Task ${taskNumber} voided.`);
    }, [setTaskState, submissionId, trackAction]);

    const handleUnvoidTask = useCallback((taskNumber: 1 | 2) => {
        setTaskState(taskNumber, (current) => {
            const next = {
                ...current,
                isVoided: false,
                voidReason: '',
            };
            next.taskBand = calculateLiveTaskBand(next);
            return next;
        });
        trackAction('unvoidTask', { submissionId, taskNumber });
        toast.info(`Task ${taskNumber} restored.`);
    }, [setTaskState, submissionId, trackAction]);

    const handleCreatePreset = useCallback(async (
        text: string,
        categoryId: CommentCategoryId,
        taskScope: 1 | 2 | 'both',
    ) => {
        if (!user?.uid) {
            return;
        }

        const category = COMMENT_CATEGORIES[categoryId] || COMMENT_CATEGORIES.uncategorized;
        const customId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? `custom-${crypto.randomUUID()}`
            : `custom-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const nextPresets = await addTeacherQuickCommentPreset(user.uid, {
            id: customId,
            text,
            categoryId,
            categoryLabel: category.label,
            color: category.color,
            taskScope,
            isDefault: false,
            createdByTeacherId: user.uid,
            createdAt: Date.now(),
            updatedAt: Date.now(),
        });

        setQuickCommentPresets(nextPresets);
        trackAction('createQuickCommentPreset', { submissionId, categoryId, taskScope });
    }, [submissionId, trackAction, user?.uid]);

    const handleSaveCommentAsPreset = useCallback(async (comment: GradingComment) => {
        const plainText = stripHtmlPlain(comment.text);
        if (!plainText) {
            toast.info('Comment has no text to save as a preset.');
            return;
        }
        const normalized = plainText.toLowerCase();
        const duplicate = quickCommentPresets.some(
            (preset) => preset.text.trim().toLowerCase() === normalized && preset.categoryId === comment.categoryId,
        );
        if (duplicate) {
            toast.info('This comment is already saved as a preset.');
            return;
        }

        try {
            const defaultScope: 1 | 2 | 'both' = comment.categoryId === 'ta'
                ? 1
                : comment.categoryId === 'tr'
                    ? 2
                    : 'both';
            await handleCreatePreset(plainText, comment.categoryId, defaultScope);
            toast.success('Saved comment as a quick preset.');
        } catch (presetError) {
            toast.error(presetError instanceof Error ? presetError.message : 'Failed to save quick comment preset.');
        }
    }, [handleCreatePreset, quickCommentPresets]);

    const handleUpdatePreset = useCallback(async (
        presetId: string,
        patch: { text: string; categoryId: CommentCategoryId; taskScope: 1 | 2 | 'both' },
    ) => {
        if (!user?.uid) {
            return;
        }

        const nextPresets = await updateTeacherQuickCommentPreset(user.uid, presetId, {
            text: patch.text,
            categoryId: patch.categoryId,
            taskScope: patch.taskScope,
        });
        setQuickCommentPresets(nextPresets);
        trackAction('updateQuickCommentPreset', { submissionId, presetId, taskScope: patch.taskScope });
    }, [submissionId, trackAction, user?.uid]);

    const handleDeletePreset = useCallback(async (presetId: string) => {
        if (!user?.uid) {
            return;
        }

        const nextPresets = await deleteTeacherQuickCommentPreset(user.uid, presetId);
        setQuickCommentPresets(nextPresets);
        setRecentQuickCommentIds((current) => {
            if (!current.includes(presetId)) return current;
            const next = current.filter((id) => id !== presetId);
            void storage.set(getQuickCommentRecentStorageKey(user.uid), next);
            return next;
        });
        trackAction('deleteQuickCommentPreset', { submissionId, presetId });
    }, [submissionId, trackAction, user?.uid]);

    const handleSelectQuickComment = useCallback((preset: QuickCommentPreset) => {
        if (pendingCommentDraftsRef.current[activeTask]) {
            setPanelTab('comments');
            showStatus('Finish or cancel the open comment before using a quick comment.');
            return;
        }

        if (!quickCommentSnapshot || quickCommentSnapshot.taskNumber !== activeTask) {
            toast.warning('Selection changed — highlight the text again to insert.');
            return;
        }

        setRecentQuickCommentIds((current) => {
            const next = [preset.id, ...current.filter((id) => id !== preset.id)].slice(0, 3);
            if (user?.uid) {
                void storage.set(getQuickCommentRecentStorageKey(user.uid), next);
            }
            return next;
        });

        quickCommentNonceRef.current += 1;
        setPendingQuickComment({
            taskNumber: quickCommentSnapshot.taskNumber,
            preset,
            from: quickCommentSnapshot.from,
            to: quickCommentSnapshot.to,
            selectedText: quickCommentSnapshot.selectedText,
            docRevision: quickCommentSnapshot.docRevision,
            anchorViewportTop: quickCommentSnapshot.rect.top,
            nonce: quickCommentNonceRef.current,
        });
        setFocusedCommentId(null);
        trackAction('useQuickComment', { submissionId, presetId: preset.id });
    }, [activeTask, quickCommentSnapshot, showStatus, submissionId, trackAction, user?.uid]);

    const getActiveCommentForRange = useCallback((taskNumber: 1 | 2, from: number, to: number) => {
        const taskState = taskStatesRef.current[taskNumber];
        return taskState?.comments.find((comment) => (
            comment.status === 'active'
            && comment.from === from
            && comment.to === to
        )) || null;
    }, []);

    const upsertTaskCorrection = useCallback((taskNumber: 1 | 2, correction: GradingCorrection) => {
        setTaskState(taskNumber, (current) => ({
            ...current,
            corrections: upsertCorrectionRecord(current.corrections, correction),
        }));
    }, [setTaskState]);

    const removeTaskCorrection = useCallback((taskNumber: 1 | 2, correctionId: string) => {
        setTaskState(taskNumber, (current) => ({
            ...current,
            corrections: removeCorrectionRecord(current.corrections, correctionId),
        }));
    }, [setTaskState]);

    const getCorrectionPopupPosition = useCallback((anchorViewportTop: number | null, anchorViewportLeft: number | null) => {
        const fallback = { top: 96, left: 120 };

        if (anchorViewportTop === null || anchorViewportLeft === null) {
            return fallback;
        }

        return {
            top: Math.max(16, anchorViewportTop - 72),
            left: Math.max(24, anchorViewportLeft),
        };
    }, []);

    const handleCorrectionRequest = useCallback((from: number, to: number, selectedText: string) => {
        const selection = document.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        const rect = range && typeof range.getBoundingClientRect === 'function'
            ? range.getBoundingClientRect()
            : essayEditorRef.current?.captureSelectionSnapshot()?.rect;

        setFocusedCommentId(null);
        setFocusedCorrectionId(null);
        setFocusedCommentAnchorViewportTop(null);
        openOverlay({ kind: 'correction-popup' });
        setCorrectionRequest({
            mode: 'create',
            correctionId: undefined,
            from,
            to,
            selectedText,
            correctionText: '',
            position: getCorrectionPopupPosition(rect?.top ?? null, rect?.left ?? null),
        });
    }, [getCorrectionPopupPosition, openOverlay]);

    const handleCorrectionMarkClick = useCallback((selection: CorrectionMarkSelection) => {
        setFocusedCommentId(null);
        setFocusedCorrectionId(selection.id);
        setFocusedCommentAnchorViewportTop(null);

        if (mode !== 'editing') {
            return;
        }

        openOverlay({ kind: 'correction-popup' });
        setCorrectionRequest({
            mode: 'edit',
            correctionId: selection.id,
            from: selection.from,
            to: selection.to,
            selectedText: selection.selectedText,
            correctionText: selection.correctionText,
            position: getCorrectionPopupPosition(selection.anchorViewportTop, selection.anchorViewportLeft),
        });
    }, [getCorrectionPopupPosition, mode, openOverlay]);

    const handleCorrectionItemsBackfill = useCallback((corrections: GradingCorrection[]) => {
        if (corrections.length === 0) {
            return;
        }

        setTaskStates((current) => {
            const currentTaskState = current[activeTask];
            if (!currentTaskState || currentTaskState.corrections.length > 0) {
                return current;
            }

            return {
                ...current,
                [activeTask]: {
                    ...currentTaskState,
                    corrections: normalizeTaskCorrections({
                        taskNumber: activeTask,
                        markedContent: currentTaskState.markedContent,
                        corrections,
                        fallbackTimestamp: Date.now(),
                    }),
                },
            };
        });
    }, [activeTask]);

    const dismissCorrectionRequest = useCallback(() => {
        setCorrectionRequest(null);
        setFocusedCorrectionId(null);
        if (activeOverlayRef.current?.kind === 'correction-popup') {
            closeOverlay({ restoreFocus: false });
        }
    }, [closeOverlay]);

    const applyCorrection = useCallback((
        correctionText: string,
        commentText: string,
        commentCategoryId?: CommentCategoryId,
    ) => {
        if (!correctionRequest) {
            return;
        }

        const timestamp = Date.now();
        const nextCorrectionId = correctionRequest.correctionId || `correction-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const normalizedSelection = normalizeCorrectionSelection({
            selectedText: correctionRequest.selectedText,
            from: correctionRequest.from,
            to: correctionRequest.to,
        });
        const existingCorrection = taskStatesRef.current[activeTask]?.corrections.find((correction) => correction.id === nextCorrectionId) || null;

        upsertTaskCorrection(activeTask, {
            id: nextCorrectionId,
            taskNumber: activeTask,
            anchorText: normalizedSelection.anchorText,
            correctionText: correctionText.trim(),
            from: normalizedSelection.from,
            to: normalizedSelection.to,
            createdAt: existingCorrection?.createdAt ?? timestamp,
            updatedAt: timestamp,
        });
        correctionNonceRef.current += 1;
        setPendingCorrection({
            taskNumber: activeTask,
            action: 'apply',
            from: normalizedSelection.from,
            to: normalizedSelection.to,
            correctionId: nextCorrectionId,
            correctionText,
            nonce: correctionNonceRef.current,
        });
        setFocusedCommentId(null);
        setFocusedCorrectionId(nextCorrectionId);
        trackAction(correctionRequest.mode === 'edit' ? 'editCorrection' : 'addCorrection', {
            submissionId,
            taskNumber: activeTask,
        });

        const trimmedCommentText = commentText.trim();
        if (trimmedCommentText) {
            const existingComment = getActiveCommentForRange(activeTask, normalizedSelection.from, normalizedSelection.to);
            if (existingComment) {
                showStatus('A comment already exists on this selected text. Edit it from the Comments tab if needed.');
            } else if (pendingCommentDraftsRef.current[activeTask]) {
                showStatus('Finish or cancel the open comment before adding another one.');
            } else {
                const html = convertPlainTextToCommentHtml(trimmedCommentText);
                if (isMeaningfulHtml(html)) {
                    createSavedComment({
                        commentId: `comment-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                        taskNumber: activeTask,
                        anchorText: normalizedSelection.anchorText,
                        from: normalizedSelection.from,
                        to: normalizedSelection.to,
                        categoryId: commentCategoryId || 'uncategorized',
                        html,
                    }, html, undefined, {
                        focusInSidebar: false,
                        source: 'correction-popup',
                    });
                }
            }
        }

        setCorrectionRequest(null);
        if (activeOverlayRef.current?.kind === 'correction-popup') {
            closeOverlay({ restoreFocus: false });
        }
    }, [
        activeTask,
        closeOverlay,
        correctionRequest,
        createSavedComment,
        getActiveCommentForRange,
        showStatus,
        submissionId,
        trackAction,
        upsertTaskCorrection,
    ]);

    const deleteCorrection = useCallback(() => {
        if (!correctionRequest || correctionRequest.mode !== 'edit') {
            return;
        }

        if (correctionRequest.correctionId) {
            removeTaskCorrection(activeTask, correctionRequest.correctionId);
        }
        correctionNonceRef.current += 1;
        setPendingCorrection({
            taskNumber: activeTask,
            action: 'remove',
            from: correctionRequest.from,
            to: correctionRequest.to,
            correctionId: correctionRequest.correctionId,
            nonce: correctionNonceRef.current,
        });
        setFocusedCorrectionId(null);
        trackAction('deleteCorrection', { submissionId, taskNumber: activeTask });
        setCorrectionRequest(null);
        if (activeOverlayRef.current?.kind === 'correction-popup') {
            closeOverlay({ restoreFocus: false });
        }
    }, [activeTask, closeOverlay, correctionRequest, removeTaskCorrection, submissionId, trackAction]);

    // Resolve AI suggestion plain-text offsets to live TipTap doc offsets cleanly
    const resolveSuggestionDocRange = useCallback((suggestion: WritingSuggestionItem) => {
        const liveDoc = essayEditorRef.current?.getDoc()
            ?? taskStatesRef.current[suggestion.taskNumber]?.markedContent
            ?? null;
        if (liveDoc) {
            const mapped = mapPlainTextRangeToDocRange(
                liveDoc,
                suggestion.from,
                suggestion.to,
                suggestion.anchorText,
            );
            if (mapped) {
                return mapped;
            }
        }
        return { from: suggestion.from, to: suggestion.to };
    }, []);

    const focusSuggestionInEssay = useCallback((suggestion: WritingSuggestionItem, mappedRange?: { from: number; to: number }) => {
        const range = mappedRange ?? resolveSuggestionDocRange(suggestion);
        suggestionFocusNonceRef.current += 1;
        setPendingSuggestionFocus({
            taskNumber: suggestion.taskNumber,
            from: range.from,
            to: range.to,
            nonce: suggestionFocusNonceRef.current,
        });
    }, [resolveSuggestionDocRange]);

    const createCommentFromSuggestion = useCallback((suggestion: WritingSuggestionItem) => {
        if (pendingCommentDraftsRef.current[suggestion.taskNumber]) {
            setPanelTab('comments');
            showStatus('Finish or cancel the open comment before approving another suggestion.');
            return null;
        }

        const html = convertPlainTextToCommentHtml(suggestion.suggestedCommentText || '');
        if (!isMeaningfulHtml(html)) {
            showStatus('This suggestion is missing comment text and cannot be approved automatically.');
            return null;
        }

        const docRange = resolveSuggestionDocRange(suggestion);
        const commentId = `comment-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        setFocusedCommentId(null);
        createSavedComment({
            commentId,
            taskNumber: suggestion.taskNumber,
            anchorText: suggestion.anchorText,
            from: docRange.from,
            to: docRange.to,
            categoryId: suggestion.categoryId,
            html,
        }, html, undefined, { focusInSidebar: false, source: 'suggestion' });
        focusSuggestionInEssay(suggestion, docRange);
        return commentId;
    }, [createSavedComment, focusSuggestionInEssay, resolveSuggestionDocRange, showStatus]);

    const applySuggestionCorrection = useCallback((suggestion: WritingSuggestionItem) => {
        if (correctionRequest) {
            showStatus('Finish or cancel the open correction before approving another suggestion.');
            return null;
        }
        if (!suggestion.replacementText?.trim()) {
            showStatus('This suggestion is missing correction text and cannot be approved automatically.');
            return null;
        }

        const docRange = resolveSuggestionDocRange(suggestion);
        const timestamp = Date.now();
        const nextCorrectionId = `correction-${timestamp}-${Math.random().toString(36).slice(2)}`;
        const normalizedSelection = normalizeCorrectionSelection({
            selectedText: suggestion.anchorText,
            from: docRange.from,
            to: docRange.to,
        });

        upsertTaskCorrection(suggestion.taskNumber, {
            id: nextCorrectionId,
            taskNumber: suggestion.taskNumber,
            anchorText: normalizedSelection.anchorText,
            correctionText: suggestion.replacementText.trim(),
            from: normalizedSelection.from,
            to: normalizedSelection.to,
            createdAt: timestamp,
            updatedAt: timestamp,
        });
        correctionNonceRef.current += 1;
        focusSuggestionInEssay(suggestion, docRange);
        setPendingCorrection({
            taskNumber: suggestion.taskNumber,
            action: 'apply',
            from: normalizedSelection.from,
            to: normalizedSelection.to,
            correctionId: nextCorrectionId,
            correctionText: suggestion.replacementText,
            nonce: correctionNonceRef.current,
        });
        trackAction('addCorrection', {
            submissionId,
            taskNumber: suggestion.taskNumber,
            focus: suggestion.focus,
        });
        return nextCorrectionId;
    }, [
        correctionRequest,
        focusSuggestionInEssay,
        resolveSuggestionDocRange,
        showStatus,
        submissionId,
        trackAction,
        upsertTaskCorrection,
    ]);

    const dismissSuggestion = useCallback((suggestion: WritingSuggestionItem) => {
        void persistSuggestionReviewStatus(suggestion, 'dismissed', 'dismissSuggestion');
    }, [persistSuggestionReviewStatus]);

    const restoreSuggestion = useCallback((suggestion: WritingSuggestionItem) => {
        void persistSuggestionReviewStatus(suggestion, 'pending', 'restoreSuggestion', null);
    }, [persistSuggestionReviewStatus]);

    // Real Undo for approved suggestions: removes the linked essay mark/comment/correction and resets to pending
    const undoApprovedSuggestion = useCallback((suggestion: WritingSuggestionItem) => {
        const link = suggestionCache?.reviewLinksByTask?.[suggestion.taskNumber]?.[suggestion.reviewKey];
        const taskState = taskStatesRef.current[suggestion.taskNumber];

        if (suggestion.kind === 'comment') {
            const targetComment = link?.commentId
                ? taskState?.comments.find((c) => c.id === link.commentId)
                : taskState?.comments.find((c) => c.status === 'active' && c.anchorText === suggestion.anchorText);
            if (targetComment) {
                setTaskState(suggestion.taskNumber, (current) => ({
                    ...current,
                    comments: current.comments.filter((c) => c.id !== targetComment.id),
                }));
                pushCommentMutation(targetComment, 'remove');
            }
        } else {
            const targetCorrection = link?.correctionId
                ? taskState?.corrections.find((c) => c.id === link.correctionId)
                : taskState?.corrections.find((c) => c.anchorText === suggestion.anchorText);
            if (targetCorrection) {
                removeTaskCorrection(suggestion.taskNumber, targetCorrection.id);
                correctionNonceRef.current += 1;
                setPendingCorrection({
                    taskNumber: suggestion.taskNumber,
                    action: 'remove',
                    from: targetCorrection.from,
                    to: targetCorrection.to,
                    correctionId: targetCorrection.id,
                    nonce: correctionNonceRef.current,
                });
            }
        }

        void persistSuggestionReviewStatus(suggestion, 'pending', 'restoreSuggestion', null);
    }, [
        persistSuggestionReviewStatus,
        pushCommentMutation,
        removeTaskCorrection,
        setTaskState,
        suggestionCache?.reviewLinksByTask,
    ]);

    // Decision #3: Keep Review Modal OPEN on Approve + support inline edits + store mark link for real Undo
    const approveSuggestion = useCallback((
        suggestion: WritingSuggestionItem,
        override?: SuggestionApprovalOverride,
    ) => {
        if (suggestionApprovalBlockedReason) {
            showStatus(suggestionApprovalBlockedReason);
            return;
        }

        const effectiveSuggestion: WritingSuggestionItem = override
            ? {
                ...suggestion,
                ...(override.replacementText ? { replacementText: override.replacementText } : {}),
                ...(override.suggestedCommentText ? { suggestedCommentText: override.suggestedCommentText } : {}),
            }
            : suggestion;

        const createdId = effectiveSuggestion.kind === 'comment'
            ? createCommentFromSuggestion(effectiveSuggestion)
            : applySuggestionCorrection(effectiveSuggestion);

        if (!createdId) {
            return;
        }

        const reviewLink: WritingSuggestionReviewLink = effectiveSuggestion.kind === 'comment'
            ? { commentId: createdId }
            : { correctionId: createdId };
        void persistSuggestionReviewStatus(effectiveSuggestion, 'approved', 'approveSuggestion', reviewLink);
    }, [
        applySuggestionCorrection,
        createCommentFromSuggestion,
        persistSuggestionReviewStatus,
        showStatus,
        suggestionApprovalBlockedReason,
    ]);

    const batchApproveSuggestions = useCallback(async (suggestions: WritingSuggestionItem[]) => {
        if (suggestionApprovalBlockedReason || suggestions.length === 0) {
            if (suggestionApprovalBlockedReason) showStatus(suggestionApprovalBlockedReason);
            return;
        }

        let appliedCount = 0;
        for (const suggestion of suggestions) {
            const createdId = suggestion.kind === 'comment'
                ? createCommentFromSuggestion(suggestion)
                : applySuggestionCorrection(suggestion);
            if (!createdId) continue;

            appliedCount += 1;
            const reviewLink: WritingSuggestionReviewLink = suggestion.kind === 'comment'
                ? { commentId: createdId }
                : { correctionId: createdId };
            await persistSuggestionReviewStatus(suggestion, 'approved', 'approveSuggestion', reviewLink);
            // Yield a frame so EssayEditor commits the TipTap mark before the next item reads the doc
            await new Promise<void>((resolve) => {
                if (typeof requestAnimationFrame === 'function') {
                    requestAnimationFrame(() => resolve());
                } else {
                    setTimeout(resolve, 0);
                }
            });
        }

        if (appliedCount > 0) {
            trackAction('batchApproveSuggestions', { submissionId, taskNumber: activeTask, count: appliedCount });
            toast.success(`Applied ${appliedCount} suggestion${appliedCount === 1 ? '' : 's'} to essay.`);
        }
    }, [
        activeTask,
        applySuggestionCorrection,
        createCommentFromSuggestion,
        persistSuggestionReviewStatus,
        showStatus,
        submissionId,
        suggestionApprovalBlockedReason,
        trackAction,
    ]);

    const batchDismissSuggestions = useCallback(async (suggestions: WritingSuggestionItem[]) => {
        if (suggestions.length === 0) return;
        for (const suggestion of suggestions) {
            await persistSuggestionReviewStatus(suggestion, 'dismissed', 'dismissSuggestion');
        }
        toast.info(`Dismissed ${suggestions.length} suggestion${suggestions.length === 1 ? '' : 's'}.`);
    }, [persistSuggestionReviewStatus]);

    const handleGenerateMoreSuggestions = useCallback(() => {
        if (suggestionGenerationActive) {
            return;
        }

        void loadSuggestions({ force: true, source: 'continue' });
    }, [loadSuggestions, suggestionGenerationActive]);

    const confirmRegradePublish = useCallback(async () => {
        const reason = regradeReason.trim();
        if (!reason) {
            setRegradeError('A regrade reason is required.');
            return;
        }

        const advanceToNext = regradeAdvanceNext;
        setRegradeError(null);
        setRegradeDialogOpen(false);
        setRegradeAdvanceNext(false);
        await executePublish(reason, { advanceToNext });
    }, [executePublish, regradeAdvanceNext, regradeReason]);

    const navigateBackToOrigin = useCallback(() => {
        if (originState) {
            navigateTo(
                originState.originRoute,
                originState.originParams,
                {
                    state: createTeacherOriginState(originState),
                },
            );
            return;
        }
        navigateTo('TEACHER_GRADING', undefined, { state: { tab: 'writing' } });
    }, [navigateTo, originState]);

    const executeLeaveIntent = useCallback(async (modeToUse: 'save' | 'discard') => {
        if (modeToUse === 'save') {
            setLeaveDialogSaving(true);
            try {
                await persistDraft('manual');
            } catch (saveError) {
                showStatus(saveError instanceof Error ? saveError.message : 'Failed to save draft');
                return;
            } finally {
                setLeaveDialogSaving(false);
            }
        } else if (submissionId) {
            await storage.remove(getDraftStorageKey(submissionId)).catch(() => undefined);
        }

        setLeaveDialogOpen(false);
        const intent = pendingLeaveIntent;
        await releaseLock();
        if (intent.type === 'route') {
            navigateTo(intent.route);
            return;
        }
        if (intent.type === 'logout') {
            await handleLogout();
            return;
        }
        navigateBackToOrigin();
    }, [
        handleLogout,
        navigateBackToOrigin,
        navigateTo,
        pendingLeaveIntent,
        persistDraft,
        releaseLock,
        showStatus,
        submissionId,
    ]);

    const handleBackToQueue = useCallback(async () => {
        if (openLeaveWarning('back-to-queue', { type: 'queue' })) {
            return;
        }

        await releaseLock();
        navigateBackToOrigin();
    }, [navigateBackToOrigin, openLeaveWarning, releaseLock]);

    const studioNavigationGuard = useCallback(() => {
        if (openLeaveWarning('header-navigation', { type: 'queue' })) {
            return false;
        }
        return true;
    }, [openLeaveWarning]);

    useTeacherNavigationGuard(studioNavigationGuard);

    // Slice 2C — Studio keyboard shortcuts: Ctrl/Cmd+S, Alt+C, Alt+Q
    useEffect(() => {
        if (mode !== 'editing') {
            return;
        }

        const handleStudioShortcuts = (event: KeyboardEvent) => {
            if (hasNativeModalOpenRef.current || document.querySelector('dialog[open]')) {
                return;
            }

            // Ctrl/Cmd+S -> Save draft (source: 'shortcut')
            if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
                event.preventDefault();
                if (!saving && currentLockIsOwned && hasUnsavedChangesRef.current) {
                    void persistDraft('manual', { trackingSource: 'shortcut' }).catch(() => undefined);
                }
                return;
            }

            // Alt+C (event.code === 'KeyC') -> Open CorrectionPopup when selection is active
            if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyC') {
                if (isOutsideEssayEditableTarget(event.target)) {
                    return;
                }
                if (
                    editorViewMode === 'marked'
                    && !taskStatesRef.current[activeTask]?.isVoided
                    && editorSelectionState.hasSelection
                    && !editorSelectionState.containsCorrection
                    && editorSelectionState.from !== null
                    && editorSelectionState.to !== null
                ) {
                    event.preventDefault();
                    handleCorrectionRequest(
                        editorSelectionState.from,
                        editorSelectionState.to,
                        editorSelectionState.selectedText,
                    );
                }
                return;
            }

            // Alt+Q (event.code === 'KeyQ') -> Toggle QuickCommentsDialog
            if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyQ') {
                const isCurrentlyOpen = activeOverlayRef.current?.kind === 'quick-comments';
                if (!isCurrentlyOpen && isOutsideEssayEditableTarget(event.target)) {
                    return;
                }
                if (!isCurrentlyOpen && (editorViewMode !== 'marked' || taskStatesRef.current[activeTask]?.isVoided)) {
                    return;
                }
                event.preventDefault();
                handleQuickCommentsOpenChange(!isCurrentlyOpen);
            }
        };

        document.addEventListener('keydown', handleStudioShortcuts);
        return () => document.removeEventListener('keydown', handleStudioShortcuts);
    }, [
        activeTask,
        currentLockIsOwned,
        editorSelectionState,
        editorViewMode,
        handleCorrectionRequest,
        handleQuickCommentsOpenChange,
        mode,
        persistDraft,
        saving,
    ]);

    const renderStudioShell = useCallback((studioBar: ReactNode, content: ReactNode) => (
        <div className="teacher-workspace-viewport wgp-shell" ref={viewportRef}>
            <a className="teacher-workspace-skip" href="#wgp-studio-main">
                Skip to grading desk
            </a>
            <div className="teacher-workspace-layout wgp-shell-layout">
                {studioBar}
                <div className="wgp-shell-content">
                    <div className="wgp-shell-panel">
                        {content}
                    </div>
                </div>
            </div>
        </div>
    ), []);

    if (loading) {
        return renderStudioShell(
            <header className="wgp-studio-bar">
                <div className="wgp-studio-bar-inner">
                    <div className="wgp-studio-bar-left">
                        <button
                            type="button"
                            className="wgp-back-link"
                            onClick={() => navigateBackToOrigin()}
                        >
                            <span className="wgp-back-link-icon" aria-hidden="true">
                                <IconArrowLeft size={16} stroke={1.9} />
                            </span>
                            <span>{backToOriginLabel}</span>
                        </button>
                        <span className="wgp-studio-divider" aria-hidden="true" />
                        <div className="wgp-studio-identity">
                            <h1 className="wgp-studio-title">Writing Grading</h1>
                        </div>
                    </div>
                </div>
            </header>,
            <main className="wgp-page wgp-state-stage" id="wgp-studio-main" tabIndex={-1}>
                <TeacherStateBlock
                    variant="loading"
                    title="Loading writing submission..."
                    detail="Fetching essays, rubric state, and grading history."
                />
            </main>
        );
    }

    if (error || !submission || !activeTaskState) {
        return renderStudioShell(
            <header className="wgp-studio-bar">
                <div className="wgp-studio-bar-inner">
                    <div className="wgp-studio-bar-left">
                        <button
                            type="button"
                            className="wgp-back-link"
                            onClick={() => navigateBackToOrigin()}
                        >
                            <span className="wgp-back-link-icon" aria-hidden="true">
                                <IconArrowLeft size={16} stroke={1.9} />
                            </span>
                            <span>{backToOriginLabel}</span>
                        </button>
                        <span className="wgp-studio-divider" aria-hidden="true" />
                        <div className="wgp-studio-identity">
                            <h1 className="wgp-studio-title">Writing Grading</h1>
                        </div>
                    </div>
                </div>
            </header>,
            <main className="wgp-page wgp-state-stage" id="wgp-studio-main" tabIndex={-1}>
                <TeacherStateBlock
                    variant="error"
                    title="Unable to open grading page"
                    detail={error || 'Submission not found'}
                    actionLabel={backToOriginLabel}
                    onAction={() => navigateBackToOrigin()}
                />
            </main>
        );
    }

    const promptTask = submission.tasks.find((task) => task.taskNumber === activeTask) ?? submission.tasks[0]!;
    const fallbackRef = testTaskReferences[activeTask];
    const resolvedPromptCaption = promptTask.promptImageCaption || fallbackRef?.promptImageCaption;
    const resolvedModelAnswer = promptTask.modelAnswer || fallbackRef?.modelAnswer;
    const resolvedRubricNotes = promptTask.rubricNotes || fallbackRef?.rubricNotes;
    const publishedTask = publishedGrading?.perTask[activeTask] || null;
    const showingOwnedDraftInReview = mode === 'review' && ownsDraft;

    const correctionLinkedComment = correctionRequest
        ? activeTaskState.comments.find((comment) => (
            comment.status === 'active'
            && comment.from === correctionRequest.from
            && comment.to === correctionRequest.to
        )) || null
        : null;
    const correctionCommentDisabledReason = correctionLinkedComment
        ? 'An active comment already exists on this selected text. Edit it from the Comments tab if needed.'
        : activePendingCommentDraft
            ? 'Finish or cancel the open comment draft before adding another comment here.'
            : null;
    const commentPositions = anchorPositions
        .map((anchor) => {
            const comment = activeTaskState.comments.find((entry) => entry.id === anchor.commentId);
            if (!comment) return null;
            const categoryColor = COMMENT_CATEGORIES[comment.categoryId]?.color || COMMENT_HIGHLIGHT_COLOR;
            return { commentId: comment.id, color: categoryColor, top: anchor.anchorTop };
        })
        .filter((item): item is { commentId: string; color: string; top: number } => Boolean(item));
    const canStartTakeover = Boolean(
        hasForeignDraft
        && (!lockConflict || lockConflict.expiresAt <= Date.now() || lockConflict.teacherId === user?.uid)
    );

    const headerOverallBand = mode === 'editing' || showingOwnedDraftInReview
        ? liveOverallBand
        : (publishedGrading?.overallBand ?? null);

    const contextLabel = humanizeSubmissionContext(submission.context);
    const submissionTitleMeta = [
        queuePositionLabel,
        submission.testMeta?.testTitle,
        contextLabel,
        `${activeTaskState.wordCount} words`,
    ].filter(Boolean).join(' · ');

    const isUnderWordMin = activeTaskState.wordMinimum > 0 && activeTaskState.wordCount < activeTaskState.wordMinimum;
    const formattedSavedTime = formatVietnamTimeHHmm(lastSavedAt);
    const draftSaveStatusLabel = saving
        ? 'Saving…'
        : hasUnsavedChanges
            ? 'Unsaved draft'
            : formattedSavedTime
                ? `Saved · ${formattedSavedTime}`
                : 'Saved';
    const draftSaveStatusTone = saving
        ? 'is-saving'
        : hasUnsavedChanges
            ? 'is-unsaved'
            : 'is-saved';

    const scoredCriteriaCount = [
        activeTaskState.scores.ta,
        activeTaskState.scores.cc,
        activeTaskState.scores.lr,
        activeTaskState.scores.gra,
    ].filter((value) => typeof value === 'number').length;

    const annotationEvidenceParts = (() => {
        const counts = new Map<string, number>();
        const taskSpecificLabel = activeTask === 1 ? 'TA' : 'TR';
        for (const comment of activeTaskState.comments) {
            if (comment.status !== 'active') continue;
            const label = comment.categoryId === 'ta' || comment.categoryId === 'tr'
                ? taskSpecificLabel
                : comment.categoryId === 'uncategorized'
                    ? 'General'
                    : (COMMENT_CATEGORIES[comment.categoryId]?.label || 'General');
            counts.set(label, (counts.get(label) || 0) + 1);
        }
        const canonicalOrder = ['GRA', 'LR', 'CC', taskSpecificLabel, 'General'];
        const categoryParts = Array.from(counts.entries())
            .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : canonicalOrder.indexOf(a[0]) - canonicalOrder.indexOf(b[0])))
            .map(([label, count]) => `${count} ${label}`);
        const correctionCount = activeTaskState.corrections.length;
        if (correctionCount > 0) {
            categoryParts.push(`${correctionCount} ${correctionCount === 1 ? 'correction' : 'corrections'}`);
        }
        return categoryParts;
    })();

    const formattedRubricNotesForGuide = formatWritingRubricNotes(resolvedRubricNotes, activeTask);

    const studioBar = (
        <header className="wgp-studio-bar">
            <div className="wgp-studio-bar-inner">
                <div className="wgp-studio-bar-left">
                    <button
                        type="button"
                        className="wgp-back-link"
                        onClick={() => void handleBackToQueue()}
                    >
                        <span className="wgp-back-link-icon" aria-hidden="true">
                            <IconArrowLeft size={16} stroke={1.9} />
                        </span>
                        <span>{backToOriginLabel}</span>
                    </button>
                    <span className="wgp-studio-divider" aria-hidden="true" />
                    <div className="wgp-header-student">
                        <div className="wgp-header-student-info">
                            <h1 className="wgp-studio-title">{submission.studentName || 'Student'}</h1>
                            <span className="wgp-header-student-id">{submissionTitleMeta}</span>
                        </div>
                        <span className={`wgp-status-pill ${mode === 'editing' ? 'editing' : submission.markingStatus === 'graded' ? 'published' : 'pending'}`}>
                            <span className="wgp-status-dot" aria-hidden="true" />
                            {mode === 'editing'
                                ? 'Editing'
                                : submission.markingStatus === 'graded'
                                    ? 'Graded'
                                    : ownsDraft
                                        ? 'Draft Saved'
                                        : 'In Review'}
                        </span>
                        {headerOverallBand !== null && (
                            <span className="wgp-band-pill" title="Overall IELTS Writing Band">
                                Band {headerOverallBand.toFixed(1)}
                            </span>
                        )}
                        {mode === 'editing' && currentLockIsOwned && (
                            <span className={`wgp-save-status ${draftSaveStatusTone}`} aria-live="polite">
                                {saving ? (
                                    <IconCloudUpload size={13} stroke={1.9} aria-hidden="true" />
                                ) : hasUnsavedChanges ? (
                                    <span className="wgp-save-status-dot" aria-hidden="true" />
                                ) : (
                                    <IconCloudCheck size={13} stroke={1.9} aria-hidden="true" />
                                )}
                                <span>{draftSaveStatusLabel}</span>
                            </span>
                        )}
                    </div>
                </div>

                <div className="wgp-header-actions">
                    {statusMessage && (
                        <span className="wgp-status-text" role="status" aria-live="polite">
                            {statusMessage}
                        </span>
                    )}

                    {mode === 'review' ? (
                        <>
                            {submission.markingStatus === 'graded' && nextQueueSubmissionId && (
                                <button
                                    type="button"
                                    className="wgp-secondary-btn"
                                    onClick={() => navigateToNextInQueue(nextQueueSubmissionId)}
                                >
                                    <span>Next Submission</span>
                                    <IconArrowRight size={14} stroke={2} aria-hidden="true" />
                                </button>
                            )}
                            {submission.markingStatus === 'graded' ? (
                                <button
                                    type="button"
                                    className="wgp-primary-btn"
                                    onClick={() => void startEditing(ownsDraft ? 'resume-draft' : 'start-regrade')}
                                    disabled={hasForeignDraft}
                                >
                                    {ownsDraft ? 'Resume Draft' : 'Edit / Regrade'}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className="wgp-primary-btn"
                                    onClick={() => void startEditing(ownsDraft ? 'resume-draft' : 'pending-review')}
                                    disabled={hasForeignDraft}
                                >
                                    {ownsDraft ? 'Resume Draft' : 'Start Grading'}
                                </button>
                            )}
                        </>
                    ) : (
                        <>
                            <button
                                type="button"
                                className="wgp-secondary-btn"
                                onClick={() => void persistDraft('manual')}
                                disabled={saving || !hasUnsavedChanges || !currentLockIsOwned}
                            >
                                {saving ? 'Saving…' : 'Save Draft'}
                            </button>
                            <button
                                type="button"
                                className="wgp-primary-btn"
                                onClick={() => void handlePublish()}
                                disabled={publishing || hasPublishBlockingError || !currentLockIsOwned}
                            >
                                {publishing ? 'Publishing…' : 'Submit Grading'}
                            </button>
                            {nextQueueSubmissionId && (
                                <button
                                    type="button"
                                    className="wgp-secondary-btn"
                                    onClick={() => void handlePublish({ advanceToNext: true })}
                                    disabled={publishing || hasPublishBlockingError || !currentLockIsOwned}
                                    title="Publish this grading and immediately open the next submission in your queue"
                                >
                                    <span>Submit &amp; Next</span>
                                    <IconArrowRight size={14} stroke={2} aria-hidden="true" />
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>
        </header>
    );

    return renderStudioShell(
        studioBar,
        <div className="wgp-page" ref={pageRef}>
            <AIMaintenanceBanner className="wgp-ai-banner" />

            {taskCount > 1 && (
                <div className="wgp-task-tabs" role="group" aria-label="Writing tasks">
                    {submission.tasks.map((task) => {
                        const tState = taskStates[task.taskNumber];
                        const tReadiness = submissionReadiness.tasks[task.taskNumber];
                        const tBand = tState ? calculateLiveTaskBand(tState) : null;
                        return (
                            <button
                                key={task.taskNumber}
                                type="button"
                                aria-pressed={activeTask === task.taskNumber}
                                className={`wgp-task-tab ${activeTask === task.taskNumber ? 'active' : ''}`}
                                onClick={() => handleTaskChange(task.taskNumber)}
                            >
                                <span>Task {task.taskNumber}</span>
                                {tState?.isVoided ? (
                                    <span className="wgp-task-tab-void">Voided</span>
                                ) : tBand !== null ? (
                                    <span className={`wgp-task-tab-badge ${tReadiness?.publishReady ? 'is-ready' : ''}`}>
                                        {tBand.toFixed(1)}
                                    </span>
                                ) : null}
                            </button>
                        );
                    })}
                </div>
            )}

            {recoveredLocalBackup && (
                <div className="wgp-banner wgp-banner-info" role="status">
                    <span>Recovered unsaved local changes from this browser. Save draft to sync them to the cloud.</span>
                    <div className="wgp-banner-actions">
                        {mode === 'editing' && currentLockIsOwned && (
                            <button
                                type="button"
                                className="wgp-inline-btn"
                                onClick={() => void persistDraft('manual')}
                                disabled={saving}
                            >
                                {saving ? 'Saving…' : 'Save Now'}
                            </button>
                        )}
                        <button
                            type="button"
                            className="wgp-inline-btn"
                            onClick={() => void handleDismissLocalBackup()}
                        >
                            Dismiss Local Backup
                        </button>
                    </div>
                </div>
            )}

            {isSameTeacherOtherTabLock && mode === 'review' && (
                <div className="wgp-banner wgp-banner-warning" role="status">
                    <span>This submission is currently locked by your account in another browser tab.</span>
                    <button
                        type="button"
                        className="wgp-inline-btn"
                        onClick={() => void startEditing(
                            submission.markingStatus === 'graded'
                                ? (ownsDraft ? 'resume-draft' : 'start-regrade')
                                : (ownsDraft ? 'resume-draft' : 'pending-review'),
                            { forceSameTeacherTakeover: true },
                        )}
                    >
                        Take Over From My Other Tab
                    </button>
                </div>
            )}

            {lockConflict && lockConflict.teacherId !== user?.uid && lockConflict.expiresAt > Date.now() && (
                <div className="wgp-banner wgp-banner-warning" role="status">
                    Locked by {lockConflict.teacherName || lockConflict.teacherId} until {formatVietnamDateTime(lockConflict.expiresAt)}.
                    Unpublished private drafts do not transfer automatically when a lock expires.
                </div>
            )}

            {hasForeignDraft && (
                <div className="wgp-banner wgp-banner-danger" role="alert">
                    <span>Another teacher owns the private grading draft for this submission.</span>
                    {canStartTakeover ? (
                        <button type="button" className="wgp-inline-btn" onClick={() => void handleDiscardTakeover()}>
                            Discard Private Draft and Take Over
                        </button>
                    ) : (
                        <span className="wgp-inline-note">Takeover stays blocked while that teacher still holds a live lock.</span>
                    )}
                </div>
            )}

            {!currentLockIsOwned && mode === 'editing' && !hasForeignDraft && (
                <div className="wgp-banner wgp-banner-warning" role="alert">
                    <span>Your grading lock is not active. Saving and publishing are blocked until you reacquire the lock.</span>
                    <button
                        type="button"
                        className="wgp-inline-btn"
                        onClick={() => void startEditing(submission.markingStatus === 'graded' ? 'start-regrade' : 'pending-review')}
                    >
                        Reacquire Lock
                    </button>
                </div>
            )}

            <main className="wgp-layout" id="wgp-studio-main" tabIndex={-1} ref={layoutRef}>
                <CommentConnectorBridge
                    layoutRef={layoutRef}
                    activeId={focusedCommentId ?? activePendingCommentDraft?.commentId ?? null}
                    isPending={Boolean(!focusedCommentId && activePendingCommentDraft)}
                    isDesktop={screenSize.isDesktop}
                    visible={panelTab === 'comments' && editorViewMode === 'marked'}
                />

                <section className="wgp-left-column">
                    {/* Marked / Original view toggle + word count meter */}
                    <div className="wgp-editor-topbar">
                        <div className="wgp-panel-tabs wgp-editor-view-tabs" role="group" aria-label="Essay display mode">
                            <button
                                type="button"
                                aria-pressed={editorViewMode === 'marked'}
                                className={`wgp-panel-tab ${editorViewMode === 'marked' ? 'active' : ''}`}
                                onClick={() => handleViewModeChange('marked')}
                            >
                                Marked
                            </button>
                            <button
                                type="button"
                                aria-pressed={editorViewMode === 'original'}
                                className={`wgp-panel-tab ${editorViewMode === 'original' ? 'active' : ''}`}
                                onClick={() => handleViewModeChange('original')}
                            >
                                Original
                            </button>
                        </div>
                        <span className={`wgp-editor-word-meter ${isUnderWordMin ? 'is-under-min' : ''}`}>
                            {activeTaskState.wordCount}
                            {activeTaskState.wordMinimum > 0 ? ` / ${activeTaskState.wordMinimum}` : ''} words
                        </span>
                    </div>

                    <div className="wgp-editor-card-wrapper">
                        <div className={`wgp-editor-card ${mode === 'review' ? 'wgp-editor-card-readonly' : ''}`}>
                            {activeTaskState.isVoided && (
                                <div className="wgp-banner wgp-banner-danger wgp-editor-void-banner" role="status">
                                    <span>
                                        <strong>Task {activeTask} voided</strong>
                                        {activeTaskState.voidReason ? ` — ${activeTaskState.voidReason}` : ''}
                                    </span>
                                    {mode === 'editing' && (
                                        <button
                                            type="button"
                                            className="wgp-inline-btn"
                                            onClick={() => handleUnvoidTask(activeTask)}
                                        >
                                            Undo void
                                        </button>
                                    )}
                                </div>
                            )}
                            <EssayEditor
                                key={`essay-${submission.id}-${activeTask}-${editorHydrationNonce}`}
                                originalEssayText={activeTaskState.essayText}
                                initialContent={activeTaskState.markedContent}
                                wordCount={activeTaskState.wordCount}
                                activeTimeSeconds={activeTaskState.activeTimeSeconds}
                                taskNumber={activeTask}
                                viewMode={editorViewMode}
                                onAddComment={handleAddComment}
                                onGutterDotClick={(commentId, anchorViewportTop) => {
                                    focusCommentInRail(commentId, { anchorViewportTop });
                                }}
                                onCommentMarkClick={(commentId, anchorViewportTop) => {
                                    focusCommentInRail(commentId, { anchorViewportTop });
                                }}
                                onCommentMarkHover={setHoveredCommentId}
                                onSelectionStateChange={handleEditorSelectionStateChange}
                                onContentChange={(json) => {
                                    setTaskState(activeTask, (current) => ({ ...current, markedContent: json }));
                                }}
                                onCorrectionItemsChange={handleCorrectionItemsBackfill}
                                onCorrectionRequest={handleCorrectionRequest}
                                onCorrectionMarkClick={handleCorrectionMarkClick}
                                onMarksReconcile={handleMarksReconcile}
                                toolbarSlot={mode === 'editing' ? (
                                    <QuickCommentsDialog
                                        taskNumber={activeTask}
                                        hasSelection={hasSelectionInEditor}
                                        selectionSnapshot={quickCommentSnapshot}
                                        presets={quickCommentPresets}
                                        recentPresetIds={recentQuickCommentIds}
                                        isMobileSheet={screenSize.isMobile}
                                        open={quickCommentsOpen}
                                        onOpenChange={handleQuickCommentsOpenChange}
                                        onSelectPreset={handleSelectQuickComment}
                                        onCreatePreset={handleCreatePreset}
                                        onUpdatePreset={handleUpdatePreset}
                                        onDeletePreset={handleDeletePreset}
                                    />
                                ) : undefined}
                                onOpenQuickComments={mode === 'editing' ? () => handleQuickCommentsOpenChange(true) : undefined}
                                suppressBubbleMenu={activeOverlay !== null}
                                suppressFocusedTooltip={panelTab === 'comments'}
                                isCommentCardVisible={isCommentCardVisible}
                                openClusterKey={activeOverlay?.kind === 'cluster-menu' ? activeOverlay.clusterKey : null}
                                onClusterMenuToggle={(clusterKey, triggerEl) => {
                                    if (clusterKey) {
                                        openOverlay({ kind: 'cluster-menu', clusterKey }, triggerEl);
                                    } else if (activeOverlayRef.current?.kind === 'cluster-menu') {
                                        closeOverlay({ restoreFocus: false });
                                    }
                                }}
                                commentOrderById={commentOrderById}
                                pendingQuickComment={pendingQuickComment}
                                quickCommentSelectionSnapshot={quickCommentsOpen ? quickCommentSnapshot : null}
                                pendingCorrection={pendingCorrection}
                                pendingCommentMutation={pendingCommentMutation}
                                pendingCommentDraft={activePendingCommentDraft}
                                pendingFocusRange={pendingSuggestionFocus}
                                commentPositions={commentPositions}
                                comments={activeTaskState.comments}
                                focusedCommentId={focusedCommentId}
                                focusedCorrectionId={focusedCorrectionId}
                                hoveredCommentId={hoveredCommentId}
                                readOnly={mode !== 'editing'}
                                editorRef={essayEditorRef}
                            />

                            <CorrectionPopup
                                isOpen={Boolean(correctionRequest)}
                                selectedText={correctionRequest?.selectedText || ''}
                                initialValue={correctionRequest?.correctionText || ''}
                                position={correctionRequest?.position || { top: 24, left: 24 }}
                                mode={correctionRequest?.mode || 'create'}
                                taskNumber={activeTask}
                                commentDisabledReason={correctionCommentDisabledReason}
                                onApply={applyCorrection}
                                onDelete={correctionRequest?.mode === 'edit' ? deleteCorrection : undefined}
                                onDismiss={dismissCorrectionRequest}
                            />
                        </div>
                    </div>
                </section>

                <aside className="wgp-right-column">
                    {/* Panel Navigation Tabs */}
                    <div className="wgp-panel-tabs" role="group" aria-label="Grading desk tools">
                        <button
                            type="button"
                            aria-pressed={panelTab === 'prompt'}
                            className={`wgp-panel-tab ${panelTab === 'prompt' ? 'active' : ''}`}
                            onClick={() => handlePanelTabChange('prompt')}
                        >
                            Prompt
                        </button>
                        <button
                            type="button"
                            aria-pressed={panelTab === 'comments'}
                            className={`wgp-panel-tab ${panelTab === 'comments' ? 'active' : ''}`}
                            onClick={() => editorViewMode === 'marked' && handlePanelTabChange('comments')}
                            disabled={editorViewMode === 'original'}
                        >
                            <span>Comments</span>
                            {activeCommentCount > 0 && (
                                <span className="wgp-panel-tab-count">{activeCommentCount}</span>
                            )}
                        </button>
                        <button
                            type="button"
                            aria-pressed={panelTab === 'suggestions'}
                            className={`wgp-panel-tab ${panelTab === 'suggestions' ? 'active' : ''}`}
                            onClick={() => handlePanelTabChange('suggestions')}
                        >
                            <span>Suggestions</span>
                            {pendingSuggestionCount > 0 && (
                                <span className="wgp-panel-tab-count">{pendingSuggestionCount}</span>
                            )}
                        </button>
                        <button
                            type="button"
                            aria-pressed={panelTab === 'scoring'}
                            className={`wgp-panel-tab ${panelTab === 'scoring' ? 'active' : ''}`}
                            onClick={() => handlePanelTabChange('scoring')}
                        >
                            Scoring
                        </button>
                    </div>

                    <div className="wgp-right-panel-body">
                        {panelTab === 'prompt' && (
                            <div className="wgp-panel-card">
                                <div className="wgp-card-title">Task {activeTask} Prompt</div>
                                {promptTask.promptImageUrl && (
                                    promptImageFailedTask[activeTask] ? (
                                        <div className="wgp-prompt-image-fallback">
                                            Task {activeTask} reference image could not be loaded.
                                        </div>
                                    ) : (
                                        <>
                                            <button
                                                type="button"
                                                className="wgp-prompt-image-btn"
                                                onClick={() => setPromptLightboxOpen(true)}
                                                aria-label={`Zoom Task ${activeTask} prompt image`}
                                            >
                                                <img
                                                    className="wgp-prompt-image"
                                                    src={promptTask.promptImageUrl}
                                                    alt={`Task ${activeTask} prompt`}
                                                    onError={() => setPromptImageFailedTask((prev) => ({ ...prev, [activeTask]: true }))}
                                                />
                                                <span className="wgp-prompt-image-zoom-hint">
                                                    <IconZoomIn size={12} stroke={2} aria-hidden="true" />
                                                    Zoom
                                                </span>
                                            </button>
                                            {resolvedPromptCaption && (
                                                <p className="wgp-prompt-image-caption">{resolvedPromptCaption}</p>
                                            )}
                                        </>
                                    )
                                )}
                                <p className="wgp-prompt-text">{promptTask.promptText}</p>

                                <div className="wgp-meta-grid">
                                    <div>
                                        <span>Words</span>
                                        <strong>
                                            {activeTaskState.wordCount}
                                            {activeTaskState.wordMinimum > 0 ? ` / ${activeTaskState.wordMinimum} min` : ''}
                                        </strong>
                                    </div>
                                    <div>
                                        <span>Active Time</span>
                                        <strong>{Math.round(activeTaskState.activeTimeSeconds / 60)} min</strong>
                                    </div>
                                    <div>
                                        <span>Integrity</span>
                                        {integrityReportV2 ? (
                                            <IntegrityLevelChip
                                                level={integrityReportV2.summary.level}
                                                studentName={submission.studentName || 'Student'}
                                                accommodated={integrityReportV2.policy.accommodated}
                                                onClick={() => setIntegrityDrawerOpen(true)}
                                            />
                                        ) : (
                                            <strong>{submission.context?.type === 'homework' ? 'Open' : 'Solo'}</strong>
                                        )}
                                    </div>
                                    <div>
                                        <span>Status</span>
                                        <strong>{humanizeMarkingStatus(submission.markingStatus)}</strong>
                                    </div>
                                </div>

                                {resolvedModelAnswer && (
                                    <details className="wgp-reference-disclosure">
                                        <summary>Reference Model Answer (Task {activeTask})</summary>
                                        <div className="wgp-reference-disclosure-body">
                                            {resolvedModelAnswer}
                                        </div>
                                    </details>
                                )}

                                {resolvedRubricNotes && (
                                    <details className="wgp-reference-disclosure">
                                        <summary>Examiner Rubric Notes</summary>
                                        <div className="wgp-reference-disclosure-body">
                                            {formatWritingRubricNotes(resolvedRubricNotes, activeTask)}
                                        </div>
                                    </details>
                                )}
                            </div>
                        )}

                        {panelTab === 'comments' && (
                            <div className="wgp-comments-card">
                                <CommentSidebar
                                    comments={activeTaskState.comments}
                                    commentOrderById={commentOrderById}
                                    taskNumber={activeTask}
                                    focusedCommentId={focusedCommentId}
                                    focusedCommentAnchorViewportTop={focusedCommentAnchorViewportTop}
                                    focusedCommentRequestKey={focusedCommentRequestKey}
                                    focusOrigin={commentFocusOrigin}
                                    hoveredCommentId={hoveredCommentId}
                                    anchorPositions={anchorPositions}
                                    editorScrollTop={editorScrollTop}
                                    pendingCommentDraft={activePendingCommentDraft}
                                    activeOverlay={activeOverlay}
                                    onOpenOverlay={openOverlay}
                                    onCloseOverlay={closeOverlay}
                                    registerComposerEscapeHandler={registerComposerEscapeHandler}
                                    onFocusComment={handleFocusCommentFromRail}
                                    onHoverComment={setHoveredCommentId}
                                    onEditComment={handleEditComment}
                                    onResolveComment={handleResolveComment}
                                    onReopenComment={handleReopenComment}
                                    onDeleteComment={handleDeleteComment}
                                    onRecoverComment={handleRecoverComment}
                                    onCategoryChange={handleCategoryChange}
                                    onSaveAsPreset={(comment) => {
                                        void handleSaveCommentAsPreset(comment);
                                    }}
                                    onSavePendingComment={handleSavePendingComment}
                                    onPendingCommentChange={handlePendingCommentChange}
                                    onPendingCommentCategoryChange={handlePendingCommentCategoryChange}
                                    onCancelPendingComment={handleCancelPendingComment}
                                    readOnly={mode !== 'editing'}
                                />
                            </div>
                        )}

                        {panelTab === 'suggestions' && (
                            <WritingSuggestionsPanel
                                cache={suggestionCache}
                                taskNumber={activeTask}
                                checkingCache={suggestionsCacheLoading}
                                loading={suggestionsLoading}
                                reloading={suggestionsReloading}
                                runState={activeSuggestionRunState}
                                canApprove={mode === 'editing'}
                                canGenerateMore={suggestionCanGenerateMore}
                                approvalBlockedReason={suggestionApprovalBlockedReason}
                                onGenerate={() => void loadSuggestions({ force: false, source: 'open' })}
                                onReload={() => void loadSuggestions({ force: true, source: 'force' })}
                                onGenerateMore={handleGenerateMoreSuggestions}
                                onOpenReview={() => openSuggestionReview('summary')}
                            />
                        )}

                        {panelTab === 'scoring' && (
                            <div className="wgp-panel-stack">
                                {mode === 'editing' ? (
                                    <>
                                        <div className="wgp-evidence-strip" aria-label="Task annotation evidence">
                                            <span className="wgp-evidence-label">Marked:</span>{' '}
                                            <span className="wgp-evidence-values">
                                                {annotationEvidenceParts.length > 0
                                                    ? annotationEvidenceParts.join(' · ')
                                                    : 'No annotations yet'}
                                            </span>
                                        </div>

                                        <CriteriaScoringPanel
                                            taskNumber={activeTask}
                                            scores={activeTaskState.scores}
                                            onChange={(scores) => handleTaskScoresChange(activeTask, scores)}
                                            isVoided={activeTaskState.isVoided}
                                            liveTaskBand={liveTaskBand}
                                            liveOverallBand={liveOverallBand}
                                            testFormat={submission.testMeta.format}
                                            bandGuideOpen={bandGuideOpen}
                                            onToggleBandGuide={handleToggleBandGuide}
                                            rubricNotes={formattedRubricNotesForGuide}
                                        />

                                        <TabbedFeedbackEditor
                                            key={`feedback-${submission.id}-${activeTask}-${editorHydrationNonce}`}
                                            taskNumber={activeTask}
                                            feedback={activeTaskState.feedback}
                                            onChange={(feedback) => handleTaskFeedbackChange(activeTask, feedback)}
                                            onTabChange={(tab) => trackAction('switchTab', { submissionId, tab: `feedback-${tab}` })}
                                            onEditorAction={(action, tab) => trackAction('formatFeedback', {
                                                submissionId,
                                                taskNumber: activeTask,
                                                tab: `feedback-${tab}`,
                                                action,
                                            })}
                                            focusTabRequest={feedbackFocusRequest}
                                        />
                                    </>
                                ) : (
                                    <div className="wgp-panel-card--flat">
                                        <div className="wgp-card-title">
                                            {showingOwnedDraftInReview
                                                ? (publishedGrading ? 'Draft Scores (Unpublished Changes)' : 'Draft Scores (Unpublished)')
                                                : 'Published Scores'}
                                        </div>
                                        <div className="wgp-score-grid">
                                            <div>
                                                <span>{activeTask === 1 ? 'Task Achievement' : 'Task Response'}</span>
                                                <strong>
                                                    {showingOwnedDraftInReview
                                                        ? (activeTaskState.scores.ta !== null ? activeTaskState.scores.ta.toFixed(1) : '\u2014')
                                                        : (publishedTask?.criteriaScores?.[activeTask === 1 ? 'TA' : 'TR']?.toFixed(1) ?? '\u2014')}
                                                </strong>
                                            </div>
                                            <div>
                                                <span>Coherence &amp; Cohesion</span>
                                                <strong>
                                                    {showingOwnedDraftInReview
                                                        ? (activeTaskState.scores.cc !== null ? activeTaskState.scores.cc.toFixed(1) : '\u2014')
                                                        : (publishedTask?.criteriaScores?.CC?.toFixed(1) ?? '\u2014')}
                                                </strong>
                                            </div>
                                            <div>
                                                <span>Lexical Resource</span>
                                                <strong>
                                                    {showingOwnedDraftInReview
                                                        ? (activeTaskState.scores.lr !== null ? activeTaskState.scores.lr.toFixed(1) : '\u2014')
                                                        : (publishedTask?.criteriaScores?.LR?.toFixed(1) ?? '\u2014')}
                                                </strong>
                                            </div>
                                            <div>
                                                <span>Grammatical Range</span>
                                                <strong>
                                                    {showingOwnedDraftInReview
                                                        ? (activeTaskState.scores.gra !== null ? activeTaskState.scores.gra.toFixed(1) : '\u2014')
                                                        : (publishedTask?.criteriaScores?.GRA?.toFixed(1) ?? '\u2014')}
                                                </strong>
                                            </div>
                                            <div>
                                                <span>Task Band</span>
                                                <strong>
                                                    {showingOwnedDraftInReview
                                                        ? (activeTaskState.isVoided ? 'Voided' : liveTaskBand !== null ? liveTaskBand.toFixed(1) : '\u2014')
                                                        : (publishedTask?.isVoided ? 'Voided' : typeof publishedTask?.taskBand === 'number' ? publishedTask.taskBand.toFixed(1) : '\u2014')}
                                                </strong>
                                            </div>
                                            <div>
                                                <span>Overall Band</span>
                                                <strong>
                                                    {showingOwnedDraftInReview
                                                        ? (liveOverallBand !== null ? liveOverallBand.toFixed(1) : '\u2014')
                                                        : (typeof publishedGrading?.overallBand === 'number' ? publishedGrading.overallBand.toFixed(1) : '\u2014')}
                                                </strong>
                                            </div>
                                        </div>

                                        {/* Task Feedback (tabbed, matches edit mode) */}
                                        {(() => {
                                            const feedbackTabs = [
                                                { id: 'taskSummary', label: 'Task Summary' },
                                                { id: activeTask === 1 ? 'TA' : 'TR', label: activeTask === 1 ? 'TA' : 'TR' },
                                                { id: 'CC', label: 'CC' },
                                                { id: 'LR', label: 'LR' },
                                                { id: 'GRA', label: 'GRA' },
                                            ];
                                            const feedbackData: Record<string, string> = showingOwnedDraftInReview
                                                ? {
                                                    taskSummary: activeTaskState.feedback.taskSummary || '',
                                                    [activeTask === 1 ? 'TA' : 'TR']: activeTaskState.feedback.ta || '',
                                                    CC: activeTaskState.feedback.cc || '',
                                                    LR: activeTaskState.feedback.lr || '',
                                                    GRA: activeTaskState.feedback.gra || '',
                                                }
                                                : {
                                                    taskSummary: publishedTask?.taskSummary || '',
                                                    [activeTask === 1 ? 'TA' : 'TR']: activeTask === 1
                                                        ? (publishedTask?.perCriteriaFeedback?.TA || '')
                                                        : (publishedTask?.perCriteriaFeedback?.TR || ''),
                                                    CC: publishedTask?.perCriteriaFeedback?.CC || '',
                                                    LR: publishedTask?.perCriteriaFeedback?.LR || '',
                                                    GRA: publishedTask?.perCriteriaFeedback?.GRA || '',
                                                };
                                            return (
                                                <div className="tabbed-feedback-editor" id="review-feedback-viewer">
                                                    <div className="feedback-tabs" id="review-feedback-tabs">
                                                        {feedbackTabs.map((tab) => (
                                                            <button
                                                                key={tab.id}
                                                                type="button"
                                                                className={`feedback-tab ${reviewFeedbackTab === tab.id ? 'active' : ''}`}
                                                                onClick={() => setReviewFeedbackTab(tab.id)}
                                                                id={`review-feedback-tab-${tab.id}`}
                                                            >
                                                                {tab.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                    <div className="feedback-editor-content">
                                                        {isMeaningfulHtml(feedbackData[reviewFeedbackTab] || '') ? (
                                                            <RichContent className="wgp-rich-copy" content={feedbackData[reviewFeedbackTab] || ''} />
                                                        ) : (
                                                            <p className="wgp-modal-copy">No feedback entered for this section yet.</p>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                )}

                                {Boolean(submission.auditTrail?.length) && (
                                    <GradingAuditTrail
                                        entries={submission.auditTrail || []}
                                        expandRequestNonce={auditExpandNonce}
                                    />
                                )}
                            </div>
                        )}
                    </div>

                    {/* Pinned Compact Footer Dock: Interactive Readiness + Utility Links */}
                    <div className="wgp-rail-footer">
                        {mode === 'editing' && (
                            <div className="wgp-readiness-dock">
                                <div className="wgp-readiness-dock-top">
                                    <div className="wgp-readiness-title">
                                        <IconChecklist size={14} stroke={1.8} aria-hidden="true" />
                                        Readiness
                                    </div>
                                    <div className={`wgp-readiness-summary ${submissionReadiness.canPublish ? 'ready' : 'not-ready'}`}>
                                        {submissionReadiness.canPublish
                                            ? `Ready to Submit (${submissionReadiness.readyTaskCount}/${submissionReadiness.activeTaskCount})`
                                            : `${submissionReadiness.readyTaskCount}/${submissionReadiness.activeTaskCount} tasks ready`}
                                    </div>
                                </div>
                                <div className="wgp-readiness-pills">
                                    <button
                                        type="button"
                                        className={`wgp-readiness-pill wgp-readiness-item ${activeTaskReadiness?.scoresReady ? 'is-ready' : 'is-missing'}`}
                                        onClick={() => setPanelTab('scoring')}
                                    >
                                        <span className={`wgp-readiness-indicator ${activeTaskReadiness?.scoresReady ? 'ready' : 'not-ready'}`}>
                                            {renderReadinessIcon(Boolean(activeTaskReadiness?.scoresReady))}
                                        </span>
                                        <span>{activeTaskState.isVoided ? 'Task voided' : `${scoredCriteriaCount}/4 scored`}</span>
                                    </button>
                                    <button
                                        type="button"
                                        className={`wgp-readiness-pill wgp-readiness-item ${activeTaskReadiness?.summaryReady ? 'is-ready' : 'is-missing'}`}
                                        onClick={() => {
                                            setPanelTab('scoring');
                                            feedbackFocusNonceRef.current += 1;
                                            setFeedbackFocusRequest({ tab: 'taskSummary', nonce: feedbackFocusNonceRef.current });
                                        }}
                                    >
                                        <span className={`wgp-readiness-indicator ${activeTaskReadiness?.summaryReady ? 'ready' : 'not-ready'}`}>
                                            {renderReadinessIcon(Boolean(activeTaskReadiness?.summaryReady))}
                                        </span>
                                        <span>Summary written</span>
                                    </button>
                                    <button
                                        type="button"
                                        className={`wgp-readiness-pill wgp-readiness-item ${activeTaskReadiness?.commentDraftClear ? 'is-ready' : 'is-missing'}`}
                                        onClick={() => {
                                            if (editorViewMode === 'original') {
                                                setEditorViewMode('marked');
                                            }
                                            setPanelTab('comments');
                                        }}
                                    >
                                        <span className={`wgp-readiness-indicator ${activeTaskReadiness?.commentDraftClear ? 'ready' : 'not-ready'}`}>
                                            {renderReadinessIcon(Boolean(activeTaskReadiness?.commentDraftClear))}
                                        </span>
                                        <span>No open drafts</span>
                                    </button>
                                    {incompleteSiblingTaskNumber && (
                                        <button
                                            type="button"
                                            className="wgp-readiness-pill is-missing"
                                            onClick={() => handleTaskChange(incompleteSiblingTaskNumber)}
                                        >
                                            <span>Finish Task {incompleteSiblingTaskNumber} &rarr;</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}

                        <div className="wgp-utility-links">
                            <div className="wgp-utility-links-left">
                                <button
                                    type="button"
                                    className="wgp-utility-link"
                                    onClick={() => {
                                        handlePanelTabChange('suggestions');
                                        openSuggestionReview('summary');
                                    }}
                                >
                                    Review AI Suggestions
                                </button>
                                {Boolean(submission.auditTrail?.length) && (
                                    <button
                                        type="button"
                                        className="wgp-utility-link"
                                        onClick={() => {
                                            setPanelTab('scoring');
                                            setAuditExpandNonce((n) => n + 1);
                                        }}
                                    >
                                        Audit Trail
                                    </button>
                                )}
                            </div>
                            {mode === 'editing' && (
                                <div className="wgp-utility-void-wrapper">
                                    <VoidTaskButton
                                        taskNumber={activeTask}
                                        isVoided={activeTaskState.isVoided}
                                        voidReason={activeTaskState.voidReason}
                                        essayExcerpt={activeTaskState.essayText}
                                        onVoid={(reason) => handleVoidTask(activeTask, reason)}
                                        onUnvoid={() => handleUnvoidTask(activeTask)}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </aside>
            </main>

            <WritingSuggestionsReviewModal
                open={suggestionReviewOpen}
                cache={suggestionCache}
                taskNumber={activeTask}
                essayText={activeTaskState.essayText}
                existingComments={activeTaskState.comments}
                existingCorrections={activeTaskState.corrections}
                loading={suggestionsLoading}
                reloading={suggestionsReloading}
                runState={activeSuggestionRunState}
                canApprove={mode === 'editing'}
                canGenerateMore={suggestionCanGenerateMore}
                approvalBlocked={suggestionApprovalBlocked}
                approvalBlockedReason={suggestionApprovalBlockedReason}
                onClose={closeSuggestionReview}
                onGenerate={() => void loadSuggestions({ force: false, source: 'open' })}
                onReload={() => void loadSuggestions({ force: true, source: 'force' })}
                onGenerateMore={handleGenerateMoreSuggestions}
                onApproveSuggestion={approveSuggestion}
                onDismissSuggestion={dismissSuggestion}
                onRestoreSuggestion={restoreSuggestion}
                onUndoApprovedSuggestion={undoApprovedSuggestion}
                onBatchApproveSuggestions={(items) => void batchApproveSuggestions(items)}
                onBatchDismissSuggestions={(items) => void batchDismissSuggestions(items)}
            />

            <NativeDialog
                opened={promptLightboxOpen && Boolean(promptTask.promptImageUrl)}
                onClose={() => setPromptLightboxOpen(false)}
                title={`Task ${activeTask} Prompt Visual`}
                size="lg"
                className="teacher-modal-dialog wgp-dialog"
            >
                <div className="wgp-dialog-body">
                    {promptTask.promptImageUrl && (
                        <img
                            className="wgp-prompt-lightbox-img"
                            src={promptTask.promptImageUrl}
                            alt={`Task ${activeTask} prompt zoomed`}
                        />
                    )}
                    {resolvedPromptCaption && (
                        <p className="wgp-prompt-image-caption">{resolvedPromptCaption}</p>
                    )}
                </div>
            </NativeDialog>

            <NativeDialog
                opened={leaveDialogOpen}
                onClose={() => {
                    if (leaveDialogSaving) return;
                    trackAction('cancelLeave', { submissionId, source: 'grading_dialog' });
                    setLeaveDialogOpen(false);
                    setPendingLeaveIntent({ type: 'queue' });
                }}
                title="Leave grading page?"
                size="sm"
                busy={leaveDialogSaving}
                closeOnBackdropClick={!leaveDialogSaving}
                className="teacher-modal-dialog wgp-dialog"
            >
                <div className="wgp-dialog-body">
                    <p className="wgp-modal-copy">
                        {leaveWarningMode === 'unsaved-and-generating'
                            ? 'AI writing suggestions are still generating, and you also have unsaved grading changes. Leaving now will cancel the suggestion run and discard unsaved grading work unless you save first.'
                            : leaveWarningMode === 'generating-only'
                                ? 'AI writing suggestions are still generating. Leaving now will cancel the in-progress suggestion run.'
                                : hasAnyPendingCommentDraft
                                    ? 'Open comment composers and unsaved grading changes will be lost unless you save a draft first.'
                                    : 'You have unsaved grading changes. Save a draft before returning to the queue?'}
                    </p>
                    <div className="wgp-modal-actions">
                        <button
                            className="wgp-secondary-btn"
                            type="button"
                            autoFocus
                            onClick={() => {
                                trackAction('cancelLeave', { submissionId, source: 'grading_dialog' });
                                setLeaveDialogOpen(false);
                                setPendingLeaveIntent({ type: 'queue' });
                            }}
                            disabled={leaveDialogSaving}
                        >
                            Cancel
                        </button>
                        <button
                            className="wgp-danger-outline-btn"
                            type="button"
                            onClick={() => {
                                trackAction('discardChanges', { submissionId, source: 'grading_dialog' });
                                void executeLeaveIntent('discard');
                            }}
                            disabled={leaveDialogSaving}
                        >
                            {leaveWarningMode === 'generating-only' ? 'Leave Anyway' : 'Discard and Leave'}
                        </button>
                        {leaveWarningMode !== 'generating-only' && (
                            <button
                                className="wgp-primary-btn"
                                type="button"
                                onClick={() => void executeLeaveIntent('save')}
                                disabled={leaveDialogSaving}
                            >
                                {leaveDialogSaving ? 'Saving…' : 'Save Draft and Leave'}
                            </button>
                        )}
                    </div>
                </div>
            </NativeDialog>

            <NativeDialog
                opened={takeoverDialogOpen}
                onClose={() => {
                    if (takeoverSubmitting) return;
                    trackAction('cancelDraftTakeover', { submissionId, source: 'grading_dialog' });
                    setTakeoverDialogOpen(false);
                }}
                title="Discard private draft and take over?"
                size="sm"
                busy={takeoverSubmitting}
                closeOnBackdropClick={!takeoverSubmitting}
                className="teacher-modal-dialog wgp-dialog"
            >
                <div className="wgp-dialog-body">
                    <p className="wgp-modal-copy">
                        This will permanently remove the other teacher&apos;s unpublished draft. A takeover reason is required for the audit trail.
                    </p>
                    <textarea
                        className="wgp-modal-textarea"
                        value={takeoverReason}
                        onChange={(event) => setTakeoverReason(event.target.value)}
                        placeholder="Explain why this private draft is being discarded..."
                        rows={4}
                        autoFocus
                    />
                    <div className="wgp-modal-actions">
                        <button
                            className="wgp-secondary-btn"
                            type="button"
                            onClick={() => {
                                trackAction('cancelDraftTakeover', { submissionId, source: 'grading_dialog' });
                                setTakeoverDialogOpen(false);
                            }}
                            disabled={takeoverSubmitting}
                        >
                            Cancel
                        </button>
                        <button
                            className="wgp-danger-btn"
                            type="button"
                            onClick={() => void confirmDiscardTakeover()}
                            disabled={takeoverSubmitting}
                        >
                            {takeoverSubmitting ? 'Taking Over…' : 'Discard Draft and Take Over'}
                        </button>
                    </div>
                </div>
            </NativeDialog>

            <NativeDialog
                opened={regradeDialogOpen}
                onClose={() => {
                    if (publishing) return;
                    trackAction('cancelRegrade', { submissionId, source: 'grading_dialog' });
                    setRegradeDialogOpen(false);
                    setRegradeAdvanceNext(false);
                    setRegradeError(null);
                }}
                title="Publish regrade"
                size="sm"
                busy={publishing}
                closeOnBackdropClick={!publishing}
                className="teacher-modal-dialog wgp-dialog"
            >
                <div className="wgp-dialog-body">
                    <p className="wgp-modal-copy">
                        A regrade reason is required before updating the published grading.
                    </p>
                    <textarea
                        className="wgp-modal-textarea"
                        value={regradeReason}
                        onChange={(event) => {
                            setRegradeReason(event.target.value);
                            if (regradeError) {
                                setRegradeError(null);
                            }
                        }}
                        placeholder="Explain what changed in this regrade..."
                        rows={4}
                        autoFocus
                    />
                    {regradeError && <p className="wgp-modal-error" role="alert">{regradeError}</p>}
                    <div className="wgp-modal-actions">
                        <button
                            className="wgp-secondary-btn"
                            type="button"
                            onClick={() => {
                                trackAction('cancelRegrade', { submissionId, source: 'grading_dialog' });
                                setRegradeDialogOpen(false);
                                setRegradeAdvanceNext(false);
                                setRegradeError(null);
                            }}
                            disabled={publishing}
                        >
                            Cancel
                        </button>
                        <button
                            className="wgp-primary-btn"
                            type="button"
                            onClick={() => void confirmRegradePublish()}
                            disabled={publishing}
                        >
                            {publishing ? 'Publishing…' : 'Publish Regrade'}
                        </button>
                    </div>
                </div>
            </NativeDialog>

            <IntegrityReportDrawer
                opened={integrityDrawerOpen}
                report={integrityReportV2}
                studentName={submission?.studentName || 'Student'}
                testDurationSeconds={submission?.totalElapsedTimeSeconds}
                onClose={() => setIntegrityDrawerOpen(false)}
            />
        </div>
    );
}
