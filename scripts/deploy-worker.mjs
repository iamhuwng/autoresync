import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, readFile, realpath } from 'node:fs/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { parse as parseDotenv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CLOUDFLARE_ACCOUNT_ID, PRODUCTION_WORKER_NAMES, assertProtectedMain, assertWorkerAbsent, readProviderState } from './release-provider-readback.mjs';

const execFileAsync = promisify(execFile);
const TOOLING = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'tooling-where.mjs');
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const HASH = /^[0-9a-f]{64}$/iu;

const production = (packageDir, configFile, wranglerTool, testArgs, smokeProbe) => ({
  environment: 'production', deployable: true, packageDir, configFile, wranglerTool, testArgs, smokeProbe,
});

const studentAgenda = (environment, name, configFile, origin) => ({
  environment, deployable: true, packageDir: 'cloudflare', configFile, wranglerTool: 'cloudflare-wrangler',
  testArgs: ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.student-agenda.config.mjs'],
  smokeProbe: {
    url: `https://${name}.iamhuwng.workers.dev/agenda`,
    method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' }, expectedStatuses: [204],
  },
});

const teacherSchedule = (environment, name, configFile, origin) => ({
  environment, deployable: true, packageDir: 'cloudflare', configFile, wranglerTool: 'cloudflare-wrangler',
  testArgs: ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.student-agenda.config.mjs', 'test/teacher-schedule.test.ts'],
  smokeProbe: {
    url: 'https://' + name + '.iamhuwng.workers.dev/schedule',
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type' },
    expectedStatuses: [204],
  },
});

const resultHandles = (environment, name, configFile, origin) => ({
  environment, deployable: true, packageDir: 'cloudflare', configFile, wranglerTool: 'cloudflare-wrangler',
  testArgs: ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.result-handles.config.mjs'],
  smokeProbe: {
    url: `https://${name}.iamhuwng.workers.dev/results/handles/resolve`,
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, x-request-id' },
    expectedStatuses: [204],
    expectedAllowHeaders: ['x-request-id'],
  },
});

