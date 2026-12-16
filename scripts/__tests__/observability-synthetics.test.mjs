import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BLOCKED_ANALYTICS_HOSTS,
  CANONICAL_PROD_ORIGIN,
  buildSoloPracticeCleanupPatch,
  decodeFirebaseIdTokenUid,
  executeSoloPracticeCleanupAndVerify,
  parseSyntheticsArgs,
  runCheck1a,
  runCheck1b,
  runCheck2,
  runCheck3,
  shouldAbortAnalyticsRequest,
  sweepRecentSyntheticOrphans,
  writeSyntheticStatus,
} from '../observability/synthetics.mjs';
import {
  DEFAULT_CANONICAL_ORIGIN,
  GHA_CUSTOM_METRIC_TYPES,
  REGIME_A_ALERTING,
  SENTRY_METRIC_ALERT_SPEC,
  SLO_DEFINITIONS,
  buildGcpMonitoringPlan,
  parseMonitoringArgs,
} from '../observability/gcp-monitoring-config.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const VALID_SHA1 = '0123456789abcdef0123456789abcdef01234567';

function createFakeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.fake-signature-segment`;
}

function createFakePlaywright({ idToken, failGotoOnUrl = null } = {}) {
  const events = [];
  let registeredRouteHandler = null;
  let browserClosed = false;

  const page = {
    async route(pattern, handler) {
      events.push(`route:${pattern}`);
      registeredRouteHandler = handler;
    },
    async goto(url) {
      events.push(`goto:${url}`);
      if (failGotoOnUrl && url.includes(failGotoOnUrl)) {
        throw new Error(`Navigation failed for ${url}`);
      }
    },
    locator(selector) {
      const loc = {
        async waitFor() {
          events.push(`waitFor:${selector}`);
        },
        async fill(value) {
          events.push(`fill:${selector}:${value ? 'non-empty' : 'empty'}`);
        },
        async click() {
          events.push(`click:${selector}`);
        },
        first() {
          return loc;
        },
      };
      return loc;
    },
    async waitForURL() {
      events.push('waitForURL');
    },
    async waitForFunction() {
      events.push('waitForFunction');
    },
    async evaluate() {
      events.push('evaluate:idToken');
      return idToken ?? null;
    },
  };

  const playwrightImpl = {
    chromium: {
      async launch() {
        events.push('launch');
        return {
          async newContext() {
            return {
              async newPage() {
                return page;
              },
            };
          },
          async close() {
            browserClosed = true;
            events.push('close');
          },
        };
      },
    },
  };

  return {
    playwrightImpl,
    events,
    getRouteHandler: () => registeredRouteHandler,
    isBrowserClosed: () => browserClosed,
  };
}

function createInMemoryRtdb(initialTree, { retainOrphanPath = null } = {}) {
  const tree = structuredClone(initialTree);
  const requests = [];

  function getPath(segments) {
    let cursor = tree;
    for (const seg of segments) {
      if (!cursor || typeof cursor !== 'object' || !Object.prototype.hasOwnProperty.call(cursor, seg)) {
        return null;
      }
      cursor = cursor[seg];
    }
    return cursor === undefined ? null : cursor;
  }

  function setPath(segments, value) {
    const joined = segments.join('/');
    if (value === null) {
      if (retainOrphanPath && joined === retainOrphanPath) {
        return;
      }
      let cursor = tree;
      for (let i = 0; i < segments.length - 1; i += 1) {
        if (!cursor || typeof cursor !== 'object') return;
        cursor = cursor[segments[i]];
      }
      if (cursor && typeof cursor === 'object') {
        delete cursor[segments[segments.length - 1]];
      }
      return;
    }

    let cursor = tree;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i];
      if (!cursor[seg] || typeof cursor[seg] !== 'object') {
        cursor[seg] = {};
      }
      cursor = cursor[seg];
    }
    cursor[segments[segments.length - 1]] = structuredClone(value);
  }

  const fetchImpl = async (urlString, init = {}) => {
    const url = new URL(urlString);
    assert.equal(init.redirect, 'error', 'RTDB REST call must forbid redirects');
    assert.match(init.headers?.Authorization ?? '', /^Bearer \S+$/u, 'RTDB REST call must pass Bearer header');

    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ method, pathname: url.pathname, body });

    assert.ok(url.pathname.endsWith('.json'), `expected .json path, got ${url.pathname}`);
    const clean = url.pathname.slice(1, -'.json'.length);
    const baseSegments = clean ? clean.split('/').map(decodeURIComponent) : [];

    if (method === 'GET') {
      const found = getPath(baseSegments);
      const orderByRaw = url.searchParams.get('orderBy');
      const equalToRaw = url.searchParams.get('equalTo');
      if (orderByRaw && equalToRaw && found && typeof found === 'object') {
        const orderByField = JSON.parse(orderByRaw);
        const equalToValue = JSON.parse(equalToRaw);
        const filtered = {};
        for (const [k, v] of Object.entries(found)) {
          if (v && typeof v === 'object' && v[orderByField] === equalToValue) {
            filtered[k] = v;
          }
        }
        return new Response(JSON.stringify(filtered), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(found), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (method === 'PUT') {
      setPath(baseSegments, body);
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (method === 'PATCH') {
      for (const [relPath, value] of Object.entries(body)) {
        const relSegments = relPath.split('/').filter(Boolean);
        setPath([...baseSegments, ...relSegments], value);
      }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    throw new Error(`Unsupported HTTP method: ${method}`);
  };

  return { tree, requests, fetchImpl };
}

test('runCheck1a passes on HTTP 200 shell HTML and fails on missing root marker, non-200, or network error', async () => {
  const seenInits = [];
  const passResult = await runCheck1a({
    origin: CANONICAL_PROD_ORIGIN,
    timeoutMs: 4000,
    fetchImpl: async (url, init) => {
      seenInits.push({ url, init });
      return new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    },
  });

  assert.equal(passResult.check, 'check1a');
  assert.equal(passResult.ok, true);
  assert.equal(passResult.status, 200);
  assert.equal(passResult.url, 'https://hocthem.net/');
  assert.equal(CANONICAL_PROD_ORIGIN, 'https://hocthem.net');
  assert.equal(DEFAULT_CANONICAL_ORIGIN, 'https://hocthem.net');
  assert.equal(seenInits[0].init.redirect, 'error');
  assert.ok(seenInits[0].init.signal instanceof AbortSignal);

  const missingMarker = await runCheck1a({
    origin: CANONICAL_PROD_ORIGIN,
    fetchImpl: async () => new Response('<html><body>Maintenance page</body></html>', { status: 200 }),
  });
  assert.equal(missingMarker.ok, false);
  assert.equal(missingMarker.status, 200);
  assert.match(missingMarker.error, /<div id="root">/u);

  const http503 = await runCheck1a({
    origin: CANONICAL_PROD_ORIGIN,
    fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
  });
  assert.equal(http503.ok, false);
  assert.equal(http503.status, 503);

  const networkFail = await runCheck1a({
    origin: CANONICAL_PROD_ORIGIN,
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
  });
  assert.equal(networkFail.ok, false);
  assert.equal(networkFail.status, 0);
  assert.match(networkFail.error, /ECONNRESET/u);
});

test('runCheck1b validates release manifest schemaVersion, project, revision hex, HTTP status, and JSON validity', async () => {
  const passResult = await runCheck1b({
    origin: CANONICAL_PROD_ORIGIN,
    expectedProject: 'temp-a1437',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://hocthem.net/.well-known/luyentap-release.json');
      assert.equal(init.redirect, 'error');
      return new Response(
        JSON.stringify({ schemaVersion: 1, project: 'temp-a1437', revision: VALID_SHA1 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });
  assert.equal(passResult.check, 'check1b');
  assert.equal(passResult.ok, true);
  assert.equal(passResult.status, 200);
  assert.equal(passResult.revision, VALID_SHA1);

  const wrongProject = await runCheck1b({
    origin: CANONICAL_PROD_ORIGIN,
    expectedProject: 'temp-a1437',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ schemaVersion: 1, project: 'luyentap-pdf-qa-20261021', revision: VALID_SHA1 }),
        { status: 200 },
      ),
  });
  assert.equal(wrongProject.ok, false);
  assert.match(wrongProject.error, /project/u);

  const badRevision = await runCheck1b({
    origin: CANONICAL_PROD_ORIGIN,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ schemaVersion: 1, project: 'temp-a1437', revision: 'not-a-sha1' }),
        { status: 200 },
      ),
  });
  assert.equal(badRevision.ok, false);
  assert.match(badRevision.error, /40-hex/u);

  const invalidJson = await runCheck1b({
    origin: CANONICAL_PROD_ORIGIN,
    fetchImpl: async () => new Response('<html>not json</html>', { status: 200 }),
  });
  assert.equal(invalidJson.ok, false);
  assert.match(invalidJson.error, /not valid JSON/u);

  const http404 = await runCheck1b({
    origin: CANONICAL_PROD_ORIGIN,
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
  });
  assert.equal(http404.ok, false);
  assert.equal(http404.status, 404);
});

test('buildSoloPracticeCleanupPatch returns exact 7 RTDB null paths and fails closed on invalid context or segments', () => {
  const patch = buildSoloPracticeCleanupPatch({
    resultId: 'reading-v2-result-abc',
    attemptId: 'reading-v2-attempt-xyz',
    syntheticUid: 'synth-uid-123',
    sessionCode: 'reading-v2',
    contextType: 'solo_practice',
  });

  assert.deepEqual(patch, {
    'test_results/reading-v2-result-abc': null,
    'reading_v2/attempts/reading-v2-attempt-xyz': null,
    'reading_v2/results/reading-v2-result-abc': null,
    'reading_v2/review_indexes/reading-v2-result-abc': null,
    'test_results_by_session/reading-v2/reading-v2-result-abc': null,
    'test_results_by_student/synth-uid-123/reading-v2-result-abc': null,
    'test_results_solo_practice_by_student/synth-uid-123/reading-v2-result-abc': null,
  });
  assert.equal(Object.keys(patch).length, 7);

  assert.throws(
    () =>
      buildSoloPracticeCleanupPatch({
        resultId: 'r1',
        attemptId: 'a1',
        syntheticUid: 'u1',
        sessionCode: 'reading-v2',
        contextType: 'class_session',
      }),
    /solo_practice/u,
  );

  assert.throws(
    () =>
      buildSoloPracticeCleanupPatch({
        resultId: 'r1',
        attemptId: 'a1',
        syntheticUid: 'u1',
        sessionCode: 'LIVE99',
        contextType: 'solo_practice',
      }),
    /reading-v2/u,
  );

  for (const badSegment of ['', '../escape', 'nested/path', 'has space', 'bad$key']) {
    assert.throws(
      () =>
        buildSoloPracticeCleanupPatch({
          resultId: badSegment,
          attemptId: 'a1',
          syntheticUid: 'u1',
          sessionCode: 'reading-v2',
          contextType: 'solo_practice',
        }),
      /Invalid resultId/u,
    );
  }
});

test('executeSoloPracticeCleanupAndVerify sends single root PATCH, verifies 3 readbacks null, and fails loudly on orphans', async () => {
  const initialTree = {
    test_results: {
      'res-1': { studentId: 'synth-u1', sessionCode: 'reading-v2' },
      'res-keep': { studentId: 'real-student' },
    },
    reading_v2: {
      attempts: { 'att-1': { studentId: 'synth-u1' }, 'att-keep': { studentId: 'real-student' } },
      results: { 'res-1': { studentId: 'synth-u1' } },
      review_indexes: { 'res-1': { ownerId: 'teacher-1' } },
    },
    test_results_by_session: {
      'reading-v2': { 'res-1': { studentId: 'synth-u1' } },
    },
    test_results_by_student: {
      'synth-u1': { 'res-1': { sessionCode: 'reading-v2' } },
      'real-student': { 'res-keep': { sessionCode: 'CLASS1' } },
    },
    test_results_solo_practice_by_student: {
      'synth-u1': { 'res-1': { sessionCode: 'reading-v2' } },
    },
  };

  const cleanDb = createInMemoryRtdb(initialTree);
  const cleanupResult = await executeSoloPracticeCleanupAndVerify({
    databaseUrl: 'https://temp-a1437-default-rtdb.firebaseio.com',
    accessToken: 'oauth-token-1',
    resultId: 'res-1',
    attemptId: 'att-1',
    syntheticUid: 'synth-u1',
    sessionCode: 'reading-v2',
    contextType: 'solo_practice',
    fetchImpl: cleanDb.fetchImpl,
  });

  assert.equal(cleanupResult.ok, true);
  assert.equal(cleanupResult.orphanCount, 0);
  assert.equal(cleanupResult.nulledPaths.length, 7);
  assert.deepEqual(cleanupResult.verifiedNullPaths, [
    'test_results_by_student/synth-u1/res-1.json',
    'test_results_by_session/reading-v2/res-1.json',
    'reading_v2/attempts/att-1.json',
  ]);

  const patchReqs = cleanDb.requests.filter((r) => r.method === 'PATCH');
  assert.equal(patchReqs.length, 1);
  assert.equal(patchReqs[0].pathname, '/.json');
  assert.equal(Object.keys(patchReqs[0].body).length, 7);
  assert.ok(cleanDb.tree.test_results['res-keep'], 'unrelated student result must stay untouched');
  assert.ok(cleanDb.tree.reading_v2.attempts['att-keep'], 'unrelated attempt must stay untouched');

  const orphanDb = createInMemoryRtdb(initialTree, {
    retainOrphanPath: 'reading_v2/attempts/att-1',
  });
  await assert.rejects(
    () =>
      executeSoloPracticeCleanupAndVerify({
        databaseUrl: 'https://temp-a1437-default-rtdb.firebaseio.com',
        accessToken: 'oauth-token-2',
        resultId: 'res-1',
        attemptId: 'att-1',
        syntheticUid: 'synth-u1',
        sessionCode: 'reading-v2',
        contextType: 'solo_practice',
        fetchImpl: orphanDb.fetchImpl,
      }),
    /orphaned records remain at reading_v2\/attempts\/att-1\.json/u,
  );
});

test('writeSyntheticStatus writes strictly to keyed check2/check3 RTDB paths without clobbering siblings', async () => {
  const db = createInMemoryRtdb({});

  await writeSyntheticStatus({
    databaseUrl: 'https://temp-a1437-default-rtdb.firebaseio.com',
    accessToken: 'token-abc',
    checkKey: 'check2',
    status: 'passing',
    checkId: 'gcp-check-2-real',
    checkedAt: 1765860000000,
    durationMs: 2450,
    requestId: 'req-c2-1',
    fetchImpl: db.fetchImpl,
  });

  await writeSyntheticStatus({
    databaseUrl: 'https://temp-a1437-default-rtdb.firebaseio.com',
    accessToken: 'token-abc',
    checkKey: 'check3',
    status: 'passing',
    checkId: 'gcp-check-3-real',
    checkedAt: 1765860300000,
    durationMs: 4120,
    requestId: 'req-c3-1',
    cleanupVerified: true,
    fetchImpl: db.fetchImpl,
  });

  assert.deepEqual(db.tree.reports.synthetic_status.check2, {
    checkedAt: 1765860000000,
    status: 'passing',
    checkId: 'gcp-check-2-real',
    durationMs: 2450,
    requestId: 'req-c2-1',
  });
  assert.deepEqual(db.tree.reports.synthetic_status.check3, {
    checkedAt: 1765860300000,
    status: 'passing',
    checkId: 'gcp-check-3-real',
    durationMs: 4120,
    requestId: 'req-c3-1',
    cleanupVerified: true,
  });

  for (const invalidKey of ['check1', 'check1a', '../config', '', 'check2/extra']) {
    await assert.rejects(
      () =>
        writeSyntheticStatus({
          databaseUrl: 'https://temp-a1437-default-rtdb.firebaseio.com',
          accessToken: 'token-abc',
          checkKey: invalidKey,
          status: 'passing',
          checkId: 'bad',
          checkedAt: 1765860000000,
          durationMs: 100,
          requestId: 'req-bad',
          fetchImpl: db.fetchImpl,
        }),
      /expected strictly "check2" or "check3"/u,
    );
  }
});

test('shouldAbortAnalyticsRequest blocks GA4 hosts and subdomains while allowing app and worker origins', () => {
  assert.deepEqual(BLOCKED_ANALYTICS_HOSTS, [
    'googletagmanager.com',
    'google-analytics.com',
    'analytics.google.com',
  ]);

  for (const blockedUrl of [
    'https://www.googletagmanager.com/gtag/js?id=G-12345',
    'https://googletagmanager.com/gtm.js',
    'https://google-analytics.com/g/collect',
    'https://region1.google-analytics.com/g/collect?v=2',
    'https://analytics.google.com/g/collect',
    'https://sub.analytics.google.com/beacon',
  ]) {
    assert.equal(shouldAbortAnalyticsRequest(blockedUrl), true, `should block ${blockedUrl}`);
  }

  for (const allowedUrl of [
    'https://kahut1.web.app/',
    'https://hocthem.net/student/practice/mat-1',
    'https://r2-backup-worker.iamhuwng.workers.dev/api/reading-v2/submit',
    'https://not-google-analytics.com/script.js',
    'data:text/plain,hello',
    'not-a-url',
  ]) {
    assert.equal(shouldAbortAnalyticsRequest(allowedUrl), false, `should allow ${allowedUrl}`);
  }
});

test('runCheck2 installs GA4 abort route before first goto and writes synthetic_status/check2 on pass and fail', async () => {
  const db = createInMemoryRtdb({});
  const pw = createFakePlaywright();

  const passResult = await runCheck2({
    origin: CANONICAL_PROD_ORIGIN,
    email: 'synth@luyentap.test',
    password: 'probe-password',
    materialId: 'mat-reading-v2-1',
    databaseUrl: 'https://temp-a1437-default-rtdb.firebaseio.com',
    accessToken: 'admin-token-check2',
    checkId: 'gcp-check2-live',
    requestId: 'req-c2-pass',
    fetchImpl: db.fetchImpl,
    playwrightImpl: pw.playwrightImpl,
  });

  assert.equal(passResult.ok, true);
  assert.equal(passResult.statusWritten, true);
  assert.equal(pw.isBrowserClosed(), true);

  const routeIdx = pw.events.indexOf('route:**/*');
  const firstGotoIdx = pw.events.findIndex((evt) => evt.startsWith('goto:'));
  assert.ok(routeIdx >= 0, 'expected page.route("**/*") registration');
  assert.ok(firstGotoIdx > routeIdx, 'GA4 abort route must be installed before first page.goto');

  const routeHandler = pw.getRouteHandler();
  assert.ok(typeof routeHandler === 'function');
  let gaAborted = false;
  let appContinued = false;
  await routeHandler({
    request: () => ({ url: () => 'https://www.googletagmanager.com/gtag/js?id=G-TEST' }),
    abort: async () => { gaAborted = true; },
    continue: async () => { appContinued = true; },
  });
  assert.equal(gaAborted, true);
  assert.equal(appContinued, false);
  await routeHandler({
    request: () => ({ url: () => 'https://kahut1.web.app/student/practice/mat-reading-v2-1' }),
    abort: async () => { gaAborted = false; },
    continue: async () => { appContinued = true; },
  });
  assert.equal(appContinued, true);

  assert.equal(db.tree.reports.synthetic_status.check2.status, 'passing');
  assert.equal(db.tree.reports.synthetic_status.check2.checkId, 'gcp-check2-live');

  const failingPw = createFakePlaywright({ failGotoOnUrl: '/student/practice/' });
  const failResult = await runCheck2({
    origin: CANONICAL_PROD_ORIGIN,
    email: 'synth@luyentap.test',
    password: 'probe-password',
    materialId: 'mat-reading-v2-1',
    databaseUrl: 'https://temp-a1437-default-rtdb.firebaseio.com',
    accessToken: 'admin-token-check2',
    checkId: 'gcp-check2-live',
    requestId: 'req-c2-fail',
    fetchImpl: db.fetchImpl,
    playwrightImpl: failingPw.playwrightImpl,
  });

  assert.equal(failResult.ok, false);
  assert.equal(failResult.statusWritten, true);
  assert.match(failResult.error, /Navigation failed/u);
  assert.equal(db.tree.reports.synthetic_status.check2.status, 'failing');
});

test('runCheck3 verifies JWT UID, resolves reading_v2/material_metadata currentVersionId, cleans up on pass/readback-fail, and sweeps partial-write 500 orphans', async () => {
  const syntheticUid = 'synth-probe-uid-1';
  const materialId = 'mat-reading-v2-fixture';
  const validToken = createFakeJwt({ user_id: syntheticUid });
  const dbUrl = 'https://temp-a1437-default-rtdb.firebaseio.com';
  const submitUrl = 'https://r2-backup-worker.iamhuwng.workers.dev/api/reading-v2/submit';

  assert.equal(decodeFirebaseIdTokenUid(validToken), syntheticUid);
  assert.equal(decodeFirebaseIdTokenUid(createFakeJwt({ sub: 'sub-uid-2' })), 'sub-uid-2');
  assert.throws(() => decodeFirebaseIdTokenUid('not-a-jwt'), /3-segment JWT/u);

  // 1) Happy path: metadata lookup from reading_v2/material_metadata/{id} + 7-path cleanup
  const happyDb = createInMemoryRtdb({
    reading_v2: {
      material_metadata: {
        [materialId]: { currentVersionId: 'snap-v42' },
      },
    },
  });
  const happyPw = createFakePlaywright({ idToken: validToken });
  const seenSubmits = [];
  const happyFetch = async (url, init = {}) => {
    if (url === submitUrl) {
      seenSubmits.push({ headers: init.headers, body: JSON.parse(init.body) });
      const rid = 'reading-v2-result-c3-1';
      const aid = 'reading-v2-attempt-c3-1';
      // Populate all 7 solo_practice RTDB paths
      await happyDb.fetchImpl(`${dbUrl}/.json`, {
        method: 'PATCH',
        redirect: 'error',
        headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          [`test_results/${rid}`]: { studentId: syntheticUid, sessionCode: 'reading-v2', visibility: { contextType: 'solo_practice', visibilityOwnerTeacherId: null } },
          [`reading_v2/attempts/${aid}`]: { attemptId: aid, studentId: syntheticUid, materialId, sessionCode: null, context: { mode: 'solo-practice' } },
          [`reading_v2/results/${rid}`]: { resultId: rid, studentId: syntheticUid },
          [`reading_v2/review_indexes/${rid}`]: { ownerId: 'teacher-1' },
          [`test_results_by_session/reading-v2/${rid}`]: { studentId: syntheticUid },
          [`test_results_by_student/${syntheticUid}/${rid}`]: { sessionCode: 'reading-v2' },
          [`test_results_solo_practice_by_student/${syntheticUid}/${rid}`]: { sessionCode: 'reading-v2' },
        }),
      });
      return new Response(JSON.stringify({ resultId: rid, attemptId: aid }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return happyDb.fetchImpl(url, init);
  };

  const happyResult = await runCheck3({
    origin: CANONICAL_PROD_ORIGIN,
    email: 'synth@luyentap.test',
    password: 'probe-password',
    materialId,
    syntheticUid,
    submitUrl,
    databaseUrl: dbUrl,
    accessToken: 'admin-tok',
    checkId: 'gcp-check3-live',
    requestId: 'req-c3-happy',
    fetchImpl: happyFetch,
    playwrightImpl: happyPw.playwrightImpl,
  });

  assert.equal(happyResult.ok, true);
  assert.equal(happyResult.cleanupVerified, true);
  assert.ok(happyPw.events.indexOf('route:**/*') < happyPw.events.findIndex((e) => e.startsWith('goto:')));
  assert.equal(seenSubmits.length, 1);
  assert.equal(seenSubmits[0].body.sourceSnapshotVersionId, 'snap-v42');
  assert.equal(seenSubmits[0].body.projectionId, `student-safe:${materialId}:snap-v42`);
  assert.equal(seenSubmits[0].headers['X-Request-Id'], 'req-c3-happy');
  assert.equal(happyDb.tree.test_results['reading-v2-result-c3-1'], undefined);
  assert.equal(happyDb.tree.reading_v2.attempts['reading-v2-attempt-c3-1'], undefined);
  assert.equal(happyDb.tree.reports.synthetic_status.check3.status, 'passing');
  assert.equal(happyDb.tree.reports.synthetic_status.check3.cleanupVerified, true);

  // 2) M1: Reject UID mismatch BEFORE calling submitUrl
  const mismatchDb = createInMemoryRtdb({});
  const mismatchPw = createFakePlaywright({ idToken: createFakeJwt({ user_id: 'wrong-student-uid' }) });
  let mismatchSubmitCalls = 0;
  const mismatchResult = await runCheck3({
    origin: CANONICAL_PROD_ORIGIN,
    email: 'synth@luyentap.test',
    password: 'probe-password',
    materialId,
    syntheticUid,
    projectionId: `student-safe:${materialId}:snap-v42`,
    sourceSnapshotVersionId: 'snap-v42',
    submitUrl,
    databaseUrl: dbUrl,
    accessToken: 'admin-tok',
    fetchImpl: async (url, init) => {
      if (url === submitUrl) {
        mismatchSubmitCalls += 1;
      }
      return mismatchDb.fetchImpl(url, init);
    },
    playwrightImpl: mismatchPw.playwrightImpl,
  });

  assert.equal(mismatchResult.ok, false);
  assert.equal(mismatchSubmitCalls, 0, 'UID mismatch must fail before submit POST');
  assert.match(mismatchResult.error, /UID mismatch/u);
  assert.equal(mismatchDb.tree.reports.synthetic_status.check3.status, 'failing');

  // 3) Readback failure partway through still executes 7-path cleanup and writes failing status
  const readbackFailDb = createInMemoryRtdb({});
  const readbackFailPw = createFakePlaywright({ idToken: validToken });
  const readbackFailResult = await runCheck3({
    origin: CANONICAL_PROD_ORIGIN,
    email: 'synth@luyentap.test',
    password: 'probe-password',
    materialId,
    syntheticUid,
    projectionId: `student-safe:${materialId}:snap-v42`,
    sourceSnapshotVersionId: 'snap-v42',
    submitUrl,
    databaseUrl: dbUrl,
    accessToken: 'admin-tok',
    fetchImpl: async (url, init) => {
      if (url === submitUrl) {
        await readbackFailDb.fetchImpl(`${dbUrl}/.json`, {
          method: 'PATCH',
          redirect: 'error',
          headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            'test_results/res-rb-fail': { studentId: syntheticUid },
            'reading_v2/attempts/att-rb-fail': { studentId: syntheticUid },
          }),
        });
        return new Response(JSON.stringify({ resultId: 'res-rb-fail', attemptId: 'att-rb-fail' }), { status: 200 });
      }
      return readbackFailDb.fetchImpl(url, init);
    },
    playwrightImpl: readbackFailPw.playwrightImpl,
  });

  assert.equal(readbackFailResult.ok, false);
  assert.equal(readbackFailResult.cleanupVerified, true);
  assert.match(readbackFailResult.error, /readback missing/u);
  assert.equal(readbackFailDb.tree.test_results['res-rb-fail'], undefined);
  assert.equal(readbackFailDb.tree.reading_v2.attempts['att-rb-fail'], undefined);
  assert.equal(readbackFailDb.tree.reports.synthetic_status.check3.status, 'failing');

  // 4) M3: Partial write + HTTP 500 (no resultId returned) triggers orphan sweep and cleans canonical result + attempt while keeping unrelated data
  const partialDb = createInMemoryRtdb({
    test_results: {
      'res-other-student': {
        studentId: 'real-student-99',
        sessionCode: 'reading-v2',
        testId: materialId,
        submittedAt: Date.now(),
        visibility: { contextType: 'solo_practice', visibilityOwnerTeacherId: null },
      },
      'res-class-session': {
        studentId: syntheticUid,
        sessionCode: 'LIVE99',
        testId: materialId,
        submittedAt: Date.now(),
        visibility: { contextType: 'class_session', visibilityOwnerTeacherId: 'teacher-1' },
      },
    },
    reading_v2: {
      attempts: {
        'att-other-student': {
          attemptId: 'att-other-student',
          studentId: 'real-student-99',
          materialId,
          sessionCode: null,
          context: { mode: 'solo-practice' },
        },
      },
    },
  });
  const partialPw = createFakePlaywright({ idToken: validToken });
  const partialResult = await runCheck3({
    origin: CANONICAL_PROD_ORIGIN,
    email: 'synth@luyentap.test',
    password: 'probe-password',
    materialId,
    syntheticUid,
    projectionId: `student-safe:${materialId}:snap-v42`,
    sourceSnapshotVersionId: 'snap-v42',
    submitUrl,
    databaseUrl: dbUrl,
    accessToken: 'admin-tok',
    fetchImpl: async (url, init) => {
      if (url === submitUrl) {
        // Worker writes canonical test_results + attempt, then returns 500 without resultId
        await partialDb.fetchImpl(`${dbUrl}/.json`, {
          method: 'PATCH',
          redirect: 'error',
          headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            'test_results/res-orphan-500': {
              studentId: syntheticUid,
              sessionCode: 'reading-v2',
              testId: materialId,
              submittedAt: Date.now(),
              visibility: { contextType: 'solo_practice', visibilityOwnerTeacherId: null },
            },
            'reading_v2/attempts/att-orphan-500': {
              attemptId: 'att-orphan-500',
              studentId: syntheticUid,
              materialId,
              sessionCode: null,
              context: { mode: 'solo-practice' },
            },
          }),
        });
        return new Response(JSON.stringify({ error: 'secondary write failed' }), { status: 500 });
      }
      return partialDb.fetchImpl(url, init);
    },
    playwrightImpl: partialPw.playwrightImpl,
  });

  assert.equal(partialResult.ok, false);
  assert.equal(partialResult.cleanupVerified, true);
  assert.match(partialResult.error, /HTTP 500/u);
  assert.equal(partialDb.tree.test_results['res-orphan-500'], undefined, 'orphan canonical result must be swept');
  assert.equal(partialDb.tree.reading_v2.attempts['att-orphan-500'], undefined, 'orphan attempt must be swept');
  assert.ok(partialDb.tree.test_results['res-other-student'], 'unrelated student record must remain intact');
  assert.ok(partialDb.tree.test_results['res-class-session'], 'non-solo_practice record must remain intact');
  assert.ok(partialDb.tree.reading_v2.attempts['att-other-student'], 'unrelated student attempt must remain intact');
  assert.equal(partialDb.tree.reports.synthetic_status.check3.status, 'failing');

  // Direct sanity test on sweepRecentSyntheticOrphans with zero orphans
  const cleanSweep = await sweepRecentSyntheticOrphans({
    databaseUrl: dbUrl,
    accessToken: 'admin-tok',
    syntheticUid,
    materialId,
    sinceMs: Date.now(),
    fetchImpl: partialDb.fetchImpl,
  });
  assert.equal(cleanSweep.ok, true);
  assert.equal(cleanSweep.orphanCount, 0);
  assert.deepEqual(cleanSweep.nulledPaths, []);
});

test('buildGcpMonitoringPlan encodes exact SLO math, 3-region checks, conditionAbsent heartbeat, Regime A, dual metric modes, and Sentry alert', () => {
  const plan = buildGcpMonitoringPlan({
    projectId: 'temp-a1437',
    canonicalOrigin: 'https://hocthem.net',
    check2Id: 'luyentap-check2-real-id',
    check3Id: 'luyentap-check3-real-id',
    notificationChannels: ['projects/temp-a1437/notificationChannels/12345'],
  });
  assert.equal(plan.canonicalOrigin, 'https://hocthem.net');
  assert.equal(buildGcpMonitoringPlan().canonicalOrigin, 'https://hocthem.net');

  // SLO 1/2/3 rolling 28-day math
  assert.equal(SLO_DEFINITIONS.slo1.targetRatio, 0.995);
  assert.equal(SLO_DEFINITIONS.slo1.evaluatedMinutes, 40_320);
  assert.equal(SLO_DEFINITIONS.slo1.errorBudgetBadMinutes, 201);
  assert.equal(SLO_DEFINITIONS.slo2.targetRatio, 0.995);
  assert.equal(SLO_DEFINITIONS.slo2.evaluatedRuns, 8_064);
  assert.equal(SLO_DEFINITIONS.slo2.errorBudgetFailedRuns, 40);
  assert.equal(SLO_DEFINITIONS.slo2.rumTransitionEligibleAttempts28d, 1_000);
  assert.equal(SLO_DEFINITIONS.slo3.targetRatio, 0.99);
  assert.equal(SLO_DEFINITIONS.slo3.evaluatedRuns, 2_688);
  assert.equal(SLO_DEFINITIONS.slo3.errorBudgetFailedRuns, 26);
  assert.equal(SLO_DEFINITIONS.slo3.approximatePlanBudgetFailedRuns, 27);
  assert.equal(SLO_DEFINITIONS.slo3.includesClientTransportFailures, true);
  assert.deepEqual(
    SLO_DEFINITIONS.slo3.engines.tier1.map((e) => e.worker),
    ['r2-backup-worker', 'r2-upload-signer', 'luyentap-book-pdf-prod'],
  );
  assert.deepEqual(
    SLO_DEFINITIONS.slo3.engines.tier2.map((e) => e.engine),
    ['thcs-thpt', 'writing'],
  );

  // Check 1a & Check 1b specs
  assert.equal(plan.uptimeChecks.length, 2);
  const [check1a, check1b] = plan.uptimeChecks;
  assert.deepEqual(check1a.selectedRegions, ['asia-pacific', 'usa-iowa', 'europe']);
  assert.equal(check1a.periodSeconds, 60);
  assert.equal(check1a.timeoutSeconds, 5);
  assert.equal(check1a.httpCheck.path, '/');
  assert.equal(check1a.contentMatchers[0].content, '<div id="root">');

  assert.deepEqual(check1b.selectedRegions, ['asia-pacific', 'usa-iowa', 'europe']);
  assert.equal(check1b.periodSeconds, 60);
  assert.equal(check1b.timeoutSeconds, 5);
  assert.equal(check1b.httpCheck.path, '/.well-known/luyentap-release.json');
  assert.equal(check1b.contentMatchers[0].jsonPathMatcher.jsonPath, '$.project');
  assert.equal(check1b.contentMatchers[0].content, 'temp-a1437');
  assert.match(check1b.matcherLimitationNote, /at most one content matcher/u);

  // Alert policies & heartbeat conditionAbsent (gcp-uptime mode)
  assert.equal(plan.syntheticMetricMode, 'gcp-uptime');
  assert.equal(plan.alertPolicies.length, 4);
  const check3Policy = plan.alertPolicies.find((p) => p.sloId === 'slo3');
  assert.equal(
    check3Policy.conditions[0].conditionThreshold.filter,
    'metric.type="monitoring.googleapis.com/uptime_check/check_passed" AND metric.label.check_id="luyentap-check3-real-id"',
  );
  const heartbeat = plan.alertPolicies.find((p) => p.displayName === 'LuyenTap Synthetic Heartbeat Missing');
  assert.ok(heartbeat);
  assert.equal(heartbeat.conditions[0].conditionAbsent.duration, '900s');
  assert.equal(heartbeat.conditions[0].conditionAbsent.aggregations[0].alignmentPeriod, '300s');
  assert.equal(
    heartbeat.conditions[0].conditionAbsent.filter,
    'metric.type="monitoring.googleapis.com/uptime_check/check_passed" AND metric.label.check_id="luyentap-check2-real-id"',
  );

  // gha-custom metric mode maps Check 2/3 & Heartbeat to custom Cloud Monitoring metric types
  const ghaPlan = buildGcpMonitoringPlan({
    projectId: 'temp-a1437',
    canonicalOrigin: 'https://hocthem.net',
    syntheticMetricMode: 'gha-custom',
  });
  assert.equal(ghaPlan.syntheticMetricMode, 'gha-custom');
  const ghaHeartbeat = ghaPlan.alertPolicies.find((p) => p.displayName === 'LuyenTap Synthetic Heartbeat Missing');
  assert.equal(ghaHeartbeat.conditions[0].conditionAbsent.filter, `metric.type="${GHA_CUSTOM_METRIC_TYPES.check2}"`);
  const ghaCheck3 = ghaPlan.alertPolicies.find((p) => p.sloId === 'slo3');
  assert.equal(ghaCheck3.conditions[0].conditionThreshold.filter, `metric.type="${GHA_CUSTOM_METRIC_TYPES.check3}"`);

  // Regime A alerting & dormant burn-rate alerts
  assert.equal(plan.burnRateAlertsActive, false);
  assert.equal(REGIME_A_ALERTING.burnRateAlertsActive, false);
  assert.equal(REGIME_A_ALERTING.owner, 'iamhuwng');
  assert.equal(REGIME_A_ALERTING.timezone, 'Asia/Ho_Chi_Minh');
  assert.equal(REGIME_A_ALERTING.businessHours.start, '07:00');
  assert.equal(REGIME_A_ALERTING.businessHours.end, '22:00');
  assert.deepEqual(REGIME_A_ALERTING.overnight.channels, ['email_only']);
  assert.equal(REGIME_A_ALERTING.overnight.pagingEnabled, false);

  // Sentry Metric Alert spec
  assert.equal(SENTRY_METRIC_ALERT_SPEC.tierRequired, 'team');
  assert.equal(SENTRY_METRIC_ALERT_SPEC.dataset, 'errors');
  assert.equal(SENTRY_METRIC_ALERT_SPEC.aggregate, 'count()');
  assert.equal(
    SENTRY_METRIC_ALERT_SPEC.query,
    'event.type:error environment:production action:attempt_submit outcome:failure',
  );
  assert.equal(SENTRY_METRIC_ALERT_SPEC.timeWindowMinutes, 15);
  assert.equal(SENTRY_METRIC_ALERT_SPEC.criticalThreshold, 3);

  // Spend caps & CLI argument guard
  assert.deepEqual(plan.budgetAlertsUsd, [15, 30, 45]);
  assert.equal(plan.hardMonthlySpendCapUsd, 50);
  assert.throws(() => parseMonitoringArgs([]), /--dry-run/u);
  const parsedMon = parseMonitoringArgs([
    '--dry-run',
    '--check2-id',
    'c2-id',
    '--check3-id',
    'c3-id',
    '--synthetic-metric-mode',
    'gha-custom',
  ]);
  assert.equal(parsedMon.dryRun, true);
  assert.equal(parsedMon.check2Id, 'c2-id');
  assert.equal(parsedMon.check3Id, 'c3-id');
  assert.equal(parsedMon.syntheticMetricMode, 'gha-custom');
  assert.throws(
    () => parseMonitoringArgs(['--dry-run', '--synthetic-metric-mode', 'invalid']),
    /Unsupported --synthetic-metric-mode/u,
  );
  assert.equal(parseSyntheticsArgs(['--check', '1b']).check, '1b');
  assert.throws(() => parseSyntheticsArgs(['--check', '9']), /Unsupported --check/u);
});

test('synthetics-shadow workflow enforces scheduled 10m soak, workflow_dispatch, job-scoped OIDC permissions, origin allowlist, failure output preservation, and zero hardcoded credentials', () => {
  const workflowPath = path.join(repoRoot, '.github/workflows/synthetics-shadow.yml');
  const yaml = readFileSync(workflowPath, 'utf8');

  assert.match(yaml, /^name: Synthetics Shadow Probe$/mu);
  assert.match(yaml, /^on:\r?\n  schedule:\r?\n[\s\S]*?- cron: '\*\/10 \* \* \* \*'\r?\n  workflow_dispatch:/mu);
  assert.match(yaml, /^permissions:\r?\n  contents: read\r?\n\r?\nconcurrency:/mu);
  assert.match(yaml, /authenticated-shadow-probe:[\s\S]*?github\.event_name == 'schedule' && github\.ref == 'refs\/heads\/main'/u);
  assert.match(yaml, /authenticated-shadow-probe:[\s\S]*?runs-on: ubuntu-24\.04/u);
  assert.match(yaml, /authenticated-shadow-probe:[\s\S]*?permissions:\r?\n      contents: read\r?\n      id-token: write/u);
  assert.match(yaml, /target_origin:[\s\S]*?default: 'https:\/\/hocthem\.net'\r?\n        type: choice\r?\n        options:\r?\n          - 'https:\/\/hocthem\.net'\r?\n          - 'https:\/\/kahut1\.web\.app'/u);
  assert.match(yaml, /ORIGIN: \$\{\{ github\.event_name == 'schedule' && 'https:\/\/hocthem\.net' \|\| inputs\.target_origin \}\}/u);
  assert.match(yaml, /group: luyentap-synthetics-shadow/u);
  assert.match(yaml, /cancel-in-progress: false/u);
  assert.match(yaml, /node scripts\/observability\/synthetics\.mjs --check "\$CHECK" --origin "\$ORIGIN" > "\$out_file" \|\| status=\$\?/u);
  assert.match(yaml, /node scripts\/observability\/synthetics\.mjs --check "\$target_check" --origin "\$ORIGIN" > "\$out_file" \|\| probe_status=\$\?/u);
  assert.match(yaml, /for probe in 1 2 3; do/u);
  assert.match(yaml, /name: production-maintenance/u);
  assert.match(yaml, /google-github-actions\/auth@v2/u);
  assert.match(yaml, /secrets\.SYNTHETIC_STUDENT_EMAIL/u);
  assert.match(yaml, /secrets\.SYNTHETIC_STUDENT_PASSWORD/u);
  assert.doesNotMatch(yaml, /contents:\s*write|packages:\s*write/u);
  assert.doesNotMatch(yaml, /AIza[0-9A-Za-z_-]{20,}|BEGIN PRIVATE KEY|ghp_[0-9A-Za-z]{20,}/u);
});
