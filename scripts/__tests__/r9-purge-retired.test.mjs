import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertR9PurgeSafety,
  classifyTestResultForR9Purge,
  parseR9PurgeArgs,
  planIndexDeletions,
  RETIRED_RTDB_ROOTS,
  runR9Purge,
} from '../r9-purge-retired.mjs';

test('parseR9PurgeArgs defaults to dry-run and requires --project', () => {
  assert.throws(() => parseR9PurgeArgs([]), /Missing required --project/);
  const dry = parseR9PurgeArgs(['--project', 'luyentap-pdf-qa-20261021']);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.apply, false);

  const apply = parseR9PurgeArgs(['--project', 'temp-a1437', '--apply', '--confirm-production-purge', '--json']);
  assert.equal(apply.dryRun, false);
  assert.equal(apply.apply, true);
  assert.equal(apply.confirmProductionPurge, true);
  assert.equal(apply.json, true);
});

test('assertR9PurgeSafety blocks production apply without --confirm-production-purge', () => {
  assert.throws(
    () => assertR9PurgeSafety({ project: 'temp-a1437', apply: true, dryRun: false, confirmProductionPurge: false }),
    /--confirm-production-purge/,
  );
  assert.doesNotThrow(
    () => assertR9PurgeSafety({ project: 'temp-a1437', apply: false, dryRun: true, confirmProductionPurge: false }),
  );
  assert.doesNotThrow(
    () => assertR9PurgeSafety({ project: 'luyentap-pdf-qa-20261021', apply: true, dryRun: false, confirmProductionPurge: false }),
  );
});

test('classifyTestResultForR9Purge distinguishes retired Quiz/Live/Guest rows from surviving rows including UUID solo_practice', () => {
  assert.equal(classifyTestResultForR9Purge('r1', { isGuest: true }).retired, true);
  assert.equal(classifyTestResultForR9Purge('r2', { testType: 'quiz' }).retired, true);
  assert.equal(classifyTestResultForR9Purge('r3', { context: { type: 'class_session' } }).retired, true);
  assert.equal(classifyTestResultForR9Purge('r4', { visibility: { contextType: 'class_session', sourceType: 'session' } }).retired, true);
  assert.equal(classifyTestResultForR9Purge('r5', { sessionCode: 'ABC123', testSkill: 'Listening' }).retired, true);

  // Surviving records MUST return retired: false
  assert.equal(classifyTestResultForR9Purge('s1', {
    sessionCode: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    context: { type: 'solo_practice' },
    visibility: { contextType: 'solo_practice' },
  }).retired, false);
  assert.equal(classifyTestResultForR9Purge('s2', {
    sessionCode: 'homework_practice_sub1',
    context: { type: 'homework', assignment: { homeworkId: 'hw-1' } },
  }).retired, false);
  assert.equal(classifyTestResultForR9Purge('s3', {
    courseId: 'course-1',
    context: { type: 'course_material' },
  }).retired, false);
  assert.equal(classifyTestResultForR9Purge('s4', {
    sessionCode: 'reading-v2',
    deliveryEngine: 'reading-v2',
  }).retired, false);
});

test('planIndexDeletions preserves surviving UUID solo_practice rows in test_results_by_session', () => {
  const retiredIds = new Set(['retired-live-1']);
  const plan = planIndexDeletions({
    test_results_by_session: {
      LIVE01: { 'retired-live-1': { percentage: 80 } },
      'f47ac10b-58cc-4372-a567-0e02b2c3d479': { 'solo-uuid-1': { percentage: 90 } },
    },
    test_results_by_student: {
      'student-1': { 'retired-live-1': {}, 'solo-uuid-1': {} },
    },
    test_results_by_class: {
      'class-1': { 'student-1': { 'retired-live-1': {}, 'course-1': {} } },
    },
  }, retiredIds);

  assert.deepEqual(plan.paths.sort(), [
    'test_results_by_class/class-1/student-1/retired-live-1',
    'test_results_by_session/LIVE01/retired-live-1',
    'test_results_by_student/student-1/retired-live-1',
  ]);
  assert.equal(plan.countsByIndex.test_results_by_session, 1);
});

