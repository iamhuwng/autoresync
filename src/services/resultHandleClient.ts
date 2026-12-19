import { auth } from './firebase';
import {
  isOpaqueResultHandle,
  isValidOpaqueResultTarget,
  type OpaqueResultTarget,
} from '../constants/resultHandleCodec';

const MAX_RESPONSE_BYTES = 32 * 1024;
const MAX_CACHE_ENTRIES = 256;

export type ResultHandleClientErrorCode =
  | 'not_configured'
  | 'unauthenticated'
  | 'invalid_handle'
  | 'invalid_target'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'invalid_response'
  | 'network_failure'
  | 'server_unavailable';

export class ResultHandleClientError extends Error {
  constructor(
    readonly code: ResultHandleClientErrorCode,
    readonly status = 0,
  ) {
    super(`result_handle_client_${code}`);
    this.name = 'ResultHandleClientError';
  }
}

export interface ResultHandleClientEnv {
  readonly VITE_RESULT_HANDLE_WORKER_URL?: string;
}

export interface ResultHandleCallOptions {
  readonly baseUrl?: string;
  readonly env?: ResultHandleClientEnv;
  readonly fetchImpl?: typeof fetch;
  readonly getIdToken?: (forceRefresh?: boolean) => Promise<string | null | undefined>;
  readonly uid?: string | null;
  readonly signal?: AbortSignal;
}

const resolveCache = new Map<string, OpaqueResultTarget>();
const mintCache = new Map<string, string>();
let lastObservedUid: string | null = null;
let authListenerBound = false;

const asRecord = (value: unknown): Record<string, unknown> | null => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
);

const lruGet = <T>(cache: Map<string, T>, key: string): T | undefined => {
  if (!cache.has(key)) return undefined;
  const value = cache.get(key)!;
  cache.delete(key);
  cache.set(key, value);
  return value;
};

const lruSet = <T>(cache: Map<string, T>, key: string, value: T): void => {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
};

export const clearResultHandleClientCache = (): void => {
  resolveCache.clear();
  mintCache.clear();
  lastObservedUid = null;
};

const bindAuthListenerOnce = (): void => {
  if (authListenerBound) return;
  authListenerBound = true;
  if (auth && typeof auth.onAuthStateChanged === 'function') {
    try {
      auth.onAuthStateChanged((nextUser) => {
        const nextUid = nextUser?.uid ?? null;
        if (nextUid !== lastObservedUid) {
          resolveCache.clear();
          mintCache.clear();
          lastObservedUid = nextUid;
        }
      });
    } catch {
      // Ignore in partial test mocks where auth.onAuthStateChanged is unavailable.
    }
  }
};

const syncCacheUid = (uid: string | null): void => {
  bindAuthListenerOnce();
  if (uid !== lastObservedUid) {
    resolveCache.clear();
    mintCache.clear();
    lastObservedUid = uid;
  }
};

const canonicalTargetKey = (target: OpaqueResultTarget): string => {
  if (target.kind === 'rtdb_result') {
    return `r\0${target.resultId}`;
  }
  const { bookId, studentId, groupKey, homeworkId, contextKind, contextId } = target.address;
  return `b\0${bookId}\0${studentId}\0${groupKey}\0${homeworkId ?? ''}\0${contextKind ?? ''}\0${contextId ?? ''}`;
};

const validateWorkerOrigin = (rawUrl: string): string | null => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:')
      || (url.protocol === 'http:' && url.hostname !== 'localhost')
      || url.username !== ''
      || url.password !== ''
      || !/^\/+$/u.test(url.pathname)
      || url.search !== ''
      || url.hash !== ''
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
};

const resolveWorkerOrigin = (options: ResultHandleCallOptions = {}): string | null => {
  const env = options.env ?? ((import.meta.env ?? {}) as ResultHandleClientEnv);
  const raw = options.baseUrl ?? env.VITE_RESULT_HANDLE_WORKER_URL ?? '';
  return typeof raw === 'string' ? validateWorkerOrigin(raw) : null;
};

export const isResultHandleWorkerConfigured = (env?: ResultHandleClientEnv): boolean => (
  resolveWorkerOrigin({ env }) !== null
);

const getCurrentAuthContext = async (
  options: ResultHandleCallOptions,
): Promise<{ readonly uid: string; readonly token: string }> => {
  const uid = options.uid !== undefined ? options.uid : (auth?.currentUser?.uid ?? null);
  syncCacheUid(uid);
  if (!uid) {
    throw new ResultHandleClientError('unauthenticated', 401);
  }

  let token: string | null | undefined;
  try {
    token = options.getIdToken
      ? await options.getIdToken(false)
      : await auth?.currentUser?.getIdToken(false);
  } catch {
    throw new ResultHandleClientError('unauthenticated', 401);
  }
  if (!token) {
    throw new ResultHandleClientError('unauthenticated', 401);
  }
  return { uid, token };
};

const parseBoundedResponseJson = async (response: Response): Promise<unknown> => {
  const claimed = response.headers.get('content-length');
  if (claimed !== null && (!/^\d+$/u.test(claimed.trim()) || Number(claimed) > MAX_RESPONSE_BYTES)) {
    throw new ResultHandleClientError('invalid_response', 502);
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    throw new ResultHandleClientError('invalid_response', 502);
  }
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ResultHandleClientError('invalid_response', 502);
  }
};

