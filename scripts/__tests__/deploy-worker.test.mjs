import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CLOUDFLARE_ACCOUNT_ID, PRODUCTION_WORKER_NAMES } from '../release-provider-readback.mjs';
import {
  WORKER_REGISTRY,
  assertCloudflareAccount,
  buildWorkerRollbackCommand,
  deployWorker,
  formatDeployWorkerError,
  parseDeployWorkerArgs,
  parseUploadedVersionId,
  runWorkerSmokeProbe,
} from '../deploy-worker.mjs';

const uuid = '11111111-1111-4111-8111-111111111111';
const priorUuid = '22222222-2222-4222-8222-222222222222';
const otherUuid = '33333333-3333-4333-8333-333333333333';
const result = (stdout = '') => ({ stdout, stderr: '' });
const whoamiJson = (id = CLOUDFLARE_ACCOUNT_ID) => JSON.stringify({ accounts: [{ id, name: 'LuyenTap' }] });

test('worker registry covers production workers and qualification service', () => {
  for (const name of PRODUCTION_WORKER_NAMES) {
    assert(Object.hasOwn(WORKER_REGISTRY, name));
    const entry = WORKER_REGISTRY[name];
    if (entry.deployable) {
      assert.equal(entry.smokeProbe?.headers?.Origin, 'https://hocthem.net', `${name} smoke probe should use https://hocthem.net`);
    }
  }
  assert(Object.hasOwn(WORKER_REGISTRY, 'luyentap-qualification-upload-signer'));
  assert.equal(WORKER_REGISTRY['luyentap-qualification-upload-signer'].smokeProbe.headers.Origin, 'http://localhost:5173');
  assert(Object.hasOwn(WORKER_REGISTRY, 'luyentap-result-handles'));
  assert.equal(WORKER_REGISTRY['luyentap-result-handles'].smokeProbe.headers.Origin, 'https://hocthem.net');
  assert(Object.hasOwn(WORKER_REGISTRY, 'luyentap-result-handles-spare'));
  assert.equal(WORKER_REGISTRY['luyentap-result-handles-spare'].smokeProbe.headers.Origin, 'http://localhost:5173');
});

test('notification Worker config and smoke probe match the live entrypoint', async () => {
  const source = await readFile(new URL('../../cloudflare/wrangler.notifications.jsonc', import.meta.url), 'utf8');
  const config = JSON.parse(source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''));
  const notification = WORKER_REGISTRY['luyentap-notification-command'];
  assert.equal(config.main, 'notification-release/notification-command-entry.js');
  assert.equal(config.vars.HOMEWORK_RESULT_AUTHORITY_ENABLED, 'true');
  assert.equal(config.vars.RESULT_NOTIFICATION_AUTHORITY_RULESET_NAME, 'projects/temp-a1437/rulesets/fbd67e85-0ea9-4e86-a351-df53fb6ca796');
  assert.equal(config.vars.RESULT_NOTIFICATION_AUTHORITY_RULES_CUTOFF, '2026-10-02T02:22:09.862Z');
  assert.equal(config.keep_vars, false);
  assert.equal(config.minify, false);
  assert.equal(config.base_dir, 'notification-release');
  assert.deepEqual(config.rules[0].globs, ['notification-command-active.mjs']);
  assert.equal(notification.smokeProbe.url, 'https://luyentap-notification-command.iamhuwng.workers.dev/session-notifications/action');
});

test('qualification config enables spare localhost ports without changing production configs', async () => {
  const qualificationSource = await readFile(new URL('../../cloudflare/wrangler.qualification.jsonc', import.meta.url), 'utf8');
  const qualification = JSON.parse(qualificationSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(qualification.vars.SPARE_ALLOWED_LOCALHOST_PORTS, '5173-5182');
  for (let port = 5173; port <= 5182; port += 1) {
    assert.match(qualification.vars.STUDENT_AUTH_ALLOWED_ORIGINS, new RegExp(`http://localhost:${port}`));
  }
  const productionFiles = [
    '../../cloudflare/wrangler.jsonc',
    '../../cloudflare/wrangler.thcs-gemma.jsonc',
    '../../cloudflare/wrangler.notifications.jsonc',
    '../../r2-backup-worker/wrangler.toml',
  ];
  for (const file of productionFiles) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.equal(source.includes('SPARE_ALLOWED_LOCALHOST_PORTS'), false, file);
    if (file === '../../cloudflare/wrangler.jsonc') {
      assert.equal(source.includes('luyentap-pdf-qa-20261021'), false, file);
    }
  }
});

test('worker arguments and uploaded version parsing are guarded', () => {
  assert.deepEqual(parseDeployWorkerArgs(['r2-upload-signer', '--dry-run']).service, 'r2-upload-signer');
  assert.equal(parseDeployWorkerArgs(['r2-upload-signer', '--allow-non-main']).allowNonMain, true);
  assert.throws(() => parseDeployWorkerArgs(['r2-upload-signer', '--unknown']), /Unknown flag/);
  assert.equal(parseUploadedVersionId(`Worker Version ID: ${uuid}`), uuid);
  assert.equal(parseUploadedVersionId(JSON.stringify({ id: uuid })), uuid);
  assert.equal(parseUploadedVersionId(JSON.stringify({ version_id: uuid })), uuid);
  assert.throws(() => parseUploadedVersionId('no version'), /valid Worker Version ID/);
});

test('non-deployable worker refuses dry-run with its reason', async () => {
  await assert.rejects(() => deployWorker({ service: 'luyentap-notification-firestore-qa', dryRun: true, deps: {} }), /external-DO public-entry proxy/);
});

