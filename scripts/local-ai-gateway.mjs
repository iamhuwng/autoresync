import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import {
  INBOUND_MAX_BYTES,
  INBOUND_MULTIMODAL_MAX_BYTES,
  MODEL_IDS,
  RELAY_MAX_BYTES,
  TASK_REGISTRY,
  getTask,
  isKnownModelId,
  models,
} from '../cloudflare/src/ai-gateway/tasks/index.ts';
import { readStatus, validStatusInput } from '../cloudflare/src/ai-gateway/status.ts';
import { routeAiTask } from '../cloudflare/src/ai-gateway/router.ts';
import {
  DEFAULT_GROQ_URL,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  classifyGeminiHttpError,
  classifyGroqHttpError,
  createProviderInvoker,
  redactSecrets,
} from '../cloudflare/src/ai-gateway/adapters.ts';
import {
  computeCooldownUntilMs,
  dayBucketForProvider,
  minuteBucket,
  nextDailyResetMs,
  nextMinuteResetMs,
} from '../cloudflare/src/ai-gateway/quota-time.ts';

const projectId = 'demo-luyentap-local';
const defaultPort = Number(process.env.LOCAL_AI_GATEWAY_PORT || 8789);
const allowedOrigin = process.env.LOCAL_VITE_ORIGIN || 'http://localhost:5173';
const LEGACY_GEMINI_MODELS = new Set(['gemini-2.5-flash', 'gemini-3.5-flash-lite']);
const LEGACY_GROQ_MODELS = new Set(['qwen/qwen3.8-27b']);
const NON_QUOTA_COOLDOWN_REASONS = new Set(['auth', 'key_unavailable']);
const USER_ROLES = new Set(['student', 'teacher', 'super_admin']);

const keyIdFor = (provider, index) =>
  `00000000-0000-4000-8000-${provider === 'gemini' ? '1' : '2'}${String(index).padStart(11, '0')}`;

function loadEnvKeys() {
  const envRoot = process.env.LUYENTAP_ENV_DIR || path.join(os.homedir(), '.luyentap', 'env');
  for (const name of ['.env', '.env.local', '.env.development', '.env.development.local']) {
    loadDotenv({ path: path.join(envRoot, name), override: false });
  }
  const loaded = [];
  for (let index = 1; index <= 5; index += 1) {
    const value = process.env[`VITE_GEMINI_API_KEY_${index}`]?.trim();
    if (value) {
      loaded.push({
        id: keyIdFor('gemini', index),
        provider: 'gemini',
        key: value,
        label: `Local Gemini ${index}`,
        isActive: true,
        createdAt: index,
        createdBy: 'local-dev',
      });
    }
  }
  const groq = process.env.VITE_GROQ_API_KEY?.trim();
  if (groq) {
    loaded.push({
      id: keyIdFor('groq', 1),
      provider: 'groq',
      key: groq,
      label: 'Local Groq',
      isActive: true,
      createdAt: loaded.length + 1,
      createdBy: 'local-dev',
    });
  }
  return loaded;
}

