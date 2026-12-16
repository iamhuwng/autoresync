import { describe, expect, it, vi } from 'vitest';
// @ts-ignore Raw JSONC Wrangler config imported for deployment variable-cap verification.
import qualificationWranglerRaw from '../wrangler.qualification.jsonc?raw';
import {
  documentCorsPreflight,
  handleCorsPreflight,
} from '../src/upload-worker/cors-policy.js';
import {
  createBookRouter,
  type CanonicalBookRouteDescriptor,
  type FirebaseVerifier,
} from '../src/upload-worker/book-router.ts';
import { buildListeningUploadSessionCorsHeaders } from '../src/upload-worker/listening-upload-session-contract.ts';
import { createStudentAuthWorkerHandlers } from '../src/upload-worker/student-auth/worker.ts';
import {
  computeActorHash,
  emitWorkerStructuredLog,
  extractRequestCorrelation,
  resolveWorkerEnvironment,
} from '../src/shared/structuredLogger.ts';

const PROD_ORIGIN = 'https://kahut1.web.app';

const parseAllowHeaders = (value: string | null | undefined): Set<string> =>
  new Set(
    (value ?? '')
      .split(',')
      .map((header) => header.trim().toLowerCase())
      .filter(Boolean),
  );

const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

describe('Core-4 Cloudflare Workers X-Request-Id CORS contract', () => {
  it('permits X-Request-Id in upload and document CORS preflight responses and rejects unknown headers', () => {
    const uploadPreflight = handleCorsPreflight(
      new Request('https://r2-upload-signer.test/', {
        method: 'OPTIONS',
        headers: {
          Origin: PROD_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type, x-request-id',
        },
      }),
      {},
    );
    expect(uploadPreflight.status).toBe(204);
    expect(parseAllowHeaders(uploadPreflight.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);

    const documentPreflight = documentCorsPreflight(
      new Request('https://r2-upload-signer.test/document', {
        method: 'OPTIONS',
        headers: {
          Origin: PROD_ORIGIN,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'authorization, range, x-request-id',
        },
      }),
      {},
    );
    expect(documentPreflight.status).toBe(204);
    expect(parseAllowHeaders(documentPreflight.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);

    const rejectedPreflight = handleCorsPreflight(
      new Request('https://r2-upload-signer.test/', {
        method: 'OPTIONS',
        headers: {
          Origin: PROD_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, x-disallowed-header',
        },
      }),
      {},
    );
    expect(rejectedPreflight.status).toBe(403);
  });

  it('permits X-Request-Id on canonical Book router OPTIONS preflight routes', async () => {
    const router = createBookRouter();

    const docPreflight = await router(
      new Request('https://luyentap-book-pdf-prod.test/v1/book-delivery/document/opaque-route-key-1', {
        method: 'OPTIONS',
        headers: {
          Origin: PROD_ORIGIN,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'authorization, range, x-request-id',
        },
      }),
      {},
    );
    expect(docPreflight?.status).toBe(204);
    expect(parseAllowHeaders(docPreflight?.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);

    const createPreflight = await router(
      new Request('https://luyentap-book-pdf-prod.test/book-delivery/create', {
        method: 'OPTIONS',
        headers: {
          Origin: PROD_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type, x-request-id',
        },
      }),
      {},
    );
    expect(createPreflight?.status).toBe(204);
    expect(parseAllowHeaders(createPreflight?.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);
  });

  it('permits X-Request-Id in student-auth preflight and POST responses while rejecting unknown headers', async () => {
    const studentAuth = createStudentAuthWorkerHandlers({
      rateLimit: async () => true,
    });
    const env = {
      STUDENT_AUTH_ROUTES_ENABLED: 'enabled',
      STUDENT_AUTH_ALLOWED_ORIGINS: PROD_ORIGIN,
    };

    const preflightRes = await studentAuth.fetch(
      new Request('https://r2-upload-signer.test/auth/student/login', {
        method: 'OPTIONS',
        headers: {
          Origin: PROD_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type, x-request-id',
        },
      }),
      env,
    );
    expect(preflightRes.status).toBe(204);
    expect(parseAllowHeaders(preflightRes.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);

    const postRes = await studentAuth.fetch(
      new Request('https://r2-upload-signer.test/auth/student/login', {
        method: 'POST',
        headers: {
          Origin: PROD_ORIGIN,
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-student-login-1',
        },
        body: JSON.stringify({ studentId: '', password: '' }),
      }),
      env,
    );
    expect(postRes.status).toBe(401);
    expect(parseAllowHeaders(postRes.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);

    const deniedHeaderRes = await studentAuth.fetch(
      new Request('https://r2-upload-signer.test/auth/student/login', {
        method: 'OPTIONS',
        headers: {
          Origin: PROD_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, x-evil',
        },
      }),
      env,
    );
    expect(deniedHeaderRes.status).toBe(403);
  });

  it('includes X-Request-Id in listening upload session CORS headers', () => {
    const headers = buildListeningUploadSessionCorsHeaders(PROD_ORIGIN, {});
    expect(headers['Access-Control-Allow-Origin']).toBe(PROD_ORIGIN);
    expect(parseAllowHeaders(headers['Access-Control-Allow-Headers']).has('x-request-id')).toBe(true);
  });
});

describe('Cloudflare shared structured logger & Book router correlation', () => {
  it('computes keyed HMAC-SHA256 actorHash, extracts correlation headers, and scrubs PII/tokens', async () => {
    const uid = 'teacher-uid-private-42';
    const unsalted = (await sha256Hex(uid)).slice(0, 24);

    const keyed1 = await computeActorHash(uid, 'secret-key-v1');
    const keyed2 = await computeActorHash(uid, 'secret-key-v1');
    const keyedRotated = await computeActorHash(uid, 'secret-key-v2');
    const ephemeral = await computeActorHash(uid, undefined);

    expect(keyed1).toMatch(/^hmac_[0-9a-f]{24}$/u);
    expect(keyed1).toBe(keyed2);
    expect(keyed1).not.toBe(keyedRotated);
    expect(keyed1).not.toContain(uid);
    expect(keyed1).not.toContain(unsalted);

    expect(ephemeral).toMatch(/^ephemeral:[0-9a-f]{24}$/u);
    expect(ephemeral).not.toContain(uid);
    expect(ephemeral).not.toContain(unsalted);

    const validCorrelation = extractRequestCorrelation(
      new Request('https://worker.test/v1/book-delivery/document/key-1', {
        headers: {
          'X-Request-Id': 'req-corr-123',
          'cf-ray': '8a7b6c5d4e3f-SGN',
        },
      }),
    );
    expect(validCorrelation).toEqual({
      requestId: 'req-corr-123',
      cfRay: '8a7b6c5d4e3f-SGN',
    });

    const fallbackCorrelation = extractRequestCorrelation(
      new Request('https://worker.test/v1/book-delivery/document/key-1', {
        headers: { 'X-Request-Id': 'bad value with spaces' },
      }),
    );
    expect(fallbackCorrelation.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu);

    const logs: string[] = [];
    const errors: string[] = [];
    const sink = {
      log: (line: string) => logs.push(line),
      error: (line: string) => errors.push(line),
    };

    emitWorkerStructuredLog({
      service: 'r2-upload-signer',
      environment: resolveWorkerEnvironment({ FIREBASE_PROJECT_ID: 'temp-a1437' }),
      requestId: validCorrelation.requestId,
      cfRay: validCorrelation.cfRay,
      actorHash: 'raw-uid-should-be-dropped',
      action: 'upload.authorize',
      outcome: 'failure',
      status: 500,
      durationMs: 18,
      errorCode: 'rejected teacher@school.edu Bearer abcSecretToken eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig_abcdef123',
    }, sink);

    expect(logs).toHaveLength(0);
    expect(errors).toHaveLength(1);
    const parsed = JSON.parse(errors[0]!);
    expect(parsed.actorHash).toBeUndefined();
    expect(parsed.environment).toBe('production');
    expect(parsed.errorCode).not.toContain('teacher@school.edu');
    expect(parsed.errorCode).not.toContain('abcSecretToken');
    expect(parsed.errorCode).not.toContain('eyJhbGciOiJIUzI1NiJ9');
  });

  it('emits correlated structured logs with HMAC actorHash from Book router without leaking raw UID or handler secrets', async () => {
    const logs: string[] = [];
    const errors: string[] = [];
    const logSink = {
      log: (line: string) => logs.push(line),
      error: (line: string) => errors.push(line),
    };
    const routeDescriptor: CanonicalBookRouteDescriptor = {
      id: 'book.delivery.structured-log-test',
      methods: ['POST'],
      pathTemplate: '/book-delivery/structured-log/:bookId',
      owner: '#464',
      domain: 'delivery',
      handler: 'bookDelivery.structuredLogTest',
      firebaseAuth: 'firebase-id-token',
      rateClass: 'book-control',
      gateEnv: 'BOOK_STRUCTURED_LOG_GATE',
      gateDefault: 'disabled',
      requestBodyBytes: 1024,
      responseLimitBytes: 1024,
      source: 'contributor',
      contributorTicket: '#464',
    };
    const verifier: FirebaseVerifier = {
      verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'raw-teacher-uid-777' })),
    };
    const env = {
      FIREBASE_PROJECT_ID: 'temp-a1437',
      TELEMETRY_HMAC_SECRET: 'book-hmac-test-secret',
      BOOK_STRUCTURED_LOG_GATE: 'enabled',
      BOOK_ROUTE_RATE_LIMITER: { limit: async () => ({ success: true }) },
    };

    const okRouter = createBookRouter({
      manifest: [routeDescriptor],
      handlers: {
        'bookDelivery.structuredLogTest': async () => ({ body: { ok: true } }),
      },
      firebaseVerifier: verifier,
      logSink,
    });
    const okResponse = await okRouter(
      new Request('https://luyentap-book-pdf-prod.test/book-delivery/structured-log/book-1', {
        method: 'POST',
        headers: {
          Origin: PROD_ORIGIN,
          Authorization: 'Bearer test-jwt',
          'X-Request-Id': 'req-book-ok-1',
          'cf-ray': '99aa88bb-SGN',
        },
      }),
      env,
    );
    expect(okResponse?.status).toBe(200);
    expect(okResponse?.headers.get('X-Request-Id')).toBe('req-book-ok-1');
    expect(logs).toHaveLength(1);
    const okLog = JSON.parse(logs[0]!);
    expect(okLog).toMatchObject({
      schemaVersion: 1,
      service: 'luyentap-book-pdf-prod',
      environment: 'production',
      requestId: 'req-book-ok-1',
      cfRay: '99aa88bb-SGN',
      action: 'book.delivery.structured-log-test',
      outcome: 'success',
      status: 200,
    });
    expect(okLog.actorHash).toMatch(/^hmac_[0-9a-f]{24}$/u);
    expect(logs[0]).not.toContain('raw-teacher-uid-777');

    const failRouter = createBookRouter({
      manifest: [routeDescriptor],
      handlers: {
        'bookDelivery.structuredLogTest': async () => {
          throw new Error('sensitive student@school.edu answer detail');
        },
      },
      firebaseVerifier: verifier,
      logSink,
    });
    const failResponse = await failRouter(
      new Request('https://luyentap-book-pdf-prod.test/book-delivery/structured-log/book-1', {
        method: 'POST',
        headers: {
          Origin: PROD_ORIGIN,
          Authorization: 'Bearer test-jwt',
          'X-Request-Id': 'req-book-fail-1',
        },
      }),
      env,
    );
    expect(failResponse?.status).toBe(500);
    expect(errors).toHaveLength(1);
    const failLog = JSON.parse(errors[0]!);
    expect(failLog).toMatchObject({
      requestId: 'req-book-fail-1',
      action: 'book.delivery.structured-log-test',
      outcome: 'failure',
      status: 500,
      errorCode: 'book_route_failed',
    });
    expect(errors[0]).not.toContain('student@school.edu');
    expect(errors[0]).not.toContain('raw-teacher-uid-777');
  });

  it('infers qualification service name from Spare FIREBASE_PROJECT_ID when WORKER_SERVICE_NAME is omitted and stays within the 64-variable Workers Free cap', async () => {
    const qualificationWrangler = JSON.parse(
      qualificationWranglerRaw
        .replace(/\/\*[\s\S]*?\*\//gu, '')
        .replace(/^\s*\/\/.*$/gmu, ''),
    ) as {
      vars?: Record<string, unknown>;
      secrets?: { required?: readonly string[] };
    };
    const vars = qualificationWrangler.vars ?? {};
    const requiredSecrets = qualificationWrangler.secrets?.required ?? [];
    expect(vars.WORKER_SERVICE_NAME).toBeUndefined();
    expect(vars.FIREBASE_PROJECT_ID).toBe('luyentap-pdf-qa-20261021');
    const totalWorkerVariables = Object.keys(vars).length + requiredSecrets.length;
    expect(totalWorkerVariables).toBeLessThanOrEqual(64);

    const logs: string[] = [];
    const logSink = {
      log: (line: string) => logs.push(line),
      error: (line: string) => logs.push(line),
    };
    const routeDescriptor: CanonicalBookRouteDescriptor = {
      id: 'book.delivery.qualification-service-test',
      methods: ['GET'],
      pathTemplate: '/book-delivery/qualification-check/:bookId',
      owner: '#465',
      domain: 'delivery',
      handler: 'bookDelivery.qualificationCheck',
      firebaseAuth: 'firebase-id-token',
      rateClass: 'book-control',
      gateEnv: 'BOOK_DELIVERY_READ_ROUTES_ENABLED',
      gateDefault: 'disabled',
      requestBodyBytes: 0,
      responseLimitBytes: 1024,
      source: 'contributor',
    };
    const verifier: FirebaseVerifier = {
      verifyAuthorizationHeader: vi.fn(async () => ({ valid: true, uid: 'spare-teacher-uid-1' })),
    };
    const router = createBookRouter({
      manifest: [routeDescriptor],
      handlers: {
        'bookDelivery.qualificationCheck': async () => ({ body: { ok: true } }),
      },
      firebaseVerifier: verifier,
      logSink,
    });

    const spareEnv = {
      ...vars,
      BOOK_ROUTE_RATE_LIMITER: { limit: async () => ({ success: true }) },
    };
    const spareRes = await router(
      new Request('https://luyentap-qualification-upload-signer.test/book-delivery/qualification-check/book-1', {
        method: 'GET',
        headers: {
          Origin: 'https://luyentap-pdf-qa-20261021.web.app',
          Authorization: 'Bearer test-jwt',
          'X-Request-Id': 'req-spare-service-1',
        },
      }),
      spareEnv,
    );
    expect(spareRes?.status).toBe(200);
    expect(logs).toHaveLength(1);
    const spareLog = JSON.parse(logs[0]!);
    expect(spareLog).toMatchObject({
      service: 'luyentap-qualification-upload-signer',
      environment: 'spare',
      requestId: 'req-spare-service-1',
      action: 'book.delivery.qualification-service-test',
      outcome: 'success',
      status: 200,
    });

    const prodDefaultRes = await router(
      new Request('https://luyentap-book-pdf-prod.test/book-delivery/qualification-check/book-1', {
        method: 'GET',
        headers: {
          Origin: PROD_ORIGIN,
          Authorization: 'Bearer test-jwt',
          'X-Request-Id': 'req-prod-default-service-1',
        },
      }),
      {
        FIREBASE_PROJECT_ID: 'temp-a1437',
        BOOK_DELIVERY_READ_ROUTES_ENABLED: 'enabled',
        BOOK_ROUTE_RATE_LIMITER: { limit: async () => ({ success: true }) },
      },
    );
    expect(prodDefaultRes?.status).toBe(200);
    expect(logs).toHaveLength(2);
    expect(JSON.parse(logs[1]!).service).toBe('luyentap-book-pdf-prod');

    const explicitRes = await router(
      new Request('https://luyentap-book-pdf-prod.test/book-delivery/qualification-check/book-1', {
        method: 'GET',
        headers: {
          Origin: PROD_ORIGIN,
          Authorization: 'Bearer test-jwt',
          'X-Request-Id': 'req-explicit-service-1',
        },
      }),
      {
        FIREBASE_PROJECT_ID: 'temp-a1437',
        WORKER_SERVICE_NAME: 'r2-upload-signer',
        BOOK_DELIVERY_READ_ROUTES_ENABLED: 'enabled',
        BOOK_ROUTE_RATE_LIMITER: { limit: async () => ({ success: true }) },
      },
    );
    expect(explicitRes?.status).toBe(200);
    expect(logs).toHaveLength(3);
    expect(JSON.parse(logs[2]!).service).toBe('r2-upload-signer');
  });
});
