import { useCallback, useLayoutEffect, useRef } from 'react';

function getSheetViewport(sheet: HTMLDivElement) {
  const view = sheet.ownerDocument.defaultView;
  const contained = view?.getComputedStyle(sheet).overflowY === 'auto';
  const stickyTop = Number.parseFloat(view?.getComputedStyle(sheet).scrollMarginTop ?? '') || 0;
  return { view, contained, stickyTop };
}

export function getAcademicSheetPosition(sheet: HTMLDivElement | null) {
  if (!sheet) return 0;
  const { contained, stickyTop } = getSheetViewport(sheet);
  return contained ? sheet.scrollTop : Math.max(0, stickyTop - sheet.getBoundingClientRect().top);
}

export function setAcademicSheetPosition(sheet: HTMLDivElement | null, position: number) {
  if (!sheet) return;
  const { view, contained, stickyTop } = getSheetViewport(sheet);
  if (contained) sheet.scrollTop = position;
  else if (position > 0 || getAcademicSheetPosition(sheet) > 0) {
    view?.scrollBy({ top: sheet.getBoundingClientRect().top - stickyTop + position, behavior: 'instant' });
  }
}

/** Keeps the reading position when the same paper changes between pane and document scroll. */
export function useAcademicRecordSheet(viewKey: string, ready: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const positions = useRef<Record<string, number>>({});

  useLayoutEffect(() => {
    const sheet = ref.current;
    if (!sheet || !ready) return;
    let { contained, view } = getSheetViewport(sheet);
    const restorePosition = () => setAcademicSheetPosition(sheet, positions.current[viewKey] ?? 0);
    restorePosition();

    const savePosition = () => {
      if (contained === getSheetViewport(sheet).contained) {
        positions.current[viewKey] = getAcademicSheetPosition(sheet);
      }
    };
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      const next = getSheetViewport(sheet).contained;
      if (next !== contained) {
        contained = next;
        restorePosition();
      }
    }) : null;
    resize?.observe(sheet);
    sheet.addEventListener('scroll', savePosition, { passive: true });
    view?.addEventListener('scroll', savePosition, { passive: true });
    return () => {
      resize?.disconnect();
      sheet.removeEventListener('scroll', savePosition);
      view?.removeEventListener('scroll', savePosition);
    };
  }, [viewKey, ready]);

  const getPosition = useCallback(() => getAcademicSheetPosition(ref.current), []);
  const restore = useCallback((position: number) => {
    positions.current[viewKey] = position;
    setAcademicSheetPosition(ref.current, position);
  }, [viewKey]);
  return { ref, getPosition, restore };
}
