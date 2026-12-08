import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createFirebaseVerifier } from '../cloudflare/src/upload-worker/firebase-verification.js';
import {
  PILOT_DESTINATION_ALLOWLIST,
  validatePilotDestinationAllowlist,
} from './pilot-destination-allowlist.mjs';
import {
  assertZaloDisposableProject,
  zaloDisposableDatabaseUrl,
  zaloDisposableFirebaseProject,
} from './zalo-disposable-config.mjs';
import { createLocalHomeworkAssignmentHandler } from './local-homework-assignment-bridge.mjs';

const execFileAsync = promisify(execFile);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

const TARGET_PROJECT = assertZaloDisposableProject(
  process.env.FIREBASE_PROJECT_ID || zaloDisposableFirebaseProject,
  'local-external-notification-worker FIREBASE_PROJECT_ID',
);
const firebaseVerifier = createFirebaseVerifier();

function createLocalCredentialStore(engine) {
  const owners = new Map();
  const claims = new Map();
  const indexes = new Map();
  const cipher = engine.createZaloEnvelopeCipher({
    environment: 'local',
    storeOrigin: 'https://local-zalo-credential-store.invalid',
    keyring: engine.parseZaloKeyring(JSON.stringify({
      environment: 'local',
      active: 'local',
      keys: { local: randomBytes(32).toString('base64') },
    }), 'local'),
  });

  function readOwner(teacherId) {
    const value = owners.get(teacherId) ?? { generation: 0 };
    return { value, etag: String(value.generation) };
  }

  return {
    async readOwner(teacherId) {
      return readOwner(teacherId);
    },
    async replaceOwner(teacherId, previous, next) {
      if (readOwner(teacherId).etag !== previous.etag || next.generation !== previous.value.generation + 1) {
        throw new engine.ZaloCredentialStoreError('ZALO_CREDENTIAL_GENERATION_CONFLICT');
      }
      owners.set(teacherId, next);
    },
    async readBotIdClaim(botId) {
      const value = claims.get(botId) ?? null;
      return { value, etag: value?.connectionId ?? 'null_etag' };
    },
    async reserveBotId(claim) {
      if (claims.has(claim.providerBotId)) return false;
      claims.set(claim.providerBotId, claim);
      return true;
    },
    async releaseBotIdClaim(botId, connectionId) {
      return claims.get(botId)?.connectionId === connectionId && claims.delete(botId);
    },
    async readConnectionIndex(connectionId) {
      return indexes.get(connectionId) ?? null;
    },
    async writeConnectionIndex(record) {
      indexes.set(record.connectionId, record);
    },
    sealBotToken: cipher.seal,
    openBotToken: cipher.open,
  };
}

function createCachedGcloudTokenProvider() {
  let cachedToken = '';
  let expiresAt = 0;
  const TTL_MS = 45 * 60 * 1000;

  return async function getAccessToken() {
    const envToken = String(process.env.FIREBASE_RTDB_ACCESS_TOKEN ?? '').trim();
    if (envToken) return envToken;
    const now = Date.now();
    if (cachedToken && now < expiresAt) return cachedToken;

    const { stdout } = await execFileAsync('gcloud', ['auth', 'print-access-token'], {
      shell: process.platform === 'win32',
      timeout: 15_000,
    });
    const token = String(stdout ?? '').trim();
    if (!token) {
      throw new Error('gcloud auth print-access-token returned an empty token.');
    }
    cachedToken = token;
    expiresAt = now + TTL_MS;
    return token;
  };
}

export async function verifyFirebaseIdToken(
  idToken,
  getAccessToken,
  { fetchImpl = fetch, verifyToken = firebaseVerifier.verifyToken } = {},
) {
  const identity = await verifyToken(idToken, { FIREBASE_PROJECT_ID: TARGET_PROJECT });
  if (!identity.valid || !/^[A-Za-z0-9_-]{1,128}$/u.test(identity.uid)) return null;

  const accessToken = await getAccessToken();
  const lookupRes = await fetchImpl(
    `https://identitytoolkit.googleapis.com/v1/projects/${TARGET_PROJECT}/accounts:lookup`,
    {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'x-goog-user-project': TARGET_PROJECT,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ idToken }),
    },
  );
  if (!lookupRes.ok) return null;
  const lookupData = await lookupRes.json();
  const user = Array.isArray(lookupData?.users)
    ? lookupData.users.find(account => account.localId === identity.uid)
    : null;
  if (!user || user.disabled === true) return null;

  const roleRes = await fetchImpl(`${zaloDisposableDatabaseUrl}/users/${identity.uid}/role.json`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: 'error',
  });
  if (!roleRes.ok) return null;
  const role = await roleRes.json();
  if (!['teacher', 'student', 'super_admin'].includes(role)) return null;
  return { uid: identity.uid, role, email: typeof user.email === 'string' ? user.email : undefined };
}

