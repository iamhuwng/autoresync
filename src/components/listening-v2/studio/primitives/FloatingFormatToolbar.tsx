import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import type {
  ListeningV2FontSize,
  ListeningV2TextAlign,
} from '../../../../services/listening-v2/listeningV2RichText';
import {
  applyEditorFontSize,
  applyEditorTextAlign,
  clearEditorFormatting,
  getActiveFormattingState,
  toggleEditorMark,
} from './inlineTemplateSchema';
import './floatingFormatToolbar.css';

export interface FloatingFormatToolbarProps {
  readonly editor: Editor;
  readonly visible: boolean;
  readonly formatTick: number;
  readonly toolbarScope: string;
  readonly blankTriggerScope?: string;
  readonly canMakeBlank: boolean;
  readonly onMakeBlank?: () => void;
  readonly onDismiss?: () => void;
}

interface ToolbarPosition {
  readonly top: number;
  readonly left: number;
  readonly placement: 'top' | 'bottom';
}

const GAP_PX = 10;
const EDGE_PADDING_PX = 12;
const FALLBACK_WIDTH = 440;
const FALLBACK_HEIGHT = 40;

const FONT_SIZE_OPTIONS: ReadonlyArray<{
  readonly value: ListeningV2FontSize;
  readonly shortLabel: string;
  readonly ariaLabel: string;
  readonly title: string;
}> = [
  { value: 'sm', shortLabel: 'S', ariaLabel: 'Small text', title: 'Small text' },
  { value: 'md', shortLabel: 'M', ariaLabel: 'Normal text', title: 'Normal text' },
  { value: 'lg', shortLabel: 'L', ariaLabel: 'Large text', title: 'Large text' },
  { value: 'xl', shortLabel: 'XL', ariaLabel: 'Extra large text', title: 'Extra large text' },
];

function computeSelectionRect(editor: Editor): {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
} | null {
  if (editor.isDestroyed) return null;

  // Prefer live DOM Range bounding box when selection lives inside the editor DOM
  const domSel = editor.view.dom.ownerDocument.getSelection?.();
  if (
    domSel
    && domSel.rangeCount > 0
    && domSel.anchorNode
    && editor.view.dom.contains(domSel.anchorNode)
  ) {
    try {
      const rangeRect = domSel.getRangeAt(0).getBoundingClientRect();
      if (rangeRect.width > 0 || rangeRect.height > 0) {
        return {
          top: rangeRect.top,
          bottom: rangeRect.bottom,
          left: rangeRect.left,
          right: rangeRect.right,
        };
      }
    } catch {
      // Fall through to ProseMirror coordsAtPos
    }
  }

  try {
    const { from, to } = editor.state.selection;
    const start = editor.view.coordsAtPos(from);
    const end = editor.view.coordsAtPos(to);
    return {
      top: Math.min(start.top, end.top),
      bottom: Math.max(start.bottom, end.bottom),
      left: Math.min(start.left, end.left),
      right: Math.max(start.right, end.right),
    };
  } catch {
    const editorRect = editor.view.dom.getBoundingClientRect();
    if (editorRect.width > 0 || editorRect.height > 0) {
      return {
        top: editorRect.top,
        bottom: editorRect.bottom,
        left: editorRect.left,
        right: editorRect.right,
      };
    }
    return null;
  }
}

export function computeFloatingToolbarPosition(
  selectionRect: { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number },
  toolbarSize: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
): ToolbarPosition {
  const width = toolbarSize.width > 0 ? toolbarSize.width : FALLBACK_WIDTH;
  const height = toolbarSize.height > 0 ? toolbarSize.height : FALLBACK_HEIGHT;
  const vpW = Math.max(width + EDGE_PADDING_PX * 2, viewport.width || 1024);
  const vpH = Math.max(height + EDGE_PADDING_PX * 2, viewport.height || 768);

  const aboveTop = selectionRect.top - height - GAP_PX;
  const belowTop = selectionRect.bottom + GAP_PX;
  const placement: 'top' | 'bottom' =
    aboveTop >= EDGE_PADDING_PX || belowTop + height > vpH - EDGE_PADDING_PX
      ? 'top'
      : 'bottom';

  const rawTop = placement === 'top' ? aboveTop : belowTop;
  const top = Math.max(EDGE_PADDING_PX, Math.min(rawTop, vpH - height - EDGE_PADDING_PX));

  const centerX = (selectionRect.left + selectionRect.right) / 2;
  const rawLeft = centerX - width / 2;
  const left = Math.max(EDGE_PADDING_PX, Math.min(rawLeft, vpW - width - EDGE_PADDING_PX));

  return { top, left, placement };
}

