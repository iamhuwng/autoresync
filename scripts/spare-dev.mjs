import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadSpareDevelopmentEnv, spareFirebaseProject } from './spare-dev-config.mjs';
import { assertSpareBuildIdentity, createSpareBuildIdentity, spareIdentityFile, spareSourceIdentity } from './spare-preview-identity.mjs';
import { copyAndRemoveSourcemaps, injectSentryDebugIds, uploadSourcemapsWithSentryCli } from './sentry-sourcemaps.mjs';

export const SPARE_AUTO_PORT_MIN = 5173;
export const SPARE_AUTO_PORT_MAX = 5182;
export const SPARE_AUTO_PORT_POOL = Object.freeze(
  Array.from({ length: SPARE_AUTO_PORT_MAX - SPARE_AUTO_PORT_MIN + 1 }, (_, index) => SPARE_AUTO_PORT_MIN + index),
);

const isWhitelistedSparePort = value => /^[1-9]\d{0,4}$/u.test(String(value ?? ''))
  && Number(value) >= SPARE_AUTO_PORT_MIN
  && Number(value) <= SPARE_AUTO_PORT_MAX;

export function parseSpareDevArgs(argv) {
  const [operation, ...args] = argv;
  if (!['dev', 'build', 'preview'].includes(operation)) throw new Error('Choose dev, build, or preview.');
  if (operation === 'build') {
    if (args.length !== 0) throw new Error('Build does not accept a port or extra arguments.');
    return { operation, portSpec: null };
  }
  if (args.length === 0) return { operation, portSpec: '5173' };
  const validSpec = value => value === 'auto' || isWhitelistedSparePort(value);
  if (args.length === 1 && validSpec(args[0])) {
    return { operation, portSpec: args[0] };
  }
  if (args.length === 2 && args[0] === '--port' && validSpec(args[1])) {
    return { operation, portSpec: args[1] };
  }
  throw new Error(`Use a whitelisted spare port (${SPARE_AUTO_PORT_MIN}-${SPARE_AUTO_PORT_MAX}) or auto, for example npm run dev -- --port 5174.`);
}

function probeAddressFree(host, port, { ignoreUnsupportedFamily = false } = {}) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    const finish = (error, isFree) => {
      if (server.listening) {
        server.close(closeError => {
          if (error) reject(error);
          else if (closeError) reject(closeError);
          else resolve(isFree);
        });
      } else if (error) {
        reject(error);
      } else {
        resolve(isFree);
      }
    };
    server.once('error', error => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') finish(null, false);
      else if (ignoreUnsupportedFamily && (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT')) finish(null, true);
      else finish(error);
    });
    server.listen({ host, port, exclusive: true }, () => finish(null, true));
  });
}

async function probePortFree(host, port) {
  if (host === 'localhost') {
    if (!await probeAddressFree('127.0.0.1', port)) return false;
    return probeAddressFree('::1', port, { ignoreUnsupportedFamily: true });
  }
  return probeAddressFree(host, port);
}

export async function allocateFreePort(host = 'localhost', { pool = SPARE_AUTO_PORT_POOL, isPortFree } = {}) {
  if (!Array.isArray(pool) || pool.length === 0 || !pool.every(port => Number.isInteger(port) && port >= 1 && port <= 65535)) {
    throw new Error('Port pool must be a non-empty array of integers from 1 to 65535.');
  }
  const checkPort = isPortFree ?? (port => probePortFree(host, port));
  for (const port of pool) if (await checkPort(port)) return port;
  throw new Error(`All whitelisted spare localhost ports (${pool[0]}-${pool[pool.length - 1]}) are occupied. Stop an unused dev/preview server before starting another.`);
}

export async function resolveSparePort(portSpec, allocator = allocateFreePort) {
  if (portSpec === 'auto') {
    const port = await allocator();
    if (!Number.isInteger(port) || port < SPARE_AUTO_PORT_MIN || port > SPARE_AUTO_PORT_MAX) {
      throw new Error(`The port allocator returned a port outside the whitelisted spare range (${SPARE_AUTO_PORT_MIN}-${SPARE_AUTO_PORT_MAX}).`);
    }
    return port;
  }
  if (!isWhitelistedSparePort(portSpec)) {
    throw new Error(`Port must be a whitelisted spare port (${SPARE_AUTO_PORT_MIN}-${SPARE_AUTO_PORT_MAX}) or auto.`);
  }
  return Number(portSpec);
}

