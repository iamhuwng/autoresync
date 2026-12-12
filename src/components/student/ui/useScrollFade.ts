import { useCallback, useEffect, useState } from 'react';
import type React from 'react';

export interface ScrollFadeState {
  fadeLeft: boolean;
  fadeRight: boolean;
}

/**
 * Computes whether a horizontally scrollable container actually overflows on the left or right,
 * so edge-fade masks appear ONLY when content overflows (HW-7, Q174c).
 */
export function useScrollFade(
  ref: React.RefObject<HTMLElement | null>,
  deps: readonly unknown[] = [],
): ScrollFadeState {
  const [state, setState] = useState<ScrollFadeState>({ fadeLeft: false, fadeRight: false });

  const recompute = useCallback(() => {
    const el = ref.current;
    if (!el) {
      setState({ fadeLeft: false, fadeRight: false });
      return;
    }
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 2) {
      setState((prev) => (prev.fadeLeft || prev.fadeRight ? { fadeLeft: false, fadeRight: false } : prev));
      return;
    }
    const nextLeft = el.scrollLeft > 2;
    const nextRight = el.scrollLeft < maxScroll - 2;
    setState((prev) =>
      prev.fadeLeft === nextLeft && prev.fadeRight === nextRight
        ? prev
        : { fadeLeft: nextLeft, fadeRight: nextRight },
    );
  }, [ref]);

  useEffect(() => {
    const el = ref.current;
    recompute();
    if (!el) return undefined;

    el.addEventListener('scroll', recompute, { passive: true });
    window.addEventListener('resize', recompute, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => recompute());
      observer.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', recompute);
      window.removeEventListener('resize', recompute);
      observer?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recompute, ...deps]);

  return state;
}
