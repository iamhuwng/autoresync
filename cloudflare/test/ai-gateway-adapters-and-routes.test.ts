import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createThcsGemmaWorker } from '../thcs-gemma-worker.js';
import {
  classifyGeminiHttpError,
  classifyGroqHttpError,
  classifyWorkersAiError,
  createProviderInvoker,
} from '../src/ai-gateway/adapters.ts';
import { INBOUND_MAX_BYTES, models } from '../src/ai-gateway/tasks/routing.ts';
import type { TaskDefinition } from '../src/ai-gateway/tasks/types.ts';

interface WorkerTestEnv {
  AI_KEYS: {
    list(options?: { prefix?: string; limit?: number }): Promise<{ keys: Array<{ name: string }> }>;
    get(key: string, type?: 'json'): Promise<unknown>;
    put(key: string, value: string, options?: { metadata?: Record<string, unknown> }): Promise<void>;
    delete(key: string): Promise<void>;
  };
  AI_QUOTA_LEDGER: {
    idFromName(name: string): unknown;
    get(id: unknown): {
      setSwitch(id: string, disabled: boolean): Promise<unknown>;
      createKey(input: unknown): Promise<{ created: boolean; key: { id: string } }>;
      updateKey(id: string, input: { isActive: boolean }): Promise<unknown>;
      report(pool: unknown, outcome: string, retryAfter?: number): Promise<unknown>;
      acquire(provider: string, model: string, limits?: unknown, keyId?: string): Promise<unknown>;
      getHealth(): Promise<{ pools: Array<Record<string, unknown>> }>;
    };
  };
}

const cfEnv = env as unknown as WorkerTestEnv;

const sampleTask: TaskDefinition<{ text: string }> = {
  id: 'demo.echo',
  version: 2,
  roles: ['teacher', 'super_admin'],
  route: 'light',
  responseFormat: 'json',
  minOutputTokens: 256,
  requestedOutputTokens: 1_024,
  validateInput: (raw) => {
    if (raw && typeof raw === 'object' && typeof (raw as { text?: unknown }).text === 'string') {
      return { ok: true, value: { text: (raw as { text: string }).text } };
    }
    return { ok: false, message: 'text required' };
  },
  buildPrompt: (input) => ({ system: 'Return JSON.', user: input.text }),
};

let ledgerSeq = 0;
function makeIsolatedLedgerBinding() {
  ledgerSeq += 1;
  const uniqueName = `routes-test-${Date.now()}-${ledgerSeq}`;
  return {
    idFromName: () => cfEnv.AI_QUOTA_LEDGER.idFromName(uniqueName),
    get: (id: unknown) => cfEnv.AI_QUOTA_LEDGER.get(id),
    stub: () => cfEnv.AI_QUOTA_LEDGER.get(cfEnv.AI_QUOTA_LEDGER.idFromName(uniqueName)),
  };
}

