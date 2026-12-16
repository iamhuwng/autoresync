import crypto from 'node:crypto';
import { lstat, readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CLOUDFLARE_ACCOUNT_ID, readCloudflareToken, WEB_HOSTING_WORKER_NAME, WEB_STAGING_WORKER_NAME } from './release-provider-readback.mjs';
import { providerErrorDetails, readProviderJson } from './release-provider-diagnostics.mjs';

export const PRODUCTION_HOSTING_ORIGIN = 'https://hocthem.net';
export const STAGING_HOSTING_ORIGIN = 'https://next.hocthem.net';
export const HOSTING_WORKER_NAME = WEB_HOSTING_WORKER_NAME;
export const HOSTING_STAGING_WORKER_NAME = WEB_STAGING_WORKER_NAME;
export const HOSTING_WRANGLER_CONFIG = 'cloudflare/wrangler.web.jsonc';
export const HOSTING_STAGING_WRANGLER_CONFIG = 'cloudflare/wrangler.web-staging.jsonc';
export const HOSTING_FALLBACK_WORKER_MAIN = './web-static-fallback-worker.js';
export const HOSTING_CONTROL_FILES = Object.freeze(new Set(['_headers']));
const SPARE_FIREBASE_PROJECT_ID = 'luyentap-pdf-qa-20261021';
const spareIdentityPath = '/__spare-preview-identity.json';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const origin = PRODUCTION_HOSTING_ORIGIN;
const manifestPath = '/.well-known/luyentap-release.json';
const ALLOWED_MANIFEST_SITES = new Set([HOSTING_WORKER_NAME, 'kahut1']);
const defaultReadConcurrency = 8;
const defaultReadAttempts = 3;
const defaultRetryDelayMs = 250;
const retryableHttpStatuses = new Set([408, 425, 429, 500, 502, 503, 504]);
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const digestPattern = /^[a-f0-9]{64}$/u;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const observations = new WeakSet();
export const isObserved = value => observations.has(value);

const failArtifact = message => { throw new Error(`Hosting artifact: ${message}`); };
const safePath = name => typeof name === 'string' && name && !name.includes('\\') && !name.includes('\0')
  && !/[\r\n:]/u.test(name) && !name.startsWith('/')
  && !name.split('/').some(part => part === '..' || part === '.' || part.replace(/[. ]+$/u, '').toLowerCase() === '.git');

export function parseJsonc(source) {
  const stripped = source.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/gu, match => (
    match.startsWith('"') ? match : ''
  ));
  return JSON.parse(stripped.replace(/,\s*([}\]])/gu, '$1'));
}