const AlignIcon: React.FC<{ readonly align: ListeningV2TextAlign }> = ({ align }) => {
  switch (align) {
    case 'left':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <line x1="2" y1="3.5" x2="14" y2="3.5" />
          <line x1="2" y1="6.8" x2="10.5" y2="6.8" />
          <line x1="2" y1="10.1" x2="13" y2="10.1" />
          <line x1="2" y1="13.4" x2="9" y2="13.4" />
        </svg>
      );
    case 'center':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <line x1="2" y1="3.5" x2="14" y2="3.5" />
          <line x1="4" y1="6.8" x2="12" y2="6.8" />
          <line x1="2.5" y1="10.1" x2="13.5" y2="10.1" />
          <line x1="4.5" y1="13.4" x2="11.5" y2="13.4" />
        </svg>
      );
    case 'right':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <line x1="2" y1="3.5" x2="14" y2="3.5" />
          <line x1="5.5" y1="6.8" x2="14" y2="6.8" />
          <line x1="3" y1="10.1" x2="14" y2="10.1" />
          <line x1="7" y1="13.4" x2="14" y2="13.4" />
        </svg>
      );
    case 'justify':
      return (
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <line x1="2" y1="3.5" x2="14" y2="3.5" />
          <line x1="2" y1="6.8" x2="14" y2="6.8" />
          <line x1="2" y1="10.1" x2="14" y2="10.1" />
          <line x1="2" y1="13.4" x2="14" y2="13.4" />
        </svg>
      );
  }
};

