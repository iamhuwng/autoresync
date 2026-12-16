function getVisibleViewportLane(
    viewportRect: DOMRect,
    paddingTop: number,
    paddingBottom: number,
) {
    const viewportTop = typeof window !== 'undefined'
        ? window.visualViewport?.offsetTop ?? 0
        : 0;
    const viewportHeight = typeof window !== 'undefined'
        ? window.visualViewport?.height ?? window.innerHeight
        : viewportRect.height;
    const viewportBottom = viewportTop + viewportHeight;

    const top = Math.max(viewportRect.top + paddingTop, viewportTop + paddingTop);
    const bottom = Math.min(viewportRect.bottom - paddingBottom, viewportBottom - paddingBottom);

    return {
        top,
        bottom,
        height: Math.max(bottom - top, 0),
    };
}

export function getVisibleRailLaneBounds({
    viewportElement,
    paddingTop = 0,
    paddingBottom = 0,
}: {
    viewportElement: HTMLElement;
    paddingTop?: number;
    paddingBottom?: number;
}) {
    return getVisibleViewportLane(
        viewportElement.getBoundingClientRect(),
        paddingTop,
        paddingBottom,
    );
}

/**
 * Computes zero-clipping alignment for the Comments rail:
 * - Never uses negative `translateY` (which previously clipped comments above `scrollTop = 0`).
 * - Aligns the focused comment's header vertically with `anchorViewportTop` using native
 *   `scrollTop` when the card sits below the target, and an optional non-negative `topSpacer`
 *   only when the card is near the top of the list and the clicked essay mark is lower down.
 */
export function computeRailScrollAlignment({
    viewportElement,
    headerElement,
    fitElement,
    anchorViewportTop,
    paddingTop,
    paddingBottom,
    currentTopSpacer = 0,
}: {
    viewportElement: HTMLElement;
    headerElement: HTMLElement;
    fitElement?: HTMLElement | null;
    anchorViewportTop: number;
    paddingTop: number;
    paddingBottom: number;
    currentTopSpacer?: number;
}): { scrollTop: number; topSpacer: number } {
    const viewportRect = viewportElement.getBoundingClientRect();
    const headerRect = headerElement.getBoundingClientRect();
    const fittingElement = fitElement ?? headerElement;
    const fitRect = fittingElement.getBoundingClientRect();
    const fitHeight = fitRect.height || fittingElement.offsetHeight || 0;
    const headerHeight = headerRect.height || headerElement.offsetHeight || 0;
    const headerOffsetWithinFit = headerRect.top - fitRect.top;

    const { top: visibleTop, bottom: visibleBottom } = getVisibleViewportLane(
        viewportRect,
        paddingTop,
        paddingBottom,
    );

    const minHeaderTop = visibleTop + headerOffsetWithinFit;
    const maxHeaderTop = visibleBottom - Math.max(fitHeight - headerOffsetWithinFit, headerHeight);
    const desiredHeaderViewportTop = maxHeaderTop >= minHeaderTop
        ? Math.min(Math.max(anchorViewportTop, minHeaderTop), maxHeaderTop)
        : minHeaderTop;

    // Header's natural Y inside the scrollable content (removing any current topSpacer).
    const currentHeaderContentTop =
        (headerRect.top - viewportRect.top) + viewportElement.scrollTop - currentTopSpacer;
    const desiredOffsetFromViewportTop = desiredHeaderViewportTop - viewportRect.top;
    const rawNeededScrollTop = currentHeaderContentTop - desiredOffsetFromViewportTop;

    if (rawNeededScrollTop >= 0) {
        const maxScrollTop = Math.max(0, viewportElement.scrollHeight - viewportElement.clientHeight);
        return {
            scrollTop: Math.min(Math.round(rawNeededScrollTop), maxScrollTop || Math.round(rawNeededScrollTop)),
            topSpacer: 0,
        };
    }

    // Card sits higher than the clicked essay anchor: push down cleanly with a non-negative spacer
    // capped so the card remains completely visible inside the viewport lane.
    const maxSafeSpacer = Math.max(0, Math.round(maxHeaderTop - minHeaderTop));
    const desiredSpacer = Math.min(Math.round(Math.abs(rawNeededScrollTop)), maxSafeSpacer);

    return {
        scrollTop: 0,
        topSpacer: desiredSpacer,
    };
}

export function revealRailItemInViewport({
    viewportElement,
    itemElement,
    paddingTop = 0,
    paddingBottom = 0,
}: {
    viewportElement: HTMLElement;
    itemElement: HTMLElement;
    paddingTop?: number;
    paddingBottom?: number;
}) {
    const viewportRect = viewportElement.getBoundingClientRect();
    const itemRect = itemElement.getBoundingClientRect();
    const { top: visibleTop, bottom: visibleBottom } = getVisibleViewportLane(
        viewportRect,
        paddingTop,
        paddingBottom,
    );

    if (itemRect.top < visibleTop) {
        viewportElement.scrollTop = Math.max(0, viewportElement.scrollTop + (itemRect.top - visibleTop));
        return;
    }

    if (itemRect.bottom > visibleBottom) {
        viewportElement.scrollTop = Math.max(0, viewportElement.scrollTop + (itemRect.bottom - visibleBottom));
    }
}