export function validateCloudflareWebConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must be a JSON object.`);
  }
  if (config.name !== HOSTING_WORKER_NAME) {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} name must be ${HOSTING_WORKER_NAME}.`);
  }
  if (config.account_id !== CLOUDFLARE_ACCOUNT_ID) {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} account_id must be ${CLOUDFLARE_ACCOUNT_ID}.`);
  }
  if (config.main !== HOSTING_FALLBACK_WORKER_MAIN) {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} main must be ${HOSTING_FALLBACK_WORKER_MAIN} to prevent immutable cache poisoning on missing assets.`);
  }
  if (config.workers_dev !== false || config.preview_urls !== false) {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must set workers_dev: false and preview_urls: false.`);
  }
  if (!config.assets || typeof config.assets !== 'object') {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must configure assets.`);
  }
  if (config.assets.directory !== '../dist') {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must map assets.directory to ../dist.`);
  }
  if (config.assets.binding !== 'ASSETS') {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must bind assets.binding to ASSETS.`);
  }
  if (config.assets.run_worker_first !== undefined) {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must omit assets.run_worker_first to keep static assets and browser navigations free and unlimited.`);
  }
  if (config.assets.not_found_handling !== 'single-page-application') {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must set assets.not_found_handling to single-page-application.`);
  }
  if (config.assets.html_handling !== 'none') {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must set assets.html_handling to none.`);
  }
  const routes = Array.isArray(config.routes) ? config.routes : [];
  if (routes.length !== 1 || routes[0]?.pattern !== 'hocthem.net' || routes[0]?.custom_domain !== true) {
    throw new Error(`${HOSTING_WRANGLER_CONFIG} must bind custom domain hocthem.net.`);
  }
  return config;
}

export function validateCloudflareWebStagingConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must be a JSON object.`);
  }
  if (config.name !== HOSTING_STAGING_WORKER_NAME) {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} name must be ${HOSTING_STAGING_WORKER_NAME}.`);
  }
  if (config.account_id !== CLOUDFLARE_ACCOUNT_ID) {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} account_id must be ${CLOUDFLARE_ACCOUNT_ID}.`);
  }
  if (config.main !== HOSTING_FALLBACK_WORKER_MAIN) {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} main must be ${HOSTING_FALLBACK_WORKER_MAIN} to prevent immutable cache poisoning on missing assets.`);
  }
  if (config.workers_dev !== false || config.preview_urls !== false) {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must set workers_dev: false and preview_urls: false.`);
  }
  if (!config.assets || typeof config.assets !== 'object') {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must configure assets.`);
  }
  if (config.assets.directory !== '../dist-spare') {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must map assets.directory strictly to ../dist-spare so staging never serves production dist/.`);
  }
  if (config.assets.binding !== 'ASSETS') {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must bind assets.binding to ASSETS.`);
  }
  if (config.assets.run_worker_first !== undefined) {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must omit assets.run_worker_first to keep static assets and browser navigations free and unlimited.`);
  }
  if (config.assets.not_found_handling !== 'single-page-application') {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must set assets.not_found_handling to single-page-application.`);
  }
  if (config.assets.html_handling !== 'none') {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must set assets.html_handling to none.`);
  }
  const routes = Array.isArray(config.routes) ? config.routes : [];
  if (routes.length !== 1 || routes[0]?.pattern !== 'next.hocthem.net' || routes[0]?.custom_domain !== true) {
    throw new Error(`${HOSTING_STAGING_WRANGLER_CONFIG} must bind custom domain next.hocthem.net.`);
  }
  return config;
}

function validateManifest(manifest) {
  if (!manifest || manifest.schemaVersion !== 1 || manifest.environment !== 'production'
    || manifest.project !== 'temp-a1437' || !ALLOWED_MANIFEST_SITES.has(manifest.site)
    || !/^[a-f0-9]{40}$/u.test(manifest.revision || '') || !/^[a-f0-9]{40}$/u.test(manifest.tree || '')
    || (manifest.buildInputFingerprint !== undefined && !digestPattern.test(manifest.buildInputFingerprint))
    || !Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 2000) failArtifact('invalid production manifest');
  const paths = new Set();
  for (const file of manifest.files) {
    const relative = typeof file?.path === 'string' ? file.path.slice(1) : '';
    if (!file || typeof file.path !== 'string' || !file.path.startsWith('/') || !safePath(relative)
      || relative === manifestPath.slice(1) || HOSTING_CONTROL_FILES.has(relative)
      || !digestPattern.test(file.sha256 || '') || paths.has(file.path)) failArtifact('unsafe or duplicate manifest entry');
    paths.add(file.path);
  }
  if (!paths.has('/index.html')) failArtifact('manifest lacks index.html');
}

export async function assertHostingArtifact(cwd, expectedManifest) {
  validateManifest(expectedManifest);
  const root = path.join(cwd, 'dist');
  let rootStat;
  try { rootStat = await lstat(root); } catch { failArtifact('artifact root must be a directory'); }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) failArtifact('artifact root must be a directory');
  const expected = new Map(expectedManifest.files.map(file => [file.path.slice(1), file.sha256]));
  expected.set(manifestPath.slice(1), null);
  let total = 0;
  const visit = async directory => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      const name = path.relative(root, file).replaceAll('\\', '/');
      if (entry.isSymbolicLink()) failArtifact('artifact contains a symlink');
      if (entry.isDirectory()) { await visit(file); continue; }
      const isControlFile = HOSTING_CONTROL_FILES.has(name);
      if (!entry.isFile() || (!expected.has(name) && !isControlFile)) failArtifact(`unexpected artifact entry ${name}`);
      const size = (await lstat(file)).size;
      total += size;
      if (size > 32 * 1024 * 1024 || total > 256 * 1024 * 1024) failArtifact('artifact exceeds size bound');
      if (isControlFile) continue;
      const bytes = await readFile(file);
      if (name === manifestPath.slice(1)) {
        let actual;
        try { actual = JSON.parse(bytes.toString('utf8')); } catch { failArtifact('artifact manifest is not JSON'); }
        if (JSON.stringify(actual) !== JSON.stringify(expectedManifest)) failArtifact('artifact manifest differs from intent');
      } else if (hash(bytes) !== expected.get(name)) failArtifact(`artifact hash differs: ${name}`);
      expected.delete(name);
    }
  };
  await visit(root);
  if (expected.size) failArtifact(`artifact entries missing: ${[...expected.keys()].join(', ')}`);
  return expectedManifest;
}

