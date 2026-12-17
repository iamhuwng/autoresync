import { afterEach, expect, it, vi } from 'vitest';
import { createThcsGemmaWorker } from '../thcs-gemma-worker.js';

const makeWorker = () => createThcsGemmaWorker({
  firebaseVerifier: {
    verifyAuthorizationHeader: async (header: string | null) =>
      header === 'Bearer valid-token' ? { valid: true, uid: 'teacher-1' } : { valid: false },
  },
});

const aiRun = vi.fn();
const makeStubLedgerBinding = (
  records: Map<string, { value: string; metadata: Record<string, unknown> }>,
) => {
  const stub = {
    listKeys: async (isAdmin: boolean) => {
      const all = [...records.values()].map(({ metadata }) => metadata);
      return isAdmin
        ? all
        : all.filter((entry) => entry.isActive).map(({ id, provider }) => ({ id, provider }));
    },
    createKey: async ({ provider, label, key, createdBy }: { provider: string; label: string; key: string; createdBy: string }) => {
      const id = '11111111-1111-4111-8111-111111111111';
      const entry = {
        id,
        provider,
        label,
        key,
        keyPreview: `...${key.slice(-4)}`,
        isActive: true,
        createdAt: Date.now(),
        createdBy,
      };
      const { key: _k, ...metadata } = entry;
      records.set(`ai-key:${id}`, { value: JSON.stringify(entry), metadata });
      return { created: true, key: metadata };
    },
    getSwitches: async () => ({
      'groq/qwen3.8-27b': { disabled: false },
      'cf/gemma-4-26b-a4b-it': { disabled: false },
      'gemini/gemini-3.5-flash-lite': { disabled: false },
    }),
    acquire: async (provider: string, _model: string, _limits: unknown, keyId?: string) => {
      if (provider === 'workers-ai') return { keyId: 'account' };
      if (keyId) {
        const raw = records.get(`ai-key:${keyId}`);
        const entry = raw ? JSON.parse(raw.value) : null;
        if (!entry || entry.provider !== provider || !entry.isActive) {
          return { error: 'key_unavailable' };
        }
        return { keyId };
      }
      return { error: 'no_keys' };
    },
    report: async () => ({ cooldownUntil: Date.now() + 60_000, retryAfter: 60 }),
  };
  return {
    idFromName: () => 'global',
    get: () => stub,
  };
};

const env = {
  FIREBASE_DB_URL: 'https://example.firebaseio.test',
  AI: { run: aiRun },
  THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  aiRun.mockReset();
});

it('allows browser preflight for AI key management methods including X-Request-Id and rejects unknown headers', async () => {
  const worker = makeWorker();
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const response = await worker.fetch(new Request('https://worker.example/ai/keys', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'authorization,content-type,x-request-id',
      },
    }), env);
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain(method);
    expect(response.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('x-request-id');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  }

  const deniedHeader = await worker.fetch(new Request('https://worker.example/ai/run', {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:5173',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,x-evil-header',
    },
  }), env);
  expect(deniedHeader.status).toBe(403);

  const missingOrigin = await worker.fetch(new Request('https://worker.example/ai/health', {
    method: 'OPTIONS',
    headers: {
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,x-request-id',
    },
  }), env);
  expect(missingOrigin.status).toBe(403);
  expect(missingOrigin.headers.get('Vary')).toBe('Origin');
  expect(missingOrigin.headers.get('Cache-Control')).toBe('no-store');
  expect(missingOrigin.headers.get('Referrer-Policy')).toBe('no-referrer');
});

