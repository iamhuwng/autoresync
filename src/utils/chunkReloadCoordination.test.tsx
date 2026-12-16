import React, { Suspense } from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { lazyWithRetry } from './lazyWithRetry';
import {
  attemptPreloadChunkReload,
  isChunkReloadInFlight,
  resetPreloadErrorRecoveryForTests,
} from './preloadErrorRecovery';

describe('chunk reload coordination and route ErrorBoundary reset', () => {
  beforeEach(() => {
    resetPreloadErrorRecoveryForTests();
    sessionStorage.clear();
  });

  afterEach(() => {
    resetPreloadErrorRecoveryForTests();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps lazyWithRetry suspended instead of flashing ErrorBoundary when preload recovery already initiated reload', async () => {
    const reloadSpy = vi.fn();
    const preloadError = new TypeError('Failed to fetch dynamically imported module');

    const outcome = attemptPreloadChunkReload(preloadError, { reload: reloadSpy });
    expect(outcome).toBe('reloading');
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(isChunkReloadInFlight()).toBe(true);

    // Even though sessionStorage now has a fresh chunk-reload-retry record written 1ms ago,
    // lazyWithRetry must NOT throw into ErrorBoundary while reload is in flight.
    const BrokenLazyTab = lazyWithRetry(() => Promise.reject(preloadError));

    render(
      <ErrorBoundary>
        <Suspense fallback={<div data-testid="loading-fallback">Loading tab...</div>}>
          <BrokenLazyTab />
        </Suspense>
      </ErrorBoundary>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('loading-fallback')).toBeTruthy();
    expect(screen.queryByText(/Oops! Something went wrong/i)).toBeNull();
  });

  it('resets ErrorBoundary cleanly when resetKey changes across route transitions', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    function RouteView({ shouldCrash }: { shouldCrash: boolean }) {
      if (shouldCrash) {
        throw new Error('Transient render error');
      }
      return <div data-testid="healthy-tab">Healthy tab content</div>;
    }

    const { rerender } = render(
      <ErrorBoundary resetKey="/teacher/home">
        <RouteView shouldCrash />
      </ErrorBoundary>,
    );

    expect(screen.getByText(/Oops! Something went wrong/i)).toBeTruthy();

    rerender(
      <ErrorBoundary resetKey="/teacher/homework">
        <RouteView shouldCrash={false} />
      </ErrorBoundary>,
    );

    expect(screen.queryByText(/Oops! Something went wrong/i)).toBeNull();
    expect(screen.getByTestId('healthy-tab')).toBeTruthy();
    consoleErrorSpy.mockRestore();
  });
});
