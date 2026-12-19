import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { requiredProductionModes } from '../deploy-live.mjs';
import {
  spareBookSourceB2UploadOrigin,
  spareDevelopmentEnv,
  spareFeatureFlags,
  spareFirebaseProject,
  spareMediaOrigin,
  spareUploadWorker,
  spareAiGatewayWorker,
} from '../spare-dev-config.mjs';
import { allocateFreePort, finalizeSpareSourcemaps, parseSpareDevArgs, resolveSparePort, SPARE_AUTO_PORT_POOL } from '../spare-dev.mjs';
import spareViteConfig from '../spare-vite.config.mjs';
import { isLocalhostSpareOrigin } from '../release-spare-readback.mjs';

const spareBrowserConfig = {
  projectId: spareFirebaseProject,
  authDomain: `${spareFirebaseProject}.firebaseapp.com`,
  databaseURL: `https://${spareFirebaseProject}-default-rtdb.asia-southeast1.firebasedatabase.app`,
  storageBucket: `${spareFirebaseProject}.firebasestorage.app`,
  apiKey: 'fixture-key',
  appId: 'fixture-app',
  messagingSenderId: 'fixture-sender',
};

test('spare development replaces browser config, discards ambient Vite settings, and injects production feature flags', () => {
  const env = spareDevelopmentEnv(spareBrowserConfig, {
    PATH: 'native',
    VITE_FIREBASE_PROJECT_ID: 'temp-a1437',
    VITE_STUDENT_AGENDA_WORKER_URL: 'https://luyentap-student-agenda.iamhuwng.workers.dev',
    VITE_RESULT_HANDLE_WORKER_URL: 'https://luyentap-result-handles.iamhuwng.workers.dev',
    vite_homework_notification_url: 'https://production.invalid',
    VITE_FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099',
    VITE_READING_V2_ROLLOUT_MODE: 'off',
    VITE_MATERIAL_BOOKS: 'disabled',
    VITE_BOOK_ACTIVITY_CREATE_PRESENTATION: 'enabled',
  });
  assert.equal(env.PATH, 'native');
  assert.equal(env.VITE_FIREBASE_PROJECT_ID, spareFirebaseProject);
  assert.equal(env.VITE_R2_UPLOAD_WORKER_URL, spareUploadWorker);
  assert.equal(env.VITE_STUDENT_AGENDA_WORKER_URL, 'https://luyentap-student-agenda-spare.iamhuwng.workers.dev');
  assert.equal(env.VITE_RESULT_HANDLE_WORKER_URL, 'https://luyentap-result-handles-spare.iamhuwng.workers.dev');
  assert.equal(env.VITE_THCS_GEMMA_WORKER_URL, spareAiGatewayWorker);
  assert.equal(env.VITE_R2_PUBLIC_ORIGIN, spareMediaOrigin);
  assert.equal(env.vite_homework_notification_url, undefined);
  assert.equal(env.VITE_FIREBASE_AUTH_EMULATOR_HOST, undefined);
  assert.deepEqual(spareFeatureFlags, {
    ...requiredProductionModes,
    VITE_HOMEWORK_SERVER_AUTHORITY: 'enabled',
    VITE_BOOK_ACTIVITY_CREATE_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_PUBLISH_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_LAUNCH_DELIVERY_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_MUTATION_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_EVALUATION_PRESENTATION: 'enabled',
    VITE_BOOK_COURSE_PLACEMENT_PRESENTATION: 'enabled',
  });
  for (const [key, value] of Object.entries(spareFeatureFlags)) {
    assert.equal(env[key], value, `${key} should match spare mode ${value}`);
  }
  for (const gate of [
    'VITE_BOOK_ACTIVITY_CREATE_PRESENTATION',
    'VITE_BOOK_ACTIVITY_PUBLISH_PRESENTATION',
    'VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION',
    'VITE_BOOK_ACTIVITY_LAUNCH_DELIVERY_PRESENTATION',
    'VITE_BOOK_ACTIVITY_MUTATION_PRESENTATION',
    'VITE_BOOK_ACTIVITY_EVALUATION_PRESENTATION',
    'VITE_BOOK_COURSE_PLACEMENT_PRESENTATION',
  ]) {
    assert.equal(requiredProductionModes[gate], 'enabled', `${gate} must be enabled for Book PDF V1 production rollout`);
  }
  assert.equal(env.VITE_READING_V2_ROLLOUT_MODE, 'public');
  assert.equal(env.VITE_READING_V2_PASSAGE_ASSET_LOBBY_VISIBILITY, 'opt-in');
  assert.equal(env.VITE_READING_PASSAGE_LIBRARY, 'enabled');
  assert.equal(env.VITE_READING_PASSAGE_HOMEWORK, 'enabled');
  assert.equal(env.VITE_MATERIAL_BOOKS, 'enabled');
  assert.equal(env.VITE_MATERIAL_BOOK_EDITOR, 'enabled');
  assert.equal(env.VITE_BOOK_ACTIVITY_CREATE_PRESENTATION, 'enabled');
  assert.equal(env.VITE_BOOK_ACTIVITY_PUBLISH_PRESENTATION, 'enabled');
  assert.equal(env.VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION, 'enabled');
  assert.equal(env.VITE_BOOK_ACTIVITY_LAUNCH_DELIVERY_PRESENTATION, 'enabled');
  assert.equal(env.VITE_BOOK_ACTIVITY_MUTATION_PRESENTATION, 'enabled');
  assert.equal(env.VITE_BOOK_ACTIVITY_EVALUATION_PRESENTATION, 'enabled');
  assert.equal(env.VITE_BOOK_COURSE_PLACEMENT_PRESENTATION, 'enabled');
  assert.equal(env.VITE_BOOK_SOURCE_CONTROL_WORKER_URL, spareUploadWorker);
  assert.equal(env.VITE_BOOK_ASSEMBLY_WORKER_URL, spareUploadWorker);
  assert.equal(env.VITE_BOOK_DELIVERY_WORKER_URL, spareUploadWorker);
  assert.equal(env.VITE_BOOK_HOMEWORK_WORKER_URL, spareUploadWorker);
  assert.equal(env.VITE_BOOK_RUNTIME_WORKER_URL, spareUploadWorker);
  assert.equal(env.VITE_BOOK_RESULT_WORKER_URL, spareUploadWorker);
  assert.equal(env.VITE_BOOK_EVALUATION_WORKER_URL, spareUploadWorker);
  assert.equal(env.VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN, spareBookSourceB2UploadOrigin);
  assert.equal(env.VITE_HOMEWORK_SERVER_AUTHORITY, 'enabled');

  const rollbackEnv = spareDevelopmentEnv(spareBrowserConfig, {
    LUYENTAP_SPARE_HOMEWORK_SERVER_AUTHORITY: 'disabled',
    VITE_INTEGRITY_FLUSH_INTERVAL_MS: '5000',
  });
  assert.equal(rollbackEnv.VITE_HOMEWORK_SERVER_AUTHORITY, 'disabled');
  assert.equal(rollbackEnv.VITE_INTEGRITY_FLUSH_INTERVAL_MS, '5000');
});

