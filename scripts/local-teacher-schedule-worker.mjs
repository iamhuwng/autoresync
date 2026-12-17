import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

export const DEFAULT_LOCAL_PROJECT_ID = 'demo-luyentap-local';
export const DEFAULT_LOCAL_PORT = 8792;
export const PROTECTED_PROJECTS = new Set(['temp-a1437', 'luyentap-pdf-qa-20261021']);

const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/u;
const ALLOWED_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}$/u;
const VALID_UID = /^[A-Za-z0-9_-]{1,128}$/u;

export function validateLocalTeacherScheduleEnv(env = process.env) {
  if (env.LOCAL_EMULATOR_AUTH !== 'true') {
    throw new Error(
      '[local-teacher-schedule-worker] Refusing to start outside explicit local emulator mode (LOCAL_EMULATOR_AUTH=true required).',
    );
  }

  const projectId = typeof env.FIREBASE_PROJECT_ID === 'string' ? env.FIREBASE_PROJECT_ID.trim() : '';
  if (!projectId || PROTECTED_PROJECTS.has(projectId) || !projectId.startsWith('demo-')) {
    throw new Error(
      `[local-teacher-schedule-worker] Refusing to start for protected or non-demo FIREBASE_PROJECT_ID="${projectId || '<missing>'}".`,
    );
  }

  const rtdbHost = (env.FIREBASE_DATABASE_EMULATOR_HOST || 'localhost:9000').trim();
  const firestoreHost = (env.FIREBASE_FIRESTORE_EMULATOR_HOST || 'localhost:8080').trim();
  if (!LOOPBACK_HOST.test(rtdbHost) || !LOOPBACK_HOST.test(firestoreHost)) {
    throw new Error(
      '[local-teacher-schedule-worker] Refusing to start with non-loopback emulator hosts.',
    );
  }

  const port = Number(env.LOCAL_TEACHER_SCHEDULE_WORKER_PORT || DEFAULT_LOCAL_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(
      `[local-teacher-schedule-worker] Invalid LOCAL_TEACHER_SCHEDULE_WORKER_PORT="${env.LOCAL_TEACHER_SCHEDULE_WORKER_PORT}".`,
    );
  }

  return {
    projectId,
    rtdbHost,
    firestoreHost,
    rtdbUrl: `http://${rtdbHost}`,
    port,
  };
}

export function decodeEmulatorJwtUid(tokenOrHeader, expectedProjectId = DEFAULT_LOCAL_PROJECT_ID) {
  if (typeof tokenOrHeader !== 'string' || !tokenOrHeader.trim()) return null;
  const rawToken = tokenOrHeader.startsWith('Bearer ')
    ? tokenOrHeader.slice(7).trim()
    : tokenOrHeader.trim();
  const parts = rawToken.split('.');
  if (parts.length < 2) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (header.alg !== 'none') return null;
    if (payload.aud !== expectedProjectId) return null;
    const uid = payload.user_id || payload.sub;
    return typeof uid === 'string' && VALID_UID.test(uid) ? uid : null;
  } catch {
    return null;
  }
}

export function createLoopbackOnlyFetcher(config, baseFetch = fetch) {
  const allowedHosts = new Set([config.rtdbHost.toLowerCase(), config.firestoreHost.toLowerCase()]);

  return async function loopbackOnlyFetch(input, init) {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(rawUrl);

    if (parsed.protocol !== 'http:') {
      throw new Error(`[local-teacher-schedule-worker] Blocked non-HTTP outbound request: ${parsed.origin}`);
    }
    const isLoopbackHostname =
      parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1' || parsed.hostname === '[::1]';
    if (!isLoopbackHostname || !allowedHosts.has(parsed.host.toLowerCase())) {
      throw new Error(
        `[local-teacher-schedule-worker] Blocked non-emulator outbound request to ${parsed.origin} (allowed: ${[...allowedHosts].join(', ')})`,
      );
    }

    return baseFetch(input, init);
  };
}

let cachedWorkerModulePromise = null;

