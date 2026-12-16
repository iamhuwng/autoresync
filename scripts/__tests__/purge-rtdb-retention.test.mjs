import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertPurgeSafety,
  main,
  parsePurgeArgs,
  PRODUCTION_FIREBASE_PROJECT,
  PROJECT_DATABASE_URLS,
  resolveGoogleAccessToken,
  runRtdbRetentionPurge,
  SPARE_FIREBASE_PROJECT,
} from '../purge-rtdb-retention.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function getNode(tree, segments) {
  let cursor = tree;
  for (const segment of segments) {
    if (cursor === null || cursor === undefined || typeof cursor !== 'object') {
      return null;
    }
    if (!Object.prototype.hasOwnProperty.call(cursor, segment)) {
      return null;
    }
    cursor = cursor[segment];
  }
  return cursor === undefined ? null : cursor;
}

function deleteNode(tree, segments) {
  if (segments.length === 0) {
    for (const key of Object.keys(tree)) delete tree[key];
    return;
  }
  const parents = [];
  let cursor = tree;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const segment = segments[i];
    if (!cursor || typeof cursor !== 'object' || !Object.prototype.hasOwnProperty.call(cursor, segment)) {
      return;
    }
    parents.push([cursor, segment]);
    cursor = cursor[segment];
  }
  if (!cursor || typeof cursor !== 'object') return;
  delete cursor[segments[segments.length - 1]];
  // Prune empty objects upward like Firebase RTDB.
  for (let i = parents.length - 1; i >= 0; i -= 1) {
    const [parent, key] = parents[i];
    const child = parent[key];
    if (child && typeof child === 'object' && !Array.isArray(child) && Object.keys(child).length === 0) {
      delete parent[key];
    } else {
      break;
    }
  }
}

function setNode(tree, segments, value) {
  if (value === null) {
    deleteNode(tree, segments);
    return;
  }
  let cursor = tree;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const segment = segments[i];
    if (!cursor[segment] || typeof cursor[segment] !== 'object') {
      cursor[segment] = {};
    }
    cursor = cursor[segment];
  }
  cursor[segments[segments.length - 1]] = structuredClone(value);
}

function parseJsonParam(raw) {
  return raw === null ? undefined : JSON.parse(raw);
}

function createMockRtdb(initialData, expectedOrigin = PROJECT_DATABASE_URLS[PRODUCTION_FIREBASE_PROJECT]) {
  const state = structuredClone(initialData);
  const requests = [];

  const fetchImpl = async (urlString, init = {}) => {
    const url = new URL(urlString);
    assert.equal(url.origin, expectedOrigin, `unexpected origin ${url.origin}`);
    assert.equal(init.redirect, 'error', 'expected redirect: error on RTDB request');
    assert.match(init.headers?.Authorization ?? '', /^Bearer \S+$/u, 'expected Bearer token header');
    assert.equal(url.searchParams.has('access_token'), false, 'access_token must never appear in query string');

    const method = (init.method || 'GET').toUpperCase();
    const rawBody = init.body ? JSON.parse(init.body) : undefined;
    requests.push({
      method,
      url: urlString,
      pathname: url.pathname,
      search: url.search,
      body: rawBody,
    });

    assert.ok(url.pathname.endsWith('.json'), `RTDB REST path must end with .json: ${url.pathname}`);
    const cleanPath = url.pathname.slice(1, -'.json'.length);
    const baseSegments = cleanPath ? cleanPath.split('/').map(decodeURIComponent) : [];

    if (method === 'GET') {
      const node = getNode(state, baseSegments);
      if (node === null) {
        return new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.searchParams.get('shallow') === 'true') {
        if (typeof node !== 'object' || Array.isArray(node)) {
          return new Response(JSON.stringify(node), { status: 200 });
        }
        const shallow = Object.fromEntries(Object.keys(node).map(key => [key, true]));
        return new Response(JSON.stringify(shallow), { status: 200 });
      }

      const orderBy = parseJsonParam(url.searchParams.get('orderBy'));
      const startAt = parseJsonParam(url.searchParams.get('startAt'));
      const endAt = parseJsonParam(url.searchParams.get('endAt'));
      const equalTo = parseJsonParam(url.searchParams.get('equalTo'));
      const limitToFirstRaw = url.searchParams.get('limitToFirst');
      const limitToFirst = limitToFirstRaw !== null ? Number(limitToFirstRaw) : null;

      if (orderBy !== undefined && typeof node === 'object' && !Array.isArray(node)) {
        let entries = Object.entries(node);
        if (orderBy === '$key') {
          entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
          if (startAt !== undefined) entries = entries.filter(([key]) => key >= startAt);
          if (endAt !== undefined) entries = entries.filter(([key]) => key <= endAt);
          if (equalTo !== undefined) entries = entries.filter(([key]) => key === equalTo);
        } else {
          const valOf = ([, item]) => (item && typeof item === 'object' ? item[orderBy] : undefined);
          const rankType = v => (v === null || v === undefined ? 0 : typeof v === 'boolean' ? 1 : typeof v === 'number' ? 2 : 3);
          const compareVals = (a, b) => {
            const ra = rankType(a);
            const rb = rankType(b);
            if (ra !== rb) return ra - rb;
            if (a === b) return 0;
            return a < b ? -1 : 1;
          };
          entries.sort((left, right) => {
            const cmp = compareVals(valOf(left), valOf(right));
            if (cmp !== 0) return cmp;
            return left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0;
          });
          if (startAt !== undefined) entries = entries.filter(entry => compareVals(valOf(entry), startAt) >= 0);
          if (endAt !== undefined) entries = entries.filter(entry => compareVals(valOf(entry), endAt) <= 0);
          if (equalTo !== undefined) entries = entries.filter(entry => valOf(entry) === equalTo);
        }
        if (limitToFirst !== null) {
          entries = entries.slice(0, limitToFirst);
        }
        return new Response(JSON.stringify(Object.fromEntries(entries)), { status: 200 });
      }

      return new Response(JSON.stringify(node), { status: 200 });
    }

    if (method === 'DELETE') {
      deleteNode(state, baseSegments);
      return new Response('null', { status: 200 });
    }

    if (method === 'PATCH') {
      assert.equal(typeof rawBody, 'object');
      for (const [relPath, value] of Object.entries(rawBody)) {
        const relSegments = relPath.split('/').filter(Boolean);
        setNode(state, [...baseSegments, ...relSegments], value);
      }
      return new Response(JSON.stringify(rawBody), { status: 200 });
    }

    throw new Error(`Unsupported mock HTTP method: ${method}`);
  };

  return {
    state,
    requests,
    fetchImpl,
    writeRequests: () => requests.filter(req => req.method !== 'GET'),
  };
}