test('spare development refuses incomplete or mismatched Firebase metadata', () => {
  for (const override of [
    { projectId: 'temp-a1437' },
    { authDomain: 'kahut1.web.app' },
    { databaseURL: 'https://temp-a1437-default-rtdb.firebaseio.com' },
    { storageBucket: 'temp-a1437.appspot.com' },
    { appId: '' },
  ]) {
    assert.throws(() => spareDevelopmentEnv({ ...spareBrowserConfig, ...override }), /expected browser configuration/u);
  }
});

test('spare dev accepts whitelisted and auto ports while rejecting ports outside 5173-5182', async () => {
  assert.deepEqual(parseSpareDevArgs(['dev']), { operation: 'dev', portSpec: '5173' });
  assert.deepEqual(parseSpareDevArgs(['preview', '5174']), { operation: 'preview', portSpec: '5174' });
  assert.deepEqual(parseSpareDevArgs(['dev', '--port', '5182']), { operation: 'dev', portSpec: '5182' });
  assert.deepEqual(parseSpareDevArgs(['dev', '--port', 'auto']), { operation: 'dev', portSpec: 'auto' });
  assert.equal(await resolveSparePort('auto', async () => 5176), 5176);
  assert.equal(await resolveSparePort('5174'), 5174);
  for (const argv of [
    ['dev', '--port'],
    ['dev', '--port', '0'],
    ['dev', '--port', '05173'],
    ['dev', '--port', '5172'],
    ['dev', '--port', '5183'],
    ['dev', '--port', '3000'],
    ['dev', '--port', '43210'],
    ['dev', '--port', '65536'],
    ['dev', 'nope'],
    ['build', '--port', '5173'],
  ]) {
    assert.throws(() => parseSpareDevArgs(argv));
  }
  await assert.rejects(resolveSparePort('auto', async () => 43210), /5173-5182/u);
  for (const invalid of ['0', '05173', '5172', '5183', '3000', '43210', '65536']) {
    await assert.rejects(resolveSparePort(invalid), /5173-5182/u);
  }
});

