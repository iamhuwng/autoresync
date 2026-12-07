import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialogToastTarget } from '../../../modern/ToastNotification';
import { useFocusTrap } from '../../runtime/hooks/useFocusTrap';
import './anchoredPopover.css';

interface AnchoredPopoverSize {
  readonly width: number;
  readonly height: number;
}

interface AnchoredPopoverPosition {
  readonly top: number;
  readonly left: number;
  readonly placement: 'bottom' | 'top';
  readonly maxHeight: number;
}

export interface AnchoredPopoverProps {
  readonly open: boolean;
  readonly anchorEl?: HTMLElement | null;
  readonly restoreFocusTo?: HTMLElement | null;
  readonly ariaLabel: string;
  readonly className?: string;
  readonly dataTestId?: string;
  readonly focusResetKey?: unknown;
  readonly onClose: () => void;
  /**
   * Optional predicate returning `true` when an outside `pointerdown` target
   * should not dismiss the popover (e.g. clicking another blank pill in the
   * same group to switch directly without close/reopen flicker).
   */
  readonly shouldIgnoreOutsideClick?: (target: EventTarget) => boolean;
  readonly header?: React.ReactNode;
  readonly footer?: React.ReactNode;
  readonly children: React.ReactNode;
}

const DEFAULT_GAP = 8;
const DEFAULT_VIEWPORT_PADDING = 12;
const FALLBACK_POPOVER_WIDTH = 384;
const FALLBACK_POPOVER_HEIGHT = 280;
const MIN_HEIGHT_FOR_FIXED_HEADER_AND_FOOTER = 200;
const BLANK_TRIGGER_SELECTOR = '.lisv2-blank-pill, .lisv2-prim-q-link';

/**
 * Returns true when `target` is inside an enabled blank pill or audit-table Q#
 * trigger that belongs to `allowedInteractionIds` (or any enabled blank trigger
 * when `allowedInteractionIds` is omitted for standalone popover rendering).
 */
export function isBlankPopoverTriggerTarget(
  target: EventTarget,
  allowedInteractionIds?: ReadonlySet<string>,
): boolean {
  if (!(target instanceof Element)) return false;
  const trigger = target.closest<HTMLElement>(BLANK_TRIGGER_SELECTOR);
  if (!trigger) return false;
  if (trigger instanceof HTMLButtonElement && trigger.disabled) return false;
  if (trigger.getAttribute('aria-disabled') === 'true') return false;
  if (!allowedInteractionIds) return true;
  const interactionId =
    trigger.getAttribute('data-interaction-id') ??
    trigger.closest<HTMLElement>('[data-interaction-id]')?.getAttribute('data-interaction-id');
  return Boolean(interactionId && allowedInteractionIds.has(interactionId));
}

/**
 * Computes viewport-clamped floating coordinates for an anchored popover:
 * defaults below the anchor with an 8px gap, flips above when below overflows
 * and more room exists above, and clamps within 12px viewport padding.
 */
export function computeAnchoredPopoverPosition(
  anchorRect: Pick<DOMRectReadOnly, 'top' | 'bottom' | 'left'>,
  popoverSize: AnchoredPopoverSize,
  viewport: AnchoredPopoverSize,
  options?: { readonly gap?: number; readonly padding?: number },
): AnchoredPopoverPosition {
  const gap = options?.gap ?? DEFAULT_GAP;
  const padding = options?.padding ?? DEFAULT_VIEWPORT_PADDING;

  const viewportWidth = Math.max(0, viewport.width);
  const viewportHeight = Math.max(0, viewport.height);
  const viewportMaxHeight = Math.max(0, viewportHeight - padding * 2);
  const maxWidth = Math.max(0, viewportWidth - padding * 2);
  const effectiveWidth = Math.min(Math.max(0, popoverSize.width), maxWidth);

  const spaceBelow = Math.min(viewportMaxHeight, viewportHeight - anchorRect.bottom - gap - padding);
  const spaceAbove = Math.min(viewportMaxHeight, anchorRect.top - gap - padding);

  const shouldFlipAbove = popoverSize.height > spaceBelow && spaceAbove > spaceBelow;
  const placement: 'bottom' | 'top' = shouldFlipAbove ? 'top' : 'bottom';

  const availableHeight = shouldFlipAbove ? spaceAbove : spaceBelow;
  const maxHeight = availableHeight > 0 ? availableHeight : viewportMaxHeight;
  const effectiveHeight = Math.min(popoverSize.height, maxHeight);
  const desiredTop = shouldFlipAbove ? anchorRect.top - gap - effectiveHeight : anchorRect.bottom + gap;
  const top = Math.max(padding, Math.min(desiredTop, viewportHeight - padding - effectiveHeight));

  const maxLeft = Math.max(padding, viewportWidth - padding - effectiveWidth);
  const left = Math.max(padding, Math.min(anchorRect.left, maxLeft));

  return {
    top: Math.round(top),
    left: Math.round(left),
    placement,
    maxHeight: Math.round(maxHeight),
  };
}

