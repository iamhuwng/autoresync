export interface OverlayPosition {
    top: number;
    left: number;
}

export type CommentTooltipPlacement = 'right' | 'left' | 'top' | 'bottom';

export interface CommentTooltipPosition extends OverlayPosition {
    placement: CommentTooltipPlacement;
    /** Pixel offset along the tooltip's facing edge so the arrow points at the mark center. */
    arrowOffset: number;
}

export interface TooltipRect {
    top: number;
    bottom: number;
    left: number;
    right: number;
}

export function getCommentTooltipOverlayPosition(
    markRect: TooltipRect,
    measuredSize?: { width: number; height: number },
    bounds?: { minTop?: number; maxBottom?: number },
): CommentTooltipPosition {
    const tooltipWidth = Math.max(180, Math.min(measuredSize?.width || 280, (typeof window !== 'undefined' ? window.innerWidth : 1280) - 32));
    const tooltipHeight = Math.max(44, Math.min(measuredSize?.height || 96, (typeof window !== 'undefined' ? window.innerHeight : 900) - 32));
    const margin = 12;
    const minTop = Math.max(margin, bounds?.minTop ?? margin);
    const maxBottom = Math.min(
        (typeof window !== 'undefined' ? window.innerHeight : 900) - margin,
        bounds?.maxBottom ?? ((typeof window !== 'undefined' ? window.innerHeight : 900) - margin),
    );
    const gap = 10;
    const verticalCenter = (markRect.top + markRect.bottom) / 2;
    const horizontalCenter = (markRect.left + markRect.right) / 2;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const availableTop = markRect.top - minTop;
    const availableBottom = maxBottom - markRect.bottom;
    const availableRight = vw - markRect.right - margin;
    const availableLeft = markRect.left - margin;

    let placement: CommentTooltipPlacement;
    let position: OverlayPosition;

    // Prefer above/below the hovered phrase so the tooltip doesn't cover neighboring sentences
    // or collide with the right comments column, falling back to left/right when cramped vertically.
    if (availableBottom >= tooltipHeight + gap) {
        placement = 'bottom';
        position = {
            top: markRect.bottom + gap,
            left: horizontalCenter - tooltipWidth / 2,
        };
    } else if (availableTop >= tooltipHeight + gap) {
        placement = 'top';
        position = {
            top: markRect.top - tooltipHeight - gap,
            left: horizontalCenter - tooltipWidth / 2,
        };
    } else if (availableRight >= tooltipWidth + gap) {
        placement = 'right';
        position = {
            top: verticalCenter - tooltipHeight / 2,
            left: markRect.right + gap,
        };
    } else if (availableLeft >= tooltipWidth + gap) {
        placement = 'left';
        position = {
            top: verticalCenter - tooltipHeight / 2,
            left: markRect.left - tooltipWidth - gap,
        };
    } else {
        placement = availableBottom >= availableTop ? 'bottom' : 'top';
        position = placement === 'bottom'
            ? { top: markRect.bottom + gap, left: horizontalCenter - tooltipWidth / 2 }
            : { top: markRect.top - tooltipHeight - gap, left: horizontalCenter - tooltipWidth / 2 };
    }

    const clamped = clampOverlayToViewport(
        position,
        { width: tooltipWidth, height: tooltipHeight },
        margin,
        minTop,
        maxBottom,
    );

    const arrowPadding = 16;
    const arrowOffset = placement === 'top' || placement === 'bottom'
        ? Math.min(
            Math.max(horizontalCenter - clamped.left, arrowPadding),
            Math.max(arrowPadding, tooltipWidth - arrowPadding),
        )
        : Math.min(
            Math.max(verticalCenter - clamped.top, arrowPadding),
            Math.max(arrowPadding, tooltipHeight - arrowPadding),
        );

    return {
        placement,
        arrowOffset: Math.round(arrowOffset),
        ...clamped,
    };
}

export function clampOverlayToViewport(
    position: OverlayPosition,
    size: { width: number; height: number },
    margin: number,
    minTopOverride?: number,
    maxBottomOverride?: number,
): OverlayPosition {
    if (typeof window === 'undefined') {
        return position;
    }

    const minTop = minTopOverride ?? margin;
    const maxBottom = maxBottomOverride ?? (window.innerHeight - margin);
    const maxTop = Math.max(minTop, maxBottom - size.height);
    const maxLeft = Math.max(margin, window.innerWidth - size.width - margin);

    return {
        top: Math.min(Math.max(position.top, minTop), maxTop),
        left: Math.min(Math.max(position.left, margin), maxLeft),
    };
}
