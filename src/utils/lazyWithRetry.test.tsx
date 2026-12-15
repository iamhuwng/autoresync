import React, { Suspense, useEffect } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyWithRetry } from './lazyWithRetry';

describe('lazyWithRetry', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    sessionStorage.clear();
  });

  it('renders a preloaded component synchronously on first mount with zero Suspense fallback', async () => {
    const Target = ({ label }: { label: string }) => <div data-testid="target">{label}</div>;
    const importFn = vi.fn().mockResolvedValue({ default: Target, extraExport: 'ok' });

    const LazyTarget = lazyWithRetry(importFn);

    const firstPreload = LazyTarget.preload();
    const secondPreload = LazyTarget.preload();
    expect(secondPreload).toBe(firstPreload);

    const loadedModule = await firstPreload;
    expect(loadedModule.default).toBe(Target);
    expect(loadedModule.extraExport).toBe('ok');
    expect(importFn).toHaveBeenCalledTimes(1);

    // Subsequent preload after resolution stays cached and preserves module exports.
    const cachedModule = await LazyTarget.preload();
    expect(cachedModule).toBe(loadedModule);
    expect(importFn).toHaveBeenCalledTimes(1);

    const fallbackMount = vi.fn();
    function TrackedFallback() {
      fallbackMount();
      return <div data-testid="suspense-fallback">Loading...</div>;
    }

    render(
      <Suspense fallback={<TrackedFallback />}>
        <LazyTarget label="Instant sync render" />
      </Suspense>,
    );

    expect(screen.getByTestId('target')).toHaveTextContent('Instant sync render');
    expect(screen.queryByTestId('suspense-fallback')).not.toBeInTheDocument();
    expect(fallbackMount).not.toHaveBeenCalled();
  });

  it('suspends when unpreloaded and does not unmount or remount on subsequent re-renders after resolving', async () => {
    const onMount = vi.fn();
    const onUnmount = vi.fn();

    function StatefulTarget({ count }: { count: number }) {
      useEffect(() => {
        onMount();
        return () => {
          onUnmount();
        };
      }, []);
      return <div data-testid="resolved-count">Count: {count}</div>;
    }

    let resolveImport!: (mod: { default: typeof StatefulTarget }) => void;
    const importFn = vi.fn(
      () => new Promise<{ default: typeof StatefulTarget }>((resolve) => {
        resolveImport = resolve;
      }),
    );

    const LazyTarget = lazyWithRetry(importFn);

    const { rerender } = render(
      <Suspense fallback={<div data-testid="fallback">Waiting...</div>}>
        <LazyTarget count={1} />
      </Suspense>,
    );

    expect(screen.getByTestId('fallback')).toBeInTheDocument();
    expect(importFn).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveImport({ default: StatefulTarget });
    });

    await waitFor(() => {
      expect(screen.getByTestId('resolved-count')).toHaveTextContent('Count: 1');
    });
    expect(onMount).toHaveBeenCalledTimes(1);
    expect(onUnmount).not.toHaveBeenCalled();

    // Re-rendering the already-mounted instance must stay on the same Lazy element type.
    rerender(
      <Suspense fallback={<div data-testid="fallback">Waiting...</div>}>
        <LazyTarget count={2} />
      </Suspense>,
    );

    expect(screen.getByTestId('resolved-count')).toHaveTextContent('Count: 2');
    expect(onMount).toHaveBeenCalledTimes(1);
    expect(onUnmount).not.toHaveBeenCalled();
  });

  it('clears the inflight promise when preload rejects so a subsequent preload or mount retries cleanly', async () => {
    const Recovered = () => <div data-testid="recovered">Recovered</div>;
    const importFn = vi.fn()
      .mockRejectedValueOnce(new Error('Temporary network failure'))
      .mockResolvedValueOnce({ default: Recovered });

    const LazyTarget = lazyWithRetry(importFn);

    await expect(LazyTarget.preload()).rejects.toThrow('Temporary network failure');
    expect(importFn).toHaveBeenCalledTimes(1);

    render(
      <Suspense fallback={<div data-testid="fallback">Loading...</div>}>
        <LazyTarget />
      </Suspense>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('recovered')).toBeInTheDocument();
    });
    expect(importFn).toHaveBeenCalledTimes(2);
  });

  it('triggers chunk-reload recovery on mount after a failed ChunkLoadError preload', async () => {
    const reloadSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        pathname: '/student',
        href: 'http://localhost:5173/student',
        reload: reloadSpy,
      },
    });

    const chunkError = new Error('Failed to fetch dynamically imported module: /assets/chunk.js');
    const importFn = vi.fn().mockRejectedValue(chunkError);
    const LazyTarget = lazyWithRetry(importFn);

    try {
      // Speculative preload rejects cleanly without forcing a reload, and clears inflight.
      await expect(LazyTarget.preload()).rejects.toThrow(/dynamically imported module/i);
      expect(reloadSpy).not.toHaveBeenCalled();
      expect(importFn).toHaveBeenCalledTimes(1);

      // Actual mount re-attempts import and runs chunk-reload recovery.
      render(
        <Suspense fallback={<div data-testid="fallback">Loading...</div>}>
          <LazyTarget />
        </Suspense>,
      );

      await waitFor(() => {
        expect(reloadSpy).toHaveBeenCalledTimes(1);
      });
      expect(importFn).toHaveBeenCalledTimes(2);
      expect(sessionStorage.getItem('chunk-reload-retry')).toContain('/student');
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