test('parsePurgeArgs maps exact verified RTDB URLs and validates flags', () => {
  const prod = parsePurgeArgs([
    '--project',
    PRODUCTION_FIREBASE_PROJECT,
    '--dry-run',
    '--scrub-audit-emails',
    '--synthetic-uid',
    'synth-uid-1',
    '--now',
    '2026-12-16T04:00:00.000Z',
    '--errors-retention-days',
    '45',
    '--audit-retention-days',
    '180',
    '--synthetic-max-age-minutes',
    '90',
    '--json',
  ]);
  assert.equal(prod.project, 'temp-a1437');
  assert.equal(prod.databaseUrl, 'https://temp-a1437-default-rtdb.firebaseio.com');
  assert.equal(prod.dryRun, true);
  assert.equal(prod.scrubAuditEmails, true);
  assert.equal(prod.syntheticUid, 'synth-uid-1');
  assert.equal(prod.errorsRetentionDays, 45);
  assert.equal(prod.auditRetentionDays, 180);
  assert.equal(prod.syntheticMaxAgeMinutes, 90);
  assert.equal(prod.json, true);

  const spare = parsePurgeArgs(['--project', SPARE_FIREBASE_PROJECT]);
  assert.equal(spare.databaseUrl, 'https://luyentap-pdf-qa-20261021-default-rtdb.asia-southeast1.firebasedatabase.app');
  assert.equal(spare.dryRun, false);
  assert.equal(spare.scrubAuditEmails, false);

  assert.throws(() => parsePurgeArgs([]), /--project is required/u);
  assert.throws(() => parsePurgeArgs(['--project', 'unknown-project']), /Unsupported --project/u);
  assert.throws(() => parsePurgeArgs(['--project', 'temp-a1437', '--now', 'not-a-date']), /Invalid --now/u);
  assert.throws(() => parsePurgeArgs(['--project', 'temp-a1437', '--errors-retention-days', '0']), /positive integer/u);
  assert.throws(() => parsePurgeArgs(['--project', 'temp-a1437', '--synthetic-uid', 'bad/uid']), /Invalid --synthetic-uid/u);
  assert.throws(() => parsePurgeArgs(['--project', 'temp-a1437', '--bogus']), /Unknown argument/u);
});

test('production live purge fails closed without --confirm-production-purge and performs zero network calls', async () => {
  const mock = createMockRtdb({});
  let tokenRequested = false;

  await assert.rejects(
    () => runRtdbRetentionPurge(
      { project: PRODUCTION_FIREBASE_PROJECT, dryRun: false, snapshotCounts: false },
      {
        fetchImpl: mock.fetchImpl,
        getAccessToken: () => {
          tokenRequested = true;
          return 'test-token';
        },
      },
    ),
    /--confirm-production-purge/u,
  );
  assert.equal(tokenRequested, false);
  assert.equal(mock.requests.length, 0);

  // Read-only modes (--dry-run and --snapshot-counts) and spare live mode are permitted without --confirm-production-purge.
  assert.equal(
    assertPurgeSafety({ project: PRODUCTION_FIREBASE_PROJECT, dryRun: true, confirmProductionPurge: false }),
    'https://temp-a1437-default-rtdb.firebaseio.com',
  );
  assert.equal(
    assertPurgeSafety({ project: PRODUCTION_FIREBASE_PROJECT, snapshotCounts: true, confirmProductionPurge: false }),
    'https://temp-a1437-default-rtdb.firebaseio.com',
  );
  assert.equal(
    assertPurgeSafety({ project: SPARE_FIREBASE_PROJECT, dryRun: false, confirmProductionPurge: false }),
    'https://luyentap-pdf-qa-20261021-default-rtdb.asia-southeast1.firebasedatabase.app',
  );
});

