/**
 * CorrectionPopup — Compact Inline Popup for Entering Correction Text
 *
 * Compact by default: preview + replacement input + Apply/Save + collapsible
 * "+ Add explanatory comment" disclosure with 1-click category pills.
 *
 * Interaction:
 * - Enter (in replacement input) or Ctrl/Cmd+Enter (anywhere) submits
 * - Escape anywhere inside the popup (including comment textarea) dismisses
 * - Click outside or scrolling the essay dismisses cleanly
 */

import React, { useState, useRef, useEffect, useCallback, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { IconMessagePlus, IconTrash, IconX } from '@tabler/icons-react';
import { COMMENT_CATEGORIES, type CommentCategoryId } from '../../types/ielts-writing.types';
import { clampOverlayToViewport } from './annotationOverlayPosition';
import './CorrectionPopup.css';

export interface CorrectionPopupProps {
    isOpen: boolean;
    selectedText: string;
    initialValue?: string;
    position: { top: number; left: number };
    mode?: 'create' | 'edit';
    taskNumber?: 1 | 2;
    commentDisabledReason?: string | null;
    onApply: (correctionText: string, commentText: string, commentCategoryId?: CommentCategoryId) => void;
    onDelete?: () => void;
    onDismiss: () => void;
}

const CorrectionPopup: React.FC<CorrectionPopupProps> = ({
    isOpen,
    selectedText,
    initialValue = '',
    position,
    mode = 'create',
    taskNumber = 1,
    commentDisabledReason = null,
    onApply,
    onDelete,
    onDismiss,
}) => {
    const [correctionText, setCorrectionText] = useState('');
    const [commentText, setCommentText] = useState('');
    const [showCommentComposer, setShowCommentComposer] = useState(false);
    const [commentCategoryId, setCommentCategoryId] = useState<CommentCategoryId>('gra');
    const [clampedPos, setClampedPos] = useState(position);
    const inputRef = useRef<HTMLInputElement>(null);
    const commentTextareaRef = useRef<HTMLTextAreaElement>(null);
    const popupRef = useRef<HTMLDivElement>(null);
    const portalRoot = typeof document !== 'undefined' ? document.body : null;

    const categoryOptions = useMemo(() => [
        taskNumber === 1 ? COMMENT_CATEGORIES.ta : COMMENT_CATEGORIES.tr,
        COMMENT_CATEGORIES.cc,
        COMMENT_CATEGORIES.lr,
        COMMENT_CATEGORIES.gra,
        COMMENT_CATEGORIES.uncategorized,
    ], [taskNumber]);

    useEffect(() => {
        if (isOpen) {
            setCorrectionText(initialValue.trimEnd());
            setCommentText('');
            setShowCommentComposer(false);
            setCommentCategoryId('gra');
            setClampedPos(position);
            requestAnimationFrame(() => {
                inputRef.current?.focus();
                inputRef.current?.select();
            });
        }
    }, [initialValue, isOpen, position]);

    // Measure actual DOM dimensions for exact viewport clamping (no hardcoded 360px guess)
    useLayoutEffect(() => {
        if (!isOpen || !popupRef.current) return;
        const rect = popupRef.current.getBoundingClientRect();
        const width = rect.width || 350;
        const height = rect.height || 168;
        setClampedPos(clampOverlayToViewport(position, { width, height }, 12));
    }, [isOpen, position, showCommentComposer, commentDisabledReason, mode]);

    // Click outside + scroll dismiss
    useEffect(() => {
        if (!isOpen) return;

        const handleClickOutside = (e: MouseEvent) => {
            if (popupRef.current && !popupRef.current.contains(e.target as Node)) {
                onDismiss();
            }
        };

        const handleScrollDismiss = (e: Event) => {
            if (popupRef.current && popupRef.current.contains(e.target as Node)) {
                return;
            }
            onDismiss();
        };

        const timer = setTimeout(() => {
            document.addEventListener('mousedown', handleClickOutside);
            window.addEventListener('scroll', handleScrollDismiss, true);
        }, 50);

        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', handleClickOutside);
            window.removeEventListener('scroll', handleScrollDismiss, true);
        };
    }, [isOpen, onDismiss]);

    const handleApply = useCallback(() => {
        if (correctionText.trim()) {
            onApply(correctionText.trim(), commentText.trim(), commentCategoryId);
        }
    }, [commentCategoryId, commentText, correctionText, onApply]);

    const handlePopupKeyDown = useCallback((e: React.KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            handleApply();
        }
    }, [handleApply]);

    const handleInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleApply();
        }
    }, [handleApply]);

    if (!isOpen) return null;

    const popup = (
        <div
            ref={popupRef}
            className="correction-popup"
            role="dialog"
            aria-label={mode === 'edit' ? 'Edit correction' : 'Add correction'}
            style={{
                top: clampedPos.top,
                left: clampedPos.left,
            }}
            id="correction-popup"
            onKeyDown={handlePopupKeyDown}
        >
            <div className="correction-popup-header">
                <span className="correction-popup-label">
                    {mode === 'edit' ? 'Edit Correction' : 'Correct To'}
                </span>
                <button
                    type="button"
                    className="correction-popup-close"
                    onClick={onDismiss}
                    title="Cancel (Esc)"
                    aria-label="Cancel correction"
                    id="correction-popup-close"
                >
                    <IconX size={14} stroke={1.9} aria-hidden="true" />
                </button>
            </div>

            <div className="correction-popup-preview" id="correction-popup-preview">
                <span className="correction-preview-original">{selectedText}</span>
                {correctionText && (
                    <>
                        <span className="correction-preview-arrow"> &rarr; </span>
                        <span className="correction-preview-new">{correctionText}</span>
                    </>
                )}
            </div>

            <div className="correction-popup-input-row">
                <input
                    ref={inputRef}
                    type="text"
                    className="correction-popup-input"
                    value={correctionText}
                    onChange={(e) => setCorrectionText(e.target.value)}
                    onKeyDown={handleInputKeyDown}
                    placeholder="Type replacement..."
                    id="correction-popup-input"
                    autoComplete="off"
                    spellCheck={true}
                />
                <button
                    type="button"
                    className="correction-popup-apply"
                    onClick={handleApply}
                    disabled={!correctionText.trim()}
                    id="correction-popup-apply"
                >
                    {mode === 'edit' ? 'Save' : 'Apply'}
                </button>
            </div>

            {commentDisabledReason ? (
                <div className="correction-popup-comment-note">{commentDisabledReason}</div>
            ) : !showCommentComposer ? (
                <div className="correction-popup-footer-bar">
                    <button
                        type="button"
                        className="correction-popup-add-comment-toggle"
                        onClick={() => {
                            setShowCommentComposer(true);
                            requestAnimationFrame(() => commentTextareaRef.current?.focus());
                        }}
                    >
                        <IconMessagePlus size={14} stroke={1.9} aria-hidden="true" />
                        <span>Add explanatory comment</span>
                    </button>
                    {mode === 'edit' && onDelete && (
                        <button
                            className="correction-popup-delete"
                            onClick={onDelete}
                            type="button"
                            id="correction-popup-delete"
                        >
                            <IconTrash size={13} stroke={1.9} aria-hidden="true" />
                            <span>Delete</span>
                        </button>
                    )}
                </div>
            ) : (
                <div className="correction-popup-comment-block">
                    <div className="correction-popup-comment-header">
                        <label className="correction-popup-comment-label" htmlFor="correction-popup-comment">
                            Explanatory comment
                        </label>
                        <button
                            type="button"
                            className="correction-popup-comment-hide"
                            onClick={() => {
                                setCommentText('');
                                setShowCommentComposer(false);
                            }}
                        >
                            Remove note
                        </button>
                    </div>
                    <div className="correction-popup-category-pills" role="group" aria-label="Comment category">
                        {categoryOptions.map((cat) => (
                            <button
                                key={cat.id}
                                type="button"
                                className={`correction-popup-cat-pill ${commentCategoryId === cat.id ? 'is-selected' : ''}`}
                                aria-pressed={commentCategoryId === cat.id}
                                onClick={() => setCommentCategoryId(cat.id)}
                            >
                                <span
                                    className="correction-popup-cat-dot"
                                    style={{ backgroundColor: cat.color }}
                                    aria-hidden="true"
                                />
                                <span>{cat.label}</span>
                            </button>
                        ))}
                    </div>
                    <textarea
                        ref={commentTextareaRef}
                        id="correction-popup-comment"
                        className="correction-popup-comment-input"
                        value={commentText}
                        onChange={(event) => setCommentText(event.target.value)}
                        placeholder="Explain why this change improves the essay..."
                        rows={3}
                        spellCheck={true}
                    />
                    <div className="correction-popup-footer-bar">
                        <span className="correction-popup-shortcut-hint">Ctrl+Enter to save · Esc to close</span>
                        {mode === 'edit' && onDelete && (
                            <button
                                className="correction-popup-delete"
                                onClick={onDelete}
                                type="button"
                                id="correction-popup-delete"
                            >
                                <IconTrash size={13} stroke={1.9} aria-hidden="true" />
                                <span>Delete</span>
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );

    return portalRoot ? createPortal(popup, portalRoot) : popup;
};

export default CorrectionPopup;
