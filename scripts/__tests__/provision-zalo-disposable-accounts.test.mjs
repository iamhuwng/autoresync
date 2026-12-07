import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseZaloProvisionArgs,
  provisionZaloDisposableAccounts,
  ZALO_DISPOSABLE_ACCOUNTS,
} from '../provision-zalo-disposable-accounts.mjs';
import { zaloDisposableFirebaseProject } from '../zalo-disposable-config.mjs';

test('zalo disposable account provisioner hard-refuses production and shared spare projects', async () => {
  assert.deepEqual(parseZaloProvisionArgs([]), { project: zaloDisposableFirebaseProject, json: false });
  assert.deepEqual(parseZaloProvisionArgs(['--project', zaloDisposableFirebaseProject, '--json']), {
    project: zaloDisposableFirebaseProject,
    json: true,
  });
  assert.throws(() => parseZaloProvisionArgs(['--project', 'temp-a1437']), /forbidden/u);
  assert.throws(() => parseZaloProvisionArgs(['--project', 'luyentap-pdf-qa-20261021']), /forbidden/u);
  await assert.rejects(provisionZaloDisposableAccounts({ project: 'temp-a1437' }), /forbidden/u);
  await assert.rejects(provisionZaloDisposableAccounts({ project: 'luyentap-pdf-qa-20261021' }), /forbidden/u);
});

test('zalo disposable account provisioner creates missing auth accounts and seeds RTDB profiles on disposable project', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body) });
    if (url.endsWith('/accounts:update')) {
      return new Response(JSON.stringify({ error: { message: 'USER_NOT_FOUND' } }), { status: 400 });
    }
    if (url.endsWith('/accounts:batchCreate')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const result = await provisionZaloDisposableAccounts({}, {
    fetchImpl,
    getAccessToken: async () => 'fake-token',
  });

  assert.equal(result.status, 'PROVISIONED');
  assert.equal(result.project, zaloDisposableFirebaseProject);
  assert.equal(result.accounts.length, ZALO_DISPOSABLE_ACCOUNTS.length);
  assert.equal(result.accounts.every(account => account.authOperation === 'created'), true);
  assert.equal(
    calls.every(call => !call.url.includes('temp-a1437') && !call.url.includes('luyentap-pdf-qa-20261021')),
    true,
  );
  assert.equal(
    calls.filter(call => call.method === 'PATCH').length,
    ZALO_DISPOSABLE_ACCOUNTS.length,
  );
});