it('threads env into AI CORS helpers for spare localhost ports while locking production', async () => {
  const worker = makeWorker();
  const spareCorsEnv = {
    ...env,
    FIREBASE_PROJECT_ID: 'luyentap-pdf-qa-20261021',
    SPARE_ALLOWED_LOCALHOST_PORTS: '5173-5182',
  };

  const sparePreflight = await worker.fetch(new Request('https://worker.example/ai/run', {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:5178',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type,x-request-id',
    },
  }), spareCorsEnv);
  expect(sparePreflight.status).toBe(204);
  expect(sparePreflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5178');

  const prodPreflight = await worker.fetch(new Request('https://worker.example/ai/run', {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:5178',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  }), env);
  expect(prodPreflight.status).toBe(403);
});

it('allows AI preflight from the production custom domain', async () => {
  const response = await makeWorker().fetch(new Request('https://worker.example/ai/keys', {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://hocthem.net',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization, x-request-id',
    },
  }), env);

  expect(response.status).toBe(204);
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://hocthem.net');
});

it('retires legacy /thcs/gemma, /ai/gemini, and /ai/groq with 404 without invoking providers', async () => {
  const fetchSpy = vi.fn(async () => Response.json({ role: 'super_admin', status: 'active' }));
  vi.stubGlobal('fetch', fetchSpy);
  const keys = { get: vi.fn(), list: vi.fn(), put: vi.fn(), delete: vi.fn() };
  const aiEnv = {
    ...env,
    AI_QUOTA_LEDGER: makeStubLedgerBinding(new Map()),
    AI_KEYS: keys,
  };
  const worker = makeWorker();
  const headers = { Origin: 'http://localhost:5173', Authorization: 'Bearer valid-token', 'Content-Type': 'application/json' };

  const gemmaRes = await worker.fetch(new Request('https://worker.example/thcs/gemma', {
    method: 'POST',
    headers,
    body: JSON.stringify({ systemMessage: 'Restructure this test.', prompt: 'Question 1.' }),
  }), aiEnv);
  expect(gemmaRes.status).toBe(404);
  expect(await gemmaRes.json()).toEqual({ error: 'not_found' });
  expect(aiRun).not.toHaveBeenCalled();

  for (const path of ['/ai/gemini', '/ai/groq']) {
    for (const method of ['POST', 'GET']) {
      const res = await worker.fetch(new Request(`https://worker.example${path}`, {
        method,
        headers,
        ...(method === 'POST' ? { body: JSON.stringify({ keyId: '11111111-1111-4111-8111-111111111111' }) } : {}),
      }), aiEnv);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
  }
  expect(keys.get).not.toHaveBeenCalled();
});

it('locks GET /ai/keys to super_admin and never leaks raw provider secrets', async () => {
  const records = new Map<string, { value: string; metadata: Record<string, unknown> }>();
  const aiEnv = {
    ...env,
    AI_QUOTA_LEDGER: makeStubLedgerBinding(records),
    AI_KEYS: {
      list: async () => ({ list_complete: true, keys: [...records.values()].map(({ metadata }) => ({ metadata })) }),
      get: async (key: string) => JSON.parse(records.get(key)?.value ?? 'null'),
      put: async (key: string, value: string, options: { metadata: Record<string, unknown> }) => {
        records.set(key, { value, metadata: options.metadata });
      },
      delete: async (key: string) => { records.delete(key); },
    },
  };
  const worker = makeWorker();
  const baseHeaders = { Origin: 'http://localhost:5173', Authorization: 'Bearer valid-token', 'Content-Type': 'application/json' };

  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'super_admin', status: 'active' })));
  const add = await worker.fetch(new Request('https://worker.example/ai/keys', {
    method: 'POST', headers: baseHeaders,
    body: JSON.stringify({ provider: 'groq', label: 'Primary', key: 'groq-secret-value' }),
  }), aiEnv);
  expect(add.status).toBe(201);
  expect(JSON.stringify(await add.json())).not.toContain('groq-secret-value');

  const adminList = await worker.fetch(new Request('https://worker.example/ai/keys', { headers: baseHeaders }), aiEnv);
  expect(adminList.status).toBe(200);
  const adminBody = JSON.stringify(await adminList.json());
  expect(adminBody).not.toContain('groq-secret-value');
  expect(adminBody).toContain('Primary');

  for (const role of ['teacher', 'student']) {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role, status: 'active' })));
    const deniedList = await worker.fetch(new Request('https://worker.example/ai/keys', { headers: baseHeaders }), aiEnv);
    expect(deniedList.status).toBe(403);
    expect(await deniedList.json()).toEqual({ error: 'admin_required' });

    const deniedAdd = await worker.fetch(new Request('https://worker.example/ai/keys', {
      method: 'POST', headers: baseHeaders,
      body: JSON.stringify({ provider: 'gemini', label: 'Other', key: 'another-hidden-key' }),
    }), aiEnv);
    expect(deniedAdd.status).toBe(403);
    expect(await deniedAdd.json()).toEqual({ error: 'admin_required' });
  }
});