test('runR9Purge executes zero writes in dry-run and purges + verifies on apply without touching surviving data', async () => {
  const rtdbStore = {
    game_sessions: { LIVE01: { status: 'waiting' } },
    teacher_sessions: { ts1: { teacherId: 't1' } },
    reading_v2: { projections: { session_test_payloads: { p1: { ok: true }, p2: { ok: true } } } },
    classes: {
      c1: { name: 'Surviving Class', activeSessions: { LIVE01: true }, assignments: null },
    },
    test_results: {
      'live-r1': { context: { type: 'class_session' }, sessionCode: 'LIVE01' },
      'solo-r1': { context: { type: 'solo_practice' }, sessionCode: 'f47ac10b-58cc-4372-a567-0e02b2c3d479' },
    },
    test_results_by_session: {
      LIVE01: { 'live-r1': { ok: true } },
      'f47ac10b-58cc-4372-a567-0e02b2c3d479': { 'solo-r1': { ok: true } },
    },
    test_results_by_student: {
      s1: { 'live-r1': { ok: true }, 'solo-r1': { ok: true } },
    },
  };

  const firestoreStore = {
    sessions: [{ name: 'projects/luyentap-pdf-qa-20261021/databases/(default)/documents/sessions/s1', fields: {} }],
    game_sessions: [],
    results: [],
    writing_submissions: [
      {
        name: 'projects/luyentap-pdf-qa-20261021/databases/(default)/documents/writing_submissions/w-live',
        fields: { context: { mapValue: { fields: { type: { stringValue: 'live-session' } } } } },
      },
      {
        name: 'projects/luyentap-pdf-qa-20261021/databases/(default)/documents/writing_submissions/w-hw',
        fields: { context: { mapValue: { fields: { type: { stringValue: 'homework' } } } } },
      },
    ],
  };

  const getPath = (obj, segments) => segments.reduce((cur, seg) => (cur && typeof cur === 'object' ? cur[seg] : undefined), obj);
  const deletePath = (obj, segments) => {
    if (segments.length === 1) {
      delete obj[segments[0]];
      return;
    }
    const parent = getPath(obj, segments.slice(0, -1));
    if (parent && typeof parent === 'object') delete parent[segments[segments.length - 1]];
  };

  const mockFetch = async (rawUrl, init = {}) => {
    const url = new URL(rawUrl);
    const method = init.method || 'GET';
    if (url.hostname === 'firestore.googleapis.com') {
      if (method === 'GET') {
        const col = url.pathname.split('/').pop();
        return new Response(JSON.stringify({ documents: firestoreStore[col] || [] }), { status: 200 });
      }
      if (method === 'DELETE') {
        const docName = url.pathname.replace(/^\/v1\//, '');
        for (const col of Object.keys(firestoreStore)) {
          firestoreStore[col] = firestoreStore[col].filter((d) => d.name !== docName);
        }
        return new Response('{}', { status: 200 });
      }
    }
    const cleanPath = url.pathname.replace(/^\/|\.json$/g, '');
    const segments = cleanPath ? cleanPath.split('/').map(decodeURIComponent) : [];
    if (method === 'GET') {
      const val = segments.length ? getPath(rtdbStore, segments) : rtdbStore;
      if (val === undefined || val === null) return new Response('null', { status: 200 });
      if (url.searchParams.get('shallow') === 'true' && typeof val === 'object') {
        return new Response(JSON.stringify(Object.fromEntries(Object.keys(val).map((k) => [k, true]))), { status: 200 });
      }
      return new Response(JSON.stringify(val), { status: 200 });
    }
    if (method === 'DELETE') {
      deletePath(rtdbStore, segments);
      return new Response('null', { status: 200 });
    }
    if (method === 'PATCH') {
      const body = JSON.parse(init.body);
      for (const [k, v] of Object.entries(body)) {
        if (v === null) deletePath(rtdbStore, k.split('/'));
      }
      return new Response('{}', { status: 200 });
    }
    throw new Error(`Unexpected request ${method} ${rawUrl}`);
  };

  // Dry run: 0 writes
  const dry = await runR9Purge(
    { project: 'luyentap-pdf-qa-20261021', dryRun: true, apply: false, confirmProductionPurge: false },
    { fetchImpl: mockFetch, getAccessToken: async () => 'fake-token' },
  );
  assert.equal(dry.status, 'DRY_RUN');
  assert.equal(dry.writes.rtdb, 0);
  assert.equal(dry.writes.firestore, 0);
  assert.equal(dry.before.rtdb.retiredResultCount, 1);
  assert.equal(dry.before.rtdb.survivingResultCount, 1);
  assert.equal(dry.before.firestore.retiredWritingCount, 1);

  // Apply + readback verification
  const applied = await runR9Purge(
    { project: 'luyentap-pdf-qa-20261021', dryRun: false, apply: true, confirmProductionPurge: false },
    { fetchImpl: mockFetch, getAccessToken: async () => 'fake-token' },
  );
  assert.equal(applied.status, 'PURGED_AND_VERIFIED');
  for (const root of RETIRED_RTDB_ROOTS) {
    assert.equal(rtdbStore[root], undefined);
  }
  assert.equal(rtdbStore.classes.c1.name, 'Surviving Class');
  assert.equal(rtdbStore.classes.c1.activeSessions, undefined);
  assert.deepEqual(Object.keys(rtdbStore.reading_v2.projections.session_test_payloads), ['p1', 'p2']);
  assert.deepEqual(Object.keys(rtdbStore.test_results), ['solo-r1']);
  assert.deepEqual(Object.keys(rtdbStore.test_results_by_session['f47ac10b-58cc-4372-a567-0e02b2c3d479']), ['solo-r1']);
  assert.equal(firestoreStore.sessions.length, 0);
  assert.equal(firestoreStore.writing_submissions.length, 1);
  assert.equal(firestoreStore.writing_submissions[0].name.endsWith('/w-hw'), true);
});
