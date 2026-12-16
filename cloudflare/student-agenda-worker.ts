import { SAFE_ID_PATTERN } from '../src/services/notificationTemplates.ts';
import { createFirebaseVerifier } from './src/upload-worker/firebase-verification.js';
import {
  createFirebaseAgendaAdapters,
  StudentAgendaObject,
  type AgendaAuthorityReader,
  type StudentAgendaEnv,
} from './student-agenda-object.ts';

export { StudentAgendaObject } from './student-agenda-object.ts';

const MAX_BODY_BYTES = 32_768;

const SPARE_FIREBASE_PROJECT_ID = 'luyentap-pdf-qa-20261021';

const LOCALHOST_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5176',
  'http://localhost:5177',
  'http://localhost:5178',
  'http://localhost:5179',
  'http://localhost:5180',
  'http://localhost:5181',
  'http://localhost:5182',
] as const;

const DEFAULT_PRODUCTION_ALLOWED_ORIGINS = new Set<string>([
  'https://kahut1.web.app',
  'https://hocthem.net',
  ...LOCALHOST_ALLOWED_ORIGINS,
]);

const DEFAULT_SPARE_ALLOWED_ORIGINS = new Set<string>(LOCALHOST_ALLOWED_ORIGINS);

const ALLOWED_METHODS = 'GET, POST, PATCH, PUT, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Authorization, Content-Type';

export interface FirebaseTokenVerifierLike {
  verifyAuthorizationHeader(
    authHeader: string | null,
    env: StudentAgendaEnv,
  ): Promise<{ valid: boolean; uid?: string; reason?: string }>;
}

export interface StudentAgendaWorkerDeps {
  firebaseVerifier?: FirebaseTokenVerifierLike;
  authorityReaderFactory?: (env: StudentAgendaEnv) => AgendaAuthorityReader;
  fetcher?: typeof fetch;
}

function getAllowedOrigins(env: StudentAgendaEnv): Set<string> {
  const origins = new Set(
    env.FIREBASE_PROJECT_ID === SPARE_FIREBASE_PROJECT_ID
      ? DEFAULT_SPARE_ALLOWED_ORIGINS
      : DEFAULT_PRODUCTION_ALLOWED_ORIGINS,
  );
  if (typeof env.STUDENT_AGENDA_ALLOWED_ORIGINS === 'string') {
    for (const entry of env.STUDENT_AGENDA_ALLOWED_ORIGINS.split(',')) {
      const trimmed = entry.trim();
      if (trimmed) origins.add(trimmed);
    }
  }
  return origins;
}

function applyCorsHeaders(headers: Headers, origin: string | null, allowedOrigins: Set<string>): Headers {
  headers.set('Vary', 'Origin');
  headers.set('Cache-Control', 'no-store');
  if (origin && allowedOrigins.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', ALLOWED_METHODS);
    headers.set('Access-Control-Allow-Headers', ALLOWED_HEADERS);
    headers.set('Access-Control-Max-Age', '86400');
  }
  return headers;
}

function jsonReply(
  status: number,
  body: Record<string, unknown>,
  origin: string | null,
  allowedOrigins: Set<string>,
): Response {
  const headers = applyCorsHeaders(new Headers({ 'Content-Type': 'application/json' }), origin, allowedOrigins);
  return new Response(JSON.stringify(body), { status, headers });
}

function isSupportedAgendaRoute(method: string, pathname: string): boolean {
  if (method === 'GET' && pathname === '/agenda') return true;
  if (method === 'POST' && pathname === '/agenda/events') return true;
  if ((method === 'PATCH' || method === 'DELETE') && /^\/agenda\/events\/[^/]+$/u.test(pathname)) return true;
  if (method === 'PATCH' && /^\/agenda\/occurrences\/[^/]+\/status$/u.test(pathname)) return true;
  if (method === 'PUT' && /^\/agenda\/obligation-reminders\/[^/]+$/u.test(pathname)) return true;
  if (method === 'PUT' && pathname === '/agenda/preferences') return true;
  if (method === 'POST' && pathname === '/agenda/internal/dispatch-due') return true;
  return false;
}

async function readBoundedBody(request: Request): Promise<{ ok: true; text: string } | { ok: false }> {
  const contentLength = Number(request.headers.get('Content-Length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return { ok: false };
  }
  const reader = request.body?.getReader();
  if (!reader) return { ok: true, text: '' };
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return { ok: false };
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, text };
  } finally {
    reader.releaseLock();
  }
}

