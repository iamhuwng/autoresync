/**
 * AnnotatedEssayReadOnly - PRD-0030 Task 6.2
 * Read-only rendition of legacy compatibility annotations.
 * [GAP-16] MUST reuse renderAnnotatedText() from shared utility.
 * Aligns tooltip and feedback-selection behavior with the published viewer.
 * NO MANTINE.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RichContent } from '../../core/components/RichContent';
import { renderAnnotatedText } from '../../utils/annotationRenderer';
import type { WritingAnnotation } from '../../types/ielts-writing.types';
import {
    getCommentTooltipOverlayPosition,
    type CommentTooltipPlacement,
    type OverlayPosition,
} from '../writing-grading/annotationOverlayPosition';
import './writingResultSurface.css';

interface AnnotatedEssayReadOnlyProps {
    essayText: string;
    annotations: WritingAnnotation[];
    onFeedbackSelect?: (feedbackId: string, anchorViewportTop: number | null) => void;
}

interface TooltipState extends OverlayPosition {
    annotation: WritingAnnotation;
    placement: CommentTooltipPlacement;
    arrowOffset: number;
}

export default function AnnotatedEssayReadOnly({
    essayText,
    annotations,
    onFeedbackSelect,
}: AnnotatedEssayReadOnlyProps) {
    const [tooltip, setTooltip] = useState<TooltipState | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const tooltipRef = useRef<HTMLDivElement | null>(null);
    const overlayPortalRoot = typeof document !== 'undefined'
        ? ((containerRef.current?.closest('dialog') as HTMLElement | null) ?? document.body)
        : null;

    const handleAnnotationClick = useCallback((annotation: WritingAnnotation, anchorElement?: HTMLElement | null) => {
        const anchorRect = anchorElement?.getBoundingClientRect();

        if (!anchorRect) {
            return;
        }

        const position = getCommentTooltipOverlayPosition(anchorRect);
        setTooltip({
            annotation,
            top: position.top,
            left: position.left,
            placement: position.placement,
            arrowOffset: position.arrowOffset,
        });
        onFeedbackSelect?.(annotation.id, anchorRect.top);
    }, [onFeedbackSelect]);

    useEffect(() => {
        if (!tooltip || typeof window === 'undefined') {
            return undefined;
        }

        const dismissTooltip = () => {
            setTooltip(null);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setTooltip(null);
            }
        };
        const handlePointerDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            if (tooltipRef.current?.contains(target)) return;
            if (target.closest('[data-annotation-id]')) return;
            setTooltip(null);
        };

        window.addEventListener('resize', dismissTooltip);
        window.addEventListener('scroll', dismissTooltip, true);
        document.addEventListener('keydown', handleKeyDown);
        document.addEventListener('mousedown', handlePointerDown);

        return () => {
            window.removeEventListener('resize', dismissTooltip);
            window.removeEventListener('scroll', dismissTooltip, true);
            document.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('mousedown', handlePointerDown);
        };
    }, [tooltip]);

    const rendered = renderAnnotatedText(essayText, annotations, {
        readOnly: true,
        onAnnotationClick: handleAnnotationClick,
    });

    return (
        <div ref={containerRef} style={{ position: 'relative' }}>
            <div
                style={{
                    padding: '1.25rem 1.35rem',
                    background: 'var(--wr-surface, #fffefa)',
                    borderRadius: '14px',
                    border: '1px solid var(--wr-border, #e3dfd4)',
                    fontFamily: "Georgia, 'Iowan Old Style', serif",
                    fontSize: '16px',
                    lineHeight: '1.85',
                    color: 'var(--wr-ink, #2f3831)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    minHeight: '150px',
                }}
            >
                {rendered}
            </div>

            {tooltip && (overlayPortalRoot
                ? createPortal(
                    <LegacyAnnotationTooltip tooltip={tooltip} tooltipRef={tooltipRef} />,
                    overlayPortalRoot,
                )
                : <LegacyAnnotationTooltip tooltip={tooltip} tooltipRef={tooltipRef} />)}
        </div>
    );
}

function LegacyAnnotationTooltip({
    tooltip,
    tooltipRef,
}: {
    tooltip: TooltipState;
    tooltipRef: React.RefObject<HTMLDivElement | null>;
}) {
    const { annotation } = tooltip;
    const isCorrection = annotation.type === 'correction';

    return (
        <div
            ref={tooltipRef}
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
                <span className="essay-comment-tooltip-category">
                    {isCorrection ? (annotation.categoryLabel || 'Correction') : (annotation.categoryLabel || 'Comment')}
                </span>
            </div>
            {isCorrection ? (
                <div style={{ display: 'grid', gap: '0.3rem', fontSize: '13px', lineHeight: 1.5 }}>
                    <div style={{ color: '#c8d4c7', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Replace with</div>
                    <div style={{ fontWeight: 600 }}>{annotation.correctionText || 'No replacement text'}</div>
                </div>
            ) : (
                <RichContent
                    content={annotation.commentText || ''}
                    className="essay-comment-tooltip-body wr-rich-prose"
                />
            )}
        </div>
    );
}