export const FloatingFormatToolbar: React.FC<FloatingFormatToolbarProps> = ({
  editor,
  visible,
  formatTick,
  toolbarScope,
  blankTriggerScope,
  canMakeBlank,
  onMakeBlank,
  onDismiss,
}) => {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<ToolbarPosition>({
    top: EDGE_PADDING_PX,
    left: EDGE_PADDING_PX,
    placement: 'top',
  });

  const updatePosition = useCallback(() => {
    if (!visible || editor.isDestroyed) return;
    const selRect = computeSelectionRect(editor);
    if (!selRect) return;
    const barEl = toolbarRef.current;
    const rect = barEl?.getBoundingClientRect();
    setPosition(
      computeFloatingToolbarPosition(
        selRect,
        { width: rect?.width ?? FALLBACK_WIDTH, height: rect?.height ?? FALLBACK_HEIGHT },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [editor, visible]);

  // Promote to top layer via native Popover API ("manual") when available so no
  // container-type / overflow / z-index can clip it, while preserving inline DOM tab order.
  useLayoutEffect(() => {
    const el = toolbarRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!visible || !el) return;
    const supportsNativePopover =
      typeof el.showPopover === 'function' && typeof el.hidePopover === 'function';
    if (supportsNativePopover) {
      el.setAttribute('popover', 'manual');
      try {
        if (!el.matches(':popover-open')) {
          el.showPopover();
        }
      } catch {
        el.removeAttribute('popover');
      }
    }
    return () => {
      // Removing the attribute closes the popover, including on unmount.
      el.removeAttribute('popover');
    };
  }, [visible]);

  useLayoutEffect(() => {
    updatePosition();
  }, [formatTick, canMakeBlank, updatePosition]);

  useEffect(() => {
    if (!visible) return;
    const onViewportChange = () => updatePosition();
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [visible, updatePosition]);

  // Roving tabindex fallback ONLY when native HTML `focusgroup` is unsupported.
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!visible || !bar) return;
    if ('focusGroup' in HTMLElement.prototype) return;

    const getItems = () => Array.from(bar.querySelectorAll<HTMLButtonElement>('button'));
    const items = getItems();
    if (items.length === 0) return;

    // Prefer "Make blank" as the single initial tab stop when present so keyboard
    // Tab from an active text selection lands on Make blank immediately, while
    // ArrowLeft/ArrowRight reach every formatting control in the toolbar.
    const defaultItem = items.find((b) => b === bar.ownerDocument.activeElement)
      ?? items.find((b) => b.dataset.lisv2PrimaryTabstop === 'true') ?? items[0]!;
    items.forEach((b) => {
      b.tabIndex = b === defaultItem ? 0 : -1;
    });

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      const currentItems = getItems();
      if (!(target instanceof HTMLButtonElement) || !currentItems.includes(target)) return;
      currentItems.forEach((b) => {
        b.tabIndex = b === target ? 0 : -1;
      });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const currentItems = getItems();
      const idx = currentItems.findIndex((item) => item === bar.ownerDocument.activeElement);
      if (idx < 0) return;
      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx: number | null = null;
      if (event.key === 'ArrowRight') {
        nextIdx = (idx + (rtl ? -1 : 1) + currentItems.length) % currentItems.length;
      } else if (event.key === 'ArrowLeft') {
        nextIdx = (idx + (rtl ? 1 : -1) + currentItems.length) % currentItems.length;
      } else if (event.key === 'Home') {
        nextIdx = 0;
      } else if (event.key === 'End') {
        nextIdx = currentItems.length - 1;
      }
      if (nextIdx !== null) {
        event.preventDefault();
        currentItems[nextIdx]?.focus();
      }
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, canMakeBlank]);

  if (!visible || editor.isDestroyed) return null;

  const active = getActiveFormattingState(editor);

  const preventFocusSteal = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  return (
    <div
      ref={toolbarRef}
      id={toolbarScope}
      role="toolbar"
      aria-label="Text formatting"
      className="lisv2-float-toolbar"
      data-testid="lisv2-floating-format-toolbar"
      data-placement={position.placement}
      data-lisv2-format-toolbar={toolbarScope}
      style={{ top: `${position.top}px`, left: `${position.left}px` }}
      onKeyDown={(e) => {
        if (e.key === 'Tab' && e.shiftKey) {
          e.preventDefault();
          editor.view.focus();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onDismiss?.();
          editor.commands.focus();
        }
      }}
      {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
    >
      <div role="group" aria-label="Text style" className="lisv2-float-toolbar-group">
        <button
          type="button"
          className="lisv2-float-toolbar-btn"
          aria-label="Bold"
          aria-pressed={active.bold}
          title="Bold (Ctrl+B)"
          data-lisv2-format-control={toolbarScope}
          onMouseDown={preventFocusSteal}
          onClick={() => toggleEditorMark(editor, 'bold')}
        >
          <span className="lisv2-ft-glyph is-bold" aria-hidden="true">B</span>
        </button>
        <button
          type="button"
          className="lisv2-float-toolbar-btn"
          aria-label="Italic"
          aria-pressed={active.italic}
          title="Italic (Ctrl+I)"
          data-lisv2-format-control={toolbarScope}
          onMouseDown={preventFocusSteal}
          onClick={() => toggleEditorMark(editor, 'italic')}
        >
          <span className="lisv2-ft-glyph is-italic" aria-hidden="true">I</span>
        </button>
        <button
          type="button"
          className="lisv2-float-toolbar-btn"
          aria-label="Underline"
          aria-pressed={active.underline}
          title="Underline (Ctrl+U)"
          data-lisv2-format-control={toolbarScope}
          onMouseDown={preventFocusSteal}
          onClick={() => toggleEditorMark(editor, 'underline')}
        >
          <span className="lisv2-ft-glyph is-underline" aria-hidden="true">U</span>
        </button>
        <button
          type="button"
          className="lisv2-float-toolbar-btn"
          aria-label="Strikethrough"
          aria-pressed={active.strike}
          title="Strikethrough (Ctrl+Shift+S)"
          data-lisv2-format-control={toolbarScope}
          onMouseDown={preventFocusSteal}
          onClick={() => toggleEditorMark(editor, 'strike')}
        >
          <span className="lisv2-ft-glyph is-strike" aria-hidden="true">S</span>
        </button>
      </div>

      <span role="separator" aria-orientation="vertical" className="lisv2-float-toolbar-sep" />

      <div role="group" aria-label="Font size" className="lisv2-float-toolbar-group">
        {FONT_SIZE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className="lisv2-float-toolbar-btn lisv2-float-toolbar-size-btn"
            aria-label={opt.ariaLabel}
            aria-pressed={active.fontSize === opt.value}
            title={opt.title}
            data-lisv2-format-control={toolbarScope}
            onMouseDown={preventFocusSteal}
            onClick={() => applyEditorFontSize(editor, opt.value)}
          >
            {opt.shortLabel}
          </button>
        ))}
      </div>

      <span role="separator" aria-orientation="vertical" className="lisv2-float-toolbar-sep" />

      <div role="group" aria-label="Text alignment" className="lisv2-float-toolbar-group">
        {(['left', 'center', 'right', 'justify'] as const).map((align) => {
          const label =
            align === 'justify' ? 'Justify' : `Align ${align}`;
          return (
            <button
              key={align}
              type="button"
              className="lisv2-float-toolbar-btn"
              aria-label={label}
              aria-pressed={active.align === align}
              title={label}
              data-lisv2-format-control={toolbarScope}
              onMouseDown={preventFocusSteal}
              onClick={() => applyEditorTextAlign(editor, align)}
            >
              <AlignIcon align={align} />
            </button>
          );
        })}
      </div>

      <span role="separator" aria-orientation="vertical" className="lisv2-float-toolbar-sep" />

      <div role="group" aria-label="Actions" className="lisv2-float-toolbar-group">
        <button
          type="button"
          className="lisv2-float-toolbar-btn"
          aria-label="Clear formatting"
          title="Clear formatting"
          aria-disabled={!active.hasAnyFormatting ? 'true' : undefined}
          data-lisv2-format-control={toolbarScope}
          onMouseDown={preventFocusSteal}
          onClick={() => {
            if (!active.hasAnyFormatting) return;
            clearEditorFormatting(editor);
          }}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 3h10M8 3l-2.5 10M3 13l10-10" />
          </svg>
        </button>

        {canMakeBlank && onMakeBlank && (
          <>
            <span role="separator" aria-orientation="vertical" className="lisv2-float-toolbar-sep" />
            <button
              type="button"
              className="lisv2-float-toolbar-btn lisv2-float-toolbar-accent"
              data-lisv2-blank-trigger={blankTriggerScope ?? 'inline'}
              data-lisv2-format-control={toolbarScope}
              data-lisv2-primary-tabstop="true"
              title="Make blank (Ctrl+Shift+B)"
              onMouseDown={preventFocusSteal}
              onClick={onMakeBlank}
            >
              Make blank
            </button>
          </>
        )}
      </div>
    </div>
  );
};
