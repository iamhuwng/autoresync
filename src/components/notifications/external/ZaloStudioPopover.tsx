import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

/**
 * Floating top-layer Studio Popover adapted to Hocthem's Soft Iris Desk.
 *
 * Interaction architecture (top-layer `popover="manual"`, viewport-flip placement,
 * capture-phase Escape interception, and focus return) is adapted from TavrixUI's
 * `@tavrixui/popover` (MIT License, Copyright (c) 2026 Florian Höller / adfects)
 * and aligned with `modern-web-guidance` (`viewport-aware-dropdowns`,
 * `animate-to-from-top-layer`).
 */

export type StudioCloseReason = 'escape' | 'explicit' | 'outside' | 'scroll';

export interface ZaloStudioPopoverProps {
  readonly open: boolean;
  readonly onClose: (reason: StudioCloseReason) => void;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly ariaLabel: string;
  readonly side?: 'top' | 'bottom';
  readonly align?: 'start' | 'end';
  readonly offset?: number;
  readonly className?: string;
  readonly children: ReactNode;
}

const EXIT_TIMEOUT_MS = 190;
const CLIPPING_OVERFLOW = /^(auto|scroll|hidden|clip)$/;
const FOCUSABLE_SELECTOR = 'a[href], button, input, select, textarea, [tabindex], [contenteditable]:not([contenteditable="false"])';

function supportsNativePopover(): boolean {
  return typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';
}

function showTopLayer(el: HTMLElement) {
  try {
    if (!el.matches(':popover-open')) el.showPopover();
  } catch {
    // Fallback gracefully in environments without full Popover API support (e.g., jsdom).
  }
}

function hideTopLayer(el: HTMLElement) {
  try {
    if (el.isConnected && el.matches(':popover-open')) el.hidePopover();
  } catch {
    // Ignore when already closed or unsupported.
  }
}

function isAnchorClipped(anchor: HTMLElement, rect: DOMRect, vw: number, vh: number) {
  // jsdom has no layout, including when it dispatches scroll events.
  if (rect.width === 0 && rect.height === 0 && /jsdom/i.test(window.navigator.userAgent)) return false;

  const clip = { top: 0, left: 0, right: vw, bottom: vh };
  for (let ancestor = anchor.parentElement; ancestor; ancestor = ancestor.parentElement) {
    const style = window.getComputedStyle(ancestor);
    const [overflowX, overflowY = overflowX] = style.overflow.split(/\s+/);
    const clipsX = CLIPPING_OVERFLOW.test(style.overflowX || overflowX);
    const clipsY = CLIPPING_OVERFLOW.test(style.overflowY || overflowY);
    if (!clipsX && !clipsY) continue;

    const bounds = ancestor.getBoundingClientRect();
    const hasLayoutBox = ancestor.getClientRects().length > 0;
    const left = bounds.left + ancestor.clientLeft;
    const top = bounds.top + ancestor.clientTop;
    if (clipsX) {
      clip.left = Math.max(clip.left, left);
      clip.right = Math.min(clip.right, left + (hasLayoutBox ? ancestor.clientWidth : bounds.width));
    }
    if (clipsY) {
      clip.top = Math.max(clip.top, top);
      clip.bottom = Math.min(clip.bottom, top + (hasLayoutBox ? ancestor.clientHeight : bounds.height));
    }
  }

  return clip.right <= clip.left || clip.bottom <= clip.top ||
    rect.bottom <= clip.top || rect.top >= clip.bottom || rect.right <= clip.left || rect.left >= clip.right;
}

function getTabStops(panel: HTMLElement) {
  const hasLayout = panel.getClientRects().length > 0;
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.matches(':disabled') || element.closest('[hidden], [inert]')) return false;
    if (element.tabIndex < 0 && (element.hasAttribute('tabindex') || !element.hasAttribute('contenteditable'))) {
      return false;
    }
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse' &&
      (!hasLayout || element.getClientRects().length > 0);
  });
}

