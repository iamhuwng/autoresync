import {
  INBOUND_MAX_BYTES,
  INBOUND_MULTIMODAL_MAX_BYTES,
  RELAY_MAX_BYTES,
  TASK_REGISTRY,
  getTask,
  isKnownModelId,
  models,
} from './tasks/index.ts';
import { readStatus, validStatusInput } from './status.ts';
import { routeAiTask } from './router.ts';
import {
  DEFAULT_GEMINI_RELAY_URL,
  DEFAULT_GROQ_URL,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  classifyGeminiHttpError,
  classifyGroqHttpError,
  createProviderInvoker,
  redactSecrets,
} from './adapters.ts';

const KEY_PREFIX = 'ai-key:';
const MAX_REQUEST_BYTES = INBOUND_MAX_BYTES;
const LISTENING_ONLY_TASKS = new Set(['listening.import', 'listening.pdf_ocr']);
const GEMINI_RETRY_DELAYS_MS = [1_000, 2_000];
const USER_RATE_LIMIT_RETRY_AFTER = 60;
const LEGACY_MODELS = {
  groq: new Set(['qwen/qwen3.8-27b']),
  gemini: new Set(['gemini-2.5-flash', 'gemini-3.5-flash-lite']),
};

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store' },
});

const aiRunError = (error, status, retryAfter = undefined) => json(
  {
    error,
    ...(retryAfter !== undefined ? { retryAfter } : {}),
    meta: { attempts: [] },
  },
  status,
);

function getLedgerStub(env) {
  const id = env.AI_QUOTA_LEDGER.idFromName('global');
  return env.AI_QUOTA_LEDGER.get(id);
}

async function readBoundedJson(request, maxBytes = MAX_REQUEST_BYTES) {
  const contentLength = request.headers.get('Content-Length');
  const claimedBytes = contentLength !== null && Number.isFinite(Number(contentLength))
    ? Number(contentLength)
    : 0;
  if (claimedBytes > maxBytes) {
    return { status: 'too_large', bytes: claimedBytes, claimedBytes };
  }
  const raw = await request.text();
  const bytes = new TextEncoder().encode(raw).byteLength;
  if (bytes > maxBytes) {
    return { status: 'too_large', bytes, claimedBytes };
  }
  try {
    return { status: 'ok', value: JSON.parse(raw), bytes, claimedBytes };
  } catch {
    return { status: 'invalid_json', bytes, claimedBytes };
  }
}

async function readJson(request) {
  const result = await readBoundedJson(request);
  return result.status === 'ok' ? result.value : null;
}

function validProvider(provider) {
  return provider === 'gemini' || provider === 'groq';
}

function validLegacyModel(provider, model) {
  return LEGACY_MODELS[provider]?.has(model) === true;
}

function legacyLimitsFor(provider) {
  if (provider === 'groq') {
    const profile = models['groq/qwen3.8-27b'];
    return {
      requestsPerMinute: profile.requestsPerMinute,
      requestsPerDay: profile.requestsPerDay,
    };
  }
  const profile = models['gemini/gemini-3.5-flash-lite'];
  return {
    requestsPerMinute: profile.requestsPerMinute,
    requestsPerDay: profile.requestsPerDay,
  };
}

async function manageKeys(request, env, auth, isAdmin, path, ledger) {
  if (request.method === 'GET' && path === '/ai/keys') {
    const keys = await ledger.listKeys(isAdmin);
    return json({ keys });
  }
  if (!isAdmin) return json({ error: 'admin_required' }, 403);

  // Match POST /ai/keys/reconcile BEFORE the :id UUID regex.
  if (path === '/ai/keys/reconcile') {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    const summary = await ledger.reconcileKeys();
    return json(summary, 200);
  }

  if (request.method === 'POST' && path === '/ai/keys') {
    const body = await readJson(request);
    if (!validProvider(body?.provider) || typeof body?.label !== 'string' || !body.label.trim()
        || body.label.length > 80 || typeof body?.key !== 'string' || body.key.length < 16
        || body.key.length > 256 || /\s/.test(body.key)) {
      return json({ error: 'invalid_key' }, 400);
    }
    const result = await ledger.createKey({
      provider: body.provider,
      label: body.label.trim(),
      key: body.key,
      createdBy: auth.uid,
    });
    return json({ key: result.key }, result.created ? 201 : 200);
  }

  const id = path.match(/^\/ai\/keys\/([0-9a-f-]{36})$/)?.[1];
  if (!id) return json({ error: 'not_found' }, 404);

  if (request.method === 'DELETE') {
    const result = await ledger.deleteKey(id);
    if (!result.found) return json({ error: 'not_found' }, 404);
    return json({ removed: true });
  }
  if (request.method === 'PATCH') {
    const body = await readJson(request);
    if (typeof body?.isActive !== 'boolean') return json({ error: 'invalid_request' }, 400);
    const result = await ledger.updateKey(id, { isActive: body.isActive });
    if (!result.found) return json({ error: 'not_found' }, 404);
    if (result.kvUnavailable) return json({ error: 'ai_unavailable' }, 503);
    return json({ key: result.key });
  }
  return json({ error: 'method_not_allowed' }, 405);
}

