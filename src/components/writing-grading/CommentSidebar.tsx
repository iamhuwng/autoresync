import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import type { CommentCategoryId, GradingComment } from '../../types/ielts-writing.types';
import CommentCard from './CommentCard';
import CommentComposer from './CommentComposer';
import type { ActiveGradingOverlay } from './gradingOverlayTypes';
import {
    computeRailScrollAlignment,
    getVisibleRailLaneBounds,
    revealRailItemInViewport,
} from './annotationRailPosition';
import './CommentSidebar.css';

type FilterMode = 'all' | 'open' | 'resolved' | 'deleted';

interface CommentAnchorPosition {
    commentId: string;
    anchorTop: number;
    anchorRight: number;
    anchorCenterY: number;
    anchorViewportTop: number;
}

export interface PendingCommentDraft {
    commentId: string;
    taskNumber: 1 | 2;
    anchorText: string;
    from: number;
    to: number;
    anchorViewportTop?: number | null;
    categoryId: CommentCategoryId;
    html: string;
}

type CommentRailItem =
    | {
        kind: 'comment';
        key: string;
        sortPosition: number;
        comment: GradingComment;
    }
    | {
        kind: 'pending';
        key: string;
        sortPosition: number;
        draft: PendingCommentDraft;
    };

export interface CommentSidebarProps {
    comments: GradingComment[];
    /** Deterministic essay-order 1-based index map shared with EssayEditor gutter markers */
    commentOrderById?: Record<string, number>;
    taskNumber: 1 | 2;
    focusedCommentId: string | null;
    focusedCommentAnchorViewportTop?: number | null;
    focusedCommentRequestKey?: number;
    /** Identifies whether the current focus originated from essay/gutter or the rail */
    focusOrigin?: 'essay' | 'rail';
    hoveredCommentId: string | null;
    anchorPositions: CommentAnchorPosition[];
    editorScrollTop: number;
    pendingCommentDraft?: PendingCommentDraft | null;
    activeOverlay?: ActiveGradingOverlay;
    onOpenOverlay?: (overlay: ActiveGradingOverlay, triggerEl: HTMLElement | null) => void;
    onCloseOverlay?: (options?: { restoreFocus?: boolean }) => void;
    registerComposerEscapeHandler?: (handler: (() => boolean) | null) => void;
    onFocusComment: (commentId: string | null, options?: { scrollEssay?: boolean }) => void;
    onHoverComment: (commentId: string | null) => void;
    onEditComment: (commentId: string, newText: string) => void;
    onResolveComment: (commentId: string) => void;
    onReopenComment: (commentId: string) => void;
    onDeleteComment: (commentId: string) => void;
    onRecoverComment: (commentId: string) => void;
    onCategoryChange: (commentId: string, categoryId: CommentCategoryId) => void;
    onSaveAsPreset?: (comment: GradingComment) => void;
    onSavePendingComment?: (html: string, categoryId: CommentCategoryId) => void;
    onPendingCommentChange?: (html: string) => void;
    onPendingCommentCategoryChange?: (categoryId: CommentCategoryId) => void;
    onCancelPendingComment?: () => void;
    readOnly?: boolean;
}

