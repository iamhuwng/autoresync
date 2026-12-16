/**
 * EssayEditor — TipTap-based Essay Editor for Grading
 *
 * Left column of the grading studio. Teacher can annotate via comment,
 * quick comment, correction, and strikethrough tools while the student's essay
 * text remains immutable (marks-only mode).
 *
 * Refinements:
 * - Zero `@ts-nocheck`, strict TypeScript throughout
 * - Integrated Quick Comments slot in sticky toolbar + Bubble Menu trigger
 * - Clustered, numbered accessible gutter markers synced with right-rail cards
 * - Bidirectional `scrollToComment(commentId)` + `getDoc()` handle API
 * - Measured hover tooltip with smart suppression when already focused in rail
 * - Atomic correction transactions + multi-node `getCorrectionMarkSelection`
 * - Echo-guarded `initialContent` sync so TipTap Undo/Redo stack stays intact
 */

import React, {
    useState,
    useCallback,
    useRef,
    useEffect,
    useLayoutEffect,
    useMemo,
    useImperativeHandle,
} from 'react';
import { createPortal } from 'react-dom';
import { useEditor, EditorContent, Extension, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Placeholder from '@tiptap/extension-placeholder';
import {
    IconArrowBackUp,
    IconArrowForwardUp,
    IconBolt,
    IconMessageCircle,
    IconPencil,
    IconStrikethrough,
} from '@tabler/icons-react';
import {
    CommentMark,
    CorrectionMark,
    EditorialHighlight,
    MarksOnlyMode,
    PendingCommentPreview,
    QuickCommentSelectionPreview,
    setPendingCommentPreview,
    setQuickCommentSelectionPreview,
} from './extensions';
import TopLayerMenu from './TopLayerMenu';
import { toast } from '../modern/ToastNotification';
import { RichContent } from '../../core/components/RichContent';
import { convertTextToTipTapJson } from '../../utils/writingTipTapJson';
import { getCorrectionSelectionTrimLengths } from '../../utils/writingCorrections';
import {
    COMMENT_CATEGORIES,
    type GradingComment,
    type GradingCorrection,
    type QuickCommentPreset,
    type WritingPendingCommentDraft,
} from '../../types/ielts-writing.types';
import {
    clampOverlayToViewport,
    getCommentTooltipOverlayPosition,
    type CommentTooltipPlacement,
    type OverlayPosition,
    type TooltipRect,
} from './annotationOverlayPosition';
import './extensions/essayEditorStyles.css';
import './EssayEditor.css';

export type EssayHistoryOrigin = 'undo' | 'redo';

export interface EssayMarksReconcilePayload {
    origin: EssayHistoryOrigin;
    previousCommentIds: Set<string>;
    presentCommentIds: Set<string>;
    presentCorrectionIds: Set<string>;
    docJson: Record<string, unknown>;
}

export interface QuickCommentSelectionSnapshot {
    taskNumber: 1 | 2;
    from: number;
    to: number;
    selectedText: string;
    docRevision: number;
    rect: { top: number; bottom: number; left: number; right: number };
}

export interface EssayEditorProps {
    originalEssayText: string;
    initialContent: Record<string, unknown> | null;
    wordCount: number;
    activeTimeSeconds: number;
    taskNumber: 1 | 2;
    onAddComment: (
        selectedText: string,
        from: number,
        to: number,
        commentId: string,
        anchorViewportTop: number | null,
        preset?: QuickCommentPreset,
    ) => void;
    onGutterDotClick: (commentId: string, anchorViewportTop?: number | null) => void;
    onCommentMarkClick: (commentId: string, anchorViewportTop: number | null) => void;
    onCommentMarkHover?: (commentId: string | null) => void;
    viewMode: 'marked' | 'original';
    onContentChange?: (json: Record<string, unknown>) => void;
    onCorrectionRequest?: (from: number, to: number, selectedText: string) => void;
    onCorrectionMarkClick?: (selection: CorrectionMarkSelection) => void;
    onCorrectionItemsChange?: (corrections: GradingCorrection[]) => void;
    /** Optional callback fired after TipTap undo/redo reconciles present comment & correction IDs */
    onMarksReconcile?: (payload: EssayMarksReconcilePayload) => void;
    /** Optional slot rendered inside the sticky annotation toolbar (e.g., QuickCommentsDialog) */
    toolbarSlot?: React.ReactNode;
    /** Optional trigger called when user clicks Quick Comment in the selection Bubble Menu */
    onOpenQuickComments?: () => void;
    /** When true, suppresses the floating selection Bubble Menu while a sibling overlay is open */
    suppressBubbleMenu?: boolean;
    /** When true, avoids showing redundant hover tooltip for the comment already focused in the open rail */
    suppressFocusedTooltip?: boolean;
    /** Desktop rail visibility probe used to suppress hover tooltips when the card is already visible */
    isCommentCardVisible?: (commentId: string) => boolean;
    /** Controlled cluster jump menu key managed by parent ActiveGradingOverlay */
    openClusterKey?: string | null;
    /** Controlled cluster jump menu toggle callback */
    onClusterMenuToggle?: (clusterKey: string | null, triggerEl: HTMLButtonElement | null) => void;
    /** Shared 1-based essay-order index map for gutter markers and hover tooltips */
    commentOrderById?: Record<string, number>;
    pendingQuickComment?: {
        taskNumber: 1 | 2;
        preset: QuickCommentPreset;
        from: number;
        to: number;
        selectedText: string;
        docRevision: number;
        anchorViewportTop?: number | null;
        nonce: number;
    } | null;
    /** Active immutable selection snapshot while QuickCommentsDialog is open (Contract 3) */
    quickCommentSelectionSnapshot?: QuickCommentSelectionSnapshot | null;
    /** Optional callback when a stale/invalid quick-comment snapshot is rejected */
    onQuickCommentRejected?: (reason: string) => void;
    pendingCorrection?: {
        taskNumber: 1 | 2;
        action: 'apply' | 'remove';
        from: number;
        to: number;
        correctionId?: string;
        correctionText?: string;
        nonce: number;
    } | null;
    pendingCommentMutation?: {
        taskNumber: 1 | 2;
        action: 'remove' | 'apply';
        commentId: string;
        color: string;
        from: number;
        to: number;
        nonce: number;
    } | null;
    pendingCommentDraft?: WritingPendingCommentDraft | null;
    pendingFocusRange?: {
        taskNumber: 1 | 2;
        from: number;
        to: number;
        nonce: number;
    } | null;
    commentPositions?: Array<{ commentId: string; color: string; top: number }>;
    comments?: GradingComment[];
    focusedCommentId?: string | null;
    focusedCorrectionId?: string | null;
    hoveredCommentId?: string | null;
    readOnly?: boolean;
    onSelectionStateChange?: (selection: EssaySelectionState) => void;
    editorRef?: React.Ref<EssayEditorHandle>;
}

export interface EssayEditorHandle {
    undo: () => void;
    redo: () => void;
    canUndo: () => boolean;
    canRedo: () => boolean;
    scrollToComment: (commentId: string) => void;
    focusCommentMark: (commentId: string) => void;
    getDoc: () => Editor['state']['doc'] | null;
    captureSelectionSnapshot: () => QuickCommentSelectionSnapshot | null;
    getDocRevision: () => number;
}

interface CorrectionSelectionRange {
    from: number;
    to: number;
}

export interface CorrectionMarkSelection {
    id: string;
    from: number;
    to: number;
    selectedText: string;
    correctionText: string;
    anchorViewportTop: number | null;
    anchorViewportLeft: number | null;
}

export interface EssaySelectionState {
    hasSelection: boolean;
    from: number | null;
    to: number | null;
    selectedText: string;
    containsComment: boolean;
    containsCorrection: boolean;
}

const EMPTY_SELECTION_STATE: EssaySelectionState = {
    hasSelection: false,
    from: null,
    to: null,
    selectedText: '',
    containsComment: false,
    containsCorrection: false,
};

interface CommentTooltipState extends OverlayPosition {
    commentId: string;
    placement: CommentTooltipPlacement;
    arrowOffset: number;
    markRect: TooltipRect;
}

interface GutterCluster {
    key: string;
    top: number;
    items: Array<{ commentId: string; color: string; orderIndex?: number }>;
}

const EssayEditor: React.FC<EssayEditorProps> = ({
    originalEssayText,
    initialContent,
    wordCount: _wordCount,
    activeTimeSeconds: _activeTimeSeconds,
    taskNumber,
    onAddComment,
    onGutterDotClick,
    onCommentMarkClick,
    onCommentMarkHover,
    viewMode,
    onContentChange,
    onCorrectionRequest,
    onCorrectionMarkClick,
    onCorrectionItemsChange,
    onMarksReconcile,
    toolbarSlot,
    onOpenQuickComments,
    suppressBubbleMenu = false,
    suppressFocusedTooltip = false,
    isCommentCardVisible,
    openClusterKey,
    onClusterMenuToggle,
    commentOrderById,
    pendingQuickComment = null,
    quickCommentSelectionSnapshot = null,
    onQuickCommentRejected,
    pendingCorrection = null,
    pendingCommentMutation = null,
    pendingCommentDraft = null,
    pendingFocusRange = null,
    commentPositions = [],
    comments = [],
    focusedCommentId = null,
    focusedCorrectionId = null,
    hoveredCommentId = null,
    readOnly = false,
    onSelectionStateChange,
    editorRef,
}) => {
    const [bubbleMenuPos, setBubbleMenuPos] = useState<OverlayPosition | null>(null);
    const [hoverTooltip, setHoverTooltip] = useState<CommentTooltipState | null>(null);
    const [clusterTolerancePx, setClusterTolerancePx] = useState(18);
    const [localOpenClusterKey, setLocalOpenClusterKey] = useState<string | null>(null);
    const [historyAvailability, setHistoryAvailability] = useState({ canUndo: false, canRedo: false });

    const editorContainerRef = useRef<HTMLDivElement>(null);
    const toolbarShellRef = useRef<HTMLDivElement>(null);
    const editorEditableRef = useRef<HTMLDivElement>(null);
    const bubbleMenuRef = useRef<HTMLDivElement>(null);
    const tooltipRef = useRef<HTMLDivElement>(null);
    const clusterTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
    const isMouseSelectingRef = useRef(false);
    const bubbleMenuFrameRef = useRef<number | null>(null);
    const tooltipHideTimerRef = useRef<number | null>(null);
    const lastQuickCommentNonceRef = useRef<number | null>(null);
    const lastCorrectionNonceRef = useRef<number | null>(null);
    const lastCommentMutationNonceRef = useRef<number | null>(null);
    const lastFocusRangeNonceRef = useRef<number | null>(null);
    const lastEmittedContentRef = useRef<Record<string, unknown> | null>(null);
    const docRevisionRef = useRef(0);
    const hydratedEditorRef = useRef<Editor | null>(null);
    const prevTaskNumberRef = useRef<1 | 2>(taskNumber);
    const onContentChangeRef = useRef(onContentChange);
    const onMarksReconcileRef = useRef(onMarksReconcile);
    const onQuickCommentRejectedRef = useRef(onQuickCommentRejected);
    const isCommentCardVisibleRef = useRef(isCommentCardVisible);
    const runUndoRef = useRef<() => void>(() => {});
    const runRedoRef = useRef<() => void>(() => {});
    const readOnlyRef = useRef(readOnly);

    const activeClusterKey = openClusterKey !== undefined ? openClusterKey : localOpenClusterKey;
    const setClusterMenuState = useCallback((nextKey: string | null, triggerEl: HTMLButtonElement | null) => {
        if (onClusterMenuToggle) {
            onClusterMenuToggle(nextKey, triggerEl);
        } else {
            setLocalOpenClusterKey(nextKey);
        }
    }, [onClusterMenuToggle]);

    useEffect(() => {
        onContentChangeRef.current = onContentChange;
        onMarksReconcileRef.current = onMarksReconcile;
        onQuickCommentRejectedRef.current = onQuickCommentRejected;
        isCommentCardVisibleRef.current = isCommentCardVisible;
        readOnlyRef.current = readOnly;
    }, [isCommentCardVisible, onContentChange, onMarksReconcile, onQuickCommentRejected, readOnly]);

    const historyKeymapExtension = useMemo(() => Extension.create({
        name: 'essayHistoryKeymap',
        priority: 1200,
        addKeyboardShortcuts() {
            return {
                'Mod-z': () => {
                    if (readOnlyRef.current) return false;
                    runUndoRef.current();
                    return true;
                },
                'Mod-Shift-z': () => {
                    if (readOnlyRef.current) return false;
                    runRedoRef.current();
                    return true;
                },
                'Mod-y': () => {
                    if (readOnlyRef.current) return false;
                    runRedoRef.current();
                    return true;
                },
            };
        },
    }), []);

    const commentsById = useMemo(() => {
        return new Map(comments.map((comment) => [comment.id, comment]));
    }, [comments]);

    const overlayPortalRoot = typeof document !== 'undefined' ? document.body : null;
    const canAnnotate = !readOnly && viewMode === 'marked';

    // ─── TipTap Editor Setup ─────────────────────────────────
    const editor = useEditor({
        extensions: [
            StarterKit.configure({
                heading: false,
                codeBlock: false,
                code: false,
                blockquote: false,
                horizontalRule: false,
                link: false,
            }),
            EditorialHighlight,
            TextStyle,
            Color,
            Placeholder.configure({
                placeholder: 'No essay submitted',
            }),
            CommentMark,
            CorrectionMark.configure({ readOnly }),
            PendingCommentPreview,
            QuickCommentSelectionPreview,
            MarksOnlyMode.configure({ enabled: true }),
            historyKeymapExtension,
        ],
        content: initialContent || convertTextToTipTapJson(originalEssayText),
        editorProps: {
            attributes: {
                class: 'essay-editor-content marks-only-mode',
                id: 'essay-editor-content',
                style: 'white-space: pre-wrap;',
            },
        },
        onTransaction: ({ transaction }) => {
            if (transaction.docChanged) {
                docRevisionRef.current += 1;
            }
        },
        onUpdate: ({ editor: ed }) => {
            const json = ed.getJSON() as Record<string, unknown>;
            lastEmittedContentRef.current = json;
            onContentChangeRef.current?.(json);
        },
        editable: !readOnly,
    }, [taskNumber, originalEssayText, readOnly]);

    const selectionState = editor ? getEssaySelectionState(editor) : EMPTY_SELECTION_STATE;
    const hasSelection = selectionState.hasSelection;
    const selectionContainsCorrection = hasSelection && selectionState.containsCorrection;
    const canAddComment = canAnnotate && hasSelection;
    const canApplyStrikethrough = canAnnotate && hasSelection && !selectionContainsCorrection;
    const canApplyCorrection = canAnnotate && hasSelection && !selectionContainsCorrection;
    const canUndo = !readOnly && (editor ? editor.can().undo() : historyAvailability.canUndo);
    const canRedo = !readOnly && (editor ? editor.can().redo() : historyAvailability.canRedo);

    useEffect(() => {
        if (!editor) {
            setHistoryAvailability({ canUndo: false, canRedo: false });
            return;
        }
        const syncHistory = () => {
            const nextCanUndo = editor.can().undo();
            const nextCanRedo = editor.can().redo();
            setHistoryAvailability((prev) => (
                prev.canUndo === nextCanUndo && prev.canRedo === nextCanRedo
                    ? prev
                    : { canUndo: nextCanUndo, canRedo: nextCanRedo }
            ));
        };
        syncHistory();
        editor.on('transaction', syncHistory);
        return () => {
            editor.off('transaction', syncHistory);
        };
    }, [editor]);

    const preventToolbarBlur = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
    }, []);

    useEffect(() => {
        editor?.setEditable(!readOnly);
    }, [editor, readOnly]);

    // Guard rehydration against the editor's own onContentChange echo so ProseMirror Undo stack stays intact!
    useEffect(() => {
        if (!editor) {
            return;
        }
        if (hydratedEditorRef.current !== editor) {
            hydratedEditorRef.current = editor;
            return;
        }
        if (initialContent && initialContent === lastEmittedContentRef.current) {
            return;
        }

        const nextContent = initialContent || convertTextToTipTapJson(originalEssayText);
        docRevisionRef.current += 1;
        editor.commands.setContent(nextContent, { emitUpdate: false });
    }, [editor, initialContent, originalEssayText]);

    const collectPresentMarkIds = useCallback((ed: Editor) => {
        const commentIds = new Set<string>();
        const correctionIds = new Set<string>();
        ed.state.doc.descendants((node) => {
            if (!node.isText) return true;
            for (const mark of node.marks) {
                if (mark.type.name === 'commentMark' && typeof mark.attrs?.commentId === 'string') {
                    commentIds.add(mark.attrs.commentId);
                }
                if (mark.type.name === 'correctionMark' && typeof mark.attrs?.correctionId === 'string') {
                    correctionIds.add(mark.attrs.correctionId);
                }
            }
            return false;
        });
        return { commentIds, correctionIds };
    }, []);

    const runUndo = useCallback(() => {
        if (!editor || readOnly) return;
        const { commentIds: previousCommentIds } = collectPresentMarkIds(editor);
        const ran = editor.chain().focus().undo().run();
        if (ran && onMarksReconcileRef.current) {
            const { commentIds: presentCommentIds, correctionIds: presentCorrectionIds } = collectPresentMarkIds(editor);
            onMarksReconcileRef.current({
                origin: 'undo',
                previousCommentIds,
                presentCommentIds,
                presentCorrectionIds,
                docJson: editor.getJSON() as Record<string, unknown>,
            });
        }
    }, [collectPresentMarkIds, editor, readOnly]);

    const runRedo = useCallback(() => {
        if (!editor || readOnly) return;
        const { commentIds: previousCommentIds } = collectPresentMarkIds(editor);
        const ran = editor.chain().focus().redo().run();
        if (ran && onMarksReconcileRef.current) {
            const { commentIds: presentCommentIds, correctionIds: presentCorrectionIds } = collectPresentMarkIds(editor);
            onMarksReconcileRef.current({
                origin: 'redo',
                previousCommentIds,
                presentCommentIds,
                presentCorrectionIds,
                docJson: editor.getJSON() as Record<string, unknown>,
            });
        }
    }, [collectPresentMarkIds, editor, readOnly]);

    useEffect(() => {
        runUndoRef.current = runUndo;
        runRedoRef.current = runRedo;
    }, [runRedo, runUndo]);

    // Scroll ONLY the left essay scroll container so the target comment sits cleanly in view!
    const scrollToComment = useCallback((commentId: string) => {
        const container = editorContainerRef.current;
        if (!container) return;
        const escapedId = escapeAttrValue(commentId);
        const markEl = container.querySelector(`[data-comment-id="${escapedId}"]`) as HTMLElement | null;
        if (!markEl) return;

        const containerRect = container.getBoundingClientRect();
        const markRect = markEl.getBoundingClientRect();
        const toolbarHeight = toolbarShellRef.current?.getBoundingClientRect().height ?? 52;
        const visibleTop = containerRect.top + toolbarHeight + 16;
        const visibleBottom = containerRect.bottom - 32;

        if (markRect.top < visibleTop || markRect.bottom > visibleBottom) {
            const desiredMarkTopInContainer = Math.max(toolbarHeight + 28, container.clientHeight * 0.28);
            const currentMarkTopInScroll = (markRect.top - containerRect.top) + container.scrollTop;
            const nextScrollTop = Math.max(0, currentMarkTopInScroll - desiredMarkTopInContainer);
            if (typeof container.scrollTo === 'function') {
                container.scrollTo({ top: nextScrollTop, behavior: 'smooth' });
            } else {
                container.scrollTop = nextScrollTop;
            }
        }

        // Brief visual focus pulse on all spans of the comment
        const allSpans = container.querySelectorAll(`[data-comment-id="${escapedId}"]`);
        allSpans.forEach((span) => {
            span.classList.remove('comment-pulse');
            void (span as HTMLElement).offsetWidth;
            span.classList.add('comment-pulse');
        });
    }, []);

    const focusCommentMark = useCallback((commentId: string) => {
        const container = editorContainerRef.current;
        if (!container) return;
        const escapedId = escapeAttrValue(commentId);
        const markEl = container.querySelector(`[data-comment-id="${escapedId}"]`) as HTMLElement | null;
        if (markEl) {
            if (!markEl.hasAttribute('tabindex')) {
                markEl.setAttribute('tabindex', '-1');
            }
            markEl.focus({ preventScroll: true });
            return;
        }
        const gutterBtn = container.querySelector(`[data-gutter-comment-id="${escapedId}"]`) as HTMLElement | null;
        gutterBtn?.focus({ preventScroll: true });
    }, []);

    const captureSelectionSnapshot = useCallback((): QuickCommentSelectionSnapshot | null => {
        if (!editor || readOnly || viewMode !== 'marked') {
            return null;
        }
        const { from, to, empty } = editor.state.selection;
        if (empty || from >= to || from < 0 || to > editor.state.doc.content.size) {
            return null;
        }
        const selectedText = editor.state.doc.textBetween(from, to, ' ');
        if (!selectedText) {
            return null;
        }

        let rect: { top: number; bottom: number; left: number; right: number };
        try {
            const startCoords = editor.view.coordsAtPos(from);
            const endCoords = editor.view.coordsAtPos(to);
            rect = {
                top: Math.min(startCoords.top, endCoords.top),
                bottom: Math.max(startCoords.bottom, endCoords.bottom),
                left: Math.min(startCoords.left, endCoords.left),
                right: Math.max(startCoords.right, endCoords.right),
            };
        } catch {
            const fallback = editorEditableRef.current?.getBoundingClientRect();
            rect = fallback
                ? { top: fallback.top, bottom: fallback.top + 24, left: fallback.left, right: fallback.left + 120 }
                : { top: 96, bottom: 120, left: 120, right: 240 };
        }

        return {
            taskNumber,
            from,
            to,
            selectedText,
            docRevision: docRevisionRef.current,
            rect,
        };
    }, [editor, readOnly, taskNumber, viewMode]);

    useImperativeHandle(editorRef, () => ({
        undo: runUndo,
        redo: runRedo,
        canUndo: () => editor?.can().undo() ?? false,
        canRedo: () => editor?.can().redo() ?? false,
        scrollToComment,
        focusCommentMark,
        getDoc: () => editor?.state.doc ?? null,
        captureSelectionSnapshot,
        getDocRevision: () => docRevisionRef.current,
    }), [captureSelectionSnapshot, editor, focusCommentMark, runRedo, runUndo, scrollToComment]);

    useEffect(() => {
        if (prevTaskNumberRef.current !== taskNumber) {
            prevTaskNumberRef.current = taskNumber;
            docRevisionRef.current += 1;
        }
        setBubbleMenuPos(null);
        setHoverTooltip(null);
        setLocalOpenClusterKey(null);
        lastQuickCommentNonceRef.current = null;
        lastCorrectionNonceRef.current = null;
        lastCommentMutationNonceRef.current = null;
    }, [taskNumber]);

    useEffect(() => {
        if (suppressBubbleMenu) {
            setBubbleMenuPos(null);
        }
    }, [suppressBubbleMenu]);

    // Derive gutter cluster vertical tolerance from computed ProseMirror line-height
    useEffect(() => {
        if (viewMode !== 'marked') return;
        const proseMirror = editorEditableRef.current?.querySelector('.ProseMirror') as HTMLElement | null;
        if (!proseMirror || typeof window === 'undefined') return;
        const computed = window.getComputedStyle(proseMirror);
        const parsedLineHeight = Number.parseFloat(computed.lineHeight);
        const parsedFontSize = Number.parseFloat(computed.fontSize);
        const effectiveLineHeight = Number.isFinite(parsedLineHeight) && parsedLineHeight > 0
            ? parsedLineHeight
            : (Number.isFinite(parsedFontSize) && parsedFontSize > 0 ? parsedFontSize * 1.86 : 31);
        setClusterTolerancePx(Math.max(12, Math.round(effectiveLineHeight * 0.55)));
    }, [editor, taskNumber, viewMode]);

    const handleAddComment = useCallback(() => {
        if (!editor || !canAddComment) return;
        const { from, to } = editor.state.selection;
        const anchorViewportTop = getSelectionAnchorViewportTop(editor);
        const commentId = `comment-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        onAddComment(selectionState.selectedText, from, to, commentId, anchorViewportTop);
    }, [canAddComment, editor, onAddComment, selectionState.selectedText]);

    const handleAddCommentRef = useRef(handleAddComment);
    useEffect(() => {
        handleAddCommentRef.current = handleAddComment;
    }, [handleAddComment]);

    // ─── Keyboard Shortcuts (Ctrl/Cmd+Shift+M) ──────────────
    useEffect(() => {
        if (!editor || readOnly) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            const anchorNode = document.getSelection()?.anchorNode;
            const editorEditable = editorEditableRef.current;
            if (!anchorNode || !editorEditable || !editorEditable.contains(anchorNode)) {
                return;
            }
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
                e.preventDefault();
                handleAddCommentRef.current();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [editor, readOnly]);

    // ─── Track selection for bubble menu positioning ─────────
    const clearScheduledBubbleMenu = useCallback(() => {
        if (bubbleMenuFrameRef.current !== null) {
            cancelAnimationFrame(bubbleMenuFrameRef.current);
            bubbleMenuFrameRef.current = null;
        }
    }, []);

    const updateBubbleMenu = useCallback(() => {
        if (!editor) {
            return;
        }

        const { from, to, empty } = editor.state.selection;
        // Gate on editor.isFocused & !suppressBubbleMenu so window.resize never resurrects Bubble Menu behind overlays
        if (empty || viewMode !== 'marked' || readOnly || suppressBubbleMenu || isMouseSelectingRef.current || !editor.isFocused) {
            setBubbleMenuPos(null);
            return;
        }

        let startCoords;
        let endCoords;
        try {
            startCoords = editor.view.coordsAtPos(from);
            endCoords = editor.view.coordsAtPos(to);
        } catch {
            setBubbleMenuPos(null);
            return;
        }

        if (!startCoords || !endCoords) {
            setBubbleMenuPos(null);
            return;
        }

        const toolbarBottom = toolbarShellRef.current?.getBoundingClientRect().bottom ?? 58;
        const measuredWidth = bubbleMenuRef.current?.getBoundingClientRect().width || (onOpenQuickComments ? 156 : 118);
        setBubbleMenuPos(
            getBubbleMenuOverlayPosition(startCoords, endCoords, measuredWidth, Math.max(12, toolbarBottom + 6)),
        );
    }, [editor, onOpenQuickComments, readOnly, suppressBubbleMenu, viewMode]);

    const scheduleBubbleMenuUpdate = useCallback(() => {
        clearScheduledBubbleMenu();
        bubbleMenuFrameRef.current = window.requestAnimationFrame(() => {
            bubbleMenuFrameRef.current = null;
            updateBubbleMenu();
        });
    }, [clearScheduledBubbleMenu, updateBubbleMenu]);

    useEffect(() => {
        if (!editor || readOnly) return;

        const handleSelectionUpdate = () => {
            if (isMouseSelectingRef.current) {
                setBubbleMenuPos(null);
                return;
            }
            updateBubbleMenu();
        };

        const handleEditorMouseDown = (event: MouseEvent) => {
            if (event.button !== 0) return;
            const target = event.target as Node | null;
            const editorEditable = editorEditableRef.current;
            if (!target || !editorEditable || bubbleMenuRef.current?.contains(target) || !editorEditable.contains(target)) {
                return;
            }

            isMouseSelectingRef.current = true;
            clearScheduledBubbleMenu();
            setBubbleMenuPos(null);
        };

        const handleDocumentMouseUp = () => {
            if (!isMouseSelectingRef.current) return;
            isMouseSelectingRef.current = false;
            scheduleBubbleMenuUpdate();
        };

        const handleBlur = () => {
            isMouseSelectingRef.current = false;
            clearScheduledBubbleMenu();
            setBubbleMenuPos(null);
        };

        const handleContainerScroll = () => {
            setHoverTooltip(null);
            if (editor.state.selection.empty || !editor.isFocused) {
                setBubbleMenuPos(null);
                return;
            }
            scheduleBubbleMenuUpdate();
        };

        const handleWindowResize = () => {
            setHoverTooltip(null);
            if (editor.isFocused && !editor.state.selection.empty) {
                scheduleBubbleMenuUpdate();
            } else {
                setBubbleMenuPos(null);
            }
        };

        const container = editorContainerRef.current;
        const outerViewport = container?.closest('.teacher-workspace-viewport') as HTMLElement | null;

        editor.on('selectionUpdate', handleSelectionUpdate);
        editor.on('blur', handleBlur);
        document.addEventListener('mousedown', handleEditorMouseDown);
        document.addEventListener('mouseup', handleDocumentMouseUp);
        container?.addEventListener('scroll', handleContainerScroll, { passive: true });
        outerViewport?.addEventListener('scroll', handleContainerScroll, { passive: true });
        window.addEventListener('resize', handleWindowResize);

        return () => {
            clearScheduledBubbleMenu();
            editor.off('selectionUpdate', handleSelectionUpdate);
            editor.off('blur', handleBlur);
            document.removeEventListener('mousedown', handleEditorMouseDown);
            document.removeEventListener('mouseup', handleDocumentMouseUp);
            container?.removeEventListener('scroll', handleContainerScroll);
            outerViewport?.removeEventListener('scroll', handleContainerScroll);
            window.removeEventListener('resize', handleWindowResize);
        };
    }, [clearScheduledBubbleMenu, editor, readOnly, scheduleBubbleMenuUpdate, updateBubbleMenu]);

    // ─── Annotation Clicks (Comment vs Correction) ──────────
    useEffect(() => {
        if (!editor) return;
        const editorEditable = editorEditableRef.current;
        if (!editorEditable) return;

        const handleAnnotationClick = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;

            // 1. Replacement span click ALWAYS edits correction
            const correctionTriggerEl = target?.closest('[data-correction-edit-target="true"]') as HTMLElement | null;
            const correctionElFromTrigger = correctionTriggerEl?.closest('.correction-mark') as HTMLElement | null;
            if (correctionTriggerEl && correctionElFromTrigger && editorEditable.contains(correctionElFromTrigger) && onCorrectionMarkClick) {
                const correctionSelection = getCorrectionMarkSelection(editor.view, correctionElFromTrigger, correctionTriggerEl);
                if (!correctionSelection) return;
                event.preventDefault();
                event.stopPropagation();
                onCorrectionMarkClick(correctionSelection);
                return;
            }

            // 2. Comment mark click wins when overlapping a correction's original text
            const commentEl = target?.closest('[data-comment-id]') as HTMLElement | null;
            if (commentEl && editorEditable.contains(commentEl)) {
                const commentId = commentEl.getAttribute('data-comment-id');
                if (commentId) {
                    const rect = commentEl.getBoundingClientRect();
                    event.preventDefault();
                    event.stopPropagation();
                    onCommentMarkClick(commentId, Number.isFinite(rect.top) ? rect.top : null);
                    return;
                }
            }

            // 3. Clicking struck-through original text edits standalone correction (edit mode only)
            if (!readOnly && onCorrectionMarkClick) {
                const originalEl = target?.closest('.correction-mark-original') as HTMLElement | null;
                const correctionEl = originalEl?.closest('.correction-mark') as HTMLElement | null;
                if (originalEl && correctionEl && editorEditable.contains(correctionEl)) {
                    const correctionSelection = getCorrectionMarkSelection(editor.view, correctionEl, originalEl);
                    if (!correctionSelection) return;
                    event.preventDefault();
                    event.stopPropagation();
                    onCorrectionMarkClick(correctionSelection);
                }
            }
        };

        editorEditable.addEventListener('click', handleAnnotationClick);
        return () => editorEditable.removeEventListener('click', handleAnnotationClick);
    }, [editor, onCommentMarkClick, onCorrectionMarkClick, readOnly]);

    // ─── Apply focused/hovered annotation mark classes ──────
    useEffect(() => {
        if (!editorContainerRef.current) return;
        const container = editorContainerRef.current;

        const findCommentMarks = (commentId: string) =>
            Array.from(container.querySelectorAll(`[data-comment-id="${escapeAttrValue(commentId)}"]`));
        const findCorrectionMarks = (correctionId: string) => {
            const matchedElements = Array.from(
                container.querySelectorAll(`.correction-mark[data-correction-id="${escapeAttrValue(correctionId)}"]`),
            );
            if (editor) {
                container.querySelectorAll('.correction-mark:not([data-correction-id])').forEach((element) => {
                    const correctionSelection = getCorrectionMarkSelection(editor.view, element as HTMLElement);
                    if (correctionSelection?.id === correctionId) {
                        matchedElements.push(element);
                    }
                });
            }
            return Array.from(new Set(matchedElements));
        };

        container.querySelectorAll('.comment-focused').forEach((el) => el.classList.remove('comment-focused'));
        container.querySelectorAll('.comment-hovered').forEach((el) => el.classList.remove('comment-hovered'));
        container.querySelectorAll('.correction-focused').forEach((el) => el.classList.remove('correction-focused'));
        container.querySelectorAll('.correction-hovered').forEach((el) => el.classList.remove('correction-hovered'));

        if (focusedCommentId) {
            findCommentMarks(focusedCommentId).forEach((element) => element.classList.add('comment-focused'));
        }
        if (focusedCorrectionId) {
            findCorrectionMarks(focusedCorrectionId).forEach((element) => element.classList.add('correction-focused'));
        }
        if (hoveredCommentId && hoveredCommentId !== focusedCommentId) {
            findCommentMarks(hoveredCommentId).forEach((element) => element.classList.add('comment-hovered'));
        }
    }, [editor, focusedCommentId, focusedCorrectionId, hoveredCommentId]);

    // ─── Hover Tooltip with Measured Dimensions & Grace Delay ──
    const cancelTooltipHide = useCallback(() => {
        if (tooltipHideTimerRef.current !== null) {
            window.clearTimeout(tooltipHideTimerRef.current);
            tooltipHideTimerRef.current = null;
        }
    }, []);

    const scheduleTooltipHide = useCallback(() => {
        cancelTooltipHide();
        tooltipHideTimerRef.current = window.setTimeout(() => {
            tooltipHideTimerRef.current = null;
            setHoverTooltip(null);
            onCommentMarkHover?.(null);
        }, 140);
    }, [cancelTooltipHide, onCommentMarkHover]);

    useEffect(() => () => cancelTooltipHide(), [cancelTooltipHide]);

    useEffect(() => {
        const container = editorContainerRef.current;
        if (!container) return;

        const clearTooltipImmediately = () => {
            cancelTooltipHide();
            setHoverTooltip(null);
            onCommentMarkHover?.(null);
        };

        const handleMouseMove = (event: MouseEvent) => {
            if (viewMode !== 'marked') {
                clearTooltipImmediately();
                return;
            }

            const target = event.target as HTMLElement | null;
            const commentElement = target?.closest('[data-comment-id]') as HTMLElement | null;
            const commentId = commentElement?.getAttribute('data-comment-id');
            if (!commentElement || !commentId || !commentsById.has(commentId)) {
                scheduleTooltipHide();
                return;
            }

            cancelTooltipHide();
            onCommentMarkHover?.(commentId);

            // Suppress redundant hover popover if this comment is already focused or visible in Column 2
            if (
                (suppressFocusedTooltip && commentId === focusedCommentId)
                || isCommentCardVisibleRef.current?.(commentId)
            ) {
                setHoverTooltip(null);
                return;
            }

            const rect = commentElement.getBoundingClientRect();
            const markRect: TooltipRect = {
                top: rect.top,
                bottom: rect.bottom,
                left: rect.left,
                right: rect.right,
            };
            const toolbarBottom = toolbarShellRef.current?.getBoundingClientRect().bottom ?? 58;
            const nextPos = getCommentTooltipOverlayPosition(markRect, undefined, { minTop: toolbarBottom + 6 });

            setHoverTooltip((current) => {
                if (current && current.commentId === commentId && Math.abs(current.markRect.top - markRect.top) < 2) {
                    return current;
                }
                return {
                    commentId,
                    top: nextPos.top,
                    left: nextPos.left,
                    placement: nextPos.placement,
                    arrowOffset: nextPos.arrowOffset,
                    markRect,
                };
            });
        };

        container.addEventListener('mousemove', handleMouseMove);
        container.addEventListener('mouseleave', scheduleTooltipHide);
        return () => {
            container.removeEventListener('mousemove', handleMouseMove);
            container.removeEventListener('mouseleave', scheduleTooltipHide);
        };
    }, [
        cancelTooltipHide,
        commentsById,
        focusedCommentId,
        onCommentMarkHover,
        scheduleTooltipHide,
        suppressFocusedTooltip,
        viewMode,
    ]);

    // Dismiss any already-open redundant tooltip the instant its comment becomes focused in Column 2
    useEffect(() => {
        if (suppressFocusedTooltip && focusedCommentId && hoverTooltip?.commentId === focusedCommentId) {
            setHoverTooltip(null);
        }
    }, [focusedCommentId, hoverTooltip?.commentId, suppressFocusedTooltip]);

    // Refine tooltip coordinates using its REAL measured DOM height & width
    useLayoutEffect(() => {
        if (!hoverTooltip || !tooltipRef.current) return;
        const domRect = tooltipRef.current.getBoundingClientRect();
        if (domRect.width <= 0 || domRect.height <= 0) return;

        const toolbarBottom = toolbarShellRef.current?.getBoundingClientRect().bottom ?? 58;
        const refined = getCommentTooltipOverlayPosition(
            hoverTooltip.markRect,
            { width: domRect.width, height: domRect.height },
            { minTop: toolbarBottom + 6 },
        );

        if (
            Math.abs(refined.top - hoverTooltip.top) > 1
            || Math.abs(refined.left - hoverTooltip.left) > 1
            || refined.placement !== hoverTooltip.placement
            || Math.abs(refined.arrowOffset - hoverTooltip.arrowOffset) > 1
        ) {
            setHoverTooltip((current) => (current && current.commentId === hoverTooltip.commentId
                ? {
                    ...current,
                    top: refined.top,
                    left: refined.left,
                    placement: refined.placement,
                    arrowOffset: refined.arrowOffset,
                }
                : current));
        }
    }, [hoverTooltip]);

    useEffect(() => {
        if (!onSelectionStateChange) return;
        if (!editor || viewMode !== 'marked') {
            onSelectionStateChange(EMPTY_SELECTION_STATE);
            return;
        }

        const emitSelectionState = () => {
            onSelectionStateChange(getEssaySelectionState(editor));
        };

        emitSelectionState();
        editor.on('selectionUpdate', emitSelectionState);
        editor.on('blur', emitSelectionState);
        return () => {
            editor.off('selectionUpdate', emitSelectionState);
            editor.off('blur', emitSelectionState);
        };
    }, [editor, onSelectionStateChange, viewMode]);

    // Contract 3 — Five-invariant validation before inserting a quick comment preset
    useEffect(() => {
        if (!editor || readOnly || !pendingQuickComment) return;
        if (lastQuickCommentNonceRef.current === pendingQuickComment.nonce) return;

        lastQuickCommentNonceRef.current = pendingQuickComment.nonce;

        const doc = editor.state.doc;
        const taskMatches = pendingQuickComment.taskNumber === taskNumber;
        const revisionMatches = pendingQuickComment.docRevision === docRevisionRef.current;
        const boundsValid = (
            Number.isInteger(pendingQuickComment.from)
            && Number.isInteger(pendingQuickComment.to)
            && 0 <= pendingQuickComment.from
            && pendingQuickComment.from < pendingQuickComment.to
            && pendingQuickComment.to <= doc.content.size
        );
        const textMatches = boundsValid
            && doc.textBetween(pendingQuickComment.from, pendingQuickComment.to, ' ') === pendingQuickComment.selectedText;

        if (!taskMatches || !revisionMatches || !boundsValid || !textMatches) {
            const reason = 'Selection changed — highlight the text again to insert.';
            toast.warning(reason);
            onQuickCommentRejectedRef.current?.(reason);
            return;
        }

        const commentId = `comment-${Date.now()}-${Math.random().toString(36).slice(2)}`;

        onAddComment(
            pendingQuickComment.selectedText,
            pendingQuickComment.from,
            pendingQuickComment.to,
            commentId,
            pendingQuickComment.anchorViewportTop ?? getSelectionAnchorViewportTop(editor),
            pendingQuickComment.preset,
        );
    }, [editor, onAddComment, pendingQuickComment, readOnly, taskNumber]);

    // Contract 3 — Dedicated isolated quick-comment selection preview decoration
    useEffect(() => {
        if (!editor) return;
        if (
            readOnly
            || viewMode !== 'marked'
            || !quickCommentSelectionSnapshot
            || quickCommentSelectionSnapshot.taskNumber !== taskNumber
            || quickCommentSelectionSnapshot.docRevision !== docRevisionRef.current
        ) {
            setQuickCommentSelectionPreview(editor, null);
            return;
        }

        const docSize = editor.state.doc.content.size;
        const { from, to } = quickCommentSelectionSnapshot;
        if (Number.isInteger(from) && Number.isInteger(to) && 0 <= from && from < to && to <= docSize) {
            setQuickCommentSelectionPreview(editor, { from, to });
        } else {
            setQuickCommentSelectionPreview(editor, null);
        }
    }, [editor, quickCommentSelectionSnapshot, readOnly, taskNumber, viewMode]);

    // Single atomic ProseMirror transaction for applying/removing corrections (clean 1-step Undo!)
    useEffect(() => {
        if (!editor || readOnly || !pendingCorrection || pendingCorrection.taskNumber !== taskNumber) return;
        if (lastCorrectionNonceRef.current === pendingCorrection.nonce) return;

        lastCorrectionNonceRef.current = pendingCorrection.nonce;
        const normalizedRange = normalizeCorrectionSelectionRange(
            editor.state.doc,
            pendingCorrection.from,
            pendingCorrection.to,
        );

        const { schema } = editor.state;
        const correctionMarkType = schema.marks.correctionMark;
        if (!correctionMarkType) return;

        const tr = editor.state.tr;
        if (pendingCorrection.action === 'remove') {
            tr.removeMark(normalizedRange.from, normalizedRange.to, correctionMarkType);
            if (tr.steps.length > 0) {
                editor.view.dispatch(tr);
            }
            return;
        }

        tr.removeMark(normalizedRange.from, normalizedRange.to, correctionMarkType);
        ['highlight', 'strike', 'textStyle'].forEach((markName) => {
            const markType = schema.marks[markName];
            if (markType) {
                tr.removeMark(normalizedRange.from, normalizedRange.to, markType);
            }
        });

        const formattedText = normalizeCorrectionTextForBoundary(
            editor.state.doc,
            normalizedRange.to,
            pendingCorrection.correctionText || '',
        );
        tr.addMark(
            normalizedRange.from,
            normalizedRange.to,
            correctionMarkType.create({
                correctionId: pendingCorrection.correctionId || null,
                correctionText: formattedText,
            }),
        );
        if (tr.steps.length > 0) {
            editor.view.dispatch(tr);
        }
    }, [editor, pendingCorrection, readOnly, taskNumber]);

    useEffect(() => {
        if (!editor || readOnly || !pendingCommentMutation || pendingCommentMutation.taskNumber !== taskNumber) return;
        if (lastCommentMutationNonceRef.current === pendingCommentMutation.nonce) return;

        lastCommentMutationNonceRef.current = pendingCommentMutation.nonce;
        if (pendingCommentMutation.action === 'remove') {
            removeCommentMarkById(
                editor,
                pendingCommentMutation.from,
                pendingCommentMutation.to,
                pendingCommentMutation.commentId,
            );
            return;
        }

        applyCommentMark(editor, pendingCommentMutation.from, pendingCommentMutation.to, {
            commentId: pendingCommentMutation.commentId,
            color: pendingCommentMutation.color,
        });
    }, [editor, pendingCommentMutation, readOnly, taskNumber]);

    useEffect(() => {
        if (!editor) return;
        if (
            readOnly
            || viewMode !== 'marked'
            || !pendingCommentDraft
            || pendingCommentDraft.taskNumber !== taskNumber
        ) {
            setPendingCommentPreview(editor, null);
            return;
        }

        const from = Math.max(1, pendingCommentDraft.from);
        const maxPosition = editor.state.doc.content.size;
        const to = Math.min(maxPosition, pendingCommentDraft.to);
        if (from >= to) {
            setPendingCommentPreview(editor, null);
            return;
        }

        setPendingCommentPreview(editor, {
            commentId: pendingCommentDraft.commentId,
            from,
            to,
        });
    }, [editor, pendingCommentDraft, readOnly, taskNumber, viewMode]);

    useEffect(() => {
        if (!editor || !pendingFocusRange || pendingFocusRange.taskNumber !== taskNumber) return;
        if (lastFocusRangeNonceRef.current === pendingFocusRange.nonce) return;

        lastFocusRangeNonceRef.current = pendingFocusRange.nonce;
        const normalizedRange = normalizeCorrectionSelectionRange(
            editor.state.doc,
            pendingFocusRange.from,
            pendingFocusRange.to,
        );

        editor.chain()
            .focus()
            .setTextSelection(normalizedRange)
            .scrollIntoView()
            .run();
    }, [editor, pendingFocusRange, taskNumber]);

    const handleStrikethrough = useCallback(() => {
        if (!editor || !canApplyStrikethrough) return;
        editor.chain().focus().toggleStrike().run();
    }, [canApplyStrikethrough, editor]);

    const handleCorrection = useCallback(() => {
        if (!editor || !canApplyCorrection) return;
        const { from, to } = editor.state.selection;
        onCorrectionRequest?.(from, to, selectionState.selectedText);
    }, [canApplyCorrection, editor, onCorrectionRequest, selectionState.selectedText]);

    useEffect(() => {
        if (!editor) return;

        const emitCorrections = () => {
            const editorEditable = editorEditableRef.current;
            if (!editorEditable || viewMode !== 'marked') {
                onCorrectionItemsChange?.([]);
                return;
            }

            const now = Date.now();
            const nextCorrections = Array.from(editorEditable.querySelectorAll('.correction-mark'))
                .map((node) => {
                    const correctionNode = node as HTMLElement;
                    const selection = getCorrectionMarkSelection(editor.view, correctionNode);
                    if (!selection) return null;

                    if (!correctionNode.getAttribute('data-correction-id')) {
                        correctionNode.setAttribute('data-correction-id', selection.id);
                    }

                    return {
                        id: selection.id,
                        taskNumber,
                        anchorText: selection.selectedText,
                        correctionText: selection.correctionText,
                        from: selection.from,
                        to: selection.to,
                        createdAt: now,
                        updatedAt: now,
                    } satisfies GradingCorrection;
                })
                .filter((selection): selection is GradingCorrection => Boolean(selection));

            if (!onCorrectionItemsChange) return;

            const deduped = Array.from(
                new Map(nextCorrections.map((correction) => [correction.id, correction])).values(),
            );
            onCorrectionItemsChange(deduped);
        };

        const frame = window.requestAnimationFrame(emitCorrections);
        editor.on('update', emitCorrections);
        return () => {
            cancelAnimationFrame(frame);
            editor.off('update', emitCorrections);
        };
    }, [editor, onCorrectionItemsChange, taskNumber, viewMode]);

    // Cluster nearby gutter markers using dynamic line-height tolerance so same-line comments NEVER hide behind each other
    const gutterClusters = useMemo<GutterCluster[]>(() => {
        if (commentPositions.length === 0) return [];
        const sorted = [...commentPositions].sort((a, b) => {
            if (Math.abs(a.top - b.top) > 1) return a.top - b.top;
            const orderA = commentOrderById?.[a.commentId] ?? Number.MAX_SAFE_INTEGER;
            const orderB = commentOrderById?.[b.commentId] ?? Number.MAX_SAFE_INTEGER;
            return orderA - orderB;
        });
        const clusters: GutterCluster[] = [];

        for (const item of sorted) {
            const comment = commentsById.get(item.commentId);
            const category = comment ? (COMMENT_CATEGORIES[comment.categoryId] || COMMENT_CATEGORIES.uncategorized) : null;
            const resolvedColor = category?.color || item.color;
            const orderIndex = commentOrderById?.[item.commentId];

            const last = clusters[clusters.length - 1];
            if (last && Math.abs(item.top - last.top) <= clusterTolerancePx) {
                last.items.push({ commentId: item.commentId, color: resolvedColor, orderIndex });
            } else {
                clusters.push({
                    key: item.commentId,
                    top: item.top,
                    items: [{ commentId: item.commentId, color: resolvedColor, orderIndex }],
                });
            }
        }
        for (const cluster of clusters) {
            cluster.items.sort(
                (a, b) => (a.orderIndex ?? Number.MAX_SAFE_INTEGER) - (b.orderIndex ?? Number.MAX_SAFE_INTEGER),
            );
        }
        return clusters;
    }, [clusterTolerancePx, commentOrderById, commentPositions, commentsById]);

    const activeCluster = useMemo(
        () => (activeClusterKey ? gutterClusters.find((cluster) => cluster.key === activeClusterKey) ?? null : null),
        [activeClusterKey, gutterClusters],
    );

    const handleGutterClusterClick = useCallback((cluster: GutterCluster, buttonEl: HTMLButtonElement) => {
        const rect = buttonEl.getBoundingClientRect();
        const anchorViewportTop = Number.isFinite(rect.top) ? rect.top : null;

        if (cluster.items.length === 1) {
            setClusterMenuState(null, null);
            onGutterDotClick(cluster.items[0].commentId, anchorViewportTop);
            return;
        }

        if (activeClusterKey === cluster.key) {
            setClusterMenuState(null, null);
            return;
        }

        clusterTriggerRefs.current[cluster.key] = buttonEl;
        setClusterMenuState(cluster.key, buttonEl);
    }, [activeClusterKey, onGutterDotClick, setClusterMenuState]);

    if (!editor) return null;

    const hoveredCommentObj = hoverTooltip ? commentsById.get(hoverTooltip.commentId) : null;
    const hoveredCommentCategory = hoveredCommentObj
        ? (COMMENT_CATEGORIES[hoveredCommentObj.categoryId] || COMMENT_CATEGORIES.uncategorized)
        : null;

    const tooltipNode = hoverTooltip && hoveredCommentObj ? (
        <div
            ref={tooltipRef}
            className="essay-comment-tooltip"
            data-placement={hoverTooltip.placement}
            role="tooltip"
            onMouseEnter={cancelTooltipHide}
            onMouseLeave={scheduleTooltipHide}
            style={{
                top: hoverTooltip.top,
                left: hoverTooltip.left,
                ['--tooltip-arrow-offset' as string]: `${hoverTooltip.arrowOffset}px`,
            }}
        >
            <div className="essay-comment-tooltip-header">
                <span
                    className="essay-comment-tooltip-dot"
                    style={{ backgroundColor: hoveredCommentCategory?.color || '#d97706' }}
                    aria-hidden="true"
                />
                <span>
                    {commentOrderById?.[hoveredCommentObj.id] ? `#${commentOrderById[hoveredCommentObj.id]} · ` : ''}
                    {hoveredCommentObj.categoryLabel}
                </span>
            </div>
            <RichContent
                className="essay-comment-tooltip-body"
                content={hoveredCommentObj.text || ''}
            />
        </div>
    ) : null;

    const bubbleMenuNode = bubbleMenuPos && !readOnly ? (
        <div
            ref={bubbleMenuRef}
            className="essay-bubble-menu"
            role="toolbar"
            aria-label="Selection annotation tools"
            style={{
                top: bubbleMenuPos.top,
                left: bubbleMenuPos.left,
            }}
        >
            <button
                type="button"
                className="bubble-btn"
                onMouseDown={preventToolbarBlur}
                onClick={handleAddComment}
                disabled={!canAddComment}
                title="Add comment (Ctrl+Shift+M)"
                aria-label="Add comment"
            >
                <IconMessageCircle size={15} stroke={1.9} aria-hidden="true" />
            </button>
            {onOpenQuickComments && (
                <button
                    type="button"
                    className="bubble-btn"
                    onMouseDown={preventToolbarBlur}
                    onClick={onOpenQuickComments}
                    disabled={!canAddComment}
                    title="Quick comments"
                    aria-label="Quick comments"
                >
                    <IconBolt size={15} stroke={1.9} aria-hidden="true" />
                </button>
            )}
            <span className="bubble-sep" aria-hidden="true" />
            <button
                type="button"
                className="bubble-btn"
                onMouseDown={preventToolbarBlur}
                onClick={handleStrikethrough}
                disabled={!canApplyStrikethrough}
                title="Strikethrough"
                aria-label="Strikethrough"
            >
                <IconStrikethrough size={15} stroke={1.9} aria-hidden="true" />
            </button>
            <button
                type="button"
                className="bubble-btn"
                onMouseDown={preventToolbarBlur}
                onClick={handleCorrection}
                disabled={!canApplyCorrection}
                title="Inline correction"
                aria-label="Inline correction"
            >
                <IconPencil size={15} stroke={1.9} aria-hidden="true" />
            </button>
        </div>
    ) : null;

    return (
        <div className="essay-editor-wrapper" id="essay-editor-wrapper">
            {viewMode === 'original' ? (
                <div className="essay-original-view" id="essay-original-view">
                    <div className="essay-original-text">
                        {originalEssayText || (
                            <span className="essay-placeholder">No essay submitted</span>
                        )}
                    </div>
                </div>
            ) : (
                <div className="essay-editor-container" ref={editorContainerRef} id="essay-editor-container">
                    {!readOnly && (
                        <div className="essay-editor-toolbar-shell" ref={toolbarShellRef}>
                            <div className="essay-editor-toolbar" id="essay-editor-toolbar" role="toolbar" aria-label="Essay annotation toolbar">
                                <button
                                    className="essay-toolbar-btn essay-toolbar-btn-icon"
                                    onMouseDown={preventToolbarBlur}
                                    onClick={runUndo}
                                    disabled={!canUndo}
                                    type="button"
                                    title="Undo"
                                    aria-label="Undo"
                                >
                                    <IconArrowBackUp className="essay-toolbar-icon" size={16} stroke={1.8} aria-hidden="true" />
                                </button>
                                <button
                                    className="essay-toolbar-btn essay-toolbar-btn-icon"
                                    onMouseDown={preventToolbarBlur}
                                    onClick={runRedo}
                                    disabled={!canRedo}
                                    type="button"
                                    title="Redo"
                                    aria-label="Redo"
                                >
                                    <IconArrowForwardUp className="essay-toolbar-icon" size={16} stroke={1.8} aria-hidden="true" />
                                </button>
                                <div className="essay-toolbar-divider" aria-hidden="true" />
                                <button
                                    className="essay-toolbar-btn"
                                    onMouseDown={preventToolbarBlur}
                                    onClick={handleAddComment}
                                    disabled={!canAddComment}
                                    type="button"
                                    title="Add comment (Ctrl+Shift+M)"
                                    aria-label="Add comment"
                                >
                                    <IconMessageCircle className="essay-toolbar-icon" size={16} stroke={1.8} aria-hidden="true" />
                                    <span>Comment</span>
                                </button>
                                {toolbarSlot}
                                <button
                                    className="essay-toolbar-btn"
                                    onMouseDown={preventToolbarBlur}
                                    onClick={handleCorrection}
                                    disabled={!canApplyCorrection}
                                    type="button"
                                    title="Add inline correction"
                                    aria-label="Add correction"
                                >
                                    <IconPencil className="essay-toolbar-icon" size={16} stroke={1.8} aria-hidden="true" />
                                    <span>Correction</span>
                                </button>
                                <button
                                    className="essay-toolbar-btn essay-toolbar-btn-icon"
                                    onMouseDown={preventToolbarBlur}
                                    onClick={handleStrikethrough}
                                    disabled={!canApplyStrikethrough}
                                    type="button"
                                    title="Strikethrough"
                                    aria-label="Strikethrough"
                                >
                                    <IconStrikethrough className="essay-toolbar-icon" size={16} stroke={1.8} aria-hidden="true" />
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="essay-editor-body">
                        <div className="essay-editor-gutter" id="essay-editor-gutter" aria-label="Comment markers">
                            {gutterClusters.map((cluster) => {
                                const isCluster = cluster.items.length > 1;
                                const isFocusedCluster = cluster.items.some((i) => i.commentId === focusedCommentId);
                                const isHoveredCluster = cluster.items.some((i) => i.commentId === hoveredCommentId);
                                const isClusterMenuOpen = isCluster && activeClusterKey === cluster.key;
                                const primaryItem = cluster.items.find((i) => i.commentId === focusedCommentId) || cluster.items[0];
                                const orderNumbers = cluster.items
                                    .map((item) => item.orderIndex)
                                    .filter((num): num is number => typeof num === 'number')
                                    .sort((a, b) => a - b);
                                const label = isCluster
                                    ? (orderNumbers.length >= 2
                                        ? `${orderNumbers[0]}\u2013${orderNumbers[orderNumbers.length - 1]}`
                                        : `\u00d7${cluster.items.length}`)
                                    : (primaryItem.orderIndex ? `${primaryItem.orderIndex}` : '\u2022');
                                const exactNumbersLabel = orderNumbers.length > 0
                                    ? orderNumbers.map((num) => `#${num}`).join(', ')
                                    : '';
                                const ariaLabel = isCluster
                                    ? (exactNumbersLabel
                                        ? `Comments ${exactNumbersLabel} on this line`
                                        : `${cluster.items.length} comments on this line`)
                                    : (primaryItem.orderIndex ? `Comment #${primaryItem.orderIndex}` : 'Go to comment');

                                return (
                                    <button
                                        key={cluster.key}
                                        ref={(node) => {
                                            clusterTriggerRefs.current[cluster.key] = node;
                                        }}
                                        type="button"
                                        className={[
                                            'gutter-marker',
                                            isCluster ? 'is-cluster' : '',
                                            isFocusedCluster ? 'is-focused' : '',
                                            isHoveredCluster ? 'is-hovered' : '',
                                        ].filter(Boolean).join(' ')}
                                        style={{ top: cluster.top }}
                                        onClick={(event) => handleGutterClusterClick(cluster, event.currentTarget)}
                                        onMouseEnter={() => onCommentMarkHover?.(primaryItem.commentId)}
                                        onMouseLeave={() => onCommentMarkHover?.(null)}
                                        title={ariaLabel}
                                        aria-label={ariaLabel}
                                        aria-haspopup={isCluster ? 'menu' : undefined}
                                        aria-expanded={isCluster ? isClusterMenuOpen : undefined}
                                        data-gutter-comment-id={primaryItem.commentId}
                                        id={`gutter-dot-${primaryItem.commentId}`}
                                    >
                                        {label}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="essay-editor-editable" ref={editorEditableRef}>
                            <EditorContent editor={editor} />
                        </div>
                    </div>

                    {activeCluster && activeCluster.items.length > 1 && (
                        <TopLayerMenu
                            open
                            triggerEl={clusterTriggerRefs.current[activeCluster.key] ?? null}
                            role="menu"
                            ariaLabel="Comments on this line"
                            id={`gutter-cluster-menu-${activeCluster.key}`}
                            align="start"
                            onClose={(options) => {
                                const trigger = clusterTriggerRefs.current[activeCluster.key] ?? null;
                                setClusterMenuState(null, null);
                                if (options?.restoreFocus) {
                                    trigger?.focus({ preventScroll: true });
                                }
                            }}
                        >
                            {activeCluster.items.map((item) => {
                                const comment = commentsById.get(item.commentId);
                                const category = comment
                                    ? (COMMENT_CATEGORIES[comment.categoryId] || COMMENT_CATEGORIES.uncategorized)
                                    : null;
                                const catLabel = comment?.categoryLabel || category?.label || 'Comment';
                                const excerpt = comment?.anchorText?.trim() || '';
                                return (
                                    <button
                                        key={item.commentId}
                                        type="button"
                                        role="menuitem"
                                        className="wgp-top-layer-item"
                                        onClick={() => {
                                            const trigger = clusterTriggerRefs.current[activeCluster.key];
                                            const triggerTop = trigger?.getBoundingClientRect().top ?? null;
                                            setClusterMenuState(null, null);
                                            onGutterDotClick(item.commentId, Number.isFinite(triggerTop) ? triggerTop : null);
                                        }}
                                    >
                                        <span
                                            className="wgp-top-layer-swatch"
                                            style={{ backgroundColor: item.color }}
                                            aria-hidden="true"
                                        />
                                        <span className="wgp-cluster-menu-item-meta">
                                            {typeof item.orderIndex === 'number' ? `#${item.orderIndex} · ` : ''}
                                            {catLabel}
                                        </span>
                                        {excerpt && (
                                            <span className="wgp-cluster-menu-item-excerpt">
                                                &ldquo;{excerpt}&rdquo;
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </TopLayerMenu>
                    )}

                    {tooltipNode && (overlayPortalRoot ? createPortal(tooltipNode, overlayPortalRoot) : tooltipNode)}
                    {bubbleMenuNode && (overlayPortalRoot ? createPortal(bubbleMenuNode, overlayPortalRoot) : bubbleMenuNode)}
                </div>
            )}
        </div>
    );
};

// ═══════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════

function escapeAttrValue(value: string): string {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        return CSS.escape(value);
    }
    return value.replace(/["\\]/g, '\\$&');
}

function normalizeCorrectionSelectionRange(
    doc: Editor['state']['doc'],
    from: number,
    to: number,
): CorrectionSelectionRange {
    const safeFrom = Math.max(1, Math.min(from, doc.content.size));
    const safeTo = Math.max(safeFrom, Math.min(to, doc.content.size));
    const selectedText = doc.textBetween(safeFrom, safeTo);

    if (!selectedText) {
        return { from: safeFrom, to: safeTo };
    }

    const { leadingWhitespaceLength, trailingWhitespaceLength } = getCorrectionSelectionTrimLengths(selectedText);
    const normalizedFrom = safeFrom + leadingWhitespaceLength;
    const normalizedTo = safeTo - trailingWhitespaceLength;

    if (normalizedFrom >= normalizedTo) {
        return { from: safeFrom, to: safeTo };
    }

    return { from: normalizedFrom, to: normalizedTo };
}

function normalizeCorrectionTextForBoundary(
    doc: Editor['state']['doc'],
    to: number,
    correctionText: string,
) {
    const normalizedCorrectionText = correctionText.trim();
    if (!normalizedCorrectionText) return '';

    const nextCharacter = to < doc.content.size ? doc.textBetween(to, Math.min(to + 1, doc.content.size)) : '';
    if (!nextCharacter || /^\s/.test(nextCharacter)) {
        return normalizedCorrectionText;
    }

    return /[A-Za-z0-9]/.test(nextCharacter)
        ? `${normalizedCorrectionText} `
        : normalizedCorrectionText;
}

function getEssaySelectionState(editor: Editor): EssaySelectionState {
    const { from, to, empty } = editor.state.selection;
    if (empty) return EMPTY_SELECTION_STATE;

    return {
        hasSelection: true,
        from,
        to,
        selectedText: editor.state.doc.textBetween(from, to, ' '),
        containsComment: rangeHasAnyMark(editor, from, to, ['commentMark']),
        containsCorrection: rangeHasAnyMark(editor, from, to, ['correctionMark']),
    };
}

function getBubbleMenuOverlayPosition(
    startCoords: { top: number; bottom: number; left: number; right: number },
    endCoords: { top: number; bottom: number; left: number; right: number },
    menuWidth: number,
    minTop: number,
): OverlayPosition {
    const menuHeight = 42;
    const margin = 10;
    const selectionCenter = (startCoords.left + endCoords.right) / 2;
    const preferredTop = Math.min(startCoords.top, endCoords.top) - menuHeight - 10;
    const fallbackTop = Math.max(startCoords.bottom, endCoords.bottom) + 10;

    return clampOverlayToViewport(
        {
            top: preferredTop >= minTop ? preferredTop : fallbackTop,
            left: selectionCenter - menuWidth / 2,
        },
        { width: menuWidth, height: menuHeight },
        margin,
        minTop,
    );
}

function getSelectionAnchorViewportTop(editor: Editor) {
    const { from, to, empty } = editor.state.selection;
    if (empty) return null;

    try {
        const startCoords = editor.view.coordsAtPos(from);
        const endCoords = editor.view.coordsAtPos(to);
        const anchorViewportTop = Math.min(startCoords.top, endCoords.top);
        return Number.isFinite(anchorViewportTop) ? anchorViewportTop : null;
    } catch {
        return null;
    }
}

function rangeHasAnyMark(editor: Editor, from: number, to: number, markNames: string[]) {
    let found = false;
    editor.state.doc.nodesBetween(from, to, (node, pos) => {
        if (found || !node.isText) return !found;
        const segmentFrom = Math.max(from, pos);
        const segmentTo = Math.min(to, pos + node.nodeSize);
        if (segmentFrom >= segmentTo) return false;
        found = node.marks.some((mark) => markNames.includes(mark.type.name));
        return !found;
    });
    return found;
}

function removeCommentMarkById(editor: Editor, from: number, to: number, commentId: string) {
    const docSize = editor.state.doc.content.size;
    const safeFrom = Math.max(1, Math.min(from, docSize));
    const safeTo = Math.max(safeFrom, Math.min(to, docSize));
    const tr = editor.state.tr;

    // Scan entire doc if range shifted or mark split
    editor.state.doc.descendants((node, pos) => {
        if (!node.isText) return true;
        const matchingMarks = node.marks.filter(
            (mark) => mark.type.name === 'commentMark' && mark.attrs?.commentId === commentId,
        );
        if (matchingMarks.length === 0) return false;
        const nodeEnd = pos + node.nodeSize;
        matchingMarks.forEach((mark) => {
            tr.removeMark(pos, nodeEnd, mark);
        });
        return false;
    });

    if (tr.steps.length === 0 && safeFrom < safeTo) {
        const commentMarkType = editor.state.schema.marks.commentMark;
        if (commentMarkType) {
            tr.removeMark(safeFrom, safeTo, commentMarkType);
        }
    }

    if (tr.steps.length > 0) {
        editor.view.dispatch(tr);
    }
}

function applyCommentMark(
    editor: Editor,
    from: number,
    to: number,
    attrs: { commentId: string; color: string },
) {
    const commentMarkType = editor.state.schema.marks.commentMark;
    const docSize = editor.state.doc.content.size;
    const safeFrom = Math.max(1, Math.min(from, docSize));
    const safeTo = Math.max(safeFrom, Math.min(to, docSize));
    if (!commentMarkType || safeFrom >= safeTo) return;

    const tr = editor.state.tr.addMark(safeFrom, safeTo, commentMarkType.create(attrs));
    if (tr.steps.length > 0) {
        editor.view.dispatch(tr);
    }
}

function collectTextNodes(node: Node | null, out: Text[] = []): Text[] {
    if (!node) return out;
    if (node.nodeType === Node.TEXT_NODE) {
        if (node.textContent && node.textContent.length > 0) {
            out.push(node as Text);
        }
        return out;
    }
    for (const child of Array.from(node.childNodes)) {
        collectTextNodes(child, out);
    }
    return out;
}

function getCorrectionMarkSelection(
    editorView: Editor['view'],
    correctionElement: HTMLElement,
    anchorElement: HTMLElement = correctionElement,
): CorrectionMarkSelection | null {
    const originalContainer = correctionElement.querySelector('.correction-mark-original');
    const textNodes = collectTextNodes(originalContainer);
    if (textNodes.length === 0) return null;

    const firstNode = textNodes[0];
    const lastNode = textNodes[textNodes.length - 1];
    const selectedText = textNodes.map((n) => n.textContent || '').join('');
    if (!selectedText) return null;

    let from: number;
    let to: number;
    try {
        from = editorView.posAtDOM(firstNode, 0);
        to = editorView.posAtDOM(lastNode, (lastNode.textContent || '').length);
    } catch {
        return null;
    }
    if (to <= from) return null;

    const rect = anchorElement.getBoundingClientRect();

    return {
        id: correctionElement.getAttribute('data-correction-id') || `correction-${from}-${to}`,
        from,
        to,
        selectedText,
        correctionText: correctionElement.getAttribute('data-correction') || '',
        anchorViewportTop: Number.isFinite(rect.top) ? rect.top : null,
        anchorViewportLeft: Number.isFinite(rect.left) ? rect.left : null,
    };
}

export default EssayEditor;
