import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertR9PurgeSafety,
  classifyGenericResultEntry,
  classifyTestResultForR9Purge,
  parseR9PurgeArgs,
  planIndexDeletions,
  RETIRED_FIRESTORE_COLLECTIONS,
  RETIRED_RTDB_ROOTS,
  runR9Purge,
} from '../r9-purge-retired.mjs';

test('parseR9PurgeArgs defaults to dry-run and requires --project', () => {
  assert.throws(() => parseR9PurgeArgs([]), /Missing required --project/);
  const dry = parseR9PurgeArgs(['--project', 'luyentap-pdf-qa-20261021']);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.apply, false);

  const apply = parseR9PurgeArgs([
    '--project', 'temp-a1437',
    '--apply',
    '--confirm-production-purge',
    '--json',
    '--retire-session-codes=FQYU0D,NFFWY6',
    '--preserve-result-ids=-OoWxpZ80hOe3zKIn_AD',
  ]);
  assert.equal(apply.dryRun, false);
  assert.equal(apply.apply, true);
  assert.equal(apply.confirmProductionPurge, true);
  assert.equal(apply.json, true);
  assert.deepEqual(apply.retireSessionCodes, ['FQYU0D', 'NFFWY6']);
  assert.deepEqual(apply.preserveResultIds, ['-OoWxpZ80hOe3zKIn_AD']);

  assert.throws(
    () => parseR9PurgeArgs(['--project', 'temp-a1437', '--retire-session-codes=../bad']),
    /Invalid identifier/,
  );
  assert.throws(
    () => parseR9PurgeArgs(['--project', 'temp-a1437', '--preserve-result-ids=']),
    /Missing value for --preserve-result-ids/,
  );
  assert.throws(
    () => parseR9PurgeArgs(['--project', 'temp-a1437', '--preserve-result-ids=,,,']),
    /must include at least one/,
  );
});

