import { exportJWK, exportPKCS8, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import {
  decryptOpaqueResultHandle,
  isOpaqueResultHandle,
  mintOpaqueResultHandle,
  parseResultHandleKeyring,
} from '../../src/constants/resultHandleCodec.ts';
import { NOTIFICATION_MAX_BYTES, utf8ByteLength } from '../../src/services/notificationTemplates.ts';
import { deliverOrdinaryRtdbNotice, type OrdinaryRtdbDatabase } from '../ordinary-rtdb-notifications.ts';

const KEYRING_V1 = JSON.stringify({
  activeKid: 'k1',
  keys: {
    k1: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
  },
});

const KEYRING_V2 = JSON.stringify({
  activeKid: 'k2',
  keys: {
    k1: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
    k2: 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=',
  },
});

const LONG_LISTENING_RESULT_ID =
  'listening_solo__course_material__student1__material_cambridge_18_test_1__course_ielts_band_7__module_listening_section_4__attempt-2026-12-05T10%2E20%2E30Z-abcdef123456';

function createSourceDb(initial: Record<string, unknown>): {
  values: Record<string, unknown>;
  db: OrdinaryRtdbDatabase;
} {
  const values: Record<string, unknown> = { ...initial };
  const db: OrdinaryRtdbDatabase = {
    read: async (path: string) => (Object.hasOwn(values, path) ? values[path] : null),
    create: async (path: string, value: unknown) => {
      if (Object.hasOwn(values, path)) return false;
      values[path] = value;
      return true;
    },
  };
  return { values, db };
}

describe('notification-command-active.mjs bundle parity with ordinary-rtdb-notifications.ts', () => {
  it('emits identical rh1_ links and identical cutover/rotation/conflict replay outcomes', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
    const jwk = { ...(await exportJWK(publicKey)), kid: 'parity-test-kid', alg: 'RS256', use: 'sig' };
    const signBearer = async (uid: string) => `Bearer ${await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
      .setIssuer('https://securetoken.google.com/project1')
      .setAudience('project1')
      .setSubject(uid)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey)}`;

    const occurredAt = 1765000000000;
    const eventId = '33333333-2222-4333-8444-555555555555';
    const encodedLong = encodeURIComponent(LONG_LISTENING_RESULT_ID);

    const buildBaseValues = (useEncodedPaths: boolean): Record<string, unknown> => {
      const longKey = useEncodedPaths ? encodedLong : LONG_LISTENING_RESULT_ID;
      return {
        'system_flags/restore_in_progress': false,
        'users/student1/role': 'student',
        'users/teacher1/role': 'teacher',
        [`test_results/${longKey}/resultId`]: LONG_LISTENING_RESULT_ID,
        [`test_results/${longKey}/studentId`]: 'student1',
        [`test_results/${longKey}/isGuest`]: false,
        [`test_results/${longKey}/submittedAt`]: occurredAt,
        [`test_results/${longKey}/testTitle`]: 'Cambridge 18 Listening',
        'test_results/res1/resultId': 'res1',
        'test_results/res1/studentId': 'student1',
        'test_results/res1/testId': 'test1',
        'test_results/res1/testTitle': 'Cambridge 18 Reading',
        'test_results/res1/submittedAt': occurredAt,
        'test_results/res1/markingStatus': 'reviewed',
        'test_results/res1/reviewNotificationEventId': eventId,
        'test_results/res1/reviewedBy': 'teacher1',
        'test_results/res1/reviewedAt': occurredAt + 1000,
        'test_results/res1/feedbackRevision': 1,
        'test_results/res1/visibility': {
          ownershipResolved: true,
          visibilityOwnerTeacherId: 'teacher1',
          contextType: 'course_material',
          sourceType: 'class',
          sourceId: 'class1',
          classId: 'class1',
          courseId: 'course1',
        },
        'test_results/res1/context': { type: 'course_material' },
        'classes/class1/createdBy': 'teacher1',
        'classes/class1/status': 'active',
        'classes/class1/courseId': 'course1',
        'classes/class1/students/student1/status': 'active',
        [`test_results/res1/feedbackHistory/${eventId}/eventId`]: eventId,
        [`test_results/res1/feedbackHistory/${eventId}/resultId`]: 'res1',
        [`test_results/res1/feedbackHistory/${eventId}/studentId`]: 'student1',
        [`test_results/res1/feedbackHistory/${eventId}/teacherId`]: 'teacher1',
        [`test_results/res1/feedbackHistory/${eventId}/type`]: 'overall',
        [`test_results/res1/feedbackHistory/${eventId}/timestamp`]: occurredAt + 2000,
        [`test_results/res1/feedbackHistory/${eventId}/expectedRevision`]: 0,
        [`test_results/res1/feedbackHistory/${eventId}/revision`]: 1,
        [`test_results/res1/feedbackHistory/${eventId}/teacherName`]: 'Ms. Hoa',
      };
    };

    const sourceState = createSourceDb(buildBaseValues(true));
    const bundleValues: Record<string, unknown> = buildBaseValues(false);

    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] });
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'service-token', expires_in: 3600 });
      if (url.hostname === 'project1.firebaseio.com') {
        const path = decodeURIComponent(url.pathname.slice(1).replace(/\.json$/u, ''));
        if (init?.method === 'PUT') {
          if (Object.hasOwn(bundleValues, path)) return Response.json({}, { status: 412 });
          bundleValues[path] = JSON.parse(String(init.body));
          return Response.json({});
        }
        return Response.json(Object.hasOwn(bundleValues, path) ? bundleValues[path] : null);
      }
      throw new Error(`Unexpected fetch: ${url.href}`);
    });

    vi.stubGlobal('fetch', fetcher);
    try {
      const { NotificationBridgeObject } = await import('../notification-release/notification-command-public.js');
      const saKey = JSON.stringify({ client_email: 'sa@example.test', private_key: await exportPKCS8(privateKey) });
      const makeBridge = (keyring?: string) => new NotificationBridgeObject({}, {
        FIREBASE_PROJECT_ID: 'project1',
        FIREBASE_DB_URL: 'https://project1.firebaseio.com',
        NOTIFICATION_COMMAND_SERVICE_IDENTITY: 'sa@example.test',
        NOTIFICATION_COMMAND_GOOGLE_SA_KEY: saKey,
        NOTIFICATION_RATE_LIMITER: { limit: async () => ({ success: true }) },
        ...(keyring !== undefined ? { RESULT_HANDLE_KEYRING: keyring } : {}),
      });

      const studentAuth = await signBearer('student1');
      const teacherAuth = await signBearer('teacher1');

      // 1. Fail-closed parity when keyring is missing
      const unconfiguredSource = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID },
        actorUid: 'student1',
        database: async () => sourceState.db,
      });
      const unconfiguredBundle = await makeBridge(undefined).fetch(new Request('https://worker.test/events', {
        method: 'POST',
        headers: { Authorization: studentAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID }),
      }));
      expect(unconfiguredSource).toEqual({ httpStatus: 503, status: 'result_handle_unconfigured' });
      expect(unconfiguredBundle.status).toBe(503);
      expect(await unconfiguredBundle.json()).toEqual({ status: 'result_handle_unconfigured' });

      // 2. Identical opaque links for result-completed (167+ byte Listening solo ID with %2E <= 1024B),
      //    result-reviewed, and feedback-saved
      const bridgeV1 = makeBridge(KEYRING_V1);
      const scenarios: Array<{
        payload: Record<string, unknown> & { kind: 'result-completed' | 'result-reviewed' | 'feedback-saved' };
        actorUid: string;
        auth: string;
        sourceNoticePath: string;
        bundleNoticePath: string;
        canonicalResultId: string;
      }> = [
        {
          payload: { kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID },
          actorUid: 'student1',
          auth: studentAuth,
          sourceNoticePath: `notifications/student1/${encodeURIComponent(`ordinary_complete_${LONG_LISTENING_RESULT_ID}`)}`,
          bundleNoticePath: `notifications/student1/ordinary_complete_${LONG_LISTENING_RESULT_ID}`,
          canonicalResultId: LONG_LISTENING_RESULT_ID,
        },
        {
          payload: { kind: 'result-reviewed', resultId: 'res1', eventId },
          actorUid: 'teacher1',
          auth: teacherAuth,
          sourceNoticePath: `notifications/student1/ordinary_review_res1_${eventId}`,
          bundleNoticePath: `notifications/student1/ordinary_review_res1_${eventId}`,
          canonicalResultId: 'res1',
        },
        {
          payload: { kind: 'feedback-saved', resultId: 'res1', eventId },
          actorUid: 'teacher1',
          auth: teacherAuth,
          sourceNoticePath: `notifications/student1/ordinary_feedback_res1_${eventId}`,
          bundleNoticePath: `notifications/student1/ordinary_feedback_res1_${eventId}`,
          canonicalResultId: 'res1',
        },
      ];

      for (const scenario of scenarios) {
        const srcOut = await deliverOrdinaryRtdbNotice({
          payload: scenario.payload,
          actorUid: scenario.actorUid,
          database: async () => sourceState.db,
          resultHandleKeyring: KEYRING_V1,
        });
        const bundleRes = await bridgeV1.fetch(new Request('https://worker.test/events', {
          method: 'POST',
          headers: { Authorization: scenario.auth, 'Content-Type': 'application/json' },
          body: JSON.stringify(scenario.payload),
        }));
        expect(srcOut).toEqual({ httpStatus: 200, status: 'created' });
        expect(bundleRes.status).toBe(200);
        expect(await bundleRes.json()).toEqual({ status: 'created' });

        const srcRecord = sourceState.values[scenario.sourceNoticePath] as Record<string, unknown>;
        const bundleRecord = bundleValues[scenario.bundleNoticePath] as Record<string, unknown>;
        expect(bundleRecord).toEqual(srcRecord);
        expect(utf8ByteLength(JSON.stringify(bundleRecord))).toBeLessThanOrEqual(NOTIFICATION_MAX_BYTES);
        const handle = String(bundleRecord.link).slice('/result/'.length);
        expect(isOpaqueResultHandle(handle)).toBe(true);
        const decrypted = await decryptOpaqueResultHandle(handle, parseResultHandleKeyring(KEYRING_V1));
        expect(decrypted).toEqual({ kind: 'rtdb_result', resultId: scenario.canonicalResultId });
      }

      // 3. Key rotation replay parity (k1 saved row replayed under k2 activeKid, preserving read: true)
      const bridgeV2 = makeBridge(KEYRING_V2);
      const longBundlePath = `notifications/student1/ordinary_complete_${LONG_LISTENING_RESULT_ID}`;
      const longSourcePath = `notifications/student1/${encodeURIComponent(`ordinary_complete_${LONG_LISTENING_RESULT_ID}`)}`;
      (sourceState.values[longSourcePath] as Record<string, unknown>).read = true;
      (bundleValues[longBundlePath] as Record<string, unknown>).read = true;

      const srcRotated = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID },
        actorUid: 'student1',
        database: async () => sourceState.db,
        resultHandleKeyring: KEYRING_V2,
      });
      const bundleRotated = await bridgeV2.fetch(new Request('https://worker.test/events', {
        method: 'POST',
        headers: { Authorization: studentAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID }),
      }));
      expect(srcRotated).toEqual({ httpStatus: 200, status: 'replayed' });
      expect(bundleRotated.status).toBe(200);
      expect(await bundleRotated.json()).toEqual({ status: 'replayed' });
      expect((bundleValues[longBundlePath] as Record<string, unknown>).read).toBe(true);

      // 4. Pre-cutover legacy raw ID replay parity
      (sourceState.values[longSourcePath] as Record<string, unknown>).link = `/result/${encodedLong}`;
      (bundleValues[longBundlePath] as Record<string, unknown>).link = `/result/${encodedLong}`;
      const srcLegacy = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID },
        actorUid: 'student1',
        database: async () => sourceState.db,
        resultHandleKeyring: KEYRING_V2,
      });
      const bundleLegacy = await bridgeV2.fetch(new Request('https://worker.test/events', {
        method: 'POST',
        headers: { Authorization: studentAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID }),
      }));
      expect(srcLegacy).toEqual({ httpStatus: 200, status: 'replayed' });
      expect(bundleLegacy.status).toBe(200);
      expect(await bundleLegacy.json()).toEqual({ status: 'replayed' });

      // 5. Mismatched handle conflict parity (409)
      const foreignHandle = await mintOpaqueResultHandle(
        { kind: 'rtdb_result', resultId: 'other_result' },
        parseResultHandleKeyring(KEYRING_V1),
      );
      (sourceState.values[longSourcePath] as Record<string, unknown>).link = `/result/${foreignHandle}`;
      (bundleValues[longBundlePath] as Record<string, unknown>).link = `/result/${foreignHandle}`;
      const srcConflict = await deliverOrdinaryRtdbNotice({
        payload: { kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID },
        actorUid: 'student1',
        database: async () => sourceState.db,
        resultHandleKeyring: KEYRING_V2,
      });
      const bundleConflict = await bridgeV2.fetch(new Request('https://worker.test/events', {
        method: 'POST',
        headers: { Authorization: studentAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'result-completed', resultId: LONG_LISTENING_RESULT_ID }),
      }));
      expect(srcConflict).toEqual({ httpStatus: 409, status: 'conflict' });
      expect(bundleConflict.status).toBe(409);
      expect(await bundleConflict.json()).toEqual({ status: 'conflict' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
