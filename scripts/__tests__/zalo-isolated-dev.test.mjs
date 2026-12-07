import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import {
  allocateZaloFreePort,
  buildZaloViteArgs,
  parseZaloDevArgs,
  resolveZaloPort,
  ZALO_AUTO_PORT_POOL,
  ZALO_BUILD_OUT_DIR,
  ZALO_VITE_MODE,
} from '../zalo-isolated-dev.mjs';

test('zalo isolated dev accepts 5193-5196 and auto while rejecting shared spare ports 5173-5182', async () => {
  assert.deepEqual(parseZaloDevArgs(['dev']), { operation: 'dev', portSpec: '5193' });
  assert.deepEqual(parseZaloDevArgs(['dev', '5194']), { operation: 'dev', portSpec: '5194' });
  assert.deepEqual(parseZaloDevArgs(['preview', '--port', '5196']), { operation: 'preview', portSpec: '5196' });
  assert.deepEqual(parseZaloDevArgs(['dev', '--port', 'auto']), { operation: 'dev', portSpec: 'auto' });
  assert.deepEqual(parseZaloDevArgs(['build']), { operation: 'build', portSpec: null });

  assert.equal(await resolveZaloPort('5193'), 5193);
  assert.equal(await resolveZaloPort('5194'), 5194);
  assert.equal(await resolveZaloPort('auto', async () => 5195), 5195);

  for (const argv of [
    ['dev', '--port'],
    ['dev', '--port', '5173'],
    ['dev', '--port', '5174'],
    ['dev', '--port', '5182'],
    ['dev', '--port', '5192'],
    ['dev', '--port', '5197'],
    ['dev', '--port', '05193'],
    ['build', '--port', '5193'],
    ['unknown'],
  ]) {
    assert.throws(() => parseZaloDevArgs(argv));
  }

  await assert.rejects(resolveZaloPort('auto', async () => 5173), /5193-5196/u);
  for (const invalid of ['5173', '5174', '5192', '5197', '0']) {
    await assert.rejects(resolveZaloPort(invalid), /5193-5196/u);
  }
});

test('zalo isolated dev builds isolated Vite arguments using dist-zalo and zalo-spare mode', () => {
  assert.deepEqual(buildZaloViteArgs('dev', 5193), [
    'dev', '--mode', ZALO_VITE_MODE, '--config', 'scripts/zalo-vite.config.mjs',
    '--host', 'localhost', '--port', '5193', '--strictPort',
  ]);
  assert.deepEqual(buildZaloViteArgs('build', null), [
    'build', '--mode', ZALO_VITE_MODE, '--config', 'scripts/zalo-vite.config.mjs',
    '--outDir', ZALO_BUILD_OUT_DIR,
  ]);
  assert.deepEqual(buildZaloViteArgs('preview', 5194), [
    'preview', '--mode', ZALO_VITE_MODE, '--config', 'scripts/zalo-vite.config.mjs',
    '--host', 'localhost', '--port', '5194', '--strictPort', '--outDir', ZALO_BUILD_OUT_DIR,
  ]);
});

test('zalo isolated dev allocates a free port from 5193-5196 and skips occupied ports', async () => {
  const port = await allocateZaloFreePort();
  assert.equal(ZALO_AUTO_PORT_POOL.includes(port), true);

  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: 'localhost', port: 0, exclusive: true }, resolve);
  });
  const occupiedPort = server.address().port;
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen({ host: 'localhost', port: 0, exclusive: true }, resolve);
  });
  const freePort = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  try {
    assert.equal(await allocateZaloFreePort('localhost', { pool: [occupiedPort, freePort] }), freePort);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }

  await assert.rejects(
    allocateZaloFreePort('localhost', { isPortFree: async () => false }),
    /isolated Zalo localhost ports \(5193-5196\) are occupied/u,
  );
});
