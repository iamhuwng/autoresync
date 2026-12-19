import {
  decryptOpaqueResultHandle,
  isOpaqueResultHandle,
  isValidOpaqueResultTarget,
  mintOpaqueResultHandle,
  parseResultHandleKeyring,
  type OpaqueResultTarget,
  type ResultHandleKeyring,
} from '../src/constants/resultHandleCodec.ts';
// @ts-ignore JavaScript module has no declaration file.
import { parseSpareAllowedLocalhostOrigins } from './src/upload-worker/cors-policy.js';
// @ts-ignore JavaScript module has no declaration file.
import { createFirebaseVerifier } from './src/upload-worker/firebase-verification.js';
import {
  RequestAuthorizationSession,
  SubrequestBudget,
  SubrequestBudgetExceededError,
  createProductionResultHandlesDataAccess,
} from './src/result-handles/authz.ts';
import { ResultHandlesUpstreamError } from './src/result-handles/oauth.ts';
import type {
  ResultHandlesWorkerEnv,
  ResultHandlesWorkerOptions,
} from './src/result-handles/types.ts';

const ALLOWED_CORS_METHODS = new Set(['POST', 'OPTIONS']);
const ALLOWED_CORS_HEADERS = ['Authorization', 'Content-Type', 'X-Request-Id'] as const;
const ALLOWED_CORS_HEADER_SET = new Set(ALLOWED_CORS_HEADERS.map((h) => h.toLowerCase()));

const MAX_SINGLE_BODY_BYTES = 4 * 1024;
const MAX_BATCH_BODY_BYTES = 32 * 1024;
const MAX_BATCH_TOTAL_TARGETS = 15;
const MAX_BATCH_BOOK_TARGETS = 8;
const DEFAULT_SUBREQUEST_BUDGET = 40;
const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;

const ENDPOINTS = new Set([
  '/results/handles/mint',
  '/results/handles/mint-batch',
  '/results/handles/resolve',
]);

const textDecoder = new TextDecoder();

const readBoundedBodyText = async (
  request: Request,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly text: string } | { readonly ok: false; readonly status: 400 | 413; readonly code: string }> => {
  if (!request.body) {
    return { ok: true, text: '' };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, code: 'payload_too_large' };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false, status: 400, code: 'invalid_json' };
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: textDecoder.decode(combined) };
};

const asRecord = (value: unknown): Record<string, unknown> | null => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
);

const parseAllowedOrigins = (env: ResultHandlesWorkerEnv): Set<string> => {
  const origins = new Set<string>();
  const raw = typeof env.RESULT_HANDLES_ALLOWED_ORIGINS === 'string'
    ? env.RESULT_HANDLES_ALLOWED_ORIGINS
    : '';
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const url = new URL(trimmed);
      if (url.origin === trimmed) {
        origins.add(trimmed);
      }
    } catch {
      // Ignore malformed config entries fail-closed.
    }
  }
  const spareLocalhost = parseSpareAllowedLocalhostOrigins(env) as Set<string>;
  for (const origin of spareLocalhost) {
    origins.add(origin);
  }
  return origins;
};

const baseHeaders = (origin: string | null, allowedOrigin: boolean): Headers => {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  });
  if (origin && allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', ALLOWED_CORS_HEADERS.join(', '));
  }
  return headers;
};

const jsonResponse = (
  body: unknown,
  status: number,
  origin: string | null,
  allowedOrigin: boolean,
): Response => {
  const headers = baseHeaders(origin, allowedOrigin);
  headers.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers });
};

const extractBearerToken = (header: string | null): string | null => {
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
};

const readBoundedJsonObject = async (
  request: Request,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly body: Record<string, unknown> } | { readonly ok: false; readonly status: 400 | 413 | 415; readonly code: string }> => {
  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return { ok: false, status: 415, code: 'content_type_required' };
  }

  const contentLength = request.headers.get('Content-Length');
  if (contentLength !== null && (!/^\d+$/u.test(contentLength.trim()) || Number(contentLength) > maxBytes)) {
    return { ok: false, status: 413, code: 'payload_too_large' };
  }

  const readResult = await readBoundedBodyText(request, maxBytes);
  if (!readResult.ok) {
    return readResult;
  }
  const rawText = readResult.text;

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 400, code: 'invalid_json' };
  }

  const record = asRecord(parsed);
  if (!record) {
    return { ok: false, status: 400, code: 'invalid_body' };
  }
  return { ok: true, body: record };
};

