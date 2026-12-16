import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconArrowBackUp,
    IconBookmarkPlus,
    IconCheck,
    IconChevronDown,
    IconDotsVertical,
    IconEdit,
    IconRotateClockwise2,
    IconTrash,
} from '@tabler/icons-react';
import { RichContent } from '../../core/components/RichContent';
import type { CommentCategoryId, GradingComment } from '../../types/ielts-writing.types';
import { COMMENT_CATEGORIES } from '../../types/ielts-writing.types';
import CommentComposer, { isCommentHtmlMeaningful } from './CommentComposer';
import TopLayerMenu from './TopLayerMenu';
import type { ActiveGradingOverlay } from './gradingOverlayTypes';

export interface CommentCardProps {
    comment: GradingComment;
    /** 1-based essay order index shared with the left essay gutter marker */
    orderIndex?: number;
    isFocused: boolean;
    isHovered: boolean;
    /** Plays focus glow animation ONLY for essay/gutter-origin focus */
    playFocusGlow?: boolean;
    /** Roving tabIndex managed by CommentSidebar */
    tabIndex?: number;
    taskNumber: 1 | 2;
    activeOverlay?: ActiveGradingOverlay;
    onOpenOverlay?: (overlay: ActiveGradingOverlay, triggerEl: HTMLElement | null) => void;
    onCloseOverlay?: (options?: { restoreFocus?: boolean }) => void;
    onFocus: (commentId: string) => void;
    onHover: (commentId: string | null) => void;
    onEdit: (commentId: string, newText: string) => void;
    onResolve: (commentId: string) => void;
    onReopen: (commentId: string) => void;
    onDelete: (commentId: string) => void;
    onRecover: (commentId: string) => void;
    onCategoryChange: (commentId: string, categoryId: CommentCategoryId) => void;
    onSaveAsPreset?: (comment: GradingComment) => void;
    onNavigateCard?: (fromCommentId: string, direction: 'prev' | 'next') => void;
    registerComposerEscapeHandler?: (handler: (() => boolean) | null) => void;
    onHeaderRefChange?: (node: HTMLDivElement | null) => void;
    cardRef?: (node: HTMLElement | null) => void;
    readOnly?: boolean;
}

function stripHtml(html: string) {
    return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function isEditableOrMenuTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    if (target.isContentEditable) {
        return true;
    }
    const tag = target.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        return true;
    }
    return Boolean(target.closest('[contenteditable="true"], [role="menu"], [role="listbox"]'));
}

