import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useReadingV2TabLease } from './useReadingV2TabLease';

type Listener = (event: MessageEvent) => void;

class MockBroadcastChannel {
  static channels = new Map<string, Set<MockBroadcastChannel>>();
  readonly name: string;
  private listeners = new Set<Listener>();
  private closed = false;

  constructor(name: string) {
    this.name = name;
    let bucket = MockBroadcastChannel.channels.get(name);
    if (!bucket) {
      bucket = new Set();
      MockBroadcastChannel.channels.set(name, bucket);
    }
    bucket.add(this);
  }

  addEventListener(type: string, listener: Listener) {
    if (type === 'message') this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: Listener) {
    if (type === 'message') this.listeners.delete(listener);
  }

  postMessage(data: unknown) {
    if (this.closed) return;
    const peers = MockBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of Array.from(peers)) {
      if (peer === this || peer.closed) continue;
      for (const listener of Array.from(peer.listeners)) {
        listener({ data } as MessageEvent);
      }
    }
  }

  close() {
    this.closed = true;
    MockBroadcastChannel.channels.get(this.name)?.delete(this);
  }
}

describe('useReadingV2TabLease', () => {
  const originalBroadcastChannel = (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel;

  afterEach(() => {
    vi.useRealTimers();
    MockBroadcastChannel.channels.clear();
    if (originalBroadcastChannel === undefined) {
      delete (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel;
    } else {
      (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel = originalBroadcastChannel;
    }
  });

  it('gracefully degrades to holding the lease when BroadcastChannel is unavailable', () => {
    delete (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel;
    const { result, unmount } = renderHook(() => useReadingV2TabLease('draft-no-bc'));
    expect(result.current.hasLease).toBe(true);
    expect(result.current.acquiring).toBe(false);
    expect(result.current.otherTabActive).toBe(false);
    unmount();
  });

  it('keeps initial acquisition read-only until probe settles, detects active tabs, and expires silent holders', () => {
    vi.useFakeTimers();
    (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel = MockBroadcastChannel;

    const tab1 = renderHook(() => useReadingV2TabLease('draft-123', { probeTimeoutMs: 100, heartbeatIntervalMs: 1000, staleHolderTimeoutMs: 3000 }));
    expect(tab1.result.current.hasLease).toBe(false);
    expect(tab1.result.current.acquiring).toBe(true);

    act(() => { vi.advanceTimersByTime(100); });
    expect(tab1.result.current.hasLease).toBe(true);
    expect(tab1.result.current.acquiring).toBe(false);
    expect(tab1.result.current.otherTabActive).toBe(false);

    const tab2 = renderHook(() => useReadingV2TabLease('draft-123', { probeTimeoutMs: 100, heartbeatIntervalMs: 1000, staleHolderTimeoutMs: 3000 }));
    expect(tab1.result.current.hasLease).toBe(true);
    expect(tab2.result.current.hasLease).toBe(false);
    expect(tab2.result.current.otherTabActive).toBe(true);
    expect(MockBroadcastChannel.channels.has('reading-v2-studio:draft-123')).toBe(true);

    act(() => {
      tab2.result.current.takeOver();
    });
    expect(tab2.result.current.hasLease).toBe(true);
    expect(tab2.result.current.otherTabActive).toBe(false);
    expect(tab1.result.current.hasLease).toBe(false);
    expect(tab1.result.current.otherTabActive).toBe(true);

    // Unmounting tab2 releases the lease back to tab1
    tab2.unmount();
    expect(tab1.result.current.hasLease).toBe(true);
    expect(tab1.result.current.otherTabActive).toBe(false);

    // Silent holder crash (close without release): tab3 reclaims after staleHolderTimeoutMs
    const tab3 = renderHook(() => useReadingV2TabLease('draft-123', { probeTimeoutMs: 100, heartbeatIntervalMs: 1000, staleHolderTimeoutMs: 3000 }));
    expect(tab3.result.current.hasLease).toBe(false);
    expect(tab3.result.current.otherTabActive).toBe(true);

    // Simulate tab1 disappearing without broadcasting release
    for (const ch of Array.from(MockBroadcastChannel.channels.get('reading-v2-studio:draft-123') ?? [])) {
      // Silence tab1 channel by stopping heartbeats via close on the first channel
      ch.close();
      break;
    }
    act(() => { vi.advanceTimersByTime(3100); });
    expect(tab3.result.current.hasLease).toBe(true);
    expect(tab3.result.current.otherTabActive).toBe(false);

    tab1.unmount();
    tab3.unmount();
  });

  it('deterministically keeps exactly one lease holder during concurrent asynchronous takeovers', () => {
    vi.useFakeTimers();
    const queued: Array<() => void> = [];
    class DeferredChannel extends MockBroadcastChannel {
      override postMessage(data: unknown) {
        queued.push(() => super.postMessage(data));
      }
    }
    (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel = DeferredChannel;

    const drain = () => {
      let guard = 0;
      while (queued.length > 0 && guard < 40) {
        guard += 1;
        queued.shift()?.();
      }
    };

    const tab1 = renderHook(() => useReadingV2TabLease('draft-race', { probeTimeoutMs: 100 }));
    act(() => {
      vi.advanceTimersByTime(100);
      drain();
    });
    const tab2 = renderHook(() => useReadingV2TabLease('draft-race', { probeTimeoutMs: 100 }));
    const tab3 = renderHook(() => useReadingV2TabLease('draft-race', { probeTimeoutMs: 100 }));
    act(() => {
      drain();
      vi.advanceTimersByTime(100);
      drain();
    });

    expect(tab1.result.current.hasLease).toBe(true);
    expect(tab2.result.current.hasLease).toBe(false);
    expect(tab3.result.current.hasLease).toBe(false);

    // Both tab2 and tab3 click Take over before either message is delivered
    act(() => {
      tab2.result.current.takeOver();
      tab3.result.current.takeOver();
      drain();
    });

    const holders = [tab1, tab2, tab3].filter((t) => t.result.current.hasLease);
    expect(holders).toHaveLength(1);
    expect(tab3.result.current.hasLease).toBe(true);
    expect(tab2.result.current.hasLease).toBe(false);
    expect(tab1.result.current.hasLease).toBe(false);

    tab1.unmount();
    tab2.unmount();
    tab3.unmount();
  });
});