beforeEach(async () => {
  const list = await cfEnv.AI_KEYS.list({ prefix: 'ai-key:', limit: 100 });
  for (const item of list.keys) {
    await cfEnv.AI_KEYS.delete(item.name);
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Provider adapters (§5.4)', () => {
  it('accepts native Workers AI { response } payloads, blocks choices missing finish_reason stop, classifies malformed JSON, and enforces timeout', async () => {
    const invokeNative = createProviderInvoker({
      aiBinding: { run: async () => ({ response: 'Completed native text', usage: { prompt_tokens: 12, completion_tokens: 5 } }) },
    });
    expect(await invokeNative({
      model: models['cf/gemma-4-26b-a4b-it'],
      apiKey: null,
      prompt: { system: '', user: 'Test' },
      responseFormat: 'text',
      maxOutputTokens: 256,
    })).toEqual({
      ok: true,
      finish: 'stop',
      text: 'Completed native text',
      usage: { promptTokens: 12, completionTokens: 5 },
    });

    const invokeUnfinishedChoice = createProviderInvoker({
      aiBinding: { run: async () => ({ choices: [{ message: { content: 'Unfinished text' } }] }) },
    });
    expect(await invokeUnfinishedChoice({
      model: models['cf/gemma-4-26b-a4b-it'],
      apiKey: null,
      prompt: { system: '', user: 'Test' },
      responseFormat: 'text',
      maxOutputTokens: 256,
    })).toEqual({ ok: true, finish: 'blocked', text: 'Unfinished text' });

    const invokeMalformedWorkersAi = createProviderInvoker({
      aiBinding: { run: async () => 'not-an-object' },
    });
    expect(await invokeMalformedWorkersAi({
      model: models['cf/gemma-4-26b-a4b-it'],
      apiKey: null,
      prompt: { system: '', user: 'Test' },
      responseFormat: 'text',
      maxOutputTokens: 256,
    })).toEqual({ ok: false, kind: 'invalid_provider_output' });

    const invokeWorkersAiTimeout = createProviderInvoker({
      aiBinding: { run: () => new Promise(() => undefined) },
      timeoutMs: 25,
    });
    expect(await invokeWorkersAiTimeout({
      model: models['cf/gemma-4-26b-a4b-it'],
      apiKey: null,
      prompt: { system: '', user: 'Test' },
      responseFormat: 'text',
      maxOutputTokens: 256,
    })).toEqual({ ok: false, kind: 'timeout' });

    const invokeMalformedGemini = createProviderInvoker({
      geminiRelayToken: 'relay-secret',
      fetchImpl: (async () => new Response('<html>502 Bad Gateway</html>', { status: 200 })) as typeof fetch,
    });
    expect(await invokeMalformedGemini({
      model: models['gemini/gemini-3.5-flash-lite'],
      apiKey: 'gemini-key',
      prompt: { system: '', user: 'Test' },
      responseFormat: 'json',
      maxOutputTokens: 256,
    })).toEqual({ ok: false, kind: 'invalid_provider_output' });

    const invokeMalformedGroq = createProviderInvoker({
      fetchImpl: (async () => new Response('not-json', { status: 200 })) as typeof fetch,
    });
    expect(await invokeMalformedGroq({
      model: models['groq/qwen3.8-27b'],
      apiKey: 'groq-key',
      prompt: { system: '', user: 'Test' },
      responseFormat: 'json',
      maxOutputTokens: 256,
    })).toEqual({ ok: false, kind: 'invalid_provider_output' });
  });

  it('classifies Gemini 400 API_KEY_INVALID as auth BEFORE generic 400 -> config_error, and distinguishes relay errors', () => {
    expect(
      classifyGeminiHttpError(
        400,
        new Headers(),
        JSON.stringify({
          error: {
            code: 400,
            message: 'API key not valid.',
            status: 'INVALID_ARGUMENT',
            details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }],
          },
        }),
        true,
      ),
    ).toEqual({ kind: 'auth' });

    expect(
      classifyGeminiHttpError(
        400,
        new Headers(),
        JSON.stringify({
          error: {
            code: 400,
            message: 'The input token count exceeds the maximum number of tokens allowed (1048576).',
            status: 'INVALID_ARGUMENT',
          },
        }),
        true,
      ),
    ).toEqual({ kind: 'too_large' });

    expect(
      classifyGeminiHttpError(
        400,
        new Headers(),
        JSON.stringify({ error: { code: 400, message: 'Unknown field foo', status: 'INVALID_ARGUMENT' } }),
        true,
      ),
    ).toEqual({ kind: 'config_error' });

    // Relay 401/400/404 -> config_error (NOT auth!)
    expect(classifyGeminiHttpError(401, new Headers(), JSON.stringify({ error: 'unauthorized' }), true)).toEqual({
      kind: 'config_error',
    });
    expect(classifyGeminiHttpError(404, new Headers(), JSON.stringify({ error: 'not_found' }), true)).toEqual({
      kind: 'config_error',
    });
    expect(classifyGeminiHttpError(413, new Headers(), JSON.stringify({ error: 'request_too_large' }), true)).toEqual({
      kind: 'too_large',
    });
    expect(classifyGeminiHttpError(504, new Headers(), JSON.stringify({ error: 'provider_timeout' }), true)).toEqual({
      kind: 'timeout',
    });

    // Gemini 429 RetryInfo vs daily PerDay
    expect(
      classifyGeminiHttpError(
        429,
        new Headers(),
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '42.2s' }],
          },
        }),
        true,
      ),
    ).toEqual({ kind: 'rate_limited', retryAfter: 43 });

    expect(
      classifyGeminiHttpError(
        429,
        new Headers(),
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            details: [{
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }],
            }],
          },
        }),
        true,
      ),
    ).toEqual({ kind: 'daily_exhausted' });
  });

  it('uses the structured Gemini quota window even when the error message says limit: 0', () => {
    const body = JSON.stringify({ error: {
      status: 'RESOURCE_EXHAUSTED',
      message: 'Quota exceeded, limit: 0',
      details: [
        { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [
          { quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' },
        ] },
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '35s' },
      ],
    } });
    expect(classifyGeminiHttpError(429, new Headers(), body, true)).toEqual({
      kind: 'rate_limited', retryAfter: 35,
    });
  });

  it('treats an invalid Gemini output token setting as configuration failure', () => {
    const body = JSON.stringify({ error: {
      status: 'INVALID_ARGUMENT',
      message: 'For this prompt, the requested maxOutputTokens exceeds the maximum allowed value of 8192.',
    } });
    expect(classifyGeminiHttpError(400, new Headers(), body, true)).toEqual({ kind: 'config_error' });
  });

  it('classifies Workers AI request-too-large errors from structured codes and thrown messages', () => {
    expect(classifyWorkersAiError({ code: 3006 })).toEqual({ kind: 'too_large' });
    expect(classifyWorkersAiError(new Error('AiError: 3006: Request is too large'))).toEqual({ kind: 'too_large' });
  });

  it('classifies Groq and Workers AI errors accurately and sends X-Gemini-Model header on Gemini relay', async () => {
    expect(
      classifyGroqHttpError(400, new Headers(), JSON.stringify({ error: { code: 'json_validate_failed' } })),
    ).toEqual({ kind: 'invalid_provider_output' });
    expect(classifyGroqHttpError(413, new Headers(), '{}')).toEqual({ kind: 'too_large' });
    expect(classifyGroqHttpError(401, new Headers(), '{}')).toEqual({ kind: 'auth' });
    expect(
      classifyGroqHttpError(
        429,
        new Headers({ 'retry-after': '18', 'x-ratelimit-remaining-requests': '0' }),
        '{}',
      ),
    ).toEqual({ kind: 'daily_exhausted', retryAfter: 18 });
    expect(
      classifyGroqHttpError(429, new Headers({ 'retry-after': '12' }), '{}'),
    ).toEqual({ kind: 'rate_limited', retryAfter: 12 });

    expect(classifyWorkersAiError(new Error('AiError: 3036 daily free allocation exceeded'))).toEqual({
      kind: 'daily_exhausted',
    });

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.headers).toEqual(
        expect.objectContaining({
          Authorization: 'Bearer relay-secret',
          'X-Provider-Key': 'gemini-key',
          'X-Gemini-Model': 'gemini-3.5-flash-lite',
        }),
      );
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"ok":true}' }] } }],
      });
    });

    const invoke = createProviderInvoker({
      fetchImpl: fetchMock as unknown as typeof fetch,
      geminiRelayToken: 'relay-secret',
    });
    const res = await invoke({
      model: models['gemini/gemini-3.5-flash-lite'],
      apiKey: 'gemini-key',
      prompt: { system: 'sys', user: 'hi' },
      responseFormat: 'json',
      maxOutputTokens: 2048,
    });
    expect(res).toEqual({ ok: true, finish: 'stop', text: '{"ok":true}' });

    const thoughtFetch = vi.fn(async () => Response.json({
      candidates: [{
        finishReason: 'STOP',
        content: {
          parts: [
            { thought: true, text: 'Internal reasoning draft' },
            { text: '{"passages":[]}' },
          ],
        },
      }],
    }));
    const invokeWithThought = createProviderInvoker({
      fetchImpl: thoughtFetch as unknown as typeof fetch,
      geminiRelayToken: 'relay-secret',
    });
    const thoughtRes = await invokeWithThought({
      model: models['gemini/gemini-3.5-flash-lite'],
      apiKey: 'gemini-key',
      prompt: { system: '', user: 'hi' },
      responseFormat: 'json',
      maxOutputTokens: 2048,
    });
    expect(thoughtRes).toEqual({ ok: true, finish: 'stop', text: '{"passages":[]}' });
  });
});

