import { useCallback, useRef, type RefObject } from 'react';

// Emphasized decelerate: quick departure, long soft landing.
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
const MOVE_MS = 360;
const ENTER_MS = 260;
const STAGGER_MS = 26;
const STAGGER_LIMIT = 8;

function motionAllowed(element: HTMLElement | null): element is HTMLElement {
  return typeof element?.animate === 'function'
    && element.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: no-preference)').matches === true;
}

/**
 * Browse <-> search workspace motion for the Student Library.
 * The live search console glides (FLIP, never scaled so text and caret stay crisp),
 * then the incoming pane content cascades in. Input stays interactive throughout.
 */
export function useLibraryWorkspaceMotion(
  consoleRef: RefObject<HTMLElement | null>,
  paneRef: RefObject<HTMLElement | null>,
  enteringControlSelector: string,
) {
  const captured = useRef<DOMRect | null>(null);
  const running = useRef<Animation[]>([]);

  const finish = useCallback(() => {
    running.current.forEach((animation) => animation.finish());
    running.current = [];
  }, []);

  const capture = useCallback(() => {
    running.current.forEach((animation) => animation.cancel());
    running.current = [];
    const element = consoleRef.current;
    captured.current = motionAllowed(element) ? element.getBoundingClientRect() : null;
  }, [consoleRef]);

  const play = useCallback((toSearch: boolean) => {
    const before = captured.current;
    captured.current = null;
    const element = consoleRef.current;
    if (!before || !element) return;

    const after = element.getBoundingClientRect();
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    const animations: Animation[] = [];

    if (dx || dy || before.width !== after.width) {
      animations.push(element.animate([
        { transform: `translate(${dx}px, ${dy}px)`, width: `${before.width}px`, zIndex: '1' },
        { transform: 'none', width: `${after.width}px`, zIndex: '1' },
      ], { duration: MOVE_MS, easing: EASE }));
    }

    const control = toSearch
      ? element.ownerDocument.querySelector<HTMLElement>(enteringControlSelector)
      : null;
    if (control) {
      animations.push(control.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        { duration: ENTER_MS, delay: 60, easing: EASE, fill: 'backwards' },
      ));
    }

    const pane = paneRef.current;
    if (pane) {
      // Result rows cascade in search; whole sections settle back in browse.
      const blocks = pane.querySelectorAll<HTMLElement>(
        toSearch ? '.student-lib__results-bar, .student-lib-row' : ':scope > *',
      );
      Array.from(blocks).slice(0, STAGGER_LIMIT).forEach((block, index) => {
        animations.push(block.animate(
          [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
          { duration: ENTER_MS, delay: 60 + index * STAGGER_MS, easing: EASE, fill: 'backwards' },
        ));
      });
    }

    running.current = animations;
  }, [consoleRef, paneRef, enteringControlSelector]);

  return { capture, play, finish };
}
