import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createLocalAiGatewayServer } from '../local-ai-gateway.mjs';
import { getTask } from '../../cloudflare/src/ai-gateway/tasks/index.ts';

const projectId = 'demo-luyentap-local';

test('native Node strips and renders both shared Reading tasks used by the local gateway', () => {
  const text = 'READING PASSAGE 1\nĐề đọc có dấu.';
  for (const id of ['reading.passages', 'reading.questions']) {
    const task = getTask(id);
    assert.ok(task);
    assert.equal(task.requestedOutputTokens, 65_536);
    const input = task.validateInput({ text });
    assert.equal(input.ok, true);
    assert.ok(task.buildPrompt(input.value).user.includes(text));
  }
});

async function listen(t, server) {
  server.listen(0, 'localhost');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });
  return `localhost:${server.address().port}`;
}

function emulatorAuthorization(uid, role) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: uid,
    exp: Math.floor(Date.now() / 1_000) + 60,
    role,
  })).toString('base64url');
  return `Bearer ${header}.${claims}.`;
}

test('local gateway resolves emulator profiles and enforces super-admin access', async (t) => {
  const profiles = {
    student: { role: 'student' },
    teacher: { role: 'teacher' },
    admin: { role: 'super_admin' },
    disabled: { role: 'super_admin', disabled: true },
    reauth: { role: 'super_admin', forceReauth: true },
    blocked: { role: 'super_admin', status: 'blocked' },
    inactive: { role: 'super_admin', status: 'inactive' },
    suspended: { role: 'super_admin', status: 'suspended' },
  };
  const rtdb = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const uid = url.pathname.match(/^\/users\/([a-z]+)\.json$/u)?.[1];
    if (request.headers.authorization !== 'Bearer owner' || url.searchParams.get('ns') !== projectId || !uid) {
      response.writeHead(400).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(profiles[uid] ?? null));
  });
  const previousHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  process.env.FIREBASE_DATABASE_EMULATOR_HOST = await listen(t, rtdb);
  t.after(() => {
    if (previousHost === undefined) delete process.env.FIREBASE_DATABASE_EMULATOR_HOST;
    else process.env.FIREBASE_DATABASE_EMULATOR_HOST = previousHost;
  });
  const { server } = createLocalAiGatewayServer({ keys: [] });
  const gateway = `http://${await listen(t, server)}`;
  const request = (path, uid, { method = 'GET', body, role } = {}) => fetch(`${gateway}${path}`, {
    method,
    headers: { Authorization: emulatorAuthorization(uid, role), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  for (const uid of ['teacher', 'student', 'admin']) {
    const status = await request('/ai/run', uid, { method: 'POST', body: { taskId: 'ai.status', input: {} } });
    assert.equal(status.status, 200);
    const payload = await status.json();
    assert.deepEqual(payload, {
      available: false,
      checkedAt: payload.checkedAt,
      routes: { light: { available: false }, heavy: { available: false } },
    });
  }
  const badStatus = await request('/ai/run', 'teacher', { method: 'POST', body: { taskId: 'ai.status', input: { extra: 1 } } });
  assert.equal(badStatus.status, 400);
  assert.deepEqual(await badStatus.json(), { error: 'invalid_request', meta: { attempts: [] } });

  const corsAllowed = await fetch(`${gateway}/ai/run`, {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5174' },
  });
  assert.equal(corsAllowed.status, 204);
  assert.equal(corsAllowed.headers.get('access-control-allow-origin'), 'http://localhost:5174');
  assert.match(corsAllowed.headers.get('access-control-allow-headers') ?? '', /X-Request-Id/i);

  const corsRejected = await fetch(`${gateway}/ai/run`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(corsRejected.headers.get('access-control-allow-origin'), null);
  const modelId = 'groq/qwen3.8-27b';
  for (const [path, options] of [
    ['/ai/health', {}],
    ['/ai/switches', {}],
    ['/ai/switches', { method: 'PATCH', body: { modelId, disabled: true } }],
    ['/ai/keys/reconcile', { method: 'POST' }],
  ]) {
    for (const uid of ['student', 'teacher']) {
      const denied = await request(path, uid, options);
      assert.equal(denied.status, 403);
      assert.deepEqual(await denied.json(), { error: 'admin_required' });
    }
    const allowed = await request(path, 'admin', options);
    assert.equal(allowed.status, 200);
    await allowed.json();
  }

  for (const uid of ['disabled', 'reauth', 'blocked', 'inactive', 'suspended']) {
    const denied = await request('/ai/health', uid, { role: 'super_admin' });
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { error: 'account_disabled' });
  }

  const missing = await request('/ai/health', 'missing');
  assert.equal(missing.status, 401);
  await missing.json();
  const fallback = await request('/ai/health', 'missing', { role: 'super_admin' });
  assert.equal(fallback.status, 200);
  await fallback.json();
});

test('local gateway returns a 503 for legacy Gemini and Groq timeouts', async (t) => {
  const geminiId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const groqId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const { server } = createLocalAiGatewayServer({
    keys: [
      { id: geminiId, provider: 'gemini', key: 'fixture-gemini-key' },
      { id: groqId, provider: 'groq', key: 'fixture-groq-key' },
    ],
    authenticateFn: async () => ({ uid: 'teacher', role: 'teacher' }),
    fetchImpl: async () => { throw new DOMException('Fixture upstream timed out', 'TimeoutError'); },
  });
  const gateway = `http://${await listen(t, server)}`;
  for (const [provider, body] of [
    ['gemini', { keyId: geminiId, model: 'gemini-2.5-flash', prompt: 'Test' }],
    ['groq', { keyId: groqId, request: { model: 'qwen/qwen3.8-27b', messages: [{ role: 'user', content: 'Test' }] } }],
  ]) {
    const response = await fetch(`${gateway}/ai/${provider}`, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(2_000),
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'provider_unavailable' });
  }
});

