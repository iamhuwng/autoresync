import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decryptOpaqueResultHandle,
  isOpaqueResultHandle,
  mintOpaqueResultHandle,
  parseResultHandleKeyring,
  type OpaqueResultTarget,
} from '../../src/constants/resultHandleCodec.ts';
import { createResultHandlesWorker } from '../result-handles-worker.ts';
import { resetResultHandlesOAuthCacheForTests } from '../src/result-handles/oauth.ts';
import type { ResultHandlesDataAccess, ResultHandlesWorkerEnv } from '../src/result-handles/types.ts';

const makeKeyBase64 = (seed: number): string => {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) bytes[i] = (seed + i * 11) & 0xff;
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
};

const KEY_K1 = makeKeyBase64(0x21);
const KEY_K2 = makeKeyBase64(0x7c);

const KEYRING_JSON = JSON.stringify({
  activeKid: 'k1',
  keys: { k1: KEY_K1 },
});

const KEYRING_ROTATED_JSON = JSON.stringify({
  activeKid: 'k2',
  keys: { k1: KEY_K1, k2: KEY_K2 },
});

const BASE_ENV: ResultHandlesWorkerEnv = {
  FIREBASE_PROJECT_ID: 'temp-a1437',
  FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
  RESULT_HANDLES_ALLOWED_ORIGINS: 'https://hocthem.net,https://kahut1.web.app',
  RESULT_HANDLES_SERVICE_IDENTITY: 'result-handles-runtime@temp-a1437.iam.gserviceaccount.com',
  RESULT_HANDLE_KEYRING: KEYRING_JSON,
  RESULT_HANDLES_RATE_LIMITER: {
    limit: async () => ({ success: true }),
  },
};