export function hostingRollbackCommand(versionId) {
  if (typeof versionId !== 'string' || !uuidPattern.test(versionId)) {
    throw new Error('Invalid Cloudflare Worker version ID for rollback.');
  }
  return `node scripts/tooling-where.mjs --exec cloudflare-wrangler versions deploy ${versionId}@100% --config ${HOSTING_WRANGLER_CONFIG} --message rollback:${versionId} --yes`;
}

export function parseHostingDeploymentEvidence(payload) {
  const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (typeof parsed?.success === 'boolean' && !parsed.success) {
    const details = providerErrorDetails(parsed);
    throw new Error(`Cloudflare Hosting provider evidence unsuccessful${details ? ` (${details})` : ''}.`);
  }
  const deployments = parsed?.result?.deployments ?? parsed?.deployments;
  const deployment = Array.isArray(deployments) ? deployments[0] : null;
  const versions = Array.isArray(deployment?.versions) ? deployment.versions : [];
  const activeVersion = versions.length === 1 ? versions[0] : null;
  const versionId = activeVersion?.version_id;
  const releaseTime = deployment?.created_on;
  if (!deployment || !activeVersion || activeVersion.percentage !== 100
    || typeof versionId !== 'string' || !uuidPattern.test(versionId)
    || typeof releaseTime !== 'string' || !Number.isFinite(Date.parse(releaseTime))) {
    throw new Error(`Cloudflare Hosting provider evidence lacks a 100% active ${HOSTING_WORKER_NAME} deployment.`);
  }
  return {
    worker: HOSTING_WORKER_NAME,
    deploymentId: typeof deployment.id === 'string' && deployment.id ? deployment.id : null,
    url: PRODUCTION_HOSTING_ORIGIN,
    version: versionId,
    releaseTime,
    message: typeof deployment.annotations?.['workers/message'] === 'string' ? deployment.annotations['workers/message'] : '',
    versions: versions.map(entry => ({ version_id: entry.version_id, percentage: entry.percentage })),
    source: typeof deployment.source === 'string' ? deployment.source : null,
  };
}

export async function observeHostingProvider({ cwd = repoRoot, fetchImpl = fetch, getToken = readCloudflareToken } = {}) {
  const token = await getToken(cwd, { hosting: true });
  const route = `/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${HOSTING_WORKER_NAME}/deployments`;
  const payload = await readProviderJson(`https://api.cloudflare.com/client/v4${route}`, token, { fetchImpl });
  const provider = parseHostingDeploymentEvidence(payload);
  const observation = Object.freeze({
    service: 'hosting',
    identity: `cloudflare/${HOSTING_WORKER_NAME}`,
    revision: null,
    tree: null,
    fingerprint: hash(JSON.stringify(provider)),
    evidenceRef: `cloudflare-api://${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${HOSTING_WORKER_NAME}/deployments`,
    observedAt: new Date().toISOString(),
    provider,
    sourceKnown: false,
  });
  observations.add(observation);
  return observation;
}

const transientReadError = (message, cause) => {
  const error = new Error(message, cause ? { cause } : undefined);
  error.retryable = true;
  return error;
};

