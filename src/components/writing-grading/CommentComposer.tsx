import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import {
    IconBold,
    IconItalic,
    IconList,
    IconListNumbers,
    IconUnderline,
} from '@tabler/icons-react';
import type { CommentCategoryId } from '../../types/ielts-writing.types';
import { COMMENT_CATEGORIES } from '../../types/ielts-writing.types';
import './CommentComposer.css';

interface CommentComposerProps {
    value: string;
    anchorText: string;
    taskNumber: 1 | 2;
    categoryId: CommentCategoryId;
    mode?: 'new' | 'edit';
    saveLabel?: string;
    showCancel?: boolean;
    autoFocus?: boolean;
    onChange?: (html: string) => void;
    onCategoryChange?: (categoryId: CommentCategoryId) => void;
    onCancel?: () => void;
    onSave: (html: string) => void;
    /** Registers this composer's Escape handler with Contract 2's capture-phase arbiter (Priority 3). */
    registerEscapeHandler?: (handler: (() => boolean) | null) => void;
}

const DOUBLE_ESC_WINDOW_MS = 2500;

export function isCommentHtmlMeaningful(html: string) {
    return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').trim().length > 0;
}

function getAvailableCategories(taskNumber: 1 | 2) {
    return [
        taskNumber === 1 ? COMMENT_CATEGORIES.ta : COMMENT_CATEGORIES.tr,
        COMMENT_CATEGORIES.cc,
        COMMENT_CATEGORIES.lr,
        COMMENT_CATEGORIES.gra,
        COMMENT_CATEGORIES.uncategorized,
    ];
}

function escapeHtml(text: string) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function normalizeToHtml(content: string) {
    if (!content.trim()) {
        return '';
    }

    if (content.includes('<')) {
        return content;
    }

    return `<p>${escapeHtml(content)}</p>`;
}

