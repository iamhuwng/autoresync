import {
    createElement,
    lazy,
    useState,
    type ComponentProps,
    type ComponentType,
    type ReactElement,
} from 'react';
import { attemptPreloadChunkReload, isChunkReloadInFlight } from './preloadErrorRecovery';
import { getLazyRetryGeneration } from './lazyRetryRegistry';

/**
 * lazyWithRetry — Drop-in replacement for React.lazy()
 *
 * Handles the "Unexpected token '<'" error that occurs when:
 * 1. A new deployment creates JS chunks with new content hashes
 * 2. The browser has a stale index.html referencing old chunk filenames
 * 3. The server returns index.html (HTML) instead of the expected JS chunk
 * 4. The browser fails to parse HTML as JavaScript
 *
 * Recovery strategy:
 * - On chunk load failure, force a full page reload to fetch the new index.html
 * - Use sessionStorage to prevent infinite reload loops (max 1 retry)
 *
 * Preload fast-path:
 * - Exposes an idempotent `.preload()` method on the returned component.
 * - If `.preload()` resolved before a component instance mounts, that mount
 *   renders the resolved component synchronously with zero Suspense throw.
 * - If not yet resolved at mount time, that mount stays on `React.lazy(...)`
 *   for its lifetime so resolving never changes element type or remounts.
 */

function isChunkLoadError(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    const msg = error.message.toLowerCase();
    return (
        msg.includes('failed to fetch dynamically imported module') ||
        msg.includes('unexpected token') ||
        msg.includes('loading chunk') ||
        msg.includes('loading css chunk') ||
        msg.includes('dynamically imported module') ||
        error.name === 'ChunkLoadError'
    );
}

export type PreloadableLazyComponent<
    M extends { default: ComponentType<any> }
> = ((props: ComponentProps<M['default']>) => ReactElement | null) & {
    preload: () => Promise<M>;
    displayName?: string;
};

export function lazyWithRetry<M extends { default: ComponentType<any> }>(
    importFn: () => Promise<M>
): PreloadableLazyComponent<M> {
    let loadedModule: M | null = null;
    let LoadedComponent: M['default'] | null = null;
    let inflight: Promise<M> | null = null;
    let lazyComponent: ReturnType<typeof lazy> | null = null;
    let observedRetryGeneration = getLazyRetryGeneration();

    const load = (): Promise<M> => {
        if (loadedModule) {
            return Promise.resolve(loadedModule);
        }
        if (inflight) {
            return inflight;
        }
        inflight = importFn().then(
            (mod) => {
                loadedModule = mod;
                LoadedComponent = mod.default;
                return mod;
            },
            (error: unknown) => {
                inflight = null;
                throw error;
            }
        );
        return inflight;
    };

    const loadWithRetry = (): Promise<M> =>
        load().catch((error: unknown) => {
            if (isChunkReloadInFlight()) {
                return new Promise<M>(() => {});
            }

            if (!isChunkLoadError(error)) {
                throw error;
            }

            console.warn('[lazyWithRetry] Chunk load failed, checking retry status...', error);
            const outcome = attemptPreloadChunkReload(error);
            if (outcome === 'reloading') {
                return new Promise<M>(() => {});
            }

            // Storage unavailable, reload failed, or the one retry was already
            // consumed. Let the ErrorBoundary render its recovery actions.
            throw error;
        });

    lazyComponent = lazy(loadWithRetry);

    const Preloadable = ((props: ComponentProps<M['default']>) => {
        const [SyncComponent] = useState<M['default'] | null>(() => LoadedComponent);
        const [InstanceLazy] = useState(() => {
            const retryGeneration = getLazyRetryGeneration();
            if (retryGeneration !== observedRetryGeneration) {
                observedRetryGeneration = retryGeneration;
                lazyComponent = lazy(loadWithRetry);
            }
            return lazyComponent!;
        });
        if (SyncComponent) {
            return createElement(SyncComponent, props);
        }
        return createElement(InstanceLazy, props);
    }) as PreloadableLazyComponent<M>;

    Preloadable.preload = load;

    return Preloadable;
}

export default lazyWithRetry;
