import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AnchoredPopover,
  computeAnchoredPopoverPosition,
  isBlankPopoverTriggerTarget,
} from './AnchoredPopover';

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({ left, top, width, height, right: left + width, bottom: top + height }),
  };
}

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true, writable: true });
}

describe('computeAnchoredPopoverPosition', () => {
  it('places below anchor with 8px gap by default when space below fits', () => {
    const pos = computeAnchoredPopoverPosition(
      makeRect(140, 120, 90, 28),
      { width: 360, height: 240 },
      { width: 1280, height: 800 },
    );
    expect(pos.placement).toBe('bottom');
    expect(pos.top).toBe(156); // 120 + 28 + 8
    expect(pos.left).toBe(140);
    expect(pos.maxHeight).toBe(632); // 800 - 12 - 156
  });

  it('auto-flips above anchor when below overflows viewport bottom and more room exists above', () => {
    const pos = computeAnchoredPopoverPosition(
      makeRect(200, 620, 90, 28),
      { width: 360, height: 240 },
      { width: 1280, height: 800 },
    );
    expect(pos.placement).toBe('top');
    expect(pos.top).toBe(372); // 620 - 8 - 240
    expect(pos.left).toBe(200);
    expect(pos.maxHeight).toBe(600); // 620 - 8 - 12
  });

  it('clamps horizontally within 12px viewport padding on both left and right edges', () => {
    const rightOverflow = computeAnchoredPopoverPosition(
      makeRect(1100, 100, 80, 28),
      { width: 384, height: 220 },
      { width: 1280, height: 800 },
    );
    expect(rightOverflow.left).toBe(884); // 1280 - 12 - 384

    const leftOverflow = computeAnchoredPopoverPosition(
      makeRect(-40, 100, 80, 28),
      { width: 384, height: 220 },
      { width: 1280, height: 800 },
    );
    expect(leftOverflow.left).toBe(12);

    const narrowViewport = computeAnchoredPopoverPosition(
      makeRect(240, 100, 80, 28),
      { width: 384, height: 220 },
      { width: 360, height: 640 },
    );
    expect(narrowViewport.left).toBe(12);
  });

  it('keeps the panel beside the anchor when the available viewport is short', () => {
    const position = computeAnchoredPopoverPosition(
      makeRect(20, 95, 80, 28),
      { width: 350, height: 400 },
      { width: 390, height: 230 },
    );
    expect(position).toEqual({ top: 131, left: 20, placement: 'bottom', maxHeight: 87 });
  });
});

