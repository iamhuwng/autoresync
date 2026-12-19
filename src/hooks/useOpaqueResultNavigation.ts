import { useCallback, useEffect, useRef } from 'react';
import { toast } from '../components/modern';
import type { RouteQueryValue } from '../constants/routes';
import { useAppNavigate, type AppNavigateOptions } from './useAppNavigate';
import { isResultHandleWorkerConfigured } from '../services/resultHandleClient';
import {
  formatResultHandleMintError,
  mintResultHandleOrFail,
  normalizeResultHandleTarget,
  type ResultHandleInput,
} from '../services/resultHandleNavigation';

export interface OpaqueResultActionOptions {
  readonly errorMessage?: string;
  readonly silentError?: boolean;
  readonly forceMint?: boolean;
  readonly timeoutMs?: number;
  readonly onBeforeNavigate?: (handle: string) => void;
}

/**
 * Router-free React hook for minting opaque `rh1_...` handles with explicit fail-closed
 * semantics, stale-click cancellation, and abort-on-unmount safety.
 */
export function useOpaqueResultHandle() {
  const isMountedRef = useRef(true);
  const seqRef = useRef(0);
  const inFlightControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      inFlightControllerRef.current?.abort();
      inFlightControllerRef.current = null;
    };
  }, []);

  const cancelInFlight = useCallback(() => {
    inFlightControllerRef.current?.abort();
    inFlightControllerRef.current = null;
    seqRef.current += 1;
  }, []);

  const runWithOpaqueHandle = useCallback(
    (
      input: ResultHandleInput,
      onResolved: (handle: string) => void,
      options?: OpaqueResultActionOptions,
    ): Promise<boolean> => {
      const normalized = normalizeResultHandleTarget(input);
      if (!normalized) {
        if (!options?.silentError) {
          toast.error(options?.errorMessage ?? 'This result link is invalid.');
        }
        return Promise.resolve(false);
      }

      if (normalized.alreadyOpaque || (!options?.forceMint && !isResultHandleWorkerConfigured())) {
        cancelInFlight();
        const param = normalized.alreadyOpaque ? normalized.handle : normalized.legacyParam;
        options?.onBeforeNavigate?.(param);
        onResolved(param);
        return Promise.resolve(true);
      }

      inFlightControllerRef.current?.abort();
      const controller = new AbortController();
      inFlightControllerRef.current = controller;
      const seq = ++seqRef.current;

      return mintResultHandleOrFail(input, {
        signal: controller.signal,
        forceMint: options?.forceMint,
        timeoutMs: options?.timeoutMs,
      })
        .then((handle) => {
          if (!isMountedRef.current || seqRef.current !== seq) {
            return false;
          }
          if (inFlightControllerRef.current === controller) {
            inFlightControllerRef.current = null;
          }
          options?.onBeforeNavigate?.(handle);
          onResolved(handle);
          return true;
        })
        .catch((error: unknown) => {
          if (!isMountedRef.current || seqRef.current !== seq) {
            return false;
          }
          if (inFlightControllerRef.current === controller) {
            inFlightControllerRef.current = null;
          }
          if (!options?.silentError) {
            toast.error(options?.errorMessage ?? formatResultHandleMintError(error));
          }
          return false;
        });
    },
    [cancelInFlight],
  );

  return {
    runWithOpaqueHandle,
    cancelInFlight,
  };
}

/**
 * Shared React hook for cutting over result navigations and `?result=` URL updates
 * to opaque `rh1_...` handles with explicit fail-closed semantics:
 * - Unset Worker URL (offline tests): runs synchronously with legacy params unless `forceMint`.
 * - Configured Worker URL (Spare/Prod): mints `rh1_...` before navigating; on any failure
 *   surfaces an honest error toast, prevents navigation, and never downgrades to raw IDs.
 * - Safely deduplicates rapid clicks (latest click wins) and aborts on unmount.
 */
export function useOpaqueResultNavigation() {
  const { navigateTo } = useAppNavigate();
  const { runWithOpaqueHandle, cancelInFlight } = useOpaqueResultHandle();

  const openResultDetail = useCallback(
    (
      input: ResultHandleInput,
      navOptions?: AppNavigateOptions,
      options?: OpaqueResultActionOptions,
    ): Promise<boolean> => runWithOpaqueHandle(
      input,
      (handle) => {
        navigateTo('RESULT_DETAIL', { resultId: handle }, navOptions);
      },
      options,
    ),
    [navigateTo, runWithOpaqueHandle],
  );

  const openAcademicRecordResult = useCallback(
    (
      input: ResultHandleInput,
      navOptions?: Omit<AppNavigateOptions, 'query'> & { query?: Record<string, RouteQueryValue> },
      options?: OpaqueResultActionOptions,
    ): Promise<boolean> => runWithOpaqueHandle(
      input,
      (handle) => {
        navigateTo('STUDENT_ACADEMIC_RECORD', undefined, {
          ...navOptions,
          query: {
            ...(navOptions?.query ?? {}),
            result: handle,
          },
        });
      },
      options,
    ),
    [navigateTo, runWithOpaqueHandle],
  );

  return {
    openResultDetail,
    openAcademicRecordResult,
    runWithOpaqueHandle,
    cancelInFlight,
  };
}
