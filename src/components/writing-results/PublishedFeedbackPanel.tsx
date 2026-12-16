import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RichContent } from '../../core/components/RichContent';
import type { PublishedCommentData, PublishedCorrectionData } from './writingResultSurface';
import { computeRailScrollAlignment, revealRailItemInViewport } from '../writing-grading/annotationRailPosition';
import './writingResultSurface.css';

interface PublishedFeedbackPanelProps {
    comments: PublishedCommentData[];
    corrections: PublishedCorrectionData[];
    selectedFeedbackId?: string | null;
    selectedFeedbackAnchorViewportTop?: number | null;
    selectionRequestKey?: number;
    alignToEssay?: boolean;
    onSelectFeedback?: (feedbackId: string) => void;
    emptyMessage?: string;
    maxHeight?: string;
}

export default function PublishedFeedbackPanel({
    comments,
    corrections,
    selectedFeedbackId = null,
    selectedFeedbackAnchorViewportTop = null,
    selectionRequestKey = 0,
    alignToEssay = false,
    onSelectFeedback,
    emptyMessage = 'No published comments or corrections for this task.',
    maxHeight = 'min(68vh, 720px)',
}: PublishedFeedbackPanelProps) {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const stackRef = useRef<HTMLDivElement | null>(null);
    const feedbackRefs = useRef<Record<string, HTMLElement | null>>({});
    const feedbackHeaderRefs = useRef<Record<string, HTMLDivElement | null>>({});
    const [topSpacer, setTopSpacer] = useState(0);
    const topSpacerRef = useRef(0);

    const sortedComments = useMemo(
        () => comments.slice().sort((left, right) => left.from - right.from),
        [comments],
    );
    const sortedCorrections = useMemo(
        () => corrections.slice().sort((left, right) => left.from - right.from),
        [corrections],
    );
    const hasFeedback = sortedComments.length > 0 || sortedCorrections.length > 0;

    useLayoutEffect(() => {
        if (!selectedFeedbackId) {
            if (topSpacerRef.current !== 0) {
                topSpacerRef.current = 0;
                setTopSpacer(0);
            }
            return;
        }

        const viewportElement = viewportRef.current;
        const selectedFeedbackElement = feedbackRefs.current[selectedFeedbackId];
        const selectedFeedbackHeaderElement = feedbackHeaderRefs.current[selectedFeedbackId] ?? null;

        if (!selectedFeedbackElement || !viewportElement) {
            return;
        }

        if (alignToEssay && selectedFeedbackHeaderElement && selectedFeedbackAnchorViewportTop !== null) {
            const alignment = computeRailScrollAlignment({
                viewportElement,
                headerElement: selectedFeedbackHeaderElement,
                fitElement: selectedFeedbackElement,
                anchorViewportTop: selectedFeedbackAnchorViewportTop,
                paddingTop: 12,
                paddingBottom: 12,
                currentTopSpacer: topSpacerRef.current,
            });
            if (alignment.topSpacer !== topSpacerRef.current) {
                topSpacerRef.current = alignment.topSpacer;
                setTopSpacer(alignment.topSpacer);
            }
            if (typeof viewportElement.scrollTo === 'function') {
                viewportElement.scrollTo({ top: alignment.scrollTop, behavior: 'smooth' });
            } else {
                viewportElement.scrollTop = alignment.scrollTop;
            }
            return;
        }

        if (topSpacerRef.current !== 0) {
            topSpacerRef.current = 0;
            setTopSpacer(0);
        }
        revealRailItemInViewport({
            viewportElement,
            itemElement: selectedFeedbackElement,
            paddingTop: 12,
            paddingBottom: 12,
        });
    }, [alignToEssay, selectedFeedbackAnchorViewportTop, selectedFeedbackId, selectionRequestKey]);

    if (!hasFeedback) {
        return <EmptyPanelMessage message={emptyMessage} />;
    }

    return (
        <div
            ref={viewportRef}
            data-feedback-viewport="true"
            style={{
                maxHeight: alignToEssay ? maxHeight : undefined,
                overflowY: alignToEssay ? 'auto' : undefined,
                paddingRight: alignToEssay ? '0.25rem' : undefined,
            }}
        >
            {alignToEssay && topSpacer > 0 && (
                <div aria-hidden="true" style={{ height: `${topSpacer}px`, flexShrink: 0 }} />
            )}
            <div
                ref={stackRef}
                data-feedback-shifted={alignToEssay && selectedFeedbackId && selectedFeedbackAnchorViewportTop !== null ? 'true' : 'false'}
                data-feedback-stack="true"
                data-top-spacer={String(topSpacer)}
                style={{
                    display: 'grid',
                    gap: '1rem',
                }}
            >
                {sortedComments.length > 0 && (
                    <FeedbackSection title="Comments">
                        {sortedComments.map((comment) => (
                            <PublishedFeedbackCard
                                key={comment.id}
                                id={comment.id}
                                selected={selectedFeedbackId === comment.id}
                                headerLabel={comment.categoryLabel}
                                categoryColor={comment.color}
                                anchorText={comment.anchorText}
                            >
                                <RichContent
                                    content={comment.text}
                                    className="wr-rich-prose"
                                    style={{ color: 'var(--wr-ink, #2f3831)', lineHeight: 1.58, fontSize: '0.88rem' }}
                                />
                            </PublishedFeedbackCard>
                        ))}
                    </FeedbackSection>
                )}

                {sortedCorrections.length > 0 && (
                    <FeedbackSection title="Corrections">
                        {sortedCorrections.map((correction) => (
                            <PublishedFeedbackCard
                                key={correction.id}
                                id={correction.id}
                                selected={selectedFeedbackId === correction.id}
                                headerLabel={correction.label}
                                categoryColor="#2f5b49"
                                anchorText={correction.anchorText}
                            >
                                <div style={{ display: 'grid', gap: '0.35rem', color: 'var(--wr-ink, #2f3831)', fontSize: '0.88rem', lineHeight: 1.55 }}>
                                    <div>
                                        <span style={{ fontSize: '0.74rem', fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--wr-muted, #63685e)', marginRight: '0.45rem' }}>
                                            Replace with
                                        </span>
                                        <strong style={{ color: '#2f5b49' }}>{correction.correctionText || 'No replacement text'}</strong>
                                    </div>
                                </div>
                            </PublishedFeedbackCard>
                        ))}
                    </FeedbackSection>
                )}
            </div>
        </div>
    );

    function PublishedFeedbackCard({
        id,
        selected,
        headerLabel,
        categoryColor,
        anchorText,
        children,
    }: {
        id: string;
        selected: boolean;
        headerLabel: string;
        categoryColor?: string;
        anchorText: string;
        children: React.ReactNode;
    }) {
        const isInteractive = typeof onSelectFeedback === 'function';
        const handleActivate = () => {
            onSelectFeedback?.(id);
        };
        const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
            if (!isInteractive) return;
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleActivate();
            }
        };

        return (
            <article
                ref={(node) => {
                    feedbackRefs.current[id] = node;
                }}
                data-feedback-card-id={id}
                data-highlighted={selected ? 'true' : 'false'}
                role={isInteractive ? 'button' : undefined}
                tabIndex={isInteractive ? 0 : undefined}
                aria-label={isInteractive ? `Locate ${headerLabel}${anchorText ? ` on "${anchorText}"` : ''} in essay` : undefined}
                onClick={isInteractive ? handleActivate : undefined}
                onKeyDown={isInteractive ? handleKeyDown : undefined}
                style={{
                    padding: '0.92rem 1rem',
                    borderRadius: '14px',
                    borderWidth: '1px',
                    borderStyle: 'solid',
                    borderColor: selected ? '#4c6547' : 'var(--wr-border, #e3dfd4)',
                    background: selected ? '#edf3e8' : 'var(--wr-canvas, #faf8f3)',
                    boxShadow: selected ? '0 0 0 2px rgba(76, 101, 71, 0.16), 0 8px 20px rgba(56, 74, 59, 0.08)' : 'none',
                    cursor: isInteractive ? 'pointer' : undefined,
                    transition: 'border-color 0.16s ease, box-shadow 0.16s ease, background-color 0.16s ease',
                }}
            >
                <div
                    ref={(node) => {
                        feedbackHeaderRefs.current[id] = node;
                    }}
                    data-feedback-header-id={id}
                    style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'baseline', marginBottom: '0.4rem', flexWrap: 'wrap' }}
                >
                    <span className="wr-feedback-category">
                        {categoryColor && (
                            <span
                                className="wr-feedback-category-dot"
                                aria-hidden="true"
                                style={{ backgroundColor: categoryColor }}
                            />
                        )}
                        <span>{headerLabel}</span>
                    </span>
                    {anchorText ? (
                        <span style={{ fontSize: '0.78rem', color: 'var(--wr-muted, #63685e)', fontStyle: 'italic' }}>
                            &ldquo;{anchorText}&rdquo;
                        </span>
                    ) : null}
                </div>
                {children}
                {isInteractive && !alignToEssay && (
                    <div style={{ marginTop: '0.55rem', fontSize: '0.76rem', fontWeight: 600, color: '#4c6547' }}>
                        Locate in essay &uarr;
                    </div>
                )}
            </article>
        );
    }
}

function FeedbackSection({
    title,
    children,
}: {
    title: string;
    children: React.ReactNode;
}) {
    return (
        <section style={{ display: 'grid', gap: '0.75rem' }}>
            <div style={{ fontSize: '0.74rem', fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--wr-dim, #77786d)' }}>
                {title}
            </div>
            <div style={{ display: 'grid', gap: '0.75rem' }}>{children}</div>
        </section>
    );
}

function EmptyPanelMessage({
    message,
}: {
    message: string;
}) {
    return (
        <div style={{ padding: '0.95rem', borderRadius: '14px', border: '1px dashed var(--wr-border-strong, #d4cfc2)', background: 'var(--wr-canvas, #faf8f3)', color: 'var(--wr-muted, #63685e)', fontSize: '0.88rem' }}>
            {message}
        </div>
    );
}