async function handleSwitches(request, isAdmin, ledger) {
  if (!isAdmin) return json({ error: 'admin_required' }, 403);
  if (request.method === 'GET') {
    const switches = await ledger.getSwitches();
    return json({ switches });
  }
  if (request.method === 'PATCH') {
    const body = await readJson(request);
    if (typeof body?.modelId !== 'string' || !isKnownModelId(body.modelId)
        || typeof body?.disabled !== 'boolean') {
      return json({ error: 'invalid_request' }, 400);
    }
    const switches = await ledger.setSwitch(body.modelId, body.disabled);
    return json({ switches });
  }
  return json({ error: 'method_not_allowed' }, 405);
}

async function handleHealth(request, isAdmin, ledger) {
  if (!isAdmin) return json({ error: 'admin_required' }, 403);
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
  const health = await ledger.getHealth();
  return json(health);
}

function normalizeGeminiRequest(body) {
  const prompt = body.prompt;
  const parts = typeof prompt === 'string' ? [{ text: prompt }] : prompt;
  if (!Array.isArray(parts) || parts.length === 0 || parts.some((part) => typeof part?.text !== 'string')) return null;
  const generationConfig = body.generationConfig ?? {};
  if (!generationConfig || typeof generationConfig !== 'object' || Array.isArray(generationConfig)
      || generationConfig.maxOutputTokens > 65536) return null;
  return {
    contents: [{ role: 'user', parts }],
    ...(typeof body.systemInstruction === 'string' && body.systemInstruction.trim()
      ? { systemInstruction: { parts: [{ text: body.systemInstruction }] } } : {}),
    generationConfig,
  };
}

function normalizeGroqRequest(body) {
  const request = body.request;
  if (!Array.isArray(request?.messages) || request.messages.length === 0
      || request.messages.some((message) => !['system', 'user', 'assistant'].includes(message?.role)
        || typeof message?.content !== 'string')
      || request.max_tokens > 65536 || request.max_completion_tokens > 65536
      || (request.temperature !== undefined && (typeof request.temperature !== 'number'
        || request.temperature < 0 || request.temperature > 2))) return null;
  return {
    model: request.model,
    messages: request.messages,
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.max_tokens === undefined ? {} : { max_tokens: request.max_tokens }),
    ...(request.max_completion_tokens === undefined ? {} : { max_completion_tokens: request.max_completion_tokens }),
    ...(request.response_format === undefined ? {} : { response_format: request.response_format }),
    ...(request.reasoning_effort === undefined ? {} : { reasoning_effort: request.reasoning_effort }),
  };
}