test('generic results is NOT in unconditional retired root/collection lists', () => {
  assert.equal(RETIRED_RTDB_ROOTS.includes('results'), false);
  assert.equal(RETIRED_FIRESTORE_COLLECTIONS.includes('results'), false);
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

test('classifyTestResultForR9Purge is fail-closed for unclassified 6-char sessionCodes and distinguishes retired vs surviving', () => {
  const knownSessions = new Set(['LIVE01']);

  assert.equal(classifyTestResultForR9Purge('r1', { isGuest: true }, knownSessions).classification, 'retired');
  assert.equal(classifyTestResultForR9Purge('r2', { testType: 'quiz' }, knownSessions).classification, 'retired');
  assert.equal(classifyTestResultForR9Purge('r3', { context: { type: 'class_session' } }, knownSessions).classification, 'retired');
  assert.equal(classifyTestResultForR9Purge('r4', { visibility: { contextType: 'class_session', sourceType: 'session' } }, knownSessions).classification, 'retired');
  assert.equal(classifyTestResultForR9Purge('r5', { sessionCode: 'LIVE01', testSkill: 'Listening' }, knownSessions).classification, 'retired');

  // Unclassified 6-char uppercase sessionCode NOT in game_sessions MUST be ambiguous (NEVER auto-retired!)
  const ambiguous6 = classifyTestResultForR9Purge('a1', { sessionCode: 'ABC123', testSkill: 'Listening' }, knownSessions);
  assert.equal(ambiguous6.classification, 'ambiguous');
  assert.equal(ambiguous6.retired, false);

  // Unclassified record without context MUST be ambiguous
  assert.equal(classifyTestResultForR9Purge('a2', { testSkill: 'Reading' }, knownSessions).classification, 'ambiguous');

  // Surviving records MUST be surviving
  assert.equal(classifyTestResultForR9Purge('s1', {
    sessionCode: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    context: { type: 'solo_practice' },
    visibility: { contextType: 'solo_practice' },
  }, knownSessions).classification, 'surviving');
  assert.equal(classifyTestResultForR9Purge('s2', {
    sessionCode: 'homework_practice_sub1',
    context: { type: 'homework', assignment: { homeworkId: 'hw-1' } },
  }, knownSessions).classification, 'surviving');
  assert.equal(classifyTestResultForR9Purge('s3', {
    courseId: 'course-1',
    context: { type: 'course_material' },
  }, knownSessions).classification, 'surviving');
  assert.equal(classifyTestResultForR9Purge('s4', {
    sessionCode: 'reading-v2',
    deliveryEngine: 'reading-v2',
  }, knownSessions).classification, 'surviving');
  assert.equal(classifyTestResultForR9Purge('s5', {
    testType: 'practice',
    testSkill: 'writing',
    studentId: 'stu-1',
    testId: 'test-1',
  }, knownSessions).classification, 'surviving');

  // Explicit operator adjudication resolves ONLY otherwise-ambiguous rows (never overrides surviving/retired)
  const adjudicatedRetire = classifyTestResultForR9Purge(
    'a1',
    { sessionCode: 'FQYU0D', testType: 'THCS-THPT' },
    knownSessions,
    { retireSessionCodes: ['FQYU0D'] },
  );
  assert.equal(adjudicatedRetire.classification, 'retired');
  assert.equal(adjudicatedRetire.reason, 'operator-retired-session-code');

  const adjudicatedPreserve = classifyTestResultForR9Purge(
    'stub-1',
    { formativeFeedback: { summary: 'old' } },
    knownSessions,
    { preserveResultIds: ['stub-1'] },
  );
  assert.equal(adjudicatedPreserve.classification, 'surviving');
  assert.equal(adjudicatedPreserve.reason, 'operator-preserved-result-id');

  // Explicit retireSessionCodes MUST NOT override surviving markers
  assert.equal(classifyTestResultForR9Purge(
    's-hw',
    { sessionCode: 'FQYU0D', homeworkId: 'hw-1' },
    knownSessions,
    { retireSessionCodes: ['FQYU0D'] },
  ).classification, 'surviving');
});

test('classifyGenericResultEntry blocks unclassified or surviving generic results records', () => {
  const knownSessions = new Set(['LIVE01']);
  assert.equal(classifyGenericResultEntry('g1', { quizId: 'quiz-1' }, knownSessions).classification, 'retired');
  assert.equal(classifyGenericResultEntry('g2', { sessionId: 'LIVE01' }, knownSessions).classification, 'retired');
  assert.equal(classifyGenericResultEntry('g3', { homeworkId: 'hw-1' }, knownSessions).classification, 'surviving');
  assert.equal(classifyGenericResultEntry('g4', { userId: 'u1', score: 9 }, knownSessions).classification, 'ambiguous');
});

test('planIndexDeletions separates retiredTarget, survivingTarget, orphanRetired, and orphanAmbiguous rows', () => {
  const plan = planIndexDeletions({
    test_results_by_session: {
      LIVE01: { 'retired-live-1': { percentage: 80 }, 'orphan-live-row': { percentage: 70 } },
      'f47ac10b-58cc-4372-a567-0e02b2c3d479': { 'solo-uuid-1': { percentage: 90 } },
      QAINTV2: { 'orphan-qa-row': { percentage: 100 } },
    },
    test_results_by_student: {
      'student-1': { 'retired-live-1': {}, 'solo-uuid-1': {}, 'orphan-unclassified': {} },
    },
    test_results_by_class: {
      'class-1': { 'student-1': { 'retired-live-1': {}, 'course-1': {} } },
    },
  }, {
    retiredResultIds: new Set(['retired-live-1']),
    survivingResultIds: new Set(['solo-uuid-1', 'course-1']),
    existingGameSessionCodes: new Set(['LIVE01']),
  });

  assert.deepEqual(plan.paths.sort(), [
    'test_results_by_class/class-1/student-1/retired-live-1',
    'test_results_by_session/LIVE01/orphan-live-row',
    'test_results_by_session/LIVE01/retired-live-1',
    'test_results_by_student/student-1/retired-live-1',
  ]);
  assert.deepEqual(plan.orphanRetiredPaths, ['test_results_by_session/LIVE01/orphan-live-row']);
  assert.deepEqual(plan.orphanAmbiguousPaths.sort(), [
    'test_results_by_session/QAINTV2/orphan-qa-row',
    'test_results_by_student/student-1/orphan-unclassified',
  ]);
});

function createMockHarness(rtdbStore, firestoreStore) {
  let writeCount = 0;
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
    if (method !== 'GET') writeCount += 1;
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

  return { mockFetch, getWriteCount: () => writeCount };
}

test('runR9Purge aborts with 0 writes when ambiguous test_results or unclassified generic results exist', async () => {
  const rtdbStore = {
    game_sessions: { LIVE01: { status: 'waiting' } },
    results: { unknown1: { userId: 'u1', score: 9 } },
    test_results: {
      'ambig-r1': { sessionCode: 'UNKNWN', testSkill: 'Listening' },
    },
  };
  const firestoreStore = { sessions: [], game_sessions: [], results: [], writing_submissions: [] };
  const { mockFetch, getWriteCount } = createMockHarness(rtdbStore, firestoreStore);

  await assert.rejects(
    () => runR9Purge(
      { project: 'luyentap-pdf-qa-20261021', dryRun: false, apply: true, confirmProductionPurge: false },
      { fetchImpl: mockFetch, getAccessToken: async () => 'fake-token' },
    ),
    /fail-closed, 0 writes performed/,
  );
  assert.equal(getWriteCount(), 0);
  assert.ok(rtdbStore.game_sessions.LIVE01);
  assert.ok(rtdbStore.results.unknown1);
  assert.ok(rtdbStore.test_results['ambig-r1']);
});

test('runR9Purge honors explicit operator adjudication flags end-to-end while keeping readback verified', async () => {
  const rtdbStore = {
    test_results: {
      'legacy-thcs-1': { sessionCode: 'FQYU0D', testType: 'THCS-THPT', studentId: 's1', testId: 't1' },
      'practice-writing-1': { testType: 'practice', testSkill: 'writing', studentId: 's1', testId: 't2' },
      'dangling-stub-1': { formativeFeedback: { summary: 'orphan' } },
    },
    test_results_by_session: {
      FQYU0D: { 'legacy-thcs-1': { ok: true } },
    },
    test_results_by_student: {
      s1: { 'legacy-thcs-1': { ok: true }, 'practice-writing-1': { ok: true } },
    },
  };
  const firestoreStore = { sessions: [], game_sessions: [], results: [], writing_submissions: [] };
  const { mockFetch, getWriteCount } = createMockHarness(rtdbStore, firestoreStore);

  // Without flags, still aborts fail-closed with 0 writes
  await assert.rejects(
    () => runR9Purge(
      { project: 'luyentap-pdf-qa-20261021', dryRun: false, apply: true, confirmProductionPurge: false },
      { fetchImpl: mockFetch, getAccessToken: async () => 'fake-token' },
    ),
    /fail-closed, 0 writes performed/,
  );
  assert.equal(getWriteCount(), 0);

  // With explicit operator adjudication, retires FQYU0D and preserves writing practice + stub
  const applied = await runR9Purge(
    {
      project: 'luyentap-pdf-qa-20261021',
      dryRun: false,
      apply: true,
      confirmProductionPurge: false,
      retireSessionCodes: ['FQYU0D'],
      preserveResultIds: ['dangling-stub-1'],
    },
    { fetchImpl: mockFetch, getAccessToken: async () => 'fake-token' },
  );
  assert.equal(applied.status, 'PURGED_AND_VERIFIED');
  assert.deepEqual(Object.keys(rtdbStore.test_results).sort(), ['dangling-stub-1', 'practice-writing-1']);
  assert.deepEqual(Object.keys(rtdbStore.test_results_by_student.s1), ['practice-writing-1']);
  assert.equal(rtdbStore.test_results_by_session.FQYU0D['legacy-thcs-1'], undefined);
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

  const { mockFetch } = createMockHarness(rtdbStore, firestoreStore);

  const dry = await runR9Purge(
    { project: 'luyentap-pdf-qa-20261021', dryRun: true, apply: false, confirmProductionPurge: false },
    { fetchImpl: mockFetch, getAccessToken: async () => 'fake-token' },
  );
  assert.equal(dry.status, 'DRY_RUN');
  assert.equal(dry.writes.rtdb, 0);
  assert.equal(dry.writes.firestore, 0);
  assert.equal(dry.before.rtdb.retiredResultCount, 1);
  assert.equal(dry.before.rtdb.survivingResultCount, 1);
  assert.equal(dry.before.rtdb.ambiguousResultCount, 0);
  assert.equal(dry.before.firestore.retiredWritingCount, 1);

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
