/**
 * Vite preload error recovery (`vite:preloadError`)
 *
 * Coordinates with `src/utils/lazyWithRetry.ts` via the shared `chunk-reload-retry`
 * sessionStorage key (`{ timestamp, scope, url }`, 30s TTL per pathname) so stale
 * Vite CSS/JS chunk preloads after a Firebase Hosting deployment trigger at most
 * one full page reload per route scope.
 *
 * Note: Vite dispatches `vite:preloadError` synchronously and inspects
 * `event.defaultPrevented` immediately after `window.dispatchEvent(event)`, so the
 * retry-guard read/write must execute synchronously in the browser event tick.
 */

export const CHUNK_RELOAD_RETRY_KEY = 'chunk-reload-retry';
export const CHUNK_RELOAD_RETRY_EXPIRY_MS = 30_000;

interface ChunkReloadRetryRecord {
  timestamp: number;
  scope: string;
  url: string;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

type RetryReadResult =
  | { status: 'ok'; record: ChunkReloadRetryRecord | null }
  | { status: 'unavailable' };

export type PreloadReloadOutcome = 'reloading' | 'exhausted' | 'unavailable' | 'failed';

export interface PreloadErrorRecoveryOptions {
  now?: () => number;
  reload?: () => void;
  getScope?: () => string;
  getHref?: () => string;
  storage?: StorageLike | null;
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

type VitePreloadErrorEvent = Event & {
  payload?: unknown;
};

let reloadInitiatedInCurrentPageLoad = false;
let defaultPreloadErrorCleanup: (() => void) | null = null;

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function getRetryScope(): string {
  if (typeof window === 'undefined') {
    return 'server';
  }

  return window.location.pathname || window.location.href;
}

function getCurrentHref(): string {
  if (typeof window === 'undefined') {
    return '';
  }

  return window.location.href;
}

function reloadCurrentPage(): void {
  window.location.reload();
}

function readRetryRecord(storage: StorageLike | null): RetryReadResult {
  if (!storage) {
    return { status: 'unavailable' };
  }

  try {
    const raw = storage.getItem(CHUNK_RELOAD_RETRY_KEY);
    if (!raw) {
      return { status: 'ok', record: null };
    }

    const parsed = JSON.parse(raw) as Partial<ChunkReloadRetryRecord> | null;
    if (
      parsed &&
      typeof parsed.timestamp === 'number' &&
      Number.isFinite(parsed.timestamp) &&
      typeof parsed.scope === 'string'
    ) {
      return {
        status: 'ok',
        record: {
          timestamp: parsed.timestamp,
          scope: parsed.scope,
          url: typeof parsed.url === 'string' ? parsed.url : '',
        },
      };
    }

    return { status: 'ok', record: null };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { status: 'ok', record: null };
    }
    return { status: 'unavailable' };
  }
}

function writeRetryRecord(
  storage: StorageLike | null,
  record: ChunkReloadRetryRecord,
): boolean {
  if (!storage) {
    return false;
  }

  try {
    storage.setItem(CHUNK_RELOAD_RETRY_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function attemptPreloadChunkReload(
  error: unknown,
  options: Omit<PreloadErrorRecoveryOptions, 'target'> = {},
): PreloadReloadOutcome {
  if (typeof window === 'undefined' && !options.storage) {
    return 'unavailable';
  }

  if (reloadInitiatedInCurrentPageLoad) {
    return 'reloading';
  }

  const storage = options.storage === undefined ? getDefaultStorage() : options.storage;
  const now = (options.now ?? Date.now)();
  const retryScope = (options.getScope ?? getRetryScope)();
  const existing = readRetryRecord(storage);

  if (existing.status === 'unavailable') {
    console.error(
      '[preloadErrorRecovery] sessionStorage is unavailable; skipping auto-reload to prevent reload loops.',
      error,
    );
    return 'unavailable';
  }

  if (
    existing.record &&
    existing.record.scope === retryScope &&
    now - existing.record.timestamp < CHUNK_RELOAD_RETRY_EXPIRY_MS
  ) {
    console.error(
      '[preloadErrorRecovery] Already retried recently. Skipping reload so error can surface.',
    );
    return 'exhausted';
  }

  const persisted = writeRetryRecord(storage, {
    timestamp: now,
    scope: retryScope,
    url: (options.getHref ?? getCurrentHref)(),
  });
  if (!persisted) {
    console.error(
      '[preloadErrorRecovery] Failed to persist retry guard; skipping auto-reload to prevent reload loops.',
      error,
    );
    return 'unavailable';
  }

  const reload = options.reload ?? reloadCurrentPage;
  try {
    markChunkReloadInFlight();
    console.log('[preloadErrorRecovery] Reloading page to fetch updated chunks...');
    reload();
    return 'reloading';
  } catch (reloadError) {
    reloadInitiatedInCurrentPageLoad = false;
    console.error('[preloadErrorRecovery] Failed to reload page after preload error.', reloadError);
    return 'failed';
  }
}

/** True after a Vite preload handler has synchronously committed to a reload. */
export function isChunkReloadInFlight(): boolean {
  return reloadInitiatedInCurrentPageLoad;
}

/** Shared with lazyWithRetry so the rejected import cannot reach an error boundary. */
export function markChunkReloadInFlight(): void {
  reloadInitiatedInCurrentPageLoad = true;
}

export function registerVitePreloadErrorHandler(
  options: PreloadErrorRecoveryOptions = {},
): () => void {
  const usesDefaultTarget = !options.target;
  const target = options.target ?? (typeof window !== 'undefined' ? window : null);
  if (!target) {
    return () => {};
  }

  if (usesDefaultTarget && defaultPreloadErrorCleanup) {
    return defaultPreloadErrorCleanup;
  }

  let disposed = false;

  const handlePreloadError = (event: Event) => {
    if (disposed) {
      return;
    }

    const preloadEvent = event as VitePreloadErrorEvent;
    const error = preloadEvent.payload ?? preloadEvent;
    console.warn('[preloadErrorRecovery] Vite preload error detected, checking retry status...', error);

    const outcome = attemptPreloadChunkReload(error, options);
    if (outcome === 'reloading') {
      preloadEvent.preventDefault();
    }
  };

  target.addEventListener('vite:preloadError', handlePreloadError);

  const cleanup = () => {
    disposed = true;
    target.removeEventListener('vite:preloadError', handlePreloadError);
    if (usesDefaultTarget && defaultPreloadErrorCleanup === cleanup) {
      defaultPreloadErrorCleanup = null;
    }
  };

  if (usesDefaultTarget) {
    defaultPreloadErrorCleanup = cleanup;
  }

  return cleanup;
}

export function resetPreloadErrorRecoveryForTests(): void {
  reloadInitiatedInCurrentPageLoad = false;
  if (defaultPreloadErrorCleanup) {
    defaultPreloadErrorCleanup();
  }
}