const classifyHttpError = (status: number): ResultHandleClientError => {
  if (status === 400) return new ResultHandleClientError('invalid_handle', status);
  if (status === 401) return new ResultHandleClientError('unauthorized', status);
  if (status === 403) return new ResultHandleClientError('forbidden', status);
  if (status === 404) return new ResultHandleClientError('not_found', status);
  if (status === 429) return new ResultHandleClientError('rate_limited', status);
  return new ResultHandleClientError('server_unavailable', status);
};

const postToWorker = async (
  path: string,
  payload: Record<string, unknown>,
  token: string,
  options: ResultHandleCallOptions,
): Promise<unknown> => {
  const origin = resolveWorkerOrigin(options);
  if (!origin) {
    throw new ResultHandleClientError('not_configured', 0);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${origin}${path}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: options.signal,
    });
  } catch {
    throw new ResultHandleClientError('network_failure', 0);
  }

  const body = await parseBoundedResponseJson(response);
  if (!response.ok) {
    throw classifyHttpError(response.status);
  }
  return body;
};

export const resolveResultHandle = async (
  handle: string,
  options: ResultHandleCallOptions = {},
): Promise<OpaqueResultTarget> => {
  if (!isOpaqueResultHandle(handle)) {
    throw new ResultHandleClientError('invalid_handle', 400);
  }

  const { uid, token } = await getCurrentAuthContext(options);
  const forwardKey = `${uid}:${handle}`;
  const cached = lruGet(resolveCache, forwardKey);
  if (cached) {
    return cached;
  }

  try {
    const body = await postToWorker('/results/handles/resolve', { handle }, token, options);
    if (!isValidOpaqueResultTarget(body)) {
      throw new ResultHandleClientError('invalid_response', 502);
    }
    lruSet(resolveCache, forwardKey, body);
    lruSet(mintCache, `${uid}:${canonicalTargetKey(body)}`, handle);
    return body;
  } catch (error) {
    if (
      error instanceof ResultHandleClientError
      && (error.code === 'unauthorized' || error.code === 'forbidden' || error.code === 'not_found')
    ) {
      resolveCache.delete(forwardKey);
    }
    throw error;
  }
};

export const mintResultHandle = async (
  target: OpaqueResultTarget,
  options: ResultHandleCallOptions = {},
): Promise<string> => {
  if (!isValidOpaqueResultTarget(target)) {
    throw new ResultHandleClientError('invalid_target', 400);
  }

  const { uid, token } = await getCurrentAuthContext(options);
  const reverseKey = `${uid}:${canonicalTargetKey(target)}`;
  const cached = lruGet(mintCache, reverseKey);
  if (cached) {
    return cached;
  }

  try {
    const body = asRecord(await postToWorker('/results/handles/mint', { target }, token, options));
    if (!body || !isOpaqueResultHandle(body.handle)) {
      throw new ResultHandleClientError('invalid_response', 502);
    }
    lruSet(mintCache, reverseKey, body.handle);
    lruSet(resolveCache, `${uid}:${body.handle}`, target);
    return body.handle;
  } catch (error) {
    if (
      error instanceof ResultHandleClientError
      && (error.code === 'unauthorized' || error.code === 'forbidden' || error.code === 'not_found')
    ) {
      mintCache.delete(reverseKey);
    }
    throw error;
  }
};

export const mintResultHandlesBatch = async (
  targets: readonly OpaqueResultTarget[],
  options: ResultHandleCallOptions = {},
): Promise<readonly (string | null)[]> => {
  if (!Array.isArray(targets) || targets.some((target) => !isValidOpaqueResultTarget(target))) {
    throw new ResultHandleClientError('invalid_target', 400);
  }
  if (targets.length === 0) return [];

  const { uid, token } = await getCurrentAuthContext(options);
  const results: Array<string | null> = new Array(targets.length).fill(null);
  const uncachedIndices: number[] = [];
  const uncachedTargets: OpaqueResultTarget[] = [];

  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i]!;
    const cached = lruGet(mintCache, `${uid}:${canonicalTargetKey(target)}`);
    if (cached) {
      results[i] = cached;
    } else {
      uncachedIndices.push(i);
      uncachedTargets.push(target);
    }
  }

  if (uncachedTargets.length === 0) {
    return results;
  }

  const body = asRecord(
    await postToWorker('/results/handles/mint-batch', { targets: uncachedTargets }, token, options),
  );
  if (!body || !Array.isArray(body.handles) || body.handles.length !== uncachedTargets.length) {
    throw new ResultHandleClientError('invalid_response', 502);
  }

  for (let i = 0; i < body.handles.length; i += 1) {
    const handle = body.handles[i];
    if (handle !== null && !isOpaqueResultHandle(handle)) {
      throw new ResultHandleClientError('invalid_response', 502);
    }
    const targetIndex = uncachedIndices[i]!;
    const target = uncachedTargets[i]!;
    results[targetIndex] = handle;
    if (handle !== null) {
      lruSet(mintCache, `${uid}:${canonicalTargetKey(target)}`, handle);
      lruSet(resolveCache, `${uid}:${handle}`, target);
    }
  }

  return results;
};
