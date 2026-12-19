import crypto from 'node:crypto';
import { access, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { HOSTING_WRANGLER_CONFIG, isObserved, observeHosting, observeHostingProvider, parseJsonc, validateCloudflareWebConfig } from './release-evidence.mjs';
import { hasHostingDependencyProbes, observeHostingDependencies, isHostingDependenciesObserved, selectHostingDependencyScope } from './release-hosting-dependencies.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '..');
export const STATUS = Object.freeze({ PASS: 'PASS', NOT_APPLICABLE: 'NOT_APPLICABLE', REVIEW_REQUIRED: 'REVIEW_REQUIRED', UNVERIFIED: 'UNVERIFIED', BLOCKED: 'BLOCKED' });
const rank = { PASS: 0, NOT_APPLICABLE: 0, REVIEW_REQUIRED: 1, UNVERIFIED: 2, BLOCKED: 3 };
const baselineMaxAgeMs = 7 * 24 * 60 * 60 * 1000;
// Compiled by the Homework Worker; CI checks the real source map against this path map.
export const sharedHomeworkInputs = Object.freeze([
  'functions/src/readingV2SubmitCore.ts',
  'shared/reading-v2/firestoreValueDecoder.ts',
  'shared/reading-v2/readingV2LoaderCore.ts',
  'src/config/readingV2FeatureFlags.ts',
  'src/config/scoring.config.ts',
  'src/services/book-source-delivery/sourceCapacity.service.ts',
  'src/services/book-source-delivery/sourceDisplayFilename.service.ts',
  'src/services/book-source-delivery/sourceRecovery.adapter.ts',
  'src/services/book-source-delivery/sourceUpload.rtdbRepository.ts',
  'src/services/book-source-delivery/sourceVersion.service.ts',
  'src/services/reading-v2/readingV2AnswerScoring.ts',
  'src/services/reading-v2/readingV2AnswerVariants.ts',
  'src/services/reading-v2/readingV2ContractGuards.service.ts',
  'src/services/reading-v2/readingV2FirebaseDocument.service.ts',
  'src/services/reading-v2/readingV2InstructionTemplates.service.ts',
  'src/services/reading-v2/readingV2JudgementAnswers.service.ts',
  'src/services/reading-v2/readingV2TextNormalization.ts',
  'src/services/reading-v2/readingV2WordLimitRepair.ts',
  'src/types/bookSource.types.ts',
  'src/types/readingV2.types.ts',
  'src/types/readingV2Taxonomy.ts',
]);
const rules = [
  ['hosting', p => /^(?:src|shared|public|index\.html|vite\.config|postcss\.config\.cjs|tailwind\.config\.js|tsconfig[^/]*\.json|firebase\.json|firebase\.kahut1-redirect\.json|\.firebaserc|cloudflare\/(?:wrangler\.web\.jsonc|web-static-fallback-worker\.js)|scripts\/deploy-live\.mjs|package(?:\.json|-lock\.json)|cloudflare\/src\/ai-gateway\/tasks\/)/.test(p)],
  ['firebase-rules', p => /^(database\.rules\.json|firestore\.rules|firestore\.indexes\.json|functions\/|scripts\/(?:import-live-firebase|local-firebase)\.mjs)/.test(p)],
  ['worker', p => /^(?:cloudflare\/(?!(?:wrangler\.web\.jsonc|web-static-fallback-worker\.js)$)|shared\/(?!.*\.(?:test|spec)\.[cm]?[jt]sx?$)|scripts\/local-book-source-worker\.mjs)/.test(p)],
  ['backup-worker', p => /^r2-backup-worker\//u.test(p) || sharedHomeworkInputs.includes(p)],
  ['migrations', p => !/^documentation\//u.test(p) && /(^|\/)(migrations?\/|[^/]*(?:migrate|backfill|reconciliation)[^/]*\.(?:mjs|ts|js)$)/iu.test(p)],
  // The local launcher generates a disposable Worker config; its filename does
  // not mean that a production B2 bucket or prefix changed.
  ['backblaze', p => p !== 'scripts/local-book-source-worker.mjs' && /(backblaze|book-source|wrangler\.book-source|B2)/i.test(p)],
  ['tooling', p => /^(\.github\/workflows\/|package(?:\.json|-lock\.json)|scripts\/(?:tooling|harness|dev-env|branch-doctor|release-|hotfix-|deploy-live|local-dev|integration-check))/.test(p)],
];
const git = (args, cwd) => { const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }); if (result.error || result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.error?.message || result.stderr?.trim() || result.status}`); return result.stdout; };
const names = output => [...new Set(output.split(/\r?\n/u).map(value => value.trim()).filter(Boolean))].sort();
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
export const compatibilityReviewDigest = review => sha256(JSON.stringify(review));
export const parseCompatibilityReviewBinding = value => {
  const binding = typeof value === 'string' ? JSON.parse(value) : value;
  if (!binding || Object.getPrototypeOf(binding) !== Object.prototype
    || Object.keys(binding).some(key => !['review', 'sha256'].includes(key))
    || !binding.review || Object.getPrototypeOf(binding.review) !== Object.prototype
    || !/^[a-f0-9]{64}$/u.test(binding.sha256 || '')
    || compatibilityReviewDigest(binding.review) !== binding.sha256) throw new Error('Compatibility review binding is missing, altered, or lacks its inline digest.');
  return binding;
};
const jsonc = source => JSON.parse(source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:])\/\/.*$/gmu, '$1').replace(/,\s*([}\]])/gu, '$1'));

export const classifyPaths = files => { const services = new Set(); for (const file of files) for (const [service, matches] of rules) if (matches(file)) services.add(service); return [...services].sort(); };

const gatewayCallerTaskPatterns = Object.freeze([
  [/reading-v2|readingV2AutoImport/u, ['reading.passages', 'reading.questions']],
  [/test-creation\/(?:thcs|thcs-)|thcsDocumentParser|thcs-retry-manager/u, ['thcs.repair', 'thcs.compromise', 'thcs.answerInference']],
  [/answer-key|AnswerKey|MissingAnswerKey|MassAnswerImport/u, ['answerKey.parse', 'answerKey.infer', 'answerKey.suggestAlternatives']],
  [/thcsWritingGrading/u, ['thcs.writing.grade']],
  [/writingSuggestion/u, ['writing.suggestions']],
  [/formativeFeedback/u, ['feedback.formative']],
  [/progressiveFeedback/u, ['feedback.progressive']],
  [/ai-status|useAIStatus|AIMaintenanceBanner/u, ['ai.status']],
]);

const directProviderImportPattern = /(?:from\s+['"][^'"]*(?:browser-provider-clients|gemini\.provider|groq\.provider|key-cooldown|gemini-key-rotation|writingSuggestionKeyLease)[^'"]*['"]|import\s*\(\s*['"][^'"]*(?:browser-provider-clients|gemini\.provider|groq\.provider|key-cooldown|gemini-key-rotation|writingSuggestionKeyLease)[^'"]*['"]|generativelanguage\.googleapis\.com|api\.groq\.com|@google\/generative-ai|@cloudflare\/ai)/u;

export function gatewayTaskRequirements(files) {
  const required = new Set();
  for (const file of files) {
    for (const [pattern, taskIds] of gatewayCallerTaskPatterns) {
      if (pattern.test(file)) taskIds.forEach(taskId => required.add(taskId));
    }
  }
  return [...required].sort();
}

export async function directProviderImportFiles(cwd, files) {
  const results = await Promise.all(files
    .filter(file => /^(?:src|cloudflare\/src)\//u.test(file)
      && !file.startsWith('cloudflare/src/ai-gateway/')
      && !/\.(?:test|spec)\.[jt]sx?$/u.test(file))
    .map(async file => {
      try {
        const source = await readFile(path.join(cwd, file), 'utf8');
        return directProviderImportPattern.test(source) ? file : null;
      } catch {
        return null;
      }
    }));
  return results.filter(Boolean).sort();
}

export async function gatewayTaskFindings(cwd, files) {
  const required = gatewayTaskRequirements(files);
  const directProviderFiles = await directProviderImportFiles(cwd, files);
  if (directProviderFiles.length) {
    return [{ status: STATUS.BLOCKED, message: 'Migrated Hosting callers still contain direct provider imports: ' + directProviderFiles.join(', ') + '.' }];
  }
  if (!required.length) return [];
  try {
    const registrySource = await readFile(path.join(cwd, 'cloudflare/src/ai-gateway/tasks/index.ts'), 'utf8');
    const taskModules = [...registrySource.matchAll(/from ['"]\.\/([^'"]+)['"]/gu)].map(match => match[1]);
    const moduleText = await Promise.all(taskModules.map(async module => {
      try { return await readFile(path.join(cwd, 'cloudflare/src/ai-gateway/tasks', module), 'utf8'); } catch { return ''; }
    }));
    const routesSource = await readFile(path.join(cwd, 'cloudflare/src/ai-gateway/routes.js'), 'utf8').catch(() => '');
    const routeTaskIds = [...routesSource.matchAll(/\bbody\.taskId\s*===\s*['"]([^'"]+)['"]/gu)].map(match => match[1]);
    const available = new Set([
      ...moduleText.flatMap(source => [...source.matchAll(/id:\s*['"]([^'"]+)['"]/gu)].map(match => match[1])),
      ...routeTaskIds,
    ]);
    const missing = required.filter(taskId => !available.has(taskId));
    return missing.length
      ? [{ status: STATUS.BLOCKED, message: 'Hosting callers require gateway task IDs missing from the candidate registry: ' + missing.join(', ') + '.' }]
      : [{ status: STATUS.PASS, message: 'Hosting callers are bound to registered gateway tasks: ' + required.join(', ') + '.' }];
  } catch (error) {
    return [{ status: STATUS.UNVERIFIED, message: 'Gateway task registry unavailable for Hosting caller verification: ' + error.message }];
  }
}

const localBackendFiles = new Set([
  'scripts/local-firebase.mjs',
  'scripts/import-live-firebase.mjs',
  'scripts/local-book-source-worker.mjs',
  'cloudflare/vitest.config.mjs',
  'cloudflare/vitest.security.config.mjs',
  'cloudflare/wrangler.qualification.jsonc',
  'cloudflare/wrangler.notifications-spare.jsonc',
  'cloudflare/wrangler.student-agenda-spare.jsonc',
  'cloudflare/wrangler.teacher-schedule-spare.jsonc',
]);

export function hostingImpactPaths(cwd, source) {
  const tooling = new Set(localBackendFiles);
  const ignored = file => tooling.has(file)
    || /^cloudflare\/(?:__tests__|test|scripts)\//u.test(file)
    || /^r2-backup-worker\/(?:__tests__|test)\//u.test(file)
    || /^cloudflare\/vitest\.[^/]+\.mjs$/u.test(file)
    || /^cloudflare\/wrangler\.(?:remote-dev|canary|ticket[^/]+)\.jsonc$/u.test(file);
  if (source.dirty) return source.files.filter(file => !ignored(file));
  const readAt = (revision, file) => JSON.parse(git(['show', `${revision}:${file}`], cwd));
  for (const project of ['cloudflare', 'r2-backup-worker']) {
    const manifest = `${project}/package.json`;
    const lockfile = `${project}/package-lock.json`;
    if (!source.files.some(file => file === manifest || file === lockfile)) continue;
    try {
      const manifestRuntime = revision => {
        const { devDependencies, ...production } = readAt(revision, manifest);
        return production;
      };
      const lockRuntime = revision => {
        const { packages, lockfileVersion } = readAt(revision, lockfile);
        const { devDependencies, ...root } = packages[''];
        const installed = Object.entries(packages).filter(([file, metadata]) => file && metadata.dev !== true);
        return { lockfileVersion, root, installed: Object.fromEntries(installed) };
      };
      if (isDeepStrictEqual(manifestRuntime(source.baseRevision), manifestRuntime(source.revision))
          && isDeepStrictEqual(lockRuntime(source.baseRevision), lockRuntime(source.revision))) {
        tooling.add(manifest);
        tooling.add(lockfile);
      }
    } catch {
      // Unreadable production dependencies still require native readback.
    }
  }
  return source.files.filter(file => !ignored(file));
}

// Technical binding only; the operator must separately establish authorized review.
export function compatibilityReviewBindingsMatch(review, source, observation, hostingDependencies) {
  return review.schemaVersion === 1 && review.decision === 'verified'
    && typeof review.reviewer === 'string' && Boolean(review.reviewer.trim())
    && typeof review.reviewedAt === 'string' && Number.isFinite(Date.parse(review.reviewedAt))
    && Date.parse(review.reviewedAt) <= Date.now() && Date.now() - Date.parse(review.reviewedAt) <= baselineMaxAgeMs
    && review.sourceRevision === source.revision && review.baseRevision === source.baseRevision
    && (!observation || review.observedFingerprint === observation.fingerprint)
    && (!hostingDependencies || review.dependenciesFingerprint === hostingDependencies.fingerprint)
    && Array.isArray(review.scope) && review.scope.length > 0;
}

export async function collectSourceState(cwd = repoRoot, base) {
  if (!base) throw new Error('An explicit reviewed --base revision is required; HEAD^ is not a production baseline.');
  const baseRevision = git(['rev-parse', '--verify', `${base}^{commit}`], cwd).trim();
  const revision = git(['rev-parse', 'HEAD'], cwd).trim();
  const branch = git(['branch', '--show-current'], cwd).trim() || 'detached';
  const tree = git(['rev-parse', 'HEAD^{tree}'], cwd).trim();
  const statusOutput = git(['status', '--porcelain=v1', '--untracked-files=all'], cwd);
  const dirtyFiles = statusOutput.split(/\r?\n/u).filter(Boolean).map(line => line.slice(3).replace(/^"|"$/gu, ''));
  const changed = new Set(names(git(['diff-tree', '--no-commit-id', '--name-only', '-r', baseRevision, revision], cwd)));
  for (const file of dirtyFiles) changed.add(file);
  const dirty = Boolean(statusOutput.trim());
  // A clean Git tree binds every committed file independently of checkout line endings.
  const fileState = dirty ? await Promise.all([...changed].sort().map(async file => { try { return `${file}\0${sha256(await readFile(path.join(cwd, file)))}`; } catch { return `${file}\0missing`; } })) : [];
  const fingerprint = sha256(`${baseRevision}\n${revision}\n${tree}\n${statusOutput}\n${fileState.join('\n')}`);
  return { revision, baseRevision, branch, tree, dirty, files: [...changed].sort(), fingerprint };
}

const workerFindings = async (cwd, files) => {
  const touchesBookWorker = files.some(file => /^cloudflare\/(?:worker\.(?:js|ts)$|wrangler\.book-source[^/]*\.jsonc$|src\/(?:book-source-worker\/|upload-worker\/(?:book-|notifications\/)))/u.test(file));
  if (!touchesBookWorker) return [{
    status: STATUS.UNVERIFIED,
    message: 'Changed Worker source needs its own deployed version, bindings and endpoint compatibility evidence; unrelated Book rollout configuration is outside this change.',
  }];
  let config;
  try { config = jsonc(await readFile(path.join(cwd, 'cloudflare', 'wrangler.book-source.jsonc'), 'utf8')); }
  catch (error) { return [{ status: STATUS.UNVERIFIED, message: `Worker configuration unavailable: ${error.message}` }]; }
  const vars = config.vars || {}, findings = [], rolloutRaw = vars.BOOK_ROLLOUT_CONFIG_JSON;
  if (!rolloutRaw) findings.push({ status: STATUS.UNVERIFIED, message: 'Worker rollout configuration is not present.' });
  else try {
    const rollout = JSON.parse(rolloutRaw);
    if (rollout.expiresAt && Date.parse(rollout.expiresAt) <= Date.now()) findings.push({ status: STATUS.BLOCKED, message: `Worker rollout expired at ${rollout.expiresAt}.` });
    if (rollout.environment && rollout.environment !== 'production') findings.push({ status: STATUS.REVIEW_REQUIRED, message: `Worker rollout environment is ${rollout.environment}.` });
  } catch { findings.push({ status: STATUS.BLOCKED, message: 'Worker rollout configuration is not valid JSON.' }); }
  const origin = String(vars.BOOK_SOURCE_CONTROL_ALLOWED_ORIGIN || '');
  if (/localhost|127(?:\.\d{1,3}){3}/iu.test(origin)) findings.push({ status: STATUS.BLOCKED, message: `Worker allowed origin is local: ${origin}.` });
  findings.push((config.secrets?.required || []).length ? { status: STATUS.UNVERIFIED, message: 'Worker secret values are remote-only; names are declared but not read.' } : { status: STATUS.REVIEW_REQUIRED, message: 'Worker declares no required secrets.' });
  const prefix = String(vars.BOOK_SOURCE_B2_OBJECT_KEY_PREFIX || '');
  if (/preview|local/iu.test(prefix)) findings.push({ status: STATUS.REVIEW_REQUIRED, message: `Backblaze object prefix looks non-production: ${prefix}.` });
  return findings;
};

const hostingAndFirebaseFindings = async (cwd, services) => {
  const findings = [];
  if (services.includes('hosting')) {
    try {
      const webConfig = parseJsonc(await readFile(path.join(cwd, HOSTING_WRANGLER_CONFIG), 'utf8'));
      try {
        validateCloudflareWebConfig(webConfig);
        findings.push({ status: STATUS.PASS, message: 'Cloudflare static-assets Hosting target luyentap-web-prod publishes ../dist on hocthem.net.' });
      } catch (error) {
        findings.push({ status: STATUS.BLOCKED, message: error.message });
      }
    } catch (error) {
      findings.push({ status: STATUS.UNVERIFIED, message: `Cloudflare Hosting configuration unavailable: ${error.message}` });
    }
  }
  try {
    const rc = JSON.parse(await readFile(path.join(cwd, '.firebaserc'), 'utf8'));
    findings.push(rc.projects?.default === 'temp-a1437' ? { status: STATUS.PASS, message: 'Firebase default project is temp-a1437.' } : { status: STATUS.BLOCKED, message: 'Firebase default project is not temp-a1437.' });
  } catch (error) { findings.push({ status: STATUS.UNVERIFIED, message: `.firebaserc unavailable: ${error.message}` }); }
  return findings;
};

const validateBaseline = (baseline, services, sourceFiles) => {
  const findings = [{ status: STATUS.UNVERIFIED, message: 'Baseline JSON is caller-supplied assertion only; no independent provider readback was performed, so it cannot establish production readiness.' }];
  const provenanceValid = baseline?.provenance?.kind === 'read-only-provider' && baseline.provenance.provider && baseline.provenance.evidenceHash;
  const shapeValid = baseline && baseline.schemaVersion === 1 && baseline.evidenceVersion === 1 && baseline.verified === true && typeof baseline.observedAt === 'string' && !Number.isNaN(Date.parse(baseline.observedAt)) && Date.now() - Date.parse(baseline.observedAt) <= baselineMaxAgeMs && typeof baseline.services === 'object';
  if (!provenanceValid) findings.push({ status: STATUS.UNVERIFIED, message: 'Baseline provenance is not an independently collected read-only provider observation.' });
  if (!shapeValid) findings.push({ status: STATUS.UNVERIFIED, message: 'Baseline must be verified schema/evidence version 1 with a fresh observedAt and per-service records.' });
  if (!shapeValid) {
    for (const hotfix of baseline?.hotfixes || []) findings.push({ status: STATUS.REVIEW_REQUIRED, message: `Hotfix ${hotfix.id || 'without an id'} requires Git/content evidence; filename overlap is not proof of reconciliation.` });
    return findings;
  }
  const required = services.filter(service => ['hosting', 'worker', 'backblaze', 'firebase-rules'].includes(service));
  const missing = required.filter(service => !baseline.services[service]?.identity || !baseline.services[service]?.evidenceRef || !baseline.services[service]?.fingerprint);
  findings.push(missing.length ? { status: STATUS.UNVERIFIED, message: `Baseline lacks identity, fingerprint, or evidence references for: ${missing.join(', ')}.` } : { status: STATUS.PASS, message: 'Per-service baseline identities, fingerprints, and evidence references are present.' });
  if (services.includes('hosting')) {
    const dependencies = baseline.dependencies || {};
    if (dependencies.worker?.compatibility !== 'verified' || dependencies.firebaseRules?.compatibility !== 'verified') findings.push({ status: STATUS.UNVERIFIED, message: 'Hosting requires verified Worker and Firebase-rules compatibility evidence.' });
  }
  return findings;
};

export async function assess({ cwd = repoRoot, mode = 'release', target = 'all', base, baselinePath, productionEnvFingerprint, productionEnvFile, observe = false, observeProvider = false, hostingObservation, hostingDependenciesObservation, compatibilityReviewPath, inlineCompatibilityReview, hostingOrigin } = {}) {
  if (!['all', 'hosting'].includes(target)) throw new Error('Release target must be all or hosting.');
  if (hostingDependenciesObservation && target !== 'hosting') throw new Error('Hosting dependency observation requires the Hosting target.');
  if (target === 'hosting' && (baselinePath || observeProvider || hostingOrigin || mode === 'acceptance')) {
    throw new Error('Hosting dependency qualification requires a native production Hosting observation without caller baselines.');
  }
  if (observe && observeProvider) throw new Error('Choose either manifest or Firebase Hosting provider observation, not both.');
  if (hostingOrigin && mode !== 'acceptance') throw new Error('Hosting origin override is restricted to acceptance mode.');
  if (!['release', 'hotfix', 'acceptance'].includes(mode)) throw new Error(`Unsupported mode ${mode}.`);
  const source = await collectSourceState(cwd, base), findings = [];
  findings.push(source.dirty ? { status: STATUS.BLOCKED, message: 'Candidate worktree is dirty; isolate and review exact changes before release.' } : { status: STATUS.PASS, message: 'Candidate worktree is clean.' });
  const impactPaths = target === 'hosting' ? hostingImpactPaths(cwd, source) : source.files;
  const dependencyScope = target === 'hosting' ? selectHostingDependencyScope(impactPaths) : null;
  const services = classifyPaths(impactPaths);
  if (target === 'hosting') findings.push(...await gatewayTaskFindings(cwd, impactPaths));
  if (impactPaths.length !== source.files.length) findings.push({
    status: STATUS.PASS,
    message: 'Local Firebase and qualification tooling changes fall outside production backend publication. Changed Worker manifests and lockfiles were compared for production dependency changes.',
  });
  if (services.includes('migrations')) findings.push(target === 'hosting'
    ? { status: STATUS.PASS, message: 'Migration/reconciliation scripts fall outside Hosting publication and are executed separately through their operator workflow.' }
    : { status: STATUS.REVIEW_REQUIRED, message: 'Review additive migration prerequisites, deployment order and recovery; emulator state is never promoted.' });
  if (services.includes('backup-worker') && target !== 'hosting') findings.push({ status: STATUS.UNVERIFIED, message: 'Backup Worker active version, R2 bindings, schedules and retention need separate provider readback.' });
  if (services.includes('backblaze')) findings.push(target === 'hosting'
    ? { status: STATUS.PASS, message: 'Backblaze/Book-source storage paths fall outside Hosting publication; verify B2 bucket/prefix ownership through the dedicated storage route when modifying B2 configuration.' }
    : { status: STATUS.UNVERIFIED, message: 'Verify B2 bucket/prefix ownership and credential capabilities; local and production mutable prefixes must not overlap.' });
  findings.push(services.length ? { status: STATUS.PASS, message: `Affected services: ${services.join(', ')}.` } : { status: STATUS.REVIEW_REQUIRED, message: 'No changed service paths were identified.' });
  if (services.includes('worker') && target !== 'hosting') findings.push(...await workerFindings(cwd, source.files));
  if (services.includes('hosting') || services.includes('firebase-rules')) findings.push(...await hostingAndFirebaseFindings(cwd, services));
  if (services.includes('firebase-rules') && target !== 'hosting') findings.push({ status: STATUS.UNVERIFIED, message: 'Firebase rules, indexes and Functions changes require their own native provider qualification; Hosting observation cannot verify those service scopes.' });
  if (target === 'hosting' && impactPaths.includes('database.rules.json')) findings.push({ status: STATUS.PASS, message: 'RTDB rules changes (database.rules.json) are qualified and deployed separately via npm run deploy:rules; Hosting preflight does not read /.settings/rules.json.' });
  if (services.includes('hosting') && services.includes('worker') && target !== 'hosting') findings.push({ status: STATUS.REVIEW_REQUIRED, message: 'Frontend and Worker changed together; verify endpoint and payload compatibility.' });
  if (services.includes('hosting') && services.includes('firebase-rules') && target !== 'hosting') findings.push({ status: STATUS.REVIEW_REQUIRED, message: 'Frontend and Firebase rules changed together; verify authorization and migration order.' });
  let baseline = null, baselineFingerprint = null;
  if (baselinePath) try { const raw = await readFile(path.resolve(cwd, baselinePath), 'utf8'); baseline = JSON.parse(raw); baselineFingerprint = sha256(raw); findings.push(...validateBaseline(baseline, services, source.files)); } catch (error) { findings.push({ status: STATUS.UNVERIFIED, message: `Baseline evidence unavailable: ${error.message}` }); }
  else if (!hostingObservation && !observe) findings.push({ status: STATUS.UNVERIFIED, message: 'No deployed baseline evidence supplied; Git branches are not production truth.' });
  let observation = hostingObservation;
  if (observe || observeProvider) try { observation = observeProvider ? await observeHostingProvider({ cwd }) : await observeHosting({ originOverride: hostingOrigin, expectedEnvironment: mode === 'acceptance' ? 'acceptance' : 'production' }); } catch (error) { findings.push({ status: STATUS.UNVERIFIED, message: `${mode === 'acceptance' ? 'Acceptance' : 'Production'} readback: ${error.message}` }); }
  if (observation) {
    if (!isObserved(observation)) findings.push({ status: STATUS.BLOCKED, message: 'Untrusted observation object rejected.' });
    else {
      findings.push({ status: STATUS.PASS, message: observation.sourceKnown === false ? `Cloudflare Hosting live release ${observation.provider.version} independently read back; source provenance is unavailable.` : 'Production Hosting source manifest and deployed file hashes independently read back.' });
      if (observation.sourceKnown === false) findings.push({ status: STATUS.UNVERIFIED, message: 'Cloudflare Hosting provider metadata does not identify the deployed Git revision or content tree.' });
      else if (observation.revision !== source.baseRevision) findings.push({ status: STATUS.BLOCKED, message: 'Reviewed base does not match observed production Hosting revision.' });
      else if (observation.tree !== git(['rev-parse', `${source.baseRevision}^{tree}`], cwd).trim()) findings.push({ status: STATUS.BLOCKED, message: 'Reviewed base tree does not match observed production Hosting tree.' });
      if (baseline?.observed?.fingerprint && baseline.observed.fingerprint !== observation.fingerprint) findings.push({ status: STATUS.BLOCKED, message: 'Production Hosting changed since the reviewed observation.' });
    }
  }
  let hostingDependencies = null;
  if (target === 'hosting' && hasHostingDependencyProbes(dependencyScope)) try {
    if (!isObserved(observation)) throw new Error('A verified production Hosting observation is required.');
    const dependencies = hostingDependenciesObservation || await observeHostingDependencies({ cwd, source,
      hostingObservation: observation, envFingerprint: productionEnvFingerprint, productionEnvFile });
    if (!isHostingDependenciesObserved(dependencies) || dependencies.source.fingerprint !== source.fingerprint
      || dependencies.envFingerprint !== productionEnvFingerprint || dependencies.hostingFingerprint !== observation.fingerprint) {
      throw new Error('Untrusted or stale Hosting dependency observation.');
    }
    hostingDependencies = dependencies;
    findings.push({ status: STATUS.PASS, message: 'Active backend dependencies independently observed for Hosting compatibility review; candidate backend deployment readiness is not granted.' });
  } catch (error) { findings.push({ status: STATUS.UNVERIFIED, message: `Hosting dependencies: ${error.message}` }); }
  if (hostingDependenciesObservation && !hostingDependencies) findings.push({ status: STATUS.BLOCKED, message: 'Caller-supplied Hosting dependency observation was not independently trusted.' });
  const applicationFrontendChange = source.files.some(file => /^(src\/|vite\.config|index\.html|cloudflare\/src\/ai-gateway\/tasks\/)/u.test(file));
  let compatibilityReview = null;
  // target === 'hosting' runs on protected main, where backend changes are verified by scoped
  // observeHostingDependencies() and live hotfixes by hotfixComparison without a separate review-card file.
  if (target === 'hosting' && applicationFrontendChange && !compatibilityReviewPath && !inlineCompatibilityReview) {
    findings.push({ status: STATUS.PASS, message: 'Hosting publication target uses protected-main review, scoped dependency probes, and hotfix preservation without a separate review-card file.' });
  }
  if ((target !== 'hosting' && applicationFrontendChange) || compatibilityReviewPath || inlineCompatibilityReview) {
    if (!compatibilityReviewPath && !inlineCompatibilityReview) findings.push({ status: STATUS.REVIEW_REQUIRED, message: 'Explicit compatibility review is required for frontend dependence on deployed Worker endpoints, gates, payloads and Firebase permissions.' });
    else try {
      const raw = inlineCompatibilityReview ? JSON.stringify(inlineCompatibilityReview) : await readFile(path.resolve(cwd, compatibilityReviewPath), 'utf8');
      const review = inlineCompatibilityReview || JSON.parse(raw);
      const valid = compatibilityReviewBindingsMatch(review, source, observation, hostingDependencies);
      if (!valid) findings.push({ status: STATUS.REVIEW_REQUIRED, message: 'Compatibility review is stale, incomplete, or bound to different source/baseline evidence.' });
      else {
        if (review.hotfixReconciliations !== undefined && !Array.isArray(review.hotfixReconciliations)) throw new Error('Hotfix reconciliations must be an array.');
        compatibilityReview = { sha256: sha256(raw), reviewer: review.reviewer, reviewedAt: review.reviewedAt, scope: review.scope, hotfixReconciliations: review.hotfixReconciliations || [], ...(hostingDependencies ? { dependenciesFingerprint: review.dependenciesFingerprint } : {}) };
        findings.push({ status: STATUS.PASS, message: `Compatibility review recorded by ${review.reviewer}.` });
      }
    } catch (error) { findings.push({ status: STATUS.REVIEW_REQUIRED, message: `Compatibility review unavailable: ${error.message}` }); }
  }
  const decoupledRtdbOnly = target === 'hosting' && impactPaths.includes('database.rules.json')
    && !impactPaths.some(file => /^(?:firestore\.(?:rules|indexes\.json)|functions\/)/u.test(file));
  const hostingScopedServices = target === 'hosting'
    ? new Set(['hosting', 'tooling', 'migrations', 'backblaze', ...(decoupledRtdbOnly ? ['firebase-rules'] : [])])
    : new Set(['hosting', 'tooling']);
  const observedHostingBaseline = isObserved(observation) && observation.revision === source.baseRevision
    && (services.every(service => hostingScopedServices.has(service)) || hostingDependencies);
  if (!baselinePath && observedHostingBaseline) findings.push({ status: STATUS.PASS, message: hostingDependencies ? 'Observed Hosting and native dependency evidence bind this Hosting publication scope; backend source remains excluded.' : 'Observed Hosting manifest is the verified baseline for this Hosting-only candidate.' });
  else if (!baselinePath && !observation) findings.push({ status: STATUS.UNVERIFIED, message: 'A baseline file or independent provider observation is required.' });
  if (mode === 'hotfix' && (!isObserved(observation) || observation.revision !== source.baseRevision)) findings.push({ status: STATUS.UNVERIFIED, message: 'Hotfix base is not verified against production source.' });
  const hotfixes = [...(isObserved(observation) ? observation.manifest?.hotfixes || [] : []), ...(baseline?.hotfixes || [])];
  const hotfixComparison = [];
  const liveBaseline = isObserved(observation) && observation.revision === source.baseRevision
    && observation.tree === git(['rev-parse', `${source.baseRevision}^{tree}`], cwd).trim();
  const treeEntries = new Map();
  const treeEntry = (revision, file) => {
    const key = `${revision}\0${file}`;
    if (!treeEntries.has(key)) treeEntries.set(key, git(['ls-tree', revision, '--', file], cwd));
    return treeEntries.get(key);
  };
  const reconciliations = compatibilityReview?.hotfixReconciliations || [];
  const validReconciliations = reconciliations.every((entry, index) => entry
    && hotfixes.some(hotfix => hotfix.revision === entry.revision)
    && reconciliations.findIndex(other => other?.revision === entry.revision) === index
    && typeof entry.rationale === 'string' && entry.rationale.trim()
    && Array.isArray(entry.paths) && entry.paths.length > 0 && entry.paths.every(file => typeof file === 'string'));
  if (!validReconciliations) findings.push({ status: STATUS.REVIEW_REQUIRED, message: 'Hotfix reconciliation review contains unknown, duplicate or incomplete entries.' });
  for (const hotfix of hotfixes) {
    if (!hotfix.revision) { findings.push({ status: STATUS.REVIEW_REQUIRED, message: `Hotfix ${hotfix.id || 'unknown'} lacks Git/content evidence; filename overlap proves nothing.` }); continue; }
    try {
      const paths = names(git(['diff-tree', '--no-commit-id', '--name-only', '-r', hotfix.baseRevision || `${hotfix.revision}^`, hotfix.revision], cwd));
      const historicalDifferences = paths.filter(file => treeEntry(hotfix.revision, file) !== treeEntry(source.revision, file));
      const preservedLivePaths = liveBaseline ? historicalDifferences.filter(file => treeEntry(source.baseRevision, file) === treeEntry(source.revision, file)) : [];
      const mismatched = liveBaseline
        ? paths.filter(file => treeEntry(source.baseRevision, file) !== treeEntry(source.revision, file))
        : historicalDifferences;
      const comparison = { revision: hotfix.revision, preservedLivePaths, reviewRequiredPaths: mismatched, reviewed: false };
      hotfixComparison.push(comparison);
      const reconciliation = reconciliations.find(entry => entry?.revision === hotfix.revision);
      const reviewedChange = validReconciliations && isObserved(observation) && observation.revision === source.baseRevision
        && mismatched.length > 0 && reconciliation && JSON.stringify(reconciliation.paths) === JSON.stringify(mismatched);
      comparison.reviewed = Boolean(reviewedChange);
      if (reconciliation && !reviewedChange) findings.push({ status: STATUS.REVIEW_REQUIRED, message: `Hotfix ${hotfix.id || hotfix.revision} reconciliation must cover exactly its sorted differing paths against the observed baseline.` });
      findings.push({ status: mismatched.length && !reviewedChange ? STATUS.REVIEW_REQUIRED : STATUS.PASS, message: reviewedChange ? `Hotfix ${hotfix.id || hotfix.revision} successor changes explicitly reviewed: ${reconciliation.rationale}` : mismatched.length ? `Hotfix ${hotfix.id || hotfix.revision} content differs from ${liveBaseline ? 'verified live' : 'historical'} content: review equivalence or regression (${mismatched.join(', ')}).` : preservedLivePaths.length ? `Hotfix ${hotfix.id || hotfix.revision} current verified live content is preserved; historical versions need no repeated reconciliation.` : `Hotfix ${hotfix.id || hotfix.revision} exact content is present.` });
    } catch { findings.push({ status: STATUS.UNVERIFIED, message: `Hotfix ${hotfix.id || hotfix.revision} Git evidence unavailable.` }); }
  }
  if (productionEnvFingerprint) findings.push({ status: STATUS.PASS, message: 'Production environment fingerprint is bound to this assessment.' });
  else if (services.includes('hosting')) findings.push({ status: STATUS.UNVERIFIED, message: 'Hosting assessment lacks a production environment fingerprint.' });
  if (mode === 'hotfix') hotfixes.push({ revision: source.revision, baseRevision: source.baseRevision, paths: source.files, reconciliation: 'REQUIRED' });
  const decision = findings.reduce((status, finding) => rank[finding.status] > rank[status] ? finding.status : status, STATUS.PASS);
  const requiredActions = [], deploymentOrder = [], recovery = [];
  if (services.includes('worker')) { requiredActions.push('Verify Worker version, bindings, required secret names and rollout settings.'); deploymentOrder.push('Worker readiness before activating frontend consumers.'); recovery.push('Record the prior Worker version; rollback does not reverse data migrations.'); }
  if (services.includes('firebase-rules')) { requiredActions.push('Review rules/indexes and any additive migration prerequisites.'); deploymentOrder.push('Deploy additive rules/indexes before activating dependent clients.'); recovery.push('Record prior rules/indexes; data writes and migrations require separate recovery.'); }
  if (services.includes('backblaze')) { requiredActions.push('Verify production bucket/prefix ownership and least-privilege capabilities.'); recovery.push('Backblaze cleanup and object adoption require provider-specific recovery evidence.'); }
  if (services.includes('backup-worker')) { requiredActions.push('Verify backup Worker version, R2 bindings, schedules and retention policy.'); recovery.push('Record the prior backup Worker version and R2 retention implications.'); }
  if (services.includes('hosting')) {
    deploymentOrder.push(services.includes('worker') ? 'Deploy and verify Worker before Hosting.'
      : services.includes('backup-worker') ? 'Verify Homework/backup Worker compatibility before Hosting; deploy a qualified Worker artifact first if required.'
        : 'Hosting-only deployment.');
    recovery.push('Record the prior Hosting release; Hosting rollback does not reverse database or object changes.');
  }
  return { schemaVersion: 1, generatedAt: new Date().toISOString(), mode, target, source: { ...source, services }, baseline: baseline ? { sha256: baselineFingerprint } : null, observed: isObserved(observation) ? observation : null, compatibilityReview, hostingDependencies, hotfixes, hotfixComparison, requiredActions, deploymentOrder, recovery, authorization: 'NOT_AUTHORIZED', execution: 'NOT_EXECUTED', productionEnvFingerprint: productionEnvFingerprint || null, findings, decision, readOnly: true };
}

export const formatReport = result => [`Release assessment: ${result.decision}`, `Mode: ${result.mode}`, `Revision: ${result.source.revision}`, `Branch: ${result.source.branch || 'detached'}`, `Worktree: ${result.source.dirty ? 'DIRTY' : 'clean'}`, `Services: ${result.source.services.join(', ') || 'none identified'}`, ...result.findings.map(finding => `[${finding.status}] ${finding.message}`)].join('\n');
const parseArgs = argv => { const args = { mode: 'release' }; for (let i = 0; i < argv.length; i += 1) { const value = argv[i]; if (value === '--cwd') args.cwd = path.resolve(argv[++i]); else if (value === '--observe-hosting') args.observe = true; else if (value === '--observe-hosting-provider') args.observeProvider = true; else if (value === '--hosting-origin') args.hostingOrigin = argv[++i]; else if (value === '--compatibility-review') args.compatibilityReviewPath = argv[++i]; else if (value === '--target') args.target = argv[++i]; else if (value === '--mode') args.mode = argv[++i]; else if (value === '--base') args.base = argv[++i]; else if (value === '--baseline') args.baselinePath = argv[++i]; else if (value === '--env-fingerprint') args.productionEnvFingerprint = argv[++i]; else if (value === '--production-env-file') args.productionEnvFile = argv[++i]; else if (value === '--receipt') args.receipt = argv[++i]; else if (value === '--json') args.json = true; else throw new Error(`Unknown argument ${value}`); } return args; };
const receiptPath = async (cwd, value) => { if (!value) return null; const root = path.resolve(cwd, 'tmp', 'release-receipts'); const target = path.resolve(cwd, value); const relative = path.relative(root, target); if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Receipt must be written under tmp/release-receipts.'); for (let cursor = path.dirname(target); ; cursor = path.dirname(cursor)) { try { if ((await lstat(cursor)).isSymbolicLink()) throw new Error('Receipt directory cannot contain symlinks.'); } catch (error) { if (error.code !== 'ENOENT') throw error; } if (cursor === root) break; if (cursor === path.dirname(cursor)) throw new Error('Receipt path could not be contained under tmp/release-receipts.'); } const repoRelative = path.relative(cwd, target); if (git(['ls-files', '--', repoRelative], cwd).trim()) throw new Error('Receipt path is tracked; choose a generated path.'); try { await access(target); throw new Error('Receipt already exists; choose a new generated path.'); } catch (error) { if (error.message.startsWith('Receipt already exists')) throw error; } return target; };
export async function main(argv = process.argv.slice(2), cwd = repoRoot) { try { const args = parseArgs(argv); if (!args.inlineCompatibilityReview && process.env.LUYENTAP_RELEASE_COMPATIBILITY_REVIEW_BINDING) args.inlineCompatibilityReview = parseCompatibilityReviewBinding(process.env.LUYENTAP_RELEASE_COMPATIBILITY_REVIEW_BINDING).review; const result = await assess({ cwd, ...args }), target = await receiptPath(args.cwd || cwd, args.receipt); if (target) { await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, `${JSON.stringify(result, null, 2)}\n`, 'utf8'); } console.log(args.json ? JSON.stringify(result, null, 2) : formatReport(result)); return [STATUS.PASS, STATUS.NOT_APPLICABLE].includes(result.decision) ? 0 : 2; } catch (error) { console.error(`[Release assessment failed] ${error.message}`); return 1; } }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
