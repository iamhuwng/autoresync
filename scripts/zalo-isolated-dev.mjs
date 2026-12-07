import { spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ZALO_AUTO_PORT_MAX,
  ZALO_AUTO_PORT_MIN,
  ZALO_AUTO_PORT_POOL,
  zaloDisposableDevelopmentEnv,
  zaloDisposableFirebaseProject,
  zaloNotificationWorkerOrigin,
} from './zalo-disposable-config.mjs';

export { ZALO_AUTO_PORT_MAX, ZALO_AUTO_PORT_MIN, ZALO_AUTO_PORT_POOL };
export const ZALO_BUILD_OUT_DIR = 'dist-zalo';
export const ZALO_VITE_MODE = 'zalo-spare';

const isWhitelistedZaloPort = value => /^[1-9]\d{0,4}$/u.test(String(value ?? ''))
  && Number(value) >= ZALO_AUTO_PORT_MIN
  && Number(value) <= ZALO_AUTO_PORT_MAX;

export function parseZaloDevArgs(argv) {
  const [operation, ...args] = argv;
  if (!['dev', 'build', 'preview'].includes(operation)) throw new Error('Choose dev, build, or preview.');
  if (operation === 'build') {
    if (args.length !== 0) throw new Error('Build does not accept a port or extra arguments.');
    return { operation, portSpec: null };
  }
  if (args.length === 0) return { operation, portSpec: String(ZALO_AUTO_PORT_MIN) };
  const validSpec = value => value === 'auto' || isWhitelistedZaloPort(value);
  if (args.length === 1 && validSpec(args[0])) {
    return { operation, portSpec: args[0] };
  }
  if (args.length === 2 && args[0] === '--port' && validSpec(args[1])) {
    return { operation, portSpec: args[1] };
  }
  throw new Error(`Use an isolated Zalo port (${ZALO_AUTO_PORT_MIN}-${ZALO_AUTO_PORT_MAX}) or auto, for example npm run dev:zalo -- --port 5194.`);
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

export async function allocateZaloFreePort(host = 'localhost', { pool = ZALO_AUTO_PORT_POOL, isPortFree } = {}) {
  if (!Array.isArray(pool) || pool.length === 0 || !pool.every(port => Number.isInteger(port) && port >= 1 && port <= 65535)) {
    throw new Error('Port pool must be a non-empty array of integers from 1 to 65535.');
  }
  const checkPort = isPortFree ?? (port => probePortFree(host, port));
  for (const port of pool) if (await checkPort(port)) return port;
  throw new Error(`All isolated Zalo localhost ports (${pool[0]}-${pool[pool.length - 1]}) are occupied. Stop an unused Zalo dev/preview server before starting another.`);
}

export async function resolveZaloPort(portSpec, allocator = allocateZaloFreePort) {
  if (portSpec === 'auto') {
    const port = await allocator();
    if (!Number.isInteger(port) || port < ZALO_AUTO_PORT_MIN || port > ZALO_AUTO_PORT_MAX) {
      throw new Error(`The port allocator returned a port outside the isolated Zalo range (${ZALO_AUTO_PORT_MIN}-${ZALO_AUTO_PORT_MAX}).`);
    }
    return port;
  }
  if (!isWhitelistedZaloPort(portSpec)) {
    throw new Error(`Port must be an isolated Zalo port (${ZALO_AUTO_PORT_MIN}-${ZALO_AUTO_PORT_MAX}) or auto.`);
  }
  return Number(portSpec);
}

export function buildZaloViteArgs(operation, resolvedPort) {
  const base = [operation, '--mode', ZALO_VITE_MODE, '--config', 'scripts/zalo-vite.config.mjs'];
  if (operation === 'build') {
    return [...base, '--outDir', ZALO_BUILD_OUT_DIR];
  }
  return [
    ...base,
    '--host', 'localhost',
    '--port', String(resolvedPort),
    '--strictPort',
    ...(operation === 'preview' ? ['--outDir', ZALO_BUILD_OUT_DIR] : []),
  ];
}

async function main(argv = process.argv.slice(2)) {
  const { operation, portSpec } = parseZaloDevArgs(argv);
  const repoRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
  const resolvedPort = operation === 'build' ? null : await resolveZaloPort(portSpec);
  const env = {
    ...zaloDisposableDevelopmentEnv(),
    ...(resolvedPort ? { LUYENTAP_ZALO_PORT: String(resolvedPort) } : {}),
  };
  const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
  const viteArgs = buildZaloViteArgs(operation, resolvedPort);
  if (operation === 'build') {
    console.log(`[zalo:build] Project: ${zaloDisposableFirebaseProject} | OutDir: ${ZALO_BUILD_OUT_DIR} | Worktree: ${repoRoot}`);
  } else {
    console.log(`[zalo:${operation}] Origin: http://localhost:${resolvedPort} | Project: ${zaloDisposableFirebaseProject} | Worker: ${zaloNotificationWorkerOrigin} | Worktree: ${repoRoot}`);
  }
  const result = spawnSync(process.execPath, [vite, ...viteArgs], {
    cwd: repoRoot, env, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { await main(); } catch (error) {
    console.error(`[zalo] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
