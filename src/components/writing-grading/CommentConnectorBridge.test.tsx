import React, { useRef } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CommentConnectorBridge, { CONNECTOR_UNDERLINE_CLEARANCE_PX } from './CommentConnectorBridge';

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
    return {
        x: left,
        y: top,
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        toJSON: () => ({}),
    } as DOMRect;
}

function Harness({
    activeId,
    isPending = false,
    isDesktop = true,
    visible = true,
    withCommentsCard = true,
    withUnrelatedPending = false,
}: {
    activeId: string | null;
    isPending?: boolean;
    isDesktop?: boolean;
    visible?: boolean;
    withCommentsCard?: boolean;
    withUnrelatedPending?: boolean;
}) {
    const layoutRef = useRef<HTMLDivElement | null>(null);
    return (
        <div ref={layoutRef} data-testid="layout">
            <div className="wgp-editor-card" data-testid="editor-card">
                <div id="essay-editor-container" data-testid="editor-pane">
                    <div className="ProseMirror" data-testid="prosemirror">
                        <span data-comment-id="c-1" data-testid="mark-c1">
                            multi-line commented phrase
                        </span>
                        {withUnrelatedPending && (
                            <span className="pending-comment-preview" data-pending-comment-id="other-pending" data-testid="mark-other-pending">
                                unrelated pending
                            </span>
                        )}
                    </div>
                </div>
            </div>
            {withCommentsCard ? (
                <div className="wgp-comments-card" data-testid="comments-card">
                    <div data-comments-viewport="true" data-testid="comment-viewport">
                        <article data-comment-id="c-1" data-testid="card-c1">
                            Comment card
                        </article>
                        {withUnrelatedPending && (
                            <div data-pending-comment-id="pending-missing" data-testid="card-pending-missing">
                                Pending composer
                            </div>
                        )}
                    </div>
                </div>
            ) : (
                <div data-comments-viewport="true" data-testid="comment-viewport">
                    <article data-comment-id="c-1" data-testid="card-c1">
                        Comment card
                    </article>
                </div>
            )}
            <CommentConnectorBridge
                layoutRef={layoutRef}
                activeId={activeId}
                isPending={isPending}
                isDesktop={isDesktop}
                visible={visible}
            />
        </div>
    );
}

