import { useEffect, useId, useRef } from 'react';

export const CONNECTOR_UNDERLINE_CLEARANCE_PX = 3;

interface CommentConnectorBridgeProps {
    /** Container wrapping the two-column `.wgp-layout` desk */
    layoutRef: React.RefObject<HTMLElement | null>;
    /** Active focused comment id OR pending draft comment id */
    activeId: string | null;
    /** Whether the active target is a pending unsaved composer */
    isPending?: boolean;
    /** Responsive desktop flag sourced from `useScreenSize().isDesktop` */
    isDesktop?: boolean;
    /** Only visible when Comments tab is active and viewMode === 'marked' */
    visible: boolean;
}

function escapeAttrValue(value: string): string {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        return CSS.escape(value);
    }
    return value.replace(/["\\]/g, '\\$&');
}

/**
 * Resolves the exact terminal client rect of a comment highlight (including
 * multi-line wrapped spans and marks split across multiple DOM nodes by adjacent marks),
 * picking the rect with greatest `bottom`, then greatest `right`, and rejecting
 * zero-width or zero-height rects.
 */
function resolveLastMarkRect(elements: HTMLElement[]): DOMRect | null {
    let best: DOMRect | null = null;

    const consider = (rect: DOMRect) => {
        if (rect.width <= 0 || rect.height <= 0) {
            return;
        }
        if (
            !best
            || rect.bottom > best.bottom
            || (rect.bottom === best.bottom && rect.right > best.right)
        ) {
            best = rect;
        }
    };

    for (const el of elements) {
        const clientRects = typeof el.getClientRects === 'function' ? Array.from(el.getClientRects()) : [];
        let addedValidClientRect = false;
        for (const rect of clientRects) {
            if (rect.width > 0 && rect.height > 0) {
                consider(rect);
                addedValidClientRect = true;
            }
        }
        if (!addedValidClientRect) {
            const box = el.getBoundingClientRect();
            consider(box);
        }
    }

    return best;
}

/**
 * Draws a smooth, 60fps Forest Sage hairline from the exact bottom-right corner
 * (+3px underline clearance) of the active essay highlight to the essay card edge,
 * then curves across the column gap into the focused CommentCard / Composer.
 *
 * Uses a React `useId()`-scoped `userSpaceOnUse` gradient fading subtly across the
 * essay paper (0.30) and crisply stepping up to 0.72 across the column gap, with a
 * solid-stroke fallback when `startX >= edgeX` or `x1 === x2`.
 */
export default function CommentConnectorBridge({
    layoutRef,
    activeId,
    isPending = false,
    isDesktop = true,
    visible,
}: CommentConnectorBridgeProps) {
    const rawGradientId = useId();
    const gradientId = `wgp-conn-grad-${rawGradientId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

    const svgRef = useRef<SVGSVGElement | null>(null);
    const pathRef = useRef<SVGPathElement | null>(null);
    const leftDotRef = useRef<SVGCircleElement | null>(null);
    const rightDotRef = useRef<SVGCircleElement | null>(null);
    const gradientRef = useRef<SVGLinearGradientElement | null>(null);
    const stopPaperEndRef = useRef<SVGStopElement | null>(null);
    const stopGapStartRef = useRef<SVGStopElement | null>(null);

    useEffect(() => {
        const svg = svgRef.current;
        const path = pathRef.current;
        const leftDot = leftDotRef.current;
        const rightDot = rightDotRef.current;
        const gradient = gradientRef.current;
        const stopPaperEnd = stopPaperEndRef.current;
        const stopGapStart = stopGapStartRef.current;
        const layout = layoutRef.current;

        const hide = () => {
            if (svg) svg.style.opacity = '0';
            if (path) path.setAttribute('d', '');
        };

        if (!visible || !isDesktop || !activeId || !layout || !svg || !path || !leftDot || !rightDot) {
            hide();
            return;
        }

        const prefersReducedMotion = typeof window !== 'undefined'
            && typeof window.matchMedia === 'function'
            && Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches);

        if (prefersReducedMotion) {
            svg.style.transition = 'none';
        } else {
            svg.style.transition = '';
        }

        let rafId: number | null = null;
        let settleRafId: number | null = null;
        let lastPathD = '';
        let disposed = false;
        let observedCardEl: HTMLElement | null = null;
        let resizeObserver: ResizeObserver | null = null;

        const updateGeometry = (): string => {
            rafId = null;
            if (disposed || !isDesktop) {
                return '';
            }

            const editorPane = layout.querySelector('#essay-editor-container') as HTMLElement | null;
            const commentViewport = layout.querySelector('[data-comments-viewport="true"]') as HTMLElement | null;
            if (!editorPane || !commentViewport) {
                hide();
                lastPathD = '';
                return '';
            }

            const escapedId = escapeAttrValue(activeId);
            const markNodes = isPending
                ? Array.from(editorPane.querySelectorAll<HTMLElement>(
                    `.pending-comment-preview[data-pending-comment-id="${escapedId}"]`,
                ))
                : Array.from(editorPane.querySelectorAll<HTMLElement>(`[data-comment-id="${escapedId}"]`));

            const cardEl = isPending
                ? (commentViewport.querySelector(`[data-pending-comment-id="${escapedId}"]`) as HTMLElement | null)
                : (commentViewport.querySelector(`[data-comment-id="${escapedId}"]`) as HTMLElement | null);

            if (resizeObserver && cardEl !== observedCardEl) {
                if (observedCardEl) {
                    resizeObserver.unobserve(observedCardEl);
                }
                observedCardEl = cardEl;
                if (cardEl) {
                    resizeObserver.observe(cardEl);
                }
            }

            const lastMarkRect = resolveLastMarkRect(markNodes);
            if (!lastMarkRect || !cardEl) {
                hide();
                lastPathD = '';
                return '';
            }

            const layoutRect = layout.getBoundingClientRect();
            const editorRect = editorPane.getBoundingClientRect();
            const viewportRect = commentViewport.getBoundingClientRect();
            const cardRect = cardEl.getBoundingClientRect();

            const toolbarEl = editorPane.querySelector('.essay-editor-toolbar-shell') as HTMLElement | null;
            const editorVisibleTop = toolbarEl ? toolbarEl.getBoundingClientRect().bottom - 4 : editorRect.top + 4;

            // Anchor at the exact bottom-right corner (+3px underline clearance) of the active highlight's terminal rect
            const markAnchorViewportY = lastMarkRect.bottom + CONNECTOR_UNDERLINE_CLEARANCE_PX;
            const cardAnchorViewportY = Math.min(cardRect.top + 22, (cardRect.top + cardRect.bottom) / 2);

            const markVisible = lastMarkRect.bottom >= editorVisibleTop
                && lastMarkRect.top <= editorRect.bottom - 4;
            const cardVisible = cardAnchorViewportY >= viewportRect.top + 4
                && cardAnchorViewportY <= viewportRect.bottom - 4;

            if (!markVisible || !cardVisible || cardRect.left <= editorRect.right - 2) {
                hide();
                lastPathD = '';
                return '';
            }

            const editorCard = layout.querySelector('.wgp-editor-card') as HTMLElement | null;
            const editorCardRect = editorCard ? editorCard.getBoundingClientRect() : editorRect;
            const commentsCard = layout.querySelector('.wgp-comments-card') as HTMLElement | null;
            const commentsCardRect = commentsCard ? commentsCard.getBoundingClientRect() : null;

            const minStartX = editorRect.left - layoutRect.left;
            const edgeX = editorCardRect.right - layoutRect.left;
            const rawStartX = lastMarkRect.right - layoutRect.left;
            const startX = Math.max(minStartX, Math.min(rawStartX, edgeX));
            const startY = markAnchorViewportY - layoutRect.top;

            const endX = cardRect.left - layoutRect.left;
            const endY = cardAnchorViewportY - layoutRect.top;

            if (endX <= edgeX + 2) {
                hide();
                lastPathD = '';
                return '';
            }

            // Center the vertical Bezier inside the gap between `.wgp-editor-card` and `.wgp-comments-card`
            // (falling back to `commentViewport` or `cardRect.left`), then finish with a short horizontal tail into the card.
            const railLeftViewport = commentsCardRect && commentsCardRect.width > 0
                ? commentsCardRect.left
                : (viewportRect.width > 0 ? viewportRect.left : cardRect.left);
            const railLeftX = railLeftViewport - layoutRect.left;
            const gapRightX = railLeftX > edgeX + 1.5 && railLeftX <= endX
                ? railLeftX
                : endX;
            const midX = (edgeX + gapRightX) / 2;

            const segments: string[] = [`M ${startX.toFixed(1)} ${startY.toFixed(1)}`];
            if (edgeX > startX + 1.5) {
                segments.push(`L ${edgeX.toFixed(1)} ${startY.toFixed(1)}`);
            }
            segments.push(
                `C ${midX.toFixed(1)} ${startY.toFixed(1)}, ${midX.toFixed(1)} ${endY.toFixed(1)}, ${gapRightX.toFixed(1)} ${endY.toFixed(1)}`,
            );
            if (endX > gapRightX + 1.5) {
                segments.push(`L ${endX.toFixed(1)} ${endY.toFixed(1)}`);
            }

            const d = segments.join(' ');

            // Configure userSpaceOnUse gradient (paper 0.30 -> gap 0.72) with solid fallback when startX >= edgeX or x1 === x2
            const useSolidFallback = startX >= edgeX || Math.abs(endX - startX) < 0.5 || !gradient || !stopPaperEnd || !stopGapStart;
            if (useSolidFallback) {
                path.setAttribute('stroke', 'var(--wgp-accent, #3f6a58)');
                path.setAttribute('stroke-opacity', '0.72');
            } else {
                const transitionRatio = Math.max(0, Math.min(1, (edgeX - startX) / (endX - startX)));
                const pct = `${(transitionRatio * 100).toFixed(2)}%`;
                gradient.setAttribute('x1', startX.toFixed(1));
                gradient.setAttribute('y1', '0');
                gradient.setAttribute('x2', endX.toFixed(1));
                gradient.setAttribute('y2', '0');
                stopPaperEnd.setAttribute('offset', pct);
                stopGapStart.setAttribute('offset', pct);
                path.setAttribute('stroke', `url(#${gradientId})`);
                path.removeAttribute('stroke-opacity');
            }

            path.setAttribute('d', d);
            leftDot.setAttribute('cx', startX.toFixed(1));
            leftDot.setAttribute('cy', startY.toFixed(1));
            rightDot.setAttribute('cx', endX.toFixed(1));
            rightDot.setAttribute('cy', endY.toFixed(1));
            svg.style.opacity = '1';
            lastPathD = d;
            return d;
        };

        const schedule = () => {
            if (disposed || rafId !== null) return;
            rafId = window.requestAnimationFrame(() => {
                updateGeometry();
            });
        };

        const startSettleTracking = (maxDurationMs = 420) => {
            if (settleRafId !== null) {
                window.cancelAnimationFrame(settleRafId);
                settleRafId = null;
            }
            if (prefersReducedMotion) {
                updateGeometry();
                return;
            }

            const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
            let stableFrames = 0;
            let prevD = updateGeometry();

            const step = () => {
                if (disposed) return;
                const nextD = updateGeometry();
                if (nextD === prevD) {
                    stableFrames += 1;
                } else {
                    stableFrames = 0;
                    prevD = nextD;
                }
                const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
                if (stableFrames < 4 && elapsed < maxDurationMs) {
                    settleRafId = window.requestAnimationFrame(step);
                } else {
                    settleRafId = null;
                }
            };

            settleRafId = window.requestAnimationFrame(step);
        };

        const editorPane = layout.querySelector('#essay-editor-container');
        const commentViewport = layout.querySelector('[data-comments-viewport="true"]');
        const proseMirror = editorPane?.querySelector('.ProseMirror') ?? null;

        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(() => {
                schedule();
            });
            resizeObserver.observe(layout);
            if (editorPane) resizeObserver.observe(editorPane);
            if (proseMirror) resizeObserver.observe(proseMirror);
            if (commentViewport) resizeObserver.observe(commentViewport);
        }

        startSettleTracking();

        document.addEventListener('scroll', schedule, { passive: true, capture: true });
        window.addEventListener('resize', schedule, { passive: true });
        layout.addEventListener('transitionend', schedule, { passive: true });

        let mutationObserver: MutationObserver | null = null;
        if (typeof MutationObserver !== 'undefined') {
            mutationObserver = new MutationObserver(() => {
                schedule();
            });
            const mutationOptions: MutationObserverInit = {
                childList: true,
                subtree: true,
                characterData: true,
                attributes: true,
                attributeFilter: [
                    'class',
                    'style',
                    'data-comment-id',
                    'data-correction',
                    'data-correction-id',
                    'data-correction-text',
                    'data-pending-comment-id',
                ],
            };
            if (editorPane) {
                mutationObserver.observe(editorPane, mutationOptions);
            }
            if (commentViewport) {
                mutationObserver.observe(commentViewport, mutationOptions);
            }
        }

        if (typeof document !== 'undefined' && document.fonts && typeof document.fonts.ready?.then === 'function') {
            void document.fonts.ready.then(() => {
                if (!disposed && lastPathD !== undefined) {
                    schedule();
                }
            });
        }

        return () => {
            disposed = true;
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            if (settleRafId !== null) window.cancelAnimationFrame(settleRafId);
            document.removeEventListener('scroll', schedule, true);
            window.removeEventListener('resize', schedule);
            layout.removeEventListener('transitionend', schedule);
            mutationObserver?.disconnect();
            resizeObserver?.disconnect();
            observedCardEl = null;
        };
    }, [activeId, gradientId, isDesktop, isPending, layoutRef, visible]);

    return (
        <svg
            ref={svgRef}
            className="wgp-connector-bridge"
            aria-hidden="true"
            style={{ opacity: 0 }}
        >
            <defs>
                <linearGradient
                    ref={gradientRef}
                    id={gradientId}
                    gradientUnits="userSpaceOnUse"
                    x1="0"
                    y1="0"
                    x2="1"
                    y2="0"
                >
                    <stop offset="0%" stopColor="var(--wgp-accent, #3f6a58)" stopOpacity="0.30" />
                    <stop ref={stopPaperEndRef} offset="50%" stopColor="var(--wgp-accent, #3f6a58)" stopOpacity="0.30" />
                    <stop ref={stopGapStartRef} offset="50%" stopColor="var(--wgp-accent, #3f6a58)" stopOpacity="0.72" />
                    <stop offset="100%" stopColor="var(--wgp-accent, #3f6a58)" stopOpacity="0.72" />
                </linearGradient>
            </defs>
            <path
                ref={pathRef}
                className="wgp-connector-path"
                fill="none"
            />
            <circle ref={leftDotRef} className="wgp-connector-dot" r="2.75" />
            <circle ref={rightDotRef} className="wgp-connector-dot" r="2.75" />
        </svg>
    );
}