function supportsNativePopover(): boolean {
  return (
    typeof HTMLElement !== 'undefined' &&
    Object.hasOwn(HTMLElement.prototype, 'popover') &&
    typeof HTMLElement.prototype.showPopover === 'function' &&
    typeof HTMLElement.prototype.hidePopover === 'function'
  );
}

function resolvePortalTarget(anchorEl: HTMLElement | null | undefined): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  if (anchorEl && anchorEl.isConnected) {
    const studioRoot = anchorEl.closest<HTMLElement>('.lisv2-studio-root');
    if (studioRoot) return studioRoot;
  }
  const studioRoot = document.querySelector<HTMLElement>('.lisv2-studio-root');
  if (studioRoot) return studioRoot;
  return document.body;
}

function readViewport() {
  const { visualViewport } = window;
  return {
    width: visualViewport?.width ?? (document.documentElement.clientWidth || window.innerWidth),
    height: visualViewport?.height ?? (document.documentElement.clientHeight || window.innerHeight),
    top: visualViewport?.offsetTop ?? 0,
    left: visualViewport?.offsetLeft ?? 0,
  };
}

function measurePopoverNaturalSize(
  el: HTMLElement,
  scrollArea: HTMLElement | null,
  viewport: AnchoredPopoverSize,
): AnchoredPopoverSize {
  const rect = el.getBoundingClientRect();
  const fallbackWidth = Math.min(
    FALLBACK_POPOVER_WIDTH,
    Math.max(0, viewport.width - DEFAULT_VIEWPORT_PADDING * 2),
  );
  const width = el.offsetWidth || rect.width || fallbackWidth;
  const contentOverflow = scrollArea ? scrollArea.scrollHeight - scrollArea.clientHeight : 0;
  const height = el.offsetHeight
    ? el.offsetHeight + Math.max(0, contentOverflow, el.scrollHeight - el.clientHeight)
    : rect.height || FALLBACK_POPOVER_HEIGHT;

  return { width, height };
}

type PopoverLayoutState =
  | { readonly mode: 'centered'; readonly placement: 'center' }
  | {
      readonly mode: 'anchored';
      readonly placement: 'bottom' | 'top';
      readonly top: number;
      readonly left: number;
      readonly maxHeight: number;
      readonly maxWidth: number;
    };

const CENTERED_LAYOUT: PopoverLayoutState = {
  mode: 'centered',
  placement: 'center',
};

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function useTopLayerPopover(
  open: boolean,
  containerRef: React.RefObject<HTMLDivElement | null>,
  portalTarget: HTMLElement | null,
): void {
  // Promote to top layer using the native Popover API (manual mode) when supported,
  // preserving controlled React dismissal and falling back cleanly to fixed z-index.
  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    const el = containerRef.current;
    if (!el || !el.isConnected || !supportsNativePopover()) return;

    el.setAttribute('popover', 'manual');
    try {
      el.showPopover();
    } catch {
      // A closed native popover is hidden by the user-agent stylesheet.
      el.removeAttribute('popover');
      return;
    }

    return () => {
      if (!el.isConnected) return;
      try {
        el.hidePopover();
      } catch {
        // Ignore if already hidden or detached
      }
    };
  }, [open, containerRef, portalTarget]);
}

function useAnchoredPosition(
  open: boolean,
  anchorEl: HTMLElement | null | undefined,
  containerRef: React.RefObject<HTMLDivElement | null>,
  scrollRef: React.RefObject<HTMLDivElement | null>,
  contentRef: React.RefObject<HTMLDivElement | null>,
): PopoverLayoutState {
  const anchorElRef = useRef(anchorEl);
  anchorElRef.current = anchorEl;
  const [layout, setLayout] = useState<PopoverLayoutState>(CENTERED_LAYOUT);

  const updatePosition = useCallback(() => {
    const popoverEl = containerRef.current;
    const currentAnchor = anchorElRef.current;
    if (!popoverEl || !currentAnchor || !currentAnchor.isConnected) {
      setLayout((prev) => (prev.mode === 'centered' ? prev : CENTERED_LAYOUT));
      return;
    }

    const viewport = readViewport();
    const anchorRect = currentAnchor.getBoundingClientRect();
    const popoverSize = measurePopoverNaturalSize(popoverEl, scrollRef.current, viewport);
    const position = computeAnchoredPopoverPosition({
      top: anchorRect.top - viewport.top,
      bottom: anchorRect.bottom - viewport.top,
      left: anchorRect.left - viewport.left,
    }, popoverSize, viewport);
    const next = {
      ...position,
      top: position.top + viewport.top,
      left: position.left + viewport.left,
      maxWidth: Math.max(0, viewport.width - DEFAULT_VIEWPORT_PADDING * 2),
    };

    setLayout((prev) => {
      if (
        prev.mode === 'anchored' &&
        prev.placement === next.placement &&
        prev.top === next.top &&
        prev.left === next.left &&
        prev.maxHeight === next.maxHeight &&
        prev.maxWidth === next.maxWidth
      ) {
        return prev;
      }
      return { mode: 'anchored', ...next };
    });
  }, [containerRef, scrollRef]);

  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    if (containerRef.current) containerRef.current.scrollTop = 0;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    updatePosition();

    const handleViewportChange = (event: Event) => {
      if (event.type === 'scroll' && event.target instanceof Node &&
          containerRef.current?.contains(event.target)) return;
      updatePosition();
    };
    window.addEventListener('scroll', handleViewportChange, { capture: true, passive: true });
    window.addEventListener('resize', handleViewportChange, { passive: true });
    window.visualViewport?.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('scroll', handleViewportChange);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updatePosition());
      if (containerRef.current) observer.observe(containerRef.current);
      if (contentRef.current) observer.observe(contentRef.current);
      if (anchorEl && anchorEl.isConnected) observer.observe(anchorEl);
    }

    return () => {
      window.removeEventListener('scroll', handleViewportChange, { capture: true });
      window.removeEventListener('resize', handleViewportChange);
      window.visualViewport?.removeEventListener('resize', handleViewportChange);
      window.visualViewport?.removeEventListener('scroll', handleViewportChange);
      observer?.disconnect();
    };
  }, [open, anchorEl, containerRef, scrollRef, contentRef, updatePosition]);

  return layout;
}

