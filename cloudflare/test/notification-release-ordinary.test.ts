import { exportJWK, exportPKCS8, generateKeyPair, SignJWT } from 'jose';
import { expect, it, vi } from 'vitest';
import { mintOpaqueResultHandle, parseResultHandleKeyring } from '../../src/constants/resultHandleCodec.ts';
import { NOTIFICATION_MAX_BYTES, utf8ByteLength } from '../../src/services/notificationTemplates.ts';

const RELEASE_TEST_KEYRING_JSON = JSON.stringify({
  activeKid: 'k1',
  keys: {
    k1: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
  },
});

it('delivers personalized ordinary RTDB notices through the frozen NotificationBridgeObject release', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...await exportJWK(publicKey), kid: 'ordinary-release-test', alg: 'RS256', use: 'sig' };
  const authorize = async (uid: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
    .setIssuer('https://securetoken.google.com/project1').setAudience('project1').setSubject(uid)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey)}`;

  const occurredAt = Date.now() - 1000;
  const listeningResultId = 'listening_solo__course_material__student1__material_cambridge_18_test_1__course_ielts_band_7__module_listening_section_4__attempt-2026-12-05T10%2E20%2E30Z-abcdef123456';
  const values: Record<string, unknown> = {
    'system_flags/restore_in_progress': false,
    'users/student1/role': 'student',
    'users/student1/displayName': 'Minh Tran',
    'users/teacher1/role': 'teacher',
    'users/teacher1/displayName': 'Ms. Lan',
    'users/admin1/role': 'super_admin',
    'classes/class1/createdBy': 'teacher1',
    'classes/class1/status': 'active',
    'classes/class1/name': 'IELTS Band 7',
    'classes/class1/students/student1': {
      uid: 'student1',
      status: 'pending_approval',
      joinedAt: occurredAt,
    },
    'courses/course1/ownerId': 'teacher1',
    'courses/course1/name': 'Listening Intensive',
    'course_announcements/ann1': {
      id: 'ann1',
      courseId: 'course1',
      teacherId: 'teacher1',
      title: 'Mock Exam Room',
      createdAt: occurredAt,
    },
    'course_enrollments/enr1': {
      id: 'enr1',
      courseId: 'course1',
      studentId: 'student1',
      status: 'active',
      enrolledAt: occurredAt - 5000,
      expiresAt: 0,
    },
    [`test_results/${listeningResultId}/resultId`]: listeningResultId,
    [`test_results/${listeningResultId}/studentId`]: 'student1',
    [`test_results/${listeningResultId}/isGuest`]: false,
    [`test_results/${listeningResultId}/submittedAt`]: occurredAt,
    [`test_results/${listeningResultId}/testTitle`]: 'Cambridge 18 Test 1',
  };

  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] });
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'service-token', expires_in: 3600 });
    if (url.hostname === 'project1.firebaseio.com') {
      const path = decodeURIComponent(url.pathname.slice(1).replace(/\.json$/u, ''));
      if (init?.method === 'PUT') {
        expect(init.headers).toMatchObject({ 'If-Match': 'null_etag' });
        if (Object.hasOwn(values, path)) return Response.json({}, { status: 412 });
        values[path] = JSON.parse(String(init.body));
        return Response.json({});
      }
      return Response.json(Object.hasOwn(values, path) ? values[path] : null);
    }
    throw Error(`Unexpected provider request: ${url}`);
  });

  vi.stubGlobal('fetch', fetcher);
  try {
    const { NotificationBridgeObject } = await import('../notification-release/notification-command-public.js');
    const bindings = {
      FIREBASE_PROJECT_ID: 'project1',
      FIREBASE_DB_URL: 'https://project1.firebaseio.com',
      NOTIFICATION_COMMAND_SERVICE_IDENTITY: 'sa@example.test',
      NOTIFICATION_COMMAND_GOOGLE_SA_KEY: JSON.stringify({ client_email: 'sa@example.test', private_key: await exportPKCS8(privateKey) }),
      NOTIFICATION_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RESULT_HANDLE_KEYRING: RELEASE_TEST_KEYRING_JSON,
    };
    const bridge = new NotificationBridgeObject({}, bindings);
    const studentAuth = await authorize('student1');
    const teacherAuth = await authorize('teacher1');

    // 1. class-membership join-pending -> paired personalized notices
    const joinRes = await bridge.fetch(new Request('https://worker.test/events', {
      method: 'POST',
      headers: { Authorization: studentAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'class-membership', action: 'join-pending', classId: 'class1', studentId: 'student1', occurredAt }),
    }));
    expect(joinRes.status).toBe(200);
    expect(await joinRes.json()).toEqual({
      status: 'created',
      outcomes: [
        { recipient: 'student', status: 'created' },
        { recipient: 'teacher', status: 'created' },
      ],
    });
    const joinId = `ordinary_class_join-pending_class1_student1_${occurredAt}`;
    expect(values[`notifications/teacher1/${joinId}`]).toMatchObject({
      title: 'New class request',
      message: 'Minh Tran requested to join "IELTS Band 7".',
      link: '/teacher/classes/class1',
      read: false,
    });

    // 2. Replay after teacher marks read + class renamed preserves read: true
    (values[`notifications/teacher1/${joinId}`] as Record<string, unknown>).read = true;
    values['classes/class1/name'] = 'Renamed Class';
    const replayRes = await bridge.fetch(new Request('https://worker.test/events', {
      method: 'POST',
      headers: { Authorization: studentAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'class-membership', action: 'join-pending', classId: 'class1', studentId: 'student1', occurredAt }),
    }));
    expect(replayRes.status).toBe(200);
    expect(await replayRes.json()).toMatchObject({ status: 'replayed' });
    expect((values[`notifications/teacher1/${joinId}`] as Record<string, unknown>).read).toBe(true);

    // 3. course-announcement-posted with keyed enrollmentIds
    const annRes = await bridge.fetch(new Request('https://worker.test/events', {
      method: 'POST',
      headers: { Authorization: teacherAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'course-announcement-posted', eventId: 'ann1', enrollmentIds: ['enr1'] }),
    }));
    expect(annRes.status).toBe(200);
    expect(values['notifications/student1/ordinary_course_announcement_ann1']).toMatchObject({
      title: 'New course announcement',
      message: 'Ms. Lan posted "Mock Exam Room" in "Listening Intensive".',
      link: '/student/courses/course1',
    });

    // 4. result-completed with 167+ byte Listening solo resultId containing %2E -> opaque rh1_ handle <= 1024 bytes
    const expectedOpaqueHandle = await mintOpaqueResultHandle(
      { kind: 'rtdb_result', resultId: listeningResultId },
      parseResultHandleKeyring(RELEASE_TEST_KEYRING_JSON),
    );
    const completeRes = await bridge.fetch(new Request('https://worker.test/events', {
      method: 'POST',
      headers: { Authorization: studentAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'result-completed', resultId: listeningResultId }),
    }));
    expect(completeRes.status).toBe(200);
    const completeNotice = values[`notifications/student1/ordinary_complete_${listeningResultId}`] as Record<string, unknown>;
    expect(completeNotice).toMatchObject({
      title: 'Test Complete',
      message: 'You completed "Cambridge 18 Test 1". View your result.',
      link: `/result/${expectedOpaqueHandle}`,
    });
    expect(utf8ByteLength(JSON.stringify(completeNotice))).toBeLessThanOrEqual(NOTIFICATION_MAX_BYTES);

    // 5. Wrong actor denied
    const forgedRes = await bridge.fetch(new Request('https://worker.test/events', {
      method: 'POST',
      headers: { Authorization: teacherAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'result-completed', resultId: listeningResultId }),
    }));
    expect(forgedRes.status).toBe(403);
  } finally {
    vi.unstubAllGlobals();
  }
});