function placePopover(
  el: HTMLElement,
  anchorRect: DOMRect,
  vw: number,
  vh: number,
  preferredSide: 'top' | 'bottom',
  preferredAlign: 'start' | 'end',
  gap: number,
) {
  const pad = 8;
  const w = el.offsetWidth || Math.min(440, vw - pad * 2);
  const roomTop = anchorRect.top - gap - pad;
  const roomBottom = vh - anchorRect.bottom - gap - pad;
  const minHeight = 160;

  // Pick the side from available space so tab content height never changes it.
  let side: 'top' | 'bottom' = preferredSide;
  if (side === 'top' && roomTop < minHeight && roomBottom > roomTop) {
    side = 'bottom';
  } else if (side === 'bottom' && roomBottom < minHeight && roomTop > roomBottom) {
    side = 'top';
  }

  const room = side === 'top' ? roomTop : roomBottom;
  el.style.maxHeight = `${Math.round(Math.max(minHeight, Math.min(room, vh - pad * 2)))}px`;
  el.style.top = side === 'top' ? 'auto' : `${Math.round(Math.max(pad, anchorRect.bottom + gap))}px`;
  el.style.bottom = side === 'bottom' ? 'auto' : `${Math.round(Math.max(pad, vh - anchorRect.top + gap))}px`;

  let align = preferredAlign;
  let left = align === 'end' ? anchorRect.right - w : anchorRect.left;
  if (align === 'end' && left < pad && anchorRect.left + w <= vw - pad) {
    align = 'start';
    left = anchorRect.left;
  } else if (align === 'start' && left + w > vw - pad && anchorRect.right - w >= pad) {
    align = 'end';
    left = anchorRect.right - w;
  }
  left = Math.min(Math.max(pad, left), Math.max(pad, vw - pad - w));

  el.style.left = `${Math.round(left)}px`;
  el.dataset.side = side;
  el.dataset.align = align;
}

export function ZaloStudioPopover({
  open,
  onClose,
  anchorRef,
  ariaLabel,
  side = 'top',
  align = 'end',
  offset = 8,
  className,
  children,
}: ZaloStudioPopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const [retainForExit, setRetainForExit] = useState(false);
  const nativePopover = supportsNativePopover();
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!nativePopover || !panel) return;

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (open) {
      showTopLayer(panel);
      setRetainForExit(!reduceMotion);
      return;
    }
    if (reduceMotion) {
      hideTopLayer(panel);
      setRetainForExit(false);
      return;
    }

    const finishExit = () => {
      hideTopLayer(panel);
      setRetainForExit(false);
    };
    const handleTransitionEnd = (event: TransitionEvent) => {
      if (event.target === panel && event.propertyName === 'opacity') finishExit();
    };
    panel.addEventListener('transitionend', handleTransitionEnd);
    const timeout = window.setTimeout(finishExit, EXIT_TIMEOUT_MS);
    // Where overlay cannot transition, keep the fading panel in the native top layer until the fade ends.
    if (window.CSS?.supports('overlay', 'auto')) hideTopLayer(panel);

    return () => {
      panel.removeEventListener('transitionend', handleTransitionEnd);
      window.clearTimeout(timeout);
    };
  }, [open, nativePopover]);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!open || !el) return;

    let active = true;
    const updatePosition = () => {
      if (!active) return;
      const anchor = anchorRef.current;
      if (!anchor) return;

      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = window.innerHeight;
      const rect = anchor.getBoundingClientRect();
      if (isAnchorClipped(anchor, rect, vw, vh)) {
        active = false;
        onCloseRef.current('scroll');
        return;
      }
      placePopover(el, rect, vw, vh, side, align, offset);
    };
    updatePosition();

    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition);
    ro?.observe(el);

    return () => {
      active = false;
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      ro?.disconnect();
    };
  }, [open, anchorRef, side, align, offset]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    if (!panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }

    let active = true;
    const handlePointerDown = (event: PointerEvent) => {
      if (!active) return;
      const target = event.target as Node | null;
      if (!panel.contains(target) && !anchorRef.current?.contains(target)) {
        onCloseRef.current('outside');
      }
    };

    // Handle Escape and Tab before the parent modal's keyboard handler.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!active || event.defaultPrevented || (event.key !== 'Escape' && event.key !== 'Tab')) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        onCloseRef.current('escape');
        return;
      }

      const stops = getTabStops(panel);
      if (!stops.length) {
        panel.focus();
        return;
      }
      const current = stops.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey
        ? (current <= 0 ? stops.length - 1 : current - 1)
        : (current + 1) % stops.length;
      stops[next].focus();
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      active = false;
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, anchorRef]);

  if (!open && !(nativePopover && retainForExit)) return null;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={ariaLabel}
      tabIndex={-1}
      inert={!open}
      data-testid="zalo-studio-popover"
      data-side={side}
      data-align={align}
      className={['zalo-studio-popover', !nativePopover && 'is-open', className].filter(Boolean).join(' ')}
      popover={nativePopover ? 'manual' : undefined}
    >
      {children}
    </div>
  );
}
