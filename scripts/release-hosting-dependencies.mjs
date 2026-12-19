import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { collectSourceState, hostingImpactPaths, sharedHomeworkInputs } from './release-check.mjs';
import { HOSTING_WRANGLER_CONFIG, isObserved, parseJsonc, validateCloudflareWebConfig } from './release-evidence.mjs';
import { assertWorkerAbsent, WorkerAlreadyExistsError, readCloudflareToken, canonical, digest, FIREBASE_DATABASE_URL, FIREBASE_PROJECT_ID, PRIVATE_AUDIO_BUCKET_NAME, PRODUCTION_WORKER_NAMES, readProviderState, workerInvariants, CLOUDFLARE_ZONE_ID, WEB_HOSTING_WORKER_NAME } from './release-provider-readback.mjs';

const observations = new WeakSet();
const hash = value => createHash('sha256').update(value).digest('hex');
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
export const isHostingDependenciesObserved = value => observations.has(value);

export function selectHostingDependencyScope(files) {
  const workers = new Set();
  for (const file of files) {
    if (/^r2-backup-worker\//u.test(file) || sharedHomeworkInputs.includes(file)) workers.add('r2-backup-worker');
    if (/^cloudflare\/(?:wrangler\.notifications\.jsonc|notification-command-worker\.js|notification-release\/notification-command-|homework-notification\.ts|homework-result-authority\.ts|ordinary-rtdb-notifications\.ts|notification-firestore-(?:bridge|auth)\.ts|course-enrollment-approval-(?:handler|route)\.ts)/u.test(file) || file === 'src/services/notificationTemplates.ts' || file === 'src/constants/resultHandleCodec.ts') workers.add('luyentap-notification-command');
    if (/^cloudflare\/(?:wrangler\.notification-firestore-bridge\.jsonc|notification-release\/notification-firestore-)/u.test(file)) workers.add('luyentap-notification-firestore-qa');
    if (/^cloudflare\/(?:wrangler\.thcs-gemma\.jsonc|thcs-gemma-worker\.js|src\/ai-gateway\/|src\/shared\/)/u.test(file)) workers.add('thcs-gemma');
    if (/^cloudflare\/(?:wrangler\.book-pdf\.jsonc|src\/book-source-worker\/)/u.test(file)) workers.add('luyentap-book-pdf-prod');
    if (/^cloudflare\/(?:wrangler\.external-notifications\.jsonc|external-notifications-worker\.ts|external-notifications\/)/u.test(file)) workers.add('luyentap-external-notifications');
    const scheduleChange = /^cloudflare\/(?:wrangler\.teacher-schedule(?:-spare)?\.jsonc|teacher-schedule-(?:worker|store)\.ts)$/u.test(file)
      || file === 'src/types/class.types.ts'
      || file === 'src/types/classAttendance.types.ts'
      || file === 'src/services/teacherSchedule.domain.ts'
      || file === 'src/services/teacherSchedule.service.ts'
      || file === 'src/services/classSchedule.domain.ts'
      || file === 'src/services/classAttendance.domain.ts'
      || file === 'src/services/classScheduleAttendance.service.ts'
      || file === 'src/services/notificationTemplates.ts';
    if (scheduleChange && file !== 'cloudflare/wrangler.teacher-schedule-spare.jsonc') workers.add('luyentap-teacher-schedule');
    const agendaChange = /^cloudflare\/(?:wrangler\.student-agenda(?:-spare)?\.jsonc|student-agenda-(?:worker|object|engine)\.ts)$/u.test(file);
    if (agendaChange && file !== 'cloudflare/wrangler.student-agenda-spare.jsonc') workers.add('luyentap-student-agenda');
    const resultHandlesChange = /^cloudflare\/(?:wrangler\.result-handles(?:-spare)?\.jsonc|result-handles-worker\.ts|src\/result-handles\/)/u.test(file)
      || file === 'src/constants/resultHandleCodec.ts';
    if (resultHandlesChange && file !== 'cloudflare/wrangler.result-handles-spare.jsonc') workers.add('luyentap-result-handles');
    if (/^cloudflare\/(?:wrangler\.jsonc|worker\.js|src\/upload-worker\/|src\/shared\/|src\/book-rollout-)/u.test(file)
      || file === 'src/constants/teacherInviteCode.ts'
      || /^shared\/(?:integrity|reading-v2)\/(?!.*\.(?:test|spec)\.[cm]?[jt]sx?$)/u.test(file)) workers.add('r2-upload-signer');
    if (/^cloudflare\/(?:worker\.js|src\/upload-worker\/|src\/shared\/)/u.test(file) || file === 'src/constants/teacherInviteCode.ts') workers.add('luyentap-book-pdf-prod');
    if (/^cloudflare\//u.test(file) && !agendaChange && !scheduleChange && !resultHandlesChange && !/^cloudflare\/r2-lifecycle\.listening-private\.json$/u.test(file)
      && !/^cloudflare\/(?:__tests__|test|scripts)\//u.test(file) && !/^cloudflare\/vitest[^/]*\.mjs$/u.test(file)
      && !/^cloudflare\/wrangler\.(?:qualification|notifications-spare|thcs-gemma-spare|remote-dev|canary|ticket[^/]*|book-source[^/]*|web)\.jsonc$/u.test(file)
      && !/^cloudflare\/web-static-fallback-worker\.js$/u.test(file)
      && !/^cloudflare\/(?:wrangler\.book-pdf\.jsonc|src\/book-source-worker\/)/u.test(file)
      && !/^cloudflare\/(?:wrangler\.external-notifications\.jsonc|external-notifications-worker\.ts|external-notifications\/)/u.test(file)
      && !/^cloudflare\/(?:wrangler\.notifications\.jsonc|notification-command-worker\.js|notification-release\/notification-command-|homework-notification\.ts|homework-result-authority\.ts|ordinary-rtdb-notifications\.ts|course-enrollment-approval-(?:handler|route)\.ts|wrangler\.notification-firestore-bridge\.jsonc|notification-firestore-(?:bridge|auth)\.ts|notification-release\/notification-firestore-|wrangler\.thcs-gemma\.jsonc|thcs-gemma-worker\.js|src\/ai-gateway\/|wrangler\.jsonc|worker\.js|src\/upload-worker\/|src\/shared\/|src\/book-rollout-)/u.test(file)) {
      workers.add('luyentap-book-pdf-prod'); workers.add('luyentap-notification-command'); workers.add('luyentap-notification-firestore-qa'); workers.add('r2-upload-signer');
    }
  }
  return { rtdbRules: false, rtdbFlags: false,
    firestoreRules: files.includes('firestore.rules'), firestoreIndexes: files.includes('firestore.indexes.json'),
    functions: files.some(file => /^functions\//u.test(file)),
    privateAudio: files.includes('cloudflare/r2-lifecycle.listening-private.json') || files.includes('cloudflare/wrangler.jsonc'),
    workers: [...workers].sort(), cloudflareCommon: workers.size > 0 };
}

export const hasHostingDependencyProbes = scope => Boolean(scope?.rtdbRules || scope?.rtdbFlags || scope?.firestoreRules
  || scope?.firestoreIndexes || scope?.functions || scope?.privateAudio || scope?.cloudflareCommon || scope?.workers?.length);

const indexKey = index => canonical({ collectionGroup: index.collectionGroup, queryScope: index.queryScope, fields: index.fields });
export function validateHostingIndexes({ base, candidate }, observed) {
  assert.deepEqual(candidate.fieldOverrides || [], base.fieldOverrides || [], 'Changed Firestore field overrides require separate qualification');
  assert(Object.keys(candidate).every(key => ['indexes', 'fieldOverrides'].includes(key)) && Array.isArray(candidate.indexes), 'Unsupported Firestore index configuration');
  for (const index of candidate.indexes) {
    assert(Object.keys(index).every(key => ['collectionGroup', 'queryScope', 'fields'].includes(key)) && typeof index.collectionGroup === 'string'
      && ['COLLECTION', 'COLLECTION_GROUP'].includes(index.queryScope) && Array.isArray(index.fields) && index.fields.length >= 2, 'Unsupported composite index declaration');
    for (const field of index.fields) assert(typeof field.fieldPath === 'string' && field.fieldPath !== '__name__'
      && Object.keys(field).length === 2 && (['ASCENDING', 'DESCENDING'].includes(field.order) || field.arrayConfig === 'CONTAINS'), 'Unsupported composite index field');
  }
  const added = candidate.indexes.filter(index => !base.indexes.some(previous => indexKey(previous) === indexKey(index)));
  assert(Array.isArray(observed), 'Native Firestore indexes unavailable');
  for (const index of added) assert(observed.some(actual => {
    const fields = [...actual.fields];
    const last = fields.at(-1), defaultOrder = index.fields.filter(field => field.order).at(-1)?.order || 'ASCENDING';
    if (last?.fieldPath === '__name__' && last.order === defaultOrder) fields.pop();
    return actual.state === 'READY' && actual.name?.startsWith(`projects/temp-a1437/databases/(default)/collectionGroups/${index.collectionGroup}/indexes/`)
      && indexKey({ ...index, queryScope: actual.queryScope, fields }) === indexKey(index);
  }), `Required Firestore index is missing or not READY: ${indexKey(index)}`);
}

// Validation is reusable in tests; only native observation can create trusted evidence.
export function validateHostingDependencies(local, provider) {
  const scope = local.scope || selectHostingDependencyScope(local.source.files);
  assert.deepEqual(local.source, local.actualSource, 'Hosting dependency source changed');
  assert.equal(local.source.dirty, false, 'Hosting dependency source is dirty');
  assert.notEqual(local.source.sourceKnown, false, 'Hosting dependency source is unknown');
  for (const key of ['revision', 'tree', 'baseRevision']) assert.match(local.source[key] ?? '', /^[a-f0-9]{40}$/u, `Hosting dependency ${key} unavailable`);
  assert.match(local.source.fingerprint ?? '', /^[a-f0-9]{64}$/u, 'Hosting dependency source fingerprint unavailable');
  assert.notEqual(local.hosting.sourceKnown, false, 'Hosting source provenance unavailable');
  assert.equal(local.hosting.environment, 'production', 'Hosting dependency observation is not production');
  assert.equal(local.hosting.revision, local.source.baseRevision, 'Hosting dependency base differs from live Hosting');
  assert.equal(local.hosting.tree, local.hosting.baseTree, 'Hosting dependency base tree differs from live Hosting');
  assert.match(local.envFingerprint ?? '', /^[a-f0-9]{64}$/u, 'Hosting dependency environment fingerprint unavailable');
  if (local.environmentBinding) {
    assert(['exact', 'updated'].includes(local.environmentBinding.kind), 'Hosting dependency environment binding kind is invalid');
    assert.equal(local.environmentBinding.productionFingerprint, local.envFingerprint, 'Hosting dependency environment binding differs from candidate');
  }
  assert.equal(local.firebaseRc?.projects?.default, FIREBASE_PROJECT_ID, 'Hosting .firebaserc default project changed');
  validateCloudflareWebConfig(local.webHostingConfig);
  if (scope.rtdbRules) assert.equal(provider.rulesSha256, local.rulesSha256, 'Hosting active RTDB rules differ from candidate');
  if (scope.firestoreRules) {
    assert(local.firestoreRulesSha256s.includes(provider.firestoreRules?.sourceSha256), 'Hosting active Firestore rules differ from candidate');
    assert.equal(provider.firestoreRules?.release?.name, `projects/${FIREBASE_PROJECT_ID}/releases/cloud.firestore`, 'Hosting Firestore project changed');
  }
  if (scope.firestoreIndexes) validateHostingIndexes(local.indexes, provider.firestoreIndexes);
  validateHostingInfrastructure(provider, { scope, lifecycleSha256: local.lifecycleSha256 });
}

const REQUIRED_CLOUDFLARE_CUSTOM_DOMAINS = Object.freeze([
  Object.freeze({
    hostname: 'audio.hocthem.net',
    service: 'r2-upload-signer',
    environment: 'production',
    zone_id: CLOUDFLARE_ZONE_ID,
    enabled: true,
  }),
]);

const OPTIONAL_CLOUDFLARE_CUSTOM_DOMAINS = Object.freeze([
  Object.freeze({
    hostname: 'hocthem.net',
    service: WEB_HOSTING_WORKER_NAME,
    environment: 'production',
    zone_id: CLOUDFLARE_ZONE_ID,
    enabled: true,
  }),
]);

const ALLOWED_CLOUDFLARE_CUSTOM_DOMAINS = new Map(
  [...REQUIRED_CLOUDFLARE_CUSTOM_DOMAINS, ...OPTIONAL_CLOUDFLARE_CUSTOM_DOMAINS].map(domain => [domain.hostname, domain]),
);

function normalizeCloudflareCustomDomains(domains) {
  assert(Array.isArray(domains), 'Hosting custom domains unavailable');
  return domains
    .map(domain => ({
      hostname: domain?.hostname,
      service: domain?.service,
      environment: domain?.environment,
      zone_id: domain?.zone_id,
      enabled: domain?.enabled,
    }))
    .sort((a, b) => String(a.hostname ?? '').localeCompare(String(b.hostname ?? '')));
}

function validateCloudflareCustomDomains(domains) {
  const normalized = normalizeCloudflareCustomDomains(domains);
  const seen = new Set();
  for (const domain of normalized) {
    const expected = ALLOWED_CLOUDFLARE_CUSTOM_DOMAINS.get(domain.hostname);
    assert(expected, `Hosting custom domains changed: unexpected hostname ${domain.hostname ?? '<missing>'}`);
    assert(!seen.has(domain.hostname), `Hosting custom domains changed: duplicate hostname ${domain.hostname}`);
    assert.deepEqual(domain, expected, `Hosting custom domains changed for ${domain.hostname}`);
    seen.add(domain.hostname);
  }
  for (const required of REQUIRED_CLOUDFLARE_CUSTOM_DOMAINS) {
    assert(seen.has(required.hostname), `Hosting custom domains changed: missing required domain ${required.hostname}`);
  }
}

export function validateHostingInfrastructure(provider, { scope, lifecycleSha256 } = {}) {
  scope ||= { rtdbRules: true, rtdbFlags: true, firestoreRules: true, firestoreIndexes: true, functions: true,
    privateAudio: true, workers: [...PRODUCTION_WORKER_NAMES], cloudflareCommon: true };
  if (scope.cloudflareCommon) {
    assert.equal(provider.common?.accountSubdomain?.subdomain, 'iamhuwng', 'Hosting account subdomain changed');
    validateCloudflareCustomDomains(provider.common?.domains);
    assert.deepEqual(provider.common?.routes, [], 'Hosting routes changed');
    assert.deepEqual(provider.common?.zones, [CLOUDFLARE_ZONE_ID], 'Hosting zone inventory changed');
  }
  if (scope.functions) assert.deepEqual(provider.functions, [], 'Hosting dependency Functions inventory changed');
  if (scope.rtdbFlags) {
    assert.equal(provider.writesEnabled, true, 'Hosting dependency authoring writes are disabled');
    assert(provider.restore === null || provider.restore === false || provider.restore?.active === false, 'Hosting dependency restore is active or ambiguous');
  }
  if (scope.privateAudio) {
    const bucket = provider.privateAudioBucket;
    assert.equal(bucket?.bucketName, PRIVATE_AUDIO_BUCKET_NAME, 'Hosting private audio bucket changed');
    assert.equal(bucket.managedDomain?.enabled, false, 'Hosting private audio bucket is public or unavailable');
    assert.deepEqual(bucket.customDomains?.domains, [], 'Hosting private audio custom domains changed');
    assert.equal(digest(bucket.lifecycle), lifecycleSha256, 'Hosting private audio lifecycle changed');
  }
  if (scope.workers?.length) {
    assert.deepEqual(Object.keys(provider.workers || {}).sort(), [...scope.workers].sort(), 'Hosting dependency Worker inventory changed');
  }
  for (const name of scope.workers || []) {
    const worker = provider.workers?.[name];
    assert(worker, `Hosting ${name} state unavailable`);
    assert.equal(typeof worker.versionId, 'string', `Hosting ${name} version unavailable`);
    assert(worker.versionId, `Hosting ${name} version unavailable`);
    assert.deepEqual(worker.deployment, worker.deploymentAfter, `Hosting ${name} deployment changed`);
    assert.deepEqual(worker.deployment.versions, [{ version_id: worker.versionId, percentage: 100 }], `Hosting ${name} traffic is split`);
    assert.deepEqual(worker.settings.bindings, worker.bindings, `Hosting ${name} effective bindings changed`);
    assert(worker.modules?.length > 0, `Hosting ${name} modules unavailable`);
    for (const module of worker.modules) {
      assert.match(module.name ?? '', /\.(m?js)$/u, `Hosting ${name} module type changed`);
      assert.match(module.sha256 ?? '', /^[a-f0-9]{64}$/u, `Hosting ${name} module hash unavailable`);
    }
    const vars = Object.fromEntries(worker.bindings.filter(binding => binding.type === 'plain_text').map(binding => [binding.name, binding.text]));
    if (name === 'luyentap-notification-firestore-qa') {
      assert.equal(vars.FIREBASE_PROJECT_ID, undefined, 'Hosting adapter Firebase project changed');
      assert.equal(vars.FIREBASE_DB_URL, undefined, 'Hosting adapter Firebase database changed');
    } else {
      assert.equal(vars.FIREBASE_PROJECT_ID, FIREBASE_PROJECT_ID, `Hosting ${name} Firebase project changed`);
      assert.equal(vars.FIREBASE_DB_URL, FIREBASE_DATABASE_URL, `Hosting ${name} Firebase database changed`);
    }
    if (name === 'luyentap-teacher-schedule') {
      for (const secretName of ['TEACHER_SCHEDULE_SERVICE_IDENTITY', 'TEACHER_SCHEDULE_GOOGLE_SA_KEY']) {
        assert(
          worker.bindings.some(binding => binding.type === 'secret_text' && binding.name === secretName),
          `Hosting ${name} is missing required secret_text binding ${secretName}`,
        );
      }
    }
    if (name === 'luyentap-result-handles') {
      for (const secretName of ['RESULT_HANDLES_GOOGLE_SA_KEY', 'RESULT_HANDLE_KEYRING']) {
        assert(
          worker.bindings.some(binding => binding.type === 'secret_text' && binding.name === secretName),
          `Hosting ${name} is missing required secret_text binding ${secretName}`,
        );
      }
    }
    if (name === 'luyentap-notification-command') {
      for (const secretName of ['RESULT_HANDLE_KEYRING']) {
        assert(
          worker.bindings.some(binding => binding.type === 'secret_text' && binding.name === secretName),
          `Hosting ${name} is missing required secret_text binding ${secretName}`,
        );
      }
    }
    for (const [key, value] of Object.entries(vars)) if (/EMULATOR/iu.test(key)) {
      assert(key === 'LOCAL_EMULATOR_AUTH' && value === 'false', `Hosting ${name} emulator is enabled or configured`);
    }
  }
}

export const HOSTING_HEALTH_SCOPE = Object.freeze({
  rtdbRules: false,
  rtdbFlags: false,
  firestoreRules: true,
  firestoreIndexes: true,
  functions: true,
  privateAudio: true,
  workers: Object.freeze([...PRODUCTION_WORKER_NAMES]),
  cloudflareCommon: true,
});

const PENDING_BOOTSTRAP_WORKERS = Object.freeze(['luyentap-teacher-schedule']);

// Health checks never create a trusted dependency observation or a release fingerprint.
export async function checkHostingDependencyHealth(cwd, {
  readState = readProviderState, getToken = readCloudflareToken, fetchImpl = fetch,
} = {}) {
  const diagnostics = [];
  try {
    const scope = { ...HOSTING_HEALTH_SCOPE,
      workers: HOSTING_HEALTH_SCOPE.workers.filter(name => !PENDING_BOOTSTRAP_WORKERS.includes(name)) };
    const provider = await readState(cwd, { ...scope, hosting: true, onDiagnostic: message => diagnostics.push(message) });
    const lifecycle = JSON.parse(await readFile(path.join(cwd, 'cloudflare/r2-lifecycle.listening-private.json'), 'utf8'));
    validateHostingInfrastructure(provider, { scope, lifecycleSha256: digest(lifecycle) });
    for (const name of PENDING_BOOTSTRAP_WORKERS) {
      try {
        await assertWorkerAbsent(cwd, name, { fetchImpl, getToken: root => getToken(root, { hosting: true }) });
      } catch (error) {
        if (!(error instanceof WorkerAlreadyExistsError)) throw error;
        const workerScope = { workers: [name] };
        const deployed = await readState(cwd, { ...workerScope, hosting: true });
        validateHostingInfrastructure(deployed, { scope: workerScope });
        continue;
      }
      diagnostics.push('Pending first-deploy Worker not yet bootstrapped: ' + name
        + '; Hosting publication remains fail-closed when its files change.');
    }
    diagnostics.push('RTDB rules and system flags readback require operator credentials and are verified separately by npm run deploy:rules.');
    return { readOnly: true, authorization: 'NOT_AUTHORIZED', status: 'HEALTHY', diagnostics };
  } catch (error) {
    return { readOnly: true, authorization: 'NOT_AUTHORIZED', status: 'UNVERIFIED', diagnostics: [...diagnostics, 'RTDB rules and system flags readback require operator credentials and are verified separately by npm run deploy:rules.', error.message] };
  }
}

const git = (cwd, args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert(!result.error && result.status === 0, `Hosting dependency Git read failed: ${args[0]}`);
  return result.stdout.trim();
};

async function readLocal(cwd, source, hostingObservation, envFingerprint) {
  const actualSource = await collectSourceState(cwd, source.baseRevision);
  const impactPaths = hostingImpactPaths(cwd, actualSource);
  const scope = selectHostingDependencyScope(impactPaths);
  const environmentBinding = {
    kind: envFingerprint === hostingObservation.manifest.envFingerprint ? 'exact' : 'updated',
    productionFingerprint: envFingerprint,
    buildInputFingerprint: envFingerprint,
  };
  const firestore = scope.firestoreRules ? (await readFile(path.join(cwd, 'firestore.rules'), 'utf8')).replace(/\r\n/gu, '\n') : null;
  return { source, actualSource, hosting: { revision: hostingObservation.revision, tree: hostingObservation.tree,
    sourceKnown: hostingObservation.sourceKnown, environment: hostingObservation.manifest.environment, fingerprint: hostingObservation.fingerprint,
    baseTree: git(cwd, ['rev-parse', `${actualSource.baseRevision}^{tree}`]), envFingerprint: hostingObservation.manifest.envFingerprint },
  envFingerprint, environmentBinding,
  webHostingConfig: parseJsonc(await readFile(path.join(cwd, HOSTING_WRANGLER_CONFIG), 'utf8')),
  firebaseRc: JSON.parse(await readFile(path.join(cwd, '.firebaserc'), 'utf8')),
  ...(scope.firestoreIndexes ? { indexes: {
    base: JSON.parse(git(cwd, ['show', `${actualSource.baseRevision}:firestore.indexes.json`])),
    candidate: JSON.parse(await readFile(path.join(cwd, 'firestore.indexes.json'), 'utf8')),
  } } : {}),
  scope, impactPaths,
  ...(scope.rtdbRules ? { rulesSha256: digest(JSON.parse(await readFile(path.join(cwd, 'database.rules.json'), 'utf8'))) } : {}),
  ...(scope.firestoreRules ? { firestoreRulesSha256s: [hash(firestore), hash(firestore.replace(/\n/gu, '\r\n'))] } : {}),
  ...(scope.privateAudio ? { lifecycleSha256: digest(JSON.parse(await readFile(path.join(cwd, 'cloudflare/r2-lifecycle.listening-private.json'), 'utf8'))) } : {}) };
}

export async function observeHostingDependencies({ cwd, source, hostingObservation, envFingerprint, productionEnvFile } = {}) {
  assert(isObserved(hostingObservation), 'Untrusted Hosting observation rejected');
  const local = await readLocal(cwd, source, hostingObservation, envFingerprint, productionEnvFile);
  const provider = await readProviderState(cwd, { hosting: true, ...local.scope });
  validateHostingDependencies(local, provider);
  assert.deepEqual(await readProviderState(cwd, { hosting: true, ...local.scope }), provider, 'Hosting dependencies changed during observation');
  assert.deepEqual(await readLocal(cwd, source, hostingObservation, envFingerprint, productionEnvFile), local, 'Hosting dependency source changed during observation');
  const providerFingerprint = digest(provider);
  const observation = freeze({ schemaVersion: 1, scope: 'hosting-dependencies', source: structuredClone(source),
    envFingerprint, environmentBinding: local.environmentBinding, hostingFingerprint: hostingObservation.fingerprint, providerFingerprint,
    fingerprint: digest({ sourceFingerprint: source.fingerprint, envFingerprint, hostingFingerprint: hostingObservation.fingerprint, providerFingerprint }),
    services: {
      ...(provider.rulesSha256 ? { rtdb: { sha256: provider.rulesSha256 } } : {}),
      ...(provider.firestoreRules ? { firestore: provider.firestoreRules } : {}),
      ...(provider.firestoreIndexes ? { firestoreIndexes: provider.firestoreIndexes } : {}),
      ...(provider.workers ? { workers: Object.fromEntries(Object.entries(provider.workers).map(([name, worker]) => [name, {
        versionId: worker.versionId, modules: worker.modules, invariantSha256: digest(workerInvariants(worker)), sourceKnown: false,
      }])) } : {}),
      ...(provider.privateAudioBucket ? { privateAudio: { bucketName: provider.privateAudioBucket.bucketName, lifecycleSha256: local.lifecycleSha256 } } : {}),
      ...(provider.common ? { common: provider.common } : {}), ...(provider.functions ? { functions: provider.functions } : {}),
    }, observedScope: local.scope,
    observedAt: new Date().toISOString(), readOnly: true, authorization: 'NOT_AUTHORIZED', workerDeploymentReady: false,
    limitation: 'Active backend dependencies observed for Hosting compatibility review only; candidate Worker equivalence and deployment readiness are unverified.' });
  observations.add(observation);
  return observation;
}