describe('CommentConnectorBridge', () => {
    beforeEach(() => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            return window.setTimeout(() => cb(performance.now()), 0) as unknown as number;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            window.clearTimeout(id);
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('anchors at terminal max (bottom, right) rect with +3px underline clearance, useId gradient, and gap-centered Bezier via .wgp-comments-card', async () => {
        const { container, getByTestId } = render(<Harness activeId="c-1" />);

        const layout = getByTestId('layout');
        const editorCard = getByTestId('editor-card');
        const editorPane = getByTestId('editor-pane');
        const mark = getByTestId('mark-c1');
        const commentsCard = getByTestId('comments-card');
        const viewport = getByTestId('comment-viewport');
        const card = getByTestId('card-c1');

        vi.spyOn(layout, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 1280, 700));
        vi.spyOn(editorCard, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        vi.spyOn(editorPane, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        // Out-of-order rects + zero-width rect: max (bottom, right) is (80..260, bottom=214)
        vi.spyOn(mark, 'getClientRects').mockReturnValue([
            makeRect(80, 190, 180, 24),
            makeRect(520, 150, 260, 24),
            makeRect(90, 190, 120, 24),
            makeRect(400, 250, 0, 24), // rejected zero-width rect
        ] as unknown as DOMRectList);
        vi.spyOn(commentsCard, 'getBoundingClientRect').mockReturnValue(makeRect(864, 100, 420, 700));
        vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(makeRect(864, 120, 420, 640));
        vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(makeRect(876, 260, 396, 120));

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
        });

        const svg = container.querySelector('.wgp-connector-bridge') as SVGSVGElement;
        const path = container.querySelector('.wgp-connector-path') as SVGPathElement;
        const grad = container.querySelector('linearGradient') as SVGLinearGradientElement;
        const [leftDot, rightDot] = Array.from(container.querySelectorAll<SVGCircleElement>('.wgp-connector-dot'));

        expect(CONNECTOR_UNDERLINE_CLEARANCE_PX).toBe(3);
        expect(svg.style.opacity).toBe('1');
        // Bottom-right corner of terminal rect + 3px clearance: (260-40, 214+3-100) = (220.0, 117.0)
        expect(leftDot.getAttribute('cx')).toBe('220.0');
        expect(leftDot.getAttribute('cy')).toBe('117.0');
        // Right dot at card left edge (876-40=836.0), card top+22 (282-100=182.0)
        expect(rightDot.getAttribute('cx')).toBe('836.0');
        expect(rightDot.getAttribute('cy')).toBe('182.0');
        // Gap is 800..824 (midX = 812.0), plus horizontal tail 824..836 into the card
        expect(path.getAttribute('d')).toBe(
            'M 220.0 117.0 L 800.0 117.0 C 812.0 117.0, 812.0 182.0, 824.0 182.0 L 836.0 182.0',
        );
        expect(grad.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
        expect(path.getAttribute('stroke')).toBe(`url(#${grad.id})`);
    });

    it('falls back to solid stroke when startX >= edgeX and falls back to commentViewport when .wgp-comments-card is absent', async () => {
        const { container, getByTestId } = render(<Harness activeId="c-1" withCommentsCard={false} />);

        const layout = getByTestId('layout');
        const editorCard = getByTestId('editor-card');
        const editorPane = getByTestId('editor-pane');
        const mark = getByTestId('mark-c1');
        const viewport = getByTestId('comment-viewport');
        const card = getByTestId('card-c1');

        vi.spyOn(layout, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 1280, 700));
        vi.spyOn(editorCard, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        vi.spyOn(editorPane, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        // Mark right edge touches or exceeds essay card right edge (840)
        vi.spyOn(mark, 'getClientRects').mockReturnValue([makeRect(720, 180, 125, 24)] as unknown as DOMRectList);
        vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(makeRect(864, 120, 420, 640));
        vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(makeRect(872, 220, 400, 120));

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
        });

        const path = container.querySelector('.wgp-connector-path') as SVGPathElement;
        expect(path.getAttribute('stroke')).toBe('var(--wgp-accent, #3f6a58)');
        expect(path.getAttribute('stroke-opacity')).toBe('0.72');
        expect(path.getAttribute('d')).toContain('C 812.0 107.0, 812.0 142.0, 824.0 142.0 L 832.0 142.0');
    });

    it('uses strict exact-ID matching for pending previews and hides when isDesktop is false', async () => {
        const { container, getByTestId, rerender } = render(
            <Harness activeId="pending-missing" isPending withUnrelatedPending />,
        );

        const layout = getByTestId('layout');
        const editorCard = getByTestId('editor-card');
        const editorPane = getByTestId('editor-pane');
        const otherPending = getByTestId('mark-other-pending');
        const viewport = getByTestId('comment-viewport');
        const card = getByTestId('card-pending-missing');

        vi.spyOn(layout, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 1280, 700));
        vi.spyOn(editorCard, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        vi.spyOn(editorPane, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        vi.spyOn(otherPending, 'getClientRects').mockReturnValue([makeRect(200, 180, 140, 24)] as unknown as DOMRectList);
        vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(makeRect(864, 120, 420, 640));
        vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(makeRect(872, 220, 400, 120));

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
        });

        const svg = container.querySelector('.wgp-connector-bridge') as SVGSVGElement;
        expect(svg.style.opacity).toBe('0');

        // Verify isDesktop={false} hides even with valid matching comment mark
        rerender(<Harness activeId="c-1" isDesktop={false} />);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
        });
        expect(svg.style.opacity).toBe('0');
    });

    it('live-tracks position when essay DOM mutates, card resizes, or scrolls, and honors prefers-reduced-motion', async () => {
        let resizeCb: ResizeObserverCallback | null = null;
        const observedNodes = new Set<Element>();
        class MockResizeObserver {
            constructor(cb: ResizeObserverCallback) {
                resizeCb = cb;
            }
            observe(target: Element) {
                observedNodes.add(target);
            }
            unobserve(target: Element) {
                observedNodes.delete(target);
            }
            disconnect() {
                observedNodes.clear();
            }
        }
        vi.stubGlobal('ResizeObserver', MockResizeObserver);

        const matchMediaSpy = vi.fn().mockReturnValue({
            matches: true,
            media: '(prefers-reduced-motion: reduce)',
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        });
        vi.stubGlobal('matchMedia', matchMediaSpy);

        const { container, getByTestId } = render(<Harness activeId="c-1" />);

        const layout = getByTestId('layout');
        const editorCard = getByTestId('editor-card');
        const editorPane = getByTestId('editor-pane');
        const proseMirror = getByTestId('prosemirror');
        const mark = getByTestId('mark-c1');
        const commentsCard = getByTestId('comments-card');
        const viewport = getByTestId('comment-viewport');
        const card = getByTestId('card-c1');

        vi.spyOn(layout, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 1280, 700));
        vi.spyOn(editorCard, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        vi.spyOn(editorPane, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        let markRect = makeRect(200, 160, 140, 24);
        vi.spyOn(mark, 'getClientRects').mockImplementation(() => [markRect] as unknown as DOMRectList);
        vi.spyOn(commentsCard, 'getBoundingClientRect').mockReturnValue(makeRect(864, 100, 420, 700));
        vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(makeRect(864, 120, 420, 640));
        let cardRect = makeRect(872, 220, 400, 120);
        vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() => cardRect);

        // Trigger initial observer callback after mocks are installed
        await act(async () => {
            resizeCb?.([], {} as ResizeObserver);
            await new Promise((resolve) => setTimeout(resolve, 20));
        });

        const svg = container.querySelector('.wgp-connector-bridge') as SVGSVGElement;
        expect(svg.style.transition).toBe('none');
        expect(observedNodes.has(card)).toBe(true);

        const [leftDot, rightDot] = Array.from(container.querySelectorAll<SVGCircleElement>('.wgp-connector-dot'));
        expect(leftDot.getAttribute('cx')).toBe('300.0');
        expect(leftDot.getAttribute('cy')).toBe('87.0');
        expect(rightDot.getAttribute('cy')).toBe('142.0');

        // Simulate card resize shifting card top down
        cardRect = makeRect(872, 260, 400, 160);
        await act(async () => {
            resizeCb?.([], {} as ResizeObserver);
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(rightDot.getAttribute('cy')).toBe('182.0');

        // Simulate essay DOM mutation shifting mark right + down
        markRect = makeRect(290, 204, 140, 24);
        await act(async () => {
            const corr = document.createElement('span');
            corr.setAttribute('data-correction-text', 'added words');
            corr.textContent = '→ added words';
            proseMirror.insertBefore(corr, mark);
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(leftDot.getAttribute('cx')).toBe('390.0');
        expect(leftDot.getAttribute('cy')).toBe('131.0');

        // Simulate scrolling the essay pane upward by 40px
        markRect = makeRect(290, 164, 140, 24);
        await act(async () => {
            editorPane.dispatchEvent(new Event('scroll', { bubbles: false }));
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(leftDot.getAttribute('cy')).toBe('91.0');
    });

    it('hides cleanly when the highlight scrolls outside the visible editor area', async () => {
        const { container, getByTestId } = render(<Harness activeId="c-1" />);

        const layout = getByTestId('layout');
        const editorCard = getByTestId('editor-card');
        const editorPane = getByTestId('editor-pane');
        const mark = getByTestId('mark-c1');
        const commentsCard = getByTestId('comments-card');
        const viewport = getByTestId('comment-viewport');
        const card = getByTestId('card-c1');

        vi.spyOn(layout, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 1280, 700));
        vi.spyOn(editorCard, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        vi.spyOn(editorPane, 'getBoundingClientRect').mockReturnValue(makeRect(40, 100, 800, 700));
        vi.spyOn(mark, 'getClientRects').mockReturnValue([makeRect(200, 70, 120, 24)] as unknown as DOMRectList);
        vi.spyOn(commentsCard, 'getBoundingClientRect').mockReturnValue(makeRect(864, 100, 420, 700));
        vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(makeRect(864, 120, 420, 640));
        vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(makeRect(872, 220, 400, 120));

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
        });

        const svg = container.querySelector('.wgp-connector-bridge') as SVGSVGElement;
        expect(svg.style.opacity).toBe('0');
    });
});
