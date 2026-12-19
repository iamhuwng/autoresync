import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sharedHomeworkInputs } from '../release-check.mjs';
import { assertHostingFederation, canonical, PRODUCTION_WORKER_NAMES } from '../release-provider-readback.mjs';
import { checkHostingDependencyHealth, hasHostingDependencyProbes, HOSTING_HEALTH_SCOPE, isHostingDependenciesObserved, observeHostingDependencies, selectHostingDependencyScope, validateHostingDependencies, validateHostingIndexes } from '../release-hosting-dependencies.mjs';

const digest = value => createHash('sha256').update(canonical(value)).digest('hex');

test('Hosting readback accepts the configured Google federation and rejects a different identity', () => {
  const account = 'release-reader@temp-a1437.iam.gserviceaccount.com';
  const provider = 'projects/123456/locations/global/workloadIdentityPools/github/providers/releases';
  const config = {
    type: 'external_account',
    audience: `//iam.googleapis.com/${provider}`,
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`,
  };
  assert.doesNotThrow(() => assertHostingFederation(config, account, provider));
  assert.throws(() => assertHostingFederation(config, undefined, provider), /service account is missing/u);
  assert.throws(() => assertHostingFederation(config, account, undefined), /provider is missing/u);
  assert.throws(() => assertHostingFederation({ ...config, type: 'service_account' }, account, provider), /requires Google workload identity federation/u);
  assert.throws(() => assertHostingFederation(config, account, provider + '-other'), /provider changed/u);
  assert.throws(() => assertHostingFederation(config, 'other@temp-a1437.iam.gserviceaccount.com', provider), /service account changed/u);
  assert.throws(() => assertHostingFederation(config, 'release-reader@another-project.iam.gserviceaccount.com', provider), /another project/u);
});

test('Hosting dependency scope selects only affected backend probes', () => {
  assert.deepEqual(selectHostingDependencyScope(['src/App.tsx']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: [], cloudflareCommon: false,
  });
  assert.deepEqual(selectHostingDependencyScope(['database.rules.json', 'firestore.rules', 'firestore.indexes.json', 'functions/src/index.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: true, firestoreIndexes: true, functions: true,
    privateAudio: false, workers: [], cloudflareCommon: false,
  });
  const rtdbOnly = selectHostingDependencyScope(['database.rules.json']);
  assert.equal(rtdbOnly.rtdbRules, false);
  assert.equal(rtdbOnly.rtdbFlags, false);
  assert.equal(hasHostingDependencyProbes(rtdbOnly), false);
  assert.equal(HOSTING_HEALTH_SCOPE.rtdbRules, false);
  assert.equal(HOSTING_HEALTH_SCOPE.rtdbFlags, false);
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/src/upload-worker/index.ts', 'cloudflare/test/fixture.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-book-pdf-prod', 'r2-upload-signer'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/src/upload-worker/notifications/book-reporting.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-book-pdf-prod', 'r2-upload-signer'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/worker.js']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-book-pdf-prod', 'r2-upload-signer'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['src/constants/teacherInviteCode.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-book-pdf-prod', 'r2-upload-signer'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope([sharedHomeworkInputs[0]]), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: true,
    privateAudio: false, workers: ['r2-backup-worker'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['src/services/reading-v2/readingV2AnswerScoring.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['r2-backup-worker'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['shared/reading-v2/readingV2LoaderCore.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['r2-backup-worker', 'r2-upload-signer'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['shared/integrity/integritySealCore.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['r2-upload-signer'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['r2-backup-worker/src/index.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['r2-backup-worker'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/notification-command-worker.js']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-notification-command'], cloudflareCommon: true,
  });
  for (const notificationCommandFile of [
    'cloudflare/ordinary-rtdb-notifications.ts',
    'cloudflare/notification-firestore-bridge.ts',
    'cloudflare/notification-firestore-auth.ts',
  ]) {
    assert.deepEqual(selectHostingDependencyScope([notificationCommandFile]), {
      rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
      privateAudio: false, workers: ['luyentap-notification-command'], cloudflareCommon: true,
    });
  }
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/wrangler.notification-firestore-bridge.jsonc']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-notification-firestore-qa'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/r2-lifecycle.listening-private.json']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: true, workers: [], cloudflareCommon: false,
  });
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/wrangler.jsonc']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: true, workers: ['r2-upload-signer'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/thcs-gemma-worker.js']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['thcs-gemma'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/wrangler.book-pdf.jsonc', 'cloudflare/src/book-source-worker/capacity-probe-worker.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-book-pdf-prod'], cloudflareCommon: true,
  });
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/wrangler.external-notifications.jsonc', 'cloudflare/external-notifications-worker.ts', 'cloudflare/external-notifications/service.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-external-notifications'], cloudflareCommon: true,
  });
  for (const excluded of [
    'cloudflare/wrangler.book-source-capacity-probe.jsonc',
    'cloudflare/wrangler.book-source-b2.jsonc',
    'cloudflare/wrangler.book-source-reconciliation-preview.jsonc',
    'cloudflare/wrangler.book-source.jsonc',
    'cloudflare/wrangler.ticket87-preview.jsonc',
    'cloudflare/wrangler.notifications-spare.jsonc',
    'cloudflare/wrangler.thcs-gemma-spare.jsonc',
    'cloudflare/wrangler.web.jsonc',
    'cloudflare/web-static-fallback-worker.js',
  ]) {
    assert.deepEqual(selectHostingDependencyScope([excluded]), {
      rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
      privateAudio: false, workers: [], cloudflareCommon: false,
    });
  }
  assert.deepEqual(selectHostingDependencyScope(['cloudflare/src/shared/structuredLogger.ts']), {
    rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false,
    privateAudio: false, workers: ['luyentap-book-pdf-prod', 'r2-upload-signer', 'thcs-gemma'], cloudflareCommon: true,
  });
});

function fixture() {
  const source = { revision: 'a'.repeat(40), tree: 'b'.repeat(40), baseRevision: 'c'.repeat(40), dirty: false,
    files: ['database.rules.json', 'src/example.ts'], fingerprint: 'd'.repeat(64) };
  const lifecycle = JSON.parse(readFileSync(new URL('../../cloudflare/r2-lifecycle.listening-private.json', import.meta.url), 'utf8'));
  const local = { source, actualSource: structuredClone(source),
    hosting: { revision: source.baseRevision, tree: 'f'.repeat(40), baseTree: 'f'.repeat(40), environment: 'production', fingerprint: '0'.repeat(64), envFingerprint: '1'.repeat(64) },
    envFingerprint: '1'.repeat(64),
    webHostingConfig: {
      name: 'luyentap-web-prod',
      account_id: 'e41db829dabe9993f03674afdfd56510',
      main: './web-static-fallback-worker.js',
      compatibility_date: '2026-09-19',
      workers_dev: false,
      preview_urls: false,
      assets: { directory: '../dist', binding: 'ASSETS', html_handling: 'none', not_found_handling: 'single-page-application' },
      routes: [{ pattern: 'hocthem.net', custom_domain: true }],
    },
    firebaseRc: { projects: { default: 'temp-a1437' }, targets: { 'temp-a1437': { hosting: { kahut1: ['kahut1'] } } } },
    rulesSha256: '2'.repeat(64), firestoreRulesSha256s: ['3'.repeat(64), '4'.repeat(64)], lifecycleSha256: digest(lifecycle),
    scope: { rtdbRules: true, rtdbFlags: true, firestoreRules: true, firestoreIndexes: false, functions: true, privateAudio: true, workers: [...PRODUCTION_WORKER_NAMES], cloudflareCommon: true } };
  const provider = { rulesSha256: local.rulesSha256,
    firestoreRules: { release: { name: 'projects/temp-a1437/releases/cloud.firestore' }, sourceSha256: '3'.repeat(64) },
    common: {
      accountSubdomain: { subdomain: 'iamhuwng' },
      domains: [{ id: 'domain-id', hostname: 'audio.hocthem.net', service: 'r2-upload-signer', environment: 'production', zone_id: '1aae6fb9889672cf695927eb575a5bbe', cert_id: 'cert-1', enabled: true }],
      zones: ['1aae6fb9889672cf695927eb575a5bbe'],
      routes: [],
    },
    functions: [], writesEnabled: true, restore: null,
    privateAudioBucket: { bucketName: 'luyentap-listening-audio-private', managedDomain: { enabled: false }, customDomains: { domains: [] }, lifecycle }, workers: {} };
  for (const name of PRODUCTION_WORKER_NAMES) {
    const bindings = name === 'luyentap-notification-firestore-qa' ? [] : [
      { name: 'FIREBASE_PROJECT_ID', text: 'temp-a1437', type: 'plain_text' },
      { name: 'FIREBASE_DB_URL', text: 'https://temp-a1437-default-rtdb.firebaseio.com', type: 'plain_text' },
      ...(name === 'luyentap-teacher-schedule' ? [
        { name: 'TEACHER_SCHEDULE_SERVICE_IDENTITY', type: 'secret_text' },
        { name: 'TEACHER_SCHEDULE_GOOGLE_SA_KEY', type: 'secret_text' },
      ] : []),
      ...(name === 'luyentap-result-handles' ? [
        { name: 'RESULT_HANDLES_GOOGLE_SA_KEY', type: 'secret_text' },
        { name: 'RESULT_HANDLE_KEYRING', type: 'secret_text' },
      ] : []),
      ...(name === 'luyentap-notification-command' ? [
        { name: 'RESULT_HANDLE_KEYRING', type: 'secret_text' },
      ] : []),
    ];
    const deployment = { versions: [{ version_id: 'active-version', percentage: 100 }] };
    provider.workers[name] = { versionId: 'active-version', bindings, settings: { bindings: structuredClone(bindings) },
      deployment, deploymentAfter: structuredClone(deployment), modules: [{ name: 'index.js', sha256: '5'.repeat(64) }] };
  }
  return { local, provider };
}

test('Hosting dependency validation accepts active dependencies without claiming candidate Worker equivalence', () => {
  const { local, provider } = fixture();
  validateHostingDependencies(local, provider);
  provider.firestoreRules.sourceSha256 = local.firestoreRulesSha256s[1];
  validateHostingDependencies(local, provider);
  provider.workers['r2-backup-worker'].modules[0].sha256 = '6'.repeat(64);
  validateHostingDependencies(local, provider);
  const worker = provider.workers['r2-backup-worker'];
  worker.bindings.push({ name: 'LOCAL_EMULATOR_AUTH', type: 'plain_text', text: 'false' });
  worker.settings.bindings = structuredClone(worker.bindings);
  validateHostingDependencies(local, provider);
  assert.equal(isHostingDependenciesObserved(provider), false);
  assert.equal(isHostingDependenciesObserved({ scope: 'hosting-dependencies', readOnly: true }), false);
});

test('Hosting dependency validation rejects source, environment, rules and unsupported interface changes', () => {
  for (const mutate of [
    ({ local }) => { local.actualSource.revision = 'f'.repeat(40); },
    ({ local }) => { local.source.dirty = local.actualSource.dirty = true; },
    ({ local }) => { local.hosting.sourceKnown = false; },
    ({ local }) => { local.hosting.environment = 'acceptance'; },
    ({ local }) => { local.hosting.revision = 'f'.repeat(40); },
    ({ local }) => { local.hosting.baseTree = '0'.repeat(40); },
    ({ local }) => { local.envFingerprint = 'not-a-sha'; },
    ({ local }) => { local.environmentBinding = { kind: 'exact', productionFingerprint: '0'.repeat(64) }; },
    ({ local }) => { local.firebaseRc.projects.default = 'other-project'; },
    ({ local }) => { local.webHostingConfig.main = 'worker.js'; },
    ({ local }) => { local.webHostingConfig.assets.run_worker_first = true; },
    ({ local }) => { local.webHostingConfig.assets.directory = './build'; },
    ({ local }) => { local.webHostingConfig.routes = []; },
    ({ provider }) => { provider.rulesSha256 = '0'.repeat(64); },
    ({ provider }) => { provider.firestoreRules.sourceSha256 = '0'.repeat(64); },
  ]) {
    const values = fixture(); mutate(values);
    assert.throws(() => validateHostingDependencies(values.local, values.provider));
  }
});

test('Hosting dependency validation permits changed sharedHomeworkInputs, vite.config, and functions files when live Worker/functions stay healthy', () => {
  const { local, provider } = fixture();
  const changed = [
    'src/types/readingV2.types.ts',
    'src/config/scoring.config.ts',
    'src/config/readingV2FeatureFlags.ts',
    'vite.config.js',
    'functions/src/readingV2SubmitCore.ts',
  ];
  local.source.files = [...changed];
  local.actualSource.files = [...changed];
  local.scope = selectHostingDependencyScope(changed);
  provider.workers = { 'r2-backup-worker': provider.workers['r2-backup-worker'] };
  assert.doesNotThrow(() => validateHostingDependencies(local, provider));
});

test('Hosting dependency validation permits intentional production env updates without requiring deploy-live.mjs changes', () => {
  const { local, provider } = fixture();
  local.envFingerprint = '9'.repeat(64);
  local.environmentBinding = {
    kind: 'updated',
    productionFingerprint: '9'.repeat(64),
    buildInputFingerprint: '9'.repeat(64),
  };
  assert.doesNotThrow(() => validateHostingDependencies(local, provider));
  local.environmentBinding.productionFingerprint = 'f'.repeat(64);
  assert.throws(() => validateHostingDependencies(local, provider), /environment binding differs/u);
});

test('Hosting dependency validation accepts Cloudflare custom domain for hocthem.net while rejecting unknown or misbound domains', () => {
  const { local, provider } = fixture();
  const webProdDomain = { id: 'web-prod-id', hostname: 'hocthem.net', service: 'luyentap-web-prod', environment: 'production', zone_id: '1aae6fb9889672cf695927eb575a5bbe', cert_id: 'cert-2', enabled: true };

  // Pre-cutover (audio only) and post-cutover (+hocthem.net) both validate cleanly.
  validateHostingDependencies(local, provider);
  provider.common.domains.push(webProdDomain);
  validateHostingDependencies(local, provider);

  // Unexpected staging or foreign custom domains are rejected.
  const unexpectedStaging = structuredClone(provider);
  unexpectedStaging.common.domains.push({ id: 'web-staging-id', hostname: 'next.hocthem.net', service: 'luyentap-web-staging', environment: 'production', zone_id: '1aae6fb9889672cf695927eb575a5bbe', cert_id: 'cert-3', enabled: true });
  assert.throws(() => validateHostingDependencies(local, unexpectedStaging), /Hosting custom domains changed/u);

  // Wrong service on hocthem.net is rejected.
  const wrongService = structuredClone(provider);
  wrongService.common.domains[1].service = 'r2-upload-signer';
  assert.throws(() => validateHostingDependencies(local, wrongService), /Hosting custom domains changed/u);
});

test('Hosting dependency validation rejects provider configuration, storage and service drift', () => {
  for (const mutate of [
    p => { p.common.domains = []; },
    p => { p.common.domains.push({ hostname: 'other.hocthem.net', service: 'r2-upload-signer', environment: 'production', zone_id: '1aae6fb9889672cf695927eb575a5bbe', enabled: true }); },
    p => { p.common.domains[0].service = 'other-worker'; },
    p => { p.common.routes.push({ pattern: 'other.invalid/*' }); },
    p => { p.functions.push({ name: 'new-function' }); },
    p => { p.restore = {}; },
    p => { p.restore = { active: true }; },
    p => { p.writesEnabled = false; },
    p => { p.privateAudioBucket.managedDomain.enabled = true; },
    p => { p.privateAudioBucket.customDomains.domains.push('public.invalid'); },
    p => { p.privateAudioBucket.lifecycle = {}; },
    p => { p.workers.foreign = {}; },
    p => { p.workers['r2-backup-worker'].deployment.versions[0].percentage = 50; },
    p => { p.workers['r2-backup-worker'].deploymentAfter.versions[0].version_id = 'new'; },
    p => { p.workers['r2-upload-signer'].settings.bindings.pop(); },
    p => { const w = p.workers['r2-upload-signer']; w.bindings[0].text = 'other-project'; w.settings.bindings = structuredClone(w.bindings); },
    p => { const w = p.workers['r2-upload-signer']; w.bindings.push({ name: 'FIREBASE_AUTH_EMULATOR_HOST', type: 'plain_text', text: 'localhost:9099' }); w.settings.bindings = structuredClone(w.bindings); },
    p => { p.workers['r2-backup-worker'].modules = []; },
  ]) {
    const { local, provider } = fixture(); mutate(provider);
    assert.throws(() => validateHostingDependencies(local, provider));
  }
});

test('scoped Hosting validation ignores unrelated provider state and rejects scoped drift', () => {
  const { local, provider } = fixture();
  local.scope = { rtdbRules: true, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false, privateAudio: false, workers: [], cloudflareCommon: false };
  delete local.firestoreRulesSha256s;
  delete local.lifecycleSha256;
  const rules = provider.rulesSha256;
  provider.firestoreRules.sourceSha256 = '0'.repeat(64);
  provider.functions.push({ name: 'ignored' });
  assert.doesNotThrow(() => validateHostingDependencies(local, provider));
  provider.rulesSha256 = '0'.repeat(64);
  assert.throws(() => validateHostingDependencies(local, provider), /RTDB rules/u);
  provider.rulesSha256 = rules;
  local.scope = { rtdbRules: false, rtdbFlags: false, firestoreRules: false, firestoreIndexes: false, functions: false, privateAudio: false, workers: ['r2-upload-signer'], cloudflareCommon: true };
  provider.workers = { 'r2-upload-signer': provider.workers['r2-upload-signer'] };
  assert.doesNotThrow(() => validateHostingDependencies(local, provider));
  provider.common.routes.push({ pattern: 'drift.invalid/*' });
  assert.throws(() => validateHostingDependencies(local, provider), /routes/u);
});

test('caller-supplied Hosting JSON never reaches native dependency reads or creates trusted evidence', async () => {
  await assert.rejects(observeHostingDependencies({ hostingObservation: { revision: 'a'.repeat(40), readOnly: true } }), /Untrusted Hosting/);
});

test('Hosting index qualification checks added requirements against native READY indexes without deleting extras', () => {
  const existing = { collectionGroup: 'existing', queryScope: 'COLLECTION', fields: [{ fieldPath: 'userId', order: 'ASCENDING' }, { fieldPath: 'time', order: 'DESCENDING' }] };
  const added = { ...existing, collectionGroup: 'new' };
  const config = { base: { indexes: [existing] }, candidate: { indexes: [existing, added] } };
  const actual = { name: 'projects/temp-a1437/databases/(default)/collectionGroups/new/indexes/native', queryScope: 'COLLECTION', state: 'READY', fields: [...added.fields, { fieldPath: '__name__', order: 'DESCENDING' }] };
  validateHostingIndexes(config, [actual]);
  validateHostingIndexes({ ...config, candidate: { indexes: [added] } }, [actual]);
  for (const indexes of [[], [{ ...actual, state: 'CREATING' }], [{ ...actual, queryScope: 'COLLECTION_GROUP' }], [{ ...actual, name: actual.name.replace('temp-a1437', 'foreign') }], [{ ...actual, fields: [...added.fields, { fieldPath: '__name__', order: 'ASCENDING' }] }]]) assert.throws(() => validateHostingIndexes(config, indexes), /missing or not READY/u);
  assert.throws(() => validateHostingIndexes({ ...config, candidate: { ...config.candidate, fieldOverrides: [{ collectionGroup: 'new' }] } }, [actual]), /field overrides/u);
  assert.throws(() => validateHostingIndexes({ ...config, candidate: { indexes: [{ ...added, fields: [{ fieldPath: 'single', order: 'ASCENDING' }] }] } }, [actual]), /Unsupported/u);
});

test('schedule changes select only their production consumers', () => {
  for (const file of [
    'cloudflare/wrangler.teacher-schedule.jsonc',
    'cloudflare/teacher-schedule-worker.ts',
    'cloudflare/teacher-schedule-store.ts',
    'src/types/class.types.ts',
    'src/types/classAttendance.types.ts',
    'src/services/teacherSchedule.domain.ts',
    'src/services/teacherSchedule.service.ts',
    'src/services/classSchedule.domain.ts',
    'src/services/classAttendance.domain.ts',
    'src/services/classScheduleAttendance.service.ts',
  ]) {
    assert.deepEqual(selectHostingDependencyScope([file]).workers, ['luyentap-teacher-schedule']);
  }
  assert.deepEqual(selectHostingDependencyScope(['src/services/notificationTemplates.ts']).workers,
    ['luyentap-notification-command', 'luyentap-teacher-schedule']);
  for (const file of ['cloudflare/wrangler.teacher-schedule-spare.jsonc', 'cloudflare/wrangler.student-agenda-spare.jsonc', 'cloudflare/wrangler.result-handles-spare.jsonc']) {
    assert.deepEqual(selectHostingDependencyScope([file]).workers, []);
  }
  for (const file of [
    'cloudflare/wrangler.result-handles.jsonc',
    'cloudflare/result-handles-worker.ts',
    'cloudflare/src/result-handles/authz.ts',
  ]) {
    assert.deepEqual(selectHostingDependencyScope([file]).workers, ['luyentap-result-handles']);
  }
  assert.deepEqual(
    selectHostingDependencyScope(['src/constants/resultHandleCodec.ts']).workers,
    ['luyentap-notification-command', 'luyentap-result-handles'],
  );
});

const schedule = 'luyentap-teacher-schedule';
const pendingWorkers = [schedule];

function healthFixture(fetchImpl) {
  const { provider } = fixture();
  const pendingMap = {};
  for (const name of pendingWorkers) {
    pendingMap[name] = provider.workers[name];
    delete provider.workers[name];
  }
  const deps = {
    fetchImpl,
    getToken: async (_, options) => {
      assert.deepEqual(options, { hosting: true });
      return 'fixture';
    },
    readState: async (_, scope) => {
      assert.equal(scope.hosting, true);
      if (scope.workers.length === 1 && pendingWorkers.includes(scope.workers[0])) {
        const name = scope.workers[0];
        return { workers: { [name]: pendingMap[name] } };
      }
      assert.deepEqual(scope.workers, PRODUCTION_WORKER_NAMES.filter(name => !pendingWorkers.includes(name)));
      return provider;
    },
  };
  return {
    worker: pendingMap[schedule],
    resultHandlesWorker: provider.workers['luyentap-result-handles'],
    notificationCommandWorker: provider.workers['luyentap-notification-command'],
    check: () => checkHostingDependencyHealth(process.cwd(), deps),
  };
}

function absent(url) {
  return Response.json({ success: false, errors: [{ code: url.includes('/services/') ? 10090 : 10007 }] }, { status: 404 });
}

test('health tolerates only unanimous schedule absence and reports pending bootstrap', async () => {
  const routes = [];
  const health = await healthFixture(url => { routes.push(url); return absent(url); }).check();
  assert.equal(health.status, 'HEALTHY');
  assert.equal(routes.length, 6 * pendingWorkers.length);
  assert(health.diagnostics.includes('Pending first-deploy Worker not yet bootstrapped: luyentap-teacher-schedule; Hosting publication remains fail-closed when its files change.'));
  assert(!health.diagnostics.some(message => message.includes('luyentap-result-handles')));
  assert(!isHostingDependenciesObserved(health));
  for (const status of [401, 403, 500, 404, 200]) {
    const partial = await healthFixture(url => url.endsWith('/settings')
      ? Response.json({ success: false, errors: [{ code: 10090 }] }, { status }) : absent(url)).check();
    assert.equal(partial.status, 'UNVERIFIED');
    assert(!partial.diagnostics.some(message => message.includes('Pending first-deploy')));
  }
});

test('health automatically validates deployed schedule, result-handles, and notification-command traffic, drift and secret bindings', async () => {
  const { worker, resultHandlesWorker, notificationCommandWorker, check } = healthFixture(() => Response.json({ success: true }));
  const health = await check();
  assert.equal(health.status, 'HEALTHY');
  assert(!health.diagnostics.some(message => message.includes('Pending first-deploy')));
  worker.deployment.versions[0].percentage = 50;
  assert.match((await check()).diagnostics.at(-1), /deployment changed/);
  worker.deploymentAfter = structuredClone(worker.deployment);
  const split = await check();
  assert.equal(split.status, 'UNVERIFIED');
  assert.match(split.diagnostics.at(-1), /traffic is split/);
  worker.deployment.versions[0].percentage = worker.deploymentAfter.versions[0].percentage = 100;
  worker.settings.bindings[0].text = worker.bindings[0].text = 'another-project';
  const wrong = await check();
  assert.equal(wrong.status, 'UNVERIFIED');
  assert.match(wrong.diagnostics.at(-1), /Firebase project changed/);
  worker.settings.bindings[0].text = worker.bindings[0].text = 'temp-a1437';
  const savedScheduleBindings = structuredClone(worker.bindings);
  worker.bindings = worker.bindings.filter(b => b.type !== 'secret_text');
  worker.settings.bindings = structuredClone(worker.bindings);
  const missingSecrets = await check();
  assert.equal(missingSecrets.status, 'UNVERIFIED');
  assert.match(missingSecrets.diagnostics.at(-1), /missing required secret_text binding TEACHER_SCHEDULE_SERVICE_IDENTITY/);
  worker.bindings = savedScheduleBindings;
  worker.settings.bindings = structuredClone(savedScheduleBindings);
  const savedResultHandlesBindings = structuredClone(resultHandlesWorker.bindings);
  resultHandlesWorker.bindings = resultHandlesWorker.bindings.filter(b => b.name !== 'RESULT_HANDLE_KEYRING');
  resultHandlesWorker.settings.bindings = structuredClone(resultHandlesWorker.bindings);
  const missingKeyring = await check();
  assert.equal(missingKeyring.status, 'UNVERIFIED');
  assert.match(missingKeyring.diagnostics.at(-1), /missing required secret_text binding RESULT_HANDLE_KEYRING/);
  resultHandlesWorker.bindings = savedResultHandlesBindings;
  resultHandlesWorker.settings.bindings = structuredClone(savedResultHandlesBindings);
  notificationCommandWorker.bindings = notificationCommandWorker.bindings.filter(b => b.name !== 'RESULT_HANDLE_KEYRING');
  notificationCommandWorker.settings.bindings = structuredClone(notificationCommandWorker.bindings);
  const missingNotificationKeyring = await check();
  assert.equal(missingNotificationKeyring.status, 'UNVERIFIED');
  assert.match(missingNotificationKeyring.diagnostics.at(-1), /Hosting luyentap-notification-command is missing required secret_text binding RESULT_HANDLE_KEYRING/);
});

test('plan and publish dependency validation rejects missing schedule even with healthy pending status', async () => {
  const { local, provider } = fixture();
  local.source.files = ['cloudflare/teacher-schedule-worker.ts'];
  local.actualSource = structuredClone(local.source);
  delete local.scope;
  provider.workers = {};
  assert.throws(() => validateHostingDependencies(local, provider), /Worker inventory changed/);
  const health = await healthFixture(absent).check();
  await assert.rejects(observeHostingDependencies({ source: local.source, hostingObservation: health }), /Untrusted Hosting/);
});