function createServer(handleRequest, port, maxRequestBodyBytes) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://localhost:${port}`);
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          for (const item of value) headers.append(key, item);
        } else if (typeof value === 'string') {
          headers.set(key, value);
        }
      }

      let body;
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
        const chunks = [];
        let totalBytes = 0;
        for await (const chunk of req) {
          totalBytes += chunk.length;
          if (totalBytes > maxRequestBodyBytes) {
            res.writeHead(413, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ status: 'error', code: 'BODY_TOO_LARGE' }));
            return;
          }
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
      }

      const webRequest = new Request(url.toString(), {
        method: req.method,
        headers,
        body,
      });
      const webResponse = await handleRequest(webRequest);

      const responseHeaders = {};
      webResponse.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });
      res.writeHead(webResponse.status, responseHeaders);
      const responseBuffer = Buffer.from(await webResponse.arrayBuffer());
      res.end(responseBuffer);
    } catch {
      res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          status: 'error',
          code: 'WORKER_BRIDGE_ERROR',
          error: 'Internal worker bridge error.',
        }),
      );
    }
  });
}

export async function createLocalExternalNotificationServer(port, {
  getAccessToken = createCachedGcloudTokenProvider(),
  authenticate = (request) => authenticateRequest(request, getAccessToken),
  webhookBaseUrl = process.env.ZALO_WEBHOOK_BASE_URL ?? '',
} = {}) {
  const allowlist = validatePilotDestinationAllowlist(PILOT_DESTINATION_ALLOWLIST);
  const require = createRequire(path.join(repoRoot, 'package.json'));
  const esbuild = require('esbuild');

  const compiled = await esbuild.build({
    entryPoints: [path.join(repoRoot, 'cloudflare/external-notifications/index.ts')],
    tsconfig: path.join(repoRoot, 'tsconfig.json'),
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
  });

  const engine = await import(
    `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`
  );

  const store = engine.createFirebaseRtdbExternalNotificationStore({
    projectId: TARGET_PROJECT,
    databaseUrl: zaloDisposableDatabaseUrl,
    getAccessToken,
  });

  const emailAdapter = engine.createPilotEmailAdapter({
    allowlist,
    writeOutbox: (outboxId, record) => store.writePilotEmailOutbox(outboxId, record),
  });

  const service = engine.createExternalNotificationService({
    store,
    credentialStore: createLocalCredentialStore(engine),
    webhookBaseUrl,
    runtimeMode: 'disposable-spare',
    allowlist,
    emailAdapter,
  });

  const handleExternalNotifications = engine.createExternalNotificationHttpHandler({
    service,
    authenticate,
  });

  const handleLocalHomeworkAssignment = createLocalHomeworkAssignmentHandler({
    projectId: TARGET_PROJECT,
    databaseUrl: zaloDisposableDatabaseUrl,
    authenticate,
    getAccessToken,
  });

  const handleRequest = async (request) => {
    const url = new URL(request.url);
    if (url.pathname === '/api/homework/assignments') {
      const origin = request.headers.get('origin');
      const corsHeaders = { Vary: 'Origin' };
      if (origin && engine.ZALO_ISOLATED_CORS_ORIGIN_PATTERN.test(origin)) {
        corsHeaders['Access-Control-Allow-Origin'] = origin;
        corsHeaders['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
        corsHeaders['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
      }
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
      if (request.method === 'POST') return handleLocalHomeworkAssignment(request, corsHeaders);
    }
    return handleExternalNotifications(request);
  };

  return createServer(handleRequest, port, engine.MAX_REQUEST_BODY_BYTES);
}

async function authenticateRequest(request, getAccessToken) {
  const authHeader = request.headers.get('authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;
  return verifyFirebaseIdToken(idToken, getAccessToken);
}

async function main() {
  const port = Number(process.env.LOCAL_EXTERNAL_NOTIFICATION_PORT || 8791);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Invalid LOCAL_EXTERNAL_NOTIFICATION_PORT.');
  }
  const server = await createLocalExternalNotificationServer(port);
  server.listen(port, '127.0.0.1', () => {
    console.log(
      `[local-external-notification-worker] Listening on http://localhost:${port} (project=${TARGET_PROJECT}, mode=byo_teacher_bot)`,
    );
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