export async function loadCompiledTeacherScheduleWorker() {
  if (cachedWorkerModulePromise) return cachedWorkerModulePromise;

  cachedWorkerModulePromise = (async () => {
    const require = createRequire(path.join(repoRoot, 'package.json'));
    const esbuild = require('esbuild');

    const compiled = await esbuild.build({
      stdin: {
        contents: [
          "export { createTeacherScheduleWorker, tick } from './cloudflare/teacher-schedule-worker.ts';",
          "export { createFirebaseTeacherScheduleStore } from './cloudflare/teacher-schedule-store.ts';",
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

    const source = compiled.outputFiles[0].text;
    return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  })();

  return cachedWorkerModulePromise;
}

function corsHeadersForOrigin(origin) {
  const headers = {
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  };
  if (origin && ALLOWED_ORIGIN.test(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  } else {
    headers['Access-Control-Allow-Origin'] = '*';
  }
  return headers;
}

export async function createLocalTeacherScheduleServer(options = {}) {
  const config = validateLocalTeacherScheduleEnv(options.env ?? process.env);
  const mod = options.workerModule ?? (await loadCompiledTeacherScheduleWorker());
  const safeFetch = createLoopbackOnlyFetcher(config, options.fetchImpl ?? fetch);

  const workerEnv = {
    FIREBASE_PROJECT_ID: config.projectId,
    FIREBASE_DB_URL: config.rtdbUrl,
    FIREBASE_FIRESTORE_EMULATOR_HOST: config.firestoreHost,
    LOCAL_EMULATOR_AUTH: 'true',
    verifyTeacherToken: async (rawToken) => {
      const uid = decodeEmulatorJwtUid(rawToken, config.projectId);
      return uid ? { uid } : null;
    },
  };

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const url = new URL(req.url || '/', `http://localhost:${config.port || DEFAULT_LOCAL_PORT}`);

    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', ...corsHeadersForOrigin(origin) });
      res.end(
        JSON.stringify({
          status: 'ok',
          emulator: true,
          projectId: config.projectId,
          rtdbHost: config.rtdbHost,
          firestoreHost: config.firestoreHost,
        }),
      );
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeadersForOrigin(origin));
      res.end();
      return;
    }

    if (req.method === 'POST' && url.pathname === '/__tick') {
      try {
        const store = mod.createFirebaseTeacherScheduleStore(workerEnv, safeFetch);
        await mod.tick(store, Date.now());
        res.writeHead(200, { 'Content-Type': 'application/json', ...corsHeadersForOrigin(origin) });
        res.end(JSON.stringify({ status: 'ok', subrequestsUsed: store.budget?.used ?? 0 }));
      } catch (err) {
        res.writeHead(503, { 'Content-Type': 'application/json', ...corsHeadersForOrigin(origin) });
        res.end(JSON.stringify({ code: 'TICK_FAILED', message: err instanceof Error ? err.message : 'Tick failed' }));
      }
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    const MAX_BODY_BYTES = 256 * 1024;
    for await (const chunk of req) {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        res.writeHead(413, { 'Content-Type': 'application/json', ...corsHeadersForOrigin(origin) });
        res.end(JSON.stringify({ code: 'BODY_TOO_LARGE', message: 'Request body too large.' }));
        return;
      }
      chunks.push(chunk);
    }

    const bodyBuffer = Buffer.concat(chunks);
    const requestHeaders = new Headers();
    if (req.headers.authorization) requestHeaders.set('Authorization', req.headers.authorization);
    if (req.headers['content-type']) requestHeaders.set('Content-Type', req.headers['content-type']);

    const requestInit = {
      method: req.method || 'GET',
      headers: requestHeaders,
      ...(req.method && !['GET', 'HEAD'].includes(req.method) && bodyBuffer.length > 0
        ? { body: bodyBuffer }
        : {}),
    };

    const request = new Request(url.toString(), requestInit);
    const store = mod.createFirebaseTeacherScheduleStore(workerEnv, safeFetch);
    const worker = mod.createTeacherScheduleWorker({
      ...workerEnv,
      SCHEDULE_STORE: store,
    });

    const workerResponse = await worker.fetch(request);
    const responseHeaders = {
      ...corsHeadersForOrigin(origin),
      'Content-Type': workerResponse.headers.get('Content-Type') || 'application/json',
    };
    const responseText = await workerResponse.text();
    res.writeHead(workerResponse.status, responseHeaders);
    res.end(responseText);
  });

  return { server, config };
}

export async function startLocalTeacherScheduleWorker(options = {}) {
  const { server, config } = await createLocalTeacherScheduleServer(options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : config.port;
  return { server, config: { ...config, port: actualPort } };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  startLocalTeacherScheduleWorker()
    .then(({ config }) => {
      console.log(
        `[local-teacher-schedule-worker] Emulator-only schedule bridge listening on http://localhost:${config.port} (project=${config.projectId}, rtdb=${config.rtdbHost}, firestore=${config.firestoreHost})`,
      );
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