const handlePreflight = (
  request: Request,
  origin: string | null,
  allowedOrigins: Set<string>,
): Response => {
  const vary = 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers';
  if (!origin || !allowedOrigins.has(origin)) {
    return new Response(null, {
      status: 403,
      headers: { 'Cache-Control': 'no-store', Vary: vary },
    });
  }

  const requestedMethod = request.headers.get('Access-Control-Request-Method')?.toUpperCase() ?? '';
  if (!requestedMethod || !ALLOWED_CORS_METHODS.has(requestedMethod)) {
    return new Response(null, {
      status: 405,
      headers: { 'Cache-Control': 'no-store', Vary: vary },
    });
  }

  const requestedHeaders = (request.headers.get('Access-Control-Request-Headers') ?? '')
    .split(',')
    .map((header) => header.trim().toLowerCase())
    .filter(Boolean);
  if (requestedHeaders.some((header) => !ALLOWED_CORS_HEADER_SET.has(header))) {
    return new Response(null, {
      status: 403,
      headers: { 'Cache-Control': 'no-store', Vary: vary },
    });
  }

  return new Response(null, {
    status: 204,
    headers: {
      'Cache-Control': 'no-store',
      Vary: vary,
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': ALLOWED_CORS_HEADERS.join(', '),
      'Access-Control-Max-Age': '600',
    },
  });
};

const enforceRateLimit = async (
  uid: string,
  request: Request,
  env: ResultHandlesWorkerEnv,
  customRateLimit?: ResultHandlesWorkerOptions['rateLimit'],
): Promise<boolean> => {
  const ip = request.headers.get('CF-Connecting-IP')?.trim() || 'unknown';
  const keys: readonly [string, string] = [
    `result_handles_uid:${uid}`,
    `result_handles_ip:${ip}`,
  ];
  if (customRateLimit) {
    return customRateLimit(keys, env);
  }
  const limiter = env.RESULT_HANDLES_RATE_LIMITER;
  if (!limiter || typeof limiter.limit !== 'function') {
    throw new ResultHandlesUpstreamError('rate_limiter_unconfigured', 503);
  }
  const [uidResult, ipResult] = await Promise.all([
    limiter.limit({ key: keys[0] }),
    limiter.limit({ key: keys[1] }),
  ]);
  return Boolean(uidResult?.success && ipResult?.success);
};

const loadKeyring = (env: ResultHandlesWorkerEnv): ResultHandleKeyring => {
  const raw = typeof env.RESULT_HANDLE_KEYRING === 'string' ? env.RESULT_HANDLE_KEYRING : '';
  try {
    return parseResultHandleKeyring(raw);
  } catch {
    throw new ResultHandlesUpstreamError('keyring_unconfigured', 503);
  }
};