const makeRequest = (
  path: string,
  body: unknown,
  options: {
    method?: string;
    origin?: string | null;
    token?: string | null;
    contentType?: string | null;
    extraHeaders?: Record<string, string>;
  } = {},
): Request => {
  const headers = new Headers(options.extraHeaders);
  if (options.origin !== null) {
    headers.set('Origin', options.origin ?? 'https://hocthem.net');
  }
  if (options.token !== null) {
    headers.set('Authorization', `Bearer ${options.token ?? 'valid-token'}`);
  }
  if (options.contentType !== null) {
    headers.set('Content-Type', options.contentType ?? 'application/json');
  }
  const method = options.method ?? 'POST';
  return new Request(`https://luyentap-result-handles.iamhuwng.workers.dev${path}`, {
    method,
    headers,
    ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
};

const makeBookHomeworkFixture = (rtdb: Record<string, unknown>, overrides: {
  bookId?: string;
  studentId?: string;
  homeworkId?: string;
  ownerId?: string;
  groupKey?: string;
  includeGroup?: boolean;
} = {}) => {
  const bookId = overrides.bookId ?? 'book-1';
  const studentId = overrides.studentId ?? 'student-1';
  const homeworkId = overrides.homeworkId ?? 'hw-1';
  const ownerId = overrides.ownerId ?? 'teacher-1';
  const groupKey = overrides.groupKey ?? 'g_activity_1';
  const bindingId = `${homeworkId}--${studentId}--delivery`;
  const authorityId = `${homeworkId}--${studentId}--authority`;

  rtdb[`book_delivery/scopes/${studentId}/${homeworkId}/current`] = {
    bindingId,
    bindingRevision: 1,
    recipientId: studentId,
    contextId: homeworkId,
    contextKind: 'homework',
    status: 'active',
  };
  rtdb[`book_delivery/scopes/${studentId}/${homeworkId}/records/${bindingId}`] = {
    status: 'active',
    binding: {
      schemaVersion: 3,
      bindingId,
      revision: 1,
      status: 'active',
      recipient: { recipientKind: 'student', recipientId: studentId },
      issuer: { ownerId },
      book: { bookId, manifestVersionId: 'mv-1', publicationId: 'pub-1', publicationRevision: 1 },
      context: { kind: 'homework', contextId: homeworkId, recipientId: studentId, ownerId },
    },
  };
  rtdb[`book_homework/operations/${homeworkId}`] = {
    assignmentId: homeworkId,
    contextId: homeworkId,
    ownerId,
    state: 'committed',
    visibility: 'committed',
    manifestVersionId: 'mv-1',
    publicationId: 'pub-1',
    publicationRevision: 1,
    recipients: {
      [studentId]: {
        recipientId: studentId,
        state: 'committed',
        bindingId,
        bindingRevision: 1,
        authorityId,
      },
    },
  };
  if (overrides.includeGroup !== false) {
    rtdb[`book_result_read_models/homework/${homeworkId}/students/${studentId}/books/${bookId}/group_summaries/${groupKey}`] = {
      schemaVersion: 1,
      groupKey,
      studentId,
      recipientId: studentId,
      bookId,
      homeworkId,
      activityId: 'act-1',
      contexts: [{ contextId: homeworkId, deliveryId: bindingId, surface: 'homework', attemptCount: 1 }],
    };
  }
};

const makeMockHarness = (config: {
  uid?: string;
  verifierResult?: { valid: boolean; uid?: string; reason?: string };
  rtdbCaller?: Record<string, { status: number; value: unknown }>;
  rtdbService?: Record<string, unknown>;
  firestoreWriting?: Record<string, Record<string, unknown> | null>;
  subrequestBudgetLimit?: number;
  rateLimitAllow?: boolean;
} = {}) => {
  const uid = config.uid ?? 'student-1';
  const calls: string[] = [];
  const rtdbServiceCalls: string[] = [];

  const worker = createResultHandlesWorker({
    firebaseVerifier: {
      verifyAuthorizationHeader: async () => config.verifierResult ?? { valid: true, uid },
    },
    subrequestBudgetLimit: config.subrequestBudgetLimit,
    rateLimit: config.rateLimitAllow === undefined
      ? undefined
      : async () => config.rateLimitAllow!,
    createDataAccess: (_env, _fetch, chargeSubrequest): ResultHandlesDataAccess => ({
      async readRtdbResultIdAsCaller(resultId) {
        chargeSubrequest(`rtdb_caller:${resultId}`);
        calls.push(`rtdb_caller:${resultId}`);
        return config.rtdbCaller?.[resultId] ?? { status: 403, value: null };
      },
      async readFirestoreWritingSubmission(docId) {
        chargeSubrequest(`firestore:${docId}`);
        calls.push(`firestore:${docId}`);
        return config.firestoreWriting?.[docId] ?? null;
      },
      async readRtdbAsService(path) {
        chargeSubrequest(`rtdb_service:${path}`);
        calls.push(`rtdb_service:${path}`);
        rtdbServiceCalls.push(path);
        return config.rtdbService?.[path] ?? null;
      },
    }),
  });

  return { worker, calls, rtdbServiceCalls };
};

describe('luyentap-result-handles Worker', () => {
  beforeEach(() => {
    resetResultHandlesOAuthCacheForTests();
  });

  it('enforces strict CORS, OPTIONS preflight, spare localhost ports, and method/path guards', async () => {
    const { worker } = makeMockHarness();

    // Allowed production preflight
    const preflight = await worker.fetch(
      makeRequest('/results/handles/resolve', undefined, {
        method: 'OPTIONS',
        token: null,
        contentType: null,
        extraHeaders: {
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type, x-request-id',
        },
      }),
      BASE_ENV,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('https://hocthem.net');
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('X-Request-Id');
    expect(preflight.headers.get('Cache-Control')).toBe('no-store');

    // Disallowed origin fails closed 403 without ACAO
    const badOrigin = await worker.fetch(
      makeRequest('/results/handles/resolve', { handle: 'rh1_k1_abc' }, { origin: 'https://evil.example' }),
      BASE_ENV,
    );
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(badOrigin.headers.get('Vary')).toBe('Origin');

    // Spare localhost ports allowed via SPARE_ALLOWED_LOCALHOST_PORTS
    const spareEnv: ResultHandlesWorkerEnv = {
      ...BASE_ENV,
      FIREBASE_PROJECT_ID: 'luyentap-pdf-qa-20261021',
      SPARE_ALLOWED_LOCALHOST_PORTS: '5173-5182',
      RESULT_HANDLES_ALLOWED_ORIGINS: 'https://luyentap-pdf-qa-20261021.web.app',
    };
    const sparePreflight = await worker.fetch(
      makeRequest('/results/handles/mint', undefined, {
        method: 'OPTIONS',
        origin: 'http://localhost:5178',
        token: null,
        contentType: null,
        extraHeaders: { 'Access-Control-Request-Method': 'POST' },
      }),
      spareEnv,
    );
    expect(sparePreflight.status).toBe(204);
    expect(sparePreflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5178');

    // Method & unknown route guards
    const getResp = await worker.fetch(
      makeRequest('/results/handles/resolve', undefined, { method: 'GET', contentType: null }),
      BASE_ENV,
    );
    expect(getResp.status).toBe(405);

    const unknownPath = await worker.fetch(makeRequest('/results/handles/unknown', {}), BASE_ENV);
    expect(unknownPath.status).toBe(404);
  });

  it('returns 401 on invalid auth, 503 on JWKS outage, and 429 on rate limit before DB reads', async () => {
    const { worker: invalidAuthWorker, calls: c1 } = makeMockHarness({
      verifierResult: { valid: false, reason: 'invalid_token' },
    });
    const r401 = await invalidAuthWorker.fetch(makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'r1' } }), BASE_ENV);
    expect(r401.status).toBe(401);
    expect(c1).toHaveLength(0);

    const { worker: jwksOutageWorker } = makeMockHarness({
      verifierResult: { valid: false, reason: 'jwks_unavailable' },
    });
    const r503 = await jwksOutageWorker.fetch(makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'r1' } }), BASE_ENV);
    expect(r503.status).toBe(503);

    const { worker: rateLimitedWorker, calls: c3 } = makeMockHarness({
      rateLimitAllow: false,
    });
    const r429 = await rateLimitedWorker.fetch(makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'r1' } }), BASE_ENV);
    expect(r429.status).toBe(429);
    expect(c3).toHaveLength(0);
  });

  it('authorizes RTDB results via 1-subrequest caller-token check and uses redirect: manual in production data access', async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(
        'https://temp-a1437-default-rtdb.firebaseio.com/test_results/res-123/resultId.json?auth=caller-jwt-1',
      );
      expect(init?.redirect).toBe('manual');
      return new Response(JSON.stringify('res-123'), { status: 200 });
    });

    const worker = createResultHandlesWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: async () => ({ valid: true, uid: 'student-1' }),
      },
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    const mintRes = await worker.fetch(
      makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'res-123' } }, { token: 'caller-jwt-1' }),
      BASE_ENV,
    );
    expect(mintRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const { handle } = await mintRes.json() as { handle: string };
    expect(isOpaqueResultHandle(handle)).toBe(true);

    const resolveRes = await worker.fetch(
      makeRequest('/results/handles/resolve', { handle }, { token: 'caller-jwt-1' }),
      BASE_ENV,
    );
    expect(resolveRes.status).toBe(200);
    expect(await resolveRes.json()).toEqual({ kind: 'rtdb_result', resultId: 'res-123' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('enforces strict Firestore writing_submissions ownership fallback without RTDB existence oracle', async () => {
    // 1. RTDB 403 + Firestore 404 -> 403 (never 404!)
    const { worker: noOracle } = makeMockHarness({
      uid: 'student-other',
      rtdbCaller: { 'other-rtdb-id': { status: 403, value: null } },
      firestoreWriting: {},
    });
    const res1 = await noOracle.fetch(
      makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'other-rtdb-id' } }),
      BASE_ENV,
    );
    expect(res1.status).toBe(403);

    // 2. RTDB 200 null + Firestore 404 -> 404
    const { worker: notFoundWorker } = makeMockHarness({
      uid: 'admin-1',
      rtdbCaller: { 'missing-id': { status: 200, value: null } },
      firestoreWriting: {},
    });
    const res2 = await notFoundWorker.fetch(
      makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'missing-id' } }),
      BASE_ENV,
    );
    expect(res2.status).toBe(404);

    // 3. Firestore writing_submissions doc: student owner, assigningTeacherId, selectedTeacherId, super_admin allowed; unrelated denied
    const writingDoc = {
      studentId: 'student-1',
      context: {
        assigningTeacherId: 'teacher-assign',
        selectedTeacherId: 'teacher-select',
      },
    };
    const users = {
      'users/student-1': { role: 'student', status: 'active' },
      'users/teacher-assign': { role: 'teacher', status: 'active' },
      'users/teacher-select': { role: 'teacher', status: 'active' },
      'users/admin-1': { role: 'super_admin', status: 'active' },
      'users/intruder': { role: 'teacher', status: 'active' },
      'users/blocked-student': { role: 'student', status: 'blocked' },
    };

    for (const allowedUid of ['student-1', 'teacher-assign', 'teacher-select', 'admin-1']) {
      const { worker } = makeMockHarness({
        uid: allowedUid,
        rtdbCaller: { 'writing-doc-1': { status: 403, value: null } },
        rtdbService: users,
        firestoreWriting: { 'writing-doc-1': writingDoc },
      });
      const res = await worker.fetch(
        makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'writing-doc-1' } }),
        BASE_ENV,
      );
      expect(res.status, `uid=${allowedUid}`).toBe(200);
    }

    for (const deniedUid of ['intruder', 'blocked-student']) {
      const { worker } = makeMockHarness({
        uid: deniedUid,
        rtdbCaller: { 'writing-doc-1': { status: 403, value: null } },
        rtdbService: users,
        firestoreWriting: { 'writing-doc-1': { ...writingDoc, studentId: deniedUid === 'blocked-student' ? 'blocked-student' : 'student-1' } },
      });
      const res = await worker.fetch(
        makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'writing-doc-1' } }),
        BASE_ENV,
      );
      expect(res.status, `denied uid=${deniedUid}`).toBe(403);
    }
  });

  it('enforces Book resolveBookResultVisibility parity across homework, public, course, class, solo, and super_admin owner-only teacher parity', async () => {
    const rtdb: Record<string, unknown> = {
      'users/student-1': { role: 'student', status: 'active' },
      'users/student-2': { role: 'student', status: 'active' },
      'users/teacher-1': { role: 'teacher', status: 'active' },
      'users/teacher-2': { role: 'teacher', status: 'active' },
      'users/admin-1': { role: 'super_admin', status: 'active' },
      'users/admin-owner': { role: 'super_admin', status: 'active' },
    };
    makeBookHomeworkFixture(rtdb);
    makeBookHomeworkFixture(rtdb, { homeworkId: 'hw-admin', ownerId: 'admin-owner' });
    const hwTarget: OpaqueResultTarget = {
      kind: 'book_result',
      address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_activity_1', homeworkId: 'hw-1' },
    };

    // Student owner & Homework owner teacher -> 200
    for (const uid of ['student-1', 'teacher-1']) {
      const { worker } = makeMockHarness({ uid, rtdbService: rtdb });
      const res = await worker.fetch(makeRequest('/results/handles/mint', { target: hwTarget }), BASE_ENV);
      expect(res.status, `allowed uid=${uid}`).toBe(200);
    }

    // super_admin who owns the Book Homework -> 200 (exact parity with production-composition.ts:636)
    const adminHwTarget: OpaqueResultTarget = {
      kind: 'book_result',
      address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_activity_1', homeworkId: 'hw-admin' },
    };
    const { worker: adminOwnerWorker } = makeMockHarness({ uid: 'admin-owner', rtdbService: rtdb });
    const adminOwnerMint = await adminOwnerWorker.fetch(makeRequest('/results/handles/mint', { target: adminHwTarget }), BASE_ENV);
    expect(adminOwnerMint.status).toBe(200);
    const adminOwnerPayload = await adminOwnerMint.json() as { handle: string };
    const adminOwnerResolve = await adminOwnerWorker.fetch(makeRequest('/results/handles/resolve', { handle: adminOwnerPayload.handle }), BASE_ENV);
    expect(adminOwnerResolve.status).toBe(200);

    // Other student, non-owner teacher, and non-owner super_admin -> 403
    for (const uid of ['student-2', 'teacher-2', 'admin-1']) {
      const { worker } = makeMockHarness({ uid, rtdbService: rtdb });
      const res = await worker.fetch(makeRequest('/results/handles/mint', { target: hwTarget }), BASE_ENV);
      expect(res.status, `denied uid=${uid}`).toBe(403);
    }

    // Authorized teacher on missing group projection -> 404 (not 200)
    const rtdbMissingGroup: Record<string, unknown> = { ...rtdb };
    makeBookHomeworkFixture(rtdbMissingGroup, { homeworkId: 'hw-missing', includeGroup: false });
    const { worker: teacherMissing } = makeMockHarness({ uid: 'teacher-1', rtdbService: rtdbMissingGroup });
    const missingRes = await teacherMissing.fetch(
      makeRequest('/results/handles/mint', {
        target: { kind: 'book_result', address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_activity_1', homeworkId: 'hw-missing' } },
      }),
      BASE_ENV,
    );
    expect(missingRes.status).toBe(404);

    // Public book context: student owner allowed, teacher denied
    const pubRtdb: Record<string, unknown> = {
      ...rtdb,
      'book_delivery/scopes/student-1/public_ctx1/current': {
        bindingId: 'b-pub-1', bindingRevision: 1, recipientId: 'student-1', contextId: 'public_ctx1', status: 'active',
      },
      'book_delivery/scopes/student-1/public_ctx1/records/b-pub-1': {
        status: 'active',
        binding: {
          schemaVersion: 3, bindingId: 'b-pub-1', revision: 1, status: 'active',
          recipient: { recipientKind: 'student', recipientId: 'student-1' },
          issuer: { ownerId: 'teacher-1' },
          book: { bookId: 'book-1' },
          context: { kind: 'public', contextId: 'public_ctx1', recipientId: 'student-1', ownerId: 'teacher-1' },
        },
      },
      'material_catalog/public_book_projections/book-1': {
        bookId: 'book-1', visibility: 'public-library-published', status: 'ready',
      },
      'book_result_read_models/contexts/public/public_ctx1/students/student-1/books/book-1/group_summaries/g_pub_1': {
        schemaVersion: 1, groupKey: 'g_pub_1', studentId: 'student-1', recipientId: 'student-1', bookId: 'book-1',
        contexts: [{ contextId: 'public_ctx1', deliveryId: 'b-pub-1', surface: 'public', attemptCount: 1 }],
      },
    };
    const pubTarget: OpaqueResultTarget = {
      kind: 'book_result',
      address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_pub_1', contextKind: 'public', contextId: 'public_ctx1' },
    };
    expect((await makeMockHarness({ uid: 'student-1', rtdbService: pubRtdb }).worker.fetch(
      makeRequest('/results/handles/mint', { target: pubTarget }), BASE_ENV,
    )).status).toBe(200);
    expect((await makeMockHarness({ uid: 'teacher-1', rtdbService: pubRtdb }).worker.fetch(
      makeRequest('/results/handles/mint', { target: pubTarget }), BASE_ENV,
    )).status).toBe(403);

    // Course book context: active enrollment allowed for student + owner teacher, expired enrollment denied
    const courseRtdb: Record<string, unknown> = {
      ...rtdb,
      'book_delivery/scopes/student-1/cm-course-1/current': {
        bindingId: 'b-course-1', bindingRevision: 1, recipientId: 'student-1', contextId: 'cm-course-1', status: 'active',
      },
      'book_delivery/scopes/student-1/cm-course-1/records/b-course-1': {
        status: 'active',
        binding: {
          schemaVersion: 3, bindingId: 'b-course-1', revision: 1, status: 'active',
          recipient: { recipientKind: 'student', recipientId: 'student-1' },
          issuer: { ownerId: 'teacher-1' },
          book: { bookId: 'book-1' },
          context: { kind: 'course', contextId: 'cm-course-1', courseId: 'course-1', recipientId: 'student-1', ownerId: 'teacher-1' },
        },
      },
      'course_book_authority/enrollments/course-1/student-1': { status: 'active', expiresAt: 0 },
      'book_result_read_models/contexts/course/cm-course-1/students/student-1/books/book-1/group_summaries/g_course_1': {
        schemaVersion: 1, groupKey: 'g_course_1', studentId: 'student-1', recipientId: 'student-1', bookId: 'book-1',
        contexts: [{ contextId: 'cm-course-1', deliveryId: 'b-course-1', surface: 'course', attemptCount: 1 }],
      },
    };
    const courseTarget: OpaqueResultTarget = {
      kind: 'book_result',
      address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_course_1', contextKind: 'course', contextId: 'cm-course-1' },
    };
    expect((await makeMockHarness({ uid: 'student-1', rtdbService: courseRtdb }).worker.fetch(
      makeRequest('/results/handles/mint', { target: courseTarget }), BASE_ENV,
    )).status).toBe(200);
    expect((await makeMockHarness({ uid: 'teacher-1', rtdbService: courseRtdb }).worker.fetch(
      makeRequest('/results/handles/mint', { target: courseTarget }), BASE_ENV,
    )).status).toBe(200);
    expect((await makeMockHarness({ uid: 'teacher-2', rtdbService: courseRtdb }).worker.fetch(
      makeRequest('/results/handles/mint', { target: courseTarget }), BASE_ENV,
    )).status).toBe(403);
    expect((await makeMockHarness({
      uid: 'student-1',
      rtdbService: { ...courseRtdb, 'course_book_authority/enrollments/course-1/student-1': { status: 'revoked' } },
    }).worker.fetch(makeRequest('/results/handles/mint', { target: courseTarget }), BASE_ENV)).status).toBe(403);

    // Class book context: active member & unlocked allowed; locked placement denied
    const classRtdb: Record<string, unknown> = {
      ...rtdb,
      'book_delivery/scopes/student-1/cls-ctx-1/current': {
        bindingId: 'b-cls-1', bindingRevision: 1, recipientId: 'student-1', contextId: 'cls-ctx-1', status: 'active',
      },
      'book_delivery/scopes/student-1/cls-ctx-1/records/b-cls-1': {
        status: 'active',
        binding: {
          schemaVersion: 3, bindingId: 'b-cls-1', revision: 1, status: 'active',
          recipient: { recipientKind: 'student', recipientId: 'student-1' },
          issuer: { ownerId: 'teacher-1' },
          book: { bookId: 'book-1' },
          context: {
            kind: 'class', contextId: 'cls-ctx-1', recipientId: 'student-1', ownerId: 'teacher-1',
            classLocator: { classId: 'class-1', classPlacementId: 'place-1' },
          },
        },
      },
      'classes/class-1': {
        status: 'active',
        students: { 'student-1': { status: 'active' } },
        book_locks: { 'place-1': { locked: false } },
      },
      'book_result_read_models/contexts/class/cls-ctx-1/students/student-1/books/book-1/group_summaries/g_cls_1': {
        schemaVersion: 1, groupKey: 'g_cls_1', studentId: 'student-1', recipientId: 'student-1', bookId: 'book-1',
        contexts: [{ contextId: 'cls-ctx-1', deliveryId: 'b-cls-1', surface: 'class', attemptCount: 1 }],
      },
    };
    const classTarget: OpaqueResultTarget = {
      kind: 'book_result',
      address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_cls_1', contextKind: 'class', contextId: 'cls-ctx-1' },
    };
    expect((await makeMockHarness({ uid: 'student-1', rtdbService: classRtdb }).worker.fetch(
      makeRequest('/results/handles/mint', { target: classTarget }), BASE_ENV,
    )).status).toBe(200);
    expect((await makeMockHarness({
      uid: 'student-1',
      rtdbService: {
        ...classRtdb,
        'classes/class-1': { status: 'active', students: { 'student-1': { status: 'active' } }, book_locks: { 'place-1': { locked: true } } },
      },
    }).worker.fetch(makeRequest('/results/handles/mint', { target: classTarget }), BASE_ENV)).status).toBe(403);

    // Solo book result: student owner allowed, teacher denied
    const soloRtdb: Record<string, unknown> = {
      ...rtdb,
      'book_result_read_models/students/student-1/books/book-1/group_summaries/g_solo_1': {
        schemaVersion: 1, groupKey: 'g_solo_1', studentId: 'student-1', recipientId: 'student-1', bookId: 'book-1',
        contexts: [{ contextId: 'solo-1', deliveryId: 'b-solo-1', surface: 'solo', attemptCount: 1 }],
      },
    };
    const soloTarget: OpaqueResultTarget = {
      kind: 'book_result',
      address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_solo_1' },
    };
    expect((await makeMockHarness({ uid: 'student-1', rtdbService: soloRtdb }).worker.fetch(
      makeRequest('/results/handles/mint', { target: soloTarget }), BASE_ENV,
    )).status).toBe(200);
    expect((await makeMockHarness({ uid: 'teacher-1', rtdbService: soloRtdb }).worker.fetch(
      makeRequest('/results/handles/mint', { target: soloTarget }), BASE_ENV,
    )).status).toBe(403);
  });

  it('re-verifies live authorization on /resolve and supports 2-kid rotation', async () => {
    const keyring1 = parseResultHandleKeyring(KEYRING_JSON);
    const oldHandle = await mintOpaqueResultHandle({ kind: 'rtdb_result', resultId: 'res-revoked' }, keyring1);

    // Rotated keyring decrypts old k1 handle and allows when caller is still authorized
    const { worker: allowedWorker } = makeMockHarness({
      uid: 'student-1',
      rtdbCaller: { 'res-revoked': { status: 200, value: 'res-revoked' } },
    });
    const okRes = await allowedWorker.fetch(
      makeRequest('/results/handles/resolve', { handle: oldHandle }),
      { ...BASE_ENV, RESULT_HANDLE_KEYRING: KEYRING_ROTATED_JSON },
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ kind: 'rtdb_result', resultId: 'res-revoked' });

    // Once access is revoked, /resolve fails closed 403!
    const { worker: revokedWorker } = makeMockHarness({
      uid: 'student-1',
      rtdbCaller: { 'res-revoked': { status: 403, value: null } },
    });
    const deniedRes = await revokedWorker.fetch(
      makeRequest('/results/handles/resolve', { handle: oldHandle }),
      { ...BASE_ENV, RESULT_HANDLE_KEYRING: KEYRING_ROTATED_JSON },
    );
    expect(deniedRes.status).toBe(403);

    // Malformed / tampered handle fails closed 400 with zero DB calls
    const { worker: badHandleWorker, calls } = makeMockHarness();
    const badRes = await badHandleWorker.fetch(
      makeRequest('/results/handles/resolve', { handle: 'rh1_k1_' + 'A'.repeat(60) }),
      BASE_ENV,
    );
    expect(badRes.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('memoizes shared authority reads in /mint-batch and enforces caps and dynamic subrequest budget', async () => {
    const rtdb: Record<string, unknown> = {
      'users/teacher-1': { role: 'teacher', status: 'active' },
    };
    makeBookHomeworkFixture(rtdb, { groupKey: 'g_act_1' });
    makeBookHomeworkFixture(rtdb, { groupKey: 'g_act_2' });
    makeBookHomeworkFixture(rtdb, { groupKey: 'g_act_3' });

    const { worker, calls, rtdbServiceCalls } = makeMockHarness({
      uid: 'teacher-1',
      rtdbCaller: {
        'res-ok': { status: 200, value: 'res-ok' },
        'res-denied': { status: 403, value: null },
      },
      rtdbService: rtdb,
    });

    const batchRes = await worker.fetch(
      makeRequest('/results/handles/mint-batch', {
        targets: [
          { kind: 'rtdb_result', resultId: 'res-ok' },
          { kind: 'rtdb_result', resultId: 'res-denied' },
          { kind: 'book_result', address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_act_1', homeworkId: 'hw-1' } },
          { kind: 'book_result', address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_act_2', homeworkId: 'hw-1' } },
          { kind: 'book_result', address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_act_3', homeworkId: 'hw-1' } },
        ],
      }),
      BASE_ENV,
    );
    expect(batchRes.status).toBe(200);
    const { handles } = await batchRes.json() as { handles: Array<string | null> };
    expect(handles).toHaveLength(5);
    expect(isOpaqueResultHandle(handles[0])).toBe(true);
    expect(handles[1]).toBeNull();
    expect(isOpaqueResultHandle(handles[2])).toBe(true);
    expect(isOpaqueResultHandle(handles[3])).toBe(true);
    expect(isOpaqueResultHandle(handles[4])).toBe(true);

    // Proof of memoization: users/teacher-1 read ONCE, homework authority read ONCE for all 3 Book targets!
    expect(rtdbServiceCalls.filter((p) => p === 'users/teacher-1')).toHaveLength(1);
    expect(rtdbServiceCalls.filter((p) => p === 'book_homework/operations/hw-1')).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(40);

    // Verify decrypted Book handle round-trips
    const keyring = parseResultHandleKeyring(KEYRING_JSON);
    expect(await decryptOpaqueResultHandle(handles[2]!, keyring)).toEqual({
      kind: 'book_result',
      address: { bookId: 'book-1', studentId: 'student-1', groupKey: 'g_act_1', homeworkId: 'hw-1' },
    });

    // Hard cap: > 15 total targets -> 400 invalid_targets
    const tooMany = await worker.fetch(
      makeRequest('/results/handles/mint-batch', {
        targets: Array.from({ length: 16 }, (_, i) => ({ kind: 'rtdb_result', resultId: `r-${i}` })),
      }),
      BASE_ENV,
    );
    expect(tooMany.status).toBe(400);

    // Hard cap: > 8 Book targets -> 400 batch_book_limit_exceeded
    const tooManyBooks = await worker.fetch(
      makeRequest('/results/handles/mint-batch', {
        targets: Array.from({ length: 9 }, (_, i) => ({
          kind: 'book_result',
          address: { bookId: 'book-1', studentId: 'student-1', groupKey: `g_act_${i}` },
        })),
      }),
      BASE_ENV,
    );
    expect(tooManyBooks.status).toBe(400);
    expect((await tooManyBooks.json() as { error: string }).error).toBe('batch_book_limit_exceeded');

    // Dynamic subrequestBudget enforcement: 8 distinct uncached Book + 7 RTDB exceeds 40-subrequest budget -> 400 batch_budget_exceeded!
    const manyDistinctRtdb: Record<string, unknown> = { 'users/teacher-1': { role: 'teacher', status: 'active' } };
    const distinctTargets: OpaqueResultTarget[] = [];
    for (let i = 0; i < 8; i += 1) {
      makeBookHomeworkFixture(manyDistinctRtdb, { homeworkId: `hw-distinct-${i}`, groupKey: `g_distinct_${i}` });
      distinctTargets.push({
        kind: 'book_result',
        address: { bookId: 'book-1', studentId: 'student-1', groupKey: `g_distinct_${i}`, homeworkId: `hw-distinct-${i}` },
      });
    }
    for (let i = 0; i < 7; i += 1) {
      distinctTargets.push({ kind: 'rtdb_result', resultId: `rtdb-miss-${i}` });
    }
    const { worker: budgetWorker, calls: budgetCalls } = makeMockHarness({
      uid: 'teacher-1',
      rtdbService: manyDistinctRtdb,
      rtdbCaller: {},
      subrequestBudgetLimit: 40,
    });
    const budgetRes = await budgetWorker.fetch(
      makeRequest('/results/handles/mint-batch', { targets: distinctTargets }),
      BASE_ENV,
    );
    expect(budgetRes.status).toBe(400);
    expect((await budgetRes.json() as { error: string }).error).toBe('batch_budget_exceeded');
    expect(budgetCalls.length).toBeLessThanOrEqual(40);
  });

  it('fails closed 503 on upstream 5xx or redirect responses', async () => {
    const redirectFetch = vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example' } }));
    const worker = createResultHandlesWorker({
      firebaseVerifier: { verifyAuthorizationHeader: async () => ({ valid: true, uid: 'student-1' }) },
      fetchImpl: redirectFetch as unknown as typeof fetch,
    });
    const res = await worker.fetch(
      makeRequest('/results/handles/mint', { target: { kind: 'rtdb_result', resultId: 'res-1' } }),
      BASE_ENV,
    );
    expect(res.status).toBe(503);
  });

  it('aborts and cancels oversized chunked bodies without Content-Length before buffering the whole stream (413)', async () => {
    let chunksPulled = 0;
    let streamCancelled = false;
    const chunk = new Uint8Array(4096).fill(65); // 4 KiB per chunk; > 8 KiB cap hit on chunk 3
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        if (chunksPulled > 20) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
      cancel() {
        streamCancelled = true;
      },
    });
    const { worker } = makeMockHarness({ uid: 'student-1' });
    const req = new Request('https://luyentap-result-handles.iamhuwng.workers.dev/results/handles/mint', {
      method: 'POST',
      headers: {
        Origin: 'https://hocthem.net',
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: oversizedStream,
      duplex: 'half',
    } as RequestInit);

    const res = await worker.fetch(req, BASE_ENV);
    expect(res.status).toBe(413);
    expect((await res.json() as { error: string }).error).toBe('payload_too_large');
    expect(streamCancelled).toBe(true);
    expect(chunksPulled).toBeLessThan(10);
  });
});
