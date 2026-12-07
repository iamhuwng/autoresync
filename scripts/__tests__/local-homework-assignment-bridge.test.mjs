import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalHomeworkAssignmentHandler } from '../local-homework-assignment-bridge.mjs';
import { zaloDisposableDatabaseUrl, zaloDisposableFirebaseProject } from '../zalo-disposable-config.mjs';

const TEACHER = { uid: 'teacher-1', role: 'teacher' };
const CLASS = {
  createdBy: TEACHER.uid,
  name: 'Test',
  students: { 'class-roster-key': { uid: 'stu-1', status: 'active' }, 'stu-2': { status: 'pending_approval' } },
};
const WRITING = {
  ownerId: TEACHER.uid, type: 'IELTS', skill: 'Writing',
  metadata: { title: 'IELTS Writing Test', duration: 40, format: 'task2-only' },
  tasks: [{
    taskNumber: 2, taskType: 'opinion', promptText: 'Describe a productive change.', wordMinimum: 250,
    modelAnswer: 'private model answer', rubricNotes: { CC: 'private rubric' },
  }],
  answerKeys: { 2: 'private answer key' },
};

function createHarness({ caller = TEACHER, patchStatus = 200, firestoreStatus = 200 } = {}) {
  const calls = [];
  const handler = createLocalHomeworkAssignmentHandler({
    projectId: zaloDisposableFirebaseProject,
    authenticate: async () => caller,
    getAccessToken: async () => 'fake-oauth',
    fetchImpl: async (input, init = {}) => {
      const url = new URL(input);
      const method = init.method ?? 'GET';
      calls.push({ url, method, headers: init.headers, body: init.body && JSON.parse(init.body) });
      if (url.hostname === 'firestore.googleapis.com') return Response.json({}, { status: firestoreStatus });
      assert.equal(url.origin, zaloDisposableDatabaseUrl);
      if (method === 'PATCH') return Response.json({}, { status: patchStatus });
      if (method === 'PUT' && url.pathname.startsWith('/notifications/')) return Response.json({});
      if (url.pathname === '/classes/class-1.json') return Response.json(CLASS);
      if (url.pathname === '/classes.json') return Response.json({
        'class-1': CLASS,
        'other-class': { createdBy: 'teacher-2', students: { 'other-student': { status: 'active' } } },
      });
      if (url.pathname === '/student_teacher_assignments.json') return Response.json({
        active: { teacherId: TEACHER.uid, studentId: 'linked-student', status: 'active' },
        removed: { teacherId: TEACHER.uid, studentId: 'removed-student', status: 'removed' },
      });
      if (url.pathname === '/tests/writing-1.json') return Response.json(WRITING);
      if (url.pathname === '/tests/thcs-1.json') return Response.json({
        ownerId: TEACHER.uid, testType: 'THCS-THPT', publishedAt: 1_796_650_000_000,
      });
      throw new Error(`Unexpected mock request ${method} ${url.pathname}`);
    },
    now: () => 1_796_653_000_000,
  });
  const submit = (overrides = {}) => handler(new Request('http://localhost:8791/api/homework/assignments', {
    method: 'POST',
    body: JSON.stringify({
      contentRef: { contentKind: 'ielts_writing', contentId: 'writing-1' },
      target: { type: 'class', classId: 'class-1' },
      dueDate: 1_796_753_000_000,
      ...overrides,
    }),
  }), { 'Access-Control-Allow-Origin': 'http://localhost:5193' });
  return { calls, submit };
}

