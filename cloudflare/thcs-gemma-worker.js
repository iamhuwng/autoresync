import { createFirebaseVerifier } from './src/upload-worker/firebase-verification.js';
import {
  corsResponseHeaders,
  handleCorsPreflight,
  isApprovedOrigin,
  rejectDisallowedActualOrigin,
} from './src/upload-worker/cors-policy.js';
import { handleAiGatewayRequest } from './src/ai-gateway/routes.js';
import {
  computeActorHash,
  emitWorkerStructuredLog,
  extractRequestCorrelation,
  getTelemetryHmacSecret,
  resolveWorkerEnvironment,
} from './src/shared/structuredLogger.ts';

const AI_METHODS = 'GET, POST, PATCH, DELETE';
const AI_ALLOWED_HEADERS = ['Authorization', 'Content-Type', 'X-Request-Id'];
const AI_HEADERS = new Set(AI_ALLOWED_HEADERS.map((header) => header.toLowerCase()));
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(response.body, { status: response.status, headers });
}

function aiCorsHeaders(request, env) {
  const headers = corsResponseHeaders(request, env);
  if (headers['Access-Control-Allow-Origin']) {
    headers['Access-Control-Allow-Methods'] = AI_METHODS;
    headers['Access-Control-Allow-Headers'] = AI_ALLOWED_HEADERS.join(', ');
  }
  return headers;
}

function aiPreflight(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin || !isApprovedOrigin(origin, env)) {
    return new Response(null, { status: 403, headers: { Vary: 'Origin', ...SECURITY_HEADERS } });
  }
  const method = request.headers.get('Access-Control-Request-Method')?.toUpperCase();
  const requestedHeaders = (request.headers.get('Access-Control-Request-Headers') ?? '')
    .split(',').map((header) => header.trim().toLowerCase()).filter(Boolean);
  if (!AI_METHODS.split(', ').includes(method)) {
    return new Response(null, { status: 405, headers: { Vary: 'Origin', ...SECURITY_HEADERS } });
  }
  if (requestedHeaders.some((header) => !AI_HEADERS.has(header))) {
    return new Response(null, { status: 403, headers: { Vary: 'Origin', ...SECURITY_HEADERS } });
  }
  return new Response(null, {
    status: 204,
    headers: { ...SECURITY_HEADERS, ...aiCorsHeaders(request, env) },
  });
}

function resolveServiceName(env) {
  if (typeof env?.WORKER_SERVICE_NAME === 'string' && env.WORKER_SERVICE_NAME.trim()) {
    return env.WORKER_SERVICE_NAME.trim();
  }
  if (env?.AI_LISTENING_ONLY === 'true') return 'thcs-gemma-qualification';
  if (env?.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021') return 'thcs-gemma-spare';
  return 'thcs-gemma';
}

async function emitShellLog(env, correlation, uid, startedAt, { action, outcome, status, errorCode }) {
  try {
    const actorHash = await computeActorHash(uid, getTelemetryHmacSecret(env));
    emitWorkerStructuredLog({
      service: resolveServiceName(env),
      environment: resolveWorkerEnvironment(env),
      requestId: correlation.requestId,
      cfRay: correlation.cfRay,
      actorHash,
      action,
      outcome,
      status,
      durationMs: Date.now() - startedAt,
      ...(errorCode ? { errorCode } : {}),
    });
  } catch {
    // Never let logging failures mask the HTTP response.
  }
}

function shellErrorResponse(json, path, legacyError, aiRunError, status) {
  if (path === '/ai/run') {
    return json({ error: aiRunError, meta: { attempts: [] } }, status);
  }
  return json({ error: legacyError }, status);
}

export function createThcsGemmaWorker({ firebaseVerifier = createFirebaseVerifier(), taskRegistry } = {}) {
  return {
    async fetch(request, env) {
      const startedAt = Date.now();
      const path = new URL(request.url).pathname;
      if (request.method === 'OPTIONS') {
        return path.startsWith('/ai/')
          ? aiPreflight(request, env)
          : withSecurityHeaders(handleCorsPreflight(request, env));
      }
      const rejectedOrigin = rejectDisallowedActualOrigin(request, env);
      if (rejectedOrigin) return withSecurityHeaders(rejectedOrigin);

      const correlation = extractRequestCorrelation(request);
      const baseCors = path.startsWith('/ai/') ? aiCorsHeaders(request, env) : corsResponseHeaders(request, env);
      const headers = {
        'Content-Type': 'application/json',
        'X-Request-Id': correlation.requestId,
        ...SECURITY_HEADERS,
        ...baseCors,
      };
      const json = (body, status = 200) => Response.json(body, { status, headers });
      if (!path.startsWith('/ai/')) {
        return json({ error: 'not_found' }, 404);
      }

      if (env.AI_LISTENING_ONLY === 'true' && path !== '/ai/run') {
        return json({ error: 'not_found' }, 404);
      }
      const authorization = request.headers.get('Authorization');
      let auth;
      try {
        auth = await firebaseVerifier.verifyAuthorizationHeader(authorization, env);
      } catch {
        await emitShellLog(env, correlation, null, startedAt, {
          action: 'ai.shell.auth',
          outcome: 'failure',
          status: 503,
          errorCode: 'verifier_error',
        });
        return shellErrorResponse(json, path, 'ai_unavailable', 'unavailable', 503);
      }
      if (!auth.valid) {
        if (auth.reason === 'missing_project_id' || auth.reason === 'jwks_unavailable') {
          await emitShellLog(env, correlation, null, startedAt, {
            action: 'ai.shell.auth',
            outcome: 'failure',
            status: 503,
            errorCode: auth.reason,
          });
          return shellErrorResponse(json, path, 'ai_unavailable', 'unavailable', 503);
        }
        return shellErrorResponse(json, path, 'Unauthorized', 'denied', 401);
      }
      if (!env.FIREBASE_DB_URL || !env.THCS_RATE_LIMITER) {
        return shellErrorResponse(json, path, 'ai_unavailable', 'unavailable', 503);
      }

      const token = authorization.slice('Bearer '.length);
      const profileUrl = `${env.FIREBASE_DB_URL.replace(/\/$/, '')}/users/${encodeURIComponent(auth.uid)}.json?auth=${encodeURIComponent(token)}`;
      let profile;
      try {
        const response = await fetch(profileUrl, { redirect: 'manual' });
        if (!response.ok) {
          return shellErrorResponse(json, path, 'profile_unavailable', 'unavailable', 503);
        }
        profile = await response.json();
      } catch {
        return shellErrorResponse(json, path, 'profile_unavailable', 'unavailable', 503);
      }
      if (!profile || !['student', 'teacher', 'super_admin'].includes(profile.role)
          || profile.forceReauth === true || profile.disabled === true
          || ['blocked', 'inactive', 'suspended'].includes(profile.status)) {
        return shellErrorResponse(json, path, 'account_disabled', 'denied', 403);
      }

      const result = await handleAiGatewayRequest(request, env, auth, profile, {
        taskRegistry,
        correlation,
        startedAt,
      });
      const responseHeaders = new Headers(result.headers);
      responseHeaders.set('Cache-Control', 'no-store');
      responseHeaders.set('Referrer-Policy', 'no-referrer');
      responseHeaders.set('X-Request-Id', correlation.requestId);
      for (const [key, value] of Object.entries(aiCorsHeaders(request, env))) {
        responseHeaders.set(key, value);
      }
      return new Response(result.body, { status: result.status, headers: responseHeaders });
    },
  };
}

export { AiQuotaLedger } from './src/ai-gateway/ai-quota-ledger.js';

export default createThcsGemmaWorker();
