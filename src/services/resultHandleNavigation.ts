import { buildRoute } from '../constants/routes';
import {
  isOpaqueResultHandle,
  isValidOpaqueResultTarget,
  isValidRtdbResultId,
  type OpaqueResultTarget,
} from '../constants/resultHandleCodec';
import {
  createBookResultRouteHandle,
  parseBookResultRouteHandle,
} from './bookResult.browser';
import {
  isResultHandleWorkerConfigured,
  mintResultHandle,
  ResultHandleClientError,
  type ResultHandleCallOptions,
} from './resultHandleClient';

const DEFAULT_MINT_TIMEOUT_MS = 8_000;

export type ResultHandleInput = string | OpaqueResultTarget;

export type NormalizedResultHandleInput =
  | {
    readonly alreadyOpaque: true;
    readonly handle: string;
  }
  | {
    readonly alreadyOpaque: false;
    readonly target: OpaqueResultTarget;
    readonly legacyParam: string;
  };

export interface MintResultHandleOrFailOptions extends ResultHandleCallOptions {
  /** Bounded timeout in ms when minting against the Worker. Defaults to 8000ms. */
  readonly timeoutMs?: number;
  /**
   * When true, always invoke `mintResultHandle` even if `VITE_RESULT_HANDLE_WORKER_URL`
   * is unset (e.g. attempt switching while already on an opaque `?result=rh1_...` URL).
   */
  readonly forceMint?: boolean;
}

export function normalizeResultHandleTarget(
  input: ResultHandleInput,
): NormalizedResultHandleInput | null {
  if (typeof input === 'string') {
    if (!input) return null;
    if (isOpaqueResultHandle(input)) {
      return { alreadyOpaque: true, handle: input };
    }
    const bookAddress = parseBookResultRouteHandle(input);
    if (bookAddress) {
      return {
        alreadyOpaque: false,
        target: { kind: 'book_result', address: bookAddress },
        legacyParam: input,
      };
    }
    if (isValidRtdbResultId(input)) {
      return {
        alreadyOpaque: false,
        target: { kind: 'rtdb_result', resultId: input },
        legacyParam: input,
      };
    }
    return null;
  }

  if (!isValidOpaqueResultTarget(input)) {
    return null;
  }
  const legacyParam = input.kind === 'rtdb_result'
    ? input.resultId
    : createBookResultRouteHandle(input.address);
  return {
    alreadyOpaque: false,
    target: input,
    legacyParam,
  };
}

export function formatResultHandleMintError(error: unknown): string {
  if (error instanceof ResultHandleClientError) {
    if (
      error.code === 'forbidden'
      || error.code === 'unauthorized'
      || error.code === 'unauthenticated'
    ) {
      return 'You do not have access to open this result.';
    }
    if (error.code === 'not_found') {
      return 'This result is no longer available.';
    }
    if (error.code === 'rate_limited') {
      return 'Too many requests right now. Please wait a moment and try again.';
    }
    if (error.code === 'invalid_target' || error.code === 'invalid_handle') {
      return 'This result link is invalid.';
    }
  }
  return 'Could not open this result right now. Please try again.';
}

export function isTrustedNotificationWorkerConfigured(
  env?: { readonly VITE_NOTIFICATION_COMMAND_WORKER_URL?: string },
): boolean {
  const source = env ?? ((import.meta.env ?? {}) as { readonly VITE_NOTIFICATION_COMMAND_WORKER_URL?: string });
  return typeof source.VITE_NOTIFICATION_COMMAND_WORKER_URL === 'string'
    && source.VITE_NOTIFICATION_COMMAND_WORKER_URL.trim().length > 0;
}

/**
 * Resolves a route param (`rh1_...`) for an RTDB or Book result:
 * - Already-opaque `rh1_...` handles pass through unchanged.
 * - When `VITE_RESULT_HANDLE_WORKER_URL` is unset (offline unit tests) and `forceMint`
 *   is not set, degrades cleanly to the legacy param (`resultId` or `br_...`).
 * - When `VITE_RESULT_HANDLE_WORKER_URL` IS configured (Spare & Production), FAILS CLOSED
 *   on any error (`403`, `404`, `429`, `5xx`, timeout, network failure, or malformed handle)
 *   and NEVER downgrades to a raw RTDB key or cleartext `br_...` URL.
 */
export async function mintResultHandleOrFail(
  input: ResultHandleInput,
  options: MintResultHandleOrFailOptions = {},
): Promise<string> {
  const normalized = normalizeResultHandleTarget(input);
  if (!normalized) {
    throw new ResultHandleClientError('invalid_target', 400);
  }
  if (normalized.alreadyOpaque) {
    return normalized.handle;
  }

  const workerConfigured = options.baseUrl !== undefined
    ? options.baseUrl.trim().length > 0
    : isResultHandleWorkerConfigured(options.env);

  if (!workerConfigured && !options.forceMint) {
    return normalized.legacyParam;
  }

  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_MINT_TIMEOUT_MS;
  const controller = new AbortController();
  const outerSignal = options.signal;
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort();
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const callOptions: ResultHandleCallOptions = {
      ...(options.baseUrl !== undefined ? { baseUrl: options.baseUrl } : {}),
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.getIdToken !== undefined ? { getIdToken: options.getIdToken } : {}),
      ...(options.uid !== undefined ? { uid: options.uid } : {}),
      signal: controller.signal,
    };
    const handle = await mintResultHandle(normalized.target, callOptions);
    if (!isOpaqueResultHandle(handle)) {
      throw new ResultHandleClientError('invalid_response', 502);
    }
    return handle;
  } finally {
    clearTimeout(timer);
    if (outerSignal) {
      outerSignal.removeEventListener('abort', onOuterAbort);
    }
  }
}

export async function buildOpaqueResultDetailLinkOrFail(
  input: ResultHandleInput,
  options: MintResultHandleOrFailOptions = {},
): Promise<string> {
  const handle = await mintResultHandleOrFail(input, options);
  return buildRoute('RESULT_DETAIL', { resultId: handle });
}
