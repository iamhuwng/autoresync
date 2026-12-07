import { access, mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempDir = path.join(repoRoot, 'cloudflare', 'tmp');
const configPath = path.join(tempDir, 'wrangler.local.book-source.jsonc');
const entryPath = path.join(tempDir, 'worker.local.js');
const varsPath = path.join(tempDir, '.dev.vars');
const localViteOrigin = process.env.LOCAL_VITE_ORIGIN || 'http://localhost:5173';

const localEntry = `import { createUploadWorker } from '../worker.js';
import { identityFromFirebaseClaims } from '../src/upload-worker/firebase-verification.js';
import { deliverHomeworkNotice } from '../homework-notification.ts';
import { fields as decodeFirestoreFields } from '../notification-firestore-bridge.ts';

const decode = (segment) => JSON.parse(atob(segment.replace(/-/gu, '+').replace(/_/gu, '/') + '==='.slice((segment.length + 3) % 4)));
const localFirebaseVerifier = {
  async verifyAuthorizationHeader(header, env) {
    if (env.LOCAL_EMULATOR_AUTH !== 'true' || env.FIREBASE_PROJECT_ID !== 'demo-luyentap-local') return { valid: false };
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return { valid: false };
    try {
      const token = header.slice(7).trim();
      const [encodedHeader, encodedPayload] = token.split('.');
      const parsedHeader = decode(encodedHeader);
      const payload = decode(encodedPayload);
      const now = Math.floor(Date.now() / 1000);
      if (parsedHeader?.alg !== 'none' || payload?.aud !== env.FIREBASE_PROJECT_ID || payload?.iss !== 'https://securetoken.google.com/' + env.FIREBASE_PROJECT_ID || typeof payload.sub !== 'string' || !payload.sub || !Number.isFinite(payload.exp) || payload.exp <= now) return { valid: false };
      return identityFromFirebaseClaims(payload);
    } catch { return { valid: false }; }
  },
};
const LOCAL_NOTICE_ORIGINS = new Set(['http://localhost:5173', 'http://localhost:5174']);
const localCorsHeaders = (request) => {
  const origin = request.headers.get('Origin');
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (origin && LOCAL_NOTICE_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
  }
  return headers;
};
const handleLocalHomeworkEvents = async (request, env) => {
  const headers = localCorsHeaders(request);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return new Response(JSON.stringify({ status: 'method_denied' }), { status: 405, headers });
  const auth = await localFirebaseVerifier.verifyAuthorizationHeader(request.headers.get('Authorization'), env);
  if (!auth.valid || !auth.uid) return new Response(JSON.stringify({ status: 'unauthenticated' }), { status: 401, headers });
  try {
    const body = await request.json();
    const fsOrigin = env.FIRESTORE_EMULATOR_URL || 'http://localhost:8080';
    const dbBase = new URL(env.FIREBASE_DB_URL);
    const rtdbFor = (p, shallow = false) => {
      const u = new URL(dbBase.toString());
      u.pathname = '/' + p.split('/').filter(Boolean).map(encodeURIComponent).join('/') + '.json';
      if (shallow) u.searchParams.set('shallow', 'true');
      return u.toString();
    };
    const status = await deliverHomeworkNotice({
      kind: body.kind,
      eventId: body.eventId,
      studentId: body.studentId,
      actorUid: auth.uid,
      readSource: async (collection, id) => {
        const res = await fetch(fsOrigin + '/v1/projects/' + encodeURIComponent(env.FIREBASE_PROJECT_ID) + '/databases/(default)/documents/' + collection + '/' + encodeURIComponent(id), {
          headers: { Authorization: 'Bearer owner' },
        });
        if (res.status === 404) return { data: {}, exists: false };
        if (!res.ok) throw new Error('homework_unknown');
        const doc = await res.json();
        return { data: decodeFirestoreFields(doc.fields), createTime: doc.createTime, exists: true };
      },
      database: async () => ({
        async read(p, shallow = false) {
          const res = await fetch(rtdbFor(p, shallow), { headers: { Authorization: 'Bearer owner' } });
          return res.ok ? res.json() : null;
        },
        async create(p, value) {
          const existing = await fetch(rtdbFor(p), { headers: { Authorization: 'Bearer owner' } });
          if (existing.ok && (await existing.json()) !== null) return false;
          const put = await fetch(rtdbFor(p), {
            method: 'PUT',
            headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
            body: JSON.stringify(value),
          });
          return put.ok;
        },
      }),
    });
    return new Response(JSON.stringify({ status }), { status: 200, headers });
  } catch (err) {
    return new Response(JSON.stringify({ status: err instanceof Error ? err.message : 'homework_unknown' }), { status: 400, headers });
  }
};
const worker = createUploadWorker({ firebaseVerifier: localFirebaseVerifier });
export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/events') return handleLocalHomeworkEvents(request, env);
    return worker.fetch(request, { ...env, UPLOAD_RATE_LIMITER: env.BOOK_ROUTE_RATE_LIMITER }, ctx);
  },
};
export { UploadGrantReplayLedger } from '../src/upload-worker/upload-grant-replay-ledger.js';
`;

const localConfig = `{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "luyentap-book-source-local",
  "main": "worker.local.js",
  "compatibility_date": "2026-06-24",
  "compatibility_flags": ["nodejs_compat"],
  "workers_dev": true,
  "preview_urls": false,
  "r2_buckets": [{ "binding": "R2_BUCKET", "bucket_name": "local-book-covers" }, { "binding": "LISTENING_AUDIO_BUCKET", "bucket_name": "local-listening-audio-private" }],
  "durable_objects": { "bindings": [{ "name": "UPLOAD_GRANT_REPLAY_LEDGER", "class_name": "UploadGrantReplayLedger" }] },
  "migrations": [{ "tag": "local-v1", "new_sqlite_classes": ["UploadGrantReplayLedger"] }],
  "ratelimits": [{ "name": "BOOK_ROUTE_RATE_LIMITER", "namespace_id": "205512", "simple": { "limit": 30, "period": 60 } }],
  "vars": {
    "FIREBASE_PROJECT_ID": "demo-luyentap-local",
    "FIREBASE_DB_URL": "http://localhost:9000?ns=demo-luyentap-local",
    "FIRESTORE_EMULATOR_URL": "http://localhost:8080",
    "LOCAL_EMULATOR_AUTH": "true",
    "STUDENT_AUTH_ROUTES_ENABLED": "enabled",
    "STUDENT_AUTH_ALLOWED_ORIGINS": ${JSON.stringify(localViteOrigin)},
    "BOOK_SOURCE_UPLOAD_ACCOUNT_ID": "book_b2_primary",
    "BOOK_SOURCE_UPLOAD_SERVICE_IDENTITY": "book-source-worker-runtime@demo-luyentap-local.iam.gserviceaccount.com",
    "BOOK_SUBMISSION_ROUTES_ENABLED": "enabled",
    "BOOK_SUBMISSION_SERVICE_IDENTITY": "book-source-worker-runtime@demo-luyentap-local.iam.gserviceaccount.com",
    "BOOK_SOURCE_CONTROL_ALLOWED_ORIGIN": ${JSON.stringify(localViteOrigin)},
    "BOOK_SOURCE_B2_PROVIDER_STATE": "enabled",
    "BOOK_SOURCE_B2_ENDPOINT": "https://s3.us-west-004.backblazeb2.com",
    "BOOK_SOURCE_B2_REGION": "us-west-004",
    "BOOK_SOURCE_B2_STORAGE_LOCATION_ID": "b2_book_primary",
    "BOOK_SOURCE_B2_PRIVATE_BUCKET_NAME": "bookpdf",
    "BOOK_SOURCE_B2_OBJECT_KEY_PREFIX": "book-source/prd0062-preview-20260729/"
  },
  "secrets": { "required": [
    "FIREBASE_WEB_API_KEY", "BOOK_SOURCE_UPLOAD_GOOGLE_SA_KEY",
    "BOOK_SUBMISSION_GOOGLE_SA_KEY",
    "BOOK_SOURCE_B2_PRIVATE_BUCKET_ID", "BOOK_SOURCE_B2_UPLOAD_APPLICATION_KEY_ID",
    "BOOK_SOURCE_B2_UPLOAD_APPLICATION_KEY", "BOOK_SOURCE_B2_METADATA_APPLICATION_KEY_ID",
    "BOOK_SOURCE_B2_METADATA_APPLICATION_KEY", "BOOK_SOURCE_B2_READ_APPLICATION_KEY_ID",
    "BOOK_SOURCE_B2_READ_APPLICATION_KEY"
  ]}
}`;

await mkdir(tempDir, { recursive: true });
await writeFile(entryPath, localEntry, 'utf8');
await writeFile(configPath, localConfig, 'utf8');
try {
  await access(varsPath);
} catch {
  console.error(`Missing ${varsPath}. Copy the reviewed local B2/Firebase secrets there; never commit it.`);
  process.exit(1);
}

const child = spawn(process.execPath, [path.join(repoRoot, 'scripts', 'tooling-where.mjs'), '--exec', 'cloudflare-wrangler', 'dev', '--config', configPath, '--local', '--local-protocol', 'http', '--port', '8787'], {
  cwd: repoRoot,
  env: process.env,
  stdio: 'inherit',
  windowsHide: true,
});
const stop = () => child.kill('SIGINT');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