test('resolveGoogleAccessToken supports OIDC env token, fails closed in CI without it, and falls back to gcloud locally', () => {
  assert.equal(
    resolveGoogleAccessToken({
      env: { GOOGLE_OAUTH_ACCESS_TOKEN: '  ci-oidc-token  ', GITHUB_ACTIONS: 'true' },
      exec: () => { throw new Error('should not invoke gcloud when env token is set'); },
    }),
    'ci-oidc-token',
  );

  assert.throws(
    () => resolveGoogleAccessToken({
      env: { GITHUB_ACTIONS: 'true' },
      exec: () => { throw new Error('should not invoke gcloud in GitHub Actions'); },
    }),
    /GOOGLE_OAUTH_ACCESS_TOKEN is required/u,
  );

  const calls = [];
  const localToken = resolveGoogleAccessToken({
    env: {},
    platform: 'linux',
    exec: (cmd, args) => {
      calls.push([cmd, args]);
      return 'local-gcloud-token\n';
    },
  });
  assert.equal(localToken, 'local-gcloud-token');
  assert.deepEqual(calls, [['gcloud', ['auth', 'print-access-token']]]);
});

test('--dry-run and --snapshot-counts perform zero writes, return exact counts, and emit zero PII strings', async () => {
  const nowIso = '2026-12-16T04:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  const piiEmail1 = 'secret.student.one@example.edu';
  const piiEmail2 = 'top.level.leak@example.edu';
  const piiName = 'Nguyen Van Confidential';

  const fixture = {
    reports: {
      events: {
        '2026-10-01': { evt1: { action: 'click', studentName: piiName } },
        '2026-10-02': { evt2: { action: 'view' } },
      },
      errors: {
        '2026-11-10': { e1: { message: 'old error' } },
        '2026-11-15': { e2: { message: 'old error 2' } },
        '2026-11-16': { e3: { message: 'boundary kept' } },
        '2026-12-15': { e4: { message: 'recent error' } },
        metadata_note: { note: 'non-date key ignored' },
      },
    },
    audit_logs: {
      a1: {
        action: 'user_login',
        timestamp: '2025-11-01T00:00:00.000Z',
        details: { email: piiEmail1, activeRole: 'student', studentName: piiName },
      },
      a2: {
        action: 'user_login',
        timestamp: '2026-06-01T00:00:00.000Z',
        email: piiEmail2,
        details: { activeRole: 'teacher' },
      },
      a3: {
        action: 'user_login',
        timestamp: '2026-10-01T00:00:00.000Z',
        details: { email: piiEmail1, activeRole: 'student' },
      },
      a4: {
        action: 'user_login',
        timestamp: '2026-12-01T00:00:00.000Z',
        details: { activeRole: 'student' },
      },
    },
    test_results_by_student: {
      'synth-1': {
        'res-old': { resultId: 'res-old', sessionCode: 'reading-v2', submittedAt: nowMs - 90 * 60 * 1000 },
        'res-fresh': { resultId: 'res-fresh', sessionCode: 'reading-v2', submittedAt: nowMs - 10 * 60 * 1000 },
      },
    },
    test_results: {
      'res-old': {
        resultId: 'res-old',
        studentId: 'synth-1',
        studentName: piiName,
        sessionCode: 'reading-v2',
        submittedAt: nowMs - 90 * 60 * 1000,
        visibility: { contextType: 'solo_practice', ownershipResolved: true },
      },
    },
    reading_v2: {
      attempts: {
        'att-old': {
          attemptId: 'att-old',
          studentId: 'synth-1',
          sessionCode: null,
          context: { mode: 'solo-practice' },
          submittedAt: nowMs - 120 * 60 * 1000,
        },
        'att-fresh': {
          attemptId: 'att-fresh',
          studentId: 'synth-1',
          sessionCode: null,
          context: { mode: 'solo-practice' },
          submittedAt: nowMs - 5 * 60 * 1000,
        },
      },
    },
  };

  const snapMock = createMockRtdb(fixture);
  const snapLines = [];
  const snapResult = await main(
    ['--project', PRODUCTION_FIREBASE_PROJECT, '--snapshot-counts', '--synthetic-uid', 'synth-1', '--now', nowIso],
    {
      fetchImpl: snapMock.fetchImpl,
      getAccessToken: () => 'tok-snap',
      log: line => snapLines.push(line),
    },
  );
  assert.equal(snapMock.writeRequests().length, 0);
  assert.equal(snapResult.writesPerformed, 0);
  assert.equal(snapResult.counts.reportsEvents.topLevelKeys, 2);
  assert.equal(snapResult.counts.reportsErrors.totalDateBuckets, 4);
  assert.equal(snapResult.counts.reportsErrors.expiredDateBuckets, 2);
  assert.equal(snapResult.counts.reportsErrors.retainedDateBuckets, 2);
  assert.equal(snapResult.counts.reportsErrors.ignoredNonDateKeys, 1);
  assert.equal(snapResult.counts.auditLogs.totalEntries, 4);
  assert.equal(snapResult.counts.auditLogs.expiredEntries, 1);
  assert.equal(snapResult.counts.auditLogs.entriesWithDetailsEmail, 2);
  assert.equal(snapResult.counts.auditLogs.entriesWithTopLevelEmail, 1);
  assert.equal(snapResult.counts.auditLogs.entriesWithAnyEmail, 3);
  assert.equal(snapResult.counts.syntheticProbe.studentResultKeys, 2);
  assert.equal(snapResult.counts.syntheticProbe.staleResultKeys, 1);
  assert.equal(snapResult.counts.syntheticProbe.attemptRows, 2);
  assert.equal(snapResult.counts.syntheticProbe.staleSoloAttemptRows, 1);

  const snapOutput = snapLines.join('\n');
  for (const sensitive of [piiEmail1, piiEmail2, piiName, 'synth-1']) {
    assert.equal(snapOutput.includes(sensitive), false, `snapshot output leaked sensitive string: ${sensitive}`);
  }

  const dryMock = createMockRtdb(fixture);
  const dryLines = [];
  const dryResult = await main(
    [
      '--project',
      PRODUCTION_FIREBASE_PROJECT,
      '--dry-run',
      '--scrub-audit-emails',
      '--synthetic-uid',
      'synth-1',
      '--now',
      nowIso,
      '--json',
    ],
    {
      fetchImpl: dryMock.fetchImpl,
      getAccessToken: () => 'tok-dry',
      log: line => dryLines.push(line),
    },
  );
  assert.equal(dryMock.writeRequests().length, 0);
  assert.equal(dryResult.status, 'DRY_RUN');
  assert.equal(dryResult.writesPerformed, 0);
  assert.equal(dryResult.steps.reportsEvents.plannedKeyCount, 2);
  assert.equal(dryResult.steps.reportsEvents.deleted, false);
  assert.deepEqual(dryResult.steps.reportsErrors.expiredDateBuckets, ['2026-11-10', '2026-11-15']);
  assert.equal(dryResult.steps.reportsErrors.deletedDateBucketCount, 0);
  assert.equal(dryResult.steps.auditLogsRetention.matchedExpiredCount, 1);
  assert.equal(dryResult.steps.auditLogsRetention.deletedCount, 0);
  assert.equal(dryResult.steps.auditLogsEmailScrub.entriesWithEmail, 3);
  assert.equal(dryResult.steps.auditLogsEmailScrub.scrubbedFields, 0);
  assert.equal(dryResult.steps.syntheticProbeCleanup.staleResultCount, 1);
  assert.equal(dryResult.steps.syntheticProbeCleanup.staleAttemptCount, 1);
  assert.equal(dryResult.steps.syntheticProbeCleanup.plannedNullPathCount, 7);
  assert.equal(dryResult.steps.syntheticProbeCleanup.nulledPathCount, 0);

  const dryOutput = dryLines.join('\n');
  for (const sensitive of [piiEmail1, piiEmail2, piiName]) {
    assert.equal(dryOutput.includes(sensitive), false, `dry-run output leaked sensitive string: ${sensitive}`);
  }
});

