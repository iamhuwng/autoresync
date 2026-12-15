import { exportJWK, exportPKCS8, generateKeyPair, SignJWT } from 'jose';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

// The retained verifier caches the issuer's signing key across requests.
const signingKey = generateKeyPair('RS256', { extractable: true });

// The bridge captures fetch at module initialization. Keep its identity stable.
const fetcher = vi.fn<typeof fetch>();

async function releaseFixture() {
  const { privateKey, publicKey } = await signingKey;
  const jwk = { ...await exportJWK(publicKey), kid: 'release-test', alg: 'RS256', use: 'sig' };
  const authorize = async (uid: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
    .setIssuer('https://securetoken.google.com/project1').setAudience('project1').setSubject(uid)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey)}`;
  const authorization = await authorize('teacher');
  const occurredAt = Date.now() - 1000;
  const field = (value: any): any => typeof value === 'string' ? { stringValue: value }
    : typeof value === 'number' ? { integerValue: String(value) }
      : typeof value === 'boolean' ? { booleanValue: value }
      : Array.isArray(value) ? { arrayValue: { values: value.map(field) } }
        : { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, child]) => [key, field(child)])) } };
  const documents: Record<string, any> = {
    'homework_notification_proofs/homework': {
      eventId: 'homework', kind: 'thcs-homework-assigned', actorUid: 'teacher', homeworkId: 'homework', occurredAt,
    },
    'homework_assignments/homework': {
      id: 'homework', createdBy: 'teacher', createdAt: occurredAt, materialId: 'test', materialType: 'thcs-test',
      target: { type: 'students', studentIds: ['student', 'second'] },
    },
  };
  const values: Record<string, unknown> = {
    'users/teacher/role': 'teacher', 'users/student/role': 'student',
    'users/second/role': 'student', 'users/outsider/role': 'student',
  };
  const writes: string[] = [];
  let documentNameOverride: string | undefined;
  fetcher.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] });
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'service-token', expires_in: 3600 });
    if (url.hostname === 'firestore.googleapis.com') {
      const data = documents[url.pathname.split('/documents/')[1]];
      return data ? Response.json({ name: documentNameOverride ?? `projects/project1/databases/(default)/documents/${url.pathname.split('/documents/')[1]}`,
        fields: field(data).mapValue.fields, createTime: new Date(occurredAt).toISOString() })
        : Response.json({}, { status: 404 });
    }
    if (url.hostname === 'project1.firebaseio.com') {
      const path = url.pathname.slice(1).replace(/\.json$/u, '');
      if (init?.method === 'PUT') {
        expect(init.headers).toMatchObject({ 'If-Match': 'null_etag' });
        if (Object.hasOwn(values, path)) return Response.json({}, { status: 412 });
        writes.push(path);
        values[path] = JSON.parse(String(init.body));
        return Response.json({});
      }
      return Response.json(values[path] ?? null);
    }
    throw Error(`Unexpected provider request: ${url}`);
  });
  vi.stubGlobal('fetch', fetcher);
  const { NotificationBridgeObject } = await import('../notification-release/notification-command-entry.js');
  const bindings = {
    FIREBASE_PROJECT_ID: 'project1', FIREBASE_DB_URL: 'https://project1.firebaseio.com',
    HOMEWORK_NOTIFICATION_RULES_CUTOFF: new Date(occurredAt - 1000).toISOString(),
    HOMEWORK_RESULT_AUTHORITY_ENABLED: 'true',
    RESULT_NOTIFICATION_AUTHORITY_RULESET_NAME: 'projects/project1/rulesets/sealed',
    RESULT_NOTIFICATION_AUTHORITY_RULES_CUTOFF: new Date(occurredAt - 1000).toISOString(),
    NOTIFICATION_COMMAND_SERVICE_IDENTITY: 'sa@example.test',
    NOTIFICATION_COMMAND_GOOGLE_SA_KEY: JSON.stringify({ client_email: 'sa@example.test', private_key: await exportPKCS8(privateKey) }),
    NOTIFICATION_RATE_LIMITER: { limit: async () => ({ success: true }) },
  };
  const bridge = new NotificationBridgeObject({}, bindings);
  const studentAuthorization = await authorize('student');
  return { documents, values, writes, bridge, bindings, occurredAt, authorization, studentAuthorization,
    overrideName: (name?: string) => { documentNameOverride = name; } };
}

it('delivers assignment proofs through the retained release', async () => {
    const { bridge, authorization, values, documents, writes } = await releaseFixture();
    const deliver = (studentId: string) => bridge.fetch(new Request('https://worker.test/events', {
      method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'thcs-homework-assigned', eventId: 'homework', studentId }),
    }));
    for (const studentId of ['student', 'second']) {
      const response = await deliver(studentId);
      expect(await response.json()).toEqual({ status: 'created' });
      expect(response.status).toBe(200);
      expect(values[`notifications/${studentId}/ordinary_thcs_homework_assigned_homework_${studentId}`]).toMatchObject({
        title: 'New THCS homework', link: '/student/homework/homework', read: false,
      });
    }
    const outsider = await deliver('outsider');
    expect(outsider.status).toBe(403);
    expect(await outsider.json()).toEqual({ status: 'homework_denied' });
    delete documents['homework_notification_proofs/homework'];
    const missing = await deliver('student');
    expect(missing.status).toBe(403);
    expect(await missing.json()).toEqual({ status: 'homework_denied' });
    expect(writes).toEqual([
      'notifications/student/ordinary_thcs_homework_assigned_homework_student',
      'notifications/second/ordinary_thcs_homework_assigned_homework_second',
    ]);
});

async function submissionFixture() {
    const fixture = await releaseFixture();
    const { documents, occurredAt, values, bridge, studentAuthorization } = fixture;
    documents['homework_notification_proofs/attempt'] = {
      eventId: 'attempt', kind: 'homework-submitted', actorUid: 'student', homeworkId: 'homework',
      studentId: 'student', resultId: 'result', occurredAt,
    };
    documents['homework_submissions/attempt'] = {
      id: 'attempt', homeworkId: 'homework', studentId: 'student', teacherId: 'teacher',
      submittedAt: occurredAt, resultId: 'result', status: 'submitted',
    };
    const result = {
      resultId: 'result', studentId: 'student', studentName: 'Student One', testTitle: 'Class Writing Homework',
      testId: 'test', submittedAt: occurredAt - 500,
      createdAt: occurredAt - 250, testType: 'THCS-THPT', testSkill: 'Mixed', isGuest: false,
      sessionCode: 'homework_practice_attempt', 'context/type': 'homework',
      'context/source/id': 'homework', 'context/source/type': 'homework',
      'context/source/submissionId': 'attempt', 'context/assignment/homeworkId': 'homework', thcsData: { score: true },
    };
    for (const [leaf, value] of Object.entries(result)) values[`test_results/result/${leaf}`] = value;
    const submit = () => bridge.fetch(new Request('https://worker.test/events', {
      method: 'POST', headers: { Authorization: studentAuthorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'homework-submitted', eventId: 'attempt' }),
    }));
    return { ...fixture, result, submit };
}

it('checks THCS identity and receipt replay through the retained release', async () => {
    const { submit, result, values, writes, occurredAt, overrideName } = await submissionFixture();
    values['test_results/result/sessionCode'] = 'foreign-session';
    const forgedIdentity = await submit();
    expect(forgedIdentity.status).toBe(403);
    expect(await forgedIdentity.json()).toEqual({ status: 'homework_denied' });
    values['test_results/result/sessionCode'] = result.sessionCode;
    overrideName('projects/project1/databases/(default)/documents/homework_submissions/foreign');
    const forgedDocument = await submit();
    expect(forgedDocument.status).toBe(403);
    expect(await forgedDocument.json()).toEqual({ status: 'homework_denied' });
    overrideName();
    expect(writes).toHaveLength(0);
    const submitted = await submit();
    expect(submitted.status).toBe(200);
    expect(await submitted.json()).toEqual({ status: 'created' });
    expect(values['result_notification_authority/result']).toEqual({
      schemaVersion: 3, materialType: 'thcs-test', contextType: 'homework', resultId: 'result',
      studentId: 'student', ownerTeacherId: 'teacher', homeworkId: 'homework', homeworkSubmissionId: 'attempt',
      testId: 'test', submittedAt: occurredAt - 500, createdAt: occurredAt - 250, homeworkSubmittedAt: occurredAt,
      sourceRulesCutoff: new Date(occurredAt - 1000).toISOString(),
    });
    const noticePath = 'notifications/teacher/ordinary_homework_submitted_attempt_teacher';
    (values[noticePath] as { read: boolean }).read = true;
    const replay = await submit();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ status: 'replayed' });
    expect(values[noticePath]).toMatchObject({
      read: true, link: '/teacher/homework/homework',
      message: 'Student One submitted "Class Writing Homework".',
    });
    expect(writes).toEqual(['result_notification_authority/result', noticePath]);
});

it('seals unresolved homework before notification and rejects mismatched identities and receipts', async () => {
    const { documents, values, writes, submit, occurredAt, bindings } = await submissionFixture();
    documents['homework_assignments/homework'].materialType = 'ielts-test';
    values['test_results/result/testSkill'] = 'reading';
    delete values['test_results/result/sessionCode'];
    delete values['test_results/result/thcsData'];
    const receipt = 'result_notification_authority/result';
    values['test_results/result/context/source/submissionId'] = 'foreign';
    expect((await submit()).status).toBe(403);
    expect(writes).toEqual([]);
    values['test_results/result/context/source/submissionId'] = 'attempt';
    expect(await (await submit()).json()).toEqual({ status: 'created' });
    expect(values[receipt]).toEqual({
      schemaVersion: 5, materialType: 'ielts-test', contextType: 'homework', resultId: 'result',
      studentId: 'student', ownerTeacherId: 'teacher', homeworkId: 'homework', homeworkSubmissionId: 'attempt',
      testId: 'test', submittedAt: occurredAt - 500, createdAt: occurredAt - 250, homeworkSubmittedAt: occurredAt,
      sourceRulesCutoff: bindings.HOMEWORK_NOTIFICATION_RULES_CUTOFF,
    });
    expect(await (await submit()).json()).toEqual({ status: 'replayed' });
    values[receipt] = { ...(values[receipt] as object), ownerTeacherId: 'other' };
    expect((await submit()).status).toBe(409);
    expect(writes).toEqual([receipt, 'notifications/teacher/ordinary_homework_submitted_attempt_teacher']);
});

it.each([
    ['visibility/ownershipResolved', true], ['testSkill', 'writing'], ['deliveryEngine', 'listening'],
] as const)('leaves %s results to their existing authority path', async (leaf, value) => {
    const { documents, values, writes, submit } = await submissionFixture();
    documents['homework_assignments/homework'].materialType = 'test';
    values['test_results/result/' + leaf] = value;
    expect(await (await submit()).json()).toEqual({ status: 'created' });
    expect(writes).toEqual(['notifications/teacher/ordinary_homework_submitted_attempt_teacher']);
});

async function writingFixture() {
    const fixture = await releaseFixture();
    const { documents, occurredAt, values, bridge } = fixture;
    documents['homework_assignments/writing-homework'] = {
      id: 'writing-homework', createdBy: 'teacher', materialId: 'writing-test', materialSkill: 'writing',
      contentRef: { contentKind: 'ielts_writing', contentId: 'writing-test' },
      target: { type: 'students', studentIds: ['student'] },
    };
    documents['homework_submissions/writing-attempt'] = {
      id: 'writing-attempt', homeworkId: 'writing-homework', studentId: 'student', teacherId: 'teacher',
      submittedAt: occurredAt, resultId: 'writing-result', status: 'submitted',
    };
    documents['writing_submissions/writing-result'] = {
      id: 'writing-result', studentId: 'student', submittedAt: occurredAt - 500,
      context: { type: 'homework', homeworkId: 'writing-homework', homeworkSubmissionId: 'writing-attempt', assigningTeacherId: 'teacher' },
      testMeta: { testId: 'writing-test' },
    };
    const writingResult = {
      resultId: 'writing-result', studentId: 'student', testId: 'writing-test', testType: 'homework',
      testSkill: 'writing', isGuest: false, submittedAt: occurredAt - 500, createdAt: occurredAt - 500,
      'writingData/submissionId': 'writing-result', 'context/type': 'homework', 'context/source/type': 'homework',
      'context/source/id': 'writing-homework', 'context/source/submissionId': 'writing-result',
      'context/assignment/homeworkId': 'writing-homework',
    };
    for (const [leaf, value] of Object.entries(writingResult)) values[`test_results/writing-result/${leaf}`] = value;
    const verify = (bearer: string) => bridge.fetch(new Request('https://worker.test/homework-result-authority', {
      method: 'POST', headers: { Authorization: bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify({ resultId: 'writing-result' }),
    }));
    return { ...fixture, verify, assignment: documents['homework_assignments/writing-homework'] };
}

it('checks direct Writing authority and teacher replay', async () => {
    const { bindings, verify, authorization, studentAuthorization, values, writes } = await writingFixture();
    bindings.HOMEWORK_RESULT_AUTHORITY_ENABLED = 'false';
    expect((await verify(studentAuthorization)).status).toBe(503);
    bindings.HOMEWORK_RESULT_AUTHORITY_ENABLED = 'true';
    const teacherDenied = await verify(authorization);
    expect(teacherDenied.status).toBe(403);
    expect(values['result_notification_authority/writing-result']).toBeUndefined();
    const created = await verify(studentAuthorization);
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ status: 'created' });
    const teacherReplay = await verify(authorization);
    expect(teacherReplay.status).toBe(200);
    expect(await teacherReplay.json()).toEqual({ status: 'replayed' });
    values['test_results/writing-result/testId'] = 'other-test';
    expect((await verify(authorization)).status).toBe(403);
    expect(writes.filter(path => path === 'result_notification_authority/writing-result')).toHaveLength(1);
});

it('requires a teacher-owned active class and active member even on Writing replay', async () => {
    const { assignment, values, verify, studentAuthorization, writes } = await writingFixture();
    assignment.target = { type: 'class', classId: 'cls' };
    values['classes/cls/createdBy'] = 'teacher';
    values['classes/cls/status'] = 'active';
    values['classes/cls/students/student/status'] = 'active';
    expect(await (await verify(studentAuthorization)).json()).toEqual({ status: 'created' });
    for (const key of ['createdBy', 'status', 'students/student/status']) {
      const path = 'classes/cls/' + key;
      const prior = values[path];
      values[path] = 'other';
      expect((await verify(studentAuthorization)).status).toBe(403);
      values[path] = prior;
    }
    expect(writes).toEqual(['result_notification_authority/writing-result']);
});

it('requires both assigned and current membership in the assigned Writing group', async () => {
    const { assignment, documents, verify, studentAuthorization, writes } = await writingFixture();
    assignment.target = { type: 'group', groupId: 'grp', studentIds: ['student'] };
    const group = { id: 'grp', teacherId: 'teacher', studentIds: ['other'] };
    documents['student_groups/grp'] = group;
    expect((await verify(studentAuthorization)).status).toBe(403);
    group.studentIds = ['student'];
    group.teacherId = 'other';
    expect((await verify(studentAuthorization)).status).toBe(403);
    group.teacherId = 'teacher';
    assignment.target.studentIds = [];
    expect((await verify(studentAuthorization)).status).toBe(403);
    expect(writes).toEqual([]);
    assignment.target.studentIds = ['student'];
    expect(await (await verify(studentAuthorization)).json()).toEqual({ status: 'created' });
    expect(writes).toEqual(['result_notification_authority/writing-result']);
});