export const WORKER_REGISTRY = Object.freeze({
  'luyentap-book-pdf-prod': production('cloudflare', 'wrangler.book-pdf.jsonc', 'cloudflare-wrangler',
    ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.config.mjs', 'test/book-source-oci-s3-source-provider.test.ts', 'test/book-assembly-publication-repository.test.ts', 'test/student-book-homework-summary.test.ts', 'test/spare-cors-policy.test.ts', 'test/structured-logger-and-cors.test.ts'],
    { url: 'https://luyentap-book-pdf-prod.iamhuwng.workers.dev/', method: 'OPTIONS', headers: { Origin: 'https://hocthem.net', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, x-request-id' }, expectedStatuses: [204], expectedAllowHeaders: ['x-request-id'] }),
  'luyentap-external-notifications': production('cloudflare', 'wrangler.external-notifications.jsonc', 'cloudflare-wrangler',
    ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.external-notifications.config.mjs'],
    { url: 'https://luyentap-external-notifications.iamhuwng.workers.dev/external-notifications/readiness', method: 'OPTIONS', headers: { Origin: 'https://hocthem.net', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type' }, expectedStatuses: [204] }),
  'luyentap-result-handles': resultHandles('production', 'luyentap-result-handles', 'wrangler.result-handles.jsonc', 'https://hocthem.net'),
  'luyentap-result-handles-spare': resultHandles('spare', 'luyentap-result-handles-spare', 'wrangler.result-handles-spare.jsonc', 'http://localhost:5173'),
  'luyentap-student-agenda': studentAgenda('production', 'luyentap-student-agenda', 'wrangler.student-agenda.jsonc', 'https://hocthem.net'),
  'luyentap-student-agenda-spare': studentAgenda('spare', 'luyentap-student-agenda-spare', 'wrangler.student-agenda-spare.jsonc', 'http://localhost:5174'),
  'luyentap-teacher-schedule': teacherSchedule('production', 'luyentap-teacher-schedule', 'wrangler.teacher-schedule.jsonc', 'https://hocthem.net'),
  'luyentap-teacher-schedule-spare': teacherSchedule('spare', 'luyentap-teacher-schedule-spare', 'wrangler.teacher-schedule-spare.jsonc', 'http://localhost:5173'),
  'r2-upload-signer': production('cloudflare', 'wrangler.jsonc', 'cloudflare-wrangler',
    ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.config.mjs', '__tests__/upload-worker-harness.test.js', '__tests__/hardened-negative-contract.test.js', '__tests__/integrated-authority.test.js', '__tests__/firebase-verification.test.js', '__tests__/grant-authority.test.js', '__tests__/path-authority.test.js', '__tests__/replay-ledger.test.js', 'test/student-auth-worker.test.ts', 'test/teacher-invite-worker.test.ts', 'test/spare-cors-policy.test.ts', 'test/external-audio.test.ts', 'test/structured-logger-and-cors.test.ts', 'test/homework-integrity-lifecycle.test.ts', 'test/homework-reading-v2-submit.test.ts', 'test/homework-writing-submit.test.ts', 'test/thcs-student-authority.test.ts'],
    { url: 'https://r2-upload-signer.iamhuwng.workers.dev/', method: 'OPTIONS', headers: { Origin: 'https://hocthem.net', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, x-request-id' }, expectedStatuses: [204], expectedAllowHeaders: ['x-request-id'] }),
  'r2-backup-worker': production('r2-backup-worker', 'wrangler.toml', 'r2-wrangler',
    ['../scripts/tooling-where.mjs', '--exec', 'r2-vitest', 'run', '--passWithNoTests=false'],
    { url: 'https://r2-backup-worker.iamhuwng.workers.dev/api/backup/health', method: 'OPTIONS', headers: { Origin: 'https://hocthem.net', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, x-request-id' }, expectedStatuses: [204], expectedAllowHeaders: ['x-request-id'] }),
  'luyentap-notification-command': production('cloudflare', 'wrangler.notifications.jsonc', 'cloudflare-wrangler',
    ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.notifications.config.mjs'],
    { url: 'https://luyentap-notification-command.iamhuwng.workers.dev/session-notifications/action', method: 'OPTIONS', headers: { Origin: 'https://hocthem.net', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, x-request-id' }, expectedStatuses: [204], expectedAllowHeaders: ['x-request-id'] }),
  'thcs-gemma': production('cloudflare', 'wrangler.thcs-gemma.jsonc', 'cloudflare-wrangler',
    ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.thcs-gemma.config.mjs'],
    { url: 'https://thcs-gemma.iamhuwng.workers.dev/ai/health', method: 'OPTIONS', headers: { Origin: 'https://hocthem.net', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization, x-request-id' }, expectedStatuses: [204], expectedAllowHeaders: ['x-request-id'] }),
  'thcs-gemma-spare': Object.freeze({ environment: 'spare', deployable: true, packageDir: 'cloudflare', configFile: 'wrangler.thcs-gemma-spare.jsonc', wranglerTool: 'cloudflare-wrangler',
    testArgs: ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.thcs-gemma.config.mjs'],
    smokeProbe: { url: 'https://thcs-gemma-spare.iamhuwng.workers.dev/ai/health', method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization, x-request-id' }, expectedStatuses: [204], expectedAllowHeaders: ['x-request-id'] } }),
  'luyentap-notification-firestore-qa': Object.freeze({ environment: 'production', deployable: false,
    reason: 'luyentap-notification-firestore-qa is an external-DO public-entry proxy whose live module does not match cloudflare/wrangler.notification-firestore-bridge.jsonc or notification-command-public.js; refusing generic deploy to prevent overwriting production.' }),
  'luyentap-qualification-upload-signer': Object.freeze({ environment: 'spare', deployable: true, packageDir: 'cloudflare', configFile: 'wrangler.qualification.jsonc', wranglerTool: 'cloudflare-wrangler',
    testArgs: ['../scripts/tooling-where.mjs', '--exec', 'cloudflare-vitest', 'run', '--config', 'vitest.config.mjs', '__tests__/upload-worker-harness.test.js', '__tests__/hardened-negative-contract.test.js', '__tests__/integrated-authority.test.js', '__tests__/firebase-verification.test.js', '__tests__/grant-authority.test.js', '__tests__/path-authority.test.js', '__tests__/replay-ledger.test.js', 'test/student-auth-worker.test.ts', 'test/teacher-invite-worker.test.ts', 'test/spare-cors-policy.test.ts', 'test/external-audio.test.ts', 'test/structured-logger-and-cors.test.ts', 'test/homework-integrity-lifecycle.test.ts', 'test/homework-reading-v2-submit.test.ts', 'test/homework-writing-submit.test.ts', 'test/thcs-student-authority.test.ts'],
    smokeProbe: { url: 'https://luyentap-qualification-upload-signer.iamhuwng.workers.dev/', method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, x-request-id' }, expectedStatuses: [204], expectedAllowHeaders: ['x-request-id'] } }),
});

function commandError(error, command, args) {
  if (error?.code === 'ENOENT' || error?.code === 'EACCES') {
    return new Error(`Unable to start deployment tool (${error.code}): ${command} ${args.join(' ')}`, { cause: error });
  }
  return error;
}

async function run(deps, command, args, options = {}) {
  try { return await (deps.exec || execFileAsync)(command, args, { windowsHide: true, ...options }); }
  catch (error) { throw commandError(error, command, args); }
}

function outputOf(result) { return typeof result === 'string' ? result : `${result?.stdout || ''}\n${result?.stderr || ''}`; }

export function parseDeployWorkerArgs(argv) {
  let service;
  const result = {
    service: undefined,
    dryRun: false,
    allowDirty: false,
    offline: false,
    skipTests: false,
    allowNonMain: false,
    bootstrapNewWorker: false,
    applyDoMigration: undefined,
    json: false,
    list: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--list') result.list = true;
    else if (arg === '--dry-run') result.dryRun = true;
    else if (arg === '--allow-dirty') result.allowDirty = true;
    else if (arg === '--offline') result.offline = true;
    else if (arg === '--skip-tests') result.skipTests = true;
    else if (arg === '--allow-non-main') result.allowNonMain = true;
    else if (arg === '--bootstrap-new-worker') result.bootstrapNewWorker = true;
    else if (arg === '--secrets-file' || arg.startsWith('--secrets-file=')) {
      const value = arg === '--secrets-file' ? argv[++i] : arg.slice('--secrets-file='.length);
      if (!value?.trim() || value.startsWith('-')) throw new Error('--secrets-file requires a path');
      if (result.secretsFile) throw new Error('Specify --secrets-file only once');
      result.secretsFile = value;
    } else if (arg === '--apply-do-migration') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) throw new Error('--apply-do-migration requires a migration tag');
      result.applyDoMigration = next.trim();
      if (!result.applyDoMigration) throw new Error('--apply-do-migration requires a migration tag');
      i += 1;
    } else if (arg.startsWith('--apply-do-migration=')) {
      const value = arg.slice('--apply-do-migration='.length).trim();
      if (!value) throw new Error('--apply-do-migration requires a migration tag');
      result.applyDoMigration = value;
    } else if (arg === '--json') result.json = true;
    else if (arg.startsWith('-')) throw new Error(`Unknown flag: ${arg}`);
    else if (service) throw new Error(`Unexpected argument: ${arg}`);
    else service = arg;
  }
  result.service = service;
  if (!result.list && !service) throw new Error('Worker service is required');
  if (result.list && service) throw new Error('--list cannot be combined with a service');
  if (result.list && result.secretsFile) throw new Error('--list cannot be combined with --secrets-file');
  if (result.secretsFile && !result.bootstrapNewWorker) throw new Error('--secrets-file requires --bootstrap-new-worker');
  if (result.list && result.bootstrapNewWorker) throw new Error('--list cannot be combined with --bootstrap-new-worker');
  if (result.list && result.applyDoMigration) throw new Error('--list cannot be combined with --apply-do-migration');
  if ((result.allowDirty || result.offline || result.skipTests) && !result.dryRun) throw new Error('--allow-dirty, --offline, and --skip-tests require --dry-run');
  return result;
}

export function assertCloudflareAccount(output, expectedAccountId = CLOUDFLARE_ACCOUNT_ID) {
  const text = outputOf(output).trim();
  assert(text, `Wrangler account verification failed: empty response (expected ${expectedAccountId})`);
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = undefined; }
  if (parsed !== undefined && typeof parsed === 'object' && parsed !== null) {
    const ids = new Set();
    if (typeof parsed.account_id === 'string') ids.add(parsed.account_id);
    if (typeof parsed.id === 'string') ids.add(parsed.id);
    if (typeof parsed.result?.id === 'string') ids.add(parsed.result.id);
    if (Array.isArray(parsed.accounts)) {
      for (const account of parsed.accounts) if (typeof account?.id === 'string') ids.add(account.id);
    }
    if (Array.isArray(parsed)) {
      for (const account of parsed) if (typeof account?.id === 'string') ids.add(account.id);
    }
    assert(ids.has(expectedAccountId), `Wrangler authenticated account does not match pinned account ${expectedAccountId}`);
    return expectedAccountId;
  }
  const matcher = new RegExp(`\\b${expectedAccountId}\\b`, 'iu');
  assert(matcher.test(text), `Wrangler authenticated account does not match pinned account ${expectedAccountId}`);
  return expectedAccountId;
}

export function parseUploadedVersionId(value) {
  const text = outputOf(value).trim();
  try {
    const parsed = JSON.parse(text);
    const candidate = parsed?.id ?? parsed?.version_id ?? parsed?.result?.id ?? parsed?.result?.version_id;
    if (UUID.test(candidate || '')) return candidate;
  } catch { /* Wrangler often emits human-readable output. */ }
  const match = text.match(/(?:(?:Current|Worker) Version ID\s*:\s*|version_id["']?\s*[:=]\s*["']?)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/iu) || text.match(UUID);
  if (match && UUID.test(match[1] || match[0])) return match[1] || match[0];
  throw new Error('Wrangler upload did not return a valid Worker Version ID');
}

function stripJsoncComments(source) {
  return source.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/gu, match => (
    match.startsWith('"') ? match : ''
  ));
}

function parseJsonc(source) {
  return JSON.parse(stripJsoncComments(source).replace(/,\s*([}\]])/gu, '$1'));
}

async function readWorkerConfigMetadata(configPath) {
  const source = await readFile(configPath, 'utf8');
  if (configPath.endsWith('.toml')) {
    // Only the backup Worker uses TOML. Read its top-level name before any tables.
    const name = source.split(/^\s*\[/mu, 1)[0].match(/^\s*name\s*=\s*"([^"]+)"/mu)?.[1];
    return { name, bindings: [], migrations: [], requiredSecrets: [] };
  }
  const config = parseJsonc(source);
  const rawBindings = Array.isArray(config?.durable_objects?.bindings) ? config.durable_objects.bindings : [];
  const bindings = rawBindings
    .filter(entry => entry && typeof entry.name === 'string' && typeof entry.class_name === 'string'
      && (!entry.script_name || entry.script_name === config?.name))
    .map(entry => ({ name: entry.name, class_name: entry.class_name }));
  const rawMigrations = Array.isArray(config?.migrations) ? config.migrations : [];
  const migrations = rawMigrations
    .filter(entry => entry && typeof entry.tag === 'string' && entry.tag.trim())
    .map(entry => ({
      tag: entry.tag.trim(),
      newSqliteClasses: Array.isArray(entry.new_sqlite_classes) ? entry.new_sqlite_classes.filter(c => typeof c === 'string') : [],
      newClasses: Array.isArray(entry.new_classes) ? entry.new_classes.filter(c => typeof c === 'string') : [],
    }));
  const requiredSecrets = config.secrets?.required ?? [];
  assert(Array.isArray(requiredSecrets) && requiredSecrets.every(key => typeof key === 'string' && key.trim()),
    'Invalid secrets.required in Worker config');
  return { name: config.name, bindings, migrations, requiredSecrets };
}

function assertOutsideCheckout(root, file) {
  const relative = path.relative(root, file);
  assert(path.isAbsolute(relative) || relative.startsWith('..' + path.sep),
    '--secrets-file must be outside the repository checkout');
}

async function bootstrapSecretArgs(cwd, secretsFile, requiredSecrets, env = process.env) {
  if (!secretsFile) {
    assert(!requiredSecrets.length, '--bootstrap-new-worker requires --secrets-file for: ' + requiredSecrets.join(', '));
    return [];
  }
  const file = path.resolve(cwd, secretsFile);
  assertOutsideCheckout(cwd, file);
  const resolved = await realpath(file);
  assertOutsideCheckout(await realpath(cwd), resolved);
  const source = (await readFile(resolved, 'utf8')).trim();
  const isJson = source.startsWith('{');
  let values;
  try {
    values = isJson ? JSON.parse(source) : parseDotenv(source);
  } catch {
    throw new Error('Invalid --secrets-file. Expected a JSON object or dotenv assignments.');
  }
  assert(values && typeof values === 'object' && !Array.isArray(values),
    'Invalid --secrets-file. Expected a JSON object or dotenv assignments.');
  if (!isJson) {
    const conflictingEnv = Object.keys(values).filter(key => Object.hasOwn(env, key) && env[key] !== undefined);
    assert(!conflictingEnv.length,
      'Conflicting process environment variables would override dotenv --secrets-file entries ('
      + conflictingEnv.join(', ') + '); unset them or use a JSON --secrets-file');
    const expandable = Object.entries(values)
      .filter(([, value]) => typeof value === 'string' && /(?:^|[^\\])\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/u.test(value))
      .map(([key]) => key);
    assert(!expandable.length,
      'Dotenv --secrets-file entries contain variable expansion syntax that Wrangler rewrites ('
      + expandable.join(', ') + '); use a JSON --secrets-file for literal values');
  }
  const missing = requiredSecrets.filter(key => !Object.hasOwn(values, key)
    || typeof values[key] !== 'string' || !values[key].trim());
  assert(!missing.length, 'Missing or empty --secrets-file entries: ' + missing.join(', '));
  assert(Object.keys(values).length && Object.values(values).every(value => typeof value === 'string'),
    'Expected --secrets-file to contain string values');
  return ['--secrets-file', resolved];
}

function hasDurableObjectBinding(bindings, expected) {
  return Array.isArray(bindings) && bindings.some(
    binding => binding?.type === 'durable_object_namespace'
      && binding?.name === expected.name
      && binding?.class_name === expected.class_name,
  );
}

function getObservedMigrationTag(observed) {
  const candidate = observed?.migrationTag
    ?? observed?.settings?.migration_tag
    ?? observed?.settings?.migrations?.new_tag
    ?? observed?.settings?.migrations?.tag
    ?? null;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null;
}

function resolveDoMigrationSpec(doConfig, requestedTag, service) {
  assert(doConfig.migrations.length > 0, `Worker ${service} config does not declare any Durable Object migrations`);
  assert(doConfig.bindings.length > 0, `Worker ${service} config does not declare any Durable Object bindings`);
  const target = doConfig.migrations.find(entry => entry.tag === requestedTag);
  assert(target, `Durable Object migration tag "${requestedTag}" is not declared in ${service} config`);
  const latest = doConfig.migrations.at(-1);
  assert.equal(latest.tag, requestedTag, `Durable Object migration tag "${requestedTag}" is not the latest migration ("${latest.tag}") in ${service} config`);
  const introducedClasses = [...target.newSqliteClasses, ...target.newClasses];
  assert(introducedClasses.length > 0, `Durable Object migration "${requestedTag}" must declare new_sqlite_classes or new_classes`);
  for (const className of introducedClasses) {
    assert(
      doConfig.bindings.some(binding => binding.class_name === className),
      `Durable Object migration "${requestedTag}" introduces class "${className}" without a matching durable_objects binding in ${service} config`,
    );
  }
  return {
    tag: target.tag,
    bindings: doConfig.bindings,
    newSqliteClasses: target.newSqliteClasses,
    newClasses: target.newClasses,
  };
}

export function assertDurableObjectMigrationReadback(observed, migrationSpec, service) {
  for (const binding of migrationSpec.bindings) {
    assert(
      hasDurableObjectBinding(observed?.bindings, binding),
      `Worker ${service} readback is missing Durable Object binding ${binding.name} (${binding.class_name})`,
    );
    if (Array.isArray(observed?.settings?.bindings)) {
      assert(
        hasDurableObjectBinding(observed.settings.bindings, binding),
        `Worker ${service} settings readback is missing Durable Object binding ${binding.name} (${binding.class_name})`,
      );
    }
  }
  const observedTag = getObservedMigrationTag(observed);
  assert.equal(
    observedTag,
    migrationSpec.tag,
    `Worker ${service} readback migration tag (${observedTag ?? 'none'}) does not match expected migration "${migrationSpec.tag}"`,
  );
  return observedTag;
}

export function buildWorkerRollbackCommand(entry, priorVersionId) {
  assert(UUID.test(priorVersionId || ''), 'Prior Worker version ID is unavailable for rollback');
  return `node scripts/tooling-where.mjs --exec ${entry.wranglerTool} versions deploy ${priorVersionId}@100% --config ${entry.packageDir}/${entry.configFile} --message rollback:${priorVersionId} --yes`;
}

export async function runWorkerSmokeProbe(probe, fetchImpl = fetch) {
  assert(probe?.url && Array.isArray(probe.expectedStatuses), 'Worker smoke probe is incomplete');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    let response;
    try { response = await fetchImpl(probe.url, { method: probe.method || 'GET', headers: probe.headers, redirect: 'error', signal: controller.signal }); }
    catch (error) { throw new Error(`Worker smoke probe request failed: ${error.message}`); }
    if (response.redirected || (response.status >= 300 && response.status < 400)) throw new Error(`Worker smoke probe redirected (${response.status})`);
    if (!probe.expectedStatuses.includes(response.status)) throw new Error(`Worker smoke probe returned HTTP ${response.status}, expected ${probe.expectedStatuses.join(', ')}`);
    const result = { url: probe.url, method: probe.method || 'GET', status: response.status };
    if (Array.isArray(probe.expectedAllowHeaders) && probe.expectedAllowHeaders.length > 0) {
      const rawAllowHeaders = typeof response.headers?.get === 'function'
        ? response.headers.get('access-control-allow-headers') ?? ''
        : '';
      const allowHeaders = new Set(
        rawAllowHeaders
          .split(',')
          .map(header => header.trim().toLowerCase())
          .filter(Boolean),
      );
      const missing = probe.expectedAllowHeaders
        .map(header => String(header).trim().toLowerCase())
        .filter(header => header && !allowHeaders.has(header));
      if (missing.length > 0) {
        throw new Error(`Worker smoke probe missing Access-Control-Allow-Headers: ${missing.join(', ')}`);
      }
      result.allowHeaders = [...allowHeaders].sort();
    }
    return result;
  } finally { clearTimeout(timer); }
}

function unwrapWorkerState(value, service) { return value?.workers?.[service] ?? value?.[service] ?? value; }
function activeState(state, service) { return unwrapWorkerState(state, service); }
function assertPriorState(state, service) {
  const prior = activeState(state, service);
  assert(UUID.test(prior?.versionId || ''), `Prior Worker version ID for ${service} is unavailable`);
  assert.deepEqual(prior.deployment?.versions, [{ version_id: prior.versionId, percentage: 100 }], 'Prior Worker deployment is split or unavailable');
  return prior;
}

export async function waitForWorkerVersionActive(service, versionId, readState, options = {}) {
  const timeout = options.timeout ?? 60000;
  const initialDelay = options.initialDelay ?? 1500;
  const maxDelay = options.maxDelay ?? 10000;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const started = now();
  let delay = initialDelay;
  let lastError;
  while (now() - started <= timeout) {
    try {
      const observed = activeState(await readState({ workers: [service] }), service);
      if (observed?.versionId === versionId
        && isDeepStrictEqual(observed.deployment?.versions, [{ version_id: versionId, percentage: 100 }])
        && (!Object.hasOwn(observed, 'deploymentAfter')
          || isDeepStrictEqual(observed.deploymentAfter?.versions, observed.deployment.versions))
        && Array.isArray(observed.modules) && observed.modules.length > 0
        && observed.modules.every(module => HASH.test(module.sha256 || ''))) {
        if (options.validateObserved) options.validateObserved(observed);
        return observed;
      }
      lastError = new Error(`Worker ${service} is not active at version ${versionId}`);
    } catch (error) { lastError = error; }
    const remaining = timeout - (now() - started);
    if (remaining <= 0) break;
    await sleep(Math.min(delay, remaining));
    delay = Math.min(maxDelay, delay * 2);
  }
  throw new Error(`Timed out waiting for Worker ${service} version ${versionId} to become active${lastError ? `: ${lastError.message}` : ''}`);
}

async function gitIdentity(cwd, deps) {
  const status = outputOf(await run(deps, 'git', ['status', '--porcelain', '--untracked-files=all'], { cwd })).trim();
  const revision = outputOf(await run(deps, 'git', ['rev-parse', 'HEAD'], { cwd })).trim();
  const tree = outputOf(await run(deps, 'git', ['rev-parse', 'HEAD^{tree}'], { cwd })).trim();
  assert(!status, `Git tree is dirty:\n${status}`);
  return { revision, tree };
}

function isSpawnError(error) {
  const code = error?.code ?? error?.cause?.code;
  return code === 'ENOENT' || code === 'EACCES';
}

function plannedCommands(entry, shortSha, directDeploy, secretArgs) {
  const prefix = `node scripts/tooling-where.mjs --exec ${entry.wranglerTool}`;
  const configPath = `${entry.packageDir}/${entry.configFile}`;
  if (directDeploy) {
    const secrets = secretArgs.length ? ' --secrets-file "' + secretArgs[1] + '"' : '';
    return {
      build: `${prefix} deploy --config ${configPath} --dry-run${secrets}`,
      deploy: `${prefix} deploy --config ${configPath} --message release:${shortSha}${secrets}`,
    };
  }
  return { build: `${prefix} deploy --config ${configPath} --dry-run`, upload: `${prefix} versions upload --config ${configPath} --message release:${shortSha}`, deploy: `${prefix} versions deploy <uploadedVersionId>@100% --config ${configPath} --message release:${shortSha} --yes` };
}

export async function deployWorker({ service, dryRun = false, allowDirty = false, offline = false, skipTests = false, allowNonMain = false, bootstrapNewWorker = false, secretsFile, applyDoMigration, cwd = process.cwd(), deps = {} }) {
  const entry = WORKER_REGISTRY[service];
  assert(entry, `Unknown Worker service: ${service}`);
  assert(entry.deployable !== false, `${service} is not deployable: ${entry.reason}`);
  if ((allowDirty || offline || skipTests) && !dryRun) throw new Error('--allow-dirty, --offline, and --skip-tests require --dry-run');
  if (secretsFile && !bootstrapNewWorker) throw new Error('--secrets-file requires --bootstrap-new-worker');
  if (bootstrapNewWorker && offline) throw new Error('--bootstrap-new-worker requires online absence checks');
  const identity = dryRun && allowDirty ? { revision: outputOf(await run(deps, 'git', ['rev-parse', 'HEAD'], { cwd })).trim(), tree: outputOf(await run(deps, 'git', ['rev-parse', 'HEAD^{tree}'], { cwd })).trim() } : await gitIdentity(cwd, deps);
  if (!dryRun && entry.environment === 'production' && !allowNonMain) {
    await assertProtectedMain({
      runGit: args => run(deps, 'git', args, { cwd }).then(outputOf),
      revision: identity.revision,
      label: `Production Worker deploy (${service})`,
    });
  }
  const configPath = path.join(cwd, entry.packageDir, entry.configFile);
  await access(configPath).catch(() => { throw new Error(`Worker config not found: ${path.relative(cwd, configPath)}`); });
  const doConfig = await readWorkerConfigMetadata(configPath);
  if (bootstrapNewWorker) {
    assert.equal(doConfig.name, service, 'Bootstrap absence must be checked for the configured Worker name');
  }
  const migrationSpec = applyDoMigration ? resolveDoMigrationSpec(doConfig, applyDoMigration, service) : null;
  const shortSha = identity.revision.slice(0, 8);
  const directDeploy = bootstrapNewWorker || Boolean(migrationSpec);
  const secretArgs = bootstrapNewWorker ? await bootstrapSecretArgs(cwd, secretsFile, doConfig.requiredSecrets) : [];
  const commands = plannedCommands(entry, shortSha, directDeploy, secretArgs);
  const checkAbsent = () => (deps.checkWorkerAbsent || assertWorkerAbsent)(cwd, service);
  const bootstrap = bootstrapNewWorker ? {
    bootstrapped: true,
    priorVersion: null,
    firstDeployRecovery: 'No prior Worker version exists. Roll forward from a fixed commit via standard npm run deploy:worker -- ' + service
      + ' or take the script offline / delete it only with explicit owner authorization.',
  } : {};
  const packageCwd = path.join(cwd, entry.packageDir);
  const wranglerEnv = { ...process.env, CLOUDFLARE_ACCOUNT_ID, WRANGLER_SEND_METRICS: 'false' };
  const readWorker = () => (deps.readState || readProviderState)(
    cwd,
    migrationSpec ? { workers: [service], workerMigrationMetadata: true } : { workers: [service] },
  );
  if (!skipTests) await run(deps, process.execPath, entry.testArgs, { cwd: packageCwd });
  async function runDeploy(...args) {
    try {
      return await run(deps, process.execPath, [TOOLING, '--exec', entry.wranglerTool, 'deploy',
        '--config', entry.configFile, ...args, ...secretArgs], { cwd: packageCwd, env: wranglerEnv });
    } catch (error) {
      // Child-process errors include raw Wrangler stdout and stderr.
      if (secretArgs.length) throw new Error('Wrangler deploy failed with --secrets-file (output redacted)');
      throw error;
    }
  }
  await runDeploy('--dry-run');
  let prior;
  if (bootstrapNewWorker) {
    await checkAbsent();
  } else if (!(dryRun && offline)) {
    prior = assertPriorState(await readWorker(), service);
    if (migrationSpec) {
      const priorTag = getObservedMigrationTag(prior);
      const alreadyBound = migrationSpec.bindings.every(binding => hasDurableObjectBinding(prior.bindings, binding));
      if (priorTag === migrationSpec.tag && alreadyBound) {
        const alreadyActiveError = new Error(
          `Durable Object migration "${migrationSpec.tag}" is already active on ${service} (current version / rollback floor: ${prior.versionId}); use the standard versions upload/deploy path instead`,
        );
        Object.assign(alreadyActiveError, {
          phase: 'preflight',
          priorVersionId: prior.versionId,
          rollbackFloorVersionId: prior.versionId,
          rollbackCommand: null,
        });
        throw alreadyActiveError;
      }
    } else if (Array.isArray(prior.bindings) && doConfig.bindings.length > 0) {
      const priorDoClasses = new Set(
        prior.bindings
          .filter(binding => binding?.type === 'durable_object_namespace' && typeof binding?.class_name === 'string')
          .map(binding => binding.class_name),
      );
      const missingClassBindings = doConfig.bindings.filter(binding => !priorDoClasses.has(binding.class_name));
      if (missingClassBindings.length > 0) {
        const latestTag = doConfig.migrations.at(-1)?.tag || '<tag>';
        throw new Error(
          `Worker ${service} declares unapplied Durable Object class(es) (${missingClassBindings.map(b => `${b.name}:${b.class_name}`).join(', ')}); run the guarded one-time migration path with --apply-do-migration ${latestTag}`,
        );
      }
    }
  }
  const priorVersionId = bootstrapNewWorker ? null : prior?.versionId;
  // Durable Object migrations cannot be rolled back past the migration boundary.
  const rollbackCommand = migrationSpec ? null : (priorVersionId ? buildWorkerRollbackCommand(entry, priorVersionId) : null);
  if (dryRun) {
    return {
      status: 'DRY_RUN',
      accountId: CLOUDFLARE_ACCOUNT_ID,
      service,
      environment: entry.environment,
      revision: identity.revision,
      tree: identity.tree,
      configPath,
      testsSkipped: skipTests,
      priorVersionId,
      ...bootstrap,
      plannedCommands: commands,
      rollbackCommand,
      ...(migrationSpec ? { rollbackFloorVersionId: null, doMigration: migrationSpec } : {}),
    };
  }
  const whoami = await run(deps, process.execPath, [TOOLING, '--exec', entry.wranglerTool, 'whoami', '--json'], { cwd: packageCwd, env: wranglerEnv });
  assertCloudflareAccount(whoami, CLOUDFLARE_ACCOUNT_ID);
  if (directDeploy) {
    const context = { ...bootstrap, priorVersionId, rollbackCommand: null };
    try {
      if (bootstrapNewWorker) await checkAbsent();
      else {
        const rechecked = assertPriorState(await readWorker(), service);
        assert.equal(rechecked.versionId, priorVersionId, `Worker ${service} active version changed from ${priorVersionId} to ${rechecked.versionId} before Durable Object migration deploy`);
      }
    } catch (error) {
      Object.assign(error, { phase: 'pre-deploy-drift', priorVersionId, rollbackCommand: null });
      throw error;
    }
    let deployedVersionId;
    try {
      const deployed = await runDeploy('--message', `release:${shortSha}`);
      deployedVersionId = parseUploadedVersionId(deployed);
      assert.notEqual(deployedVersionId, priorVersionId, `Worker ${service} Durable Object migration deploy did not advance active version past ${priorVersionId}`);
    } catch (error) {
      Object.assign(error, { phase: 'deploy', ...context });
      throw error;
    }
    let observed;
    try {
      observed = await waitForWorkerVersionActive(service, deployedVersionId, () => readWorker(), {
        sleep: deps.sleep,
        now: deps.now,
        validateObserved(candidate) {
          if (migrationSpec) assertDurableObjectMigrationReadback(candidate, migrationSpec, service);
          if (bootstrapNewWorker) for (const key of doConfig.requiredSecrets) {
            const hasSecret = binding => binding.name === key && binding.type === 'secret_text';
            assert(candidate.bindings?.some(hasSecret) && (!candidate.settings || candidate.settings.bindings?.some(hasSecret)),
              'Worker ' + service + ' readback is missing secret_text binding ' + key);
          }
        },
      });
    } catch (error) {
      Object.assign(error, { phase: 'readback', ...context, deployedVersionId });
      throw error;
    }
    let smokeProbe;
    try { smokeProbe = await runWorkerSmokeProbe(entry.smokeProbe, deps.fetchImpl || fetch); }
    catch (error) {
      Object.assign(error, { phase: 'smoke', ...context, deployedVersionId, ...(migrationSpec ? { rollbackFloorVersionId: deployedVersionId } : {}) });
      throw error;
    }
    return {
      status: 'VERIFIED',
      accountId: CLOUDFLARE_ACCOUNT_ID,
      service,
      environment: entry.environment,
      revision: identity.revision,
      tree: identity.tree,
      ...context,
      deployedVersionId,
      ...(migrationSpec ? {
        rollbackFloorVersionId: deployedVersionId,
        doMigration: { ...migrationSpec, observedMigrationTag: getObservedMigrationTag(observed) },
      } : {}),
      modules: observed.modules,
      smokeProbe,
    };
  }
  let uploadedVersionId;
  try {
    const uploaded = await run(deps, process.execPath, [TOOLING, '--exec', entry.wranglerTool, 'versions', 'upload', '--config', entry.configFile, '--message', `release:${shortSha}`], { cwd: packageCwd, env: wranglerEnv });
    uploadedVersionId = parseUploadedVersionId(uploaded);
  } catch (error) {
    Object.assign(error, { phase: 'upload', priorVersionId });
    throw error;
  }
  try {
    const rechecked = assertPriorState(await readWorker(), service);
    assert.equal(rechecked.versionId, priorVersionId, `Worker ${service} active version changed from ${priorVersionId} to ${rechecked.versionId} before promotion`);
  } catch (error) {
    Object.assign(error, { phase: 'pre-deploy-drift', priorVersionId, uploadedVersionId });
    throw error;
  }
  try {
    await run(deps, process.execPath, [TOOLING, '--exec', entry.wranglerTool, 'versions', 'deploy', `${uploadedVersionId}@100%`, '--config', entry.configFile, '--message', `release:${shortSha}`, '--yes'], { cwd: packageCwd, env: wranglerEnv });
  } catch (error) {
    Object.assign(error, { phase: 'deploy', priorVersionId, uploadedVersionId, ...(isSpawnError(error) ? {} : { rollbackCommand }) });
    throw error;
  }
  let observed;
  try {
    observed = await waitForWorkerVersionActive(service, uploadedVersionId, () => readWorker(), { sleep: deps.sleep, now: deps.now });
  } catch (error) {
    Object.assign(error, { phase: 'readback', priorVersionId, uploadedVersionId, rollbackCommand });
    throw error;
  }
  let smokeProbe;
  try { smokeProbe = await runWorkerSmokeProbe(entry.smokeProbe, deps.fetchImpl || fetch); }
  catch (error) { Object.assign(error, { phase: 'smoke', priorVersionId, uploadedVersionId, rollbackCommand }); throw error; }
  return { status: 'VERIFIED', accountId: CLOUDFLARE_ACCOUNT_ID, service, environment: entry.environment, revision: identity.revision, tree: identity.tree, priorVersionId, deployedVersionId: uploadedVersionId, modules: observed.modules, smokeProbe, rollbackCommand };
}

export function formatDeployWorkerError(error, { json = false } = {}) {
  const message = error?.message || String(error);
  if (json) {
    return JSON.stringify({
      status: 'FAILED',
      error: message,
      ...(error?.phase ? { phase: error.phase } : {}),
      ...(error?.bootstrapped ? { bootstrapped: true, priorVersion: null, priorVersionId: null, firstDeployRecovery: error.firstDeployRecovery } : {}),
      ...(error?.priorVersionId ? { priorVersionId: error.priorVersionId } : {}),
      ...(error?.uploadedVersionId ? { uploadedVersionId: error.uploadedVersionId } : {}),
      ...(error?.deployedVersionId ? { deployedVersionId: error.deployedVersionId } : {}),
      ...(error?.rollbackFloorVersionId ? { rollbackFloorVersionId: error.rollbackFloorVersionId } : {}),
      ...(error && Object.hasOwn(error, 'rollbackCommand') ? { rollbackCommand: error.rollbackCommand } : {}),
    }, null, 2);
  }
  const lines = [message];
  if (error?.phase) lines.push(`phase: ${error.phase}`);
  if (error?.deployedVersionId) lines.push(`deployedVersionId: ${error.deployedVersionId}`);
  if (error?.rollbackFloorVersionId) lines.push(`rollbackFloorVersionId: ${error.rollbackFloorVersionId}`);
  if (error?.bootstrapped) lines.push('priorVersionId: null (new worker bootstrap)', 'recovery: ' + error.firstDeployRecovery);
  if (error?.rollbackCommand) lines.push(`rollback: ${error.rollbackCommand}`);
  return lines.join('\n');
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const wantsJson = rawArgs.includes('--json');
  try {
    const args = parseDeployWorkerArgs(rawArgs);
    const result = args.list ? Object.fromEntries(Object.entries(WORKER_REGISTRY).map(([name, entry]) => [name, entry.deployable === false ? { ...entry } : { environment: entry.environment, deployable: true }])) : await deployWorker(args);
    if (args.list && !args.json) console.log(Object.keys(WORKER_REGISTRY).join('\n'));
    else if (args.json || args.list) console.log(JSON.stringify(result, null, 2));
    else {
      const lines = [`status: ${result.status}`, `service: ${result.service}`, `environment: ${result.environment}`, `priorVersionId: ${result.bootstrapped ? 'null (new worker bootstrap)' : result.priorVersionId ?? 'unavailable'}`];
      lines.push(result.status === 'DRY_RUN' ? `planned: ${result.plannedCommands.deploy}` : `deployedVersionId: ${result.deployedVersionId}`);
      if (result.rollbackFloorVersionId) lines.push(`rollbackFloorVersionId: ${result.rollbackFloorVersionId}`);
      if (result.firstDeployRecovery) lines.push('recovery: ' + result.firstDeployRecovery);
      if (result.rollbackCommand) lines.push(`rollback: ${result.rollbackCommand}`);
      console.log(lines.join('\n'));
    }
  } catch (error) {
    console.error(formatDeployWorkerError(error, { json: wantsJson }));
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();

