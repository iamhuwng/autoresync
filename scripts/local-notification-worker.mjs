import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

const LOCAL_PROJECT_ID = 'demo-luyentap-local';
if (process.env.LOCAL_EMULATOR_AUTH !== 'true' || process.env.FIREBASE_PROJECT_ID !== LOCAL_PROJECT_ID) {
  console.error('[local-notification-worker] Refusing to start outside explicit local emulator mode (LOCAL_EMULATOR_AUTH=true, FIREBASE_PROJECT_ID=demo-luyentap-local).');
  process.exit(1);
}

const PORT = Number(process.env.LOCAL_NOTIFICATION_WORKER_PORT || 8790);
const RTDB_HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || 'localhost:9000';
const FIRESTORE_HOST = process.env.FIREBASE_FIRESTORE_EMULATOR_HOST || 'localhost:8080';
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1):\d{1,5}$/u;
if (!LOOPBACK_HOST.test(RTDB_HOST) || !LOOPBACK_HOST.test(FIRESTORE_HOST)) {
  console.error('[local-notification-worker] Refusing to start with non-loopback emulator hosts.');
  process.exit(1);
}
const ALLOWED_ORIGIN = /^http:\/\/localhost:517\d$|^http:\/\/localhost:518[0-2]$/u;

const require = createRequire(path.join(repoRoot, 'package.json'));
const esbuild = require('esbuild');

const compiled = await esbuild.build({
  stdin: {
    contents: [
      "export { buildRoute } from './src/constants/routes.ts';",
      "export * from './src/services/notificationTemplates.ts';",
      "export { deliverHomeworkNotice, HOMEWORK_KINDS } from './cloudflare/homework-notification.ts';",
      "export { deliverOrdinaryRtdbNotice, ORDINARY_RTDB_KINDS, validateOrdinaryRtdbEventPayload } from './cloudflare/ordinary-rtdb-notifications.ts';",
    ].join('\n'),
    resolveDir: repoRoot,
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
});

const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);

const row = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
const decodeField = (value) => {
  const data = row(value);
  if (!data) return undefined;
  if (typeof data.stringValue === 'string') return data.stringValue;
  if (typeof data.integerValue === 'string') return Number(data.integerValue);
  if (typeof data.doubleValue === 'number') return data.doubleValue;
  if (Object.hasOwn(data, 'nullValue')) return null;
  if (data.mapValue) return decodeFields(row(data.mapValue)?.fields);
  if (data.arrayValue) return (row(data.arrayValue)?.values ?? []).map(decodeField);
  if (typeof data.booleanValue === 'boolean') return data.booleanValue;
  return undefined;
};
const decodeFields = (value) => Object.fromEntries(Object.entries(row(value) ?? {}).map(([k, v]) => [k, decodeField(v)]));

function decodeEmulatorJwtUid(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (header.alg !== 'none') return null;
    if (payload.aud !== LOCAL_PROJECT_ID) return null;
    const uid = payload.user_id || payload.sub;
    return typeof uid === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(uid) ? uid : null;
  } catch {
    return null;
  }
}