describe('AnchoredPopover', () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    setViewport(1280, 800);
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
    vi.restoreAllMocks();
  });

  it('portals out of .lisv2-comp-editor into .lisv2-studio-root and anchors below the trigger pill', () => {
    const onClose = vi.fn();

    const Harness: React.FC = () => {
      const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
      return (
        <div className="lisv2-studio-root" data-testid="studio-root">
          <div className="lisv2-comp-editor" data-testid="comp-editor">
            <button
              type="button"
              ref={(el) => {
                if (el) {
                  el.getBoundingClientRect = () => makeRect(180, 150, 96, 28);
                }
                setAnchor(el);
              }}
            >
              Q1 pill
            </button>
            <AnchoredPopover
              open
              anchorEl={anchor}
              ariaLabel="Q1 dialog"
              onClose={onClose}
            >
              <button type="button">Close</button>
            </AnchoredPopover>
          </div>
        </div>
      );
    };

    render(<Harness />);

    const dialog = screen.getByRole('dialog', { name: 'Q1 dialog' });
    const studioRoot = screen.getByTestId('studio-root');
    const compEditor = screen.getByTestId('comp-editor');

    // Escaped .lisv2-comp-editor (container-type: inline-size) while staying inside .lisv2-studio-root
    expect(compEditor.contains(dialog)).toBe(false);
    expect(studioRoot.contains(dialog)).toBe(true);
    expect(dialog.parentElement).toBe(studioRoot);
    expect(dialog).toHaveAttribute('data-positioned', 'anchored');
    expect(dialog).toHaveAttribute('data-placement', 'bottom');
    expect(dialog.style.top).toBe('186px'); // 150 + 28 + 8
    expect(dialog.style.left).toBe('180px');
  });

  it('flips above the anchor when near the viewport bottom and repositions on capture scroll and resize', () => {
    let anchorTop = 640;
    const anchor = document.createElement('button');
    anchor.textContent = 'Q2 pill';
    anchor.getBoundingClientRect = () => makeRect(1120, anchorTop, 80, 28);

    const scrollPane = document.createElement('div');
    scrollPane.appendChild(anchor);
    document.body.appendChild(scrollPane);

    render(
      <AnchoredPopover open anchorEl={anchor} ariaLabel="Q2 dialog" onClose={vi.fn()}>
        <button type="button">Close</button>
      </AnchoredPopover>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Q2 dialog' });
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog).toHaveAttribute('data-placement', 'top');
    // Fallback jsdom width 384 clamped within 1280 - 12 - 384 = 884
    expect(dialog.style.left).toBe('884px');
    // Fallback jsdom height 280 -> 640 - 8 - 280 = 352
    expect(dialog.style.top).toBe('352px');

    // Scrolling an inner studio pane (capture phase) moves anchor up and flips back below
    anchorTop = 100;
    fireEvent.scroll(scrollPane);
    expect(dialog).toHaveAttribute('data-placement', 'bottom');
    expect(dialog.style.top).toBe('136px');

    // Shrinking viewport width re-clamps horizontally
    setViewport(500, 800);
    fireEvent.resize(window);
    expect(dialog.style.left).toBe('104px'); // 500 - 12 - 384

    document.body.removeChild(scrollPane);
  });

  it('re-measures and flips above when ResizeObserver reports expanded popover height', () => {
    let observerCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCallback = cb;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const anchor = document.createElement('button');
    anchor.getBoundingClientRect = () => makeRect(150, 440, 80, 28);
    document.body.appendChild(anchor);

    render(
      <AnchoredPopover open anchorEl={anchor} ariaLabel="Expandable dialog" onClose={vi.fn()}>
        <button type="button">Close</button>
      </AnchoredPopover>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Expandable dialog' });
    const scrollArea = dialog.querySelector('.lisv2-anchored-popover-scroll');
    let contentHeight = 160;
    Object.defineProperty(dialog, 'offsetHeight', { value: 200 });
    Object.defineProperties(scrollArea, {
      clientHeight: { value: 160 },
      scrollHeight: { get: () => contentHeight },
    });

    // Trigger initial observation with compact height (200 fits in spaceBelow = 800 - 468 - 20 = 312)
    act(() => {
      observerCallback?.([], {} as ResizeObserver);
    });
    expect(dialog).toHaveAttribute('data-placement', 'bottom');

    // Strictness expands the scrollable content while the displayed panel stays capped at 200px.
    contentHeight = 340;
    act(() => {
      observerCallback?.([], {} as ResizeObserver);
    });
    expect(dialog).toHaveAttribute('data-placement', 'top');
    expect(dialog.style.top).toBe('52px'); // 440 - 8 - 380

    document.body.removeChild(anchor);
  });

  it('falls back cleanly to centered overlay when anchorEl is null or disconnected', () => {
    const { rerender } = render(
      <AnchoredPopover open anchorEl={null} ariaLabel="Centered dialog" onClose={vi.fn()}>
        <button type="button">Close</button>
      </AnchoredPopover>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Centered dialog' });
    expect(dialog).toHaveAttribute('data-positioned', 'centered');
    expect(dialog).toHaveAttribute('data-placement', 'center');
    expect(dialog.style.top).toBe('');
    expect(dialog.style.left).toBe('');

    // Disconnected element also falls back cleanly without throwing
    const detached = document.createElement('button');
    rerender(
      <AnchoredPopover open anchorEl={detached} ariaLabel="Centered dialog" onClose={vi.fn()}>
        <button type="button">Close</button>
      </AnchoredPopover>,
    );
    expect(dialog).toHaveAttribute('data-positioned', 'centered');
    expect(dialog).toHaveAttribute('data-placement', 'center');
  });

  it('switches directly from pill Q1 to pill Q2 without closing or restoring focus to Q1, then restores focus to Q2 on Escape', () => {
    const q1FocusSpy = vi.fn();
    const q2FocusSpy = vi.fn();

    const SwitchHarness: React.FC = () => {
      const [active, setActive] = useState<{ id: string; el: HTMLElement } | null>(null);
      const allowedIds = new Set(['i1', 'i2']);
      return (
        <div>
          <button
            type="button"
            className="lisv2-blank-pill"
            data-interaction-id="i1"
            onFocus={q1FocusSpy}
            onClick={(e) => setActive({ id: 'i1', el: e.currentTarget })}
          >
            Q1
          </button>
          <button
            type="button"
            className="lisv2-blank-pill"
            data-interaction-id="i2"
            onFocus={q2FocusSpy}
            onClick={(e) => setActive({ id: 'i2', el: e.currentTarget })}
          >
            Q2
          </button>
          <button type="button">Outside target</button>

          {active && (
            <AnchoredPopover
              open
              anchorEl={active.el}
              restoreFocusTo={active.el}
              ariaLabel={`${active.id} popover`}
              onClose={() => setActive(null)}
              shouldIgnoreOutsideClick={(target) => isBlankPopoverTriggerTarget(target, allowedIds)}
            >
              <button type="button">Close {active.id}</button>
            </AnchoredPopover>
          )}
        </div>
      );
    };

    render(<SwitchHarness />);

    const q1 = screen.getByRole('button', { name: 'Q1' });
    const q2 = screen.getByRole('button', { name: 'Q2' });
    q1.getBoundingClientRect = () => makeRect(100, 100, 60, 28);
    q2.getBoundingClientRect = () => makeRect(320, 220, 60, 28);

    fireEvent.click(q1);
    const dialog = screen.getByRole('dialog', { name: 'i1 popover' });
    expect(dialog.style.left).toBe('100px');
    expect(dialog.style.top).toBe('136px');

    q1FocusSpy.mockClear();

    // Clicking the same pill Q1 stays cleanly open without flicker
    fireEvent.pointerDown(q1);
    fireEvent.click(q1);
    expect(screen.getByRole('dialog', { name: 'i1 popover' })).toBeInTheDocument();

    // Clicking pill Q2 switches directly to Q2 without restoring focus back to Q1
    fireEvent.pointerDown(q2);
    fireEvent.click(q2);
    const switched = screen.getByRole('dialog', { name: 'i2 popover' });
    expect(switched.style.left).toBe('320px');
    expect(switched.style.top).toBe('256px');
    expect(q1FocusSpy).not.toHaveBeenCalled();

    // Escape closes and restores focus to Q2 (not Q1)
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(q2);
    expect(q1FocusSpy).not.toHaveBeenCalled();
    expect(q2FocusSpy).toHaveBeenCalledTimes(1);

    // Re-open Q1 and verify outside pointerdown dismisses cleanly
    fireEvent.click(q1);
    expect(screen.getByRole('dialog', { name: 'i1 popover' })).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside target' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('restores focus to the editor when the original pill detaches after closing', async () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    const anchor = document.createElement('button');
    editor.append(anchor);
    document.body.append(editor);

    try {
      const { unmount } = render(
        <AnchoredPopover open anchorEl={anchor} ariaLabel="Answer key" onClose={vi.fn()}>
          <button type="button">Close</button>
        </AnchoredPopover>,
      );
      unmount();
      anchor.remove();
      await waitFor(() => expect(editor).toHaveFocus());
    } finally {
      editor.remove();
    }
  });

  it('uses native manual popover top-layer APIs when supported by the browser', () => {
    const showPopover = vi.fn(function (this: HTMLElement) {
      this.setAttribute('data-mock-popover-open', 'true');
    });
    const hidePopover = vi.fn(function (this: HTMLElement) {
      this.removeAttribute('data-mock-popover-open');
    });

    const prevPopoverDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'popover');
    const prevShowDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover');
    const prevHideDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hidePopover');

    Object.defineProperty(HTMLElement.prototype, 'popover', {
      configurable: true,
      // jsdom's :popover-open matcher recursively computes styles when this is truthy.
      value: null,
    });
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value: showPopover,
    });
    Object.defineProperty(HTMLElement.prototype, 'hidePopover', {
      configurable: true,
      value: hidePopover,
    });

    try {
      const { unmount } = render(
        <AnchoredPopover open anchorEl={null} ariaLabel="Top-layer dialog" onClose={vi.fn()}>
          <button type="button">Close</button>
        </AnchoredPopover>,
      );

      expect(showPopover).toHaveBeenCalledTimes(1);
      const [dialog] = showPopover.mock.contexts as HTMLElement[];
      expect(dialog).toHaveAttribute('role', 'dialog');
      expect(dialog).toHaveAttribute('aria-label', 'Top-layer dialog');
      expect(dialog).toHaveAttribute('popover', 'manual');

      unmount();
      expect(hidePopover).toHaveBeenCalledTimes(1);

      showPopover.mockImplementationOnce(() => { throw new DOMException(); });
      const fallback = render(
        <AnchoredPopover open ariaLabel="Fixed dialog" onClose={vi.fn()}>
          <button type="button">Close</button>
        </AnchoredPopover>,
      );
      const failedDialog = showPopover.mock.contexts[1] as HTMLElement;
      expect(failedDialog).not.toHaveAttribute('popover');
      expect(failedDialog.querySelector('button')).toHaveFocus();
      fallback.unmount();
    } finally {
      if (prevPopoverDesc) Object.defineProperty(HTMLElement.prototype, 'popover', prevPopoverDesc);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>).popover;
      if (prevShowDesc) Object.defineProperty(HTMLElement.prototype, 'showPopover', prevShowDesc);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>).showPopover;
      if (prevHideDesc) Object.defineProperty(HTMLElement.prototype, 'hidePopover', prevHideDesc);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>).hidePopover;
    }
  });
});
