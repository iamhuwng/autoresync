import React, { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * Top-layer anchored Answer Key popover for the Listening V2 Import Modal.
 *
 * Adapted from TavrixUI's `@tavrixui/popover` pattern (matching `ZaloStudioPopover`):
 * `popover="manual"` + `showPopover()`/`hidePopover()` with JS viewport-clamped
 * fixed placement, capture-phase Escape + outside-click dismiss, and focus return.
 */

export type PopoverCloseReason = 'escape' | 'explicit' | 'outside' | 'scroll';

export interface ListeningV2AnswerKeyPopoverProps {
  readonly open: boolean;
  readonly onClose: (reason: PopoverCloseReason) => void;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly busy: boolean;
  readonly onChange: (value: string) => void;
}

const EXIT_TIMEOUT_MS = 180;
const FOCUSABLE_SELECTOR = 'button, textarea, input, select, a[href], [tabindex]:not([tabindex="-1"])';

function supportsNativePopover(): boolean {
  return typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';
}

function showTopLayer(el: HTMLElement) {
  try {
    if (!el.matches(':popover-open')) el.showPopover();
  } catch {
    // Graceful fallback in jsdom or browsers without full Popover API support.
  }
}

function hideTopLayer(el: HTMLElement) {
  try {
    if (el.isConnected && el.matches(':popover-open')) el.hidePopover();
  } catch {
    // Ignore when already closed or unsupported.
  }
}

function getTabStops(panel: HTMLElement): HTMLElement[] {
  const hasLayout = panel.getClientRects().length > 0;
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.matches(':disabled') || el.closest('[hidden], [inert]')) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && (!hasLayout || el.getClientRects().length > 0);
  });
}

function placePopover(el: HTMLElement, anchorRect: DOMRect, vw: number, vh: number) {
  const pad = 10;
  const gap = 8;
  const width = el.offsetWidth || Math.min(380, vw - pad * 2);
  const roomBottom = vh - anchorRect.bottom - gap - pad;
  const roomTop = anchorRect.top - gap - pad;
  const minHeight = 180;

  const side: 'bottom' | 'top' = roomBottom < minHeight && roomTop > roomBottom ? 'top' : 'bottom';
  const room = side === 'top' ? roomTop : roomBottom;
  el.style.maxHeight = `${Math.round(Math.max(minHeight, Math.min(room, vh - pad * 2)))}px`;
  el.style.top = side === 'top' ? 'auto' : `${Math.round(Math.max(pad, anchorRect.bottom + gap))}px`;
  el.style.bottom = side === 'bottom' ? 'auto' : `${Math.round(Math.max(pad, vh - anchorRect.top + gap))}px`;

  let left = anchorRect.right - width;
  if (left < pad && anchorRect.left + width <= vw - pad) {
    left = anchorRect.left;
  }
  left = Math.min(Math.max(pad, left), Math.max(pad, vw - pad - width));
  el.style.left = `${Math.round(left)}px`;
  el.dataset.side = side;
}

function usePopoverTopLayer(
  panelRef: RefObject<HTMLDivElement | null>,
  open: boolean,
  nativePopover: boolean,
) {
  const [retainForExit, setRetainForExit] = useState(false);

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
    const onEnd = (event: TransitionEvent) => {
      if (event.target === panel && event.propertyName === 'opacity') finishExit();
    };
    panel.addEventListener('transitionend', onEnd);
    const timeout = window.setTimeout(finishExit, EXIT_TIMEOUT_MS);
    if (window.CSS?.supports?.('overlay', 'auto')) hideTopLayer(panel);
    return () => {
      panel.removeEventListener('transitionend', onEnd);
      window.clearTimeout(timeout);
    };
  }, [open, nativePopover, panelRef]);

  return retainForExit;
}

function usePopoverPositionAndDismiss(
  panelRef: RefObject<HTMLDivElement | null>,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  anchorRef: RefObject<HTMLElement | null>,
  open: boolean,
  onCloseRef: RefObject<(reason: PopoverCloseReason) => void>,
) {
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!open || !el) return;
    const updatePosition = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      placePopover(el, anchor.getBoundingClientRect(), document.documentElement.clientWidth || window.innerWidth, window.innerHeight);
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updatePosition);
    ro?.observe(el);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      ro?.disconnect();
    };
  }, [open, anchorRef, panelRef]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    if (!panel.contains(document.activeElement)) {
      (textareaRef.current ?? panel).focus({ preventScroll: true });
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!panel.contains(target) && !anchorRef.current?.contains(target)) {
        onCloseRef.current?.('outside');
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.key !== 'Escape' && event.key !== 'Tab')) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        onCloseRef.current?.('escape');
        anchorRef.current?.focus({ preventScroll: true });
        return;
      }
      const stops = getTabStops(panel);
      if (!stops.length) { panel.focus(); return; }
      const current = stops.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? (current <= 0 ? stops.length - 1 : current - 1) : (current + 1) % stops.length;
      stops[next]?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, anchorRef, panelRef, textareaRef, onCloseRef]);
}

export const ListeningV2AnswerKeyPopover: React.FC<ListeningV2AnswerKeyPopoverProps> = ({
  open, onClose, anchorRef, label, placeholder, value, busy, onChange,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  const nativePopover = supportsNativePopover();

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const retainForExit = usePopoverTopLayer(panelRef, open, nativePopover);
  usePopoverPositionAndDismiss(panelRef, textareaRef, anchorRef, open, onCloseRef);

  if (!open && !(nativePopover && retainForExit)) return null;

  return (
    <div
      ref={panelRef}
      id="lisv2-answer-key-popover"
      role="dialog"
      aria-label="Answer key"
      tabIndex={-1}
      inert={!open ? true : undefined}
      data-testid="lisv2-inapp-answer-key-popover"
      className={['lisv2-answer-key-popover', !nativePopover && open && 'is-open'].filter(Boolean).join(' ')}
      popover={nativePopover ? 'manual' : undefined}
    >
      <div className="lisv2-answer-key-popover-head">
        <label htmlFor="lisv2-inapp-answer-key" className="lisv2-answer-key-popover-title">
          {label}
        </label>
        <div className="lisv2-import-inline-actions">
          {value.trim().length > 0 && (
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-compact"
              data-testid="lisv2-inapp-answer-key-clear-btn"
              disabled={busy}
              onClick={() => onChange('')}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-primary"
            data-testid="lisv2-inapp-answer-key-done-btn"
            onClick={() => {
              onClose('explicit');
              anchorRef.current?.focus({ preventScroll: true });
            }}
          >
            Done
          </button>
        </div>
      </div>
      <textarea
        ref={textareaRef}
        id="lisv2-inapp-answer-key"
        data-testid="lisv2-inapp-answer-key-input"
        rows={5}
        className="lisv2-studio-textarea lisv2-import-textarea lisv2-import-mono"
        placeholder={placeholder}
        value={value}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
};
