import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { detectInitialDocumentInputMode, useDocumentInputMode } from '../useDocumentInputMode';

describe('detectInitialDocumentInputMode', () => {
  it.each([
    [{ innerWidth: 1440, maxTouchPoints: 0, userAgent: 'Windows NT', platform: 'Win32' }, 'fine'],
    [{ innerWidth: 1440, maxTouchPoints: 10, userAgent: 'Windows NT', platform: 'Win32' }, 'fine'],
    [{ innerWidth: 1430, maxTouchPoints: 0, userAgent: 'Brave', platform: 'Win32' }, 'fine'],
    [{ innerWidth: 375, maxTouchPoints: 0, userAgent: '', platform: '' }, 'touch'],
    [{ innerWidth: 768, maxTouchPoints: 0, userAgent: '', platform: '' }, 'touch'],
    [{ innerWidth: 1024, maxTouchPoints: 5, userAgent: 'Safari', platform: 'MacIntel' }, 'touch'],
    [{ innerWidth: 1024, maxTouchPoints: 5, userAgent: 'Android Tablet', platform: 'Linux armv8l' }, 'touch'],
  ])('resolves %j as %s', (env, expected) => {
    expect(detectInitialDocumentInputMode(env)).toBe(expected);
  });
});

describe('useDocumentInputMode', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 });
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Windows NT' });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
    delete document.documentElement.dataset.inputMode;
  });
  afterEach(() => vi.useRealTimers());

  it('sets mode on mount and tracks hardware input transitions', () => {
    const view = render(createElement('div', null, createElement(InputModeProbe)));
    expect(document.documentElement.dataset.inputMode).toBe('fine');
    act(() => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' })));
    expect(document.documentElement.dataset.inputMode).toBe('touch');
    act(() => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' })));
    expect(document.documentElement.dataset.inputMode).toBe('touch');
    act(() => window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' })));
    expect(document.documentElement.dataset.inputMode).toBe('touch');
    act(() => vi.advanceTimersByTime(801));
    act(() => window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' })));
    expect(document.documentElement.dataset.inputMode).toBe('fine');
    act(() => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' })));
    expect(document.documentElement.dataset.inputMode).toBe('touch');
    act(() => vi.advanceTimersByTime(801));
    act(() => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' })));
    expect(document.documentElement.dataset.inputMode).toBe('fine');
    act(() => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen' })));
    expect(document.documentElement.dataset.inputMode).toBe('fine');
    view.unmount();
  });

  it('keeps shared listeners until the final mount unmounts', () => {
    const first = render(createElement(InputModeProbe));
    const second = render(createElement(InputModeProbe));
    first.unmount();
    act(() => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' })));
    expect(document.documentElement.dataset.inputMode).toBe('touch');
    second.unmount();
    delete document.documentElement.dataset.inputMode;
    act(() => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' })));
    expect(document.documentElement.dataset.inputMode).toBeUndefined();
  });
});

function InputModeProbe() {
  useDocumentInputMode();
  return null;
}
