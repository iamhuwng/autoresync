import { describe, it, expect, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useListeningV2TabLease } from './useListeningV2TabLease';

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

describe('useListeningV2TabLease', () => {
  const originalBroadcastChannel = (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;

  afterEach(() => {
    MockBroadcastChannel.channels.clear();
    if (originalBroadcastChannel === undefined) {
      delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
    } else {
      (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = originalBroadcastChannel;
    }
  });

  it('deterministically keeps exactly one holder when two tabs open simultaneously', () => {
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = MockBroadcastChannel;

    // Defer delivery so both tabs mount and hold lease before messages exchange (simultaneous open).
    const queued: Array<() => void> = [];
    class DeferredChannel extends MockBroadcastChannel {
      override postMessage(data: unknown) {
        queued.push(() => super.postMessage(data));
      }
    }
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = DeferredChannel;

    const tab1 = renderHook(() => useListeningV2TabLease('test_race'));
    const tab2 = renderHook(() => useListeningV2TabLease('test_race'));

    act(() => {
      let guard = 0;
      while (queued.length > 0 && guard < 20) {
        guard += 1;
        const next = queued.shift();
        next?.();
      }
    });

    // Exactly one tab holds the lease; neither deadlocks with both paused.
    expect(tab1.result.current.hasLease).toBe(true);
    expect(tab1.result.current.otherTabActive).toBe(false);
    expect(tab2.result.current.hasLease).toBe(false);
    expect(tab2.result.current.otherTabActive).toBe(true);

    tab1.unmount();
    tab2.unmount();
  });

  it('reclaims lease on pageshow after pagehide when alone, and yields if another tab took over', () => {
    (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = MockBroadcastChannel;

    const tab1 = renderHook(() => useListeningV2TabLease('test_bfcache'));
    expect(tab1.result.current.hasLease).toBe(true);

    // Simulate bfcache hide -> restore while alone
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(tab1.result.current.hasLease).toBe(false);

    act(() => {
      const showEvent = new Event('pageshow') as PageTransitionEvent;
      Object.defineProperty(showEvent, 'persisted', { value: true });
      window.dispatchEvent(showEvent);
    });
    expect(tab1.result.current.hasLease).toBe(true);
    expect(tab1.result.current.otherTabActive).toBe(false);

    // Simulate bfcache hide -> tab2 opens and takes lease -> tab1 restores
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    const tab2 = renderHook(() => useListeningV2TabLease('test_bfcache'));
    expect(tab2.result.current.hasLease).toBe(true);

    act(() => {
      const showEvent = new Event('pageshow') as PageTransitionEvent;
      Object.defineProperty(showEvent, 'persisted', { value: true });
      window.dispatchEvent(showEvent);
    });
    expect(tab2.result.current.hasLease).toBe(true);
    expect(tab1.result.current.hasLease).toBe(false);
    expect(tab1.result.current.otherTabActive).toBe(true);

    tab1.unmount();
    tab2.unmount();
  });
});
