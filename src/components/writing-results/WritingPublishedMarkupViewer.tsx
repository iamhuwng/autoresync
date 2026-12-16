import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Placeholder from '@tiptap/extension-placeholder';
import { RichContent } from '../../core/components/RichContent';
import { convertTextToTipTapJson } from '../../utils/writingTipTapJson';
import type { PublishedCommentData, PublishedCorrectionData, PublishedFeedbackItem } from './writingResultSurface';
import { CommentMark, CorrectionMark, EditorialHighlight } from '../writing-grading/extensions';
import {
    getCommentTooltipOverlayPosition,
    type CommentTooltipPlacement,
    type OverlayPosition,
    type TooltipRect,
} from '../writing-grading/annotationOverlayPosition';
import '../writing-grading/extensions/essayEditorStyles.css';
import '../writing-grading/EssayEditor.css';
import './writingResultSurface.css';

type MarkupViewMode = 'marked' | 'original';

interface WritingPublishedMarkupViewerProps {
    originalEssayText: string;
    markedContent: Record<string, unknown> | null;
    comments: PublishedCommentData[];
    corrections?: PublishedCorrectionData[];
    selectedFeedbackId?: string | null;
    onViewModeChange?: (mode: MarkupViewMode) => void;
    onFeedbackSelect?: (feedbackId: string, anchorViewportTop: number | null) => void;
    forceMarkedRequestKey?: number;
    compact?: boolean;
}

interface TooltipState extends OverlayPosition {
    feedbackId: string;
    placement: CommentTooltipPlacement;
    arrowOffset: number;
    anchorRect: TooltipRect;
}