export function createInMemoryLedger(initialKeys = []) {
  const keys = initialKeys.map((entry, idx) => ({
    ...entry,
    keyPreview: entry.keyPreview || `local-${idx + 1}`,
    isActive: entry.isActive !== false,
    createdAt: entry.createdAt ?? idx + 1,
    createdBy: entry.createdBy ?? 'local-dev',
  }));
  const pools = new Map();
  // Workers AI models have no local env.AI binding and are switched off locally.
  const switches = Object.fromEntries(
    MODEL_IDS.map((modelId) => [
      modelId,
      { disabled: models[modelId].provider === 'workers-ai' },
    ]),
  );

  const poolKey = (provider, keyId, model) => `${provider}::${keyId}::${model}`;

  const charge = (provider, keyId, model, nowMs) => {
    const pk = poolKey(provider, keyId, model);
    const curMin = minuteBucket(nowMs);
    const curDay = dayBucketForProvider(provider, nowMs);
    const prev = pools.get(pk);
    pools.set(pk, {
      provider,
      keyId,
      model,
      minuteBucket: curMin,
      requestsThisMinute: prev && prev.minuteBucket === curMin ? prev.requestsThisMinute + 1 : 1,
      dayBucket: curDay,
      requestsToday: prev && prev.dayBucket === curDay ? prev.requestsToday + 1 : 1,
      cooldownUntil: 0,
      cooldownReason: null,
    });
  };

  return {
    listKeys(isAdmin = true) {
      if (isAdmin) {
        return keys.map(({ key: _secret, ...pub }) => pub);
      }
      return keys.filter((entry) => entry.isActive).map(({ id, provider }) => ({ id, provider }));
    },
    resolveSecret(provider, keyId) {
      const found = keys.find((entry) => entry.provider === provider && entry.id === keyId);
      return found?.key ?? null;
    },
    async getSwitches() {
      return Object.fromEntries(
        Object.entries(switches).map(([id, state]) => [id, { disabled: state.disabled }]),
      );
    },
    async setSwitch(modelId, disabled) {
      if (!isKnownModelId(modelId) || typeof disabled !== 'boolean') {
        throw new Error('invalid_switch');
      }
      switches[modelId] = { disabled };
      return this.getSwitches();
    },
    async acquire(provider, model, limits = {}, keyId = undefined, nowMs = Date.now(), options = {}) {
      const curMin = minuteBucket(nowMs);
      const curDay = dayBucketForProvider(provider, nowMs);

      if (provider === 'workers-ai') {
        const row = pools.get(poolKey('workers-ai', 'account', model));
        if (row && row.cooldownUntil > nowMs) {
          return {
            ...(row.cooldownReason === 'daily_exhausted' ? { daily: true } : {}),
            error: 'rate_limited',
            retryAfter: Math.max(1, Math.ceil((row.cooldownUntil - nowMs) / 1_000)),
          };
        }
        if (!options.probe) charge('workers-ai', 'account', model, nowMs);
        return { keyId: 'account' };
      }

      if (typeof keyId === 'string' && keyId.length > 0) {
        const entry = keys.find((item) => item.id === keyId && item.provider === provider);
        if (!entry || !entry.isActive) {
          return { error: 'key_unavailable' };
        }
        const row = pools.get(poolKey(provider, keyId, model));
        if (row && row.cooldownUntil > nowMs) {
          return {
            error: 'rate_limited',
            ...(row.cooldownReason === 'daily_exhausted' ? { daily: true } : {}),
            retryAfter: Math.max(1, Math.ceil((row.cooldownUntil - nowMs) / 1_000)),
          };
        }
        const reqMin = row && row.minuteBucket === curMin ? row.requestsThisMinute : 0;
        const reqDay = row && row.dayBucket === curDay ? row.requestsToday : 0;
        if (limits?.requestsPerDay != null && reqDay >= limits.requestsPerDay) {
          return {
            error: 'rate_limited',
            daily: true,
            retryAfter: Math.max(1, Math.ceil((nextDailyResetMs(provider, nowMs) - nowMs) / 1_000)),
          };
        }
        if (limits?.requestsPerMinute != null && reqMin >= limits.requestsPerMinute) {
          return {
            error: 'rate_limited',
            retryAfter: Math.max(1, Math.ceil((nextMinuteResetMs(nowMs) - nowMs) / 1_000)),
          };
        }
        if (!options.probe) charge(provider, keyId, model, nowMs);
        return { keyId };
      }

      const active = keys.filter((item) => item.provider === provider && item.isActive);
      if (active.length === 0) return { error: 'no_keys' };

      const usable = [];
      let quotaLimitedCount = 0;
      let dailyLimitedCount = 0;
      let soonestRetryAfter;
      const trackRetry = (sec) => {
        soonestRetryAfter = soonestRetryAfter === undefined ? sec : Math.min(soonestRetryAfter, sec);
      };

      for (let idx = 0; idx < active.length; idx += 1) {
        const item = active[idx];
        const row = pools.get(poolKey(provider, item.id, model));
        if (row && row.cooldownUntil > nowMs) {
          if (NON_QUOTA_COOLDOWN_REASONS.has(row.cooldownReason)) continue;
          quotaLimitedCount += 1;
          if (row.cooldownReason === 'daily_exhausted') dailyLimitedCount += 1;
          trackRetry(Math.max(1, Math.ceil((row.cooldownUntil - nowMs) / 1_000)));
          continue;
        }
        const reqMin = row && row.minuteBucket === curMin ? row.requestsThisMinute : 0;
        const reqDay = row && row.dayBucket === curDay ? row.requestsToday : 0;
        if (limits?.requestsPerDay != null && reqDay >= limits.requestsPerDay) {
          quotaLimitedCount += 1;
          dailyLimitedCount += 1;
          trackRetry(Math.max(1, Math.ceil((nextDailyResetMs(provider, nowMs) - nowMs) / 1_000)));
          continue;
        }
        if (limits?.requestsPerMinute != null && reqMin >= limits.requestsPerMinute) {
          quotaLimitedCount += 1;
          trackRetry(Math.max(1, Math.ceil((nextMinuteResetMs(nowMs) - nowMs) / 1_000)));
          continue;
        }
        usable.push({ id: item.id, reqDay, reqMin, idx });
      }

      if (usable.length === 0) {
        if (quotaLimitedCount === 0) return { error: 'no_keys' };
        return {
          error: 'rate_limited',
          ...(dailyLimitedCount === quotaLimitedCount ? { daily: true } : {}),
          ...(soonestRetryAfter !== undefined ? { retryAfter: soonestRetryAfter } : {}),
        };
      }

      usable.sort((a, b) => a.reqDay - b.reqDay || a.reqMin - b.reqMin || a.idx - b.idx);
      const failedKeyIds = options.serverFailedKeyIds ?? [];
      const chosen = usable.find(({ id }) => !failedKeyIds.includes(id))
        ?? usable.find(({ id }) => id === failedKeyIds.at(-1))
        ?? usable[0];
      if (!options.probe) charge(provider, chosen.id, model, nowMs);
      return { keyId: chosen.id };
    },
    async report(pool, outcome, retryAfterSeconds = undefined, nowMs = Date.now()) {
      const pk = poolKey(pool.provider, pool.keyId, pool.model);
      const curMin = minuteBucket(nowMs);
      const curDay = dayBucketForProvider(pool.provider, nowMs);
      const prev = pools.get(pk);
      const newCooldown = computeCooldownUntilMs(pool.provider, outcome, nowMs, retryAfterSeconds);
      const existingCooldown = prev?.cooldownUntil ?? 0;
      const finalCooldown = Math.max(existingCooldown, newCooldown);
      const finalReason = existingCooldown > newCooldown ? (prev.cooldownReason ?? outcome) : outcome;

      pools.set(pk, {
        provider: pool.provider,
        keyId: pool.keyId,
        model: pool.model,
        minuteBucket: curMin,
        requestsThisMinute: prev && prev.minuteBucket === curMin ? prev.requestsThisMinute : 0,
        dayBucket: curDay,
        requestsToday: prev && prev.dayBucket === curDay ? prev.requestsToday : 0,
        cooldownUntil: finalCooldown,
        cooldownReason: finalReason,
      });

      return {
        cooldownUntil: finalCooldown,
        retryAfter: Math.max(1, Math.ceil((finalCooldown - nowMs) / 1_000)),
      };
    },
    async getHealth(nowMs = Date.now()) {
      const curMin = minuteBucket(nowMs);
      const keyCounts = { gemini: { active: 0, total: 0 }, groq: { active: 0, total: 0 } };
      for (const entry of keys) {
        if (entry.provider === 'gemini' || entry.provider === 'groq') {
          keyCounts[entry.provider].total += 1;
          if (entry.isActive) keyCounts[entry.provider].active += 1;
        }
      }
      const poolList = [...pools.values()].map((row) => {
        const curDay = dayBucketForProvider(row.provider, nowMs);
        const cooling = row.cooldownUntil > nowMs;
        return {
          provider: row.provider,
          keyId: row.keyId,
          model: row.model,
          requestsThisMinute: row.minuteBucket === curMin ? row.requestsThisMinute : 0,
          requestsToday: row.dayBucket === curDay ? row.requestsToday : 0,
          cooldownUntil: cooling ? row.cooldownUntil : null,
          cooldownRemainingSeconds: cooling ? Math.max(1, Math.ceil((row.cooldownUntil - nowMs) / 1_000)) : 0,
          cooldownReason: cooling ? row.cooldownReason : null,
        };
      });
      return {
        timestamp: nowMs,
        keys: keyCounts,
        switches: await this.getSwitches(),
        pools: poolList,
      };
    },
  };
}

