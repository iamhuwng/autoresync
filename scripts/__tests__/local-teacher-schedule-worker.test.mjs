import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  createLocalTeacherScheduleServer,
  createLoopbackOnlyFetcher,
  decodeEmulatorJwtUid,
  startLocalTeacherScheduleWorker,
  validateLocalTeacherScheduleEnv,
} from '../local-teacher-schedule-worker.mjs';

function makeEmulatorJwt(payload, header = { alg: 'none', typ: 'JWT' }) {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${h}.${p}.`;
}

test('validateLocalTeacherScheduleEnv fails closed on protected projects, missing emulator flag, or non-loopback hosts', () => {
  // Missing LOCAL_EMULATOR_AUTH=true
  assert.throws(
    () =>
      validateLocalTeacherScheduleEnv({
        LOCAL_EMULATOR_AUTH: 'false',
        FIREBASE_PROJECT_ID: 'demo-luyentap-local',
        FIREBASE_DATABASE_EMULATOR_HOST: 'localhost:10204',
        FIREBASE_FIRESTORE_EMULATOR_HOST: 'localhost:10205',
      }),
    /LOCAL_EMULATOR_AUTH=true/u,
  );

  // Protected production and Spare QA projects
  for (const projectId of ['temp-a1437', 'luyentap-pdf-qa-20261021', 'prod-other', '']) {
    assert.throws(
      () =>
        validateLocalTeacherScheduleEnv({
          LOCAL_EMULATOR_AUTH: 'true',
          FIREBASE_PROJECT_ID: projectId,
          FIREBASE_DATABASE_EMULATOR_HOST: 'localhost:10204',
          FIREBASE_FIRESTORE_EMULATOR_HOST: 'localhost:10205',
        }),
      /protected or non-demo/u,
    );
  }

  // Non-loopback emulator hosts
  for (const badEnv of [
    {
      LOCAL_EMULATOR_AUTH: 'true',
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      FIREBASE_DATABASE_EMULATOR_HOST: 'temp-a1437-default-rtdb.firebaseio.com:443',
      FIREBASE_FIRESTORE_EMULATOR_HOST: 'localhost:10205',
    },
    {
      LOCAL_EMULATOR_AUTH: 'true',
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      FIREBASE_DATABASE_EMULATOR_HOST: 'localhost:10204',
      FIREBASE_FIRESTORE_EMULATOR_HOST: 'firestore.googleapis.com:443',
    },
  ]) {
    assert.throws(() => validateLocalTeacherScheduleEnv(badEnv), /non-loopback/u);
  }

  const valid = validateLocalTeacherScheduleEnv({
    LOCAL_EMULATOR_AUTH: 'true',
    FIREBASE_PROJECT_ID: 'demo-luyentap-local',
    FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:10204',
    FIREBASE_FIRESTORE_EMULATOR_HOST: '127.0.0.1:10205',
    LOCAL_TEACHER_SCHEDULE_WORKER_PORT: '8792',
  });
  assert.equal(valid.projectId, 'demo-luyentap-local');
  assert.equal(valid.rtdbUrl, 'http://127.0.0.1:10204');
  assert.equal(valid.port, 8792);
});

test('decodeEmulatorJwtUid accepts only unsigned emulator tokens for the local project', () => {
  const validToken = makeEmulatorJwt({ aud: 'demo-luyentap-local', sub: 'teacher_1' });
  assert.equal(decodeEmulatorJwtUid(`Bearer ${validToken}`, 'demo-luyentap-local'), 'teacher_1');
  assert.equal(decodeEmulatorJwtUid(validToken, 'demo-luyentap-local'), 'teacher_1');

  // Wrong audience
  const wrongAud = makeEmulatorJwt({ aud: 'temp-a1437', sub: 'teacher_1' });
  assert.equal(decodeEmulatorJwtUid(wrongAud, 'demo-luyentap-local'), null);

  // Signed alg rejected in emulator decoder
  const signedAlg = makeEmulatorJwt({ aud: 'demo-luyentap-local', sub: 'teacher_1' }, { alg: 'RS256', typ: 'JWT' });
  assert.equal(decodeEmulatorJwtUid(signedAlg, 'demo-luyentap-local'), null);
});

test('createLoopbackOnlyFetcher blocks oauth2.googleapis.com, firestore.googleapis.com, and any non-emulator host', async () => {
  const fetcher = createLoopbackOnlyFetcher(
    { rtdbHost: '127.0.0.1:10204', firestoreHost: '127.0.0.1:10205' },
    async () => Response.json({ ok: true }),
  );

  await assert.rejects(() => fetcher('https://oauth2.googleapis.com/token'), /Blocked non-HTTP/u);
  await assert.rejects(
    () => fetcher('https://firestore.googleapis.com/v1/projects/demo-luyentap-local/databases/(default)/documents:runQuery'),
    /Blocked non-HTTP/u,
  );
  await assert.rejects(() => fetcher('http://127.0.0.1:9999/other.json'), /Blocked non-emulator/u);

  const okRes = await fetcher('http://127.0.0.1:10204/users/t1.json?ns=demo-luyentap-local&access_token=owner');
  assert.equal(okRes.status, 200);
});

test('local teacher schedule worker serves requests strictly against loopback emulators with zero Google OAuth or firestore.googleapis.com calls', async () => {
  const outboundUrls = [];
  const rtdb = {
    users: {
      teacher1: { role: 'teacher', status: 'active', displayName: 'Ms Lan' },
      student1: { role: 'student', status: 'active', displayName: 'An' },
    },
    classes: {},
    game_sessions: {},
    teacher_schedules: { events: {} },
    system_flags: { restore_in_progress: false, restore_epoch: 1 },
  };

  function getByPath(root, segments) {
    let cur = root;
    for (const seg of segments) {
      if (cur == null || typeof cur !== 'object') return null;
      cur = cur[seg];
    }
    return cur ?? null;
  }

  function setByPath(root, segments, value) {
    if (segments.length === 0) return;
    let cur = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const key = segments[i];
      if (!cur[key] || typeof cur[key] !== 'object') cur[key] = {};
      cur = cur[key];
    }
    const last = segments[segments.length - 1];
    if (value === null || value === undefined) {
      delete cur[last];
    } else {
      cur[last] = structuredClone(value);
    }
  }

  // Mock loopback RTDB + Firestore emulator HTTP server
  const emulatorServer = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString('utf8');

    // Firestore runQuery endpoint
    if (reqUrl.pathname.endsWith(':runQuery')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([]));
      return;
    }

    // RTDB REST endpoint
    const cleanPath = reqUrl.pathname.replace(/^\/+/u, '').replace(/\.json$/u, '');
    const segments = cleanPath ? cleanPath.split('/').map(decodeURIComponent) : [];

    if (req.method === 'GET') {
      const value = getByPath(rtdb, segments);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        ETag: 'emu-etag-1',
      });
      res.end(JSON.stringify(value));
      return;
    }

    if (req.method === 'PUT') {
      const ifMatch = req.headers['if-match'];
      const current = getByPath(rtdb, segments);
      if (ifMatch === 'null_etag' && current !== null) {
        res.writeHead(412);
        res.end();
        return;
      }
      setByPath(rtdb, segments, bodyText ? JSON.parse(bodyText) : null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(bodyText || 'null');
      return;
    }

    if (req.method === 'PATCH') {
      const updates = bodyText ? JSON.parse(bodyText) : {};
      for (const [key, val] of Object.entries(updates)) {
        setByPath(rtdb, key.split('/').filter(Boolean), val);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(updates));
      return;
    }

    res.writeHead(405);
    res.end();
  });

  await new Promise((resolve) => emulatorServer.listen(0, '127.0.0.1', resolve));
  const emuPort = emulatorServer.address().port;
  const emuHost = `127.0.0.1:${emuPort}`;

  const spyFetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    outboundUrls.push(rawUrl);
    return fetch(input, init);
  };

  const { server, config } = await startLocalTeacherScheduleWorker({
    env: {
      LOCAL_EMULATOR_AUTH: 'true',
      FIREBASE_PROJECT_ID: 'demo-luyentap-local',
      FIREBASE_DATABASE_EMULATOR_HOST: emuHost,
      FIREBASE_FIRESTORE_EMULATOR_HOST: emuHost,
      LOCAL_TEACHER_SCHEDULE_WORKER_PORT: '0',
    },
    fetchImpl: spyFetch,
  });

  try {
    const baseUrl = `http://127.0.0.1:${config.port}`;
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), {
      status: 'ok',
      emulator: true,
      projectId: 'demo-luyentap-local',
      rtdbHost: emuHost,
      firestoreHost: emuHost,
    });

    const teacherJwt = makeEmulatorJwt({ aud: 'demo-luyentap-local', sub: 'teacher1' });
    const createRes = await fetch(`${baseUrl}/schedule/classes/create`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${teacherJwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operationId: 'op-local-1',
        classCode: 'EMU101',
        name: 'IELTS Local',
        term: { startDate: '2030-01-06', endDate: '2030-01-20' },
        schedule: {
          slots: [{ slotId: 'slot-1', weekdays: [1, 3], startMinute: 540, durationMinutes: 90 }],
        },
        settings: { maxStudents: 30, allowLateJoin: true, requireEmail: false },
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.classCode, 'EMU101');
    assert.equal(created.scheduleRevision, 1);

    const getRes = await fetch(`${baseUrl}/schedule/classes/EMU101`, {
      headers: { Authorization: `Bearer ${teacherJwt}` },
    });
    assert.equal(getRes.status, 200);
    const details = await getRes.json();
    assert.equal(details.classId, 'EMU101');
    assert.equal(details.slots.length, 1);

    // Trigger /__tick and ensure it runs cleanly without remote calls
    const tickRes = await fetch(`${baseUrl}/__tick`, { method: 'POST' });
    assert.equal(tickRes.status, 200);

    // Assert ZERO calls to Google OAuth or production Firestore or any non-loopback host!
    assert(outboundUrls.length > 0, 'Expected emulator calls to be recorded');
    for (const url of outboundUrls) {
      assert(!url.includes('oauth2.googleapis.com'), `Unexpected Google OAuth call: ${url}`);
      assert(!url.includes('firestore.googleapis.com'), `Unexpected cloud Firestore call: ${url}`);
      assert(url.startsWith(`http://${emuHost}/`), `Unexpected non-emulator URL: ${url}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => emulatorServer.close(resolve));
  }
});

test('createLocalTeacherScheduleServer refuses to initialize for temp-a1437', async () => {
  await assert.rejects(
    () =>
      createLocalTeacherScheduleServer({
        env: {
          LOCAL_EMULATOR_AUTH: 'true',
          FIREBASE_PROJECT_ID: 'temp-a1437',
          FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:10204',
          FIREBASE_FIRESTORE_EMULATOR_HOST: '127.0.0.1:10205',
        },
      }),
    /protected or non-demo/u,
  );
});