function escapeAttrValue(value: string): string {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        return CSS.escape(value);
    }
    return value.replace(/["\\]/g, '\\$&');
}

export default function CommentSidebar({
    comments,
    commentOrderById,
    taskNumber,
    focusedCommentId,
    focusedCommentAnchorViewportTop = null,
    focusedCommentRequestKey = 0,
    focusOrigin = 'essay',
    hoveredCommentId,
    anchorPositions,
    editorScrollTop: _editorScrollTop,
    pendingCommentDraft = null,
    activeOverlay,
    onOpenOverlay,
    onCloseOverlay,
    registerComposerEscapeHandler,
    onFocusComment,
    onHoverComment,
    onEditComment,
    onResolveComment,
    onReopenComment,
    onDeleteComment,
    onRecoverComment,
    onCategoryChange,
    onSaveAsPreset,
    onSavePendingComment,
    onPendingCommentChange,
    onPendingCommentCategoryChange,
    onCancelPendingComment,
    readOnly = false,
}: CommentSidebarProps) {
    const [filter, setFilter] = useState<FilterMode>('open');
    const [railTopSpacer, setRailTopSpacer] = useState(0);
    const [canScrollUp, setCanScrollUp] = useState(false);
    const [canScrollDown, setCanScrollDown] = useState(false);
    const [localFocusOrigin, setLocalFocusOrigin] = useState<'essay' | 'rail'>('essay');

    const sidebarRef = useRef<HTMLDivElement>(null);
    const commentsViewportRef = useRef<HTMLDivElement>(null);
    const commentsRailRef = useRef<HTMLDivElement>(null);
    const commentHeaderRefs = useRef<Record<string, HTMLDivElement | null>>({});
    const commentCardRefs = useRef<Record<string, HTMLElement | null>>({});
    const pendingComposerContainerRef = useRef<HTMLDivElement>(null);
    const pendingComposerHeaderRef = useRef<HTMLDivElement>(null);
    const railTopSpacerRef = useRef(0);
    const lastAlignedSignatureRef = useRef<string | null>(null);
    const anchorPositionsRef = useRef(anchorPositions);
    const suppressAnchorAlignIdRef = useRef<string | null>(null);

    const effectiveFocusOrigin = focusOrigin === 'rail' || localFocusOrigin === 'rail' ? 'rail' : 'essay';

    useEffect(() => {
        anchorPositionsRef.current = anchorPositions;
    }, [anchorPositions]);

    useEffect(() => {
        railTopSpacerRef.current = railTopSpacer;
    }, [railTopSpacer]);

    const prevFocusSignatureRef = useRef<string | null>(null);

    // Auto-switch filter when a pending composer opens.
    useEffect(() => {
        if (pendingCommentDraft && filter !== 'open' && filter !== 'all') {
            setFilter('open');
        }
    }, [filter, pendingCommentDraft]);

    // Auto-switch filter ONLY on a fresh focus request (essay click / gutter click / comment creation),
    // never fighting the user when they manually click a filter tab like Resolved or Deleted.
    useEffect(() => {
        if (!focusedCommentId) {
            prevFocusSignatureRef.current = null;
            return;
        }
        const signature = `${focusedCommentId}:${focusedCommentRequestKey}`;
        if (prevFocusSignatureRef.current === signature) {
            return;
        }
        prevFocusSignatureRef.current = signature;

        if (suppressAnchorAlignIdRef.current !== focusedCommentId) {
            setLocalFocusOrigin('essay');
        }

        const focusedComment = comments.find((comment) => comment.id === focusedCommentId);
        if (!focusedComment) {
            return;
        }

        if (focusedComment.status === 'active' && filter !== 'open' && filter !== 'all') {
            setFilter('open');
        }
        if (focusedComment.status === 'resolved' && filter !== 'resolved' && filter !== 'all') {
            setFilter('resolved');
        }
        if (focusedComment.status === 'deleted' && filter !== 'deleted') {
            setFilter('deleted');
        }
    }, [comments, filter, focusedCommentId, focusedCommentRequestKey]);

    const handleSelectFilter = useCallback((nextFilter: FilterMode) => {
        setFilter(nextFilter);
        if (focusedCommentId) {
            const focused = comments.find((c) => c.id === focusedCommentId);
            const stillVisible = focused && (
                (nextFilter === 'open' && focused.status === 'active')
                || (nextFilter === 'resolved' && focused.status === 'resolved')
                || (nextFilter === 'deleted' && focused.status === 'deleted')
                || (nextFilter === 'all' && focused.status !== 'deleted')
            );
            if (!stillVisible) {
                onFocusComment(null);
            }
        }
    }, [comments, focusedCommentId, onFocusComment]);

    // Compute default essay-order numbers if parent didn't pass them.
    const resolvedOrderById = useMemo(() => {
        if (commentOrderById) {
            return commentOrderById;
        }
        const sorted = comments
            .filter((comment) => comment.status !== 'deleted')
            .sort((a, b) => (a.from !== b.from ? a.from - b.from : a.to - b.to));
        const map: Record<string, number> = {};
        sorted.forEach((comment, idx) => {
            map[comment.id] = idx + 1;
        });
        return map;
    }, [commentOrderById, comments]);

    const filteredComments = useMemo(() => {
        let nextComments: GradingComment[];
        switch (filter) {
            case 'resolved':
                nextComments = comments.filter((comment) => comment.status === 'resolved');
                break;
            case 'deleted':
                nextComments = comments.filter((comment) => comment.status === 'deleted');
                break;
            case 'all':
                nextComments = comments.filter((comment) => comment.status !== 'deleted');
                break;
            case 'open':
            default:
                nextComments = comments.filter((comment) => comment.status === 'active');
                break;
        }

        return [...nextComments].sort((left, right) => {
            if (left.from !== right.from) {
                return left.from - right.from;
            }
            return left.to - right.to;
        });
    }, [comments, filter]);

    const railItems = useMemo<CommentRailItem[]>(() => {
        const nextItems: CommentRailItem[] = filteredComments.map((comment) => ({
            kind: 'comment',
            key: comment.id,
            sortPosition: comment.from,
            comment,
        }));

        if (pendingCommentDraft && !readOnly) {
            nextItems.push({
                kind: 'pending',
                key: `pending-${pendingCommentDraft.commentId}`,
                sortPosition: pendingCommentDraft.from,
                draft: pendingCommentDraft,
            });
        }

        return nextItems.sort((left, right) => {
            if (left.sortPosition !== right.sortPosition) {
                return left.sortPosition - right.sortPosition;
            }
            if (left.kind === right.kind) {
                return 0;
            }
            return left.kind === 'comment' ? -1 : 1;
        });
    }, [filteredComments, pendingCommentDraft, readOnly]);

    const counts = useMemo(() => ({
        all: comments.filter((comment) => comment.status !== 'deleted').length,
        open: comments.filter((comment) => comment.status === 'active').length,
        resolved: comments.filter((comment) => comment.status === 'resolved').length,
        deleted: comments.filter((comment) => comment.status === 'deleted').length,
    }), [comments]);

    // Stepper index among visible filtered comments
    const focusedIndex = useMemo(() => {
        if (!focusedCommentId) return -1;
        return filteredComments.findIndex((comment) => comment.id === focusedCommentId);
    }, [filteredComments, focusedCommentId]);

    const rovingTabTargetId = focusedIndex >= 0
        ? filteredComments[focusedIndex]?.id ?? null
        : filteredComments[0]?.id ?? null;

    const handleStepComment = useCallback((delta: -1 | 1, options?: { focusDomCard?: boolean }) => {
        if (filteredComments.length === 0) return;
        let nextIdx: number;
        if (focusedIndex < 0) {
            nextIdx = delta > 0 ? 0 : filteredComments.length - 1;
        } else {
            nextIdx = (focusedIndex + delta + filteredComments.length) % filteredComments.length;
        }
        const target = filteredComments[nextIdx];
        if (target) {
            suppressAnchorAlignIdRef.current = target.id;
            setLocalFocusOrigin('rail');
            onFocusComment(target.id, { scrollEssay: true });
            if (options?.focusDomCard) {
                requestAnimationFrame(() => {
                    commentCardRefs.current[target.id]?.focus({ preventScroll: true });
                });
            }
        }
    }, [filteredComments, focusedIndex, onFocusComment]);

    const handleNavigateCard = useCallback((fromCommentId: string, direction: 'prev' | 'next') => {
        if (filteredComments.length === 0) return;
        const delta = direction === 'next' ? 1 : -1;
        const currentIdx = filteredComments.findIndex((comment) => comment.id === fromCommentId);
        const nextIdx = currentIdx >= 0
            ? (currentIdx + delta + filteredComments.length) % filteredComments.length
            : (delta > 0 ? 0 : filteredComments.length - 1);
        const target = filteredComments[nextIdx];
        if (target) {
            suppressAnchorAlignIdRef.current = target.id;
            setLocalFocusOrigin('rail');
            onFocusComment(target.id, { scrollEssay: true });
            requestAnimationFrame(() => {
                commentCardRefs.current[target.id]?.focus({ preventScroll: true });
            });
        }
    }, [filteredComments, onFocusComment]);

    // Alt+ArrowUp / Alt+ArrowDown keyboard navigation across comments
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (!event.altKey || filteredComments.length === 0) return;
            if (event.key === 'ArrowDown') {
                event.preventDefault();
                handleStepComment(1);
            } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                handleStepComment(-1);
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [filteredComments.length, handleStepComment]);

    // Conditional scroll fade masks (`data-can-scroll-up` / `data-can-scroll-down`)
    const updateScrollMasks = useCallback(() => {
        const viewport = commentsViewportRef.current;
        if (!viewport) {
            setCanScrollUp(false);
            setCanScrollDown(false);
            return;
        }
        const nextCanScrollUp = viewport.scrollTop > 4;
        const nextCanScrollDown = viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 4;
        setCanScrollUp(nextCanScrollUp);
        setCanScrollDown(nextCanScrollDown);
    }, []);

    useEffect(() => {
        const viewport = commentsViewportRef.current;
        if (!viewport) return;

        updateScrollMasks();
        const raf = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(updateScrollMasks)
            : null;

        viewport.addEventListener('scroll', updateScrollMasks, { passive: true });
        let ro: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(updateScrollMasks);
            ro.observe(viewport);
            if (commentsRailRef.current) {
                ro.observe(commentsRailRef.current);
            }
        }

        return () => {
            if (raf !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(raf);
            }
            viewport.removeEventListener('scroll', updateScrollMasks);
            ro?.disconnect();
        };
    }, [focusedCommentId, railItems.length, railTopSpacer, updateScrollMasks]);

    // Determine explicit alignment request WITHOUT depending on continuously changing anchorPositions
    // so hovering or scrolling the essay NEVER causes scroll drift in the rail.
    const alignmentRequest = useMemo(() => {
        if (pendingCommentDraft && !readOnly && !focusedCommentId) {
            return {
                kind: 'pending' as const,
                id: pendingCommentDraft.commentId,
                explicitAnchorViewportTop: pendingCommentDraft.anchorViewportTop ?? null,
                signature: `pending:${pendingCommentDraft.commentId}`,
            };
        }
        if (focusedCommentId) {
            return {
                kind: 'comment' as const,
                id: focusedCommentId,
                explicitAnchorViewportTop: focusedCommentAnchorViewportTop,
                signature: `comment:${focusedCommentId}:${focusedCommentRequestKey}`,
            };
        }
        return null;
    }, [
        focusedCommentAnchorViewportTop,
        focusedCommentId,
        focusedCommentRequestKey,
        pendingCommentDraft?.commentId,
        pendingCommentDraft?.anchorViewportTop,
        readOnly,
    ]);

    useLayoutEffect(() => {
        if (!alignmentRequest) {
            lastAlignedSignatureRef.current = null;
            if (railTopSpacerRef.current !== 0) {
                setRailTopSpacer(0);
            }
            return;
        }

        const viewportElement = commentsViewportRef.current;
        const escapedId = escapeAttrValue(alignmentRequest.id);
        const selectedRailHeaderElement = alignmentRequest.kind === 'pending'
            ? pendingComposerHeaderRef.current
            : commentHeaderRefs.current[alignmentRequest.id] ?? null;
        const selectedRailElement = alignmentRequest.kind === 'pending'
            ? pendingComposerContainerRef.current
            : sidebarRef.current?.querySelector(`[data-comment-id="${escapedId}"]`) as HTMLElement | null;

        if (!selectedRailElement || !viewportElement) {
            return;
        }

        if (alignmentRequest.kind === 'pending') {
            const viewportStyles = window.getComputedStyle(viewportElement);
            const viewportPaddingTop = Number.parseFloat(viewportStyles.paddingTop || '0') || 0;
            const viewportPaddingBottom = Number.parseFloat(viewportStyles.paddingBottom || '0') || 0;
            const { height } = getVisibleRailLaneBounds({
                viewportElement,
                paddingTop: viewportPaddingTop,
                paddingBottom: viewportPaddingBottom,
            });
            if (height > 0) {
                selectedRailElement.style.maxHeight = `${Math.round(height)}px`;
            } else {
                selectedRailElement.style.removeProperty('max-height');
            }
        } else if (pendingComposerContainerRef.current) {
            pendingComposerContainerRef.current.style.removeProperty('max-height');
        }

        // Only re-align once per explicit focus/pending request so the user's manual scroll
        // inside the rail is never fought or snapped back.
        if (lastAlignedSignatureRef.current === alignmentRequest.signature) {
            return;
        }
        lastAlignedSignatureRef.current = alignmentRequest.signature;

        const viewportStyles = window.getComputedStyle(viewportElement);
        const viewportPaddingTop = Math.max(20, Number.parseFloat(viewportStyles.paddingTop || '0') || 0);
        const viewportPaddingBottom = Math.max(28, Number.parseFloat(viewportStyles.paddingBottom || '0') || 0);

        // When focus originated inside the comment rail (card click or stepper),
        // avoid jumping the card out from under the user's cursor; reveal full expanded card (footer included).
        if (alignmentRequest.kind === 'comment' && suppressAnchorAlignIdRef.current === alignmentRequest.id) {
            suppressAnchorAlignIdRef.current = null;
            revealRailItemInViewport({
                viewportElement,
                itemElement: selectedRailElement,
                paddingTop: viewportPaddingTop,
                paddingBottom: viewportPaddingBottom,
            });
            updateScrollMasks();
            return;
        }
        suppressAnchorAlignIdRef.current = null;

        const anchorTop = alignmentRequest.explicitAnchorViewportTop
            ?? anchorPositionsRef.current.find((p) => p.commentId === alignmentRequest.id)?.anchorViewportTop
            ?? null;

        if (selectedRailHeaderElement && anchorTop !== null) {
            const { scrollTop, topSpacer } = computeRailScrollAlignment({
                viewportElement,
                headerElement: selectedRailHeaderElement,
                fitElement: selectedRailElement,
                anchorViewportTop: anchorTop,
                paddingTop: viewportPaddingTop,
                paddingBottom: viewportPaddingBottom,
                currentTopSpacer: railTopSpacerRef.current,
            });

            if (topSpacer !== railTopSpacerRef.current) {
                setRailTopSpacer(topSpacer);
            }
            if (typeof viewportElement.scrollTo === 'function') {
                viewportElement.scrollTo({ top: scrollTop, behavior: 'smooth' });
            } else {
                viewportElement.scrollTop = scrollTop;
            }
            updateScrollMasks();
            return;
        }

        if (railTopSpacerRef.current !== 0) {
            setRailTopSpacer(0);
        }
        revealRailItemInViewport({
            viewportElement,
            itemElement: selectedRailElement,
            paddingTop: viewportPaddingTop,
            paddingBottom: viewportPaddingBottom,
        });
        updateScrollMasks();
    }, [alignmentRequest, railItems, updateScrollMasks]);

    // Clear positive spacer gracefully when the user scrolls the rail back to the top manually
    const handleViewportWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
        if (event.deltaY < 0 && railTopSpacerRef.current > 0 && (commentsViewportRef.current?.scrollTop ?? 0) <= 2) {
            setRailTopSpacer(0);
        }
    }, []);

    const handleSidebarClick = useCallback((event: React.MouseEvent) => {
        const target = event.target as HTMLElement;
        if (
            target.classList.contains('comment-sidebar-cards')
            || target.classList.contains('comment-sidebar')
            || target.classList.contains('comment-sidebar-rail-viewport')
            || target.classList.contains('comment-sidebar-top-spacer')
        ) {
            onFocusComment(null);
        }
    }, [onFocusComment]);

    const handleCardFocus = useCallback((commentId: string) => {
        suppressAnchorAlignIdRef.current = commentId;
        setLocalFocusOrigin('rail');
        onFocusComment(commentId, { scrollEssay: true });
    }, [onFocusComment]);

    return (
        <div ref={sidebarRef} className="comment-sidebar" onClick={handleSidebarClick} id="comment-sidebar">
            <div className="comment-sidebar-header-bar">
                <div className="comment-sidebar-filters" id="comment-sidebar-filters" role="group" aria-label="Filter comments">
                    <button
                        className={`filter-pill ${filter === 'open' ? 'active' : ''}`}
                        aria-pressed={filter === 'open'}
                        onClick={() => handleSelectFilter('open')}
                        id="filter-open"
                        type="button"
                    >
                        Open ({counts.open})
                    </button>
                    <button
                        className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
                        aria-pressed={filter === 'all'}
                        onClick={() => handleSelectFilter('all')}
                        id="filter-all"
                        type="button"
                    >
                        All ({counts.all})
                    </button>
                    <button
                        className={`filter-pill ${filter === 'resolved' ? 'active' : ''}`}
                        aria-pressed={filter === 'resolved'}
                        onClick={() => handleSelectFilter('resolved')}
                        id="filter-resolved"
                        type="button"
                    >
                        Resolved ({counts.resolved})
                    </button>
                    {counts.deleted > 0 || filter === 'deleted' ? (
                        <button
                            className={`filter-pill ${filter === 'deleted' ? 'active' : ''}`}
                            aria-pressed={filter === 'deleted'}
                            onClick={() => handleSelectFilter('deleted')}
                            id="filter-deleted"
                            type="button"
                        >
                            Deleted ({counts.deleted})
                        </button>
                    ) : null}
                </div>

                {filteredComments.length > 1 && (
                    <div
                        className="comment-sidebar-stepper"
                        aria-label="Navigate comments"
                        title="Step through comments (Alt+↑/↓)"
                    >
                        <button
                            type="button"
                            className="comment-stepper-btn"
                            onClick={() => handleStepComment(-1)}
                            title="Previous comment (Alt+↑)"
                            aria-label="Previous comment"
                        >
                            <IconChevronLeft size={14} stroke={2} aria-hidden="true" />
                        </button>
                        <span className="comment-stepper-count" title="Navigate comments (Alt+↑/↓)">
                            {focusedIndex >= 0
                                ? `${focusedIndex + 1} / ${filteredComments.length}`
                                : `\u2014 / ${filteredComments.length}`}
                        </span>
                        <button
                            type="button"
                            className="comment-stepper-btn"
                            onClick={() => handleStepComment(1)}
                            title="Next comment (Alt+↓)"
                            aria-label="Next comment"
                        >
                            <IconChevronRight size={14} stroke={2} aria-hidden="true" />
                        </button>
                    </div>
                )}
            </div>

            <div
                className="comment-sidebar-cards"
                data-can-scroll-up={canScrollUp ? 'true' : 'false'}
                data-can-scroll-down={canScrollDown ? 'true' : 'false'}
            >
                <div
                    ref={commentsViewportRef}
                    className="comment-sidebar-rail-viewport"
                    data-comments-viewport="true"
                    onWheel={handleViewportWheel}
                >
                    <div
                        ref={commentsRailRef}
                        className="comment-sidebar-rail"
                        data-comments-stack="true"
                        data-top-spacer={railTopSpacer}
                    >
                        {railTopSpacer > 0 && (
                            <div
                                className="comment-sidebar-top-spacer"
                                style={{ height: `${railTopSpacer}px` }}
                                aria-hidden="true"
                            />
                        )}

                        <div className="comment-sidebar-card-list">
                            {railItems.length === 0 ? (
                                <div className="comment-sidebar-empty">
                                    <p className="comment-sidebar-empty-title">
                                        {filter === 'open' && 'No open comments yet'}
                                        {filter === 'resolved' && 'No resolved comments'}
                                        {filter === 'deleted' && 'No deleted comments'}
                                        {filter === 'all' && 'No comments on this task'}
                                    </p>
                                    {!readOnly && (filter === 'open' || filter === 'all') && (
                                        <p className="comment-sidebar-empty-hint">
                                            Highlight any phrase in the essay and click <strong>Comment</strong> or press <kbd>Ctrl+Shift+M</kbd>.
                                        </p>
                                    )}
                                </div>
                            ) : (
                                railItems.map((item) => {
                                    if (item.kind === 'pending') {
                                        return (
                                            <div
                                                key={item.key}
                                                ref={pendingComposerContainerRef}
                                                className="comment-sidebar-card-row comment-sidebar-card-row-pending"
                                                data-rail-item-id={item.draft.commentId}
                                                data-rail-item-kind="pending"
                                                data-pending-comment-id={item.draft.commentId}
                                            >
                                                <div className="comment-sidebar-pending">
                                                    <div
                                                        ref={pendingComposerHeaderRef}
                                                        className="comment-sidebar-pending-label"
                                                        data-pending-comment-header-id={item.draft.commentId}
                                                    >
                                                        New comment
                                                    </div>
                                                    <CommentComposer
                                                        value={item.draft.html}
                                                        anchorText={item.draft.anchorText}
                                                        taskNumber={taskNumber}
                                                        categoryId={item.draft.categoryId}
                                                        autoFocus
                                                        registerEscapeHandler={registerComposerEscapeHandler}
                                                        onChange={onPendingCommentChange}
                                                        onCategoryChange={onPendingCommentCategoryChange}
                                                        onCancel={onCancelPendingComment}
                                                        onSave={(html) => onSavePendingComment?.(html, item.draft.categoryId)}
                                                    />
                                                </div>
                                            </div>
                                        );
                                    }

                                    return (
                                        <div
                                            key={item.key}
                                            className="comment-sidebar-card-row"
                                            data-rail-item-id={item.comment.id}
                                            data-rail-item-kind="comment"
                                        >
                                            <CommentCard
                                                comment={item.comment}
                                                orderIndex={resolvedOrderById[item.comment.id]}
                                                isFocused={focusedCommentId === item.comment.id}
                                                isHovered={hoveredCommentId === item.comment.id}
                                                playFocusGlow={focusedCommentId === item.comment.id && effectiveFocusOrigin === 'essay'}
                                                tabIndex={item.comment.id === rovingTabTargetId ? 0 : -1}
                                                taskNumber={taskNumber}
                                                activeOverlay={activeOverlay}
                                                onOpenOverlay={onOpenOverlay}
                                                onCloseOverlay={onCloseOverlay}
                                                onFocus={handleCardFocus}
                                                onHover={onHoverComment}
                                                onEdit={onEditComment}
                                                onResolve={onResolveComment}
                                                onReopen={onReopenComment}
                                                onDelete={onDeleteComment}
                                                onRecover={onRecoverComment}
                                                onCategoryChange={onCategoryChange}
                                                onSaveAsPreset={onSaveAsPreset}
                                                onNavigateCard={handleNavigateCard}
                                                registerComposerEscapeHandler={registerComposerEscapeHandler}
                                                onHeaderRefChange={(node) => {
                                                    commentHeaderRefs.current[item.comment.id] = node;
                                                }}
                                                cardRef={(node) => {
                                                    commentCardRefs.current[item.comment.id] = node;
                                                }}
                                                readOnly={readOnly}
                                            />
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
