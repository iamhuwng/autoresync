import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import test from 'node:test';
import * as tar from 'tar';
import { fileURLToPath } from 'node:url';
import {
  assertBuiltArtifact,
  assertCleanWorkingTree,
  assertHostingProtectedMain,
  assertProductionBundle,
  assertQualificationFirebaseValues,
  buildProductionBundle,
  buildWranglerWebDeployEnv,
  cleanParentEnv,
  deployHosting,
  findForbiddenBundleMarker,
  hostingReleaseMessage,
  readProductionEnv,
  resolveBuiltDeploymentAssessment,
  selectReleaseSource,
  shouldSkipHostingProtectedMain,
  verifyExistingHosting,
  writeOperationOutcome,
} from '../deploy-live.mjs';
import { assertLocalEmulators, importFirestoreDocuments } from '../import-live-firebase.mjs';
import { replaceSnapshot } from '../local-firebase.mjs';
import { collectSourceState } from '../release-check.mjs';
import { assertHostingArtifact, hostingRollbackCommand, readLiveHostingManifestFingerprint, waitForHostingLive } from '../release-evidence.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const deploymentScript = path.join(repositoryRoot, 'scripts/deploy-live.mjs');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();

test('qualification Firebase configuration is all-or-nothing and rejects local values', () => {
  const keys = ['API_KEY', 'AUTH_DOMAIN', 'DATABASE_URL', 'PROJECT_ID', 'STORAGE_BUCKET', 'MESSAGING_SENDER_ID', 'APP_ID', 'HOSTING_SITE'].map(key => `VITE_FIREBASE_QUALIFICATION_${key}`);
  const complete = Object.fromEntries(keys.map(key => [key, `qualification-${key.toLowerCase()}`]));
  assert.doesNotThrow(() => assertQualificationFirebaseValues(complete));
  assert.throws(() => assertQualificationFirebaseValues({ ...complete, [keys[0]]: '' }), /all VITE_FIREBASE_QUALIFICATION/u);
  assert.throws(() => assertQualificationFirebaseValues({ ...complete, [keys[2]]: 'http://localhost:9000' }), /placeholder or local-only/u);
});

test('local startup rejects missing Worker secrets before Firebase or environment setup', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'luyentap-startup-test-'));
  try {
    await mkdir(path.join(root, 'scripts'));
    await writeFile(path.join(root, 'scripts/local-dev.mjs'), await readFile(path.join(repositoryRoot, 'scripts/local-dev.mjs')));
    const marker = path.join(root, 'setup-started');
    const setup = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'started'); process.exit(23);`;
    await writeFile(path.join(root, 'scripts/dev-env.mjs'), setup);
    await writeFile(path.join(root, 'scripts/local-firebase.mjs'), setup);
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/local-dev.mjs'), '5173'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Missing or unreadable .*\.dev\.vars/u);
    await assert.rejects(() => access(marker), { code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

const runGuard = (envFile) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [deploymentScript, '--build-only'], {
    cwd: repositoryRoot,
    env: { ...process.env, LUYENTAP_PRODUCTION_ENV_FILE: envFile },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  child.on('error', reject);
  child.on('close', (status) => resolve({ status, output }));
});

const validFirebaseEnv = `
VITE_FIREBASE_API_KEY=test-production-key
VITE_FIREBASE_AUTH_DOMAIN=temp-a1437.firebaseapp.com
VITE_FIREBASE_DATABASE_URL=https://temp-a1437-default-rtdb.firebaseio.com
VITE_FIREBASE_PROJECT_ID=temp-a1437
VITE_FIREBASE_STORAGE_BUCKET=temp-a1437.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=123456789
VITE_FIREBASE_APP_ID=1:123456789:web:test
VITE_FIREBASE_LOCAL_ONLY=false
VITE_HOMEWORK_NOTIFICATION_URL=https://luyentap-notification-firestore-qa.iamhuwng.workers.dev
VITE_WRITING_NOTIFICATION_URL=https://luyentap-notification-firestore-qa.iamhuwng.workers.dev
VITE_HOMEWORK_RESULT_AUTHORITY_URL=https://luyentap-notification-firestore-qa.iamhuwng.workers.dev
VITE_COURSE_ENROLLMENT_APPROVAL_URL=https://luyentap-notification-firestore-qa.iamhuwng.workers.dev/course-enrollment-approval
VITE_THCS_GEMMA_WORKER_URL=https://thcs-gemma.iamhuwng.workers.dev
VITE_HOMEWORK_SERVER_AUTHORITY=enabled
VITE_READING_V2_ROLLOUT_MODE=public
VITE_READING_V2_PASSAGE_ASSET_LOBBY_VISIBILITY=opt-in
VITE_READING_PASSAGE_LIBRARY=enabled
VITE_READING_PASSAGE_HOMEWORK=enabled
VITE_MATERIAL_BOOKS=enabled
VITE_MATERIAL_BOOK_EDITOR=enabled
VITE_BOOK_ACTIVITY_CREATE_PRESENTATION=enabled
VITE_BOOK_ACTIVITY_PUBLISH_PRESENTATION=enabled
VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION=enabled
VITE_BOOK_ACTIVITY_LAUNCH_DELIVERY_PRESENTATION=enabled
VITE_BOOK_ACTIVITY_MUTATION_PRESENTATION=enabled
VITE_BOOK_ACTIVITY_EVALUATION_PRESENTATION=enabled
VITE_BOOK_COURSE_PLACEMENT_PRESENTATION=enabled
`;

test('production and qualification environment identities stay separate', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-env-identity-test-'));
  const productionPath = path.join(tempDir, '.env.production');
  const qualificationPath = path.join(tempDir, '.env.qualification');
  const qualification = `VITE_FIREBASE_QUALIFICATION_API_KEY=qualification-key
