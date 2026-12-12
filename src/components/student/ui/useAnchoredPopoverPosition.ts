import { useCallback, useEffect, useState } from 'react';
import type React from 'react';

export interface UseAnchoredPopoverPositionOptions {
  open: boolean;
  isMobile: boolean;
  anchorRef?: React.RefObject<HTMLElement | null>;
  width: number;
  offsetY?: number;
  viewportPadding?: number;
}

/**
 * Computes viewport-clamped `position: fixed` coordinates directly beneath an anchor trigger
 * button for desktop popovers (SH-8, LB-4, Q75, Q147). Recomputes on resize and scroll.
 */
export function useAnchoredPopoverPosition({
  open,
  isMobile,
  anchorRef,
  width,
  offsetY = 8,
  viewportPadding = 16,
}: UseAnchoredPopoverPositionOptions): React.CSSProperties | undefined {
  const computeStyle = useCallback((): React.CSSProperties | undefined => {
    if (isMobile || typeof window === 'undefined') return undefined;

    const vw = document.documentElement?.clientWidth || 1366;
    const vh = document.documentElement?.clientHeight || 768;
    const clampedWidth = Math.min(width, Math.max(240, vw - viewportPadding * 2));
    const anchor = anchorRef?.current;

    if (!anchor) {
      const top = Math.min(180, Math.max(viewportPadding, Math.round(vh * 0.16)));
      return {
        position: 'fixed',
        top,
        right: viewportPadding,
        width: clampedWidth,
        maxHeight: Math.max(200, vh - top - viewportPadding),
        overflowY: 'auto',
      };
    }

    const rect = anchor.getBoundingClientRect();
    const rawTop = Math.round(rect.bottom + offsetY);
    const maxTop = Math.max(viewportPadding, vh - 220);
    const top = Math.min(Math.max(viewportPadding, rawTop), maxTop);

    // Align popover right edge with trigger right edge when space allows, clamped inside viewport
    const preferredLeft = Math.round(rect.right - clampedWidth);
    const maxLeft = Math.max(viewportPadding, vw - clampedWidth - viewportPadding);
    const left = Math.min(Math.max(viewportPadding, preferredLeft), maxLeft);

    return {
      position: 'fixed',
      top,
      left,
      width: clampedWidth,
      maxHeight: Math.max(200, vh - top - viewportPadding),
      overflowY: 'auto',
    };
  }, [anchorRef, isMobile, offsetY, viewportPadding, width]);

  const [style, setStyle] = useState<React.CSSProperties | undefined>(() =>
    open && !isMobile ? computeStyle() : undefined,
  );

  useEffect(() => {
    if (!open || isMobile) {
      setStyle(undefined);
      return;
    }

    const update = () => setStyle(computeStyle());
    update();

    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('scroll', update, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, isMobile, computeStyle]);

  return style;
}