export default function WritingPublishedMarkupViewer({
    originalEssayText,
    markedContent,
    comments,
    corrections = [],
    selectedFeedbackId = null,
    onViewModeChange,
    onFeedbackSelect,
    forceMarkedRequestKey = 0,
    compact = false,
}: WritingPublishedMarkupViewerProps) {
    const [viewMode, setViewMode] = useState<MarkupViewMode>('marked');
    const [tooltip, setTooltip] = useState<TooltipState | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const tooltipRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (forceMarkedRequestKey > 0) {
            setViewMode('marked');
        }
    }, [forceMarkedRequestKey]);

    const feedbackItemsById = useMemo(
        () => new Map<string, PublishedFeedbackItem>([...comments, ...corrections].map((item) => [item.id, item])),
        [comments, corrections],
    );
    const feedbackItemsByIdRef = useRef(feedbackItemsById);
    const onFeedbackSelectRef = useRef(onFeedbackSelect);
    useEffect(() => {
        feedbackItemsByIdRef.current = feedbackItemsById;
    }, [feedbackItemsById]);
    useEffect(() => {
        onFeedbackSelectRef.current = onFeedbackSelect;
    }, [onFeedbackSelect]);

    const totalFeedbackCount = comments.length + corrections.length;
    const overlayPortalRoot = typeof document !== 'undefined'
        ? ((containerRef.current?.closest('dialog') as HTMLElement | null) ?? document.body)
        : null;

    useEffect(() => {
        onViewModeChange?.(viewMode);
    }, [onViewModeChange, viewMode]);

    useEffect(() => {
        if (!tooltip || typeof window === 'undefined') {
            return undefined;
        }

        const dismissTooltip = () => {
            setTooltip(null);
        };

        window.addEventListener('resize', dismissTooltip);
        window.addEventListener('scroll', dismissTooltip, true);

        return () => {
            window.removeEventListener('resize', dismissTooltip);
            window.removeEventListener('scroll', dismissTooltip, true);
        };
    }, [tooltip]);

    // Re-clamp hover tooltip with real rendered size after mount
    useLayoutEffect(() => {
        if (!tooltip || !tooltipRef.current) return;
        const measured = tooltipRef.current.getBoundingClientRect();
        if (measured.width <= 0 || measured.height <= 0) return;
        const next = getCommentTooltipOverlayPosition(tooltip.anchorRect, {
            width: measured.width,
            height: measured.height,
        });
        if (
            Math.abs(next.top - tooltip.top) > 2
            || Math.abs(next.left - tooltip.left) > 2
            || next.placement !== tooltip.placement
            || Math.abs(next.arrowOffset - tooltip.arrowOffset) > 1
        ) {
            setTooltip((prev) => (prev
                ? {
                    ...prev,
                    top: next.top,
                    left: next.left,
                    placement: next.placement,
                    arrowOffset: next.arrowOffset,
                }
                : prev));
        }
    }, [tooltip?.feedbackId]);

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
            CorrectionMark.configure({ readOnly: true }),
        ],
        content: markedContent || convertTextToTipTapJson(originalEssayText),
        editable: false,
        editorProps: {
            attributes: {
                class: 'essay-editor-content marks-only-mode',
                style: 'white-space: pre-wrap;',
            },
            handleDOMEvents: {
                mouseover: (_view, event) => {
                    const { element, feedbackId } = getFeedbackTarget(event.target);

                    if (!feedbackId || !feedbackItemsByIdRef.current.has(feedbackId) || !element) {
                        setTooltip(null);
                        return false;
                    }

                    const rect = element.getBoundingClientRect();
                    const anchorRect: TooltipRect = {
                        top: rect.top,
                        right: rect.right,
                        bottom: rect.bottom,
                        left: rect.left,
                    };
                    const position = getCommentTooltipOverlayPosition(anchorRect);
                    setTooltip({
                        feedbackId,
                        top: position.top,
                        left: position.left,
                        placement: position.placement,
                        arrowOffset: position.arrowOffset,
                        anchorRect,
                    });
                    return false;
                },
                mouseout: () => {
                    setTooltip(null);
                    return false;
                },
                click: (_view, event) => {
                    const { element, feedbackId } = getFeedbackTarget(event.target);
                    const rect = element?.getBoundingClientRect();

                    if (!feedbackId || !feedbackItemsByIdRef.current.has(feedbackId)) {
                        return false;
                    }

                    const anchorViewportTop = rect ? rect.top : null;
                    onFeedbackSelectRef.current?.(feedbackId, anchorViewportTop);
                    return false;
                },
            },
        },
    });

    useEffect(() => {
        if (!editor) {
            return;
        }

        const nextContent = markedContent || convertTextToTipTapJson(originalEssayText);
        editor.commands.setContent(nextContent, { emitUpdate: false });
    }, [editor, markedContent, originalEssayText]);

    // Persistent multi-span selection highlight across all spans of the selected comment or correction
    useEffect(() => {
        const root = containerRef.current;
        if (!root) return;
        root.querySelectorAll('[data-selected-feedback="true"]').forEach((el) => {
            el.removeAttribute('data-selected-feedback');
        });
        if (!selectedFeedbackId || viewMode !== 'marked') return;
        const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(selectedFeedbackId)
            : selectedFeedbackId.replace(/["\\]/g, '\\$&');
        root.querySelectorAll(`[data-comment-id="${escaped}"], [data-correction-id="${escaped}"]`).forEach((el) => {
            el.setAttribute('data-selected-feedback', 'true');
        });
    }, [selectedFeedbackId, viewMode, markedContent]);

    useEffect(() => {
        if (viewMode === 'original') {
            setTooltip(null);
        }
    }, [viewMode]);

    if (viewMode === 'original') {
        return (
            <div ref={containerRef} className="wr-markup-viewer">
                <div className={`wr-markup-header ${compact ? 'wr-markup-header--compact' : ''}`}>
                    <strong className="wr-markup-title">Original Response</strong>
                    <MarkupToggle value={viewMode} onChange={setViewMode} />
                </div>
                <div className={`wr-markup-body ${compact ? 'wr-markup-body--compact' : ''}`}>
                    <div className="wr-markup-plain">
                        {originalEssayText || 'No essay submitted'}
                    </div>
                </div>
            </div>
        );
    }

    const activeTooltipItem = tooltip ? feedbackItemsById.get(tooltip.feedbackId) || null : null;

    return (
        <div ref={containerRef} className="wr-markup-viewer">
            <div className={`wr-markup-header ${compact ? 'wr-markup-header--compact' : ''}`}>
                <div>
                    <strong className="wr-markup-title">Marked Response</strong>
                    <span className="wr-markup-subtitle">
                        {totalFeedbackCount > 0
                            ? `${totalFeedbackCount} published item${totalFeedbackCount === 1 ? '' : 's'}`
                            : 'No published comments or corrections'}
                    </span>
                </div>
                <MarkupToggle value={viewMode} onChange={setViewMode} />
            </div>

            <div className={`wr-markup-body ${compact ? 'wr-markup-body--compact' : ''}`}>
                {editor ? (
                    <EditorContent editor={editor} className="essay-editor-editable" />
                ) : (
                    <div className="wr-markup-plain">
                        {originalEssayText || 'No essay submitted'}
                    </div>
                )}
            </div>

            {tooltip && activeTooltipItem && (overlayPortalRoot
                ? createPortal(
                    <PublishedFeedbackTooltip
                        ref={tooltipRef}
                        tooltip={tooltip}
                        item={activeTooltipItem}
                    />,
                    overlayPortalRoot,
                )
                : (
                    <PublishedFeedbackTooltip
                        ref={tooltipRef}
                        tooltip={tooltip}
                        item={activeTooltipItem}
                    />
                ))}
        </div>
    );
}

const PublishedFeedbackTooltip = React.forwardRef<HTMLDivElement, {
    tooltip: TooltipState;
    item: PublishedFeedbackItem;
}>(({ tooltip, item }, ref) => (
    <div
        ref={ref}
        className="essay-comment-tooltip"
        data-comment-tooltip="true"
        data-placement={tooltip.placement}
        style={{
            position: 'fixed',
            top: tooltip.top,
            left: tooltip.left,
            zIndex: 9999,
            maxWidth: 320,
            ['--tooltip-arrow-offset' as string]: `${tooltip.arrowOffset}px`,
        }}
    >
        <div className="essay-comment-tooltip-header">
            <span className="essay-comment-tooltip-category">{renderTooltipLabel(item)}</span>
        </div>
        {renderTooltipBody(item)}
    </div>
));

function getFeedbackTarget(target: EventTarget | null) {
    if (!(target instanceof HTMLElement)) {
        return { element: null, feedbackId: null };
    }

    // Clicking the green replacement text explicitly targets the correction even when a comment overlaps
    const replacementTarget = target.closest('.correction-mark-replacement');
    if (replacementTarget) {
        const correctionElement = replacementTarget.closest('[data-correction-id]') as HTMLElement | null;
        if (correctionElement) {
            return {
                element: correctionElement,
                feedbackId: correctionElement.getAttribute('data-correction-id'),
            };
        }
    }

    const commentElement = target.closest('[data-comment-id]') as HTMLElement | null;
    if (commentElement) {
        return {
            element: commentElement,
            feedbackId: commentElement.getAttribute('data-comment-id'),
        };
    }

    const correctionElement = target.closest('[data-correction-id]') as HTMLElement | null;
    if (correctionElement) {
        return {
            element: correctionElement,
            feedbackId: correctionElement.getAttribute('data-correction-id'),
        };
    }

    return { element: null, feedbackId: null };
}

function renderTooltipLabel(item: PublishedFeedbackItem) {
    return item.kind === 'comment' ? item.categoryLabel || 'Comment' : item.label;
}

function renderTooltipBody(item: PublishedFeedbackItem) {
    if (item.kind === 'comment') {
        return (
            <RichContent
                content={item.text}
                className="essay-comment-tooltip-body wr-rich-prose"
            />
        );
    }

    return (
        <div style={{ display: 'grid', gap: '0.3rem', fontSize: '13px', lineHeight: 1.5 }}>
            <div style={{ color: '#c8d4c7', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Original</div>
            <div>{item.anchorText || 'Selection unavailable'}</div>
            <div style={{ color: '#c8d4c7', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', marginTop: '0.2rem' }}>Replace with</div>
            <div style={{ fontWeight: 600 }}>{item.correctionText || 'No replacement text'}</div>
        </div>
    );
}

function MarkupToggle({
    value,
    onChange,
}: {
    value: MarkupViewMode;
    onChange: (value: MarkupViewMode) => void;
}) {
    return (
        <div className="wr-markup-toggle" role="group" aria-label="Essay markup view">
            {(['marked', 'original'] as MarkupViewMode[]).map((option) => {
                const active = value === option;
                return (
                    <button
                        key={option}
                        type="button"
                        aria-pressed={active}
                        className={`wr-markup-toggle-btn ${active ? 'is-active' : ''}`}
                        onClick={() => onChange(option)}
                    >
                        {option === 'marked' ? 'Marked' : 'Original'}
                    </button>
                );
            })}
        </div>
    );
}