function normalizeComparableText(html: string): string {
    return html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export default function CommentComposer({
    value,
    anchorText,
    taskNumber,
    categoryId,
    mode = 'new',
    saveLabel = 'Save Comment',
    showCancel = true,
    autoFocus = false,
    onChange,
    onCategoryChange,
    onCancel,
    onSave,
    registerEscapeHandler,
}: CommentComposerProps) {
    const composerDomId = useId();
    const categories = useMemo(() => getAvailableCategories(taskNumber), [taskNumber]);
    const [hasMeaningfulContent, setHasMeaningfulContent] = useState(() => isCommentHtmlMeaningful(normalizeToHtml(value)));
    const [escapeConfirmArmed, setEscapeConfirmArmed] = useState(false);

    const onSaveRef = useRef(onSave);
    const onCancelRef = useRef(onCancel);
    const onChangeRef = useRef(onChange);
    const initialComparableTextRef = useRef(normalizeComparableText(normalizeToHtml(value)));
    const initialCategoryIdRef = useRef(categoryId);
    const categoryIdRef = useRef(categoryId);
    const escapeConfirmArmedRef = useRef(false);
    const escapeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearEscapeArm = useCallback(() => {
        if (escapeTimerRef.current !== null) {
            clearTimeout(escapeTimerRef.current);
            escapeTimerRef.current = null;
        }
        escapeConfirmArmedRef.current = false;
        setEscapeConfirmArmed(false);
    }, []);

    useEffect(() => {
        onSaveRef.current = onSave;
        onCancelRef.current = onCancel;
        onChangeRef.current = onChange;
        categoryIdRef.current = categoryId;
    }, [categoryId, onCancel, onChange, onSave]);

    useEffect(() => clearEscapeArm, [clearEscapeArm]);

    const editor = useEditor({
        extensions: [
            StarterKit.configure({
                heading: false,
                codeBlock: false,
                code: false,
                blockquote: false,
                horizontalRule: false,
            }),
            Placeholder.configure({
                placeholder: 'Write a comment...',
            }),
        ],
        content: normalizeToHtml(value),
        onUpdate: ({ editor: currentEditor }) => {
            const html = currentEditor.getHTML();
            setHasMeaningfulContent(isCommentHtmlMeaningful(html));
            clearEscapeArm();
            onChangeRef.current?.(html);
        },
    });

    useEffect(() => {
        if (!editor) {
            return;
        }

        const nextContent = normalizeToHtml(value);
        const currentContent = editor.getHTML();
        setHasMeaningfulContent(isCommentHtmlMeaningful(nextContent || currentContent));
        if (nextContent === currentContent || (!nextContent && !isCommentHtmlMeaningful(currentContent))) {
            return;
        }

        editor.commands.setContent(nextContent || '<p></p>', { emitUpdate: false });
    }, [editor, value]);

    useEffect(() => {
        if (!editor || !autoFocus) {
            return;
        }

        editor.commands.focus('end', { scrollIntoView: false });
    }, [autoFocus, editor]);

    const isDirty = useCallback(() => {
        const currentHtml = editor ? editor.getHTML() : normalizeToHtml(value);
        if (mode === 'new') {
            return isCommentHtmlMeaningful(currentHtml);
        }
        const currentText = normalizeComparableText(currentHtml);
        return currentText !== initialComparableTextRef.current || categoryIdRef.current !== initialCategoryIdRef.current;
    }, [editor, mode, value]);

    /**
     * Returns `true` when the composer discarded/cancelled immediately, or `false` when
     * it armed the 2.5s double-Esc confirmation banner.
     */
    const handleEscape = useCallback((): boolean => {
        if (!isDirty() || escapeConfirmArmedRef.current) {
            clearEscapeArm();
            onCancelRef.current?.();
            return true;
        }

        escapeConfirmArmedRef.current = true;
        setEscapeConfirmArmed(true);
        if (escapeTimerRef.current !== null) {
            clearTimeout(escapeTimerRef.current);
        }
        escapeTimerRef.current = setTimeout(() => {
            escapeTimerRef.current = null;
            escapeConfirmArmedRef.current = false;
            setEscapeConfirmArmed(false);
        }, DOUBLE_ESC_WINDOW_MS);
        return false;
    }, [clearEscapeArm, isDirty]);

    useEffect(() => {
        if (!registerEscapeHandler) {
            return undefined;
        }
        registerEscapeHandler(handleEscape);
        return () => {
            registerEscapeHandler(null);
        };
    }, [handleEscape, registerEscapeHandler]);

    const handleSave = useCallback(() => {
        if (!editor) {
            return;
        }

        const html = editor.getHTML();
        if (!isCommentHtmlMeaningful(html)) {
            return;
        }

        clearEscapeArm();
        onSaveRef.current(html);
    }, [clearEscapeArm, editor]);

    const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            handleSave();
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            handleEscape();
        }
    }, [handleEscape, handleSave]);

    const preventToolbarBlur = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
    }, []);

    if (!editor) {
        return null;
    }

    const canSave = hasMeaningfulContent || isCommentHtmlMeaningful(editor.getHTML());

    return (
        <div
            className={`comment-composer comment-composer-${mode}`}
            data-comment-composer={mode}
            data-composer-id={composerDomId}
            onKeyDown={handleKeyDown}
        >
            <div className={`comment-composer-header ${mode === 'edit' ? 'comment-composer-header-edit' : ''}`}>
                <div className="comment-composer-context">
                    <div className="comment-composer-label">{mode === 'edit' ? 'Anchored Phrase' : 'Selected Text'}</div>
                    <div className={`comment-composer-anchor-wrap ${mode === 'edit' ? 'comment-composer-anchor-wrap-edit' : ''}`}>
                        <div className="comment-composer-anchor">&ldquo;{anchorText}&rdquo;</div>
                    </div>
                </div>
            </div>

            <div className="comment-composer-category-strip" role="group" aria-label="Comment category">
                {categories.map((category) => {
                    const isSelected = category.id === categoryId;
                    return (
                        <button
                            key={category.id}
                            type="button"
                            className={`comment-category-pill ${isSelected ? 'is-selected' : ''}`}
                            aria-pressed={isSelected}
                            onMouseDown={preventToolbarBlur}
                            onClick={() => {
                                clearEscapeArm();
                                onCategoryChange?.(category.id);
                            }}
                        >
                            <span
                                className="comment-category-pill-dot"
                                style={{ backgroundColor: category.color }}
                                aria-hidden="true"
                            />
                            <span>{category.label}</span>
                        </button>
                    );
                })}
            </div>

            <div className="comment-composer-toolbar" role="toolbar" aria-label="Comment formatting">
                <button
                    className={`comment-composer-tool ${editor.isActive('bold') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => editor.chain().focus().toggleBold().run()}
                    type="button"
                    title="Bold (Ctrl+B)"
                    aria-label="Bold"
                    aria-pressed={editor.isActive('bold')}
                >
                    <IconBold size={15} stroke={2} aria-hidden="true" />
                </button>
                <button
                    className={`comment-composer-tool ${editor.isActive('italic') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => editor.chain().focus().toggleItalic().run()}
                    type="button"
                    title="Italic (Ctrl+I)"
                    aria-label="Italic"
                    aria-pressed={editor.isActive('italic')}
                >
                    <IconItalic size={15} stroke={2} aria-hidden="true" />
                </button>
                <button
                    className={`comment-composer-tool ${editor.isActive('underline') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => editor.chain().focus().toggleUnderline().run()}
                    type="button"
                    title="Underline (Ctrl+U)"
                    aria-label="Underline"
                    aria-pressed={editor.isActive('underline')}
                >
                    <IconUnderline size={15} stroke={2} aria-hidden="true" />
                </button>
                <span className="comment-composer-separator" aria-hidden="true" />
                <button
                    className={`comment-composer-tool ${editor.isActive('bulletList') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => editor.chain().focus().toggleBulletList().run()}
                    type="button"
                    title="Bullet list"
                    aria-label="Bullet list"
                    aria-pressed={editor.isActive('bulletList')}
                >
                    <IconList size={15} stroke={2} aria-hidden="true" />
                </button>
                <button
                    className={`comment-composer-tool ${editor.isActive('orderedList') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => editor.chain().focus().toggleOrderedList().run()}
                    type="button"
                    title="Numbered list"
                    aria-label="Numbered list"
                    aria-pressed={editor.isActive('orderedList')}
                >
                    <IconListNumbers size={15} stroke={2} aria-hidden="true" />
                </button>
            </div>

            <div className="comment-composer-editor">
                <EditorContent editor={editor} />
            </div>

            <div className="comment-composer-actions">
                <span
                    className={`comment-composer-shortcut-hint ${escapeConfirmArmed ? 'is-escape-armed' : ''}`}
                    role={escapeConfirmArmed ? 'status' : undefined}
                    aria-live={escapeConfirmArmed ? 'polite' : undefined}
                >
                    {escapeConfirmArmed
                        ? 'Press Esc again to discard · Ctrl+Enter to save'
                        : 'Ctrl+Enter to save · Esc to cancel'}
                </span>
                <div className="comment-composer-action-buttons">
                    {showCancel && (
                        <button
                            className="comment-composer-cancel"
                            onClick={() => {
                                clearEscapeArm();
                                onCancelRef.current?.();
                            }}
                            type="button"
                        >
                            Cancel
                        </button>
                    )}
                    <button
                        className="comment-composer-save"
                        onClick={handleSave}
                        disabled={!canSave}
                        type="button"
                    >
                        {saveLabel}
                    </button>
                </div>
            </div>
        </div>
    );
}