async function proxyProvider(request, env, auth, provider, ledger) {
  const limited = await env.THCS_RATE_LIMITER.limit({ key: `ai:${auth.uid}` });
  if (!limited?.success) return json({ error: 'rate_limited' }, 429);

  const body = await readJson(request);
  if (!body || typeof body.keyId !== 'string' || !/^[0-9a-f-]{36}$/.test(body.keyId)) {
    return json({ error: 'invalid_request' }, 400);
  }
  const model = provider === 'groq' ? body.request?.model : body.model;
  if (!validLegacyModel(provider, model)) return json({ error: 'model_not_allowed' }, 400);
  const payload = provider === 'groq' ? normalizeGroqRequest(body) : normalizeGeminiRequest(body);
  if (!payload) return json({ error: 'invalid_request' }, 400);

  const limits = legacyLimitsFor(provider);
  const pool = { provider, keyId: body.keyId, model };
  const retryDelays = provider === 'gemini' ? GEMINI_RETRY_DELAYS_MS : [];

  let secretKey = null;
  const url = provider === 'groq' ? DEFAULT_GROQ_URL : DEFAULT_GEMINI_RELAY_URL;
  const payloadJson = JSON.stringify(payload);

  for (let attempt = 0; ; attempt += 1) {
    // Acquire before EVERY upstream attempt (including each Gemini 503 retry).
    const grant = await ledger.acquire(provider, model, limits, body.keyId);
    if (grant?.error === 'key_unavailable') {
      return json({ error: 'key_unavailable' }, 404);
    }
    if (grant?.error === 'rate_limited') {
      return json(
        {
          error: 'key_rate_limited',
          ...(grant.retryAfter !== undefined ? { retryAfter: grant.retryAfter } : {}),
        },
        429,
      );
    }

    if (secretKey === null) {
      const entry = await env.AI_KEYS.get(`${KEY_PREFIX}${body.keyId}`, 'json');
      // DO isActive is authoritative; ignore stale KV entry.isActive === false while keeping !entry?.key 404.
      if (!entry || entry.provider !== provider || typeof entry.key !== 'string' || !entry.key) {
        await ledger.report(pool, 'key_unavailable');
        return json({ error: 'key_unavailable' }, 404);
      }
      secretKey = entry.key;
    }

    if (provider === 'gemini' && !env.GEMINI_RELAY_TOKEN) {
      return json({ error: 'ai_unavailable' }, 503);
    }

    const headers = provider === 'groq'
      ? { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' }
      : {
          Authorization: `Bearer ${env.GEMINI_RELAY_TOKEN}`,
          'X-Provider-Key': secretKey,
          ...(model !== 'gemini-2.5-flash' ? { 'X-Gemini-Model': model } : {}),
          'Content-Type': 'application/json',
        };

    let upstream;
    try {
      upstream = await fetch(url, {
        method: 'POST',
        headers,
        body: payloadJson,
        signal: AbortSignal.timeout(DEFAULT_UPSTREAM_TIMEOUT_MS),
      });
    } catch {
      // Thrown errors (including timeouts) are NEVER retried on legacy routes.
      return json({ error: 'provider_unavailable' }, 503);
    }

    if (provider === 'gemini' && upstream.status === 503 && attempt < retryDelays.length) {
      await upstream.body?.cancel();
      await new Promise((resolve) => setTimeout(
        resolve,
        retryDelays[attempt] + Math.floor(Math.random() * 250),
      ));
      continue;
    }

    let rawText;
    try {
      rawText = await upstream.text();
    } catch {
      return json({ error: 'provider_unavailable' }, 503);
    }

    if (!upstream.ok) {
      const redacted = redactSecrets(rawText, [
        secretKey,
        provider === 'gemini' ? env.GEMINI_RELAY_TOKEN : undefined,
      ]);
      const classified = provider === 'gemini'
        ? classifyGeminiHttpError(upstream.status, upstream.headers, redacted, true)
        : classifyGroqHttpError(upstream.status, upstream.headers, redacted);

      if (
        classified.kind === 'rate_limited'
        || classified.kind === 'daily_exhausted'
        || classified.kind === 'auth'
      ) {
        await ledger.report(pool, classified.kind, classified.retryAfter);
      }
      return json({ error: redacted.slice(0, 1000) }, upstream.status);
    }

    // Success bodies are not parsed on legacy routes.
    return new Response(rawText, {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
}

async function handleAiRun(request, env, auth, profile, ledger, options = {}) {
  const prefix = env.AI_LISTENING_ONLY === 'true' ? 'qualification:ai' : 'ai';
  const limited = await env.THCS_RATE_LIMITER.limit({ key: `${prefix}:${auth.uid}` });
  if (!limited?.success) {
    return aiRunError('rate_limited', 429, USER_RATE_LIMIT_RETRY_AFTER);
  }

  const parsedBody = await readBoundedJson(request, INBOUND_MULTIMODAL_MAX_BYTES);
  if (parsedBody.status === 'too_large') {
    return aiRunError('too_large', 413);
  }
  const effectiveBytes = Math.max(parsedBody.bytes, parsedBody.claimedBytes);
  if (parsedBody.status !== 'ok' || !parsedBody.value || typeof parsedBody.value !== 'object' || Array.isArray(parsedBody.value)) {
    if (effectiveBytes > INBOUND_MAX_BYTES) {
      return aiRunError('too_large', 413);
    }
    return aiRunError('invalid_request', 400);
  }

  const body = parsedBody.value;
  if (typeof body.taskId !== 'string' || !body.taskId.trim()) {
    if (effectiveBytes > INBOUND_MAX_BYTES) {
      return aiRunError('too_large', 413);
    }
    return aiRunError('invalid_request', 400);
  }
  if (body.taskId !== 'listening.pdf_ocr' && effectiveBytes > INBOUND_MAX_BYTES) {
    return aiRunError('too_large', 413);
  }
  if (body.exclude !== undefined && (!Array.isArray(body.exclude) || body.exclude.some((item) => typeof item !== 'string'))) {
    return aiRunError('invalid_request', 400);
  }

  if (env.AI_LISTENING_ONLY === 'true' && !LISTENING_ONLY_TASKS.has(body.taskId)) {
    return aiRunError('denied', 403);
  }
  if (body.taskId === 'ai.status') {
    if (!['teacher', 'student', 'super_admin'].includes(profile.role)) return aiRunError('denied', 403);
    if (!validStatusInput(body)) return aiRunError('invalid_request', 400);
    return json(await readStatus(ledger, Boolean(env.AI), Boolean(env.GEMINI_RELAY_TOKEN)));
  }
  const registry = options.taskRegistry ?? TASK_REGISTRY;
  const task = getTask(body.taskId, registry);
  if (!task || !task.roles.includes(profile.role)) {
    return aiRunError('denied', 403);
  }

  const validation = task.validateInput(body.input);
  if (!validation.ok) {
    return aiRunError('invalid_request', 400);
  }

  const prompt = task.buildPrompt(validation.value);
  const exclude = body.exclude ?? [];
  const switches = await ledger.getSwitches();
  const disabledModels = new Set(
    Object.entries(switches)
      .filter(([, state]) => state?.disabled === true)
      .map(([modelId]) => modelId),
  );

  if (env.AI_LISTENING_ONLY === 'true') {
    for (const model of Object.values(models)) {
      if (model.provider !== 'workers-ai') disabledModels.add(model.id);
    }
  }
  const resolveKey = async (provider, keyId) => {
    const entry = await env.AI_KEYS.get(`${KEY_PREFIX}${keyId}`, 'json');
    // DO is the sole authority for isActive: ignore stale KV entry.isActive === false.
    if (!entry || entry.provider !== provider || typeof entry.key !== 'string' || !entry.key) {
      return null;
    }
    return entry.key;
  };

  const invokeProvider = createProviderInvoker({
    geminiRelayToken: env.GEMINI_RELAY_TOKEN,
    aiBinding: env.AI,
  });

  const execution = await routeAiTask({
    task,
    prompt,
    exclude,
    disabledModels,
    ledger,
    resolveKey,
    invokeProvider,
    transportMaxBytes: RELAY_MAX_BYTES,
  });

  // One structured JSON log line per /ai/run call (no source text).
  console.log(JSON.stringify({
    event: 'ai_gateway_run',
    taskId: task.id,
    taskVersion: task.version,
    role: profile.role,
    inputBytes: parsedBody.bytes,
    renderedBytes: execution.renderedBytes,
    estimatedInputTokens: execution.estimatedInputTokens,
    excludedModels: exclude,
    attempts: execution.body.meta.attempts,
    outcome: 'error' in execution.body ? execution.body.error : 'ok',
    ...('text' in execution.body
      ? {
          provider: execution.body.meta.provider,
          model: execution.body.meta.model,
          ...(execution.body.meta.usage ? { usage: execution.body.meta.usage } : {}),
        }
      : {}),
  }));

  return json(execution.body, execution.status);
}

export async function handleAiGatewayRequest(request, env, auth, profile, options = {}) {
  const path = new URL(request.url).pathname;

  const listeningOnly = env.AI_LISTENING_ONLY === 'true';
  if (listeningOnly && path !== '/ai/run') return json({ error: 'not_found' }, 404);
  const configured = listeningOnly
    ? env.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021' && env.AI && !env.AI_KEYS && !env.GEMINI_RELAY_TOKEN
    : env.AI_KEYS;
  if (!configured || !env.THCS_RATE_LIMITER || !env.AI_QUOTA_LEDGER) {
    return path === '/ai/run'
      ? aiRunError('unavailable', 503)
      : json({ error: 'ai_unavailable' }, 503);
  }
  if (profile?.forceReauth === true || profile?.disabled === true
      || ['blocked', 'inactive', 'suspended'].includes(profile?.status)) {
    return path === '/ai/run'
      ? aiRunError('denied', 403)
      : json({ error: 'account_disabled' }, 403);
  }

  if (path === '/ai/run') {
    if (request.method !== 'POST') return aiRunError('invalid_request', 405);
    try {
      const ledger = getLedgerStub(env);
      return await handleAiRun(request, env, auth, profile, ledger, options);
    } catch (error) {
      console.error(JSON.stringify({
        event: 'ai_gateway_run_error',
        errorName: error instanceof Error ? error.name : 'unknown',
      }));
      return aiRunError('unavailable', 503);
    }
  }

  const isAdmin = profile?.role === 'super_admin';
  const ledger = getLedgerStub(env);

  // Dispatch GET/PATCH/DELETE admin & key routes BEFORE the non-POST 405 guard.
  if (path === '/ai/health') {
    return handleHealth(request, isAdmin, ledger);
  }
  if (path === '/ai/switches') {
    return handleSwitches(request, isAdmin, ledger);
  }
  if (path === '/ai/keys' || path.startsWith('/ai/keys/')) {
    return manageKeys(request, env, auth, isAdmin, path, ledger);
  }

  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  if (path === '/ai/groq') return proxyProvider(request, env, auth, 'groq', ledger);
  if (path === '/ai/gemini') return proxyProvider(request, env, auth, 'gemini', ledger);
  return json({ error: 'not_found' }, 404);
}
