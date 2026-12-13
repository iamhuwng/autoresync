import React, { useCallback, useEffect, useRef } from 'react';
import './MaterialPagination.css';

export default function MaterialPagination({ count, hasMore, loading, scopeKey, onLoadMore, getScrollRoot }) {
  const requested = useRef(null);

  useEffect(() => {
    if (!loading) requested.current = null;
  }, [loading, count, scopeKey, hasMore]);

  const loadMore = useCallback((source) => {
    if (!hasMore || loading || requested.current) return;
    const request = {};
    requested.current = request;
    const result = onLoadMore(source);
    if (typeof result?.then === 'function') {
      const release = () => {
        if (requested.current === request) requested.current = null;
      };
      void result.then(release, release);
    }
  }, [hasMore, loading, onLoadMore]);

  useEffect(() => {
    const getRoot = () => getScrollRoot?.() || document.scrollingElement || document.documentElement;
    const atEnd = (root) => root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
    const modalOpen = () => document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]');
    let lastTop = getRoot().scrollTop;
    const onScroll = (event) => {
      const root = getRoot();
      const pageScroll = event.target === window || event.target === document;
      if (!pageScroll && event.target !== root) return;
      const down = root.scrollTop > lastTop;
      lastTop = root.scrollTop;
      if (down && atEnd(root) && !modalOpen()) loadMore('scroll');
    };
    // A short filtered page or a retry at the boundary may have no scroll travel.
    const onBoundary = (event) => {
      if (event.ctrlKey || event.defaultPrevented) return;
      if (event.type === 'wheel') {
        if (event.deltaY <= 0 || Math.abs(event.deltaX) > event.deltaY) return;
      } else if (!['End', 'PageDown', 'ArrowDown'].includes(event.key)) return;
      const root = getRoot();
      if (!atEnd(root) || modalOpen()) return;
      if (getScrollRoot && !root.contains(event.target)) return;
      for (let node = event.target; node instanceof Element && node !== root; node = node.parentElement) {
        if (node.matches('textarea, select') || (node.scrollHeight > node.clientHeight
          && /auto|scroll/.test(getComputedStyle(node).overflowY))) return;
      }
      loadMore(event.type === 'wheel' ? 'wheel' : 'scroll');
    };
    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    window.addEventListener('scroll', onScroll, { ...options, capture: true });
    window.addEventListener('wheel', onBoundary, options);
    window.addEventListener('keydown', onBoundary, options);
    return () => controller.abort();
  }, [getScrollRoot, loadMore]);

  return loading ? <span className="material-pagination__loading" role="status">Loading more&hellip;</span> : null;
}