export const createResultHandlesWorker = (options: ResultHandlesWorkerOptions = {}) => {
  const firebaseVerifier = options.firebaseVerifier ?? createFirebaseVerifier();
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const subrequestBudgetLimit = options.subrequestBudgetLimit ?? DEFAULT_SUBREQUEST_BUDGET;

  return {
    async fetch(request: Request, env: ResultHandlesWorkerEnv): Promise<Response> {
      const url = new URL(request.url);
      const origin = request.headers.get('Origin');
      const allowedOrigins = parseAllowedOrigins(env);
      const originAllowed = origin !== null && allowedOrigins.has(origin);

      if (origin !== null && !originAllowed) {
        return jsonResponse({ error: 'origin_denied' }, 403, origin, false);
      }

      if (request.method === 'OPTIONS') {
        return handlePreflight(request, origin, allowedOrigins);
      }

      if (!ENDPOINTS.has(url.pathname) || url.search) {
        return jsonResponse({ error: 'not_found' }, 404, origin, originAllowed);
      }

      if (request.method !== 'POST') {
        return jsonResponse({ error: 'method_not_allowed' }, 405, origin, originAllowed);
      }

      const authHeader = request.headers.get('Authorization');
      const callerIdToken = extractBearerToken(authHeader);
      if (!callerIdToken) {
        return jsonResponse({ error: 'unauthorized' }, 401, origin, originAllowed);
      }

      const identity = await firebaseVerifier.verifyAuthorizationHeader(authHeader, env);
      if (!identity?.valid) {
        if (identity?.reason === 'jwks_unavailable' || identity?.reason === 'missing_project_id') {
          return jsonResponse({ error: 'auth_service_unavailable' }, 503, origin, originAllowed);
        }
        return jsonResponse({ error: 'unauthorized' }, 401, origin, originAllowed);
      }
      if (!identity.uid || !UID_PATTERN.test(identity.uid)) {
        return jsonResponse({ error: 'unauthorized' }, 401, origin, originAllowed);
      }

      try {
        const withinLimit = await enforceRateLimit(identity.uid, request, env, options.rateLimit);
        if (!withinLimit) {
          return jsonResponse({ error: 'rate_limited' }, 429, origin, originAllowed);
        }

        const keyring = loadKeyring(env);
        const maxBodyBytes = url.pathname === '/results/handles/mint-batch'
          ? MAX_BATCH_BODY_BYTES
          : MAX_SINGLE_BODY_BYTES;
        const parsedBody = await readBoundedJsonObject(request, maxBodyBytes);
        if (!parsedBody.ok) {
          return jsonResponse({ error: parsedBody.code }, parsedBody.status, origin, originAllowed);
        }

        const budget = new SubrequestBudget(subrequestBudgetLimit);
        const chargeSubrequest = (label: string) => budget.charge(label);
        const dataAccess = options.createDataAccess
          ? options.createDataAccess(env, fetchImpl, chargeSubrequest)
          : createProductionResultHandlesDataAccess({
            env,
            fetchImpl,
            now,
            chargeSubrequest,
          });
        const session = new RequestAuthorizationSession({
          uid: identity.uid,
          callerIdToken,
          request,
          env,
          dataAccess,
          budget,
          now,
        });

        if (url.pathname === '/results/handles/mint') {
          const target = parsedBody.body.target;
          if (!isValidOpaqueResultTarget(target)) {
            return jsonResponse({ error: 'invalid_target' }, 400, origin, originAllowed);
          }
          const authz = await session.authorizeTarget(target);
          if (!authz.ok) {
            return jsonResponse({ error: authz.code }, authz.status, origin, originAllowed);
          }
          const handle = await mintOpaqueResultHandle(target, keyring);
          return jsonResponse({ handle }, 200, origin, originAllowed);
        }

        if (url.pathname === '/results/handles/mint-batch') {
          const rawTargets = parsedBody.body.targets;
          if (!Array.isArray(rawTargets) || rawTargets.length > MAX_BATCH_TOTAL_TARGETS) {
            return jsonResponse({ error: 'invalid_targets' }, 400, origin, originAllowed);
          }

          let bookCount = 0;
          const targets: OpaqueResultTarget[] = [];
          for (const candidate of rawTargets) {
            if (!isValidOpaqueResultTarget(candidate)) {
              return jsonResponse({ error: 'invalid_targets' }, 400, origin, originAllowed);
            }
            if (candidate.kind === 'book_result') {
              bookCount += 1;
              if (bookCount > MAX_BATCH_BOOK_TARGETS) {
                return jsonResponse({ error: 'batch_book_limit_exceeded' }, 400, origin, originAllowed);
              }
            }
            targets.push(candidate);
          }

          const handles: Array<string | null> = [];
          for (const target of targets) {
            const worstCaseCost = session.estimateWorstCaseSubrequests(target);
            if (!budget.canAfford(worstCaseCost)) {
              return jsonResponse({ error: 'batch_budget_exceeded' }, 400, origin, originAllowed);
            }
            const authz = await session.authorizeTarget(target);
            if (!authz.ok) {
              handles.push(null);
            } else {
              handles.push(await mintOpaqueResultHandle(target, keyring));
            }
          }
          return jsonResponse({ handles }, 200, origin, originAllowed);
        }

        // POST /results/handles/resolve
        const rawHandle = parsedBody.body.handle;
        if (!isOpaqueResultHandle(rawHandle)) {
          return jsonResponse({ error: 'invalid_handle' }, 400, origin, originAllowed);
        }
        const target = await decryptOpaqueResultHandle(rawHandle, keyring);
        if (!target) {
          return jsonResponse({ error: 'invalid_handle' }, 400, origin, originAllowed);
        }
        const authz = await session.authorizeTarget(target);
        if (!authz.ok) {
          return jsonResponse({ error: authz.code }, authz.status, origin, originAllowed);
        }
        return jsonResponse(target, 200, origin, originAllowed);
      } catch (error) {
        if (error instanceof SubrequestBudgetExceededError) {
          return jsonResponse({ error: 'batch_budget_exceeded' }, 400, origin, originAllowed);
        }
        if (error instanceof ResultHandlesUpstreamError) {
          return jsonResponse({ error: error.code }, error.status, origin, originAllowed);
        }
        return jsonResponse({ error: 'internal_error' }, 503, origin, originAllowed);
      }
    },
  };
};

const defaultWorker = createResultHandlesWorker();
export default defaultWorker;