test('class Writing commits the protected prompt before the assignment and notifies only active students', async () => {
  const { calls, submit } = createHarness();
  const response = await submit();
  assert.equal(response.status, 201);
  const { assignmentId, materialType, totalAssigned } = await response.json();
  assert.equal(materialType, 'test');
  assert.equal(totalAssigned, 1);
  const writes = calls.filter(({ method }) => method !== 'GET');
  assert.deepEqual(writes.map(({ method }) => method), ['PATCH', 'POST', 'PUT']);
  const [access, firestore, notification] = writes;
  const projectionPath = `homework_student_safe_tests/${assignmentId}`;
  assert.deepEqual(Object.keys(access.body), [projectionPath]);
  const projection = access.body[projectionPath];
  assert.equal(projection.teacherId, TEACHER.uid);
  assert.equal(projection.targetType, 'class');
  assert.equal(projection.classId, 'class-1');
  assert.deepEqual(projection.metadata, WRITING.metadata);
  assert.deepEqual(projection.tasks, [{
    taskNumber: 2, taskType: 'opinion', promptText: 'Describe a productive change.', wordMinimum: 250,
  }]);
  assert.equal(projection.answerKeys, undefined);
  assert.equal(firestore.headers['x-goog-user-project'], zaloDisposableFirebaseProject);
  assert.equal(firestore.body.fields.studentSafeTestPayloadPath.stringValue, projectionPath);
  assert.match(notification.url.pathname, /^\/notifications\/stu-1\//u);
});

test('individual Writing grants access to canonical class UIDs and active direct links', async () => {
  const { calls, submit } = createHarness();
  const response = await submit({ target: { type: 'students', studentIds: ['class-roster-key', 'linked-student'] } });
  assert.equal(response.status, 201);
  const { assignmentId } = await response.json();
  const access = calls.find(({ method }) => method === 'PATCH');
  assert.deepEqual(access.body[`homework_student_safe_test_access/${assignmentId}`], { 'stu-1': true, 'linked-student': true });
  assert.equal(access.body[`homework_student_safe_tests/${assignmentId}`].targetType, 'students');
  const firestore = calls.find(({ method }) => method === 'POST');
  assert.deepEqual(firestore.body.fields.target.mapValue.fields.studentIds.arrayValue.values, [
    { stringValue: 'stu-1' }, { stringValue: 'linked-student' },
  ]);
});

for (const studentId of ['stu-2', 'other-student', 'removed-student']) {
  test(`rejects the entire target when ${studentId} lacks an active teacher relationship`, async () => {
    const { calls, submit } = createHarness();
    const response = await submit({ target: { type: 'students', studentIds: ['stu-1', studentId] } });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).reasonCode, 'TARGET_NOT_ALLOWED');
    assert.ok(calls.every(({ method }) => method === 'GET'));
  });
}

test('THCS writes the published-test grant before committing the assignment', async () => {
  const { calls, submit } = createHarness();
  const response = await submit({ contentRef: { contentKind: 'thcs_test', contentId: 'thcs-1' } });
  assert.equal(response.status, 201);
  const { assignmentId } = await response.json();
  const [access, firestore] = calls.filter(({ method }) => method !== 'GET');
  assert.equal(access.method, 'PATCH');
  assert.deepEqual(access.body, { [`homework_test_access/thcs-1/stu-1/${assignmentId}`]: true });
  assert.equal(firestore.method, 'POST');
  assert.equal(firestore.body.fields.materialType.stringValue, 'thcs-test');
});

for (const contentKind of ['reading_passage', 'ielts_reading', 'ielts_listening']) {
  test(`rejects unprovisioned ${contentKind} before contacting Firebase`, async () => {
    const { calls, submit } = createHarness();
    const response = await submit({ contentRef: { contentKind, contentId: 'unsupported-1' } });
    assert.equal(response.status, 400);
    assert.match((await response.json()).reasonCode, /^UNSUPPORTED_CONTENT_KIND$/u);
    assert.deepEqual(calls, []);
  });
}

test('a failed access write blocks assignment creation', async () => {
  const { calls, submit } = createHarness({ patchStatus: 503 });
  assert.equal((await submit()).status, 502);
  assert.deepEqual(calls.filter(({ method }) => method !== 'GET').map(({ method }) => method), ['PATCH']);
});

test('explicit Firestore rejection removes the unused access records', async () => {
  const { calls, submit } = createHarness({ firestoreStatus: 403 });
  assert.equal((await submit()).status, 502);
  const writes = calls.filter(({ method }) => method !== 'GET');
  assert.deepEqual(writes.map(({ method }) => method), ['PATCH', 'POST', 'PATCH']);
  assert.deepEqual(writes[2].body, Object.fromEntries(Object.keys(writes[0].body).map((key) => [key, null])));
});

test('rejects non-disposable project IDs and any mismatched RTDB URL at construction', () => {
  const options = {
    authenticate: () => assert.fail('unexpected authentication'),
    getAccessToken: () => assert.fail('unexpected credential lookup'),
    fetchImpl: () => assert.fail('unexpected network access'),
  };
  for (const projectId of ['temp-a1437', 'luyentap-pdf-qa-20261021']) {
    assert.throws(() => createLocalHomeworkAssignmentHandler({ ...options, projectId }), /forbidden/iu);
  }
  for (const databaseUrl of ['https://example.invalid', `${zaloDisposableDatabaseUrl}/`, '', null]) {
    assert.throws(() => createLocalHomeworkAssignmentHandler({ ...options, databaseUrl }), /exact disposable RTDB URL/u);
  }
});