const decodeBase64Url = (value) =>
  Buffer.from(
    value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4),
    'base64',
  ).toString('utf8');

async function readEmulatorProfile(uid) {
  const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST || 'localhost:9000';
  const port = /^(?:localhost|127\.0\.0\.1):(\d{1,5})$/u.exec(host)?.[1];
  if (!port) return null;
  const url = `http://localhost:${port}/users/${encodeURIComponent(uid)}.json?ns=${encodeURIComponent(projectId)}`;
  try {
    const response = await fetch(url, { headers: { Authorization: 'Bearer owner' }, redirect: 'error' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

const authenticate = async (request) => {
  const header = request.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  try {
    const [, encodedPayload] = header.slice(7).trim().split('.');
    const payload = JSON.parse(decodeBase64Url(encodedPayload));
    const now = Math.floor(Date.now() / 1000);
    if (
      payload?.aud !== projectId
      || payload?.iss !== `https://securetoken.google.com/${projectId}`
      || typeof payload.sub !== 'string'
      || !payload.sub
      || !Number.isFinite(payload.exp)
      || payload.exp <= now
    ) {
      return null;
    }
    const profile = await readEmulatorProfile(payload.sub);
    if (profile) {
      if (!USER_ROLES.has(profile.role) || profile.disabled === true || profile.forceReauth === true
          || ['blocked', 'inactive', 'suspended'].includes(profile.status)) {
        return { error: 'account_disabled' };
      }
      return { uid: payload.sub, role: profile.role };
    }
    return USER_ROLES.has(payload.role) ? { uid: payload.sub, role: payload.role } : null;
  } catch {
    return null;
  }
};

const isAllowedLocalOrigin = (origin) => {
  if (typeof origin !== 'string' || !origin) return false;
  if (origin === allowedOrigin) return true;
  const match = /^http:\/\/localhost:(\d{4,5})$/u.exec(origin);
  if (!match) return false;
  const port = Number(match[1]);
  return (port >= 5173 && port <= 5182) || (port >= 5193 && port <= 5299);
};

const responseHeaders = (request) => {
  const origin = request.headers.origin;
  const corsOrigin = origin
    ? (isAllowedLocalOrigin(origin) ? origin : null)
    : allowedOrigin;
  return {
    ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {}),
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Request-Id',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
  };
};

const sendJson = (request, response, body, status = 200) => {
  response.writeHead(status, responseHeaders(request));
  response.end(JSON.stringify(body));
};

const readBoundedBody = async (request, maxBytes = INBOUND_MAX_BYTES) => {
  const claimed = Number(request.headers['content-length']);
  const claimedBytes = Number.isFinite(claimed) ? claimed : 0;
  if (claimedBytes > maxBytes) {
    return { status: 'too_large', bytes: claimedBytes, claimedBytes };
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      return { status: 'too_large', bytes: size, claimedBytes };
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return { status: 'ok', value: JSON.parse(raw), bytes: size, claimedBytes };
  } catch {
    return { status: 'invalid_json', bytes: size, claimedBytes };
  }
};

const normalizeGeminiPayload = (body) => {
  const promptParts = typeof body.prompt === 'string' ? [{ text: body.prompt }] : body.prompt;
  if (!Array.isArray(promptParts) || promptParts.length === 0 || promptParts.some((part) => typeof part?.text !== 'string')) return null;
  if (body.generationConfig && (typeof body.generationConfig !== 'object' || Array.isArray(body.generationConfig))) return null;
  return {
    contents: [{ role: 'user', parts: promptParts }],
    ...(typeof body.systemInstruction === 'string' && body.systemInstruction.trim()
      ? { systemInstruction: { parts: [{ text: body.systemInstruction }] } } : {}),
    generationConfig: body.generationConfig ?? {},
  };
};

const normalizeGroqPayload = (body) => {
  const req = body.request;
  if (!Array.isArray(req?.messages) || req.messages.length === 0
      || req.messages.some((m) => !['system', 'user', 'assistant'].includes(m?.role) || typeof m?.content !== 'string')) {
    return null;
  }
  return {
    model: req.model,
    messages: req.messages,
    ...(req.temperature === undefined ? {} : { temperature: req.temperature }),
    ...(req.max_tokens === undefined ? {} : { max_tokens: req.max_tokens }),
    ...(req.max_completion_tokens === undefined ? {} : { max_completion_tokens: req.max_completion_tokens }),
    ...(req.response_format === undefined ? {} : { response_format: req.response_format }),
    ...(req.reasoning_effort === undefined ? {} : { reasoning_effort: req.reasoning_effort }),
  };
};

export function createLocalAiGatewayServer({
  keys = loadEnvKeys(),
  taskRegistry = TASK_REGISTRY,
  fetchImpl = fetch,
  authenticateFn = authenticate,
} = {}) {
  const ledger = createInMemoryLedger(keys);

  const proxyLegacy = async (request, response, provider, body) => {
    if (!body || typeof body.keyId !== 'string' || !/^[0-9a-f-]{36}$/.test(body.keyId)) {
      return sendJson(request, response, { error: 'invalid_request' }, 400);
    }
    const model = provider === 'groq' ? body.request?.model : body.model;
    const allowed = provider === 'groq' ? LEGACY_GROQ_MODELS : LEGACY_GEMINI_MODELS;
    if (!allowed.has(model)) return sendJson(request, response, { error: 'model_not_allowed' }, 400);

    const payload = provider === 'groq' ? normalizeGroqPayload(body) : normalizeGeminiPayload(body);
    if (!payload) return sendJson(request, response, { error: 'invalid_request' }, 400);

    const profile = provider === 'groq' ? models['groq/qwen3.8-27b'] : models['gemini/gemini-3.5-flash-lite'];
    const limits = { requestsPerMinute: profile.requestsPerMinute, requestsPerDay: profile.requestsPerDay };
    const grant = await ledger.acquire(provider, model, limits, body.keyId);
    if (grant.error === 'key_unavailable') return sendJson(request, response, { error: 'key_unavailable' }, 404);
    if (grant.error === 'rate_limited') {
      return sendJson(request, response, { error: 'key_rate_limited', retryAfter: grant.retryAfter }, 429);
    }

    const secret = ledger.resolveSecret(provider, body.keyId);
    if (!secret) {
      await ledger.report({ provider, keyId: body.keyId, model }, 'key_unavailable');
      return sendJson(request, response, { error: 'key_unavailable' }, 404);
    }

    const url = provider === 'groq'
      ? DEFAULT_GROQ_URL
      : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(secret)}`;
    const headers = provider === 'groq'
      ? { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }
      : { 'Content-Type': 'application/json' };

    const upstream = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(DEFAULT_UPSTREAM_TIMEOUT_MS),
    });
    const text = await upstream.text();
    if (!upstream.ok) {
      const redacted = redactSecrets(text, [secret]);
      const classified = provider === 'gemini'
        ? classifyGeminiHttpError(upstream.status, upstream.headers, redacted, false)
        : classifyGroqHttpError(upstream.status, upstream.headers, redacted);
      if (classified.kind === 'rate_limited' || classified.kind === 'daily_exhausted' || classified.kind === 'auth') {
        await ledger.report({ provider, keyId: body.keyId, model }, classified.kind, classified.retryAfter);
      }
      return sendJson(request, response, { error: redacted.slice(0, 1000) }, upstream.status);
    }
    response.writeHead(200, { ...responseHeaders(request), 'Content-Type': upstream.headers.get('content-type') || 'application/json' });
    response.end(text);
  };

  const server = http.createServer(async (request, response) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;
    if (request.method === 'OPTIONS') return sendJson(request, response, {}, 204);

    try {
      const auth = await authenticateFn(request);
      if (!auth || auth.error === 'account_disabled') {
        const status = auth ? 403 : 401;
        return pathname === '/ai/run'
          ? sendJson(request, response, { error: 'denied', meta: { attempts: [] } }, status)
          : sendJson(request, response, { error: auth?.error ?? 'Unauthorized' }, status);
      }

      const isAdmin = auth.role === 'super_admin';
      if (!isAdmin && ['/ai/health', '/ai/switches', '/ai/keys/reconcile'].includes(pathname)) {
        return sendJson(request, response, { error: 'admin_required' }, 403);
      }

      if (pathname === '/ai/health') {
        if (request.method !== 'GET') return sendJson(request, response, { error: 'method_not_allowed' }, 405);
        return sendJson(request, response, await ledger.getHealth());
      }

      if (pathname === '/ai/switches') {
        if (request.method === 'GET') {
          return sendJson(request, response, { switches: await ledger.getSwitches() });
        }
        if (request.method === 'PATCH') {
          const parsed = await readBoundedBody(request);
          if (parsed.status !== 'ok' || typeof parsed.value?.modelId !== 'string'
              || !isKnownModelId(parsed.value.modelId) || typeof parsed.value?.disabled !== 'boolean') {
            return sendJson(request, response, { error: 'invalid_request' }, 400);
          }
          const updated = await ledger.setSwitch(parsed.value.modelId, parsed.value.disabled);
          return sendJson(request, response, { switches: updated });
        }
        return sendJson(request, response, { error: 'method_not_allowed' }, 405);
      }

      if (pathname === '/ai/keys' && request.method === 'GET') {
        return sendJson(request, response, { keys: ledger.listKeys(isAdmin) });
      }

      if (pathname === '/ai/keys/reconcile' && request.method === 'POST') {
        const list = ledger.listKeys(true);
        return sendJson(request, response, { reconciled: true, added: 0, updated: 0, removed: 0, total: list.length });
      }

      if (pathname === '/ai/run' && request.method === 'POST') {
        const parsed = await readBoundedBody(request, INBOUND_MULTIMODAL_MAX_BYTES);
        if (parsed.status === 'too_large') {
          return sendJson(request, response, { error: 'too_large', meta: { attempts: [] } }, 413);
        }
        const effectiveBytes = Math.max(parsed.bytes, parsed.claimedBytes);
        if (parsed.status !== 'ok' || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
          if (effectiveBytes > INBOUND_MAX_BYTES) {
            return sendJson(request, response, { error: 'too_large', meta: { attempts: [] } }, 413);
          }
          return sendJson(request, response, { error: 'invalid_request', meta: { attempts: [] } }, 400);
        }
        const body = parsed.value;
        if (typeof body.taskId !== 'string' || !body.taskId.trim()) {
          if (effectiveBytes > INBOUND_MAX_BYTES) {
            return sendJson(request, response, { error: 'too_large', meta: { attempts: [] } }, 413);
          }
          return sendJson(request, response, { error: 'invalid_request', meta: { attempts: [] } }, 400);
        }
        if (body.taskId !== 'listening.pdf_ocr' && effectiveBytes > INBOUND_MAX_BYTES) {
          return sendJson(request, response, { error: 'too_large', meta: { attempts: [] } }, 413);
        }
        if (body.exclude !== undefined && (!Array.isArray(body.exclude) || body.exclude.some((item) => typeof item !== 'string'))) {
          return sendJson(request, response, { error: 'invalid_request', meta: { attempts: [] } }, 400);
        }

        if (body.taskId === 'ai.status') {
          if (!['teacher', 'student', 'super_admin'].includes(auth.role)) {
            return sendJson(request, response, { error: 'denied', meta: { attempts: [] } }, 403);
          }
          if (!validStatusInput(body)) {
            return sendJson(request, response, { error: 'invalid_request', meta: { attempts: [] } }, 400);
          }
          return sendJson(request, response, await readStatus(ledger, false, true));
        }
        const task = getTask(body.taskId, taskRegistry);
        if (!task || !task.roles.includes(auth.role)) {
          return sendJson(request, response, { error: 'denied', meta: { attempts: [] } }, 403);
        }
        const validated = task.validateInput(body.input);
        if (!validated.ok) {
          return sendJson(request, response, { error: 'invalid_request', meta: { attempts: [] } }, 400);
        }

        const prompt = task.buildPrompt(validated.value);
        const switches = await ledger.getSwitches();
        const disabledModels = new Set(
          Object.entries(switches)
            .filter(([, state]) => state.disabled)
            .map(([modelId]) => modelId),
        );

        const invokeProvider = createProviderInvoker({
          fetchImpl,
          geminiDirect: true,
        });

        const execution = await routeAiTask({
          task,
          prompt,
          exclude: body.exclude ?? [],
          disabledModels,
          ledger,
          resolveKey: async (provider, keyId) => ledger.resolveSecret(provider, keyId),
          invokeProvider,
          transportMaxBytes: RELAY_MAX_BYTES,
        });

        return sendJson(request, response, execution.body, execution.status);
      }

      if (pathname === '/ai/gemini' && request.method === 'POST') {
        const parsed = await readBoundedBody(request);
        if (parsed.status === 'too_large') return sendJson(request, response, { error: 'body_too_large' }, 413);
        if (parsed.status !== 'ok') return sendJson(request, response, { error: 'invalid_request' }, 400);
        return await proxyLegacy(request, response, 'gemini', parsed.value);
      }

      if (pathname === '/ai/groq' && request.method === 'POST') {
        const parsed = await readBoundedBody(request);
        if (parsed.status === 'too_large') return sendJson(request, response, { error: 'body_too_large' }, 413);
        if (parsed.status !== 'ok') return sendJson(request, response, { error: 'invalid_request' }, 400);
        return await proxyLegacy(request, response, 'groq', parsed.value);
      }

      return sendJson(request, response, { error: 'not_found' }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'provider_unavailable';
      console.error(`[Local AI] ${request.method} ${pathname} failed: ${message}`);
      if (pathname === '/ai/run') {
        return sendJson(request, response, { error: 'unavailable', meta: { attempts: [] } }, 503);
      }
      return sendJson(
        request,
        response,
        { error: message === 'body_too_large' ? message : 'provider_unavailable' },
        message === 'body_too_large' ? 413 : 503,
      );
    }
  });

  return { server, ledger };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const keys = loadEnvKeys();
  const { server } = createLocalAiGatewayServer({ keys });
  server.listen(defaultPort, 'localhost', () => {
    const geminiCount = keys.filter((entry) => entry.provider === 'gemini').length;
    const groqCount = keys.filter((entry) => entry.provider === 'groq').length;
    console.log(
      `[Local AI] Gateway listening on http://localhost:${defaultPort} with ${geminiCount} Gemini key(s) and ${groqCount} Groq key(s).`,
    );
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
