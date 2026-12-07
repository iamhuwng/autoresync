import { useCallback, useState } from 'react';
import type { SyntheticEvent } from 'react';
import type { ListeningV2Highlight } from '../listeningV2Runtime.types';

export interface TextPopoverAnchor {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

export interface SelectionPopoverState {
  readonly anchor: TextPopoverAnchor;
  readonly quote: string;
  readonly ranges: readonly Omit<ListeningV2Highlight, 'id'>[];
}

export function getTextPopoverAnchor(rect?: DOMRect): TextPopoverAnchor {
  return rect
    ? { x: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom }
    : { x: document.documentElement.clientWidth / 2, top: 120, bottom: 120 };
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

function getSelectedHighlightRanges(range: Range): SelectionPopoverState['ranges'] {
  const first = findHighlightNode(range.startContainer);
  const last = findHighlightNode(range.endContainer);
  if (!first || !last) return [];

  const group = first.closest('.lisv2-task-group');
  if (!group || group !== last.closest('.lisv2-task-group')) return [];
  const common = range.commonAncestorContainer;
  const nodes = first === last
    ? [first]
    : Array.from(common instanceof Element ? common.querySelectorAll<HTMLElement>('[data-highlight-node-id]') : []);

  return nodes.flatMap((node) => {
    if (!range.intersectsNode(node) || !node.dataset.highlightNodeId) return [];

    const selected = node.ownerDocument.createRange();
    selected.selectNodeContents(node);
    if (node === first) selected.setStart(range.startContainer, range.startOffset);
    if (node === last) selected.setEnd(range.endContainer, range.endOffset);
    const raw = selected.toString();
    const text = raw.trim();
    if (!text) return [];

    selected.setEnd(selected.startContainer, selected.startOffset);
    selected.setStart(node, 0);
    const start = selected.toString().length + raw.length - raw.trimStart().length;
    return [{ nodeId: node.dataset.highlightNodeId, start, end: start + text.length, text }];
  });
}

export interface UseSelectionHighlightsOptions {
  readonly onAddHighlight: (highlight: ListeningV2Highlight) => void;
  readonly onAddNoteFromQuote: (quote: string, nodeId: string, start: number) => void;
}

export interface UseSelectionHighlightsResult {
  readonly selectionPopover: SelectionPopoverState | null;
  readonly clearSelectionPopover: () => void;
  readonly handleSelectionCapture: (event: SyntheticEvent<HTMLElement>) => void;
  readonly applyHighlight: () => void;
  readonly applyNoteFromSelection: () => void;
}

/**
 * Computes exact DOM Range offsets inside `[data-highlight-node-id]` elements
 * so repeated occurrences of a word highlight the exact occurrence selected.
 */
export function useSelectionHighlights({
  onAddHighlight,
  onAddNoteFromQuote,
}: UseSelectionHighlightsOptions): UseSelectionHighlightsResult {
  const [selectionPopover, setSelectionPopover] = useState<SelectionPopoverState | null>(null);

  const clearSelectionPopover = useCallback(() => {
    setSelectionPopover(null);
  }, []);

  const handleSelectionCapture = useCallback((event: SyntheticEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest('input, textarea, select, button, [contenteditable]')) return;
    const selection = window.getSelection?.();
    if (!selection || selection.isCollapsed) {
      setSelectionPopover(null);
      return;
    }
    const quote = selection.toString().trim();
    if (!quote || selection.rangeCount === 0) {
      setSelectionPopover(null);
      return;
    }

    const range = selection.getRangeAt(0);
    if (!event.currentTarget.contains(range.commonAncestorContainer)) {
      setSelectionPopover(null);
      return;
    }
    const ranges = getSelectedHighlightRanges(range);
    if (ranges.length === 0) {
      setSelectionPopover(null);
      return;
    }

    setSelectionPopover({
      anchor: getTextPopoverAnchor(range.getBoundingClientRect?.()),
      quote,
      ranges,
    });
  }, []);

  const applyHighlight = useCallback(() => {
    if (!selectionPopover) return;
    for (const range of selectionPopover.ranges) {
      onAddHighlight({ ...range, id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` });
    }
    setSelectionPopover(null);
    window.getSelection?.()?.removeAllRanges?.();
  }, [selectionPopover, onAddHighlight]);

  const applyNoteFromSelection = useCallback(() => {
    const first = selectionPopover?.ranges[0];
    if (!selectionPopover || !first) return;
    onAddNoteFromQuote(selectionPopover.quote, first.nodeId, first.start);
    applyHighlight();
  }, [selectionPopover, onAddNoteFromQuote, applyHighlight]);

  return {
    selectionPopover,
    clearSelectionPopover,
    handleSelectionCapture,
    applyHighlight,
    applyNoteFromSelection,
  };
}