const readConcurrent = async (items, limit, read) => {
  let next = 0, stopped = false;
  const failures = [];
  const worker = async () => {
    while (!stopped) {
      const index = next++;
      if (index >= items.length) return;
      try {
        await read(items[index]);
      } catch (error) {
        failures.push({ index, error });
        stopped = true;
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failures.length) {
    failures.sort((left, right) => left.index - right.index);
    throw (failures.find(failure => !failure.error?.retryable) || failures[0]).error;
  }
};

const observeHostingAttempt = async ({ fetchImpl, effectiveOrigin, expectedEnvironment, readConcurrency, expectedManifestBytes }) => {
  const get = async pathname => {
    let response;
    try {
      response = await fetchImpl(`${effectiveOrigin}${pathname}`, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    } catch (error) {
      throw transientReadError(`Hosting readback unavailable: ${error.message}`, error);
    }
    const isCustomNotFoundPage = pathname === '/404.html' && response.status === 404;
    if (!response.ok && !isCustomNotFoundPage) {
      const message = `Hosting readback unavailable (HTTP ${response.status}).`;
      throw retryableHttpStatuses.has(response.status) ? transientReadError(message) : new Error(message);
    }
    if (response.url && new URL(response.url).origin !== effectiveOrigin) throw new Error('Hosting readback unavailable or resource identity mismatch.');
    let bytes;
    try {
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw transientReadError(`Hosting response body read failed: ${error.message}`, error);
    }
    if (bytes.length > 32 * 1024 * 1024) throw new Error('Hosting evidence exceeds size limit.');
    return bytes;
  };

  const manifestBytes = await get(manifestPath);
  if (expectedManifestBytes && !expectedManifestBytes.equals(manifestBytes)) {
    throw new Error('Served manifest differs from the local dist/ manifest.');
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    throw new Error('Invalid production Hosting manifest: response is not JSON.');
  }
  if (manifest.schemaVersion !== 1 || manifest.environment !== expectedEnvironment || manifest.project !== 'temp-a1437' || !ALLOWED_MANIFEST_SITES.has(manifest.site) || !/^[a-f0-9]{40}$/u.test(manifest.revision || '') || !/^[a-f0-9]{40}$/u.test(manifest.tree || '') || (manifest.buildInputFingerprint !== undefined && !digestPattern.test(manifest.buildInputFingerprint)) || !Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 2000) throw new Error(`Invalid ${expectedEnvironment} Hosting manifest.`);
  if (!manifest.files.some(file => file.path === '/index.html')) throw new Error('Hosting evidence lacks index.html.');
  for (const file of manifest.files) {
    if (!/^\/[a-zA-Z0-9_./-]+$/u.test(file.path) || file.path.includes('..') || HOSTING_CONTROL_FILES.has(file.path.slice(1)) || !/^[a-f0-9]{64}$/u.test(file.sha256 || '')) throw new Error('Unsafe Hosting evidence path or hash.');
  }
  await readConcurrent(manifest.files, readConcurrency, async file => {
    if (hash(await get(file.path)) !== file.sha256) throw transientReadError(`Hosting content drift: ${file.path}`);
  });
  if (expectedManifestBytes && hash(await get('/')) !== manifest.files.find(file => file.path === '/index.html').sha256) {
    throw new Error('Local preview home page differs from the artifact index.html.');
  }
  return Object.freeze({ service: 'hosting', identity: `cloudflare/${HOSTING_WORKER_NAME}`, revision: manifest.revision, tree: manifest.tree, fingerprint: hash(JSON.stringify(manifest)), evidenceRef: `${effectiveOrigin}${manifestPath}`, observedAt: new Date().toISOString(), compatibility: manifest.compatibility || {}, manifest, sourceKnown: true });
};

// This local check deliberately does not register a trusted provider observation.
async function readProductionBuild({ cwd, buildOrigin, fetchImpl }) {
  const expectedManifestBytes = await readFile(path.join(cwd, 'dist', manifestPath.slice(1)));
  const result = await observeHostingAttempt({
    fetchImpl, effectiveOrigin: buildOrigin, expectedEnvironment: 'production',
    readConcurrency: defaultReadConcurrency, expectedManifestBytes,
  });
  return { origin: buildOrigin, revision: result.revision,
    tree: result.tree, manifestSha256: result.fingerprint, manifestFileSha256: hash(expectedManifestBytes),
    verifiedFiles: result.manifest.files.length };
}

export async function readLocalProductionBuild({ cwd, localOrigin }) {
  const parsed = new URL(localOrigin);
  if (parsed.protocol !== 'http:' || parsed.hostname !== 'localhost'
    || !parsed.port || parsed.origin !== localOrigin) {
    throw new Error('Local production build readback requires an http://localhost:<port> origin.');
  }
  return { scope: 'local-production-build', ...await readProductionBuild({ cwd, buildOrigin: localOrigin, fetchImpl: fetch }) };
}

export const isQualificationChannelOrigin = value => typeof value === 'string'
  && /^https:\/\/luyentap-pdf-qa-20261021--[a-z0-9-]+\.web\.app$/u.test(value);

export async function readQualificationHostingBuild({ cwd, origin, fetchImpl = fetch }) {
  if (!isQualificationChannelOrigin(origin)) throw new Error('Use a disposable Hosting channel on the spare site.');
  const result = await readProductionBuild({ cwd, buildOrigin: origin, fetchImpl });
  return { origin, observedAt: new Date().toISOString(), revision: result.revision, tree: result.tree,
    manifestSha256: result.manifestSha256 };
}

export async function readStagingHostingBuild({ cwd, origin = STAGING_HOSTING_ORIGIN, fetchImpl = fetch }) {
  if (origin !== STAGING_HOSTING_ORIGIN) throw new Error(`Staging Hosting readback requires exact origin ${STAGING_HOSTING_ORIGIN}.`);
  const expectedIdentityBytes = await readFile(path.join(cwd, 'dist-spare', spareIdentityPath.slice(1)));
  const expectedIndexBytes = await readFile(path.join(cwd, 'dist-spare', 'index.html'));
  let expectedIdentity;
  try {
    expectedIdentity = JSON.parse(expectedIdentityBytes.toString('utf8'));
  } catch {
    throw new Error('Local dist-spare/__spare-preview-identity.json is not valid JSON.');
  }
  if (!expectedIdentity || expectedIdentity.clean !== true
    || expectedIdentity.firebaseProject === 'temp-a1437'
    || expectedIdentity.firebaseProject !== SPARE_FIREBASE_PROJECT_ID
    || !/^[a-f0-9]{40}$/u.test(expectedIdentity.revision || '')
    || !/^[a-f0-9]{40}$/u.test(expectedIdentity.tree || '')
    || !uuidPattern.test(expectedIdentity.buildId || '')
    || !digestPattern.test(expectedIdentity.environmentSha256 || '')) {
    throw new Error('Local dist-spare identity must be a clean spare build targeting luyentap-pdf-qa-20261021.');
  }
  const get = async pathname => {
    const response = await fetchImpl(`${origin}${pathname}`, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Staging Hosting readback unavailable for ${pathname} (HTTP ${response.status}).`);
    if (response.redirected || (response.url && new URL(response.url).origin !== origin)) {
      throw new Error(`Staging Hosting readback was redirected or served from an unexpected origin for ${pathname}.`);
    }
    return Buffer.from(await response.arrayBuffer());
  };
  const servedIdentityBytes = await get(spareIdentityPath);
  let servedIdentity;
  try {
    servedIdentity = JSON.parse(servedIdentityBytes.toString('utf8'));
  } catch {
    throw new Error('Served staging spare identity is not valid JSON.');
  }
  if (servedIdentity?.firebaseProject === 'temp-a1437' || servedIdentity?.firebaseProject !== SPARE_FIREBASE_PROJECT_ID) {
    throw new Error('Staging Hosting served a non-spare Firebase project identity.');
  }
  if (hash(servedIdentityBytes) !== hash(expectedIdentityBytes)) {
    throw new Error('Served staging spare identity differs from local dist-spare/__spare-preview-identity.json.');
  }
  const expectedIndexSha256 = hash(expectedIndexBytes);
  if (hash(await get('/index.html')) !== expectedIndexSha256) {
    throw new Error('Staging Hosting /index.html differs from local dist-spare/index.html.');
  }
  if (hash(await get('/')) !== expectedIndexSha256) {
    throw new Error('Staging Hosting / home page differs from local dist-spare/index.html.');
  }
  return {
    scope: 'staging-hosting-build',
    origin,
    observedAt: new Date().toISOString(),
    firebaseProject: expectedIdentity.firebaseProject,
    revision: expectedIdentity.revision,
    tree: expectedIdentity.tree,
    buildId: expectedIdentity.buildId,
    identitySha256: hash(expectedIdentityBytes),
    indexSha256: expectedIndexSha256,
  };
}

// Only fixed production HTTPS resources are trusted for production observation.
export async function observeHosting({ fetchImpl = fetch, originOverride, expectedEnvironment = 'production', readConcurrency = defaultReadConcurrency, maxAttempts = defaultReadAttempts, retryDelayMs = defaultRetryDelayMs } = {}) {
  const effectiveOrigin = originOverride || origin;
  if (!['production', 'acceptance'].includes(expectedEnvironment)) throw new Error('Invalid Hosting evidence environment.');
  if (!Number.isInteger(readConcurrency) || readConcurrency < 1) throw new Error('Hosting read concurrency must be a positive integer.');
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw new Error('Hosting read attempts must be a positive integer.');
  if (!Number.isFinite(retryDelayMs) || retryDelayMs < 0) throw new Error('Hosting retry delay must be a non-negative number.');
  if (originOverride) {
    const parsed = new URL(originOverride);
    if (expectedEnvironment !== 'acceptance' || parsed.protocol !== 'http:' || parsed.hostname !== 'localhost') {
      throw new Error('Hosting origin override is restricted to localhost acceptance evidence.');
    }
  }
  // A deployment can change the manifest and assets between reads; retry the complete snapshot.
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const observation = await observeHostingAttempt({ fetchImpl, effectiveOrigin, expectedEnvironment, readConcurrency });
      observations.add(observation);
      return observation;
    } catch (error) {
      lastError = error;
      if (!error?.retryable || attempt === maxAttempts) throw error;
      if (retryDelayMs) await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    }
  }
  throw lastError;
}

export async function readLiveHostingManifestFingerprint({ fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`${origin}${manifestPath}`, {
    method: 'GET',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Hosting manifest readback unavailable (HTTP ${response.status}).`);
  if (response.redirected || !response.url || new URL(response.url).origin !== origin) throw new Error('Hosting manifest readback was redirected or served from an unexpected origin.');
  let manifest;
  try { manifest = await response.json(); } catch { throw new Error('Hosting manifest readback is not valid JSON.'); }
  if (!manifest || manifest.schemaVersion !== 1 || manifest.environment !== 'production'
    || manifest.project !== 'temp-a1437' || !ALLOWED_MANIFEST_SITES.has(manifest.site)
    || !/^[a-f0-9]{40}$/u.test(manifest.revision || '') || !/^[a-f0-9]{40}$/u.test(manifest.tree || '')) {
    throw new Error('Invalid production Hosting manifest.');
  }
  return Object.freeze({
    revision: manifest.revision,
    tree: manifest.tree,
    envFingerprint: manifest.envFingerprint || null,
    hotfixes: Array.isArray(manifest.hotfixes) ? manifest.hotfixes : [],
    fingerprint: hash(JSON.stringify(manifest)),
  });
}

const defaultSleep = delay => new Promise(resolve => setTimeout(resolve, delay));

export async function waitForHostingLive({ expectedManifestFingerprint, beforeProviderIdentity, expectedVersionId, operationId,
  observeProvider = observeHostingProvider, observeSource = observeHosting, timeoutMs = 90_000,
  initialDelayMs = 2_000, maxDelayMs = 10_000, backoffFactor = 1.5, sleep = defaultSleep,
  now = Date.now, onPoll } = {}) {
  if (typeof expectedManifestFingerprint !== 'string' || !expectedManifestFingerprint.trim()) {
    throw new Error('Hosting readback requires expectedManifestFingerprint.');
  }
  if (typeof operationId !== 'string' || !operationId.trim()) {
    throw new Error('Hosting readback requires operationId.');
  }
  if (expectedVersionId !== undefined && (typeof expectedVersionId !== 'string' || !uuidPattern.test(expectedVersionId))) {
    throw new Error('Hosting readback expectedVersionId must be a valid UUID.');
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) throw new Error('Hosting readback timeoutMs must be finite and non-negative.');
  if (!Number.isFinite(initialDelayMs) || initialDelayMs < 0) throw new Error('Hosting readback initialDelayMs must be finite and non-negative.');
  if (!Number.isFinite(maxDelayMs) || maxDelayMs < initialDelayMs) throw new Error('Hosting readback maxDelayMs must be finite and >= initialDelayMs.');
  if (!Number.isFinite(backoffFactor) || backoffFactor < 1) throw new Error('Hosting readback backoffFactor must be finite and >= 1.');
  const providerIdentity = observation => `${observation.provider.version}@${observation.provider.releaseTime}`;
  const operationPrefix = `[luyentap:${operationId}] `;
  const deadline = now() + timeoutMs;
  const confirmationError = `Release ${operationId} is not confirmed as the current provider release; inspect its recorded operation. No deployment was performed by verification.`;
  const timeoutError = `Release ${operationId} is not confirmed as the current provider release after ${Math.round(timeoutMs / 1000)}s; inspect its recorded operation. No deployment was performed by verification.`;
  let delay = initialDelayMs;
  let provider;
  let providerAttempts = 0;

  while (true) {
    let error;
    providerAttempts += 1;
    try {
      provider = await observeProvider();
      const identity = providerIdentity(provider);
      if (identity !== beforeProviderIdentity) {
        if ((expectedVersionId && provider.provider.version !== expectedVersionId)
          || typeof provider.provider.message !== 'string'
          || !provider.provider.message.startsWith(operationPrefix)) throw new Error(confirmationError);
        break;
      }
    } catch (caught) {
      error = caught;
      if (caught?.message === confirmationError) throw caught;
    }
    if (now() >= deadline) throw new Error(timeoutError);
    onPoll?.({ phase: 'provider', attempts: providerAttempts, provider, error, delay });
    await sleep(Math.min(delay, Math.max(0, deadline - now())));
    delay = Math.min(Math.round(delay * backoffFactor), maxDelayMs);
  }

  delay = initialDelayMs;
  let attempts = 0;
  let source;
  let lastSource;
  let lastError;
  while (true) {
    attempts += 1;
    try {
      source = await observeSource();
      lastSource = source;
      const after = await observeProvider();
      if (providerIdentity(after) !== providerIdentity(provider)) {
        return { provider, source, verification: 'unverified', lastError: 'provider release changed during verification' };
      }
      if (source.fingerprint === expectedManifestFingerprint) {
        return { provider, source, verification: 'passed', attempts };
      }
      lastError = `served manifest fingerprint ${source.fingerprint} does not yet match expected ${expectedManifestFingerprint}`;
    } catch (error) {
      lastError = error?.message || String(error);
    }
    if (now() >= deadline) break;
    onPoll?.({ phase: 'source', attempts, provider, source: lastSource, error: lastError, delay });
    await sleep(Math.min(delay, Math.max(0, deadline - now())));
    delay = Math.min(Math.round(delay * backoffFactor), maxDelayMs);
  }
  return { provider, source: lastSource, verification: 'unverified', lastError };
}

export async function writeHostingManifest({ cwd, envFingerprint, buildInputFingerprint, environment = 'production', hotfixes = [] }) {
  if (!['production', 'acceptance'].includes(environment)) throw new Error('Hosting manifest environment must be production or acceptance.');
  if (buildInputFingerprint !== undefined && !digestPattern.test(buildInputFingerprint)) throw new Error('Hosting manifest build-input identity is invalid.');
  const git = expression => {
    const result = spawnSync('git', ['rev-parse', '--verify', expression], { cwd, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error('Cannot bind Hosting bundle to Git source.');
    return result.stdout.trim();
  };
  const dist = path.join(cwd, 'dist'), files = [];
  const visit = async directory => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Hosting bundle contains a symlink.');
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile()) {
        const relative = path.relative(dist, full).replaceAll('\\', '/');
        if (relative === manifestPath.slice(1) || HOSTING_CONTROL_FILES.has(relative)) continue;
        files.push({ path: `/${relative}`, sha256: hash(await readFile(full)) });
      }
    }
  };
  await visit(dist);
  files.sort((a, b) => a.path.localeCompare(b.path));
  const manifest = { schemaVersion: 1, environment, project: 'temp-a1437', site: HOSTING_WORKER_NAME, revision: git('HEAD^{commit}'), tree: git('HEAD^{tree}'), envFingerprint,
    ...(buildInputFingerprint ? { buildInputFingerprint } : {}), files, hotfixes };
  const target = path.join(dist, manifestPath.slice(1));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(manifest)}\n`);
  return manifest;
}
