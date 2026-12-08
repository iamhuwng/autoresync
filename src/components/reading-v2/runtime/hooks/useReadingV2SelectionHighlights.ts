import { useCallback, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react';
import type { PassageHighlight, ReadingV2RuntimeNote } from '../readingV2Runtime.types';
import {
  captureSelectionHighlightRanges,
  getHighlightNodeKey,
} from '../readingV2RuntimeHighlights';

export interface ReadingV2PopoverAnchor {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

export interface ReadingV2SelectionPopoverState {
  readonly anchor: ReadingV2PopoverAnchor;
  readonly quote: string;
  readonly ranges: readonly PassageHighlight[];
  readonly surface: 'passage' | 'questions';
}

export interface ReadingV2MarkPopoverState {
  readonly anchor: ReadingV2PopoverAnchor;
  readonly highlight: PassageHighlight;
  readonly linkedNoteId: string | null;
}

export function getPopoverAnchorFromRect(rect?: DOMRect): ReadingV2PopoverAnchor {
  if (rect && (rect.width > 0 || rect.height > 0 || rect.top > 0 || rect.left > 0)) {
    return {
      x: rect.left + rect.width / 2,
      top: rect.top,
      bottom: rect.bottom,
    };
  }
  const viewportWidth = typeof document !== 'undefined' ? document.documentElement.clientWidth || 360 : 360;
  return { x: viewportWidth / 2, top: 120, bottom: 120 };
}

export interface UseReadingV2SelectionHighlightsOptions {
  readonly stimulusId: string;
  readonly highlightColor: string;
  readonly highlights: readonly PassageHighlight[];
  readonly notes: readonly ReadingV2RuntimeNote[];
  readonly highlighterActive: boolean;
  readonly isMobile: boolean;
  readonly onAddHighlight: (highlight: PassageHighlight) => void;
  readonly onRemoveHighlight: (highlightId: string) => void;
  readonly onAddNoteFromQuote: (input: {
    readonly quote: string;
    readonly stimulusId: string;
    readonly paragraphAnchorId: string;
    readonly nodeId?: string;
    readonly startOffset?: number;
    readonly endOffset?: number;
  }) => void;
  readonly onEditExistingNote: (noteId: string) => void;
}

export function useReadingV2SelectionHighlights({
  stimulusId,
  highlightColor,
  highlights,
  notes,
  highlighterActive,
  isMobile,
  onAddHighlight,
  onRemoveHighlight,
  onAddNoteFromQuote,
  onEditExistingNote,
}: UseReadingV2SelectionHighlightsOptions) {
  const [selectionPopover, setSelectionPopover] = useState<ReadingV2SelectionPopoverState | null>(null);
  const [markPopover, setMarkPopover] = useState<ReadingV2MarkPopoverState | null>(null);

  const clearPopovers = useCallback(() => {
    setSelectionPopover(null);
    setMarkPopover(null);
  }, []);

  useEffect(() => {
    if (!selectionPopover && !markPopover) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectionPopover(null);
        setMarkPopover(null);
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Element
        && (event.target.closest('[data-reading-v2-popover="true"]')
          || event.target.closest('mark[data-highlight-id]'))
      ) {
        return;
      }
      setSelectionPopover(null);
      setMarkPopover(null);
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [markPopover, selectionPopover]);

  const handleSelectionCapture = useCallback(
    (event: SyntheticEvent<HTMLElement>, surface: 'passage' | 'questions') => {
      if (
        event.target instanceof Element
        && event.target.closest('input, textarea, select, button, [contenteditable], [data-reading-v2-popover="true"]')
      ) {
        return;
      }

      const selection = window.getSelection?.() ?? null;
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        setSelectionPopover(null);
        return;
      }

      const ranges = captureSelectionHighlightRanges(
        selection,
        event.currentTarget,
        {
          stimulusId,
          color: highlightColor,
          surface,
          minLength: 1,
        },
      );
      if (ranges.length === 0) {
        setSelectionPopover(null);
        return;
      }

      const quote = ranges.map((entry) => entry.text.trim()).filter(Boolean).join(' ');
      if (!quote) {
        setSelectionPopover(null);
        return;
      }

      // Preserve instant-highlight mode when desktop Passage highlighter toggle is ON.
      if (surface === 'passage' && highlighterActive && !isMobile) {
        ranges.forEach(onAddHighlight);
        selection.removeAllRanges?.();
        setSelectionPopover(null);
        setMarkPopover(null);
        return;
      }

      const range = selection.getRangeAt(0);
      setMarkPopover(null);
      setSelectionPopover({
        anchor: getPopoverAnchorFromRect(range.getBoundingClientRect?.()),
        quote,
        ranges,
        surface,
      });
    },
    [highlightColor, highlighterActive, isMobile, onAddHighlight, stimulusId],
  );

  const openPopoverForMarkElement = useCallback(
    (target: HTMLElement): boolean => {
      const highlightId = target.dataset.highlightId;
      if (!highlightId) {
        return false;
      }

      const highlight = highlights.find((entry) => entry.id === highlightId);
      if (!highlight) {
        return false;
      }

      const targetKey = getHighlightNodeKey(highlight);
      const linkedNote = notes.find((note) => {
        if ((note.nodeId ?? note.paragraphAnchorId) !== targetKey) {
          return false;
        }
        if (typeof note.startOffset === 'number' && typeof note.endOffset === 'number') {
          return note.startOffset < highlight.endOffset && highlight.startOffset < note.endOffset;
        }
        if (!note.quote) {
          return false;
        }
        return (
          note.quote === highlight.text
          || highlight.text.includes(note.quote)
          || note.quote.includes(highlight.text)
        );
      }) ?? null;

      setSelectionPopover(null);
      setMarkPopover({
        anchor: getPopoverAnchorFromRect(target.getBoundingClientRect?.()),
        highlight,
        linkedNoteId: linkedNote?.id ?? null,
      });
      return true;
    },
    [highlights, notes],
  );

  const handleMarkClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>('mark[data-highlight-id]')
        : null;
      if (!target) {
        return;
      }

      const selection = window.getSelection?.();
      if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
        return;
      }

      if (openPopoverForMarkElement(target)) {
        // Prevent clicking a mark inside a <label> from toggling radio/checkbox inputs.
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [openPopoverForMarkElement],
  );

  const handleMarkKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key !== 'Enter' && event.key !== ' ') {
        return;
      }
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>('mark[data-highlight-id]')
        : null;
      if (!target) {
        return;
      }
      if (openPopoverForMarkElement(target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [openPopoverForMarkElement],
  );

  const applySelectionHighlight = useCallback(
    (overrideColor?: string) => {
      if (!selectionPopover) {
        return;
      }
      const color = overrideColor ?? highlightColor;
      for (const range of selectionPopover.ranges) {
        onAddHighlight({ ...range, color });
      }
      setSelectionPopover(null);
      window.getSelection?.()?.removeAllRanges?.();
    },
    [highlightColor, onAddHighlight, selectionPopover],
  );

  const applyNoteFromSelection = useCallback(
    (overrideColor?: string) => {
      const first = selectionPopover?.ranges[0];
      if (!selectionPopover || !first) {
        return;
      }
      const color = overrideColor ?? highlightColor;
      for (const range of selectionPopover.ranges) {
        onAddHighlight({ ...range, color });
      }
      onAddNoteFromQuote({
        quote: selectionPopover.quote,
        stimulusId: first.stimulusId,
        paragraphAnchorId: first.paragraphAnchorId,
        nodeId: first.nodeId,
        startOffset: first.startOffset,
        endOffset: first.endOffset,
      });
      setSelectionPopover(null);
      window.getSelection?.()?.removeAllRanges?.();
    },
    [highlightColor, onAddHighlight, onAddNoteFromQuote, selectionPopover],
  );

  const removeSelectedMark = useCallback(() => {
    if (!markPopover) {
      return;
    }
    onRemoveHighlight(markPopover.highlight.id);
    setMarkPopover(null);
  }, [markPopover, onRemoveHighlight]);

  const openNoteForSelectedMark = useCallback(() => {
    if (!markPopover) {
      return;
    }
    if (markPopover.linkedNoteId) {
      onEditExistingNote(markPopover.linkedNoteId);
    } else {
      onAddNoteFromQuote({
        quote: markPopover.highlight.text,
        stimulusId: markPopover.highlight.stimulusId,
        paragraphAnchorId: markPopover.highlight.paragraphAnchorId,
        nodeId: markPopover.highlight.nodeId,
        startOffset: markPopover.highlight.startOffset,
        endOffset: markPopover.highlight.endOffset,
      });
    }
    setMarkPopover(null);
  }, [markPopover, onAddNoteFromQuote, onEditExistingNote]);

  return {
    selectionPopover,
    markPopover,
    clearPopovers,
    handleSelectionCapture,
    handleMarkClick,
    handleMarkKeyDown,
    applySelectionHighlight,
    applyNoteFromSelection,
    removeSelectedMark,
    openNoteForSelectedMark,
  };
}
