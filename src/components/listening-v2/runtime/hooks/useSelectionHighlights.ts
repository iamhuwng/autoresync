import { useCallback, useState } from 'react';
import type { ListeningV2Highlight } from '../listeningV2Runtime.types';

export interface SelectionPopoverState {
  readonly x: number;
  readonly y: number;
  readonly nodeId: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Merges overlapping or adjacent highlight ranges for the same node
 * so slices never overlap or duplicate text.
 */
export function mergeHighlightsForNode(
  existing: readonly ListeningV2Highlight[],
  incoming: ListeningV2Highlight,
): readonly ListeningV2Highlight[] {
  const others = existing.filter((item) => item.nodeId !== incoming.nodeId);
  const sameNode = [
    ...existing.filter((item) => item.nodeId === incoming.nodeId),
    incoming,
  ].sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: ListeningV2Highlight[] = [];
  for (const current of sameNode) {
    const prev = merged[merged.length - 1];
    if (!prev || current.start > prev.end) {
      merged.push(current);
    } else {
      const nextEnd = Math.max(prev.end, current.end);
      const nextText =
        nextEnd === prev.end
          ? prev.text
          : prev.text + current.text.slice(Math.max(0, prev.end - current.start));
      merged[merged.length - 1] = {
        ...prev,
        end: nextEnd,
        text: nextText,
      };
    }
  }

  return [...others, ...merged];
}

function findHighlightNode(node: Node | null): HTMLElement | null {
  let cursor: Node | null = node;
  while (cursor) {
    if (cursor instanceof HTMLElement && cursor.dataset.highlightNodeId) {
      return cursor;
    }
    cursor = cursor.parentNode;
  }
  return null;
}

export interface UseSelectionHighlightsOptions {
  readonly viewportWidth: number;
  readonly onAddHighlight: (highlight: ListeningV2Highlight) => void;
  readonly onAddNoteFromQuote: (quote: string, nodeId: string, start: number, end: number) => void;
}

export interface UseSelectionHighlightsResult {
  readonly selectionPopover: SelectionPopoverState | null;
  readonly clearSelectionPopover: () => void;
  readonly handleSelectionCapture: () => void;
  readonly applyHighlight: () => void;
  readonly applyNoteFromSelection: () => void;
}

/**
 * Computes exact DOM Range offsets inside `[data-highlight-node]` elements
 * so repeated occurrences of a word highlight the exact occurrence selected.
 */
export function useSelectionHighlights({
  viewportWidth,
  onAddHighlight,
  onAddNoteFromQuote,
}: UseSelectionHighlightsOptions): UseSelectionHighlightsResult {
  const [selectionPopover, setSelectionPopover] = useState<SelectionPopoverState | null>(null);

  const clearSelectionPopover = useCallback(() => {
    setSelectionPopover(null);
  }, []);

  const handleSelectionCapture = useCallback(() => {
    const selection = window.getSelection?.();
    if (!selection || selection.isCollapsed) {
      setSelectionPopover(null);
      return;
    }
    const text = selection.toString().trim();
    if (!text) {
      setSelectionPopover(null);
      return;
    }

    const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const anchorEl = findHighlightNode(range?.startContainer ?? selection.anchorNode);
    const focusEl = findHighlightNode(range?.endContainer ?? selection.focusNode);

    // Require both ends of the selection to be inside the same highlightable node
    if (!anchorEl || (focusEl && focusEl !== anchorEl)) {
      setSelectionPopover(null);
      return;
    }

    const nodeId = anchorEl.dataset.highlightNodeId;
    if (!nodeId) {
      setSelectionPopover(null);
      return;
    }

    const fullText = anchorEl.textContent ?? '';
    let start = -1;
    let end = -1;

    if (range) {
      try {
        const preRange = document.createRange();
        preRange.selectNodeContents(anchorEl);
        preRange.setEnd(range.startContainer, range.startOffset);
        const rawStart = preRange.toString().length;
        const rawSelected = selection.toString();
        const leadingWhitespace = rawSelected.length - rawSelected.trimStart().length;
        const candidateStart = rawStart + leadingWhitespace;
        const candidateEnd = candidateStart + text.length;
        if (
          candidateStart >= 0 &&
          candidateEnd <= fullText.length &&
          fullText.slice(candidateStart, candidateEnd) === text
        ) {
          start = candidateStart;
          end = candidateEnd;
        }
      } catch {
        // Fallback below if Range API is unavailable in synthetic DOM
      }
    }

    if (start < 0) {
      const idx = fullText.indexOf(text);
      if (idx < 0) {
        setSelectionPopover(null);
        return;
      }
      start = idx;
      end = idx + text.length;
    }

    const rect =
      typeof range?.getBoundingClientRect === 'function'
        ? range.getBoundingClientRect()
        : null;
    const rawX = rect ? rect.left + rect.width / 2 : viewportWidth / 2;
    const clampedX = Math.max(96, Math.min(Math.max(96, viewportWidth - 96), rawX));
    const rawY = rect ? rect.top - 10 : 120;
    const clampedY = Math.max(56, rawY);

    setSelectionPopover({
      x: clampedX,
      y: clampedY,
      nodeId,
      start,
      end,
      text,
    });
  }, [viewportWidth]);

  const applyHighlight = useCallback(() => {
    if (!selectionPopover) return;
    onAddHighlight({
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      nodeId: selectionPopover.nodeId,
      start: selectionPopover.start,
      end: selectionPopover.end,
      text: selectionPopover.text,
    });
    setSelectionPopover(null);
    window.getSelection?.()?.removeAllRanges?.();
  }, [selectionPopover, onAddHighlight]);

  const applyNoteFromSelection = useCallback(() => {
    if (!selectionPopover) return;
    onAddNoteFromQuote(
      selectionPopover.text,
      selectionPopover.nodeId,
      selectionPopover.start,
      selectionPopover.end,
    );
    setSelectionPopover(null);
    window.getSelection?.()?.removeAllRanges?.();
  }, [selectionPopover, onAddNoteFromQuote]);

  return {
    selectionPopover,
    clearSelectionPopover,
    handleSelectionCapture,
    applyHighlight,
    applyNoteFromSelection,
  };
}