test('spare dev allocates a free localhost port from the whitelisted 5173-5182 pool', async () => {
  const port = await allocateFreePort();
  assert.equal(SPARE_AUTO_PORT_POOL.includes(port), true);
});

test('spare dev skips an earlier whitelisted port occupied by a real listener', async t => {
  const available = [];
  for (const candidate of SPARE_AUTO_PORT_POOL) {
    const server = net.createServer();
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen({ host: 'localhost', port: candidate, exclusive: true }, resolve);
      });
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      available.push(candidate);
    } catch {
      server.close(() => {});
    }
    if (available.length >= 2) break;
  }
  if (available.length < 2) {
    t.skip('fewer than two ports are available in the whitelisted pool');
    return;
  }
  const [occupied, expected] = available;
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: 'localhost', port: occupied, exclusive: true }, resolve);
  });
  try {
    assert.equal(await allocateFreePort('localhost', { pool: [occupied, expected] }), expected);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('spare dev skips a whitelisted port occupied only on 127.0.0.1 or ::1 when probing localhost', async t => {
  const listenOn = async (host, port) => {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host, port, exclusive: true }, resolve);
    });
    return () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  };
  let ipv6Supported = true;
  const available = [];
  for (const candidate of SPARE_AUTO_PORT_POOL) {
    try {
      const closeV4 = await listenOn('127.0.0.1', candidate);
      await closeV4();
      try {
        const closeV6 = await listenOn('::1', candidate);
        await closeV6();
      } catch (error) {
        if (error?.code === 'EADDRNOTAVAIL' || error?.code === 'EAFNOSUPPORT') {
          ipv6Supported = false;
        } else {
          throw error;
        }
      }
      available.push(candidate);
    } catch {
      // candidate occupied on one of the loopback families
    }
    if (available.length >= 2) break;
  }
  if (available.length < 2) {
    t.skip('fewer than two dual-stack loopback ports are available in the whitelisted pool');
    return;
  }
  const [occupied, expected] = available;
  const closeV4 = await listenOn('127.0.0.1', occupied);
  try {
    assert.equal(await allocateFreePort('localhost', { pool: [occupied, expected] }), expected);
  } finally {
    await closeV4();
  }
  if (ipv6Supported) {
    const closeV6 = await listenOn('::1', occupied);
    try {
      assert.equal(await allocateFreePort('localhost', { pool: [occupied, expected] }), expected);
    } finally {
      await closeV6();
    }
  }
});

test('spare dev reports when all whitelisted ports are occupied', async () => {
  await assert.rejects(
    allocateFreePort('localhost', { isPortFree: async () => false }),
    /whitelisted spare localhost ports \(5173-5182\) are occupied/u,
  );
});

