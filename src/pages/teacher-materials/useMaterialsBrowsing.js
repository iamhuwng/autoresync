import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export function useMaterialsBrowsing({
  contentFilter,
  activeTestTypeId,
  hasLoadedMore = false,
  loadingMore = false,
  onCollapseToFirstPage,
  trackAction,
}) {
  const browseScope = `${contentFilter}:${activeTestTypeId ?? ''}`;
  const [pendingScope, setPendingScope] = useState(null);
  const extendedBrowsing = Boolean(hasLoadedMore || (loadingMore && pendingScope === browseScope));
  const workspaceViewport = useRef(null);
  const resultsViewport = useRef(null);
  const browseAnchor = useRef(null);
  const collapseRef = useRef(onCollapseToFirstPage);
  collapseRef.current = onCollapseToFirstPage;

  const getMaterialsScrollRoot = useCallback(() => {
    const results = resultsViewport.current;
    const resultsCanScroll = results
      && /^(auto|scroll)$/.test(getComputedStyle(results).overflowY)
      && results.scrollHeight > results.clientHeight + 1;
    const viewport = workspaceViewport.current;
    const viewportCanScroll = viewport
      && /^(auto|scroll)$/.test(getComputedStyle(viewport).overflowY)
      && viewport.scrollHeight > viewport.clientHeight + 1;
    return resultsCanScroll
      ? results
      : viewportCanScroll ? viewport : null;
  }, []);

  useLayoutEffect(() => {
    const saved = browseAnchor.current;
    if (!extendedBrowsing || !saved) return;
    browseAnchor.current = null;
    const root = getMaterialsScrollRoot();
    if (root && saved.row.isConnected) {
      const bounds = root.getBoundingClientRect();
      const renderedScale = (root.offsetHeight && bounds.height / root.offsetHeight) || 1;
      const displacement = saved.row.getBoundingClientRect().top - bounds.top - saved.offset;
      root.scrollTop += displacement / renderedScale;
    }
  }, [extendedBrowsing, getMaterialsScrollRoot]);

  useEffect(() => {
    if (!extendedBrowsing) return undefined;
    const findSearchInput = () =>
      workspaceViewport.current?.querySelector('.search-filter-bar__search input') ?? null;

    const resetIfEmpty = () => {
      const search = findSearchInput();
      if (search && search.value.trim()) return;
      browseAnchor.current = null;
      setPendingScope(null);
      collapseRef.current?.();
      const scrollRoot = getMaterialsScrollRoot();
      if (scrollRoot) scrollRoot.scrollTop = 0;
      else if (resultsViewport.current) resultsViewport.current.scrollTop = 0;
      trackAction('teacher_materials_browse_reset', { tab: contentFilter });
    };

    const onPointerDown = (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[role="dialog"], dialog, [popover]')) return;
      if (event.target.closest('.search-filter-bar__search')) return;

      // Keep clicks on rows, tabs, filters, dock actions, and book covers stable during browsing
      // even if an empty search input was focused just beforehand.
      if (event.target.closest('.teacher-materials-catalog, .book-shelf-section')) return;

      // Clicking outside both catalog and book shelf with empty search restores the default
      // 1-column layout and collapses the active tab back to its default first page.
      resetIfEmpty();
    };

    const controller = new AbortController();
    document.addEventListener('pointerdown', onPointerDown, { signal: controller.signal, capture: true });
    return () => controller.abort();
  }, [extendedBrowsing, contentFilter, getMaterialsScrollRoot, trackAction]);

  const enterExtendedBrowsing = (source) => {
    trackAction('teacher_materials_load_more', { tab: contentFilter, testTypeId: activeTestTypeId, source });
    if (extendedBrowsing || !resultsViewport.current) return;

    const root = getMaterialsScrollRoot();
    if (root) {
      const bounds = root.getBoundingClientRect();
      const rows = resultsViewport.current.querySelectorAll('.material-list-row');
      const row = [...rows].find((item) => {
        const rect = item.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      if (row) browseAnchor.current = { row, offset: row.getBoundingClientRect().top - bounds.top };
    }
    setPendingScope(browseScope);
  };

  return { extendedBrowsing, workspaceViewport, resultsViewport, getMaterialsScrollRoot, enterExtendedBrowsing };
}