VITE_FIREBASE_QUALIFICATION_HOSTING_SITE=qualification-site
VITE_FIREBASE_QUALIFICATION_AUTH_DOMAIN=qualification-project.firebaseapp.com
VITE_FIREBASE_QUALIFICATION_DATABASE_URL=https://qualification-project-default-rtdb.firebaseio.com
VITE_FIREBASE_QUALIFICATION_PROJECT_ID=qualification-project
VITE_FIREBASE_QUALIFICATION_STORAGE_BUCKET=qualification-project.firebasestorage.app
VITE_FIREBASE_QUALIFICATION_MESSAGING_SENDER_ID=987654321
VITE_FIREBASE_QUALIFICATION_APP_ID=1:987654321:web:qualification
`;
  const previousProduction = process.env.LUYENTAP_PRODUCTION_ENV_FILE;
  const previousQualification = process.env.LUYENTAP_QUALIFICATION_ENV_FILE;
  try {
    await writeFile(productionPath, validFirebaseEnv);
    await writeFile(qualificationPath, qualification);
    process.env.LUYENTAP_PRODUCTION_ENV_FILE = productionPath;
    process.env.LUYENTAP_QUALIFICATION_ENV_FILE = qualificationPath;
    const loaded = await readProductionEnv(repositoryRoot);
    assert.equal(loaded.envFingerprint, crypto.createHash('sha256').update(validFirebaseEnv).digest('hex'));
    assert.notEqual(loaded.buildInputFingerprint, loaded.envFingerprint);
    assert.equal(loaded.env.VITE_FIREBASE_QUALIFICATION_PROJECT_ID, 'qualification-project');
    assert.equal(loaded.env.VITE_RESULT_HANDLE_WORKER_URL, 'https://luyentap-result-handles.iamhuwng.workers.dev');
    await rm(loaded.tempEnvDir, { recursive: true, force: true });
    await writeFile(productionPath, `${validFirebaseEnv}\n${qualification}`);
    await assert.rejects(() => readProductionEnv(repositoryRoot), /belongs in LUYENTAP_QUALIFICATION_ENV_FILE/u);
  } finally {
    if (previousProduction === undefined) delete process.env.LUYENTAP_PRODUCTION_ENV_FILE;
    else process.env.LUYENTAP_PRODUCTION_ENV_FILE = previousProduction;
    if (previousQualification === undefined) delete process.env.LUYENTAP_QUALIFICATION_ENV_FILE;
    else process.env.LUYENTAP_QUALIFICATION_ENV_FILE = previousQualification;
    await rm(tempDir, { recursive: true, force: true });
  }
});

const assertBlocked = async (suffix, expectedMessage, baseEnv = validFirebaseEnv) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-deploy-test-'));
  const envFile = path.join(tempDir, '.env.production');
  try {
    await writeFile(envFile, `${baseEnv}\n${suffix}\n`);
    const result = await runGuard(envFile);
    assert.equal(result.status, 1);
    assert.match(result.output, expectedMessage);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
};

test('production route rejects emulator configuration before building', async () => {
  await assertBlocked('VITE_FIREBASE_DATABASE_EMULATOR_HOST=localhost:9000', /VITE_FIREBASE_DATABASE_EMULATOR_HOST is present/u);
});

test('production route rejects browser provider credential settings before building', async () => {
  for (const setting of ['VITE_GEMINI_API_KEY_1', 'VITE_GROQ_API_KEY']) {
    await assertBlocked(`${setting}=test-only-provider-key`, /provider credential setting/u);
  }
});

test('production route requires reviewed ordinary notification endpoints', async () => {
  await assertBlocked('VITE_HOMEWORK_NOTIFICATION_URL=', /ordinary notification endpoint/u);
  await assertBlocked('VITE_COURSE_ENROLLMENT_APPROVAL_URL=https://unreviewed.example.test/course-enrollment-approval', /ordinary notification endpoint/u);
});

test('production route requires the reviewed server-side AI gateway', async () => {
  await assertBlocked('VITE_THCS_GEMMA_WORKER_URL=', /reviewed AI gateway/u);
});

test('production route preserves public Reading V2 before building', async () => {
  const expected = /VITE_READING_V2_ROLLOUT_MODE must be public/u;
  await assertBlocked('', expected, validFirebaseEnv.replace('VITE_READING_V2_ROLLOUT_MODE=public', ''));
  for (const mode of ['', 'off', 'teacher-preview', 'internal-only', 'publc']) {
    await assertBlocked(`VITE_READING_V2_ROLLOUT_MODE=${mode}`, expected);
  }
});

test('production route requires server-authoritative homework submissions', async () => {
  const expected = /VITE_HOMEWORK_SERVER_AUTHORITY must be enabled/u;
  await assertBlocked('', expected, validFirebaseEnv.replace('VITE_HOMEWORK_SERVER_AUTHORITY=enabled', ''));
  await assertBlocked('VITE_HOMEWORK_SERVER_AUTHORITY=disabled', expected);
});

test('production route preserves existing Reading passage capabilities', async () => {
  for (const [key, mode] of Object.entries({
    VITE_READING_V2_PASSAGE_ASSET_LOBBY_VISIBILITY: 'opt-in',
    VITE_READING_PASSAGE_LIBRARY: 'enabled',
    VITE_READING_PASSAGE_HOMEWORK: 'enabled',
  })) {
    const expected = new RegExp(`${key} must be ${mode}`, 'u');
    await assertBlocked('', expected, validFirebaseEnv.replace(`${key}=${mode}`, ''));
    await assertBlocked(`${key}=disabled`, expected);
  }
});

test('production route preserves existing Books and enables Book PDF V1 presentation gates', async () => {
  for (const [key, mode] of Object.entries({
    VITE_MATERIAL_BOOKS: 'enabled',
    VITE_MATERIAL_BOOK_EDITOR: 'enabled',
    VITE_BOOK_ACTIVITY_CREATE_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_PUBLISH_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_LAUNCH_DELIVERY_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_MUTATION_PRESENTATION: 'enabled',
    VITE_BOOK_ACTIVITY_EVALUATION_PRESENTATION: 'enabled',
    VITE_BOOK_COURSE_PLACEMENT_PRESENTATION: 'enabled',
  })) {
    const expected = new RegExp(`${key} must be ${mode}`, 'u');
    await assertBlocked('', expected, validFirebaseEnv.replace(`${key}=${mode}`, ''));
    await assertBlocked(`${key}=${mode === 'enabled' ? 'disabled' : 'enabled'}`, expected);
  }
});

test('development configuration accepts the gateway without browser provider keys', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-dev-env-test-'));
  try {
    await writeFile(path.join(tempDir, '.env'), validFirebaseEnv);
    const result = spawnSync(process.execPath, [path.join(repositoryRoot, 'scripts/dev-env.mjs'), 'check'], {
      cwd: repositoryRoot, env: { ...cleanParentEnv(process.env), LUYENTAP_ENV_DIR: tempDir },
      encoding: 'utf8', windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
  } finally { await rm(tempDir, { recursive: true, force: true }); }
});

test('production route rejects a database from another Firebase project', async () => {
  await assertBlocked('VITE_FIREBASE_DATABASE_URL=https://other-default-rtdb.firebaseio.com', /must identify the temp-a1437 Realtime Database/u);
});

test('production route rejects demo and local endpoints', async () => {
  await assertBlocked('VITE_BACKUP_WORKER_URL=https://demo-preview.example.test', /VITE_BACKUP_WORKER_URL contains a local\/demo endpoint/u);
});

test('production route rejects alternate loopback endpoints', async () => {
  await assertBlocked('VITE_BACKUP_WORKER_URL=https://127.0.0.2:8787', /VITE_BACKUP_WORKER_URL contains a local\/demo endpoint/u);
  await assertBlocked('VITE_BACKUP_WORKER_URL=https://[::1]:8787', /VITE_BACKUP_WORKER_URL contains a local\/demo endpoint/u);
});

test('production route rejects a different Firebase project', async () => {
  await assertBlocked('VITE_FIREBASE_PROJECT_ID=other-project', /VITE_FIREBASE_PROJECT_ID must be temp-a1437/u);
});

test('production route rejects a different Auth domain', async () => {
  await assertBlocked('VITE_FIREBASE_AUTH_DOMAIN=other-project.firebaseapp.com', /VITE_FIREBASE_AUTH_DOMAIN must be temp-a1437\.firebaseapp.com/u);
});

test('production route rejects a different Storage bucket', async () => {
  await assertBlocked('VITE_FIREBASE_STORAGE_BUCKET=other-project.appspot.com', /VITE_FIREBASE_STORAGE_BUCKET must identify the temp-a1437 bucket/u);
});

test('production route rejects local-only mode and placeholders', async (t) => {
  await t.test('local-only mode', async () => {
    await assertBlocked('VITE_FIREBASE_LOCAL_ONLY=true', /VITE_FIREBASE_LOCAL_ONLY=true is a local-only setting/u);
  });
  await t.test('placeholder Firebase key', async () => {
    await assertBlocked('VITE_FIREBASE_API_KEY=your_firebase_api_key', /VITE_FIREBASE_API_KEY is still a placeholder/u);
  });
});

test('production route rejects a missing required Firebase value', async () => {
  await assertBlocked('VITE_FIREBASE_APP_ID=', /VITE_FIREBASE_APP_ID is missing or still a placeholder/u);
});

test('production route scrubs inherited environment values', () => {
  assert.deepEqual(cleanParentEnv({
    PATH: 'safe',
    VITE_FIREBASE_PROJECT_ID: 'wrong-project',
    VITE_FIREBASE_DATABASE_EMULATOR_HOST: 'localhost:9000',
    LUYENTAP_ENV_DIR: 'old-env',
    LUYENTAP_VITE_CACHE_DIR: 'old-cache',
  }), { PATH: 'safe' });
});

test('production route detects local bundle markers', () => {
  assert.equal(findForbiddenBundleMarker('http://localhost:9000'), 'localhost:9000');
  assert.equal(findForbiddenBundleMarker('http://localhost:5001'), 'localhost:5001');
  assert.match(findForbiddenBundleMarker('https://127.0.0.1:9000/api'), /127\.0\.0\.1:9000/u);
  assert.match(findForbiddenBundleMarker('https://127.0.0.2:8787/api'), /127\.0\.0\.2:8787/u);
  assert.match(findForbiddenBundleMarker('https://[::1]:5001/api'), /\[::1\]:5001/u);
  assert.equal(findForbiddenBundleMarker('https://demo-project.example'), undefined);
  assert.equal(findForbiddenBundleMarker('https://demo-luyentap-local.example'), 'demo-luyentap-local');
  assert.equal(findForbiddenBundleMarker('https://temp-a1437.web.app'), undefined);
  assert.equal(findForbiddenBundleMarker('teacher@test.com'), 'teacher@test.com');
  assert.equal(findForbiddenBundleMarker('teacher2@test.com'), 'teacher2@test.com');
  assert.equal(findForbiddenBundleMarker('student@test.com'), 'student@test.com');
  assert.equal(findForbiddenBundleMarker('password123'), 'password123');
});

test('production deploy blocks a dirty working tree', () => {
  assert.throws(
    () => assertCleanWorkingTree({ status: 0, stdout: ' M src/App.jsx\n' }),
    /working tree has uncommitted changes/u,
  );
  assert.doesNotThrow(() => assertCleanWorkingTree({ status: 0, stdout: '' }));
});

test('build-only bootstrap blocks dirty source before building', async () => {
  const dirtyPath = path.join(repositoryRoot, `.release-safety-dirty-${process.pid}-${Date.now()}`);
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-deploy-test-'));
  const envFile = path.join(tempDir, '.env.production');
  try {
    await writeFile(dirtyPath, 'deliberately unbound source\n', { flag: 'wx' });
    await writeFile(envFile, validFirebaseEnv);
    const result = await runGuard(envFile);
    assert.equal(result.status, 1);
    assert.match(result.output, /working tree has uncommitted changes/u);
    assert.doesNotMatch(result.output, /Build and local-value checks passed/u);
  } finally {
    await unlink(dirtyPath).catch(() => {});
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('live sync preflights local Firebase routes with an empty Firestore database', async () => {
  const requested = [];
  await assertLocalEmulators(async (url, options) => {
    requested.push({ url, redirect: options.redirect });
    return {
      ok: true,
      status: 200,
      body: null,
      headers: { get: () => 'demo-luyentap-local' },
      text: async () => JSON.stringify(url.includes(':9099/')
        ? { kind: 'identitytoolkit#DownloadAccountResponse' }
        : { collectionIds: [] }),
    };
  });
  assert.deepEqual(requested, [
    { url: 'http://localhost:9000/.json?ns=demo-luyentap-local&shallow=true', redirect: 'error' },
    { url: 'http://localhost:9099/identitytoolkit.googleapis.com/v1/projects/demo-luyentap-local/accounts:batchGet?maxResults=1', redirect: 'error' },
    { url: 'http://localhost:8080/v1/projects/demo-luyentap-local/databases/(default)/documents:listCollectionIds', redirect: 'error' },
  ]);
});

test('live sync stops before writing when a local emulator namespace rejects its project', async () => {
  await assert.rejects(
    () => assertLocalEmulators(async () => ({ ok: false, status: 404, body: null })),
    /Local emulator preflight rejected/u,
  );
});

test('live sync accepts omitted empty Firestore collection IDs but rejects malformed bodies', async () => {
  for (const [firestoreBody, valid] of [[{}, true], [null, false], [[], false], ['', false], [{ collectionIds: null }, false], [{ unexpected: true }, false]]) {
    const preflight = () => assertLocalEmulators(async (url) => ({
      ok: true,
      status: 200,
      headers: { get: () => 'demo-luyentap-local' },
      text: async () => JSON.stringify(url.includes(':9099/')
        ? { kind: 'identitytoolkit#DownloadAccountResponse' }
        : firestoreBody),
    }));
    if (valid) {
      await preflight();
    } else {
      await assert.rejects(preflight, /unexpected emulator response/u);
    }
  }
});

test('live sync rejects a redirected local emulator response', async () => {
  await assert.rejects(
    () => assertLocalEmulators(async () => ({
      ok: true,
      status: 200,
      url: 'https://unexpected.example.test/redirected',
      headers: { get: () => 'demo-luyentap-local' },
    })),
    /Refusing redirected Firebase request/u,
  );
});

test('live sync rejects wrong project and invalid emulator responses', async () => {
  await assert.rejects(
    () => assertLocalEmulators(async () => ({ ok: true, headers: { get: () => 'wrong-project' } })),
    /wrong Realtime Database project/u,
  );
  for (const invalidPort of [9099, 8080]) {
    await assert.rejects(
      () => assertLocalEmulators(async (url) => ({
        ok: true,
        headers: { get: () => 'demo-luyentap-local' },
        text: async () => JSON.stringify(url.includes(`:${invalidPort}/`)
          ? { unexpected: true }
          : { kind: 'identitytoolkit#DownloadAccountResponse' }),
      })),
      /unexpected emulator response/u,
    );
  }
});

test('Firestore import writes only to the local project and refuses redirects', async () => {
  const document = { name: 'projects/temp-a1437/databases/(default)/documents/config/example', fields: { enabled: { booleanValue: true } } };
  const requests = [];
  await importFirestoreDocuments([document], async (url, options) => {
    requests.push({ url, options });
    return { ok: true, text: async () => JSON.stringify({ status: [{}] }) };
  });
  assert.equal(requests[0].url, 'http://localhost:8080/v1/projects/demo-luyentap-local/databases/(default)/documents:batchWrite');
  assert.equal(requests[0].options.redirect, 'error');
  assert.deepEqual(JSON.parse(requests[0].options.body).writes, [{ update: { ...document, name: 'projects/demo-luyentap-local/databases/(default)/documents/config/example' } }]);
  await assert.rejects(
    () => importFirestoreDocuments([document], async () => ({ ok: true, url: 'https://unexpected.example.test' })),
    /Refusing redirected Firebase request/u,
  );
});

test('snapshot replacement preserves the previous snapshot on failure', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-snapshot-test-'));
  const destinationDir = path.join(tempDir, 'snapshot');
  const stagingDir = path.join(tempDir, 'snapshot.next');
  try {
    await mkdir(destinationDir);
    await writeFile(path.join(destinationDir, 'data.json'), 'previous');
    await assert.rejects(() => replaceSnapshot(stagingDir, destinationDir), { code: 'ENOENT' });
    assert.equal(await readFile(path.join(destinationDir, 'data.json'), 'utf8'), 'previous');
    await mkdir(stagingDir);
    await writeFile(path.join(stagingDir, 'data.json'), 'new');
    await replaceSnapshot(stagingDir, destinationDir);
    assert.equal(await readFile(path.join(destinationDir, 'data.json'), 'utf8'), 'new');
    await assert.rejects(() => access(`${destinationDir}.previous`), { code: 'ENOENT' });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('production source override is rejected', () => {
  assert.equal(selectReleaseSource(), repositoryRoot);
  assert.throws(() => selectReleaseSource({ sourceCwd: os.tmpdir() }), /external source cwd/u);
});

test('waitForHostingLive polls provider finalization with bounded backoff', async () => {
  const before = { provider: { version: 'old', releaseTime: 'before', message: '' } };
  const current = { provider: { version: 'new', releaseTime: 'after', message: '[luyentap:operation-1] release' } };
  let providerCalls = 0;
  let clock = 0;
  const sleeps = [];
  const result = await waitForHostingLive({
    expectedManifestFingerprint: 'expected', beforeProviderIdentity: 'old@before', operationId: 'operation-1',
    observeProvider: () => (++providerCalls < 3 ? before : current),
    observeSource: async () => ({ fingerprint: 'expected', evidenceRef: 'fixture://manifest' }),
    timeoutMs: 10_000, initialDelayMs: 100, maxDelayMs: 500, backoffFactor: 1.5,
    now: () => clock, sleep: async delay => { sleeps.push(delay); clock += delay; },
  });
  assert.equal(result.verification, 'passed');
  assert.equal(result.attempts, 1);
  assert.deepEqual(sleeps, [100, 150]);
});

test('waitForHostingLive retries stale and transient live manifest readback', async () => {
  const provider = { provider: { version: 'new', releaseTime: 'after', message: '[luyentap:operation-2] release' } };
  let sourceCalls = 0;
  const result = await waitForHostingLive({
    expectedManifestFingerprint: 'expected', beforeProviderIdentity: 'old@before', operationId: 'operation-2',
    observeProvider: () => provider,
    observeSource: async () => {
      sourceCalls += 1;
      if (sourceCalls === 3) throw new Error('transient CDN readback');
      return { fingerprint: sourceCalls < 4 ? 'stale' : 'expected', evidenceRef: 'fixture://manifest' };
    },
    timeoutMs: 10_000, initialDelayMs: 0, maxDelayMs: 0, sleep: async () => {},
  });
  assert.equal(result.verification, 'passed');
  assert.equal(result.attempts, 4);
});

test('waitForHostingLive fails fast when another release becomes current', async () => {
  const sleeps = [];
  await assert.rejects(() => waitForHostingLive({
    expectedManifestFingerprint: 'expected', beforeProviderIdentity: 'old@before', operationId: 'operation-3',
    observeProvider: () => ({ provider: { version: 'other', releaseTime: 'after', message: '[luyentap:other-id] release' } }),
    observeSource: async () => ({ fingerprint: 'expected' }), timeoutMs: 10_000,
    sleep: async delay => sleeps.push(delay),
  }), /not confirmed/u);
  assert.deepEqual(sleeps, []);
});

test('waitForHostingLive rejects non-finite or missing polling inputs', async () => {
  const valid = {
    expectedManifestFingerprint: 'expected',
    beforeProviderIdentity: 'old@before',
    operationId: 'operation-4',
    observeProvider: () => ({ provider: { version: 'new', releaseTime: 'after', message: '[luyentap:operation-4] release' } }),
    observeSource: async () => ({ fingerprint: 'expected' }),
  };
  for (const invalid of [
    { expectedManifestFingerprint: '' },
    { operationId: ' ' },
    { timeoutMs: NaN },
    { timeoutMs: Infinity },
    { timeoutMs: -1 },
    { initialDelayMs: -1 },
    { initialDelayMs: 500, maxDelayMs: 100 },
    { backoffFactor: 0.5 },
    { backoffFactor: Infinity },
  ]) {
    await assert.rejects(() => waitForHostingLive({ ...valid, ...invalid }), /Hosting readback/u);
  }
});

test('repository uses AGENTS.md as the escalation authority', async () => {
  await assert.rejects(() => readFile(path.join(repositoryRoot, 'CLAUDE.md')), { code: 'ENOENT' });
  await assert.rejects(() => readFile(path.join(repositoryRoot, 'GEMINI.md')), { code: 'ENOENT' });
  const agents = await readFile(path.join(repositoryRoot, 'AGENTS.md'), 'utf8');
  assert.doesNotMatch(agents, /Astra/iu);
});

test('Hosting release messages stay within Firebase limits', () => {
  const description = 'x'.repeat(278);
  const message = hostingReleaseMessage(description);
  assert.equal(message.length, 255);
  assert.equal(message.slice(-3), '...');
  assert.equal(hostingReleaseMessage('short release'), 'short release');
});

async function fixture() {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'deployment-safety-'));
  git(cwd, 'init', '-q');
  git(cwd, 'config', 'user.name', 'Deployment Test');
  git(cwd, 'config', 'user.email', 'deployment@example.invalid');
  await writeFile(path.join(cwd, '.gitignore'), 'dist/\n');
  await writeFile(path.join(cwd, 'index.html'), 'candidate');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'base');
  const base = git(cwd, 'rev-parse', 'HEAD');
  await writeFile(path.join(cwd, 'index.html'), 'candidate changed');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'candidate');
  const source = await collectSourceState(cwd, base);
  const envFingerprint = 'e'.repeat(64);
  const tree = source.tree;
  const artifactHash = hash('candidate artifact');
  const manifest = {
    schemaVersion: 1, environment: 'production', project: 'temp-a1437', site: 'luyentap-web-prod',
    revision: source.revision, tree, envFingerprint,
    files: [{ path: '/index.html', sha256: artifactHash }],
  };
  await mkdir(path.join(cwd, 'dist/.well-known'), { recursive: true });
  await writeFile(path.join(cwd, 'dist/index.html'), 'candidate artifact');
  await writeFile(path.join(cwd, 'dist/.well-known/luyentap-release.json'), `${JSON.stringify(manifest)}\n`);
  const observation = {
    service: 'hosting', identity: 'cloudflare/luyentap-web-prod', revision: source.baseRevision,
    tree: git(cwd, 'rev-parse', `${base}^{tree}`), fingerprint: 'o'.repeat(64),
    manifest: { envFingerprint }, sourceKnown: true, evidenceRef: 'fixture://hosting',
  };
  return { cwd, base, source, envFingerprint, manifest, observation, cleanup: () => rm(cwd, { recursive: true, force: true }) };
}

const OLD_VERSION_UUID = '11111111-1111-4111-8111-111111111111';
const NEW_VERSION_UUID = '22222222-2222-4222-8222-222222222222';
const OTHER_VERSION_UUID = '33333333-3333-4333-8333-333333333333';

const provider = (version, message = '') => ({
  provider: { version, releaseTime: `${version}-time`, message, versions: [{ version_id: version, percentage: 100 }] },
  evidenceRef: 'fixture://provider',
});

test('hosting artifact validates exact files and rollback command', async t => {
  const f = await fixture(); t.after(f.cleanup);
  await assertHostingArtifact(f.cwd, f.manifest);
  assert.equal(
    hostingRollbackCommand(OLD_VERSION_UUID),
    `node scripts/tooling-where.mjs --exec cloudflare-wrangler versions deploy ${OLD_VERSION_UUID}@100% --config cloudflare/wrangler.web.jsonc --message rollback:${OLD_VERSION_UUID} --yes`,
  );
  assert.throws(() => hostingRollbackCommand('projects/temp-a1437/sites/kahut1/versions/abc'), /Invalid/u);
  await writeFile(path.join(f.cwd, 'dist/extra.txt'), 'unexpected');
  await assert.rejects(() => assertHostingArtifact(f.cwd, f.manifest), /unexpected/u);
  await unlink(path.join(f.cwd, 'dist/extra.txt'));
  await unlink(path.join(f.cwd, 'dist/index.html'));
  await assert.rejects(() => assertHostingArtifact(f.cwd, f.manifest), /missing/u);
});

test('live Hosting manifest fingerprint readback validates identity and response status', async () => {
  const manifest = { schemaVersion: 1, environment: 'production', project: 'temp-a1437', site: 'luyentap-web-prod',
    revision: 'a'.repeat(40), tree: 'b'.repeat(40), envFingerprint: 'c'.repeat(64), hotfixes: [] };
  const response = (overrides = {}) => ({ ok: true, url: 'https://hocthem.net/.well-known/luyentap-release.json', json: async () => manifest, ...overrides });
  const result = await readLiveHostingManifestFingerprint({ fetchImpl: async () => response() });
  assert.equal(result.revision, manifest.revision);
  assert.equal(result.tree, manifest.tree);
  assert.equal(result.envFingerprint, manifest.envFingerprint);
  assert.deepEqual(result.hotfixes, []);
  assert.equal(result.fingerprint, hash(JSON.stringify(manifest)));
  // Pre-cutover manifests with site: 'kahut1' remain readable during Stage 2 cutover.
  const preCutover = await readLiveHostingManifestFingerprint({ fetchImpl: async () => response({ json: async () => ({ ...manifest, site: 'kahut1' }) }) });
  assert.equal(preCutover.revision, manifest.revision);
  await assert.rejects(() => readLiveHostingManifestFingerprint({ fetchImpl: async () => response({ ok: false, status: 503 }) }), /HTTP 503/u);
  await assert.rejects(() => readLiveHostingManifestFingerprint({ fetchImpl: async () => response({ url: 'https://redirect.example/.well-known/luyentap-release.json' }) }), /redirected|unexpected origin/u);
  await assert.rejects(() => readLiveHostingManifestFingerprint({ fetchImpl: async () => response({ json: async () => ({ ...manifest, revision: 'invalid' }) }) }), /Invalid production Hosting manifest/u);
  await assert.rejects(() => readLiveHostingManifestFingerprint({ fetchImpl: async () => response({ json: async () => ({ ...manifest, site: 'unexpected-site' }) }) }), /Invalid production Hosting manifest/u);
});

test('built artifact binds revision, tree, environment, and digest and rejects unexpected entries', async t => {
  const f = await fixture(); t.after(f.cleanup);
  const artifactSha256 = hash(JSON.stringify(f.manifest));
  const manifest = await assertBuiltArtifact({ cwd: f.cwd, artifactSha256, source: f.source, envFingerprint: f.envFingerprint, expectedHotfixes: [] });
  assert.equal(manifest.revision, f.source.revision);
  await assert.rejects(() => assertBuiltArtifact({ cwd: f.cwd, artifactSha256: '0'.repeat(64), source: f.source, envFingerprint: f.envFingerprint }), /approved artifact digest/u);
  await assert.rejects(() => assertBuiltArtifact({ cwd: f.cwd, artifactSha256, source: { ...f.source, revision: '0'.repeat(40) }, envFingerprint: f.envFingerprint }), /assessed source/u);
  await assert.rejects(() => assertBuiltArtifact({ cwd: f.cwd, artifactSha256, source: f.source, envFingerprint: '0'.repeat(64) }), /environment fingerprint/u);
  await assert.rejects(() => assertBuiltArtifact({ cwd: f.cwd, artifactSha256, source: f.source, envFingerprint: f.envFingerprint, expectedHotfixes: [{ revision: 'd'.repeat(40) }] }), /hotfix metadata differs/u);

  await writeFile(path.join(f.cwd, 'dist/.env'), 'VITE_SECRET=must-not-upload');
  await assert.rejects(() => assertBuiltArtifact({ cwd: f.cwd, artifactSha256, source: f.source, envFingerprint: f.envFingerprint }), /unexpected artifact entry/u);
  await unlink(path.join(f.cwd, 'dist/.env'));

  const omitted = path.join(f.cwd, 'omitted.tar');
  tar.c({ file: omitted, cwd: path.join(f.cwd, 'dist'), portable: true, sync: true }, ['index.html']);
  const omittedRoot = await mkdtemp(path.join(os.tmpdir(), 'luyentap-artifact-omitted-'));
  try {
    await mkdir(path.join(omittedRoot, 'dist'), { recursive: true });
    tar.x({ file: omitted, cwd: path.join(omittedRoot, 'dist'), sync: true });
    await assert.rejects(() => assertBuiltArtifact({ cwd: omittedRoot, artifactSha256, source: f.source, envFingerprint: f.envFingerprint }), /manifest|missing|ENOENT/u);
  } finally { await rm(omittedRoot, { recursive: true, force: true }); }

  const retained = path.join(f.cwd, 'retained.tar');
  tar.c({ file: retained, cwd: path.join(f.cwd, 'dist'), portable: true, sync: true }, ['index.html', '.well-known']);
  const retainedRoot = await mkdtemp(path.join(os.tmpdir(), 'luyentap-artifact-retained-'));
  try {
    await mkdir(path.join(retainedRoot, 'dist'), { recursive: true });
    tar.x({ file: retained, cwd: path.join(retainedRoot, 'dist'), sync: true });
    assert.deepEqual(await assertBuiltArtifact({ cwd: retainedRoot, artifactSha256, source: f.source, envFingerprint: f.envFingerprint }), f.manifest);
  } finally { await rm(retainedRoot, { recursive: true, force: true }); }

  await writeFile(path.join(f.cwd, 'dist/index.html'), 'tampered');
  await assert.rejects(() => assertBuiltArtifact({ cwd: f.cwd, artifactSha256, source: f.source, envFingerprint: f.envFingerprint }), /artifact hash|hash differs/u);
});

test('buildWranglerWebDeployEnv separates write deploy token from read-only token, honors explicit baseEnv isolation, and fails closed in GitHub Actions', async t => {
  const prevGha = process.env.GITHUB_ACTIONS;
  const prevDeploy = process.env.LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN;
  try {
    process.env.GITHUB_ACTIONS = 'true';
    delete process.env.LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN;

    // Explicit baseEnv isolation: passing {} does not leak ambient process.env.GITHUB_ACTIONS.
    const isolatedEnv = buildWranglerWebDeployEnv({});
    assert.equal(isolatedEnv.CLOUDFLARE_API_TOKEN, undefined);
    assert.equal(isolatedEnv.CLOUDFLARE_ACCOUNT_ID, 'e41db829dabe9993f03674afdfd56510');
    assert.equal(isolatedEnv.WRANGLER_SEND_METRICS, 'false');

    // Default call (using process.env) fails closed under GitHub Actions without the write token.
    assert.throws(
      () => buildWranglerWebDeployEnv(),
      /LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN/u,
    );

    const deployedEnv = buildWranglerWebDeployEnv({
      LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN: 'read-only-secret',
      LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN: 'web-write-secret',
      GITHUB_ACTIONS: 'true',
    });
    assert.equal(deployedEnv.CLOUDFLARE_API_TOKEN, 'web-write-secret');
    assert.equal(deployedEnv.LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN, undefined);
    assert.equal(deployedEnv.CLOUDFLARE_ACCOUNT_ID, 'e41db829dabe9993f03674afdfd56510');
    assert.equal(deployedEnv.WRANGLER_SEND_METRICS, 'false');

    assert.throws(
      () => buildWranglerWebDeployEnv({ GITHUB_ACTIONS: 'true', LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN: 'read-only-only' }),
      /LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN/u,
    );

    const f = await fixture(); t.after(f.cleanup);
    let deployCalls = 0;
    await assert.rejects(() => deployHosting({
      cwd: f.cwd, base: f.base,
      env: { GITHUB_ACTIONS: 'true', LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN: 'read-only-only' },
      assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint },
      observeSource: async () => f.observation,
      readLiveManifest: async () => ({ revision: f.observation.revision, tree: f.observation.tree, fingerprint: f.observation.fingerprint, hotfixes: [] }),
      observeProvider: () => provider(OLD_VERSION_UUID),
      runDeploy: () => { deployCalls += 1; },
    }), /LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN/u);
    assert.equal(deployCalls, 0);
  } finally {
    if (prevGha === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = prevGha;
    if (prevDeploy === undefined) delete process.env.LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN;
    else process.env.LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN = prevDeploy;
  }
});

test('deployHosting uploads, drift-checks, promotes via Cloudflare Wrangler versions, and returns uniform outcome plus rollback and verify commands', async t => {
  const f = await fixture(); t.after(f.cleanup);
  let deployed = false;
  let operationId;
  let sourceReads = 0;
  const calls = [];
  const result = await deployHosting({
    cwd: f.cwd, base: f.base, env: {}, objective: 'candidate release',
    assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint },
    observeSource: async () => {
      sourceReads += 1;
      return sourceReads < 2
        ? f.observation
        : { ...f.observation, revision: f.source.revision, tree: f.source.tree, fingerprint: hash(JSON.stringify(f.manifest)), manifest: f.manifest, evidenceRef: 'fixture://live' };
    },
    readLiveManifest: async () => ({ revision: f.observation.revision, tree: f.observation.tree, fingerprint: f.observation.fingerprint, envFingerprint: f.envFingerprint, hotfixes: [] }),
    observeProvider: () => deployed ? provider(NEW_VERSION_UUID, `[luyentap:${operationId}] candidate release`) : provider(OLD_VERSION_UUID),
    runDeploy: async (args, deployEnv) => {
      calls.push({ args, deployEnv });
      assert(args.includes('cloudflare-wrangler'));
      assert(args.includes('cloudflare/wrangler.web.jsonc'));
      if (args.includes('upload')) {
        operationId = args[args.indexOf('--message') + 1].match(/\[luyentap:([0-9a-f-]+)\]/u)[1];
        return { stdout: `Worker Version ID: ${NEW_VERSION_UUID}\n`, stderr: '' };
      }
      if (args.includes('deploy')) {
        assert(args.includes(`${NEW_VERSION_UUID}@100%`));
        assert(args.includes('--yes'));
        deployed = true;
        return { stdout: 'Deployed', stderr: '' };
      }
      throw new Error(`Unexpected wrangler invocation: ${args.join(' ')}`);
    },
    poll: { timeoutMs: 10, initialDelayMs: 0, maxDelayMs: 0, sleep: async () => {} },
  });
  assert.equal(calls.length, 2);
  assert.equal(result.id, operationId);
  assert.equal(result.operationId, operationId);
  assert.equal(result.status, 'verified');
  assert.equal(sourceReads, 2);
  assert.equal(result.siteUrl, 'https://hocthem.net');
  assert.equal(result.revision, f.source.revision);
  assert.equal(result.priorVersion, OLD_VERSION_UUID);
  assert.equal(result.uploadedVersionId, NEW_VERSION_UUID);
  assert.equal(result.liveVersion, NEW_VERSION_UUID);
  assert.equal(
    result.rollbackCommand,
    `node scripts/tooling-where.mjs --exec cloudflare-wrangler versions deploy ${OLD_VERSION_UUID}@100% --config cloudflare/wrangler.web.jsonc --message rollback:${OLD_VERSION_UUID} --yes`,
  );
  assert.match(result.verifyCommand, /npm run release:verify-existing -- --operation-id/u);
});

test('mutating Hosting deploys reject non-main revisions unless --allow-non-main is explicit', async () => {
  const revision = 'a'.repeat(40);
  const protectedRevision = 'b'.repeat(40);
  const runGit = async args => {
    assert.deepEqual(args, ['ls-remote', 'origin', 'refs/heads/main']);
    return `${protectedRevision}\trefs/heads/main\n`;
  };

  await assert.rejects(
    () => assertHostingProtectedMain({ revision, runGit }),
    /Production Hosting deploy requires HEAD .* to match protected origin\/main/u,
  );

  let bypassCalls = 0;
  const bypassed = await assertHostingProtectedMain({
    revision,
    allowNonMain: true,
    runGit: async () => {
      bypassCalls += 1;
      return `${protectedRevision}\trefs/heads/main\n`;
    },
  });
  assert.equal(bypassed, null);
  assert.equal(bypassCalls, 0);
});

test('CI deploy-built Hosting publication trusts the workflow main pin while local deploy-built remains guarded', () => {
  assert.equal(shouldSkipHostingProtectedMain({ deployBuilt: true, githubActions: 'true', githubRef: 'refs/heads/main' }), true);
  assert.equal(shouldSkipHostingProtectedMain({ deployBuilt: true, githubActions: 'true', githubRef: 'refs/heads/feature' }), false);
  assert.equal(shouldSkipHostingProtectedMain({ deployBuilt: true, githubActions: undefined, githubRef: 'refs/heads/main' }), false);
  assert.equal(shouldSkipHostingProtectedMain({ deployBuilt: false, githubActions: 'true', githubRef: 'refs/heads/main' }), false);
});

test('deployHosting rejects duplicate publication, tampered artifacts, caller dependency evidence, and pre-deploy drift without rollback spam', async t => {
  const f = await fixture(); t.after(f.cleanup);
  let deploys = 0;
  const duplicateSource = await collectSourceState(f.cwd, f.source.revision);
  const duplicateAssessment = {
    schemaVersion: 1, mode: 'release', target: 'hosting',
    decision: 'PASS', source: duplicateSource,
    observed: { ...f.observation, revision: f.source.revision, tree: f.source.tree, manifest: f.manifest },
    productionEnvFingerprint: f.envFingerprint,
  };
  await assert.rejects(() => deployHosting({ cwd: f.cwd, base: f.source.revision, env: {}, assessment: duplicateAssessment, observeProvider: () => provider(OLD_VERSION_UUID), runDeploy: () => { deploys += 1; } }), /already published/u);
  await assert.rejects(() => deployHosting({ cwd: f.cwd, base: f.base, env: {}, assessment: { schemaVersion: 1, mode: 'release', target: 'all', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint }, observeProvider: () => provider(OLD_VERSION_UUID), runDeploy: () => { deploys += 1; } }), /exact-source assessment/u);
  await assert.rejects(() => deployHosting({ cwd: f.cwd, base: f.base, env: {}, assessment: { schemaVersion: 1, mode: 'acceptance', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint }, observeProvider: () => provider(OLD_VERSION_UUID), runDeploy: () => { deploys += 1; } }), /exact-source assessment/u);

  const tampered = await fixture(); t.after(tampered.cleanup);
  await writeFile(path.join(tampered.cwd, 'dist/index.html'), 'tampered');
  await assert.rejects(() => deployHosting({
    cwd: tampered.cwd, base: tampered.base, env: {},
    assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: tampered.source, observed: tampered.observation, productionEnvFingerprint: tampered.envFingerprint },
    observeProvider: () => provider(OLD_VERSION_UUID), runDeploy: () => { deploys += 1; },
  }), /hash differs|artifact/u);

  const staleHotfixes = await fixture(); t.after(staleHotfixes.cleanup);
  await assert.rejects(() => deployHosting({
    cwd: staleHotfixes.cwd, base: staleHotfixes.base, env: {},
    assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: staleHotfixes.source, observed: staleHotfixes.observation, productionEnvFingerprint: staleHotfixes.envFingerprint, hotfixes: [{ revision: 'd'.repeat(40) }] },
    observeProvider: () => provider(OLD_VERSION_UUID), runDeploy: () => { deploys += 1; },
  }), /hotfix metadata differs/u);

  const callerDeps = await fixture(); t.after(callerDeps.cleanup);
  await assert.rejects(() => deployHosting({
    cwd: callerDeps.cwd, base: callerDeps.base, env: {},
    assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: callerDeps.source, observed: callerDeps.observation, productionEnvFingerprint: callerDeps.envFingerprint, hostingDependencies: { scope: 'hosting-dependencies' } },
    observeProvider: () => provider(OLD_VERSION_UUID), runDeploy: () => { deploys += 1; },
  }), /caller-supplied Hosting dependency/u);

  const drift = await fixture(); t.after(drift.cleanup);
  const errors = [];
  const originalError = console.error;
  console.error = value => errors.push(String(value));
  try {
    await assert.rejects(
      () => deployHosting({
        cwd: drift.cwd, base: drift.base, env: {},
        assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: drift.source, observed: drift.observation, productionEnvFingerprint: drift.envFingerprint },
        observeSource: async () => { throw new Error('observeSource must only run after deployment'); },
        readLiveManifest: async () => ({ revision: drift.observation.revision, tree: drift.observation.tree, fingerprint: 'changed-live', hotfixes: [] }),
        observeProvider: () => provider(OLD_VERSION_UUID),
        runDeploy: () => { deploys += 1; },
      }),
      error => {
        assert.match(error.message, /production changed/u);
        assert.equal(error.operationId, undefined);
        assert.equal(error.rollbackCommand, undefined);
        return true;
      },
    );
  } finally { console.error = originalError; }
  assert.equal(errors.length, 0);
  assert.equal(deploys, 0);
});

test('deployHosting rejects an unexpected approved provider identity before publication', async t => {
  const f = await fixture(); t.after(f.cleanup);
  let deploys = 0;
  const errors = [];
  const originalError = console.error;
  console.error = value => errors.push(String(value));
  try {
    await assert.rejects(() => deployHosting({
      cwd: f.cwd, base: f.base, env: {},
      assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint },
      expectedPriorProviderIdentity: 'unexpected@identity',
      observeProvider: () => provider(OLD_VERSION_UUID),
      readLiveManifest: async () => { throw new Error('manifest readback must not run'); },
      runDeploy: () => { deploys += 1; },
    }), /production changed while preparing publication/u);
  } finally { console.error = originalError; }
  assert.equal(deploys, 0);
  assert.equal(errors.length, 0);
});

test('resolveBuiltDeploymentAssessment reuses a clean Hosting receipt and fails closed on live drift', async t => {
  const f = await fixture(); t.after(f.cleanup);
  const receiptPath = path.join(os.tmpdir(), `luyentap-receipt-${crypto.randomUUID()}.json`);
  t.after(() => rm(receiptPath, { force: true }));
  const observedProviderIdentity = `${OLD_VERSION_UUID}@${OLD_VERSION_UUID}-time`;
  const receipt = {
    schemaVersion: 1, mode: 'release', target: 'hosting',
    decision: 'PASS', source: f.source, observed: f.observation, observedProviderIdentity,
    productionEnvFingerprint: f.envFingerprint, hotfixes: [],
  };
  await writeFile(receiptPath, JSON.stringify(receipt));
  const loaded = { envFingerprint: f.envFingerprint, envFile: 'unused' };
  const readLiveManifest = async () => ({ revision: f.observation.revision, tree: f.observation.tree,
    fingerprint: f.observation.fingerprint, envFingerprint: f.envFingerprint, hotfixes: [] });
  const reused = await resolveBuiltDeploymentAssessment({ cwd: f.cwd, loaded, assessmentFile: receiptPath,
    observedFingerprint: f.observation.fingerprint, observedProviderIdentity,
    observeSource: async () => { throw new Error('observeHosting should be skipped for a clean Hosting receipt'); },
    observeProvider: () => provider(OLD_VERSION_UUID), readLiveManifest });
  assert.equal(reused.reused, true);
  assert.equal(reused.assessment.decision, 'PASS');

  for (const override of [{ target: 'all' }, { mode: 'hotfix' }, { schemaVersion: 2 }]) {
    const unboundPath = path.join(os.tmpdir(), `luyentap-receipt-unbound-${crypto.randomUUID()}.json`);
    t.after(() => rm(unboundPath, { force: true }));
    await writeFile(unboundPath, JSON.stringify({ ...receipt, ...override }));
    let unboundObserve = 0;
    const fallbackUnbound = await resolveBuiltDeploymentAssessment({
      cwd: f.cwd, loaded, assessmentFile: unboundPath,
      observedFingerprint: f.observation.fingerprint, observedProviderIdentity,
      observeSource: async () => { unboundObserve += 1; return f.observation; },
      observeProvider: () => provider(OLD_VERSION_UUID), readLiveManifest,
      assessRelease: async () => ({ schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS',
        source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint, findings: [] }),
    });
    assert.equal(fallbackUnbound.reused, false);
    assert.equal(unboundObserve, 1);
  }

  await assert.rejects(() => resolveBuiltDeploymentAssessment({ cwd: f.cwd, loaded, assessmentFile: receiptPath,
    observedFingerprint: f.observation.fingerprint, observedProviderIdentity,
    observeSource: async () => { throw new Error('observeHosting should be skipped on drift'); },
    observeProvider: () => provider(NEW_VERSION_UUID), readLiveManifest }), /production Hosting changed since the approved observation/u);
  await assert.rejects(() => resolveBuiltDeploymentAssessment({ cwd: f.cwd, loaded, assessmentFile: receiptPath,
    observedFingerprint: f.observation.fingerprint, observedProviderIdentity,
    observeSource: async () => { throw new Error('observeHosting should be skipped on drift'); },
    observeProvider: () => provider(OLD_VERSION_UUID), readLiveManifest: async () => ({ ...await readLiveManifest(), fingerprint: 'd'.repeat(64) }) }), /production Hosting changed since the approved observation/u);

  const migrationRoot = await fixture(); t.after(migrationRoot.cleanup);
  await mkdir(path.join(migrationRoot.cwd, 'scripts/migrations'), { recursive: true });
  await writeFile(path.join(migrationRoot.cwd, 'scripts/migrations/step.mjs'), 'export const x = 1;\n');
  git(migrationRoot.cwd, 'add', '.');
  git(migrationRoot.cwd, 'commit', '-qm', 'migration step');
  const migrationSource = await collectSourceState(migrationRoot.cwd, migrationRoot.base);
  const migrationReceiptPath = path.join(os.tmpdir(), `luyentap-receipt-mig-${crypto.randomUUID()}.json`);
  t.after(() => rm(migrationReceiptPath, { force: true }));
  await writeFile(migrationReceiptPath, JSON.stringify({
    schemaVersion: 1, mode: 'release', target: 'hosting',
    decision: 'PASS', source: migrationSource, observed: migrationRoot.observation, observedProviderIdentity,
    productionEnvFingerprint: migrationRoot.envFingerprint, hotfixes: [],
  }));
  let fallbackCalls = 0;
  const fallbackResult = await resolveBuiltDeploymentAssessment({
    cwd: migrationRoot.cwd, loaded: { envFingerprint: migrationRoot.envFingerprint, envFile: 'unused' },
    assessmentFile: migrationReceiptPath, observedFingerprint: migrationRoot.observation.fingerprint, observedProviderIdentity,
    observeSource: async () => { fallbackCalls += 1; return migrationRoot.observation; },
    observeProvider: () => provider(OLD_VERSION_UUID),
    readLiveManifest: async () => ({ revision: migrationRoot.observation.revision, tree: migrationRoot.observation.tree,
      fingerprint: migrationRoot.observation.fingerprint, envFingerprint: migrationRoot.envFingerprint, hotfixes: [] }),
    assessRelease: async () => ({ schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'REVIEW_REQUIRED', source: migrationSource, observed: migrationRoot.observation,
      productionEnvFingerprint: migrationRoot.envFingerprint, findings: [] }),
  });
  assert.equal(fallbackResult.reused, false);
  assert.equal(fallbackCalls, 1);
  assert.equal(fallbackResult.assessment.decision, 'REVIEW_REQUIRED');
});

test('deployHosting separates spawn failures, upload failures, pre-promotion drift, deploy failures, and post-deploy readback failures', async t => {
  const f = await fixture(); t.after(f.cleanup);
  const spawnErrors = [];
  const original = console.error;
  console.error = value => spawnErrors.push(String(value));
  try {
    const enoent = Object.assign(new Error('spawn wrangler ENOENT'), { code: 'ENOENT' });
    await assert.rejects(() => deployHosting({
      cwd: f.cwd, base: f.base, env: {},
      assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint },
      observeSource: async () => f.observation,
      readLiveManifest: async () => ({ revision: f.observation.revision, tree: f.observation.tree, fingerprint: f.observation.fingerprint, hotfixes: [] }),
      observeProvider: () => provider(OLD_VERSION_UUID),
      runDeploy: () => { throw enoent; },
    }), error => {
      assert.equal(error.code, 'ENOENT');
      assert.equal(error.operationId, undefined);
      assert.equal(error.rollbackCommand, undefined);
      assert.equal(error.phase, undefined);
      return true;
    });
    assert.equal(spawnErrors.length, 0);

    // Upload failure does not claim a live rollback because traffic has not changed.
    await assert.rejects(() => deployHosting({
      cwd: f.cwd, base: f.base, env: {},
      assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint },
      observeSource: async () => f.observation,
      readLiveManifest: async () => ({ revision: f.observation.revision, tree: f.observation.tree, fingerprint: f.observation.fingerprint, hotfixes: [] }),
      observeProvider: () => provider(OLD_VERSION_UUID),
      runDeploy: () => { throw new Error('upload exited with 1'); },
    }), error => {
      assert.equal(error.phase, 'upload');
      assert.equal(error.rollbackCommand, undefined);
      return true;
    });

    // Drift between versions upload and versions deploy aborts promotion without rollback spam.
    let providerChecks = 0;
    let promoted = false;
    await assert.rejects(() => deployHosting({
      cwd: f.cwd, base: f.base, env: {},
      assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint },
      observeSource: async () => f.observation,
      readLiveManifest: async () => ({ revision: f.observation.revision, tree: f.observation.tree, fingerprint: f.observation.fingerprint, hotfixes: [] }),
      observeProvider: () => (++providerChecks <= 2 ? provider(OLD_VERSION_UUID) : provider(OTHER_VERSION_UUID)),
      runDeploy: args => {
        if (args.includes('upload')) return { stdout: `Worker Version ID: ${NEW_VERSION_UUID}\n`, stderr: '' };
        promoted = true;
        return { stdout: '', stderr: '' };
      },
    }), error => {
      assert.equal(error.phase, 'pre-deploy-drift');
      assert.equal(error.uploadedVersionId, NEW_VERSION_UUID);
      assert.equal(error.rollbackCommand, undefined);
      return true;
    });
    assert.equal(promoted, false);

    const deployErrors = [];
    console.error = value => deployErrors.push(String(value));
    await assert.rejects(() => deployHosting({
      cwd: f.cwd, base: f.base, env: {},
      assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint },
      observeSource: async () => f.observation,
      readLiveManifest: async () => ({ revision: f.observation.revision, tree: f.observation.tree, fingerprint: f.observation.fingerprint, hotfixes: [] }),
      observeProvider: () => provider(OLD_VERSION_UUID),
      runDeploy: args => {
        if (args.includes('upload')) return { stdout: `Worker Version ID: ${NEW_VERSION_UUID}\n`, stderr: '' };
        throw new Error('deploy exited with 1');
      },
    }), error => {
      assert.equal(error.phase, 'deploy');
      assert.equal(error.uploadedVersionId, NEW_VERSION_UUID);
      assert.match(error.rollbackCommand, /cloudflare-wrangler versions deploy/u);
      assert.match(error.verifyCommand, /release:verify-existing/u);
      return true;
    });
    assert(deployErrors.some(value => /verify live state before retrying/u.test(value)));
    assert(deployErrors.some(value => /Rollback command: node scripts\/tooling-where\.mjs --exec cloudflare-wrangler versions deploy/u.test(value)));

    const readbackErrors = [];
    console.error = value => readbackErrors.push(String(value));
    await assert.rejects(() => deployHosting({
      cwd: f.cwd, base: f.base, env: {},
      assessment: { schemaVersion: 1, mode: 'release', target: 'hosting', decision: 'PASS', source: f.source, observed: f.observation, productionEnvFingerprint: f.envFingerprint },
      observeSource: async () => f.observation,
      readLiveManifest: async () => ({ revision: f.observation.revision, tree: f.observation.tree, fingerprint: f.observation.fingerprint, hotfixes: [] }),
      observeProvider: () => provider(OLD_VERSION_UUID),
      runDeploy: args => (args.includes('upload') ? { stdout: `Worker Version ID: ${NEW_VERSION_UUID}\n`, stderr: '' } : { stdout: '', stderr: '' }),
      poll: { timeoutMs: 0, initialDelayMs: 0, maxDelayMs: 0, sleep: async () => {} },
    }), error => {
      assert.equal(error.phase, 'readback');
      assert.match(error.message, /verification|timed out/u);
      assert.match(error.rollbackCommand, /cloudflare-wrangler versions deploy/u);
      assert.match(error.verifyCommand, /release:verify-existing/u);
      return true;
    });
    assert(readbackErrors.some(value => /live readback did not confirm/u.test(value)));
    assert(readbackErrors.some(value => /Rollback command: node scripts\/tooling-where\.mjs --exec cloudflare-wrangler versions deploy/u.test(value)));
    assert(readbackErrors.some(value => /Verify command: npm run release:verify-existing/u.test(value)));
  } finally { console.error = original; }
});

test('verifyExistingHosting polls and validates operation, manifest, revision, and tree', async () => {
  const operationId = '00000000-0000-4000-8000-000000000000';
  let sourceAttempts = 0;
  const sleeps = [];
  const result = await verifyExistingHosting({
    operationId, expectedManifestSha256: 'a'.repeat(64), expectedRevision: 'b'.repeat(40), expectedTree: 'c'.repeat(40),
    observeProvider: () => provider(NEW_VERSION_UUID, `[luyentap:${operationId}] candidate`),
    observeSource: async () => {
      sourceAttempts += 1;
      return {
        revision: 'b'.repeat(40),
        tree: 'c'.repeat(40),
        fingerprint: sourceAttempts < 2 ? '0'.repeat(64) : 'a'.repeat(64),
        manifest: { files: [{}] },
        evidenceRef: 'fixture://source',
      };
    },
    poll: { timeoutMs: 1000, initialDelayMs: 50, maxDelayMs: 100, sleep: async ms => { sleeps.push(ms); } },
  });
  assert.equal(result.id, operationId);
  assert.equal(result.operationId, operationId);
  assert.equal(result.status, 'verified');
  assert.equal(result.siteUrl, 'https://hocthem.net');
  assert.equal(result.verifiedFiles, 1);
  assert.deepEqual(sleeps, [50]);
});

test('verifyExistingHosting verifies an earlier operation when main advances without binding current HEAD tree', async () => {
  const earlierOp = '11111111-1111-4111-8111-111111111111';
  const earlierRevision = 'd'.repeat(40);
  const earlierTree = 'e'.repeat(40);
  const earlierManifest = 'f'.repeat(64);
  const byOpOnly = await verifyExistingHosting({
    operationId: earlierOp,
    observeProvider: () => provider(NEW_VERSION_UUID, `[luyentap:${earlierOp}] release A`),
    observeSource: async () => ({
      revision: earlierRevision,
      tree: earlierTree,
      fingerprint: earlierManifest,
      manifest: { files: [{}] },
      evidenceRef: 'fixture://source',
    }),
    poll: { timeoutMs: 100, initialDelayMs: 0, maxDelayMs: 0, sleep: async () => {} },
  });
  assert.equal(byOpOnly.operationId, earlierOp);
  assert.equal(byOpOnly.revision, earlierRevision);

  const byOpAndRevision = await verifyExistingHosting({
    operationId: earlierOp,
    expectedManifestSha256: earlierManifest,
    expectedRevision: earlierRevision,
    observeProvider: () => provider(NEW_VERSION_UUID, `[luyentap:${earlierOp}] release A`),
    observeSource: async () => ({
      revision: earlierRevision,
      tree: earlierTree,
      fingerprint: earlierManifest,
      manifest: { files: [{}] },
      evidenceRef: 'fixture://source',
    }),
    poll: { timeoutMs: 100, initialDelayMs: 0, maxDelayMs: 0, sleep: async () => {} },
  });
  assert.equal(byOpAndRevision.manifestSha256, earlierManifest);

  await assert.rejects(() => verifyExistingHosting({
    operationId: earlierOp,
    expectedRevision: '1'.repeat(40),
    observeProvider: () => provider(NEW_VERSION_UUID, `[luyentap:${earlierOp}] release A`),
    observeSource: async () => ({
      revision: earlierRevision,
      tree: earlierTree,
      fingerprint: earlierManifest,
      manifest: { files: [{}] },
    }),
    poll: { timeoutMs: 0, initialDelayMs: 0, maxDelayMs: 0, sleep: async () => {} },
  }), /revision differs from expected/u);
});

test('verifyExistingHosting rejects mismatch, mid-read change, invalid inputs, and timeout without loading env', async () => {
  const operationId = '00000000-0000-4000-8000-000000000000';
  await assert.rejects(() => verifyExistingHosting({}), /requires operationId/u);
  await assert.rejects(() => verifyExistingHosting({ expectedRevision: 'bad' }), /40-hex/u);
  await assert.rejects(() => verifyExistingHosting({ operationId: 'bad' }), /UUID/u);
  let providerRead = 0;
  await assert.rejects(() => verifyExistingHosting({
    operationId,
    observeProvider: () => provider(++providerRead === 1 ? OLD_VERSION_UUID : NEW_VERSION_UUID, `[luyentap:${operationId}] x`),
    observeSource: async () => ({ fingerprint: 'a'.repeat(64), revision: 'b'.repeat(40), tree: 'c'.repeat(40), manifest: { files: [{}] } }),
    poll: { timeoutMs: 0, initialDelayMs: 0, maxDelayMs: 0, sleep: async () => {} },
  }), /provider release changed/u);
  await assert.rejects(() => verifyExistingHosting({
    expectedManifestSha256: 'a'.repeat(64),
    observeProvider: () => provider(NEW_VERSION_UUID, `[luyentap:${operationId}] x`),
    observeSource: async () => ({ fingerprint: 'b'.repeat(64), revision: 'c'.repeat(40), tree: 'd'.repeat(40) }),
    poll: { timeoutMs: 0, initialDelayMs: 0, maxDelayMs: 0, sleep: async () => {} },
  }), /timed out/u);

  const cliResult = spawnSync(process.execPath, [deploymentScript, '--verify-existing', 'not-an-operation'], {
    cwd: repositoryRoot, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, LUYENTAP_PRODUCTION_ENV_FILE: 'missing-production-environment' },
  });
  assert.equal(cliResult.status, 1);
  assert.match(cliResult.stderr, /operationId must be a UUID/u);
  assert.doesNotMatch(cliResult.stderr, /missing-production-environment/u);
  assert.doesNotMatch(cliResult.stdout, /Building|Deploying/u);
});

test('operation outcome writes configured structured JSON', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'outcome-test-')); t.after(() => rm(cwd, { recursive: true, force: true }));
  const file = path.join(cwd, 'outcome.json');
  await writeOperationOutcome({ file, outcome: { id: 'op', operationId: 'op', status: 'verified', siteUrl: 'https://hocthem.net' }, cwd });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { id: 'op', operationId: 'op', status: 'verified', siteUrl: 'https://hocthem.net' });
});

test('missing production environment is rejected before build and duplicate --build-only flag is accepted', async () => {
  const result = spawnSync(process.execPath, [deploymentScript, '--build-only', '--build-only'], {
    cwd: repositoryRoot, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, LUYENTAP_PRODUCTION_ENV_FILE: path.join(os.tmpdir(), 'missing-production-env') },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing .*production-env/u);
});

test('assertProductionBundle rejects any .map file inside dist/ and passes once removed', async t => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-prod-bundle-map-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  const assetsDir = path.join(tempDir, 'dist', 'assets');
  await mkdir(assetsDir, { recursive: true });
  await writeFile(path.join(tempDir, 'dist', 'index.html'), '<!doctype html><html><body>ok</body></html>');
  await writeFile(path.join(assetsDir, 'index-abc.js'), 'console.log("ok");\n');
  const mapPath = path.join(assetsDir, 'index-abc.js.map');
  await writeFile(mapPath, '{"version":3,"sources":["src/main.tsx"],"mappings":""}');

  await assert.rejects(() => assertProductionBundle(tempDir), /source map/u);

  await unlink(mapPath);
  await assert.doesNotReject(() => assertProductionBundle(tempDir));
});

test('assertProductionBundle rejects unreplaced import.meta.env in built JS bundles', async t => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-prod-bundle-env-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  const assetsDir = path.join(tempDir, 'dist', 'assets');
  await mkdir(assetsDir, { recursive: true });
  await writeFile(path.join(tempDir, 'dist', 'index.html'), '<!doctype html><html><body>ok</body></html>');
  const jsPath = path.join(assetsDir, 'index-abc.js');
  await writeFile(jsPath, 'export const env = import.meta.env ?? {};\n');

  await assert.rejects(() => assertProductionBundle(tempDir), /unreplaced import\.meta\.env/u);

  await writeFile(jsPath, 'export const env = { MODE: "production" };\n');
  await assert.doesNotReject(() => assertProductionBundle(tempDir));
});

test('buildProductionBundle fails non-vacuously when build emits zero .map files', async t => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-prod-no-maps-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  const releaseSha = 'a'.repeat(40);

  await assert.rejects(
    () => buildProductionBundle({
      cwd: tempDir,
      env: { NODE_ENV: 'production' },
      releaseSha,
      envFingerprint: 'e'.repeat(64),
      buildInputFingerprint: 'f'.repeat(64),
      saveSourcemapsDir: '',
      runCommand: async args => {
        if (args.includes('vite')) {
          await mkdir(path.join(tempDir, 'dist', 'assets'), { recursive: true });
          await writeFile(path.join(tempDir, 'dist', 'index.html'), '<!doctype html>ok');
          await writeFile(path.join(tempDir, 'dist', 'assets', 'index-abc.js'), 'console.log(1);');
        }
      },
      writeManifest: async () => { throw new Error('writeManifest must not run without source maps'); },
      assertArtifact: async () => { throw new Error('assertArtifact must not run without source maps'); },
    }),
    /did not emit any hidden source maps/u,
  );
});

test('buildProductionBundle injects release env, saves hidden maps, deletes dist maps before assertion, and returns manifest', async t => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-prod-maps-flow-'));
  const saveDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-saved-maps-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  t.after(() => rm(saveDir, { recursive: true, force: true }));

  const releaseSha = 'b'.repeat(40);
  const envFingerprint = 'c'.repeat(64);
  const buildInputFingerprint = 'd'.repeat(64);
  const calls = [];
  let buildEnvCaptured = null;
  let mapCountAtBudgetCheck = null;
  let mapCountAtAssertBundle = null;
  const stubManifest = {
    schemaVersion: 1,
    environment: 'production',
    project: 'temp-a1437',
    site: 'kahut1',
    revision: releaseSha,
    tree: '1'.repeat(40),
    envFingerprint,
    buildInputFingerprint,
    files: [{ path: '/index.html', sha256: '2'.repeat(64) }],
  };
  const mapContent = '{"version":3,"file":"index-abc.js","sources":["src/main.tsx"],"mappings":""}';

  const manifest = await buildProductionBundle({
    cwd: tempDir,
    env: { NODE_ENV: 'production', VITE_FIREBASE_PROJECT_ID: 'temp-a1437' },
    releaseSha,
    hotfixes: [],
    envFingerprint,
    buildInputFingerprint,
    saveSourcemapsDir: saveDir,
    runCommand: async (args, cmdEnv) => {
      if (args.includes('vite')) {
        calls.push('vite-build');
        buildEnvCaptured = cmdEnv;
        await mkdir(path.join(tempDir, 'dist', 'assets'), { recursive: true });
        await writeFile(path.join(tempDir, 'dist', 'index.html'), '<!doctype html>ok');
        await writeFile(path.join(tempDir, 'dist', 'assets', 'index-abc.js'), 'console.log("prod");');
        await writeFile(path.join(tempDir, 'dist', 'assets', 'index-abc.js.map'), mapContent);
      } else if (args.some(arg => arg.endsWith('check-bundle-budget.mjs'))) {
        calls.push('budget');
        mapCountAtBudgetCheck = await access(path.join(tempDir, 'dist', 'assets', 'index-abc.js.map')).then(() => 1, () => 0);
      }
    },
    assertBundle: async cwd => {
      calls.push('assert-bundle');
      mapCountAtAssertBundle = await access(path.join(cwd, 'dist', 'assets', 'index-abc.js.map')).then(() => 1, () => 0);
      await assertProductionBundle(cwd);
    },
    writeManifest: async options => {
      calls.push('write-manifest');
      assert.equal(options.envFingerprint, envFingerprint);
      assert.equal(options.buildInputFingerprint, buildInputFingerprint);
      return stubManifest;
    },
    assertArtifact: async (_cwd, receivedManifest) => {
      calls.push('assert-artifact');
      assert.deepEqual(receivedManifest, stubManifest);
      return receivedManifest;
    },
  });

  assert.deepEqual(manifest, stubManifest);
  assert.deepEqual(calls, ['vite-build', 'budget', 'assert-bundle', 'write-manifest', 'assert-artifact']);
  assert.equal(buildEnvCaptured.LUYENTAP_BUILD_SOURCEMAPS, 'hidden');
  assert.equal(buildEnvCaptured.VITE_RELEASE_SHA, releaseSha);
  assert.equal(buildEnvCaptured.VITE_APP_ENV, 'production');
  assert.equal(mapCountAtBudgetCheck, 0);
  assert.equal(mapCountAtAssertBundle, 0);
  const builtJs = await readFile(path.join(tempDir, 'dist', 'assets', 'index-abc.js'), 'utf8');
  const savedMap = JSON.parse(await readFile(path.join(saveDir, 'assets', 'index-abc.js.map'), 'utf8'));
  assert.match(savedMap.debugId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
  assert.equal(builtJs.includes(`//# debugId=${savedMap.debugId}`), true);
  assert.equal(builtJs.includes(`_sentryDebugIds[n]=${JSON.stringify(savedMap.debugId)}`), true);
  assert.equal(builtJs.includes('sourceMappingURL'), false);
  await assert.rejects(() => access(path.join(tempDir, 'dist', 'assets', 'index-abc.js.map')), { code: 'ENOENT' });
});