it('catches verifyAuthorizationHeader throws across all /ai/* routes with CORS-safe 503', async () => {
  const throwingWorker = createThcsGemmaWorker({
    firebaseVerifier: {
      verifyAuthorizationHeader: async () => {
        throw new Error('JWKS fetch failed');
      },
    },
  });
  const headers = {
    Origin: 'https://hocthem.net',
    Authorization: 'Bearer valid-token',
    'Content-Type': 'application/json',
    'X-Request-Id': 'req-auth-throw-1',
  };

  for (const [path, method, expectedBody] of [
    ['/ai/keys', 'GET', { error: 'ai_unavailable' }],
    ['/ai/health', 'GET', { error: 'ai_unavailable' }],
    ['/ai/run', 'POST', { error: 'unavailable', meta: { attempts: [] } }],
  ] as const) {
    const res = await throwingWorker.fetch(new Request(`https://worker.example${path}`, {
      method,
      headers,
      ...(method === 'POST' ? { body: '{}' } : {}),
    }), env);
    expect(res.status).toBe(503);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://hocthem.net');
    expect(res.headers.get('X-Request-Id')).toBe('req-auth-throw-1');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(await res.json()).toEqual(expectedBody);
  }
});

it('supports explicit keyless Spare Workers AI mode while failing closed on production or secret bindings', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'super_admin', status: 'active' })));
  const worker = makeWorker();
  const spareEnv = {
    ...env,
    FIREBASE_PROJECT_ID: 'luyentap-pdf-qa-20261021',
    SPARE_ALLOWED_LOCALHOST_PORTS: '5173-5182',
    AI_SPARE_KEYLESS_MODE: 'true',
    AI_QUOTA_LEDGER: makeStubLedgerBinding(new Map()),
  };
  const headers = {
    Origin: 'http://localhost:5177',
    Authorization: 'Bearer valid-token',
    'Content-Type': 'application/json',
  };

  const statusRes = await worker.fetch(new Request('https://worker.example/ai/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({ taskId: 'ai.status', input: {} }),
  }), spareEnv);
  expect(statusRes.status).toBe(200);
  expect(statusRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5177');
  expect(await statusRes.json()).toMatchObject({ available: true });

  const keysRes = await worker.fetch(new Request('https://worker.example/ai/keys', { headers }), spareEnv);
  expect(keysRes.status).toBe(503);
  expect(await keysRes.json()).toEqual({ error: 'ai_unavailable' });

  for (const invalidOverride of [
    { FIREBASE_PROJECT_ID: 'temp-a1437' },
    { GEMINI_RELAY_TOKEN: 'unexpected-secret' },
    { GEMINI_DIRECT: 'true' },
    { AI: undefined },
  ]) {
    const failed = await worker.fetch(new Request('https://worker.example/ai/run', {
      method: 'POST',
      headers: { ...headers, Origin: 'http://localhost:5173' },
      body: JSON.stringify({ taskId: 'ai.status', input: {} }),
    }), { ...spareEnv, ...invalidOverride });
    expect(failed.status).toBe(503);
  }
});
