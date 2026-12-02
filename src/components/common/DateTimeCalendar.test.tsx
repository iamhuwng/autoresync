import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DateTimeCalendar } from './DateTimeCalendar';

describe('DateTimeCalendar viewport behavior', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 500 });
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
  });

  it('flips above the trigger using the mounted popover height', () => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.classList.contains('hw-dt-trigger')) {
        return { top: 430, bottom: 468, left: 100, right: 300, width: 200, height: 38 } as DOMRect;
      }
      if (this.classList.contains('hw-dt-popover')) {
        return { top: 0, bottom: 410, left: 0, right: 286, width: 286, height: 410 } as DOMRect;
      }
      return original.call(this);
    };
    render(<DateTimeCalendar label="Due Date" value={null} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Due Date/ }));
    expect(screen.getByRole('dialog')).toHaveStyle({ top: '16px' });
    HTMLElement.prototype.getBoundingClientRect = original;
  });

  it('closes when the trigger scrolls outside the viewport', () => {
    let offscreen = false;
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.classList.contains('hw-dt-trigger')) {
        return (offscreen
          ? { top: -80, bottom: -42, left: 100, right: 300, width: 200, height: 38 }
          : { top: 100, bottom: 138, left: 100, right: 300, width: 200, height: 38 }) as DOMRect;
      }
      return original.call(this);
    };
    render(<DateTimeCalendar label="Due Date" value={null} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Due Date/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    offscreen = true;
    fireEvent.scroll(window);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    HTMLElement.prototype.getBoundingClientRect = original;
  });
});