const CommentCard: React.FC<CommentCardProps> = ({
    comment,
    orderIndex,
    isFocused,
    isHovered,
    playFocusGlow = false,
    tabIndex = -1,
    taskNumber,
    activeOverlay,
    onOpenOverlay,
    onCloseOverlay,
    onFocus,
    onHover,
    onEdit,
    onResolve,
    onReopen,
    onDelete,
    onRecover,
    onCategoryChange,
    onSaveAsPreset,
    onNavigateCard,
    registerComposerEscapeHandler,
    onHeaderRefChange,
    cardRef,
    readOnly = false,
}) => {
    const [localOverlay, setLocalOverlay] = useState<'category' | 'overflow' | null>(null);
    const [isEditing, setIsEditing] = useState(false);
    const [draftHtml, setDraftHtml] = useState(comment.text);
    const [draftCategoryId, setDraftCategoryId] = useState<CommentCategoryId>(comment.categoryId);
    const [isResolving, setIsResolving] = useState(false);

    const categoryTriggerRef = useRef<HTMLButtonElement | null>(null);
    const overflowTriggerRef = useRef<HTMLButtonElement | null>(null);
    const resolveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const isControlledOverlay = onOpenOverlay !== undefined;
    const isCategoryPickerOpen = isControlledOverlay
        ? activeOverlay?.kind === 'card-category-picker' && activeOverlay.commentId === comment.id
        : localOverlay === 'category';
    const isOverflowMenuOpen = isControlledOverlay
        ? activeOverlay?.kind === 'card-overflow-menu' && activeOverlay.commentId === comment.id
        : localOverlay === 'overflow';

    const clearResolveTimer = useCallback(() => {
        if (resolveTimerRef.current !== null) {
            clearTimeout(resolveTimerRef.current);
            resolveTimerRef.current = null;
        }
    }, []);

    // Clean up 200ms resolve timer on unmount, task switch, or comment change
    useEffect(() => {
        return () => {
            clearResolveTimer();
        };
    }, [clearResolveTimer, comment.id, taskNumber]);

    useEffect(() => {
        setIsResolving(false);
        setDraftHtml(comment.text);
        setDraftCategoryId(comment.categoryId);
    }, [comment]);

    useEffect(() => {
        if (readOnly) {
            setIsEditing(false);
            setLocalOverlay(null);
        }
    }, [readOnly]);

    useEffect(() => {
        if (!isFocused) {
            setLocalOverlay(null);
        }
    }, [isFocused]);

    const closeMenus = useCallback((options?: { restoreFocus?: boolean; trigger?: HTMLElement | null }) => {
        if (isControlledOverlay) {
            onCloseOverlay?.({ restoreFocus: options?.restoreFocus });
        } else {
            setLocalOverlay(null);
            if (options?.restoreFocus) {
                options.trigger?.focus({ preventScroll: true });
            }
        }
    }, [isControlledOverlay, onCloseOverlay]);

    const handleClick = useCallback(() => {
        onFocus(comment.id);
    }, [comment.id, onFocus]);

    const handleDoubleClick = useCallback((event: React.MouseEvent<HTMLElement>) => {
        if (readOnly || isEditing || comment.status !== 'active') {
            return;
        }
        if ((event.target as HTMLElement | null)?.closest('button, a, input, textarea, select')) {
            return;
        }
        onFocus(comment.id);
        setIsEditing(true);
    }, [comment.id, comment.status, isEditing, onFocus, readOnly]);

    const handleResolve = useCallback(() => {
        if (isResolving || readOnly || comment.status !== 'active') {
            return;
        }
        clearResolveTimer();
        setIsResolving(true);
        resolveTimerRef.current = setTimeout(() => {
            resolveTimerRef.current = null;
            onResolve(comment.id);
            setIsResolving(false);
        }, 200);
    }, [clearResolveTimer, comment.id, comment.status, isResolving, onResolve, readOnly]);

    const handleCardKeyDown = useCallback((event: React.KeyboardEvent<HTMLElement>) => {
        if (isEditing || isEditableOrMenuTarget(event.target)) {
            return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            onNavigateCard?.(comment.id, 'next');
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            onNavigateCard?.(comment.id, 'prev');
            return;
        }

        if (event.key === 'Enter' && event.target === event.currentTarget) {
            if (!readOnly && comment.status === 'active') {
                event.preventDefault();
                onFocus(comment.id);
                setIsEditing(true);
            }
            return;
        }

        if ((event.key === 'r' || event.key === 'R') && !readOnly && comment.status === 'active') {
            event.preventDefault();
            handleResolve();
        }
    }, [comment.id, comment.status, handleResolve, isEditing, onFocus, onNavigateCard, readOnly]);

    const categoryDefinition = COMMENT_CATEGORIES[comment.categoryId] || COMMENT_CATEGORIES.uncategorized;
    const previewText = useMemo(() => stripHtml(comment.text), [comment.text]);
    const categoryOptions = useMemo(() => [
        taskNumber === 1 ? COMMENT_CATEGORIES.ta : COMMENT_CATEGORIES.tr,
        COMMENT_CATEGORIES.cc,
        COMMENT_CATEGORIES.lr,
        COMMENT_CATEGORIES.gra,
        COMMENT_CATEGORIES.uncategorized,
    ], [taskNumber]);

    const chipText = `${typeof orderIndex === 'number' ? `#${orderIndex} · ` : ''}${isEditing ? 'Editing' : comment.categoryLabel}`;

    const cardClasses = [
        'comment-card',
        isFocused ? 'comment-card-focused' : 'comment-card-collapsed',
        isFocused && playFocusGlow ? 'comment-card-glow' : '',
        isEditing ? 'comment-card-editing' : '',
        isHovered ? 'comment-card-hovered' : '',
        isResolving ? 'comment-card-resolving' : '',
        comment.status === 'resolved' ? 'comment-card-resolved' : '',
        comment.status === 'deleted' ? 'comment-card-deleted' : '',
    ].filter(Boolean).join(' ');

    return (
        <article
            ref={cardRef}
            className={cardClasses}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            onKeyDown={handleCardKeyDown}
            onMouseEnter={() => onHover(comment.id)}
            onMouseLeave={() => onHover(null)}
            tabIndex={tabIndex}
            data-comment-id={comment.id}
            data-comment-status={comment.status}
            id={`comment-card-${comment.id}`}
            style={{ '--comment-accent': categoryDefinition.color } as React.CSSProperties}
        >
            <div
                className="comment-card-header"
                data-comment-header-id={comment.id}
                ref={onHeaderRefChange}
            >
                {isFocused && !isEditing && !readOnly && comment.status === 'active' ? (
                    <button
                        ref={categoryTriggerRef}
                        type="button"
                        className="comment-card-chip comment-card-chip-btn"
                        aria-haspopup="listbox"
                        aria-expanded={isCategoryPickerOpen}
                        aria-label={`Change category (${chipText})`}
                        id={`comment-category-btn-${comment.id}`}
                        onClick={(event) => {
                            event.stopPropagation();
                            if (isCategoryPickerOpen) {
                                closeMenus({ restoreFocus: false });
                            } else if (isControlledOverlay) {
                                onOpenOverlay?.(
                                    { kind: 'card-category-picker', commentId: comment.id },
                                    event.currentTarget,
                                );
                            } else {
                                setLocalOverlay('category');
                            }
                        }}
                    >
                        <span>{chipText}</span>
                        <IconChevronDown size={12} stroke={2.2} aria-hidden="true" />
                    </button>
                ) : (
                    <span
                        className="comment-card-chip"
                        aria-label={typeof orderIndex === 'number' ? `Comment ${orderIndex}, ${comment.categoryLabel}` : comment.categoryLabel}
                    >
                        {chipText}
                    </span>
                )}

                {!isFocused && !isEditing && (
                    <span className="comment-card-anchor-inline" title={comment.anchorText}>
                        &ldquo;{comment.anchorText}&rdquo;
                    </span>
                )}
            </div>

            {isFocused && !isEditing && (
                <div className="comment-card-anchor" title={comment.anchorText}>
                    &ldquo;{comment.anchorText}&rdquo;
                </div>
            )}

            {isEditing ? (
                <div className="comment-card-edit-shell" onClick={(event) => event.stopPropagation()}>
                    <CommentComposer
                        value={draftHtml}
                        anchorText={comment.anchorText}
                        taskNumber={taskNumber}
                        categoryId={draftCategoryId}
                        mode="edit"
                        saveLabel="Update"
                        autoFocus
                        registerEscapeHandler={registerComposerEscapeHandler}
                        onChange={setDraftHtml}
                        onCategoryChange={setDraftCategoryId}
                        onCancel={() => {
                            setDraftHtml(comment.text);
                            setDraftCategoryId(comment.categoryId);
                            setIsEditing(false);
                        }}
                        onSave={(html) => {
                            if (!isCommentHtmlMeaningful(html)) {
                                return;
                            }

                            if (draftCategoryId !== comment.categoryId) {
                                onCategoryChange(comment.id, draftCategoryId);
                            }
                            onEdit(comment.id, html);
                            setIsEditing(false);
                        }}
                    />
                </div>
            ) : (
                <>
                    <div className={`comment-card-text ${!isFocused ? 'text-truncated' : ''}`}>
                        {isFocused ? (
                            <RichContent content={comment.text} className="comment-card-rich-text" />
                        ) : (
                            previewText
                        )}
                    </div>

                    {isFocused && comment.status === 'active' && !readOnly && (
                        <div className="comment-card-actions">
                            <button
                                className="comment-edit-btn"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    setIsEditing(true);
                                }}
                                title="Edit comment (Enter)"
                                id={`comment-edit-${comment.id}`}
                                type="button"
                            >
                                <IconEdit size={13} stroke={2} aria-hidden="true" />
                                <span>Edit</span>
                            </button>
                            <button
                                className="comment-resolve-btn"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    handleResolve();
                                }}
                                title="Resolve comment (R)"
                                id={`comment-resolve-${comment.id}`}
                                type="button"
                            >
                                <IconCheck size={13} stroke={2.1} aria-hidden="true" />
                                <span>Resolve</span>
                            </button>
                            <button
                                ref={overflowTriggerRef}
                                className="comment-card-menu-btn"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    if (isOverflowMenuOpen) {
                                        closeMenus({ restoreFocus: false });
                                    } else if (isControlledOverlay) {
                                        onOpenOverlay?.(
                                            { kind: 'card-overflow-menu', commentId: comment.id },
                                            event.currentTarget,
                                        );
                                    } else {
                                        setLocalOverlay('overflow');
                                    }
                                }}
                                title="More actions"
                                aria-label="More actions"
                                aria-haspopup="menu"
                                aria-expanded={isOverflowMenuOpen}
                                id={`comment-menu-btn-${comment.id}`}
                                type="button"
                            >
                                <IconDotsVertical size={15} stroke={1.9} aria-hidden="true" />
                            </button>
                        </div>
                    )}

                    {comment.status === 'resolved' && (
                        <div className="comment-card-status-row">
                            <span className="comment-card-resolved-badge">Resolved</span>
                            {!readOnly && (
                                <button
                                    type="button"
                                    className="comment-restore-btn"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        onReopen(comment.id);
                                    }}
                                    id={`comment-reopen-${comment.id}`}
                                >
                                    <IconRotateClockwise2 size={13} stroke={2} aria-hidden="true" />
                                    <span>Re-open</span>
                                </button>
                            )}
                        </div>
                    )}

                    {comment.status === 'deleted' && (
                        <div className="comment-card-status-row">
                            <span className="comment-card-deleted-badge">Deleted</span>
                            {!readOnly && (
                                <button
                                    type="button"
                                    className="comment-restore-btn"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        onRecover(comment.id);
                                    }}
                                    id={`comment-recover-${comment.id}`}
                                >
                                    <IconArrowBackUp size={13} stroke={2} aria-hidden="true" />
                                    <span>Restore</span>
                                </button>
                            )}
                        </div>
                    )}
                </>
            )}

            <TopLayerMenu
                open={isCategoryPickerOpen}
                triggerEl={categoryTriggerRef.current}
                role="listbox"
                ariaLabel="Comment category"
                id={`comment-category-listbox-${comment.id}`}
                align="start"
                onClose={(options) => closeMenus({ restoreFocus: options?.restoreFocus, trigger: categoryTriggerRef.current })}
            >
                {categoryOptions.map((category) => {
                    const selected = category.id === comment.categoryId;
                    return (
                        <button
                            key={category.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className="wgp-top-layer-item"
                            onClick={(event) => {
                                event.stopPropagation();
                                onCategoryChange(comment.id, category.id);
                                closeMenus({ restoreFocus: true, trigger: categoryTriggerRef.current });
                            }}
                        >
                            <span
                                className="wgp-top-layer-swatch"
                                style={{ backgroundColor: category.color }}
                                aria-hidden="true"
                            />
                            <span>{category.label}</span>
                            {selected && <IconCheck size={14} stroke={2.2} className="wgp-top-layer-check" aria-hidden="true" />}
                        </button>
                    );
                })}
            </TopLayerMenu>

            <TopLayerMenu
                open={isOverflowMenuOpen}
                triggerEl={overflowTriggerRef.current}
                role="menu"
                ariaLabel="Comment actions"
                id={`comment-menu-${comment.id}`}
                align="end"
                onClose={(options) => closeMenus({ restoreFocus: options?.restoreFocus, trigger: overflowTriggerRef.current })}
            >
                {onSaveAsPreset && (
                    <button
                        type="button"
                        role="menuitem"
                        className="wgp-top-layer-item"
                        onClick={(event) => {
                            event.stopPropagation();
                            onSaveAsPreset(comment);
                            closeMenus({ restoreFocus: true, trigger: overflowTriggerRef.current });
                        }}
                    >
                        <IconBookmarkPlus size={14} stroke={1.9} aria-hidden="true" />
                        <span>Save as preset</span>
                    </button>
                )}
                <button
                    type="button"
                    role="menuitem"
                    className="wgp-top-layer-item wgp-top-layer-item--danger"
                    onClick={(event) => {
                        event.stopPropagation();
                        onDelete(comment.id);
                        closeMenus({ restoreFocus: false });
                    }}
                >
                    <IconTrash size={14} stroke={1.9} aria-hidden="true" />
                    <span>Delete</span>
                </button>
            </TopLayerMenu>
        </article>
    );
};

export default CommentCard;