export const AnchoredPopover: React.FC<AnchoredPopoverProps> = ({
  open,
  anchorEl,
  restoreFocusTo,
  ariaLabel,
  className,
  dataTestId,
  focusResetKey,
  onClose,
  shouldIgnoreOutsideClick,
  header,
  footer,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const shouldIgnoreOutsideClickRef = useRef(shouldIgnoreOutsideClick);
  shouldIgnoreOutsideClickRef.current = shouldIgnoreOutsideClick;

  const anchorElRef = useRef(anchorEl);
  anchorElRef.current = anchorEl;

  const effectiveRestoreFocusTo =
    restoreFocusTo !== undefined ? restoreFocusTo : anchorEl ?? null;
  const editorFocusTarget = anchorEl?.closest<HTMLElement>('[contenteditable="true"]');
  const auditFocusTarget = anchorEl?.closest('.lisv2-keys-audit')
    ?.querySelector<HTMLElement>('.lisv2-prim-collapse-toggle');
  const portalTarget = open ? resolvePortalTarget(anchorEl) : null;

  useTopLayerPopover(open, containerRef, portalTarget);
  const layout = useAnchoredPosition(open, anchorEl, containerRef, scrollRef, contentRef);
  useDialogToastTarget(containerRef, open);
  useFocusTrap({
    active: open,
    containerRef,
    onClose,
    restoreFocusTo: effectiveRestoreFocusTo,
    fallbackFocusTo: editorFocusTarget ?? auditFocusTarget,
    // Tiptap can detach a removed pill after the React cleanup runs.
    deferRestoreFocus: Boolean(editorFocusTarget),
    focusResetKey: focusResetKey !== undefined ? focusResetKey : children,
  });

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const root = containerRef.current;
      const target = event.target;
      if (!root || !(target instanceof Node)) return;
      if (root.contains(target)) return;
      const currentAnchor = anchorElRef.current;
      if (currentAnchor && currentAnchor.isConnected && currentAnchor.contains(target)) return;
      if (shouldIgnoreOutsideClickRef.current?.(target)) return;
      onCloseRef.current();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleTriggerClick = (event: MouseEvent) => {
      const { target } = event;
      if (!(target instanceof Node) || anchorElRef.current?.contains(target)) return;
      if (!shouldIgnoreOutsideClickRef.current?.(target)) return;
      const focused = document.activeElement;
      // Inline pills suppress mousedown's default focus transfer to preserve the editor caret.
      // Blur before their click handler updates the interaction and its onChange callback.
      if (focused instanceof HTMLElement && containerRef.current?.contains(focused)) {
        focused.blur();
      }
    };
    document.addEventListener('click', handleTriggerClick, true);
    return () => document.removeEventListener('click', handleTriggerClick, true);
  }, [open]);

  if (!portalTarget) return null;

  const dialogStyle: React.CSSProperties | undefined =
    layout.mode === 'anchored'
      ? {
          top: `${layout.top}px`,
          left: `${layout.left}px`,
          maxHeight: `${layout.maxHeight}px`,
          maxWidth: `${layout.maxWidth}px`,
        }
      : undefined;

  const dialogNode = (
    <div
      ref={containerRef}
      role="dialog"
      aria-label={ariaLabel}
      className={className ? `lisv2-anchored-popover ${className}` : 'lisv2-anchored-popover'}
      data-testid={dataTestId}
      data-positioned={layout.mode}
      data-placement={layout.placement}
      data-compact={layout.mode === 'anchored' && layout.maxHeight < MIN_HEIGHT_FOR_FIXED_HEADER_AND_FOOTER ? '' : undefined}
      style={dialogStyle}
      tabIndex={-1}
    >
      <div className="lisv2-anchored-popover-content">
        {header}
        <div ref={scrollRef} className="lisv2-anchored-popover-scroll">
          <div ref={contentRef} className="lisv2-anchored-popover-body">{children}</div>
        </div>
        {footer}
      </div>
    </div>
  );

  return createPortal(dialogNode, portalTarget);
};