describe('Worker shell boundaries, /ai/run, admin routes, and legacy ledger wiring', () => {
  const makeWorker = () =>
    createThcsGemmaWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: async (header: string | null) =>
          header === 'Bearer valid-token' ? { valid: true, uid: 'user-1' } : { valid: false },
      },
      taskRegistry: { [sampleTask.id]: sampleTask },
    });

  const baseHeaders = {
    Origin: 'http://localhost:5173',
    Authorization: 'Bearer valid-token',
    'Content-Type': 'application/json',
  };

  it.each(['teacher', 'student', 'super_admin'])('reports sanitized non-generative light and heavy status for %s without consuming rate-limit quota', async role => {
    const ledger = makeIsolatedLedgerBinding();
    const stub = ledger.stub();
    const run = vi.fn();
    const rateLimitSpy = vi.fn(async () => ({ success: false }));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role })));
    const worker = makeWorker();
    const status = async () => {
      const response = await worker.fetch(new Request('https://worker.example/ai/run', {
        method: 'POST', headers: baseHeaders, body: JSON.stringify({ taskId: 'ai.status', input: {} }),
      }), {
        FIREBASE_DB_URL: 'https://firebase.example', AI: { run }, AI_KEYS: cfEnv.AI_KEYS,
        AI_QUOTA_LEDGER: ledger, THCS_RATE_LIMITER: { limit: rateLimitSpy },
      });
      expect(response.status).toBe(200);
      return response.json();
    };
    const id = 'cf/gemma-4-26b-a4b-it';
    await stub.setSwitch('groq/qwen3.8-27b', true);
    expect(await status()).toEqual({
      available: true,
      checkedAt: expect.any(Number),
      routes: { light: { available: true }, heavy: { available: false } },
    });
    expect(rateLimitSpy).not.toHaveBeenCalled();
    expect((await stub.getHealth()).pools).toHaveLength(0);
    await stub.setSwitch(id, true);
    expect(await status()).toEqual({
      available: false,
      checkedAt: expect.any(Number),
      routes: { light: { available: false }, heavy: { available: false } },
    });
    await stub.setSwitch(id, false);
    await stub.report({ provider: 'workers-ai', keyId: 'account', model: models[id].providerModel }, 'rate_limited', 60);
    expect(await status()).toEqual({
      available: false,
      checkedAt: expect.any(Number),
      shortestCooldownRemaining: expect.any(Number),
      routes: {
        light: { available: false, shortestCooldownRemaining: expect.any(Number) },
        heavy: { available: false },
      },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('treats Gemini as unconfigured in ai.status when GEMINI_RELAY_URL is invalid and GEMINI_DIRECT is off', async () => {
    const ledgerBinding = makeIsolatedLedgerBinding();
    const stub = ledgerBinding.stub();
    await stub.createKey({
      provider: 'gemini',
      label: 'Relay URL Check',
      key: 'AIzaSyInvalidRelayStatusCheck01',
      createdBy: 'admin',
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'teacher' })));
    const worker = makeWorker();

    const invalidRelayResp = await worker.fetch(new Request('https://worker.example/ai/run', {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify({ taskId: 'ai.status', input: {} }),
    }), {
      FIREBASE_DB_URL: 'https://firebase.example',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
      GEMINI_RELAY_TOKEN: 'relay-secret',
      GEMINI_RELAY_URL: 'http://insecure.example/relay',
    });
    expect(invalidRelayResp.status).toBe(200);
    expect(await invalidRelayResp.json()).toEqual({
      available: false,
      checkedAt: expect.any(Number),
      routes: { light: { available: false }, heavy: { available: false } },
    });

    const directOverrideResp = await worker.fetch(new Request('https://worker.example/ai/run', {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify({ taskId: 'ai.status', input: {} }),
    }), {
      FIREBASE_DB_URL: 'https://firebase.example',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
      GEMINI_DIRECT: 'true',
      GEMINI_RELAY_URL: 'http://insecure.example/relay',
    });
    expect(directOverrideResp.status).toBe(200);
    expect(await directOverrideResp.json()).toEqual({
      available: true,
      checkedAt: expect.any(Number),
      routes: { light: { available: true }, heavy: { available: true } },
    });
  });

  it('allows deactivating a key when KV secret is missing while blocking re-activation with 503', async () => {
    const ledgerBinding = makeIsolatedLedgerBinding();
    const stub = ledgerBinding.stub();
    const { key } = await stub.createKey({
      provider: 'gemini', label: 'Propagation check', key: 'fixture-propagation-key', createdBy: 'admin',
    });
    await cfEnv.AI_KEYS.delete(`ai-key:${key.id}`);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'super_admin' })));
    const worker = makeWorker();
    const workerEnv = {
      FIREBASE_DB_URL: 'https://firebase.example',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
    };
    const deactivateResponse = await worker.fetch(new Request(`https://worker.example/ai/keys/${key.id}`, {
      method: 'PATCH', headers: baseHeaders, body: JSON.stringify({ isActive: false }),
    }), workerEnv);
    expect(deactivateResponse.status).toBe(200);
    expect(await deactivateResponse.json()).toMatchObject({ key: { id: key.id, isActive: false } });

    const reactivateResponse = await worker.fetch(new Request(`https://worker.example/ai/keys/${key.id}`, {
      method: 'PATCH', headers: baseHeaders, body: JSON.stringify({ isActive: true }),
    }), workerEnv);
    expect(reactivateResponse.status).toBe(503);
    expect(await reactivateResponse.json()).toEqual({ error: 'ai_unavailable' });

    const list = await worker.fetch(new Request('https://worker.example/ai/keys', { headers: baseHeaders }), workerEnv);
    expect(await list.json()).toMatchObject({ keys: [{ id: key.id, isActive: false }] });
  });

  it('envelopes wrong methods and dependency rejections on /ai/run', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'teacher' })));
    const worker = makeWorker();
    const getSwitches = vi.fn(async () => { throw new Error('Fixture ledger is not available'); });
    const workerEnv = {
      FIREBASE_DB_URL: 'https://firebase.example',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: { idFromName: () => 'fixture', get: () => ({ getSwitches }) },
    };
    const wrongMethod = await worker.fetch(new Request('https://worker.example/ai/run', { headers: baseHeaders }), workerEnv);
    expect(wrongMethod.status).toBe(405);
    expect(await wrongMethod.json()).toEqual({ error: 'invalid_request', meta: { attempts: [] } });

    const call = new Request('https://worker.example/ai/run', {
      method: 'POST', headers: baseHeaders, body: JSON.stringify({ taskId: sampleTask.id, input: { text: 'Test' } }),
    });
    const unavailable = { error: 'unavailable', meta: { attempts: [] } };
    const rpcFailure = await worker.fetch(call.clone(), workerEnv);
    expect(rpcFailure.status).toBe(503);
    expect(await rpcFailure.json()).toEqual(unavailable);
    expect(getSwitches).toHaveBeenCalledOnce();

    const unavailableAuth = createThcsGemmaWorker({
      firebaseVerifier: { verifyAuthorizationHeader: async () => { throw new Error('Fixture verifier is not available'); } },
    });
    const authFailure = await unavailableAuth.fetch(call, workerEnv);
    expect(authFailure.status).toBe(503);
    expect(await authFailure.json()).toEqual(unavailable);
  });

  it('preserves a recorded attempt in the response when a post-dispatch ledger RPC rejects', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.startsWith('https://firebase.example')
      ? Response.json({ role: 'teacher' })
      : Response.json({ error: { status: 'RESOURCE_EXHAUSTED' } }, { status: 429 })));
    const worker = makeWorker();
    const workerEnv = {
      FIREBASE_DB_URL: 'https://firebase.example',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      GEMINI_RELAY_TOKEN: 'fixture-relay-token',
      AI_KEYS: { get: async () => ({ provider: 'gemini', key: 'fixture-gemini-key' }) },
      AI_QUOTA_LEDGER: { idFromName: () => 'fixture', get: () => ({
        acquire: async () => ({ keyId: 'fixture' }),
        getSwitches: async () => ({
          'groq/qwen3.8-27b': { disabled: true }, 'cf/gemma-4-26b-a4b-it': { disabled: true },
        }),
        report: async () => { throw new Error('Fixture ledger is not available'); },
      }) },
    };
    const response = await worker.fetch(new Request('https://worker.example/ai/run', {
      method: 'POST', headers: baseHeaders, body: JSON.stringify({ taskId: sampleTask.id, input: { text: 'Test' } }),
    }), workerEnv);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: 'unavailable',
      meta: { attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'rate_limited' }] },
    });
  });

  it.each(['missing_project_id', 'jwks_unavailable', 'invalid_token'])(
    'handles Firebase verifier result %s on /ai/run and admin routes with 503 on runtime failures', async (reason) => {
      const worker = createThcsGemmaWorker({
        firebaseVerifier: { verifyAuthorizationHeader: async () => ({ valid: false, reason }) },
      });
      const request = (path: string, method = 'POST') => new Request(`https://worker.example${path}`, {
        method, headers: baseHeaders, ...(method === 'POST' ? { body: '{}' } : {}),
      });
      const invalidToken = reason === 'invalid_token';
      const result = await worker.fetch(request('/ai/run'), {});
      expect(result.status).toBe(invalidToken ? 401 : 503);
      expect(await result.json()).toEqual({ error: invalidToken ? 'denied' : 'unavailable', meta: { attempts: [] } });

      const admin = await worker.fetch(request('/ai/health', 'GET'), {});
      expect(admin.status).toBe(invalidToken ? 401 : 503);
      expect(await admin.json()).toEqual({ error: invalidToken ? 'Unauthorized' : 'ai_unavailable' });
    },
  );

  it('preserves shell errors on admin routes while emitting /ai/run envelopes strictly on /ai/run', async () => {
    const worker = makeWorker();
    const ledgerBinding = makeIsolatedLedgerBinding();
    const baseEnv = {
      FIREBASE_DB_URL: 'https://example.firebaseio.test',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
    };

    // 1. Unauthenticated -> /ai/run gets { error: 'denied', meta: { attempts: [] } }, admin routes get { error: 'Unauthorized' }.
    const runUnauth = await worker.fetch(
      new Request('https://worker.example/ai/run', { method: 'POST', headers: { Origin: 'http://localhost:5173' } }),
      baseEnv,
    );
    expect(runUnauth.status).toBe(401);
    expect(await runUnauth.json()).toEqual({ error: 'denied', meta: { attempts: [] } });

    const adminUnauth = await worker.fetch(
      new Request('https://worker.example/ai/health', { method: 'GET', headers: { Origin: 'http://localhost:5173' } }),
      baseEnv,
    );
    expect(adminUnauth.status).toBe(401);
    expect(await adminUnauth.json()).toEqual({ error: 'Unauthorized' });

    // 2. Profile unavailable
    vi.stubGlobal('fetch', vi.fn(async () => new Response('err', { status: 500 })));
    const runProf = await worker.fetch(
      new Request('https://worker.example/ai/run', { method: 'POST', headers: baseHeaders, body: '{}' }),
      baseEnv,
    );
    expect(runProf.status).toBe(503);
    expect(await runProf.json()).toEqual({ error: 'unavailable', meta: { attempts: [] } });

    const adminProf = await worker.fetch(
      new Request('https://worker.example/ai/health', { method: 'GET', headers: baseHeaders }),
      baseEnv,
    );
    expect(adminProf.status).toBe(503);
    expect(await adminProf.json()).toEqual({ error: 'profile_unavailable' });

    // 3. Account disabled
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'teacher', disabled: true })));
    const runDisabled = await worker.fetch(
      new Request('https://worker.example/ai/run', { method: 'POST', headers: baseHeaders, body: '{}' }),
      baseEnv,
    );
    expect(runDisabled.status).toBe(403);
    expect(await runDisabled.json()).toEqual({ error: 'denied', meta: { attempts: [] } });

    const adminDisabled = await worker.fetch(
      new Request('https://worker.example/ai/switches', { method: 'GET', headers: baseHeaders }),
      baseEnv,
    );
    expect(adminDisabled.status).toBe(403);
    expect(await adminDisabled.json()).toEqual({ error: 'account_disabled' });

    // 4. Missing AI_KEYS / AI_QUOTA_LEDGER in routes.js guard
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'teacher', status: 'active' })));
    const runUnavail = await worker.fetch(
      new Request('https://worker.example/ai/run', { method: 'POST', headers: baseHeaders, body: '{}' }),
      { ...baseEnv, AI_QUOTA_LEDGER: undefined },
    );
    expect(runUnavail.status).toBe(503);
    expect(await runUnavail.json()).toEqual({ error: 'unavailable', meta: { attempts: [] } });

    const legacyUnavail = await worker.fetch(
      new Request('https://worker.example/ai/keys', { method: 'GET', headers: baseHeaders }),
      { ...baseEnv, AI_QUOTA_LEDGER: undefined },
    );
    expect(legacyUnavail.status).toBe(503);
    expect(await legacyUnavail.json()).toEqual({ error: 'ai_unavailable' });
  });

  it('dispatches /ai/health, /ai/switches, and /ai/keys/reconcile before 405 and :id guards, enforcing super_admin', async () => {
    const worker = makeWorker();
    const ledgerBinding = makeIsolatedLedgerBinding();
    const baseEnv = {
      FIREBASE_DB_URL: 'https://example.firebaseio.test',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
    };

    // Teacher is denied admin endpoints with 403.
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'teacher', status: 'active' })));
    expect(
      (await worker.fetch(new Request('https://worker.example/ai/health', { method: 'GET', headers: baseHeaders }), baseEnv)).status,
    ).toBe(403);
    expect(
      (await worker.fetch(new Request('https://worker.example/ai/switches', { method: 'GET', headers: baseHeaders }), baseEnv)).status,
    ).toBe(403);
    expect(
      (await worker.fetch(new Request('https://worker.example/ai/keys/reconcile', { method: 'POST', headers: baseHeaders }), baseEnv)).status,
    ).toBe(403);

    // Super admin accesses all three cleanly.
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'super_admin', status: 'active' })));
    const getSw = await worker.fetch(new Request('https://worker.example/ai/switches', { method: 'GET', headers: baseHeaders }), baseEnv);
    expect(getSw.status).toBe(200);
    expect(await getSw.json()).toEqual({
      switches: {
        'groq/qwen3.8-27b': { disabled: false },
        'cf/gemma-4-26b-a4b-it': { disabled: false },
        'gemini/gemini-3.5-flash-lite': { disabled: false },
      },
    });

    const patchSw = await worker.fetch(
      new Request('https://worker.example/ai/switches', {
        method: 'PATCH',
        headers: baseHeaders,
        body: JSON.stringify({ modelId: 'groq/qwen3.8-27b', disabled: true }),
      }),
      baseEnv,
    );
    expect(patchSw.status).toBe(200);
    expect((await patchSw.json() as { switches: Record<string, { disabled: boolean }> }).switches['groq/qwen3.8-27b']).toEqual({
      disabled: true,
    });

    const health = await worker.fetch(new Request('https://worker.example/ai/health', { method: 'GET', headers: baseHeaders }), baseEnv);
    expect(health.status).toBe(200);
    const healthJson = await health.json() as { switches: Record<string, { disabled: boolean }> };
    expect(healthJson.switches['groq/qwen3.8-27b']).toEqual({ disabled: true });

    const rec = await worker.fetch(
      new Request('https://worker.example/ai/keys/reconcile', { method: 'POST', headers: baseHeaders }),
      baseEnv,
    );
    expect(rec.status).toBe(200);
    expect(await rec.json()).toEqual({ reconciled: true, added: 0, updated: 0, removed: 0, total: 0 });
  });

  it('enforces /ai/run rate limit, 180 KB inbound cap before JSON.parse, validation, role check, and structured log without source text', async () => {
    const worker = makeWorker();
    const ledgerBinding = makeIsolatedLedgerBinding();
    const stub = ledgerBinding.stub();
    await stub.createKey({
      provider: 'groq',
      label: 'Groq Run Key',
      key: 'gsk_run_endpoint_test_secret_1234',
      createdBy: 'admin',
    });

    const baseEnv = {
      FIREBASE_DB_URL: 'https://example.firebaseio.test',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
    };

    // 1. User rate limited -> 429 rate_limited, retryAfter: 60, attempts: []
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'teacher', status: 'active' })));
    const rl = await worker.fetch(
      new Request('https://worker.example/ai/run', { method: 'POST', headers: baseHeaders, body: '{}' }),
      { ...baseEnv, THCS_RATE_LIMITER: { limit: async () => ({ success: false }) } },
    );
    expect(rl.status).toBe(429);
    expect(await rl.json()).toEqual({ error: 'rate_limited', retryAfter: 60, meta: { attempts: [] } });

    // 2. Inbound >180 KB (even with invalid JSON!) -> 413 too_large BEFORE JSON.parse
    const huge = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: '{not-valid-json' + 'x'.repeat(INBOUND_MAX_BYTES),
      }),
      baseEnv,
    );
    expect(huge.status).toBe(413);
    expect(await huge.json()).toEqual({ error: 'too_large', meta: { attempts: [] } });

    // 3. Unknown taskId -> 403 denied
    const unknown = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ taskId: 'missing.task', input: {} }),
      }),
      baseEnv,
    );
    expect(unknown.status).toBe(403);
    expect(await unknown.json()).toEqual({ error: 'denied', meta: { attempts: [] } });

    // 4. Disallowed role (student) -> 403 denied
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'student', status: 'active' })));
    const deniedRole = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ taskId: 'demo.echo', input: { text: 'hi' } }),
      }),
      baseEnv,
    );
    expect(deniedRole.status).toBe(403);
    expect(await deniedRole.json()).toEqual({ error: 'denied', meta: { attempts: [] } });

    // 5. Invalid task input -> 400 invalid_request
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'teacher', status: 'active' })));
    const badInput = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ taskId: 'demo.echo', input: { wrong: 123 } }),
      }),
      baseEnv,
    );
    expect(badInput.status).toBe(400);
    expect(await badInput.json()).toEqual({ error: 'invalid_request', meta: { attempts: [] } });

    // 6. Happy path + structured log with HMAC actorHash and without leaking raw UID or source text
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const secretSourceText = 'CONFIDENTIAL_STUDENT_ESSAY_TEXT_999';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        if (String(url).includes('firebase')) return Response.json({ role: 'teacher', status: 'active' });
        return Response.json({
          choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        });
      }),
    );

    const okRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: { ...baseHeaders, 'X-Request-Id': 'req-ai-run-1', 'cf-ray': '8a7b6c5d-SGN' },
        body: JSON.stringify({ taskId: 'demo.echo', input: { text: secretSourceText } }),
      }),
      { ...baseEnv, FIREBASE_PROJECT_ID: 'temp-a1437', TELEMETRY_HMAC_SECRET: 'ai-gateway-test-hmac' },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('X-Request-Id')).toBe('req-ai-run-1');
    expect(await okRes.json()).toEqual({
      text: '{"ok":true}',
      meta: {
        provider: 'groq',
        model: 'groq/qwen3.8-27b',
        taskVersion: 2,
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
      },
    });
    expect(logSpy).toHaveBeenCalledTimes(1);
    const loggedRaw = String(logSpy.mock.calls[0]?.[0] ?? '');
    expect(loggedRaw).not.toContain(secretSourceText);
    expect(loggedRaw).not.toContain('user-1');
    const parsedLog = JSON.parse(loggedRaw) as Record<string, unknown>;
    expect(parsedLog).toMatchObject({
      schemaVersion: 1,
      service: 'thcs-gemma',
      environment: 'production',
      requestId: 'req-ai-run-1',
      cfRay: '8a7b6c5d-SGN',
      action: 'ai.run:demo.echo',
      outcome: 'success',
      status: 200,
    });
    expect(parsedLog.actorHash).toMatch(/^hmac_[0-9a-f]{24}$/u);
    expect(typeof parsedLog.durationMs).toBe('number');
  });

  it('supports env-configurable GEMINI_RELAY_URL and GEMINI_DIRECT mode using x-goog-api-key header', async () => {
    const worker = makeWorker();
    const ledgerBinding = makeIsolatedLedgerBinding();
    const stub = ledgerBinding.stub();
    await stub.createKey({
      provider: 'gemini',
      label: 'Direct/Relay Config Key',
      key: 'AIzaSyConfiguredGeminiKey9999',
      createdBy: 'admin',
    });
    await stub.setSwitch('groq/qwen3.8-27b', true);
    await stub.setSwitch('cf/gemma-4-26b-a4b-it', true);

    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('firebase')) return Response.json({ role: 'teacher', status: 'active' });
        calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
        return Response.json({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"ok":true}' }] } }],
        });
      }),
    );

    const baseEnv = {
      FIREBASE_DB_URL: 'https://example.firebaseio.test',
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_KEYS: cfEnv.AI_KEYS,
      AI_QUOTA_LEDGER: ledgerBinding,
    };

    // 1. Custom HTTPS GEMINI_RELAY_URL
    const customRelayRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ taskId: 'demo.echo', input: { text: 'custom relay' } }),
      }),
      {
        ...baseEnv,
        GEMINI_RELAY_TOKEN: 'relay-token-custom',
        GEMINI_RELAY_URL: 'https://custom-relay.example.net/generateContent',
      },
    );
    expect(customRelayRes.status).toBe(200);
    expect(calls[0]?.url).toBe('https://custom-relay.example.net/generateContent');
    expect(calls[0]?.headers.Authorization).toBe('Bearer relay-token-custom');

    // 2. Non-HTTPS GEMINI_RELAY_URL fails closed as config_error
    calls.length = 0;
    const badRelayRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ taskId: 'demo.echo', input: { text: 'bad relay' } }),
      }),
      {
        ...baseEnv,
        GEMINI_RELAY_TOKEN: 'relay-token-custom',
        GEMINI_RELAY_URL: 'http://insecure-relay.example/generateContent',
      },
    );
    expect(badRelayRes.status).toBe(503);
    expect(calls).toHaveLength(0);

    // 3. GEMINI_DIRECT=true calls Google directly with x-goog-api-key header (never ?key= in URL) and reports available in ai.status
    const statusRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ taskId: 'ai.status', input: {} }),
      }),
      { ...baseEnv, GEMINI_DIRECT: 'true' },
    );
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({ available: true });

    const directRes = await worker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ taskId: 'demo.echo', input: { text: 'direct mode' } }),
      }),
      { ...baseEnv, GEMINI_DIRECT: 'true' },
    );
    expect(directRes.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect(calls[0]?.url).not.toContain('key=');
    expect(calls[0]?.headers['x-goog-api-key']).toBe('AIzaSyConfiguredGeminiKey9999');
  });

  it('sends multimodal inlineData to Gemini and image_url arrays to Workers AI, and applies 300 KB cap only to listening.pdf_ocr', async () => {
    // 1. Adapter payload checks for Gemini and Workers AI with images
    let geminiBody: Record<string, unknown> | null = null;
    const geminiInvoke = createProviderInvoker({
      geminiRelayToken: 'relay-secret',
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        geminiBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return Response.json({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Transcribed page' }] } }],
        });
      }) as typeof fetch,
    });
    const geminiResult = await geminiInvoke({
      model: models['gemini/gemini-3.5-flash-lite'],
      apiKey: 'AIzaSyTest',
      prompt: {
        system: 'Transcribe',
        user: 'Page 1',
        images: [{ mimeType: 'image/jpeg', data: 'AQIDBA==' }],
      },
      responseFormat: 'text',
      maxOutputTokens: 1024,
    });
    expect(geminiResult).toMatchObject({ ok: true, finish: 'stop', text: 'Transcribed page' });
    expect((geminiBody as { contents?: Array<{ parts?: unknown[] }> } | null)?.contents?.[0]?.parts).toEqual([
      { text: 'Page 1' },
      { inlineData: { mimeType: 'image/jpeg', data: 'AQIDBA==' } },
    ]);

    const workersRun = vi.fn().mockResolvedValue({
      choices: [{ finish_reason: 'stop', message: { content: 'Workers OCR' } }],
    });
    const workersInvoke = createProviderInvoker({ aiBinding: { run: workersRun } });
    const workersResult = await workersInvoke({
      model: models['cf/gemma-4-26b-a4b-it'],
      apiKey: null,
      prompt: {
        system: 'Transcribe',
        user: 'Page 1',
        images: [{ mimeType: 'image/png', data: 'AAAA' }],
      },
      responseFormat: 'text',
      maxOutputTokens: 1024,
    });
    expect(workersResult).toMatchObject({ ok: true, finish: 'stop', text: 'Workers OCR' });
    expect(workersRun.mock.calls[0]?.[1]?.messages).toEqual([
      { role: 'system', content: 'Transcribe' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Page 1' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        ],
      },
    ]);

    // 2. Route inbound size cap: > 180 KB allowed for listening.pdf_ocr (up to 300 KB), rejected for text tasks
    const defaultRegistryWorker = createThcsGemmaWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: async (header: string | null) =>
          header === 'Bearer valid-token' ? { valid: true, uid: 'user-1' } : { valid: false },
      },
    });
    const ledgerBinding = makeIsolatedLedgerBinding();
    const baseEnv = {
      FIREBASE_DB_URL: 'https://test.firebaseio.com',
      AI_KEYS: cfEnv.AI_KEYS,
      AI: { run: vi.fn().mockResolvedValue({ choices: [{ finish_reason: 'stop', message: { content: 'OCR OK' } }] }) },
      THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
      AI_QUOTA_LEDGER: ledgerBinding,
    };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role: 'teacher', status: 'active' })));

    const ocrPayload = JSON.stringify({
      taskId: 'listening.pdf_ocr',
      input: {
        pageNumber: 1,
        mimeType: 'image/jpeg',
        imageBase64: 'A'.repeat(200_000),
      },
    });
    expect(ocrPayload.length).toBeGreaterThan(INBOUND_MAX_BYTES);
    const ocrResp = await defaultRegistryWorker.fetch(
      new Request('https://worker.example/ai/run', { method: 'POST', headers: baseHeaders, body: ocrPayload }),
      baseEnv,
    );
    expect(ocrResp.status).toBe(200);
    expect(await ocrResp.json()).toMatchObject({ text: 'OCR OK', meta: { model: 'cf/gemma-4-26b-a4b-it' } });

    const worker = makeWorker();
    const largeTextPayload = JSON.stringify({
      taskId: 'demo.echo',
      input: { text: 'X'.repeat(INBOUND_MAX_BYTES + 100) },
    });
    const textResp = await worker.fetch(
      new Request('https://worker.example/ai/run', { method: 'POST', headers: baseHeaders, body: largeTextPayload }),
      baseEnv,
    );
    expect(textResp.status).toBe(413);
    expect(await textResp.json()).toEqual({ error: 'too_large', meta: { attempts: [] } });
  });

  it('falls back from Workers AI to Gemini for listening.import in production when Workers AI hits 3036 quota exhaustion', async () => {
    const ledgerBinding = makeIsolatedLedgerBinding();
    const ledgerStub = ledgerBinding.get(ledgerBinding.idFromName('global'));
    const createdKey = await ledgerStub.createKey({
      provider: 'gemini',
      label: 'Primary Gemini',
      key: 'gemini-secret-key-123456',
      createdBy: 'admin-1',
    });
    await cfEnv.AI_KEYS.put(`ai-key:${createdKey.key.id}`, JSON.stringify({
      provider: 'gemini',
      key: 'gemini-secret-key-123456',
      isActive: true,
    }));

    const aiRun = vi.fn().mockRejectedValue(Object.assign(new Error('3036: daily free allocation exceeded'), { code: 3036 }));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/users/')) {
        return Response.json({ role: 'teacher', status: 'active' });
      }
      return Response.json({
        candidates: [{
          finishReason: 'STOP',
          content: { parts: [{ text: '{"schema":"lisv2-import-v1","parts":[],"answerKey":{}}' }] },
        }],
      });
    }));

    const defaultRegistryWorker = createThcsGemmaWorker({
      firebaseVerifier: {
        verifyAuthorizationHeader: async (header: string | null) =>
          header === 'Bearer valid-token' ? { valid: true, uid: 'user-1' } : { valid: false },
      },
    });
    const res = await defaultRegistryWorker.fetch(
      new Request('https://worker.example/ai/run', {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({
          taskId: 'listening.import',
          input: { partNumber: 1, sourceText: 'PART 1\nQuestions 1-10\n1. Name: ___' },
        }),
      }),
      {
        FIREBASE_DB_URL: 'https://test.firebaseio.com',
        AI_KEYS: cfEnv.AI_KEYS,
        GEMINI_RELAY_TOKEN: 'relay-secret',
        AI: { run: aiRun },
        THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
        AI_QUOTA_LEDGER: ledgerBinding,
      },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      text: '{"schema":"lisv2-import-v1","parts":[],"answerKey":{}}',
      meta: {
        provider: 'gemini',
        model: 'gemini/gemini-3.5-flash-lite',
        attempts: [
          { model: 'cf/gemma-4-26b-a4b-it', outcome: 'daily_exhausted' },
          { model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' },
        ],
      },
    });
  });
});
