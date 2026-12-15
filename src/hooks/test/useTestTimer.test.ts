import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { act, render, renderHook, screen } from '@testing-library/react';
import { useTestTimer } from './useTestTimer';
import { ToastContainer, toast } from '../../components/modern/ToastNotification';

describe('useTestTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T10:00:00.000Z'));
    sessionStorage.clear();
    toast.clear();
  });

  afterEach(() => {
    toast.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('triggers the 5-minute warning toast exactly once with a 10-second duration and polite status role', () => {
    const showSpy = vi.spyOn(toast, 'show');
    const onTimeUp = vi.fn();
    // 6-minute test started 59 seconds ago -> 301s remaining initially
    const startTime = Date.now() - 59_000;

    const { unmount } = render(createElement(ToastContainer));
    const { result, rerender } = renderHook(
      (props: { pausedDuration: number }) =>
        useTestTimer({
          testData: { duration: 6 },
          sessionStatus: 'in-progress',
          isPaused: false,
          sessionStartTime: startTime,
          pausedDuration: props.pausedDuration,
          testSubmitted: false,
          onTimeUp,
        }),
      { initialProps: { pausedDuration: 0 } },
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.timeRemaining).toBe(300);
    expect(showSpy).toHaveBeenCalledTimes(1);
    expect(showSpy).toHaveBeenCalledWith({
      title: 'Time Warning',
      message: '5 minutes remaining!',
      tone: 'warning',
      duration: 10000,
    });

    const statusAnnouncement = screen.getByRole('status');
    expect(statusAnnouncement).toHaveTextContent('Time Warning');
    expect(statusAnnouncement).toHaveTextContent('5 minutes remaining!');

    // Advance further and re-render with adjusted pausedDuration so remaining hits 300 again;
    // the warning must not fire a second time.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.timeRemaining).toBe(298);

    rerender({ pausedDuration: 3000 });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.timeRemaining).toBe(300);
    expect(showSpy).toHaveBeenCalledTimes(1);

    // Announcement stays visible for 10 seconds before starting its exit
    act(() => {
      vi.advanceTimersByTime(6999);
    });
    expect(screen.getByRole('status')).toHaveTextContent('5 minutes remaining!');

    unmount();
  });

  it('does not trigger the 5-minute warning when the test is already submitted', () => {
    const showSpy = vi.spyOn(toast, 'show');
    const startTime = Date.now() - 59_000;

    renderHook(() =>
      useTestTimer({
        testData: { duration: 6 },
        sessionStatus: 'in-progress',
        isPaused: false,
        sessionStartTime: startTime,
        pausedDuration: 0,
        testSubmitted: true,
        onTimeUp: vi.fn(),
      }),
    );

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(showSpy).not.toHaveBeenCalled();
  });

  it('triggers PRD-0019 grace period when time reaches 0 and calls onTimeUp after grace expires', () => {
    const onTimeUp = vi.fn();
    const onGracePeriodStart = vi.fn();
    // 1-minute test started 59 seconds ago -> 1s left
    const startTime = Date.now() - 59_000;

    const { result } = renderHook(() =>
      useTestTimer({
        testData: { duration: 1 },
        sessionStatus: 'in-progress',
        isPaused: false,
        sessionStartTime: startTime,
        pausedDuration: 0,
        testSubmitted: false,
        onTimeUp,
        enableGracePeriod: true,
        gracePeriodDuration: 3,
        onGracePeriodStart,
      }),
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.timeRemaining).toBe(0);
    expect(result.current.showTimeUpOverlay).toBe(true);
    expect(result.current.gracePeriodRemaining).toBe(3);
    expect(onGracePeriodStart).toHaveBeenCalledTimes(1);
    expect(onTimeUp).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(3100);
    });

    expect(result.current.showTimeUpOverlay).toBe(false);
    expect(onTimeUp).toHaveBeenCalledTimes(1);
  });

  it('auto-submits immediately when enableGracePeriod is false', () => {
    const onTimeUp = vi.fn();
    const startTime = Date.now() - 59_000;

    const { result } = renderHook(() =>
      useTestTimer({
        testData: { duration: 1 },
        sessionStatus: 'in-progress',
        isPaused: false,
        sessionStartTime: startTime,
        pausedDuration: 0,
        testSubmitted: false,
        onTimeUp,
        enableGracePeriod: false,
      }),
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.timeRemaining).toBe(0);
    expect(result.current.showTimeUpOverlay).toBe(false);
    expect(onTimeUp).toHaveBeenCalledTimes(1);
  });

  it('does not auto-submit or trigger grace period for late joiners past total duration', () => {
    const onTimeUp = vi.fn();
    const onGracePeriodStart = vi.fn();
    // 1-minute test started 2 minutes ago
    const startTime = Date.now() - 120_000;

    const { result } = renderHook(() =>
      useTestTimer({
        testData: { duration: 1 },
        sessionStatus: 'in-progress',
        isPaused: false,
        sessionStartTime: startTime,
        pausedDuration: 0,
        testSubmitted: false,
        onTimeUp,
        onGracePeriodStart,
      }),
    );

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(result.current.timeRemaining).toBe(0);
    expect(result.current.showTimeUpOverlay).toBe(false);
    expect(onGracePeriodStart).not.toHaveBeenCalled();
    expect(onTimeUp).not.toHaveBeenCalled();
  });

  it('enters extra time when base duration expires and accommodation extraTime remains', () => {
    const onTimeUp = vi.fn();
    // 1-minute base test + 30s extra time, started 59s ago
    const startTime = Date.now() - 59_000;

    const { result } = renderHook(() =>
      useTestTimer({
        testData: { duration: 1 },
        sessionStatus: 'in-progress',
        isPaused: false,
        sessionStartTime: startTime,
        pausedDuration: 0,
        testSubmitted: false,
        onTimeUp,
        extraTime: 30,
      }),
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.timeRemaining).toBe(30);
    expect(result.current.isInExtraTime).toBe(true);
    expect(result.current.formatTime(300)).toBe('5:00');
    expect(result.current.formatTime(65)).toBe('1:05');
    expect(onTimeUp).not.toHaveBeenCalled();
  });
});
