import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'button',
  '[href]',
  'input',
  'select',
  'summary',
  'textarea',
  '[tabindex]',
].join(', ');

function getTabStops(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.matches(':disabled, input[type="hidden"]') || element.closest('[hidden], [inert]')) {
      return false;
    }
    const closedDisclosure = element.closest('details:not([open])');
    if (closedDisclosure && element !== closedDisclosure.querySelector('summary')) return false;
    return element.tabIndex >= 0 ||
      (element.matches('details > summary:first-of-type') && !element.hasAttribute('tabindex'));
  });
}

export interface UseFocusTrapOptions {
  readonly active: boolean;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
  readonly fallbackFocusTo?: HTMLElement | null;
  readonly deferRestoreFocus?: boolean;
  readonly focusResetKey?: unknown;
}

/**
 * Traps Tab/Shift+Tab inside an open dialog/sheet, closes on Escape,
 * and restores focus to the triggering element when dismissed.
 */
export function useFocusTrap({
  active,
  containerRef,
  onClose,
  restoreFocusTo,
  fallbackFocusTo,
  deferRestoreFocus = false,
  focusResetKey,
}: UseFocusTrapOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const restoreOptions = useRef({ restoreFocusTo, fallbackFocusTo, deferRestoreFocus });
  if (active) restoreOptions.current = { restoreFocusTo, fallbackFocusTo, deferRestoreFocus };

  useEffect(() => {
    if (!active) return;
    const previousFocus = document.activeElement;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const root = containerRef.current;
      if (!root) return;
      if (event.target instanceof Element && !root.contains(event.target) &&
          event.target.closest('[role="dialog"], dialog')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusables = getTabStops(root);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const currentIndex = focusables.findIndex((element) => element === document.activeElement);

      if (event.shiftKey) {
        if (currentIndex <= 0) {
          event.preventDefault();
          last.focus();
        }
      } else if (currentIndex === -1 || currentIndex === focusables.length - 1) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const options = restoreOptions.current;
      const restoreFocus = () => {
        const target = [options.restoreFocusTo, options.fallbackFocusTo, previousFocus]
          .find((element): element is HTMLElement => element instanceof HTMLElement &&
            element.isConnected && !element.matches(':disabled') && !element.closest('[hidden], [inert]'));
        target?.focus({ preventScroll: true });
      };
      if (options.deferRestoreFocus) {
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) restoreFocus();
        });
      } else {
        restoreFocus();
      }
    };
  }, [active, containerRef]);

  useEffect(() => {
    const root = containerRef.current;
    if (!active || !root || root.contains(document.activeElement)) return;
    (getTabStops(root)[0] ?? root).focus({ preventScroll: true });
  }, [active, containerRef, focusResetKey]);
}
