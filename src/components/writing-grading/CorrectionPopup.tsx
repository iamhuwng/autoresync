/**
 * CorrectionPopup — Inline popup for entering correction text
 *
 * Appears near the selected text when the teacher clicks "Correction" in the
 * toolbar or BubbleMenu. Contains a text input labeled "Correct to:", an Apply
 * button, and a close button.
 *
 * Interaction:
 * - Enter submits the correction
 * - Escape dismisses without applying
 * - Click outside dismisses without applying
 * - Apply button creates a correctionMark on the selected text
 *
 * @see specs/grading-editor-redesign FR-9, FR-10
 * @module components/writing-grading/CorrectionPopup
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { IconX } from '@tabler/icons-react';
import './CorrectionPopup.css';

export interface CorrectionPopupProps {
    /** Whether the popup is visible */
    isOpen: boolean;
    /** The original selected text being corrected */
    selectedText: string;
    /** Existing correction text when editing */
    initialValue?: string;
    /** Position relative to the editor container */
    position: { top: number; left: number };
    /** Popup mode */
    mode?: 'create' | 'edit';
    /** Optional message shown when comment creation is unavailable for this range */
    commentDisabledReason?: string | null;
    /** Called with correction text and optional comment text when the teacher submits */
    onApply: (correctionText: string, commentText: string) => void;
    /** Called when the correction should be removed */
    onDelete?: () => void;
    /** Called when the popup is dismissed without applying */
    onDismiss: () => void;
}

const CorrectionPopup: React.FC<CorrectionPopupProps> = ({
    isOpen,
    selectedText,
    initialValue = '',
    position,
    mode = 'create',
    commentDisabledReason = null,
    onApply,
    onDelete,
    onDismiss,
}) => {
    const [correctionText, setCorrectionText] = useState('');
    const [commentText, setCommentText] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const popupRef = useRef<HTMLDivElement>(null);
    const portalRoot = typeof document !== 'undefined' ? document.body : null;
    const fixedPosition = getClampedPopupPosition(position);

    // Focus input when popup opens
    useEffect(() => {
        if (isOpen) {
            setCorrectionText(initialValue.trimEnd());
            setCommentText('');
            // Small delay to ensure DOM is rendered
            requestAnimationFrame(() => {
                inputRef.current?.focus();
            });
        }
    }, [initialValue, isOpen]);

    // Click outside to dismiss
    useEffect(() => {
        if (!isOpen) return;

        const handleClickOutside = (e: MouseEvent) => {
            if (popupRef.current && !popupRef.current.contains(e.target as Node)) {
                onDismiss();
            }
        };

        // Delay listener to avoid catching the click that opened the popup
        const timer = setTimeout(() => {
            document.addEventListener('mousedown', handleClickOutside);
        }, 50);

        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isOpen, onDismiss]);

    // Handle keyboard
    const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (correctionText.trim()) {
                onApply(correctionText.trim(), commentText.trim());
            }
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            onDismiss();
        }
    }, [commentText, correctionText, onApply, onDismiss]);

    const handleApply = useCallback(() => {
        if (correctionText.trim()) {
            onApply(correctionText.trim(), commentText.trim());
        }
    }, [commentText, correctionText, onApply]);

    if (!isOpen) return null;

    const popup = (
        <div
            ref={popupRef}
            className="correction-popup"
            style={{
                top: fixedPosition.top,
                left: fixedPosition.left,
            }}
            id="correction-popup"
        >
            {/* Header with selected text preview */}
            <div className="correction-popup-header">
                <span className="correction-popup-label">Correct to:</span>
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

            {/* Selected text preview (struck through) */}
            <div className="correction-popup-preview" id="correction-popup-preview">
                <span className="correction-preview-original">{selectedText}</span>
                {correctionText && (
                    <>
                        <span className="correction-preview-arrow"> → </span>
                        <span className="correction-preview-new">{correctionText}</span>
                    </>
                )}
            </div>

            {/* Input + Apply */}
            <div className="correction-popup-input-row">
                <input
                    ref={inputRef}
                    type="text"
                    className="correction-popup-input"
                    value={correctionText}
                    onChange={(e) => setCorrectionText(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Type correction…"
                    id="correction-popup-input"
                    autoComplete="off"
                    spellCheck={false}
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

            <div className="correction-popup-comment-block">
                <label className="correction-popup-comment-label" htmlFor="correction-popup-comment">
                    Optional comment on the selected text
                </label>
                {commentDisabledReason ? (
                    <div className="correction-popup-comment-note">{commentDisabledReason}</div>
                ) : (
                    <textarea
                        id="correction-popup-comment"
                        className="correction-popup-comment-input"
                        value={commentText}
                        onChange={(event) => setCommentText(event.target.value)}
                        placeholder="Add a comment anchored to this selected text..."
                        rows={4}
                    />
                )}
            </div>

            {mode === 'edit' && onDelete && (
                <div className="correction-popup-actions">
                    <button
                        className="correction-popup-delete"
                        onClick={onDelete}
                        type="button"
                        id="correction-popup-delete"
                    >
                        Delete Correction
                    </button>
                </div>
            )}
        </div>
    );

    return portalRoot ? createPortal(popup, portalRoot) : popup;
};

function getClampedPopupPosition(position: { top: number; left: number }) {
    if (typeof window === 'undefined') {
        return position;
    }

    const popupWidth = Math.min(380, window.innerWidth - 24);
    const popupHeight = 360;
    const margin = 12;
    const maxLeft = Math.max(margin, window.innerWidth - popupWidth - margin);
    const maxTop = Math.max(margin, window.innerHeight - popupHeight - margin);

    return {
        top: Math.min(Math.max(position.top, margin), maxTop),
        left: Math.min(Math.max(position.left, margin), maxLeft),
    };
}

export default CorrectionPopup;
