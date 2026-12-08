import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import {
  READING_V2_HIGHLIGHT_COLORS,
} from '../readingV2RuntimeHighlights';
import { isReadingV2InternalCopyAllowed } from '../hooks/useReadingV2InternalCopyPaste';
import type {
  ReadingV2MarkPopoverState,
  ReadingV2PopoverAnchor,
  ReadingV2SelectionPopoverState,
} from '../hooks/useReadingV2SelectionHighlights';

const COLOR_LABELS: Record<string, string> = {
  '#fff59d': 'Yellow',
  '#b7f7c4': 'Green',
  '#bfe8ff': 'Blue',
};

const VIEWPORT_GUTTER_PX = 8;
const DEFAULT_ESTIMATED_WIDTH_PX = 280;

function computePopoverStyle(anchor: ReadingV2PopoverAnchor, measuredWidth: number): CSSProperties {
  const viewportWidth = typeof document !== 'undefined' ? document.documentElement.clientWidth || 360 : 360;
  const maxWidth = Math.max(120, viewportWidth - VIEWPORT_GUTTER_PX * 2);
  const effectiveWidth = Math.min(measuredWidth > 0 ? measuredWidth : DEFAULT_ESTIMATED_WIDTH_PX, maxWidth);
  const desiredLeft = anchor.x - effectiveWidth / 2;
  const maxLeft = Math.max(VIEWPORT_GUTTER_PX, viewportWidth - effectiveWidth - VIEWPORT_GUTTER_PX);
  const clampedLeft = Math.max(VIEWPORT_GUTTER_PX, Math.min(desiredLeft, maxLeft));
  const placeBelow = anchor.top < 72;
  return {
    left: `${clampedLeft}px`,
    top: `${placeBelow ? anchor.bottom + 8 : Math.max(8, anchor.top - 52)}px`,
  };
}

export interface ReadingV2SelectionPopoversProps {
  readonly selectionPopover: ReadingV2SelectionPopoverState | null;
  readonly markPopover: ReadingV2MarkPopoverState | null;
  readonly activeColor: string;
  readonly onSelectColor: (color: string) => void;
  readonly onApplyHighlight: (color?: string) => void;
  readonly onApplyNote: (color?: string) => void;
  readonly onCopySelection?: (quote: string) => void;
  readonly onEditOrAddMarkNote: () => void;
  readonly onRemoveMark: () => void;
}

export function ReadingV2SelectionPopovers({
  selectionPopover,
  markPopover,
  activeColor,
  onSelectColor,
  onApplyHighlight,
  onApplyNote,
  onCopySelection,
  onEditOrAddMarkNote,
  onRemoveMark,
}: ReadingV2SelectionPopoversProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const activeAnchor = selectionPopover?.anchor ?? markPopover?.anchor ?? null;

  useLayoutEffect(() => {
    const element = popoverRef.current;
    if (!element || !activeAnchor) {
      return;
    }
    const width = element.getBoundingClientRect?.().width ?? 0;
    if (width > 0 && Math.abs(width - measuredWidth) > 1) {
      setMeasuredWidth(width);
    }
  }, [activeAnchor, markPopover, measuredWidth, selectionPopover]);

  if (selectionPopover) {
    const canCopyPassageSelection = Boolean(
      onCopySelection
      && selectionPopover.surface === 'passage'
      && isReadingV2InternalCopyAllowed(selectionPopover.quote),
    );
    return (
      <div
        ref={popoverRef}
        className="reading-v2-runtime__selection-popover"
        data-reading-v2-popover="true"
        data-testid="reading-v2-selection-popover"
        role="toolbar"
        aria-label="Text highlight and note actions"
        style={computePopoverStyle(selectionPopover.anchor, measuredWidth)}
        onMouseDown={(event) => event.preventDefault()}
      >
        <button
          type="button"
          className="reading-v2-runtime__popover-btn reading-v2-runtime__popover-btn--primary"
          onClick={() => onApplyHighlight(activeColor)}
        >
          Highlight
        </button>
        <button
          type="button"
          className="reading-v2-runtime__popover-btn"
          onClick={() => onApplyNote(activeColor)}
        >
          Note
        </button>
        {canCopyPassageSelection ? (
          <button
            type="button"
            className="reading-v2-runtime__popover-btn"
            data-testid="reading-v2-popover-copy-btn"
            aria-label="Copy selected text (up to 5 words)"
            onClick={() => onCopySelection?.(selectionPopover.quote)}
          >
            Copy (≤5w)
          </button>
        ) : null}
        <span className="reading-v2-runtime__popover-divider" aria-hidden="true" />
        <div className="reading-v2-runtime__popover-swatches" role="group" aria-label="Highlight colors">
          {READING_V2_HIGHLIGHT_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              className="reading-v2-runtime__popover-swatch"
              aria-label={`Highlight in ${COLOR_LABELS[color] ?? color}`}
              aria-pressed={activeColor === color}
              style={{ backgroundColor: color }}
              onClick={() => {
                onSelectColor(color);
                onApplyHighlight(color);
              }}
            />
          ))}
        </div>
      </div>
    );
  }

  if (markPopover) {
    return (
      <div
        ref={popoverRef}
        className="reading-v2-runtime__selection-popover"
        data-reading-v2-popover="true"
        data-testid="reading-v2-mark-popover"
        role="toolbar"
        aria-label="Highlight mark actions"
        style={computePopoverStyle(markPopover.anchor, measuredWidth)}
        onMouseDown={(event) => event.preventDefault()}
      >
        <button
          type="button"
          className="reading-v2-runtime__popover-btn"
          onClick={onEditOrAddMarkNote}
        >
          {markPopover.linkedNoteId ? 'Edit Note' : 'Add Note'}
        </button>
        <button
          type="button"
          className="reading-v2-runtime__popover-btn reading-v2-runtime__popover-btn--danger"
          onClick={onRemoveMark}
        >
          Remove
        </button>
      </div>
    );
  }

  return null;
}
