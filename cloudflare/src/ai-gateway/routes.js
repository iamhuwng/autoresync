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
import { createProviderInvoker, resolveGeminiRelayUrl } from './adapters.ts';
import {
  computeActorHash,
  emitWorkerStructuredLog,
  extractRequestCorrelation,
  getTelemetryHmacSecret,
  resolveWorkerEnvironment,
} from '../shared/structuredLogger.ts';

const KEY_PREFIX = 'ai-key:';
const MAX_REQUEST_BYTES = INBOUND_MAX_BYTES;
const LISTENING_ONLY_TASKS = new Set(['listening.import', 'listening.pdf_ocr']);
const USER_RATE_LIMIT_RETRY_AFTER = 60;

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  },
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

function resolveServiceName(env) {
  if (typeof env?.WORKER_SERVICE_NAME === 'string' && env.WORKER_SERVICE_NAME.trim()) {
    return env.WORKER_SERVICE_NAME.trim();
  }
  if (env?.AI_LISTENING_ONLY === 'true') return 'thcs-gemma-qualification';
  if (env?.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021') return 'thcs-gemma-spare';
  return 'thcs-gemma';
}

async function emitGatewayLog(request, env, auth, startedAt, correlation, { action, outcome, status, errorCode }) {
  try {
    const resolvedCorrelation = correlation ?? extractRequestCorrelation(request);
    const actorHash = await computeActorHash(auth?.uid, getTelemetryHmacSecret(env));
    emitWorkerStructuredLog({
      service: resolveServiceName(env),
      environment: resolveWorkerEnvironment(env),
      requestId: resolvedCorrelation.requestId,
      cfRay: resolvedCorrelation.cfRay,
      actorHash,
      action,
      outcome,
      status,
      durationMs: Date.now() - startedAt,
      ...(errorCode ? { errorCode } : {}),
    });
  } catch {
    // Never let logging failures mask the HTTP response.
  }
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

async function manageKeys(request, env, auth, isAdmin, path, ledger) {
  if (!isAdmin) return json({ error: 'admin_required' }, 403);
  if (!env.AI_KEYS) return json({ error: 'ai_unavailable' }, 503);
  if (request.method === 'GET' && path === '/ai/keys') {
    const keys = await ledger.listKeys(isAdmin);
    return json({ keys });
  }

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

async function handleAiRun(request, env, auth, profile, ledger, options = {}, startedAt = Date.now(), keylessSpare = false) {
  const prefix = env.AI_LISTENING_ONLY === 'true' ? 'qualification:ai' : 'ai';
  const parsedBody = await readBoundedJson(request, INBOUND_MULTIMODAL_MAX_BYTES);
  const effectiveBytes = Math.max(parsedBody.bytes, parsedBody.claimedBytes);
  const isValidStatusProbe =
    env.AI_LISTENING_ONLY !== 'true'
    && parsedBody.status === 'ok'
    && parsedBody.value
    && typeof parsedBody.value === 'object'
    && !Array.isArray(parsedBody.value)
    && parsedBody.value.taskId === 'ai.status'
    && effectiveBytes <= INBOUND_MAX_BYTES
    && validStatusInput(parsedBody.value);

  // Exempt valid non-generative `ai.status` probes from user rate limiting so
  // background 30s health polling never consumes or fails on generative quota.
  if (!isValidStatusProbe) {
    const limited = await env.THCS_RATE_LIMITER.limit({ key: `${prefix}:${auth.uid}` });
    if (!limited?.success) {
      return aiRunError('rate_limited', 429, USER_RATE_LIMIT_RETRY_AFTER);
    }
  }

  if (parsedBody.status === 'too_large') {
    return aiRunError('too_large', 413);
  }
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
  const geminiDirect = env.GEMINI_DIRECT === 'true';
  const geminiRelayUrl = typeof env.GEMINI_RELAY_URL === 'string' && env.GEMINI_RELAY_URL.trim()
    ? env.GEMINI_RELAY_URL.trim()
    : undefined;
  const geminiRelayConfigured = Boolean(env.GEMINI_RELAY_TOKEN) && resolveGeminiRelayUrl(geminiRelayUrl) !== null;
  const geminiConfigured = !keylessSpare && (geminiDirect || geminiRelayConfigured);
  if (body.taskId === 'ai.status') {
    if (!['teacher', 'student', 'super_admin'].includes(profile.role)) return aiRunError('denied', 403);
    if (!validStatusInput(body)) return aiRunError('invalid_request', 400);
    return json(await readStatus(ledger, Boolean(env.AI), geminiConfigured, { groqConfigured: !keylessSpare }));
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

  if (env.AI_LISTENING_ONLY === 'true' || keylessSpare) {
    for (const model of Object.values(models)) {
      if (model.provider !== 'workers-ai') disabledModels.add(model.id);
    }
  }
  const resolveKey = async (provider, keyId) => {
    if (!env.AI_KEYS) return null;
    const entry = await env.AI_KEYS.get(`${KEY_PREFIX}${keyId}`, 'json');
    // DO is the sole authority for isActive: ignore stale KV entry.isActive === false.
    if (!entry || entry.provider !== provider || typeof entry.key !== 'string' || !entry.key) {
      return null;
    }
    return entry.key;
  };

  const invokeProvider = createProviderInvoker({
    geminiRelayUrl,
    geminiRelayToken: env.GEMINI_RELAY_TOKEN,
    geminiDirect,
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

  if ('text' in execution.body) {
    await emitGatewayLog(request, env, auth, startedAt, options.correlation, {
      action: `ai.run:${task.id}`,
      outcome: 'success',
      status: execution.status,
    });
  } else {
    await emitGatewayLog(request, env, auth, startedAt, options.correlation, {
      action: `ai.run:${task.id}`,
      outcome: execution.status >= 500 ? 'failure' : 'rejected',
      status: execution.status,
      errorCode: execution.body.error,
    });
  }

  return json(execution.body, execution.status);
}

async function handleAiGatewayRequestUnsafe(request, env, auth, profile, options = {}, startedAt = Date.now()) {
  const path = new URL(request.url).pathname;

  const listeningOnly = env.AI_LISTENING_ONLY === 'true';
  if (listeningOnly && path !== '/ai/run') return json({ error: 'not_found' }, 404);
  const keylessSpare = !listeningOnly
    && env.AI_SPARE_KEYLESS_MODE === 'true'
    && env.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021'
    && Boolean(env.AI)
    && !env.AI_KEYS
    && !env.GEMINI_RELAY_TOKEN
    && env.GEMINI_DIRECT !== 'true';
  const configured = listeningOnly
    ? env.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021'
      && Boolean(env.AI)
      && !env.AI_KEYS
      && !env.GEMINI_RELAY_TOKEN
      && env.GEMINI_DIRECT !== 'true'
    : Boolean(env.AI_KEYS || keylessSpare);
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
    const ledger = getLedgerStub(env);
    return handleAiRun(request, env, auth, profile, ledger, options, startedAt, keylessSpare);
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

  if (path === '/ai/groq' || path === '/ai/gemini') {
    return json({ error: 'not_found' }, 404);
  }

  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  return json({ error: 'not_found' }, 404);
}

export async function handleAiGatewayRequest(request, env, auth, profile, options = {}) {
  const startedAt = options.startedAt ?? Date.now();
  const path = new URL(request.url).pathname;
  try {
    return await handleAiGatewayRequestUnsafe(request, env, auth, profile, options, startedAt);
  } catch {
    await emitGatewayLog(request, env, auth, startedAt, options.correlation, {
      action: path === '/ai/run' ? 'ai.run' : 'ai.gateway',
      outcome: 'failure',
      status: 503,
      errorCode: 'ai_unavailable',
    });
    return path === '/ai/run'
      ? aiRunError('unavailable', 503)
      : json({ error: 'ai_unavailable' }, 503);
  }
}