function createEmulatorRtdb() {
  const base = `http://${RTDB_HOST}`;
  return {
    read: async (dbPath, shallow = false) => {
      const qs = new URLSearchParams({ ns: LOCAL_PROJECT_ID, access_token: 'owner' });
      if (shallow) qs.set('shallow', 'true');
      const res = await fetch(`${base}/${dbPath}.json?${qs}`);
      if (!res.ok) throw new Error('ordinary_unknown');
      return res.json();
    },
    create: async (dbPath, value) => {
      const qs = new URLSearchParams({ ns: LOCAL_PROJECT_ID, access_token: 'owner' });
      const res = await fetch(`${base}/${dbPath}.json?${qs}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-Match': 'null_etag' },
        body: JSON.stringify(value),
      });
      if (res.ok) return true;
      if (res.status === 412) return false;
      throw new Error('ordinary_unknown');
    },
  };
}

async function readFirestoreDoc(collection, id, mask, authHeader) {
  const query = new URLSearchParams();
  for (const fieldPath of mask) query.append('mask.fieldPaths', fieldPath);
  const res = await fetch(
    `http://${FIRESTORE_HOST}/v1/projects/${LOCAL_PROJECT_ID}/databases/(default)/documents/${collection}/${encodeURIComponent(id)}?${query}`,
    { headers: { Authorization: authHeader } },
  );
  if (res.status === 404) return { status: 404, exists: false, data: {} };
  if ([401, 403].includes(res.status)) return { status: res.status, exists: false, data: {} };
  if (!res.ok) throw new Error('firestore_read_failed');
  const document = row(await res.json());
  return { status: 200, exists: true, createTime: document?.createTime, name: document?.name, data: decodeFields(document?.fields) };
}

function sendJson(req, res, statusCode, body) {
  const origin = req.headers.origin;
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (origin && ALLOWED_ORIGIN.test(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);
  if (url.pathname === '/health') {
    sendJson(req, res, 200, { status: 'ok', emulator: true });
    return;
  }
  if (url.pathname !== '/events' || url.search) {
    sendJson(req, res, 404, { status: 'not_found' });
    return;
  }
  if (req.method === 'OPTIONS') {
    const origin = req.headers.origin;
    const headers = { Vary: 'Origin' };
    if (origin && ALLOWED_ORIGIN.test(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
      headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    }
    res.writeHead(204, headers);
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(req, res, 405, { status: 'method_denied' });
    return;
  }

  const authHeader = req.headers.authorization;
  const actorUid = decodeEmulatorJwtUid(authHeader);
  if (!actorUid) {
    sendJson(req, res, 401, { status: 'unauthenticated' });
    return;
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > 512) {
      sendJson(req, res, 413, { status: 'body_too_large' });
      return;
    }
    chunks.push(chunk);
  }
  let input = null;
  try {
    input = row(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch {
    input = null;
  }
  if (!input || typeof input.kind !== 'string') {
    sendJson(req, res, 400, { status: 'invalid_event' });
    return;
  }

  const db = createEmulatorRtdb();

  try {
    if (mod.ORDINARY_RTDB_KINDS.includes(input.kind)) {
      if (!mod.validateOrdinaryRtdbEventPayload(input)) {
        sendJson(req, res, 400, { status: 'invalid_event' });
        return;
      }
      const delivery = await mod.deliverOrdinaryRtdbNotice({
        payload: input,
        actorUid,
        database: async () => db,
      });
      console.log(JSON.stringify({ event: 'notification_event', kind: input.kind, outcome: delivery.status, status: delivery.httpStatus }));
      sendJson(req, res, delivery.httpStatus, { status: delivery.status, ...(delivery.outcomes ? { outcomes: delivery.outcomes } : {}) });
      return;
    }

    if (mod.HOMEWORK_KINDS.includes(input.kind)) {
      const status = await mod.deliverHomeworkNotice({
        kind: input.kind,
        eventId: input.eventId,
        studentId: input.studentId,
        actorUid,
        sourceRulesCutoff: '2020-01-01T00:00:00.000Z',
        readSource: async (collection, id, mask) => {
          const auth = collection === 'student_groups' ? 'Bearer owner' : authHeader;
          const docRes = await readFirestoreDoc(collection, id, mask, auth);
          if (docRes.status === 404 && input.kind === 'homework-reset' && collection === 'homework_submissions') {
            return { data: {}, exists: false };
          }
          if (docRes.status !== 200) throw new Error('homework_denied');
          return { data: docRes.data, createTime: docRes.createTime, exists: true };
        },
        database: async () => db,
      });
      console.log(JSON.stringify({ event: 'notification_event', kind: input.kind, outcome: status, status: 200 }));
      sendJson(req, res, 200, { status });
      return;
    }

    if (input.kind === 'writing-submitted-teacher' || input.kind === 'writing-submitted-student') {
      const eventId = String(input.eventId || '');
      const proofDoc = await readFirestoreDoc(
        'writing_notification_intents',
        eventId,
        ['eventId', 'kind', 'authorityRecordId', 'occurrenceId', 'actorUid', 'occurredAt', 'auditVersion'],
        authHeader,
      );
      if (proofDoc.status !== 200) {
        sendJson(req, res, proofDoc.status === 404 ? 404 : 403, { status: 'actor_denied' });
        return;
      }
      const proof = proofDoc.data;
      const sourceId = String(proof.authorityRecordId || '');
      if (proof.kind !== input.kind || proof.actorUid !== actorUid || !sourceId) {
        sendJson(req, res, 403, { status: 'proof_invalid' });
        return;
      }
      const sourceDoc = await readFirestoreDoc(
        'writing_submissions',
        sourceId,
        ['id', 'studentId', 'submittedAt', 'context.type', 'context.selectedTeacherId', 'context.classId', 'testMeta.testTitle'],
        authHeader,
      );
      if (sourceDoc.status !== 200) {
        sendJson(req, res, 403, { status: 'source_denied' });
        return;
      }
      const source = sourceDoc.data;
      const context = row(source.context);
      const testMeta = row(source.testMeta);
      const isTeacher = input.kind === 'writing-submitted-teacher';
      const recipient = isTeacher ? String(context?.selectedTeacherId || '') : String(source.studentId || '');
      if (!recipient) {
        sendJson(req, res, 403, { status: 'audience_invalid' });
        return;
      }
      if (await db.read('system_flags/restore_in_progress') === true) {
        console.log(JSON.stringify({ event: 'notification_event', kind: input.kind, outcome: 'restore_in_progress', status: 403 }));
        sendJson(req, res, 403, { status: 'restore_in_progress' });
        return;
      }
      const [resultTitle, studentDisplayName, studentName, resultStudentName] = await Promise.all([
        db.read(`test_results/${encodeURIComponent(sourceId)}/testTitle`),
        isTeacher ? db.read(`users/${encodeURIComponent(source.studentId)}/displayName`) : Promise.resolve(null),
        isTeacher ? db.read(`users/${encodeURIComponent(source.studentId)}/name`) : Promise.resolve(null),
        isTeacher ? db.read(`test_results/${encodeURIComponent(sourceId)}/studentName`) : Promise.resolve(null),
      ]);
      const notice = mod.buildCanonicalNotification({
        id: eventId,
        link: isTeacher
          ? mod.buildRoute('TEACHER_STUDENT_HISTORY', { studentId: String(source.studentId) })
          : mod.buildRoute('STUDENT_ACADEMIC_RECORD'),
        createdAt: Number(proof.occurredAt),
        template: isTeacher
          ? {
            kind: 'writing-submitted-teacher',
            studentName: mod.firstPersonName([studentDisplayName, studentName]),
            fallbackStudentName: resultStudentName,
            taskTitle: resultTitle,
            fallbackTaskTitle: testMeta?.testTitle,
          }
          : {
            kind: 'writing-submitted-student',
            taskTitle: resultTitle,
            fallbackTaskTitle: testMeta?.testTitle,
          },
      });
      if (!notice) {
        sendJson(req, res, 403, { status: 'notice_too_large' });
        return;
      }
      const inboxPath = `notifications/${encodeURIComponent(recipient)}/${encodeURIComponent(eventId)}`;
      if (await db.create(inboxPath, notice)) {
        console.log(JSON.stringify({ event: 'notification_event', kind: input.kind, outcome: 'created', status: 200 }));
        sendJson(req, res, 200, { status: 'created' });
        return;
      }
      const saved = row(await db.read(inboxPath));
      const replayed = mod.isCompatibleNotificationReplay(saved, notice, input.kind);
      sendJson(req, res, replayed ? 200 : 409, { status: replayed ? 'replayed' : 'conflict' });
      return;
    }

    sendJson(req, res, 400, { status: 'invalid_event' });
  } catch (error) {
    const code = error instanceof Error ? error.message : 'delivery_unknown';
    sendJson(req, res, code.endsWith('_denied') ? 403 : 503, { status: code });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[local-notification-worker] Emulator-only /events bridge listening on http://localhost:${PORT}`);
});