export function createStudentAgendaWorker(deps: StudentAgendaWorkerDeps = {}) {
  const verifier: FirebaseTokenVerifierLike = deps.firebaseVerifier ?? createFirebaseVerifier();

  return {
    async fetch(request: Request, env: StudentAgendaEnv): Promise<Response> {
      const url = new URL(request.url);
      const origin = request.headers.get('Origin');
      const allowedOrigins = getAllowedOrigins(env);

      if (origin && !allowedOrigins.has(origin)) {
        return jsonReply(403, { code: 'ORIGIN_DENIED', message: 'Origin is not allowed.' }, null, allowedOrigins);
      }

      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: applyCorsHeaders(new Headers(), origin, allowedOrigins),
        });
      }

      if (request.method === 'GET' && url.pathname === '/health') {
        const storageReady = Boolean(env.STUDENT_AGENDA_OBJECT);
        const firebaseReady = Boolean(
          env.FIREBASE_PROJECT_ID
          && env.FIREBASE_DB_URL
          && (env.STUDENT_AGENDA_SERVICE_IDENTITY || env.NOTIFICATION_COMMAND_SERVICE_IDENTITY)
          && (env.STUDENT_AGENDA_GOOGLE_SA_KEY || env.NOTIFICATION_COMMAND_GOOGLE_SA_KEY),
        );
        const bridgeConfigured = Boolean(
          env.NOTIFICATION_BRIDGE_OBJECT
          && env.STUDY_REMINDER_INTERNAL_SECRET?.trim(),
        );
        let bridgeReady = false;
        if (bridgeConfigured && env.NOTIFICATION_BRIDGE_OBJECT) {
          try {
            const bridgeId = env.NOTIFICATION_BRIDGE_OBJECT.idFromName('firestore-bridge');
            const bridgeStub = env.NOTIFICATION_BRIDGE_OBJECT.get(bridgeId);
            const probeRes = await bridgeStub.fetch(
              new Request('https://notification-bridge.internal/internal/study-reminder/health', {
                method: 'GET',
                headers: {
                  'X-Internal-Study-Reminder-Secret': env.STUDY_REMINDER_INTERNAL_SECRET!.trim(),
                },
              }),
            );
            if (probeRes.ok) {
              const probeBody = await probeRes.json().catch(() => null) as { studyReminderSupported?: boolean } | null;
              bridgeReady = probeBody?.studyReminderSupported === true;
            }
          } catch {
            bridgeReady = false;
          }
        }
        const remindersEnabled = storageReady && firebaseReady && bridgeReady;
        return jsonReply(
          200,
          {
            ok: true,
            service: 'student-agenda',
            remindersEnabled,
            storageReady,
            firebaseReady,
            bridgeReady,
          },
          origin,
          allowedOrigins,
        );
      }

      if (!isSupportedAgendaRoute(request.method, url.pathname)) {
        return jsonReply(404, { code: 'NOT_FOUND', message: 'Route not found.' }, origin, allowedOrigins);
      }

      const authHeader = request.headers.get('Authorization');
      if (!authHeader || !authHeader.startsWith('Bearer ') || !authHeader.slice(7).trim()) {
        return jsonReply(401, { code: 'UNAUTHENTICATED', message: 'Bearer token is required.' }, origin, allowedOrigins);
      }

      const requiresJsonBody = request.method === 'POST' || request.method === 'PATCH' || request.method === 'PUT';
      if (
        requiresJsonBody
        && url.pathname !== '/agenda/internal/dispatch-due'
        && !request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')
      ) {
        return jsonReply(
          400,
          { code: 'INVALID_CONTENT_TYPE', message: 'Content-Type must be application/json.' },
          origin,
          allowedOrigins,
        );
      }

      let rawBody = '';
      if (request.method !== 'GET') {
        const bodyResult = await readBoundedBody(request);
        if (!bodyResult.ok) {
          return jsonReply(
            413,
            { code: 'BODY_TOO_LARGE', message: `Request body exceeds ${MAX_BODY_BYTES} bytes.` },
            origin,
            allowedOrigins,
          );
        }
        rawBody = bodyResult.text;
      }

      // 1. Verify Firebase ID token — never trust any client-supplied studentId
      const identity = await verifier.verifyAuthorizationHeader(authHeader, env);
      if (!identity.valid || typeof identity.uid !== 'string' || !SAFE_ID_PATTERN.test(identity.uid)) {
        return jsonReply(401, { code: 'UNAUTHENTICATED', message: 'Invalid or expired authentication token.' }, origin, allowedOrigins);
      }
      const authUid = identity.uid;

      // 2. Verify active student role before routing to student's Durable Object
      const authorityReader = deps.authorityReaderFactory
        ? deps.authorityReaderFactory(env)
        : createFirebaseAgendaAdapters(env, deps.fetcher ?? fetch).authorityReader;

      let authz;
      try {
        authz = await authorityReader.getStudentAuthorization(authUid);
      } catch {
        return jsonReply(
          503,
          { code: 'AUTHORITY_UNAVAILABLE', message: 'Unable to verify student authorization.' },
          origin,
          allowedOrigins,
        );
      }

      if (!authz.authorized) {
        return jsonReply(
          403,
          {
            code: 'FORBIDDEN',
            reason: authz.reason ?? 'unauthorized',
            message: 'Active student account required for personal agenda.',
          },
          origin,
          allowedOrigins,
        );
      }

      if (!env.STUDENT_AGENDA_OBJECT) {
        return jsonReply(
          503,
          { code: 'AGENDA_STORAGE_UNAVAILABLE', message: 'Student agenda storage binding is not configured.' },
          origin,
          allowedOrigins,
        );
      }

      // 3. Forward strictly to the authenticated student's Durable Object instance
      const forwardHeaders = new Headers();
      if (request.headers.get('Content-Type')) {
        forwardHeaders.set('Content-Type', request.headers.get('Content-Type')!);
      }
      // Explicitly set trusted identity header (external headers are never forwarded)
      forwardHeaders.set('X-Agenda-Student-Id', authUid);

      const doRequest = new Request(url.toString(), {
        method: request.method,
        headers: forwardHeaders,
        ...(request.method !== 'GET' && rawBody ? { body: rawBody } : {}),
      });

      const stub = env.STUDENT_AGENDA_OBJECT.get(env.STUDENT_AGENDA_OBJECT.idFromName(authUid));
      const doResponse = await stub.fetch(doRequest);
      const responseHeaders = applyCorsHeaders(new Headers(doResponse.headers), origin, allowedOrigins);
      return new Response(doResponse.body, {
        status: doResponse.status,
        statusText: doResponse.statusText,
        headers: responseHeaders,
      });
    },
  };
}

export default createStudentAgendaWorker();