test('worker dry-run runs checks and never uploads', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'deploy-worker-test-'));
  try {
    await mkdir(path.join(root, 'cloudflare'), { recursive: true });
    await writeFile(path.join(root, 'cloudflare', 'wrangler.jsonc'), '{}\n');
    const calls = [];
    const deps = { exec: async (command, args) => { calls.push([command, args]); if (args[0] === 'status') return result(''); if (args[0] === 'rev-parse') return result(args[1] === 'HEAD' ? 'a'.repeat(40) : 'b'.repeat(40)); return result(''); }, readState: async () => { throw new Error('offline state must not be read'); } };
    const outcome = await deployWorker({ service: 'r2-upload-signer', dryRun: true, allowDirty: true, offline: true, skipTests: true, cwd: root, deps });
    assert.equal(outcome.status, 'DRY_RUN');
    await assert.rejects(deployWorker({ service: 'r2-upload-signer', dryRun: true, bootstrapNewWorker: true,
      cwd: root, deps }), /configured Worker name/);
    assert.equal(outcome.priorVersionId, undefined);
    assert.match(outcome.plannedCommands.upload, /versions upload/);
    assert.equal(calls.some(([, args]) => args.includes('upload')), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rollback command targets the prior version with repo-root config path', () => {
  const command = buildWorkerRollbackCommand(WORKER_REGISTRY['r2-upload-signer'], priorUuid);
  assert.match(command, new RegExp(`${priorUuid}@100%`));
  assert.match(command, /--config cloudflare\/wrangler\.jsonc/);
});

