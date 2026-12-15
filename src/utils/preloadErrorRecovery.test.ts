import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHUNK_RELOAD_RETRY_EXPIRY_MS,
  CHUNK_RELOAD_RETRY_KEY,
  attemptPreloadChunkReload,
  registerVitePreloadErrorHandler,
  resetPreloadErrorRecoveryForTests,
} from './preloadErrorRecovery';

function createPreloadErrorEvent(payload: unknown): Event & { payload?: unknown } {
  const event = new Event('vite:preloadError', { cancelable: true }) as Event & {
    payload?: unknown;
  };
  event.payload = payload;
  return event;
}

describe('preloadErrorRecovery (vite:preloadError)', () => {
  const originalLocation = window.location;
  let reloadSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetPreloadErrorRecoveryForTests();
    sessionStorage.clear();
    reloadSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        pathname: '/lobby',
        href: 'http://localhost:5173/lobby',
        reload: reloadSpy,
      },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    resetPreloadErrorRecoveryForTests();
    sessionStorage.clear();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
  });

  it('reloads once and prevents default on first vite:preloadError, sharing chunk-reload-retry with lazyWithRetry', () => {
    let now = 1_000_000;
    const cleanup = registerVitePreloadErrorHandler({
      now: () => now,
      reload: reloadSpy,
      getScope: () => '/lobby',
      getHref: () => 'http://localhost:5173/lobby',
    });

    const firstEvent = createPreloadErrorEvent(new Error('Unable to preload CSS for /assets/Foo-OLD.css'));
    window.dispatchEvent(firstEvent);

    expect(firstEvent.defaultPrevented).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem(CHUNK_RELOAD_RETRY_KEY) || '{}')).toEqual({
      timestamp: 1_000_000,
      scope: '/lobby',
      url: 'http://localhost:5173/lobby',
    });

    // Simultaneous second preload error during same-page reload teardown stays suppressed without reloading twice.
    const simultaneousEvent = createPreloadErrorEvent(
      new TypeError('Failed to fetch dynamically imported module: /assets/Foo-OLD.js'),
    );
    window.dispatchEvent(simultaneousEvent);
    expect(simultaneousEvent.defaultPrevented).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Simulate next page load after reload (module state resets while sessionStorage persists).
    cleanup();
    resetPreloadErrorRecoveryForTests();
    now += 5_000;

    const cleanupAfterReload = registerVitePreloadErrorHandler({
      now: () => now,
      reload: reloadSpy,
      getScope: () => '/lobby',
      getHref: () => 'http://localhost:5173/lobby',
    });

    const secondLoadEvent = createPreloadErrorEvent(
      new TypeError('Failed to fetch dynamically imported module: /assets/Foo-OLD.js'),
    );
    window.dispatchEvent(secondLoadEvent);

    expect(secondLoadEvent.defaultPrevented).toBe(false);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    cleanupAfterReload();
  });

  it('respects an existing chunk-reload-retry record written by lazyWithRetry and does not reload again', () => {
    const now = 5_000_000;
    sessionStorage.setItem(
      CHUNK_RELOAD_RETRY_KEY,
      JSON.stringify({
        timestamp: now - 3_000,
        scope: '/lobby',
        url: 'http://localhost:5173/lobby',
      }),
    );

    const cleanup = registerVitePreloadErrorHandler({
      now: () => now,
      reload: reloadSpy,
      getScope: () => '/lobby',
      getHref: () => 'http://localhost:5173/lobby',
    });

    const event = createPreloadErrorEvent(new TypeError('Importing a module script failed.'));
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(reloadSpy).not.toHaveBeenCalled();
    cleanup();
  });

  it('allows a fresh retry after 30s expiry or on a different route scope', () => {
    let now = 2_000_000;
    let scope = '/lobby';

    expect(
      attemptPreloadChunkReload(new Error('chunk 1'), {
        now: () => now,
        reload: reloadSpy,
        getScope: () => scope,
        getHref: () => `http://localhost:5173${scope}`,
      }),
    ).toBe('reloading');
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Different pathname scope gets a fresh retry budget.
    resetPreloadErrorRecoveryForTests();
    scope = '/student/home';
    now += 2_000;
    expect(
      attemptPreloadChunkReload(new Error('chunk 2'), {
        now: () => now,
        reload: reloadSpy,
        getScope: () => scope,
        getHref: () => `http://localhost:5173${scope}`,
      }),
    ).toBe('reloading');
    expect(reloadSpy).toHaveBeenCalledTimes(2);

    // Same scope after 30s expiry gets a fresh retry budget.
    resetPreloadErrorRecoveryForTests();
    now += CHUNK_RELOAD_RETRY_EXPIRY_MS;
    expect(
      attemptPreloadChunkReload(new Error('chunk 3'), {
        now: () => now,
        reload: reloadSpy,
        getScope: () => scope,
        getHref: () => `http://localhost:5173${scope}`,
      }),
    ).toBe('reloading');
    expect(reloadSpy).toHaveBeenCalledTimes(3);
  });

  it('recovers cleanly from corrupt JSON in sessionStorage', () => {
    sessionStorage.setItem(CHUNK_RELOAD_RETRY_KEY, '{not-valid-json');

    const outcome = attemptPreloadChunkReload(new Error('chunk'), {
      reload: reloadSpy,
      getScope: () => '/lobby',
    });

    expect(outcome).toBe('reloading');
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('fails closed without reloading when storage throws SecurityError or QuotaExceededError', () => {
    const readBlockedStorage = {
      getItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
      setItem: vi.fn(),
    };

    const cleanupRead = registerVitePreloadErrorHandler({
      reload: reloadSpy,
      storage: readBlockedStorage,
    });
    const readBlockedEvent = createPreloadErrorEvent(new Error('Unable to preload CSS'));
    window.dispatchEvent(readBlockedEvent);
    expect(readBlockedEvent.defaultPrevented).toBe(false);
    expect(reloadSpy).not.toHaveBeenCalled();
    cleanupRead();

    const writeBlockedStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
    };

    const cleanupWrite = registerVitePreloadErrorHandler({
      reload: reloadSpy,
      storage: writeBlockedStorage,
    });
    const writeBlockedEvent = createPreloadErrorEvent(new Error('Unable to preload CSS'));
    window.dispatchEvent(writeBlockedEvent);
    expect(writeBlockedEvent.defaultPrevented).toBe(false);
    expect(reloadSpy).not.toHaveBeenCalled();
    cleanupWrite();
  });

  it('is idempotent when registered twice on default window target', () => {
    const firstCleanup = registerVitePreloadErrorHandler({ reload: reloadSpy });
    const secondCleanup = registerVitePreloadErrorHandler({ reload: reloadSpy });

    expect(secondCleanup).toBe(firstCleanup);
    firstCleanup();
  });
});
