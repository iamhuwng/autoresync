import crypto from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const SENTRY_CLI_PACKAGE = '@sentry/cli@2.43.0';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const findMapFiles = async (directory) => {
  const found = [];
  const visit = async (current) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(entryPath);
      else if (entry.isFile() && /\.map$/iu.test(entry.name)) found.push(entryPath);
    }
  };
  await visit(directory);
  return found.sort();
};

export const deriveDeterministicDebugId = (assetContent) => {
  const bytes = crypto.createHash('sha256').update(assetContent, 'utf8').digest();
  // Format first 16 SHA-256 bytes as deterministic RFC-4122 UUID v4-shaped identifier
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

export const buildSentryDebugIdSnippet = (debugId) => (
  `;!function(){try{var e="undefined"!=typeof window?window:"undefined"!=typeof global?global:"undefined"!=typeof globalThis?globalThis:"undefined"!=typeof self?self:{},n=(new e.Error).stack;n&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[n]=${JSON.stringify(debugId)},e._sentryDebugIdIdentifier=${JSON.stringify(`sentry-dbid-${debugId}`)})}catch(e){}}();\n//# debugId=${debugId}\n`
);

/**
 * Pure local Debug ID injection for Vite hidden source maps (`sourcemap: 'hidden'`).
 * Injects deterministic content-derived RFC-0081 / Sentry Debug IDs into each `.js`/`.mjs`
 * asset and its sibling `.map` JSON without exposing `sourceMappingURL` or touching the network.
 */
export async function injectSentryDebugIds(distDir) {
  const resolvedDist = path.resolve(distDir);
  const mapFiles = await findMapFiles(resolvedDist);
  if (mapFiles.length < 1) {
    throw new Error(`No hidden source maps (.map) were emitted in ${resolvedDist}.`);
  }

  const debugIdsByFile = {};
  let injectedCount = 0;

  for (const mapFile of mapFiles) {
    const assetFile = mapFile.slice(0, -4);
    if (!/\.(?:js|mjs)$/iu.test(assetFile)) {
      continue;
    }

    let assetContent;
    try {
      assetContent = await readFile(assetFile, 'utf8');
    } catch {
      continue;
    }

    const rawMap = await readFile(mapFile, 'utf8');
    let parsedMap;
    try {
      parsedMap = JSON.parse(rawMap);
    } catch {
      throw new Error(`Invalid source map JSON at ${path.relative(resolvedDist, mapFile)}.`);
    }

    const existingCommentMatch = assetContent.match(/\/\/#\s*debugId=([0-9a-f-]{36})\b/iu);
    const existingMapId = typeof parsedMap.debugId === 'string' && UUID_PATTERN.test(parsedMap.debugId.trim())
      ? parsedMap.debugId.trim().toLowerCase()
      : null;
    const debugId = existingCommentMatch?.[1]?.toLowerCase()
      || existingMapId
      || deriveDeterministicDebugId(assetContent);

    if (parsedMap.debugId !== debugId) {
      parsedMap.debugId = debugId;
      await writeFile(mapFile, JSON.stringify(parsedMap), 'utf8');
    }

    if (!existingCommentMatch) {
      const separator = assetContent.endsWith('\n') ? '' : '\n';
      await writeFile(assetFile, `${assetContent}${separator}${buildSentryDebugIdSnippet(debugId)}`, 'utf8');
    }

    debugIdsByFile[path.relative(resolvedDist, assetFile).replace(/\\/gu, '/')] = debugId;
    injectedCount += 1;
  }

  if (injectedCount < 1) {
    throw new Error(`No JavaScript/MJS bundles matched the emitted source maps in ${resolvedDist}.`);
  }

  return {
    mapFiles,
    injectedCount,
    debugIdsByFile,
  };
}

export async function copyAndRemoveSourcemaps({ distDir, mapFiles, saveSourcemapsDir } = {}) {
  const resolvedDist = path.resolve(distDir);
  const files = Array.isArray(mapFiles) ? mapFiles : await findMapFiles(resolvedDist);
  const trimmedSaveDir = typeof saveSourcemapsDir === 'string' ? saveSourcemapsDir.trim() : '';
  const resolvedSaveDir = trimmedSaveDir ? path.resolve(trimmedSaveDir) : null;

  if (resolvedSaveDir) {
    for (const mapFile of files) {
      const relativePath = path.relative(resolvedDist, mapFile);
      const destination = path.join(resolvedSaveDir, relativePath);
      await mkdir(path.dirname(destination), { recursive: true });
      await copyFile(mapFile, destination);
    }
  }

  for (const mapFile of files) {
    await unlink(mapFile);
  }

  return {
    removedCount: files.length,
    savedDir: resolvedSaveDir,
  };
}

const defaultRunNpx = (args, env) => {
  const executable = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const result = spawnSync(executable, args, {
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Sentry CLI sourcemap upload exited with code ${result.status ?? 'unknown'}.`);
  }
};

export function uploadSourcemapsWithSentryCli({
  sourcemapsDir,
  releaseSha,
  env = process.env,
  runCommand = defaultRunNpx,
} = {}) {
  const authToken = env?.SENTRY_AUTH_TOKEN?.trim() || '';
  const org = env?.SENTRY_ORG?.trim() || '';
  const project = env?.SENTRY_PROJECT?.trim() || '';
  if (!authToken || !org || !project) {
    return { uploaded: false, reason: 'unconfigured' };
  }
  if (!sourcemapsDir) {
    throw new Error('uploadSourcemapsWithSentryCli requires sourcemapsDir.');
  }

  const args = [
    '--yes',
    SENTRY_CLI_PACKAGE,
    'sourcemaps',
    'upload',
    '--org',
    org,
    '--project',
    project,
    ...(releaseSha ? ['--release', String(releaseSha)] : []),
    path.resolve(sourcemapsDir),
  ];

  runCommand(args, env);
  return { uploaded: true, org, project, releaseSha: releaseSha || null };
}