test('live purge executes steps (a)-(e) accurately, preserves recent/non-PII data, and leaves unrelated paths intact', async () => {
  const nowIso = '2026-12-16T04:00:00.000Z';
  const nowMs = Date.parse(nowIso);

  const mock = createMockRtdb({
    reports: {
      events: {
        '2026-09-01': { e1: { action: 'legacy' } },
      },
      errors: {
        '2026-11-01': { err1: { message: 'expired 1' } },
        '2026-11-15': { err2: { message: 'expired 2' } },
        '2026-11-16': { err3: { message: 'exact cutoff retained' } },
        '2026-12-16': { err4: { message: 'today retained' } },
        non_date_marker: true,
      },
    },
    audit_logs: {
      old1: { action: 'login', timestamp: '2025-01-10T00:00:00.000Z', details: { email: 'old1@example.test', activeRole: 'student' } },
      old2: { action: 'login', timestamp: '2025-06-10T00:00:00.000Z', details: { activeRole: 'student' } },
      old3: { action: 'login', timestamp: '2025-12-15T23:59:59.000Z', details: { activeRole: 'teacher' } },
      boundary: { action: 'login', timestamp: '2025-12-16T04:00:00.000Z', details: { email: 'boundary@example.test', activeRole: 'teacher', reasonCode: 'ok' } },
      keepEmail: { action: 'login', timestamp: '2026-08-01T00:00:00.000Z', email: 'top@example.test', details: { email: 'nested@example.test', activeRole: 'student', keepField: 42 } },
      keepClean: { action: 'login', timestamp: '2026-11-01T00:00:00.000Z', details: { activeRole: 'admin' } },
    },
    test_results: {
      'r-stale': {
        resultId: 'r-stale',
        studentId: 'probe-uid',
        teacherId: 'author-teacher-1',
        sessionCode: 'reading-v2',
        submittedAt: nowMs - 75 * 60 * 1000,
        visibility: { contextType: 'solo_practice', ownershipResolved: true },
        context: { type: 'solo_practice' },
      },
      'r-fresh': {
        resultId: 'r-fresh',
        studentId: 'probe-uid',
        sessionCode: 'reading-v2',
        submittedAt: nowMs - 15 * 60 * 1000,
        visibility: { contextType: 'solo_practice', ownershipResolved: true },
      },
      'r-real-student': {
        resultId: 'r-real-student',
        studentId: 'real-student-1',
        sessionCode: 'CLASS42',
        submittedAt: nowMs - 500 * 60 * 1000,
        visibility: { contextType: 'class_session', ownershipResolved: true, visibilityOwnerTeacherId: 't-1' },
      },
    },
    reading_v2: {
      results: {
        'r-stale': { resultId: 'r-stale', studentId: 'probe-uid', ownerId: 'author-teacher-1' },
        'r-fresh': { resultId: 'r-fresh', studentId: 'probe-uid', ownerId: 'author-teacher-1' },
      },
      review_indexes: {
        'r-stale': { ownerId: 'author-teacher-1' },
        'r-fresh': { ownerId: 'author-teacher-1' },
      },
      attempts: {
        'att-stale': {
          attemptId: 'att-stale',
          studentId: 'probe-uid',
          sessionCode: null,
          context: { mode: 'solo-practice' },
          updatedAt: nowMs - 90 * 60 * 1000,
        },
        'att-fresh': {
          attemptId: 'att-fresh',
          studentId: 'probe-uid',
          sessionCode: null,
          context: { mode: 'solo-practice' },
          createdAt: nowMs - 10 * 60 * 1000,
        },
        'att-other-student': {
          attemptId: 'att-other-student',
          studentId: 'real-student-1',
          sessionCode: 'CLASS42',
          context: { mode: 'live-session' },
          createdAt: nowMs - 500 * 60 * 1000,
        },
      },
    },
    test_results_by_session: {
      'reading-v2': {
        'r-stale': { resultId: 'r-stale', studentId: 'probe-uid', submittedAt: nowMs - 75 * 60 * 1000 },
        'r-fresh': { resultId: 'r-fresh', studentId: 'probe-uid', submittedAt: nowMs - 15 * 60 * 1000 },
      },
      CLASS42: {
        'r-real-student': { resultId: 'r-real-student', studentId: 'real-student-1' },
      },
    },
    test_results_by_student: {
      'probe-uid': {
        'r-stale': { resultId: 'r-stale', sessionCode: 'reading-v2', submittedAt: nowMs - 75 * 60 * 1000 },
        'r-fresh': { resultId: 'r-fresh', sessionCode: 'reading-v2', submittedAt: nowMs - 15 * 60 * 1000 },
      },
      'real-student-1': {
        'r-real-student': { resultId: 'r-real-student', sessionCode: 'CLASS42', submittedAt: nowMs - 500 * 60 * 1000 },
      },
    },
    test_results_solo_practice_by_student: {
      'probe-uid': {
        'r-stale': { resultId: 'r-stale', sessionCode: 'reading-v2', submittedAt: nowMs - 75 * 60 * 1000 },
        'r-fresh': { resultId: 'r-fresh', sessionCode: 'reading-v2', submittedAt: nowMs - 15 * 60 * 1000 },
      },
    },
    game_sessions: { CLASS42: { status: 'ended' } },
    teacher_result_keys: { 't-1': { 'r-real-student': true } },
    test_results_by_course: { 'course-1': { 'real-student-1': { 'r-real-student': { resultId: 'r-real-student' } } } },
    test_results_by_class: { 'class-1': { 'real-student-1': { 'r-real-student': { resultId: 'r-real-student' } } } },
  });

  const result = await runRtdbRetentionPurge(
    {
      project: PRODUCTION_FIREBASE_PROJECT,
      confirmProductionPurge: true,
      scrubAuditEmails: true,
      syntheticUid: 'probe-uid',
      now: nowIso,
    },
    {
      fetchImpl: mock.fetchImpl,
      getAccessToken: () => 'tok-live',
      auditBatchSize: 2, // exercises multi-batch audit retention deletion
      auditScanPageSize: 2, // exercises multi-page $key email scrub
    },
  );

  assert.equal(result.status, 'PURGED');
  // (a) /reports/events deleted via DELETE
  assert.equal(result.steps.reportsEvents.deleted, true);
  assert.equal(mock.state.reports.events, undefined);
  assert.ok(mock.requests.some(req => req.method === 'DELETE' && req.pathname === '/reports/events.json'));

  // (b) /reports/errors/$date > 30d deleted in single PATCH; recent & non-date preserved
  assert.deepEqual(result.steps.reportsErrors.expiredDateBuckets, ['2026-11-01', '2026-11-15']);
  assert.equal(result.steps.reportsErrors.deletedDateBucketCount, 2);
  assert.deepEqual(Object.keys(mock.state.reports.errors).sort(), ['2026-11-16', '2026-12-16', 'non_date_marker']);
  const errorPatches = mock.requests.filter(req => req.method === 'PATCH' && req.pathname === '/reports/errors.json');
  assert.equal(errorPatches.length, 1);
  assert.deepEqual(errorPatches[0].body, { '2026-11-01': null, '2026-11-15': null });

  // (c) /audit_logs > 365d deleted in bounded batches (3 expired entries / batchSize 2 => 2 batches)
  assert.equal(result.steps.auditLogsRetention.deletedCount, 3);
  assert.equal(result.steps.auditLogsRetention.batchesExecuted, 2);
  assert.deepEqual(Object.keys(mock.state.audit_logs).sort(), ['boundary', 'keepClean', 'keepEmail']);

  // (d) Historical email scrub nulled details/email and top-level email while preserving sibling fields
  assert.equal(result.steps.auditLogsEmailScrub.enabled, true);
  assert.equal(result.steps.auditLogsEmailScrub.entriesWithEmail, 2);
  assert.equal(result.steps.auditLogsEmailScrub.detailsEmailFields, 2);
  assert.equal(result.steps.auditLogsEmailScrub.topLevelEmailFields, 1);
  assert.equal(result.steps.auditLogsEmailScrub.scrubbedFields, 3);
  assert.equal(Object.prototype.hasOwnProperty.call(mock.state.audit_logs.boundary.details, 'email'), false);
  assert.equal(mock.state.audit_logs.boundary.details.activeRole, 'teacher');
  assert.equal(mock.state.audit_logs.boundary.details.reasonCode, 'ok');
  assert.equal(Object.prototype.hasOwnProperty.call(mock.state.audit_logs.keepEmail, 'email'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(mock.state.audit_logs.keepEmail.details, 'email'), false);
  assert.equal(mock.state.audit_logs.keepEmail.details.activeRole, 'student');
  assert.equal(mock.state.audit_logs.keepEmail.details.keepField, 42);

  // (e) Atomic root PATCH nulled all 6 result-keyed paths + stale attempt, preserving fresh & real-student data
  assert.equal(result.steps.syntheticProbeCleanup.staleResultCount, 1);
  assert.equal(result.steps.syntheticProbeCleanup.staleAttemptCount, 1);
  assert.equal(result.steps.syntheticProbeCleanup.nulledPathCount, 7);
  const rootPatches = mock.requests.filter(req => req.method === 'PATCH' && req.pathname === '/.json');
  assert.equal(rootPatches.length, 1);
  assert.deepEqual(rootPatches[0].body, {
    'test_results/r-stale': null,
    'reading_v2/results/r-stale': null,
    'reading_v2/review_indexes/r-stale': null,
    'test_results_by_session/reading-v2/r-stale': null,
    'test_results_by_student/probe-uid/r-stale': null,
    'test_results_solo_practice_by_student/probe-uid/r-stale': null,
    'reading_v2/attempts/att-stale': null,
  });

  // Fresh synthetic rows & real student/teacher/course/class/session data untouched
  assert.ok(mock.state.test_results['r-fresh']);
  assert.ok(mock.state.test_results['r-real-student']);
  assert.ok(mock.state.reading_v2.attempts['att-fresh']);
  assert.ok(mock.state.reading_v2.attempts['att-other-student']);
  assert.deepEqual(mock.state.game_sessions, { CLASS42: { status: 'ended' } });
  assert.deepEqual(mock.state.teacher_result_keys, { 't-1': { 'r-real-student': true } });
  assert.ok(mock.state.test_results_by_course['course-1']['real-student-1']['r-real-student']);
  assert.ok(mock.state.test_results_by_class['class-1']['real-student-1']['r-real-student']);

  // Zero PII leaked in returned result
  const serialized = JSON.stringify(result);
  for (const email of ['old1@example.test', 'boundary@example.test', 'top@example.test', 'nested@example.test']) {
    assert.equal(serialized.includes(email), false);
  }
});

test('step (d) audit email scrub stays disabled by default when --scrub-audit-emails is not passed', async () => {
  const mock = createMockRtdb({
    audit_logs: {
      recent: {
        action: 'login',
        timestamp: '2026-12-01T00:00:00.000Z',
        details: { email: 'untouched@example.test', activeRole: 'student' },
      },
    },
  });

  const result = await runRtdbRetentionPurge(
    {
      project: SPARE_FIREBASE_PROJECT,
      now: '2026-12-16T04:00:00.000Z',
    },
    {
      fetchImpl: createMockRtdb(mock.state, PROJECT_DATABASE_URLS[SPARE_FIREBASE_PROJECT]).fetchImpl,
      getAccessToken: () => 'tok-spare',
    },
  );
  assert.equal(result.steps.auditLogsEmailScrub.enabled, false);
  assert.equal(result.steps.auditLogsEmailScrub.scrubbedFields, 0);
  assert.equal(result.writesPerformed, 0);
});

test('step (c) respects bounded maxBatches cap for weekly cron predictability', async () => {
  const auditLogs = {};
  for (let i = 1; i <= 5; i += 1) {
    auditLogs[`old-${i}`] = {
      action: 'login',
      timestamp: `2024-01-0${i}T00:00:00.000Z`,
      details: { activeRole: 'student' },
    };
  }
  const mock = createMockRtdb({ audit_logs: auditLogs });

  const result = await runRtdbRetentionPurge(
    {
      project: PRODUCTION_FIREBASE_PROJECT,
      confirmProductionPurge: true,
      now: '2026-12-16T04:00:00.000Z',
    },
    {
      fetchImpl: mock.fetchImpl,
      getAccessToken: () => 'tok-cap',
      auditBatchSize: 2,
      auditMaxBatches: 2,
    },
  );

  assert.equal(result.steps.auditLogsRetention.batchesExecuted, 2);
  assert.equal(result.steps.auditLogsRetention.deletedCount, 4);
  assert.equal(result.steps.auditLogsRetention.reachedBatchLimit, true);
  assert.deepEqual(Object.keys(mock.state.audit_logs), ['old-5']);
});

test('step (e) aborts loudly with zero writes when a synthetic record references a non-solo session or teacher context', async () => {
  const nowIso = '2026-12-16T04:00:00.000Z';
  const staleMs = Date.parse(nowIso) - 90 * 60 * 1000;

  const scenarios = [
    {
      name: 'non-solo sessionCode on test_results',
      tree: {
        reports: { events: { '2026-01-01': { e1: true } } },
        test_results_by_student: { 'probe-uid': { r1: { resultId: 'r1', sessionCode: 'LIVE99', submittedAt: staleMs } } },
        test_results: {
          r1: {
            resultId: 'r1',
            studentId: 'probe-uid',
            sessionCode: 'LIVE99',
            submittedAt: staleMs,
            visibility: { contextType: 'solo_practice', ownershipResolved: true },
          },
        },
        game_sessions: { LIVE99: { status: 'active' } },
      },
      pattern: /non-solo sessionCode/u,
    },
    {
      name: 'class_session visibility context',
      tree: {
        reports: { events: { '2026-01-01': { e1: true } } },
        test_results_by_student: { 'probe-uid': { r1: { resultId: 'r1', sessionCode: 'reading-v2', submittedAt: staleMs } } },
        test_results: {
          r1: {
            resultId: 'r1',
            studentId: 'probe-uid',
            sessionCode: 'reading-v2',
            submittedAt: staleMs,
            visibility: { contextType: 'class_session', ownershipResolved: true, visibilityOwnerTeacherId: 'teacher-1' },
          },
        },
      },
      pattern: /solo_practice/u,
    },
    {
      name: 'existing teacher_result_keys link',
      tree: {
        reports: { events: { '2026-01-01': { e1: true } } },
        test_results_by_student: { 'probe-uid': { r1: { resultId: 'r1', sessionCode: 'reading-v2', submittedAt: staleMs } } },
        test_results: {
          r1: {
            resultId: 'r1',
            studentId: 'probe-uid',
            teacherId: 'teacher-1',
            sessionCode: 'reading-v2',
            submittedAt: staleMs,
            visibility: { contextType: 'solo_practice', ownershipResolved: true },
          },
        },
        teacher_result_keys: { 'teacher-1': { r1: true } },
      },
      pattern: /teacher_result_keys/u,
    },
    {
      name: 'non-solo reading_v2 attempt row',
      tree: {
        reports: { events: { '2026-01-01': { e1: true } } },
        reading_v2: {
          attempts: {
            a1: {
              attemptId: 'a1',
              studentId: 'probe-uid',
              sessionCode: 'LIVE99',
              context: { mode: 'live-session', sessionCode: 'LIVE99' },
              submittedAt: staleMs,
            },
          },
        },
      },
      pattern: /non-empty sessionCode/u,
    },
  ];

  for (const scenario of scenarios) {
    const mock = createMockRtdb(scenario.tree);
    await assert.rejects(
      () => runRtdbRetentionPurge(
        {
          project: PRODUCTION_FIREBASE_PROJECT,
          confirmProductionPurge: true,
          syntheticUid: 'probe-uid',
          now: nowIso,
        },
        {
          fetchImpl: mock.fetchImpl,
          getAccessToken: () => 'tok-abort',
        },
      ),
      scenario.pattern,
      `expected abort for scenario: ${scenario.name}`,
    );
    assert.equal(mock.writeRequests().length, 0, `expected 0 writes on abort for scenario: ${scenario.name}`);
    assert.deepEqual(mock.state, scenario.tree, `expected RTDB state unchanged for scenario: ${scenario.name}`);
  }
});

test('rtdb-retention-purge workflow separates production-maintenance cron from production manual dispatch with OIDC hygiene', () => {
  const workflowPath = path.join(rootDir, '.github/workflows/rtdb-retention-purge.yml');
  const workflow = readFileSync(workflowPath, 'utf8');

  // Schedule & workflow_dispatch triggers
  assert.match(workflow, /schedule:\n\s+- cron: '0 4 \* \* 1'/u);
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /options:\n\s+- snapshot-counts\n\s+- dry-run\n\s+- live-purge-and-scrub/u);
  assert.match(workflow, /confirm_production_purge:/u);
  assert.match(workflow, /synthetic_uid:/u);

  // Split jobs
  const weeklyStart = workflow.indexOf('\n  weekly-maintenance:');
  const manualStart = workflow.indexOf('\n  manual-purge:');
  assert.notEqual(weeklyStart, -1, 'missing weekly-maintenance job');
  assert.notEqual(manualStart, -1, 'missing manual-purge job');
  const weeklyJob = workflow.slice(weeklyStart, manualStart);
  const manualJob = workflow.slice(manualStart);

  // weekly-maintenance invariants
  assert.match(weeklyJob, /github\.event_name == 'schedule'/u);
  assert.match(weeklyJob, /environment:\n\s+name: production-maintenance/u);
  assert.match(weeklyJob, /permissions:\n\s+contents: read\n\s+id-token: write/u);
  assert.match(weeklyJob, /LUYENTAP_PRODUCTION_MAINTENANCE_GOOGLE_WORKLOAD_IDENTITY_PROVIDER/u);
  assert.match(weeklyJob, /LUYENTAP_PRODUCTION_MAINTENANCE_GOOGLE_SERVICE_ACCOUNT/u);
  assert.match(weeklyJob, /LUYENTAP_SYNTHETIC_PROBE_UID/u);
  assert.match(weeklyJob, /uses: \.\/\.github\/actions\/assert-oidc-cleanup/u);
  assert.match(weeklyJob, /uses: google-github-actions\/auth@v2/u);
  assert.match(weeklyJob, /node scripts\/relocate-oidc-credentials\.mjs/u);
  assert.match(weeklyJob, /node scripts\/purge-rtdb-retention\.mjs/u);
  assert.doesNotMatch(weeklyJob, /--scrub-audit-emails/u, 'routine weekly cron must not run one-time email scrub');

  // manual-purge invariants
  assert.match(manualJob, /github\.event_name == 'workflow_dispatch'/u);
  assert.match(manualJob, /environment:\n\s+name: production/u);
  assert.match(manualJob, /permissions:\n\s+contents: read\n\s+id-token: write/u);
  assert.match(manualJob, /PURGE_PRODUCTION_RETENTION/u);
  assert.match(manualJob, /LUYENTAP_PRODUCTION_GOOGLE_WORKLOAD_IDENTITY_PROVIDER/u);
  assert.match(manualJob, /LUYENTAP_PRODUCTION_GOOGLE_SERVICE_ACCOUNT/u);
  assert.match(manualJob, /uses: \.\/\.github\/actions\/assert-oidc-cleanup/u);
  assert.match(manualJob, /uses: google-github-actions\/auth@v2/u);
  assert.match(manualJob, /node scripts\/relocate-oidc-credentials\.mjs/u);
  assert.match(manualJob, /--snapshot-counts/u);
  assert.match(manualJob, /--dry-run --scrub-audit-emails/u);
  assert.match(manualJob, /--confirm-production-purge --scrub-audit-emails/u);

  // Verify assert-oidc-cleanup precedes google-github-actions/auth@v2 in both jobs (post-job hooks run LIFO).
  for (const [label, section] of [['weekly-maintenance', weeklyJob], ['manual-purge', manualJob]]) {
    const cleanupIdx = section.indexOf('uses: ./.github/actions/assert-oidc-cleanup');
    const authIdx = section.indexOf('uses: google-github-actions/auth@v2');
    assert.ok(cleanupIdx !== -1 && authIdx !== -1 && cleanupIdx < authIdx, `${label}: assert-oidc-cleanup must precede google-github-actions/auth@v2`);
  }

  // Security & pin invariants: no write permissions, no hardcoded credentials, and no `${{ inputs.* }}` inside shell run blocks.
  assert.doesNotMatch(workflow, /contents: write/u);
  assert.doesNotMatch(workflow, /AIza[0-9A-Za-z_-]{30,}|BEGIN PRIVATE KEY|ghp_/u);
  const runBlocks = [...workflow.matchAll(/ {8}run:\s*(?:\|\n((?: {10}.*\n?)*)|(.*))/gu)].map(match => match[1] ?? match[2] ?? '');
  assert.ok(runBlocks.length >= 6, 'expected shell run blocks to be inspected');
  for (const block of runBlocks) {
    assert.doesNotMatch(block, /\$\{\{\s*inputs\./u, 'never interpolate workflow inputs directly inside shell run blocks');
  }
  assert.match(manualJob, /jq -e[\s\S]*entriesWithAnyEmail == 0[\s\S]*truncated == false/u, 'post-purge readback must fail closed when non-zero or truncated');
});

test('main fails closed when audit_logs scan is truncated so incomplete scans cannot report clean readback', async () => {
  const mock = createMockRtdb({
    audit_logs: {
      a1: { action: 'LOGIN', timestamp: '2026-10-01T00:00:00.000Z', details: {} },
      a2: { action: 'LOGIN', timestamp: '2026-10-02T00:00:00.000Z', details: {} },
      a3: { action: 'LOGIN', timestamp: '2026-10-03T00:00:00.000Z', details: { email: 'hidden@example.test' } },
    },
  });
  await assert.rejects(
    () => main(['--project', PRODUCTION_FIREBASE_PROJECT, '--snapshot-counts', '--json'], {
      fetchImpl: mock.fetchImpl,
      getAccessToken: () => 'tok-trunc',
      auditScanPageSize: 1,
      auditScanMaxPages: 2,
      log: () => {},
    }),
    /truncated/iu,
  );
});