export async function finalizeSpareSourcemaps({
  outDir,
  saveSourcemapsDir,
  releaseSha,
  env = process.env,
  runCommand,
} = {}) {
  if (!outDir) throw new Error('finalizeSpareSourcemaps requires outDir.');
  const resolvedOutDir = path.resolve(outDir);
  let injection;
  try {
    injection = await injectSentryDebugIds(resolvedOutDir);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/No hidden source maps/iu.test(message)) {
      throw new Error(`Spare build with LUYENTAP_SPARE_SOURCEMAPS=1 did not emit any hidden source maps (.map) in ${resolvedOutDir}.`);
    }
    throw error;
  }

  const trimmedSaveDir = typeof saveSourcemapsDir === 'string' ? saveSourcemapsDir.trim() : '';
  const hasUploadCreds = Boolean(
    env?.SENTRY_AUTH_TOKEN?.trim()
    && env?.SENTRY_ORG?.trim()
    && env?.SENTRY_PROJECT?.trim(),
  );
  let tempUploadDir = null;
  const effectiveSaveDir = trimmedSaveDir
    ? path.resolve(trimmedSaveDir)
    : (hasUploadCreds ? (tempUploadDir = await mkdtemp(path.join(os.tmpdir(), 'luyentap-spare-sourcemaps-'))) : null);

  try {
    const { removedCount } = await copyAndRemoveSourcemaps({
      distDir: resolvedOutDir,
      mapFiles: injection.mapFiles,
      saveSourcemapsDir: effectiveSaveDir,
    });

    let uploaded = false;
    if (hasUploadCreds && effectiveSaveDir) {
      const result = uploadSourcemapsWithSentryCli({
        sourcemapsDir: effectiveSaveDir,
        releaseSha,
        env,
        ...(runCommand ? { runCommand } : {}),
      });
      uploaded = Boolean(result.uploaded);
    }

    return {
      removedCount,
      injectedCount: injection.injectedCount,
      savedDir: trimmedSaveDir ? path.resolve(trimmedSaveDir) : null,
      uploaded,
    };
  } finally {
    if (tempUploadDir) {
      await rm(tempUploadDir, { recursive: true, force: true });
    }
  }
}

function resolveSpareReleaseSha(repoRoot, source) {
  const existing = process.env.VITE_RELEASE_SHA?.trim();
  if (existing) return existing;
  if (source?.revision) return source.revision;
  const rev = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  return rev.status === 0 ? rev.stdout.trim() : '';
}

async function main(argv = process.argv.slice(2)) {
  const { operation, portSpec } = parseSpareDevArgs(argv);
  const repoRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
  const resolvedPort = operation === 'build' ? null : await resolveSparePort(portSpec);
  const source = operation === 'build' ? spareSourceIdentity(repoRoot) : null;
  const releaseSha = resolveSpareReleaseSha(repoRoot, source);
  const inheritedWithRelease = releaseSha && !process.env.VITE_RELEASE_SHA
    ? { ...process.env, VITE_RELEASE_SHA: releaseSha }
    : process.env;
  const env = {
    ...(await loadSpareDevelopmentEnv(inheritedWithRelease)),
    ...(resolvedPort ? { LUYENTAP_SPARE_PORT: String(resolvedPort) } : {}),
  };
  const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
  const options = operation === 'build'
    ? ['--outDir', 'dist-spare']
    : ['--host', 'localhost', '--port', String(resolvedPort), '--strictPort', ...(operation === 'preview' ? ['--outDir', 'dist-spare'] : [])];
  if (operation === 'build') {
    console.log(`[build] Project: ${spareFirebaseProject} | Worktree: ${repoRoot}`);
  } else {
    console.log(`[${operation}] Origin: http://localhost:${resolvedPort} | Project: ${spareFirebaseProject} | Worktree: ${repoRoot}`);
  }
  const identityFile = spareIdentityFile(repoRoot);
  if (source) rmSync(identityFile, { force: true });
  const result = spawnSync(process.execPath, [vite, operation, '--mode', 'spare', '--config', 'scripts/spare-vite.config.mjs', ...options], {
    cwd: repoRoot, env, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (operation === 'build' && result.status === 0 && process.env.LUYENTAP_SPARE_SOURCEMAPS === '1') {
    await finalizeSpareSourcemaps({
      outDir: path.join(repoRoot, 'dist-spare'),
      saveSourcemapsDir: process.env.LUYENTAP_SAVE_SOURCEMAPS_DIR,
      releaseSha: env.VITE_RELEASE_SHA || releaseSha,
      env: process.env,
    });
  }
  if (source?.clean && result.status === 0) {
    const identity = createSpareBuildIdentity(source, env);
    assertSpareBuildIdentity(identity, spareSourceIdentity(repoRoot));
    writeFileSync(identityFile, JSON.stringify(identity) + '\n');
  }
  process.exitCode = result.status ?? 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { await main(); } catch (error) {
    console.error(`[spare] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