test('spare readback accepts arbitrary valid localhost origins only', () => {
  for (const origin of ['http://localhost:1', 'http://localhost:5173', 'http://localhost:65535']) assert.equal(isLocalhostSpareOrigin(origin), true);
  for (const origin of ['http://127.0.0.1:5173', 'https://localhost:5173', 'http://localhost:5173/', 'http://localhost:5173/path', 'http://localhost:5173?x=1', 'http://localhost:0', 'http://localhost:05173', 'http://localhost:65536']) {
    assert.equal(isLocalhostSpareOrigin(origin), false);
  }
});

test('spare development passes through validated VITE_SENTRY_DSN and VITE_RELEASE_SHA only when provided', () => {
  const defaultEnv = spareDevelopmentEnv(spareBrowserConfig, { PATH: 'native' });
  assert.equal('VITE_SENTRY_DSN' in defaultEnv, false);
  assert.equal('VITE_RELEASE_SHA' in defaultEnv, false);

  const blankEnv = spareDevelopmentEnv(spareBrowserConfig, {
    VITE_SENTRY_DSN: '   ',
    VITE_RELEASE_SHA: '  ',
  });
  assert.equal('VITE_SENTRY_DSN' in blankEnv, false);
  assert.equal('VITE_RELEASE_SHA' in blankEnv, false);

  const configured = spareDevelopmentEnv(spareBrowserConfig, {
    VITE_SENTRY_DSN: ' https://pubkey@o450123.ingest.us.sentry.io/450999 ',
    VITE_RELEASE_SHA: ' a1b2c3d4e5f60718293a4b5c6d7e8f9012345678 ',
  });
  assert.equal(configured.VITE_SENTRY_DSN, 'https://pubkey@o450123.ingest.us.sentry.io/450999');
  assert.equal(configured.VITE_RELEASE_SHA, 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678');

  for (const invalidDsn of [
    'http://pubkey@o450123.ingest.us.sentry.io/450999',
    'https://pubkey@*.ingest.sentry.io/450999',
    'not-a-dsn',
  ]) {
    assert.throws(
      () => spareDevelopmentEnv(spareBrowserConfig, { VITE_SENTRY_DSN: invalidDsn }),
      /VITE_SENTRY_DSN must be a valid HTTPS URL/u,
    );
  }
});

test('finalizeSpareSourcemaps fails on zero .map files and otherwise copies and removes all .map files', async t => {
  const emptyOutDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-spare-nomaps-'));
  t.after(() => rm(emptyOutDir, { recursive: true, force: true }));
  await mkdir(path.join(emptyOutDir, 'assets'), { recursive: true });
  await writeFile(path.join(emptyOutDir, 'assets', 'index-abc.js'), 'console.log(1);');

  await assert.rejects(
    () => finalizeSpareSourcemaps({ outDir: emptyOutDir }),
    /did not emit any hidden source maps/u,
  );

  const outDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-spare-maps-'));
  const saveDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-spare-saved-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  t.after(() => rm(saveDir, { recursive: true, force: true }));
  await mkdir(path.join(outDir, 'assets'), { recursive: true });
  await writeFile(path.join(outDir, 'assets', 'index-abc.js'), 'console.log("spare");');
  const mapBody = '{"version":3,"file":"index-abc.js","sources":["src/main.tsx"],"mappings":""}';
  await writeFile(path.join(outDir, 'assets', 'index-abc.js.map'), mapBody);

  const uploadedCommands = [];
  const result = await finalizeSpareSourcemaps({
    outDir,
    saveSourcemapsDir: saveDir,
    releaseSha: 'a'.repeat(40),
    env: {
      SENTRY_AUTH_TOKEN: 'sntrys_test',
      SENTRY_ORG: 'luyentap',
      SENTRY_PROJECT: 'luyentap-spare',
    },
    runCommand: (args) => {
      uploadedCommands.push(args);
    },
  });
  assert.equal(result.removedCount, 1);
  assert.equal(result.injectedCount, 1);
  assert.equal(result.uploaded, true);
  assert.equal(result.savedDir, path.resolve(saveDir));
  const savedMap = JSON.parse(await readFile(path.join(saveDir, 'assets', 'index-abc.js.map'), 'utf8'));
  const spareJs = await readFile(path.join(outDir, 'assets', 'index-abc.js'), 'utf8');
  assert.match(savedMap.debugId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
  assert.equal(spareJs.includes(`//# debugId=${savedMap.debugId}`), true);
  assert.equal(spareJs.includes(`_sentryDebugIds[n]=${JSON.stringify(savedMap.debugId)}`), true);
  assert.equal(uploadedCommands.length, 1);
  assert.deepEqual(uploadedCommands[0], [
    '--yes',
    '@sentry/cli@2.43.0',
    'sourcemaps',
    'upload',
    '--org',
    'luyentap',
    '--project',
    'luyentap-spare',
    '--release',
    'a'.repeat(40),
    path.resolve(saveDir),
  ]);
  await assert.rejects(() => access(path.join(outDir, 'assets', 'index-abc.js.map')), { code: 'ENOENT' });
  await assert.doesNotReject(() => access(path.join(outDir, 'assets', 'index-abc.js')));
});

test('spare-vite.config.mjs applies preview CSP parity on build/preview and enables hidden sourcemaps only when opted in', () => {
  const envKeys = [
    'VITE_BOOK_SOURCE_CONTROL_WORKER_URL',
    'VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL',
    'VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN',
    'VITE_SENTRY_DSN',
    'VITE_STUDENT_AGENDA_WORKER_URL',
    'VITE_RESULT_HANDLE_WORKER_URL',
    'VITE_R2_PUBLIC_ORIGIN',
    'LUYENTAP_SPARE_SOURCEMAPS',
  ];
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  try {
    process.env.VITE_BOOK_SOURCE_CONTROL_WORKER_URL = spareUploadWorker;
    process.env.VITE_BOOK_SOURCE_RECONCILIATION_WORKER_URL = spareUploadWorker;
    process.env.VITE_BOOK_SOURCE_B2_UPLOAD_ORIGIN = spareBookSourceB2UploadOrigin;
    process.env.VITE_SENTRY_DSN = 'https://key123@o450123.ingest.us.sentry.io/450999';
    process.env.VITE_STUDENT_AGENDA_WORKER_URL = 'https://luyentap-student-agenda-spare.iamhuwng.workers.dev';
    process.env.VITE_RESULT_HANDLE_WORKER_URL = 'https://luyentap-result-handles-spare.iamhuwng.workers.dev';
    process.env.VITE_R2_PUBLIC_ORIGIN = spareMediaOrigin;
    delete process.env.LUYENTAP_SPARE_SOURCEMAPS;

    const devConfig = spareViteConfig({ command: 'serve', isPreview: false, mode: 'spare' });
    assert.deepEqual(devConfig.preview, {});
    assert.equal(devConfig.build.sourcemap, false);

    const previewConfig = spareViteConfig({ command: 'serve', isPreview: true, mode: 'spare' });
    const previewCsp = previewConfig.preview.headers['Content-Security-Policy'];
    assert.match(previewCsp, /https:\/\/o450123\.ingest\.us\.sentry\.io\b/u);
    assert.doesNotMatch(previewCsp, /key123|450999/u);
    assert.match(previewCsp, /https:\/\/luyentap-student-agenda-spare\.iamhuwng\.workers\.dev\b/u);
    assert.match(previewCsp, /https:\/\/luyentap-result-handles-spare\.iamhuwng\.workers\.dev\b/u);
    assert.equal(previewConfig.build.sourcemap, false);

    process.env.LUYENTAP_SPARE_SOURCEMAPS = '1';
    const buildConfig = spareViteConfig({ command: 'build', isPreview: false, mode: 'spare' });
    assert.equal(buildConfig.build.sourcemap, 'hidden');
    assert.equal(buildConfig.preview.headers['Content-Security-Policy'], previewCsp);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