test('worker happy path pins account, verifies whoami, uploads, activates, and probes the new version', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'deploy-worker-live-'));
  try {
    await mkdir(path.join(root, 'cloudflare'), { recursive: true });
    await writeFile(path.join(root, 'cloudflare', 'wrangler.jsonc'), '{}\n');
    const active = id => ({ workers: { 'r2-upload-signer': { versionId: id, deployment: { versions: [{ version_id: id, percentage: 100 }] }, modules: [{ name: 'index.js', sha256: 'a'.repeat(64) }] } } });
    const calls = [];
    const reads = [active(priorUuid), active(priorUuid), active(priorUuid), active(uuid)];
    const deps = {
      exec: async (command, args, options) => {
        calls.push({ args, env: options?.env });
        if (args[0] === 'status') return result('');
        if (args[0] === 'rev-parse') return result('a'.repeat(40));
        if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
        if (args.includes('whoami')) return result(whoamiJson());
        if (args.includes('upload')) return result(`Worker Version ID: ${uuid}`);
        return result('');
      },
      readState: async () => reads.shift() || active(uuid),
      fetchImpl: async () => new Response(null, {
        status: 204,
        headers: { 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id' },
      }),
      sleep: async () => {},
    };
    const outcome = await deployWorker({ service: 'r2-upload-signer', cwd: root, deps });
    assert.equal(outcome.status, 'VERIFIED');
    assert.equal(outcome.accountId, CLOUDFLARE_ACCOUNT_ID);
    assert.equal(outcome.deployedVersionId, uuid);
    assert.equal(outcome.priorVersionId, priorUuid);
    assert.match(outcome.rollbackCommand, new RegExp(`${priorUuid}@100%`));
    assert.equal(calls.some(call => call.args.includes('cloudflare-vitest')), true);
    const wranglerCalls = calls.filter(call => call.args.includes('cloudflare-wrangler'));
    assert.equal(wranglerCalls.length, 4);
    assert.equal(wranglerCalls.every(call => call.env?.CLOUDFLARE_ACCOUNT_ID === CLOUDFLARE_ACCOUNT_ID), true);
    assert.equal(calls.some(call => call.args.includes('versions') && call.args.includes('upload')), true);
    assert.equal(calls.some(call => call.args.includes('versions') && call.args.includes('deploy')), true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('worker readback and smoke failures carry rollback context', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'deploy-worker-failure-'));
  try {
    await mkdir(path.join(root, 'cloudflare'), { recursive: true });
    await writeFile(path.join(root, 'cloudflare', 'wrangler.jsonc'), '{}\n');
    const prior = { workers: { 'r2-upload-signer': { versionId: priorUuid, deployment: { versions: [{ version_id: priorUuid, percentage: 100 }] } } } };
    const depsBase = {
      exec: async (command, args) => {
        if (args[0] === 'status') return result('');
        if (args[0] === 'rev-parse') return result('a'.repeat(40));
        if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
        if (args.includes('whoami')) return result(whoamiJson());
        if (args.includes('upload')) return result(`Worker Version ID: ${uuid}`);
        return result('');
      },
      readState: async () => prior,
      sleep: async () => {},
      now: (() => { let tick = 0; return () => (tick += 100000); })(),
    };
    await assert.rejects(() => deployWorker({ service: 'r2-upload-signer', cwd: root, deps: depsBase }), error => error.phase === 'readback' && error.priorVersionId === priorUuid && error.rollbackCommand.includes(priorUuid));
    const uploaded = { workers: { 'r2-upload-signer': { versionId: uuid, deployment: { versions: [{ version_id: uuid, percentage: 100 }] }, modules: [{ name: 'x', sha256: 'a'.repeat(64) }] } } };
    const smokeReads = [prior, prior, uploaded];
    await assert.rejects(() => deployWorker({ service: 'r2-upload-signer', cwd: root, deps: { ...depsBase, readState: async () => smokeReads.shift() || uploaded, fetchImpl: async () => ({ status: 302, redirected: false }), now: Date.now } }), error => error.phase === 'smoke' && error.uploadedVersionId === uuid && error.rollbackCommand.includes(priorUuid));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('worker guards reject unknown services, dirty trees, live bypass flags, wrong account, concurrent drift, and split traffic', async () => {
  assert.throws(() => parseDeployWorkerArgs(['r2-upload-signer', '--allow-dirty']), /require --dry-run/);
  assert.throws(() => parseDeployWorkerArgs(['r2-upload-signer', '--offline']), /require --dry-run/);
  assert.throws(() => parseDeployWorkerArgs(['r2-upload-signer', '--skip-tests']), /require --dry-run/);
  assert.equal(assertCloudflareAccount(whoamiJson()), CLOUDFLARE_ACCOUNT_ID);
  assert.equal(assertCloudflareAccount(`Account ID: ${CLOUDFLARE_ACCOUNT_ID}`), CLOUDFLARE_ACCOUNT_ID);
  assert.throws(() => assertCloudflareAccount(whoamiJson('0'.repeat(32))), /does not match pinned account/);
  await assert.rejects(() => deployWorker({ service: 'r2-upload-signer', skipTests: true, deps: {} }), /require --dry-run/);
  await assert.rejects(() => deployWorker({ service: 'non-existent-worker', dryRun: true, deps: {} }), /Unknown Worker service/);
  const root = await mkdtemp(path.join(os.tmpdir(), 'deploy-worker-guards-'));
  try {
    await mkdir(path.join(root, 'cloudflare'), { recursive: true });
    await writeFile(path.join(root, 'cloudflare', 'wrangler.jsonc'), '{}\n');
    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: { exec: async (cmd, args) => args[0] === 'status' ? result(' M cloudflare/worker.js\n') : result('a'.repeat(40)) },
    }), /Git tree is dirty/);
    const splitPrior = { workers: { 'r2-upload-signer': { versionId: priorUuid, deployment: { versions: [{ version_id: priorUuid, percentage: 50 }, { version_id: uuid, percentage: 50 }] } } } };
    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: { exec: async (cmd, args) => args[0] === 'status' ? result('') : args[0] === 'ls-remote' ? result(`${'a'.repeat(40)}\trefs/heads/main\n`) : result('a'.repeat(40)), readState: async () => splitPrior },
    }), /split or unavailable/);

    const prior = { workers: { 'r2-upload-signer': { versionId: priorUuid, deployment: { versions: [{ version_id: priorUuid, percentage: 100 }] } } } };
    const drifted = { workers: { 'r2-upload-signer': { versionId: otherUuid, deployment: { versions: [{ version_id: otherUuid, percentage: 100 }] } } } };
    const wrongAccountCalls = [];
    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: {
        exec: async (cmd, args) => {
          wrongAccountCalls.push(args);
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
          if (args.includes('whoami')) return result(whoamiJson('0'.repeat(32)));
          return result('');
        },
        readState: async () => prior,
      },
    }), /does not match pinned account/);
    assert.equal(wrongAccountCalls.some(args => args.includes('upload')), false);

    let readCount = 0;
    const driftCalls = [];
    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: {
        exec: async (cmd, args) => {
          driftCalls.push(args);
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('upload')) return result(`Worker Version ID: ${uuid}`);
          return result('');
        },
        readState: async () => readCount++ === 0 ? prior : drifted,
      },
    }), error => error.phase === 'pre-deploy-drift' && error.priorVersionId === priorUuid && error.rollbackCommand === undefined);
    assert.equal(driftCalls.some(args => args.includes('versions') && args.includes('deploy')), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('upload failures and ENOENT spawn errors do not claim a live rollback', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'deploy-worker-phases-'));
  try {
    await mkdir(path.join(root, 'cloudflare'), { recursive: true });
    await writeFile(path.join(root, 'cloudflare', 'wrangler.jsonc'), '{}\n');
    const prior = { workers: { 'r2-upload-signer': { versionId: priorUuid, deployment: { versions: [{ version_id: priorUuid, percentage: 100 }] } } } };
    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: {
        exec: async (cmd, args) => {
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('upload')) throw new Error('upload failed');
          return result('');
        },
        readState: async () => prior,
      },
    }), error => error.phase === 'upload' && error.priorVersionId === priorUuid && error.rollbackCommand === undefined);

    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: {
        exec: async (cmd, args) => {
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('upload')) return result(`Worker Version ID: ${uuid}`);
          if (args.includes('deploy') && args.includes('versions')) throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
          return result('');
        },
        readState: async () => prior,
      },
    }), error => error.phase === 'deploy' && error.rollbackCommand === undefined);

    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: {
        exec: async (cmd, args) => {
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('upload')) return result(`Worker Version ID: ${uuid}`);
          if (args.includes('deploy') && args.includes('versions')) throw new Error('promote failed mid-flight');
          return result('');
        },
        readState: async () => prior,
      },
    }), error => error.phase === 'deploy' && error.rollbackCommand?.includes(priorUuid));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('production Worker deploys enforce origin/main unless --allow-non-main is passed, while dry-run and spare stay feature-branch friendly', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'deploy-worker-main-'));
  try {
    await mkdir(path.join(root, 'cloudflare'), { recursive: true });
    await writeFile(path.join(root, 'cloudflare', 'wrangler.jsonc'), '{}\n');
    await writeFile(path.join(root, 'cloudflare', 'wrangler.qualification.jsonc'), '{}\n');
    const active = (serviceName, id) => ({
      workers: { [serviceName]: { versionId: id, deployment: { versions: [{ version_id: id, percentage: 100 }] }, modules: [{ name: 'index.js', sha256: 'a'.repeat(64) }] } },
    });

    const mismatchCalls = [];
    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: {
        exec: async (cmd, args) => {
          mismatchCalls.push(args);
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'b'.repeat(40)}\trefs/heads/main\n`);
          return result('');
        },
        readState: async () => { throw new Error('provider read must not run on non-main'); },
      },
    }), /match protected origin\/main/u);
    assert.equal(mismatchCalls.some(args => args.includes('cloudflare-vitest')), false);

    await assert.rejects(() => deployWorker({
      service: 'r2-upload-signer', cwd: root,
      deps: {
        exec: async (cmd, args) => {
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result('');
          return result('');
        },
        readState: async () => { throw new Error('provider read must not run'); },
      },
    }), /could not be resolved/u);

    const dryCalls = [];
    const dry = await deployWorker({
      service: 'r2-upload-signer', dryRun: true, offline: true, skipTests: true, cwd: root,
      deps: {
        exec: async (cmd, args) => {
          dryCalls.push(args);
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          return result('');
        },
      },
    });
    assert.equal(dry.status, 'DRY_RUN');
    assert.equal(dryCalls.some(args => args[0] === 'ls-remote'), false);

    const overrideReads = [active('r2-upload-signer', priorUuid), active('r2-upload-signer', priorUuid), active('r2-upload-signer', priorUuid), active('r2-upload-signer', uuid)];
    const overrideCalls = [];
    const overridden = await deployWorker({
      service: 'r2-upload-signer', allowNonMain: true, cwd: root,
      deps: {
        exec: async (cmd, args) => {
          overrideCalls.push(args);
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('upload')) return result(`Worker Version ID: ${uuid}`);
          return result('');
        },
        readState: async () => overrideReads.shift() || active('r2-upload-signer', uuid),
        fetchImpl: async () => new Response(null, {
          status: 204,
          headers: { 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id' },
        }),
        sleep: async () => {},
      },
    });
    assert.equal(overridden.status, 'VERIFIED');
    assert.equal(overrideCalls.some(args => args[0] === 'ls-remote'), false);

    const spareReads = [active('luyentap-qualification-upload-signer', priorUuid), active('luyentap-qualification-upload-signer', priorUuid), active('luyentap-qualification-upload-signer', priorUuid), active('luyentap-qualification-upload-signer', uuid)];
    const spareCalls = [];
    const spare = await deployWorker({
      service: 'luyentap-qualification-upload-signer', cwd: root,
      deps: {
        exec: async (cmd, args) => {
          spareCalls.push(args);
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('upload')) return result(`Worker Version ID: ${uuid}`);
          return result('');
        },
        readState: async () => spareReads.shift() || active('luyentap-qualification-upload-signer', uuid),
        fetchImpl: async () => new Response(null, {
          status: 204,
          headers: { 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id' },
        }),
        sleep: async () => {},
      },
    });
    assert.equal(spare.status, 'VERIFIED');
    assert.equal(spare.environment, 'spare');
    assert.equal(spareCalls.some(args => args[0] === 'ls-remote'), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('thcs-gemma config and registry declare AiQuotaLedger SQLite DO migration and unified Vitest config', async () => {
  const thcs = WORKER_REGISTRY['thcs-gemma'];
  assert.deepEqual(thcs.testArgs, [
    '../scripts/tooling-where.mjs',
    '--exec',
    'cloudflare-vitest',
    'run',
    '--config',
    'vitest.thcs-gemma.config.mjs',
  ]);
  const source = await readFile(new URL('../../cloudflare/wrangler.thcs-gemma.jsonc', import.meta.url), 'utf8');
  const config = JSON.parse(source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1'));
  assert.deepEqual(config.durable_objects.bindings, [
    { name: 'AI_QUOTA_LEDGER', class_name: 'AiQuotaLedger' },
  ]);
  assert.deepEqual(config.migrations, [
    { tag: 'v1-ai-quota-ledger', new_sqlite_classes: ['AiQuotaLedger'] },
  ]);
  assert.equal(config.observability?.enabled, true);
  assert.equal(config.observability?.logs?.enabled, true);
  assert.equal(config.observability?.logs?.invocation_logs, false);
  assert.equal(config.observability?.traces?.enabled, false);
  assert.deepEqual(config.secrets?.required, ['GEMINI_RELAY_TOKEN', 'TELEMETRY_HMAC_SECRET']);
  assert.equal(config.env?.qualification?.observability?.logs?.invocation_logs, false);
  assert.deepEqual(config.env?.qualification?.secrets?.required, []);

  const uploadSource = await readFile(new URL('../../cloudflare/wrangler.jsonc', import.meta.url), 'utf8');
  const uploadConfig = JSON.parse(uploadSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1'));
  assert.equal(uploadConfig.ai, undefined);

  const spare = WORKER_REGISTRY['thcs-gemma-spare'];
  assert.ok(spare);
  assert.equal(spare.environment, 'spare');
  assert.equal(spare.deployable, true);
  assert.equal(spare.configFile, 'wrangler.thcs-gemma-spare.jsonc');
  assert.deepEqual(spare.testArgs, thcs.testArgs);
  assert.equal(spare.smokeProbe.url, 'https://thcs-gemma-spare.iamhuwng.workers.dev/ai/health');
  assert.equal(spare.smokeProbe.headers.Origin, 'http://localhost:5173');
  assert.deepEqual(spare.smokeProbe.expectedAllowHeaders, ['x-request-id']);

  const spareSource = await readFile(new URL('../../cloudflare/wrangler.thcs-gemma-spare.jsonc', import.meta.url), 'utf8');
  const spareConfig = JSON.parse(spareSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1'));
  assert.equal(spareConfig.name, 'thcs-gemma-spare');
  assert.equal(spareConfig.workers_dev, true);
  assert.equal(spareConfig.vars.FIREBASE_PROJECT_ID, 'luyentap-pdf-qa-20261021');
  assert.equal(spareConfig.vars.SPARE_ALLOWED_LOCALHOST_PORTS, '5173-5182');
  assert.equal(spareConfig.vars.AI_SPARE_KEYLESS_MODE, 'true');
  assert.deepEqual(spareConfig.secrets?.required, ['TELEMETRY_HMAC_SECRET']);
  assert.equal(spareConfig.observability?.logs?.invocation_logs, false);
  assert.equal(spareConfig.observability?.traces?.enabled, false);
});

test('guarded one-time DO migration path bypasses versions upload/deploy, verifies readback, records rollback floor, and suppresses rollback commands', async () => {
  assert.equal(parseDeployWorkerArgs(['thcs-gemma', '--apply-do-migration', 'v1-ai-quota-ledger']).applyDoMigration, 'v1-ai-quota-ledger');
  assert.equal(parseDeployWorkerArgs(['thcs-gemma', '--apply-do-migration=v1-ai-quota-ledger']).applyDoMigration, 'v1-ai-quota-ledger');
  assert.throws(() => parseDeployWorkerArgs(['thcs-gemma', '--apply-do-migration']), /requires a migration tag/);
  assert.throws(() => parseDeployWorkerArgs(['thcs-gemma', '--apply-do-migration', '--dry-run']), /requires a migration tag/);
  assert.equal(parseUploadedVersionId(`Current Version ID: ${uuid}`), uuid);

  const root = await mkdtemp(path.join(os.tmpdir(), 'deploy-worker-do-migration-'));
  try {
    await mkdir(path.join(root, 'cloudflare'), { recursive: true });
    const thcsConfig = JSON.stringify({
      name: 'thcs-gemma',
      main: 'thcs-gemma-worker.js',
      durable_objects: { bindings: [{ name: 'AI_QUOTA_LEDGER', class_name: 'AiQuotaLedger' }] },
      migrations: [{ tag: 'v1-ai-quota-ledger', new_sqlite_classes: ['AiQuotaLedger'] }],
    }, null, 2);
    await writeFile(path.join(root, 'cloudflare', 'wrangler.thcs-gemma.jsonc'), thcsConfig);

    const priorNoDo = {
      workers: {
        'thcs-gemma': {
          versionId: priorUuid,
          deployment: { versions: [{ version_id: priorUuid, percentage: 100 }] },
          bindings: [{ name: 'AI_KEYS', type: 'kv_namespace' }],
          settings: { bindings: [{ name: 'AI_KEYS', type: 'kv_namespace' }] },
          migrationTag: null,
        },
      },
    };
    const migratedObserved = {
      workers: {
        'thcs-gemma': {
          versionId: uuid,
          deployment: { versions: [{ version_id: uuid, percentage: 100 }] },
          bindings: [
            { name: 'AI_KEYS', type: 'kv_namespace' },
            { name: 'AI_QUOTA_LEDGER', type: 'durable_object_namespace', class_name: 'AiQuotaLedger' },
          ],
          settings: {
            bindings: [
              { name: 'AI_KEYS', type: 'kv_namespace' },
              { name: 'AI_QUOTA_LEDGER', type: 'durable_object_namespace', class_name: 'AiQuotaLedger' },
            ],
          },
          migrationTag: 'v1-ai-quota-ledger',
          modules: [{ name: 'thcs-gemma-worker.js', sha256: 'a'.repeat(64) }],
        },
      },
    };

    // Normal deploy refuses when config declares an unapplied DO binding
    await assert.rejects(() => deployWorker({
      service: 'thcs-gemma',
      dryRun: true,
      skipTests: true,
      cwd: root,
      deps: {
        exec: async (cmd, args) => (args[0] === 'status' ? result('') : result('a'.repeat(40))),
        readState: async () => priorNoDo,
      },
    }), /--apply-do-migration v1-ai-quota-ledger/u);

    // Dry-run DO migration plans `wrangler deploy` only and suppresses rollbackCommand
    const dryRun = await deployWorker({
      service: 'thcs-gemma',
      dryRun: true,
      skipTests: true,
      applyDoMigration: 'v1-ai-quota-ledger',
      cwd: root,
      deps: {
        exec: async (cmd, args) => (args[0] === 'status' ? result('') : result('a'.repeat(40))),
        readState: async () => priorNoDo,
      },
    });
    assert.equal(dryRun.status, 'DRY_RUN');
    assert.equal(dryRun.rollbackCommand, null);
    assert.equal(dryRun.rollbackFloorVersionId, null);
    assert.equal(dryRun.plannedCommands.upload, undefined);
    assert.match(dryRun.plannedCommands.deploy, /deploy --config cloudflare\/wrangler\.thcs-gemma\.jsonc --message release:/u);
    assert.doesNotMatch(dryRun.plannedCommands.deploy, /versions deploy/u);

    // Live DO migration happy path
    const liveCalls = [];
    const readOptions = [];
    const liveReads = [priorNoDo, priorNoDo, migratedObserved];
    const outcome = await deployWorker({
      service: 'thcs-gemma',
      applyDoMigration: 'v1-ai-quota-ledger',
      cwd: root,
      deps: {
        exec: async (cmd, args) => {
          liveCalls.push(args);
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('deploy') && !args.includes('--dry-run')) return result(`Current Version ID: ${uuid}\n`);
          return result('');
        },
        readState: async (_cwd, opts) => {
          readOptions.push(opts);
          return liveReads.shift() || migratedObserved;
        },
        fetchImpl: async () => new Response(null, {
          status: 204,
          headers: { 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id' },
        }),
        sleep: async () => {},
      },
    });
    assert.equal(outcome.status, 'VERIFIED');
    assert.equal(outcome.deployedVersionId, uuid);
    assert.equal(outcome.rollbackFloorVersionId, uuid);
    assert.equal(outcome.rollbackCommand, null);
    assert.equal(outcome.doMigration.tag, 'v1-ai-quota-ledger');
    assert.equal(outcome.doMigration.observedMigrationTag, 'v1-ai-quota-ledger');
    assert.equal(readOptions.every(opts => opts?.workerMigrationMetadata === true), true);
    assert.equal(liveCalls.some(args => args.includes('versions')), false);
    assert.equal(liveCalls.some(args => args.includes('deploy') && !args.includes('--dry-run')), true);

    // One-time guard: rejects re-running --apply-do-migration once already active, and surfaces the rollback floor ID
    await assert.rejects(() => deployWorker({
      service: 'thcs-gemma',
      dryRun: true,
      skipTests: true,
      applyDoMigration: 'v1-ai-quota-ledger',
      cwd: root,
      deps: {
        exec: async (cmd, args) => (args[0] === 'status' ? result('') : result('a'.repeat(40))),
        readState: async () => migratedObserved,
      },
    }), error => /already active/u.test(error.message) && error.message.includes(uuid) && error.rollbackFloorVersionId === uuid && error.rollbackCommand === null);

    // Binding-only rename of an already-migrated DO class stays allowed on the normal deploy path
    const renamedBindingConfig = JSON.stringify({
      name: 'r2-upload-signer',
      main: 'worker.js',
      durable_objects: { bindings: [{ name: 'UPLOAD_GRANT_LEDGER_RENAMED', class_name: 'UploadGrantReplayLedger' }] },
      migrations: [
        { tag: 'v1-upload-grant-replay-ledger', new_sqlite_classes: ['UploadGrantReplayLedger'] },
        { tag: 'v4-prd0062-prd0062b-retirement' },
      ],
    }, null, 2);
    await writeFile(path.join(root, 'cloudflare', 'wrangler.jsonc'), renamedBindingConfig);
    const priorRenamedClass = {
      workers: {
        'r2-upload-signer': {
          versionId: priorUuid,
          deployment: { versions: [{ version_id: priorUuid, percentage: 100 }] },
          bindings: [{ name: 'UPLOAD_GRANT_REPLAY_LEDGER', type: 'durable_object_namespace', class_name: 'UploadGrantReplayLedger' }],
        },
      },
    };
    const renamedDry = await deployWorker({
      service: 'r2-upload-signer',
      dryRun: true,
      skipTests: true,
      cwd: root,
      deps: {
        exec: async (cmd, args) => (args[0] === 'status' ? result('') : result('a'.repeat(40))),
        readState: async () => priorRenamedClass,
      },
    });
    assert.equal(renamedDry.status, 'DRY_RUN');
    assert.match(renamedDry.plannedCommands.upload, /versions upload/u);

    // Readback failure (missing DO migration tag or binding) suppresses rollbackCommand
    const missingMigrationReadback = {
      workers: {
        'thcs-gemma': {
          ...migratedObserved.workers['thcs-gemma'],
          migrationTag: null,
        },
      },
    };
    const badReadbackReads = [priorNoDo, priorNoDo, missingMigrationReadback];
    await assert.rejects(() => deployWorker({
      service: 'thcs-gemma',
      applyDoMigration: 'v1-ai-quota-ledger',
      cwd: root,
      deps: {
        exec: async (cmd, args) => {
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('deploy') && !args.includes('--dry-run')) return result(`Current Version ID: ${uuid}\n`);
          return result('');
        },
        readState: async () => badReadbackReads.shift() || missingMigrationReadback,
        sleep: async () => {},
        now: (() => { let calls = 0; return () => (calls++ < 2 ? 0 : 100000); })(),
      },
    }), error => error.phase === 'readback' && error.rollbackCommand === null && error.deployedVersionId === uuid && /migration tag/u.test(error.message));

    // Readback failure when DO binding is missing also suppresses rollbackCommand
    const missingBindingReadback = {
      workers: {
        'thcs-gemma': {
          ...migratedObserved.workers['thcs-gemma'],
          bindings: [{ name: 'AI_KEYS', type: 'kv_namespace' }],
          settings: { bindings: [{ name: 'AI_KEYS', type: 'kv_namespace' }] },
        },
      },
    };
    const missingBindingReads = [priorNoDo, priorNoDo, missingBindingReadback];
    await assert.rejects(() => deployWorker({
      service: 'thcs-gemma',
      applyDoMigration: 'v1-ai-quota-ledger',
      cwd: root,
      deps: {
        exec: async (cmd, args) => {
          if (args[0] === 'status') return result('');
          if (args[0] === 'rev-parse') return result('a'.repeat(40));
          if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
          if (args.includes('whoami')) return result(whoamiJson());
          if (args.includes('deploy') && !args.includes('--dry-run')) return result(`Current Version ID: ${uuid}\n`);
          return result('');
        },
        readState: async () => missingBindingReads.shift() || missingBindingReadback,
        sleep: async () => {},
        now: (() => { let calls = 0; return () => (calls++ < 2 ? 0 : 100000); })(),
      },
    }), error => error.phase === 'readback' && error.rollbackCommand === null && error.deployedVersionId === uuid && /missing Durable Object binding/u.test(error.message));

    // Smoke failure during DO migration also suppresses rollbackCommand and surfaces rollbackFloorVersionId in CLI output
    const smokeReads = [priorNoDo, priorNoDo, migratedObserved];
    let smokeError;
    await assert.rejects(async () => {
      try {
        await deployWorker({
          service: 'thcs-gemma',
          applyDoMigration: 'v1-ai-quota-ledger',
          cwd: root,
          deps: {
            exec: async (cmd, args) => {
              if (args[0] === 'status') return result('');
              if (args[0] === 'rev-parse') return result('a'.repeat(40));
              if (args[0] === 'ls-remote') return result(`${'a'.repeat(40)}\trefs/heads/main\n`);
              if (args.includes('whoami')) return result(whoamiJson());
              if (args.includes('deploy') && !args.includes('--dry-run')) return result(`Current Version ID: ${uuid}\n`);
              return result('');
            },
            readState: async () => smokeReads.shift() || migratedObserved,
            fetchImpl: async () => ({ status: 500, redirected: false }),
            sleep: async () => {},
          },
        });
      } catch (err) {
        smokeError = err;
        throw err;
      }
    }, error => error.phase === 'smoke' && error.rollbackCommand === null && error.rollbackFloorVersionId === uuid);
    const textErr = formatDeployWorkerError(smokeError, { json: false });
    assert.match(textErr, new RegExp(`rollbackFloorVersionId: ${uuid}`));
    assert.doesNotMatch(textErr, /rollback:/u);
    const jsonErr = JSON.parse(formatDeployWorkerError(smokeError, { json: true }));
    assert.equal(jsonErr.status, 'FAILED');
    assert.equal(jsonErr.phase, 'smoke');
    assert.equal(jsonErr.rollbackFloorVersionId, uuid);
    assert.equal(jsonErr.rollbackCommand, null);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('secrets files are restricted to bootstrap and require a path', () => {
  const bootstrap = ['example', '--bootstrap-new-worker'];
  for (const args of [['--secrets-file', 'a.env'], ['--secrets-file=a.env']]) {
    assert.equal(parseDeployWorkerArgs([...bootstrap, ...args]).secretsFile, 'a.env');
    assert.throws(() => parseDeployWorkerArgs(['example', ...args]), /requires --bootstrap-new-worker/);
    assert.throws(() => parseDeployWorkerArgs(['--list', ...args]), /--list/);
  }
  for (const args of [['--secrets-file'], ['--secrets-file='], ['--secrets-file', '--json']]) {
    assert.throws(() => parseDeployWorkerArgs([...bootstrap, ...args]), /requires a path/);
  }
});

const identityKey = 'TEACHER_SCHEDULE_SERVICE_IDENTITY';
const googleKey = 'TEACHER_SCHEDULE_GOOGLE_SA_KEY';
const fixtureSecrets = { [identityKey]: 'private-alpha', [googleKey]: 'private-beta' };

async function temporarySecrets(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bootstrap secrets '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return path.join(await realpath(dir), 'worker.env');
}

test('bootstrap rejects unsafe or incomplete secrets before invoking Wrangler without echoing values', async t => {
  const file = await temporarySecrets(t);
  const service = 'luyentap-teacher-schedule';
  const deps = { exec: async (command, args) => {
    assert.equal(command, 'git');
    if (args[0] === 'status') return result();
    return result('a'.repeat(40) + (args[0] === 'ls-remote' ? ' refs/heads/main' : ''));
  } };
  await assert.rejects(deployWorker({ service, secretsFile: file, deps }), /requires --bootstrap-new-worker/);
  for (const dryRun of [true, false]) {
    const options = { service, bootstrapNewWorker: true, dryRun, deps };
    await assert.rejects(deployWorker(options), /--secrets-file.*TEACHER_SCHEDULE_SERVICE_IDENTITY.*TEACHER_SCHEDULE_GOOGLE_SA_KEY/);
    await assert.rejects(deployWorker({ ...options, secretsFile: 'cloudflare/../package.json' }), /outside/);
    for (const contents of [
      JSON.stringify({ [identityKey]: 'private-alpha' }),
      JSON.stringify({ ...fixtureSecrets, [googleKey]: 12 }),
      identityKey + '=private-alpha\n' + googleKey + '="  "',
      identityKey + '=private-alpha\n' + googleKey + '=${OTHER_SECRET}',
      '{"invalid": private-alpha}',
    ]) {
      await writeFile(file, contents);
      await assert.rejects(deployWorker({ ...options, secretsFile: file }), error => {
        assert.match(error.message, /--secrets-file/);
        assert.doesNotMatch(error.message + formatDeployWorkerError(error, { json: true }), /private-alpha|OTHER_SECRET/);
        return true;
      });
    }
    await writeFile(file, identityKey + '=private-alpha\n' + googleKey + '=private-beta');
    const previous = process.env[identityKey];
    process.env[identityKey] = 'stale-ambient-value';
    try {
      await assert.rejects(deployWorker({ ...options, secretsFile: file }), error => {
        assert.match(error.message, /Conflicting process environment variables.*TEACHER_SCHEDULE_SERVICE_IDENTITY/);
        assert.doesNotMatch(error.message + formatDeployWorkerError(error, { json: true }), /stale-ambient-value|private-alpha/);
        return true;
      });
    } finally {
      if (previous === undefined) delete process.env[identityKey];
      else process.env[identityKey] = previous;
    }
  }
});

test('bootstrap checks absence twice and uses direct deployment with first-deploy recovery', async t => {
  const service = 'luyentap-teacher-schedule';
  const file = await temporarySecrets(t);
  await writeFile(file, JSON.stringify(fixtureSecrets));
  const options = parseDeployWorkerArgs([service, '--bootstrap-new-worker', '--secrets-file', path.relative(process.cwd(), file)]);
  assert.equal(options.bootstrapNewWorker, true);
  assert.throws(() => parseDeployWorkerArgs(['--list', '--bootstrap-new-worker']), /--list/);
  const calls = [];
  const deps = {
    exec: async (command, args, opts) => {
      calls.push(args.join(' '));
      if (args[0] === 'status') return result();
      if (args[0] === 'rev-parse') return result('a'.repeat(40));
      if (args[0] === 'ls-remote') return result('a'.repeat(40) + ' refs/heads/main');
      if (args.includes('cloudflare-vitest')) return result();
      assert.equal(opts.env.CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ACCOUNT_ID);
      if (args.includes('whoami')) return result(whoamiJson());
      return result('Current Version ID: ' + uuid);
    },
    checkWorkerAbsent: async () => { calls.push('absent'); },
    readState: async () => ({
      versionId: uuid, deployment: { versions: [{ version_id: uuid, percentage: 100 }] },
      modules: [{ name: 'index.js', sha256: 'a'.repeat(64) }],
      migrationTag: 'v1-ai-quota-ledger',
      bindings: [{ name: 'AI_QUOTA_LEDGER', type: 'durable_object_namespace', class_name: 'AiQuotaLedger' },
        ...Object.keys(fixtureSecrets).map(name => ({ name, type: 'secret_text' }))],
    }),
    fetchImpl: async (url, init) => {
      assert.equal(init.method, 'OPTIONS');
      return new Response(null, {
        status: 204,
        headers: { 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id' },
      });
    },
  };
  await assert.rejects(deployWorker({ ...options, deps, dryRun: true, offline: true }), /online absence/);
  const dry = await deployWorker({ ...options, deps, dryRun: true });
  assert.equal(dry.plannedCommands.upload, undefined);
  assert(dry.plannedCommands.deploy.endsWith('--secrets-file "' + file + '"'));
  assert(calls.some(call => call.endsWith('--dry-run --secrets-file ' + file)));
  await writeFile(file, '# comment\n\n' + identityKey + "='private-alpha'\n" + googleKey + '="private-beta"');
  assert.match(dry.plannedCommands.deploy, /deploy --config cloudflare.* --message release:aaaaaaaa/);
  assert.equal(calls.filter(call => call === 'absent').length, 1);
  calls.length = 0;
  const live = await deployWorker({ ...options, deps });
  assert(calls.at(-1).endsWith('--secrets-file ' + file));
  for (const outcome of [dry, live]) {
    assert.doesNotMatch(JSON.stringify(outcome), /private-alpha|private-beta/);
    assert.equal(outcome.priorVersionId, null);
    assert.equal(outcome.priorVersion, null);
    assert.equal(outcome.rollbackCommand, null);
    assert.equal(outcome.bootstrapped, true);
    assert.match(outcome.firstDeployRecovery, /explicit owner authorization/);
  }
  assert.equal(live.status, 'VERIFIED');
  assert.equal(live.deployedVersionId, uuid);
  assert.equal(live.smokeProbe.status, 204);
  assert.equal(calls.filter(call => call === 'absent').length, 2);
  assert.equal(calls.at(-2), 'absent');
  assert.match(calls.at(-1), /deploy --config wrangler.teacher-schedule.jsonc --message release:aaaaaaaa/);
  assert(!calls.some(call => call.includes('versions')));
  for (const bindings of [[], [{ name: identityKey, type: 'secret_text' }, { name: googleKey, type: 'plain_text' }]]) {
    await assert.rejects(deployWorker({ ...options, deps: { ...deps,
      readState: async () => ({ ...await deps.readState(), bindings }),
      now: (() => { let t = 0; return () => t += 40000; })(),
    } }), /missing secret_text binding/);
  }
  await assert.rejects(deployWorker({ ...options, deps: { ...deps,
    exec: (...args) => {
      if (args[1].includes('--message')) throw new Error('private-alpha');
      return deps.exec(...args);
    },
  } }), error => {
    assert.match(error.message, /redacted/);
    assert.doesNotMatch(formatDeployWorkerError(error, { json: true }), /private-alpha/);
    return true;
  });
  const thcsSecretsFile = await temporarySecrets(t);
  await writeFile(thcsSecretsFile, JSON.stringify({
    GEMINI_RELAY_TOKEN: 'relay-bootstrap-secret',
    TELEMETRY_HMAC_SECRET: 'hmac-bootstrap-secret',
  }));
  await assert.rejects(
    deployWorker({ ...options, secretsFile: undefined, deps, service: 'thcs-gemma', applyDoMigration: 'v1-ai-quota-ledger' }),
    /--secrets-file.*GEMINI_RELAY_TOKEN.*TELEMETRY_HMAC_SECRET/,
  );
  const migrated = await deployWorker({
    ...options,
    secretsFile: thcsSecretsFile,
    deps: {
      ...deps,
      readState: async () => ({
        ...await deps.readState(),
        bindings: [
          { name: 'AI_QUOTA_LEDGER', type: 'durable_object_namespace', class_name: 'AiQuotaLedger' },
          { name: 'GEMINI_RELAY_TOKEN', type: 'secret_text' },
          { name: 'TELEMETRY_HMAC_SECRET', type: 'secret_text' },
        ],
      }),
    },
    service: 'thcs-gemma',
    applyDoMigration: 'v1-ai-quota-ledger',
  });
  assert.equal(migrated.rollbackFloorVersionId, uuid);
  assert.equal(migrated.doMigration.observedMigrationTag, 'v1-ai-quota-ledger');

  calls.length = 0;
  let reads = 0;
  await assert.rejects(deployWorker({ ...options, deps: { ...deps, checkWorkerAbsent: async () => {
    if (++reads === 2) throw new Error('appeared');
  } } }), { phase: 'pre-deploy-drift' });
  assert(!calls.some(call => call.includes('--message')));
  for (const [phase, override] of [
    ['deploy', { exec: (...args) => args[1].includes('--message') ? result('invalid') : deps.exec(...args) }],
    ['readback', { readState: async () => ({}), now: (() => { let t = 0; return () => t += 40000; })() }],
    ['readback', { readState: async () => ({ ...await deps.readState(), deploymentAfter: { versions: [] } }),
      now: (() => { let t = 0; return () => t += 40000; })() }],
    ['smoke', { fetchImpl: async () => new Response(null, { status: 500 }) }],
  ]) {
    await assert.rejects(deployWorker({ ...options, deps: { ...deps, ...override } }), error => {
      assert.equal(error.phase, phase);
      const message = formatDeployWorkerError(error);
      assert.match(message, /priorVersionId: null .*new worker bootstrap/);
      assert.match(message, /recovery: No prior Worker version/);
      assert.doesNotMatch(message, /rollback:/);
      const json = JSON.parse(formatDeployWorkerError(error, { json: true }));
      assert.equal(json.rollbackCommand, null);
      assert.equal(json.priorVersionId, null);
      return true;
    });
  }
});

test('runWorkerSmokeProbe enforces expectedAllowHeaders non-vacuously and core-4 plus qualification declare x-request-id', async () => {
  const probe = {
    url: 'https://r2-backup-worker.iamhuwng.workers.dev/api/backup/health',
    method: 'OPTIONS',
    headers: {
      Origin: 'https://kahut1.web.app',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization, content-type, x-request-id',
    },
    expectedStatuses: [204],
    expectedAllowHeaders: ['x-request-id'],
  };

  await assert.rejects(
    () => runWorkerSmokeProbe(probe, async () => new Response(null, { status: 204 })),
    /missing Access-Control-Allow-Headers: x-request-id/u,
  );
  await assert.rejects(
    () => runWorkerSmokeProbe(probe, async () => new Response(null, {
      status: 204,
      headers: { 'Access-Control-Allow-Headers': 'Authorization, Content-Type' },
    })),
    /missing Access-Control-Allow-Headers: x-request-id/u,
  );

  const okUpper = await runWorkerSmokeProbe(probe, async () => new Response(null, {
    status: 204,
    headers: { 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Request-Id' },
  }));
  assert.equal(okUpper.status, 204);
  assert.deepEqual(okUpper.allowHeaders, ['authorization', 'content-type', 'x-request-id']);

  const okLower = await runWorkerSmokeProbe(probe, async () => new Response(null, {
    status: 204,
    headers: { 'access-control-allow-headers': 'x-request-id, authorization' },
  }));
  assert.deepEqual(okLower.allowHeaders, ['authorization', 'x-request-id']);

  for (const service of [
    'luyentap-book-pdf-prod',
    'r2-upload-signer',
    'r2-backup-worker',
    'luyentap-notification-command',
    'luyentap-qualification-upload-signer',
  ]) {
    const entry = WORKER_REGISTRY[service];
    assert.deepEqual(entry.smokeProbe.expectedAllowHeaders, ['x-request-id'], service);
    assert.match(entry.smokeProbe.headers['Access-Control-Request-Headers'] ?? '', /\bx-request-id\b/iu, service);
  }
});