test('local /ai/run rejects a serialized Gemini body over the relay cap before fetching', async (t) => {
  const task = {
    id: 'fixture.large', version: 1, roles: ['teacher'], route: 'heavy', responseFormat: 'json',
    minOutputTokens: 256, requestedOutputTokens: 1_024,
    validateInput: (value) => ({ ok: true, value }),
    buildPrompt: (input) => ({ system: 'Return JSON.', user: JSON.stringify(input) }),
  };
  let upstreamCalls = 0;
  const { server } = createLocalAiGatewayServer({
    keys: [{ id: 'fixture', provider: 'gemini', key: 'fixture-gemini-key' }],
    taskRegistry: { [task.id]: task },
    authenticateFn: async () => ({ uid: 'teacher', role: 'teacher' }),
    fetchImpl: async () => {
      upstreamCalls += 1;
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{}' }] } }] });
    },
  });
  const gateway = `http://${await listen(t, server)}`;
  const body = JSON.stringify({ taskId: task.id, input: { text: '"'.repeat(81_000) } });
  assert.ok(Buffer.byteLength(body) < 180_000);

  const response = await fetch(`${gateway}/ai/run`, { method: 'POST', body });

  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), {
    error: 'too_large', meta: { attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'too_large' }] },
  });
  assert.equal(upstreamCalls, 0);
});

test('qualification upload targets a private Workers AI gateway with an independent SQLite ledger', () => {
  const config = name => JSON.parse(readFileSync(new URL(`../../cloudflare/wrangler.${name}.jsonc`, import.meta.url), 'utf8'));
  const production = config('thcs-gemma');
  const qa = production.env.qualification;
  const upload = config('qualification');
  assert.deepEqual(upload.services.find(item => item.binding === 'THCS_GEMMA'), {
    binding: 'THCS_GEMMA', service: qa.name,
  });
  assert.equal(qa.name, 'thcs-gemma-qualification');
  assert.notEqual(qa.name, production.name);
  assert.equal(qa.workers_dev, false);
  assert.equal(qa.vars.AI_LISTENING_ONLY, 'true');
  assert.equal(qa.vars.FIREBASE_PROJECT_ID, upload.vars.FIREBASE_PROJECT_ID);
  assert.equal(qa.vars.FIREBASE_DB_URL, upload.vars.FIREBASE_DB_URL);
  assert.deepEqual(qa.kv_namespaces, []);
  assert.equal(qa.ai.binding, 'AI');
  assert.deepEqual(qa.durable_objects.bindings, [{ name: 'AI_QUOTA_LEDGER', class_name: 'AiQuotaLedger' }]);
  assert.ok(production.migrations.some(m => m.new_sqlite_classes.includes('AiQuotaLedger')));
  assert.equal(qa.ratelimits[0].name, 'THCS_RATE_LIMITER');
  assert.equal(qa.ratelimits[0].namespace_id, upload.ratelimits[0].namespace_id);
  assert.notEqual(qa.ratelimits[0].namespace_id, production.ratelimits[0].namespace_id);
});

test('local /ai/run permits multimodal listening.pdf_ocr payloads up to 300 KB while keeping 180 KB cap for text tasks', async (t) => {
  let capturedGeminiBody = null;
  const { server } = createLocalAiGatewayServer({
    keys: [{ id: 'fixture-gem', provider: 'gemini', key: 'fixture-gemini-key' }],
    authenticateFn: async () => ({ uid: 'teacher', role: 'teacher' }),
    fetchImpl: async (_url, init) => {
      capturedGeminiBody = JSON.parse(String(init?.body ?? '{}'));
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'PART 1\n1. Name: ___' }] } }],
      });
    },
  });
  const gateway = `http://${await listen(t, server)}`;

  const ocrBody = JSON.stringify({
    taskId: 'listening.pdf_ocr',
    input: {
      pageNumber: 1,
      totalPages: 2,
      mimeType: 'image/jpeg',
      imageBase64: 'A'.repeat(200_000),
    },
  });
  assert.ok(Buffer.byteLength(ocrBody) > 180_000 && Buffer.byteLength(ocrBody) < 300_000);
  const ocrRes = await fetch(`${gateway}/ai/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: ocrBody,
  });
  assert.equal(ocrRes.status, 200);
  const ocrJson = await ocrRes.json();
  assert.equal(ocrJson.text, 'PART 1\n1. Name: ___');
  assert.equal(capturedGeminiBody?.contents?.[0]?.parts?.[1]?.inlineData?.mimeType, 'image/jpeg');

  const oversizedText = JSON.stringify({
    taskId: 'listening.import',
    input: { partNumber: 1, sourceText: 'X'.repeat(185_000) },
  });
  const textRes = await fetch(`${gateway}/ai/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: oversizedText,
  });
  assert.equal(textRes.status, 413);
  assert.deepEqual(await textRes.json(), { error: 'too_large', meta: { attempts: [] } });
});
