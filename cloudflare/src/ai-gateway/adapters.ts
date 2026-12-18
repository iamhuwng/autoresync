import { RELAY_MAX_BYTES, utf8ByteLength } from './tasks/routing.ts';
import type { AdapterErrorKind, AdapterResult, InvokeProviderArgs } from './router.ts';
import type { TokenUsage } from './tasks/types.ts';

export const DEFAULT_GEMINI_RELAY_URL = 'https://luyentap-gemini-relay.vercel.app/generateContent';
export const DEFAULT_GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 120_000;

export interface WorkersAiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface ProviderAdapterEnv {
  readonly fetchImpl?: typeof fetch;
  readonly geminiRelayUrl?: string;
  readonly geminiRelayToken?: string;
  readonly geminiDirect?: boolean;
  readonly groqUrl?: string;
  readonly aiBinding?: WorkersAiBinding;
  readonly timeoutMs?: number;
}

export function redactSecrets(text: string, secrets: readonly (string | null | undefined)[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      out = out.replaceAll(secret, '[redacted]');
    }
  }
  return out;
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseRetryAfterHeader(headers: Headers | null | undefined): number | undefined {
  const raw = headers?.get('retry-after')?.trim();
  if (!raw) return undefined;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.ceil(numeric);
  }
  const timestamp = Date.parse(raw);
  if (Number.isFinite(timestamp)) {
    const delta = Math.ceil((timestamp - Date.now()) / 1_000);
    if (delta > 0) return delta;
  }
  return undefined;
}

function parseDurationSeconds(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)s$/i);
  if (!match) return undefined;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

function parseGeminiRetryDelay(parsed: Record<string, unknown> | null): number | undefined {
  const errorObj = parsed?.error;
  if (!errorObj || typeof errorObj !== 'object') return undefined;
  const details = (errorObj as { details?: unknown }).details;
  if (!Array.isArray(details)) return undefined;
  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const type = typeof rec['@type'] === 'string' ? rec['@type'] : '';
    if (type.endsWith('RetryInfo') || 'retryDelay' in rec) {
      const parsedDelay = parseDurationSeconds(rec.retryDelay);
      if (parsedDelay !== undefined) return parsedDelay;
    }
  }
  return undefined;
}

function isGeminiApiKeyInvalid(parsed: Record<string, unknown> | null): boolean {
  const errorObj = parsed?.error;
  if (!errorObj || typeof errorObj !== 'object') return false;
  const rec = errorObj as Record<string, unknown>;
  if (rec.status === 'UNAUTHENTICATED') return true;
  const details = rec.details;
  if (Array.isArray(details)) {
    for (const item of details) {
      if (!item || typeof item !== 'object') continue;
      const reason = (item as Record<string, unknown>).reason;
      if (
        reason === 'API_KEY_INVALID'
        || reason === 'API_KEY_EXPIRED'
        || reason === 'API_KEY_SERVICE_BLOCKED'
      ) {
        return true;
      }
    }
  }
  return false;
}

function isGeminiDailyQuotaExhausted(parsed: Record<string, unknown> | null): boolean {
  const errorObj = parsed?.error;
  if (!errorObj || typeof errorObj !== 'object') return false;
  const rec = errorObj as Record<string, unknown>;
  const details = rec.details;
  let hasStructuredViolations = false;
  if (Array.isArray(details)) {
    for (const item of details) {
      if (!item || typeof item !== 'object') continue;
      const detail = item as Record<string, unknown>;
      const violations = detail.violations;
      if (Array.isArray(violations)) {
        hasStructuredViolations ||= violations.length > 0;
        for (const v of violations) {
          if (!v || typeof v !== 'object') continue;
          const vRec = v as Record<string, unknown>;
          const quotaId = String(vRec.quotaId ?? '');
          const quotaMetric = String(vRec.quotaMetric ?? '');
          if (/PerDay|per_day/i.test(quotaId) || /PerDay|per_day/i.test(quotaMetric)) {
            return true;
          }
        }
      }
    }
  }
  if (hasStructuredViolations) return false;
  const message = typeof rec.message === 'string' ? rec.message : '';
  return /\bPerDay\b|per\s+day|daily\s+quota|limit:\s*0\b/i.test(message);
}

function isGeminiContextTooLarge(parsed: Record<string, unknown> | null, rawBody: string): boolean {
  const errorObj = parsed?.error;
  if (!errorObj || typeof errorObj !== 'object') return false;
  const rec = errorObj as Record<string, unknown>;
  const status = typeof rec.status === 'string' ? rec.status : '';
  const message = typeof rec.message === 'string' ? rec.message : rawBody;
  if (status !== 'INVALID_ARGUMENT' && !/INVALID_ARGUMENT/i.test(rawBody)) {
    return false;
  }
  return /\b(?:input|prompt|context|payload|request body)\s+(?:token count|tokens|size|length|window)\b.*\bexceeds?\b/is.test(message)
    || /\b(?:input(?: text)?|prompt|context|payload|request body) (?:is )?too (?:long|large)\b/i.test(message)
    || /\bmaximum (?:input token count|context length|prompt length|payload size)\b/i.test(message);
}

export function classifyGeminiHttpError(
  status: number,
  headers: Headers | null | undefined,
  rawBody: string,
  viaRelay: boolean,
): { readonly kind: AdapterErrorKind; readonly retryAfter?: number } {
  const parsed = safeJsonParse(rawBody);
  const relayFlatError = viaRelay && typeof parsed?.error === 'string' ? parsed.error : null;

  if (status === 504 || relayFlatError === 'provider_timeout') {
    return { kind: 'timeout' };
  }
  if (status === 413 || relayFlatError === 'request_too_large') {
    return { kind: 'too_large' };
  }

  // Relay-origin auth / request / route errors happen before Google is called.
  if (relayFlatError !== null) {
    if (
      status === 401
      || status === 400
      || status === 404
      || status === 405
      || relayFlatError === 'unauthorized'
      || relayFlatError === 'invalid_request'
      || relayFlatError === 'not_found'
    ) {
      return { kind: 'config_error' };
    }
    if (status >= 500) {
      return { kind: 'server' };
    }
  }

  // Provider-origin 401/403 OR Gemini 400 with structured API_KEY_INVALID reason
  // MUST be checked before generic 400 -> config_error.
  if (status === 401 || status === 403) {
    return { kind: 'auth' };
  }
  if (status === 400 && isGeminiApiKeyInvalid(parsed)) {
    return { kind: 'auth' };
  }

  if (status === 400 && isGeminiContextTooLarge(parsed, rawBody)) {
    return { kind: 'too_large' };
  }

  if (status === 400 || status === 404) {
    return { kind: 'config_error' };
  }

  if (status === 429) {
    const retryAfter = parseGeminiRetryDelay(parsed) ?? parseRetryAfterHeader(headers);
    if (isGeminiDailyQuotaExhausted(parsed)) {
      return {
        kind: 'daily_exhausted',
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      };
    }
    return {
      kind: 'rate_limited',
      ...(retryAfter !== undefined ? { retryAfter } : {}),
    };
  }

  return { kind: 'server' };
}

export function classifyGroqHttpError(
  status: number,
  headers: Headers | null | undefined,
  rawBody: string,
): { readonly kind: AdapterErrorKind; readonly retryAfter?: number } {
  const parsed = safeJsonParse(rawBody);
  const errorObj =
    parsed?.error && typeof parsed.error === 'object'
      ? (parsed.error as Record<string, unknown>)
      : null;
  const errorCode = typeof errorObj?.code === 'string' ? errorObj.code : '';
  const errorMessage = typeof errorObj?.message === 'string' ? errorObj.message : '';

  if (status === 504) {
    return { kind: 'timeout' };
  }
  if (status === 413) {
    return { kind: 'too_large' };
  }
  if (status === 401 || status === 403) {
    return { kind: 'auth' };
  }
  if (status === 400) {
    if (errorCode === 'json_validate_failed') {
      return { kind: 'invalid_provider_output' };
    }
    if (errorCode === 'context_length_exceeded') {
      return { kind: 'too_large' };
    }
    return { kind: 'config_error' };
  }
  if (status === 429) {
    const retryAfter = parseRetryAfterHeader(headers);
    const remainingRequests = headers?.get('x-ratelimit-remaining-requests')?.trim();
    const isDaily =
      remainingRequests === '0'
      || /requests?\s+per\s+day|tokens?\s+per\s+day|\bRPD\b|\bTPD\b|requests_per_day/i.test(
        errorMessage,
      );
    if (isDaily) {
      return {
        kind: 'daily_exhausted',
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      };
    }
    return {
      kind: 'rate_limited',
      ...(retryAfter !== undefined ? { retryAfter } : {}),
    };
  }
  if (status >= 500) {
    return { kind: 'server' };
  }
  return { kind: 'config_error' };
}

export function classifyWorkersAiError(error: unknown): {
  readonly kind: AdapterErrorKind;
  readonly retryAfter?: number;
} {
  const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const errName = typeof errObj.name === 'string' ? errObj.name : '';
  const nestedErrors = Array.isArray(errObj.errors) ? errObj.errors : [];
  const codes = new Set<number>();
  const addCode = (val: unknown) => {
    const n =
      typeof val === 'number'
        ? val
        : typeof val === 'string' && /^\d+$/.test(val.trim())
          ? Number(val)
          : NaN;
    if (Number.isFinite(n)) codes.add(n);
  };
  addCode(errObj.code);
  for (const item of nestedErrors) {
    if (item && typeof item === 'object') {
      addCode((item as Record<string, unknown>).code);
    }
  }
  const msg = [
    error instanceof Error ? error.message : String(error ?? ''),
    ...nestedErrors.map((item) =>
      item && typeof item === 'object'
        ? String((item as Record<string, unknown>).message ?? '')
        : '',
    ),
  ].join(' ');

  if (codes.has(3036) || /\b3036\b|daily\s+free\s+allocation|neuron.*quota/i.test(msg)) {
    return { kind: 'daily_exhausted' };
  }
  if (codes.has(3040) || /\b3040\b|capacity|temporarily\s+overloaded/i.test(msg)) {
    return { kind: 'busy' };
  }
  if (codes.has(3006) || /\b3006\b/u.test(msg)) {
    return { kind: 'too_large' };
  }
  if (
    errName === 'TimeoutError'
    || errName === 'AbortError'
    || codes.has(3007)
    || codes.has(3008)
    || /\b300[78]\b|timed?\s*out|timeout/i.test(msg)
  ) {
    return { kind: 'timeout' };
  }
  return { kind: 'server' };
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function normalizeUsage(raw: Record<string, unknown> | undefined): TokenUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const pt = raw.prompt_tokens ?? raw.promptTokenCount ?? raw.promptTokens;
  const ct = raw.completion_tokens ?? raw.candidatesTokenCount ?? raw.completionTokens;
  const tt = raw.total_tokens ?? raw.totalTokenCount ?? raw.totalTokens;
  const promptTokens = typeof pt === 'number' && Number.isFinite(pt) ? pt : undefined;
  const completionTokens = typeof ct === 'number' && Number.isFinite(ct) ? ct : undefined;
  const totalTokens = typeof tt === 'number' && Number.isFinite(tt) ? tt : undefined;
  if (promptTokens === undefined && completionTokens === undefined && totalTokens === undefined) {
    return undefined;
  }
  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

export function resolveGeminiRelayUrl(rawRelayUrl?: string): string | null {
  const relayUrl = rawRelayUrl?.trim() || DEFAULT_GEMINI_RELAY_URL;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(relayUrl);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'https:') {
    return null;
  }
  return relayUrl;
}

async function invokeGemini(
  args: InvokeProviderArgs,
  env: ProviderAdapterEnv,
): Promise<AdapterResult> {
  const { model, apiKey, prompt, responseFormat, maxOutputTokens } = args;
  const fetchImpl = env.fetchImpl ?? fetch;
  const timeoutMs = env.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const viaRelay = !env.geminiDirect;

  if (!apiKey) {
    return { ok: false, kind: 'config_error' };
  }
  if (viaRelay && !env.geminiRelayToken) {
    return { ok: false, kind: 'config_error' };
  }

  const relayUrl = viaRelay ? resolveGeminiRelayUrl(env.geminiRelayUrl) : null;
  if (viaRelay && !relayUrl) {
    return { ok: false, kind: 'config_error' };
  }

  const url = viaRelay
    ? relayUrl!
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.providerModel)}:generateContent`;

  const headers: Record<string, string> = viaRelay
    ? {
        Authorization: `Bearer ${env.geminiRelayToken}`,
        'X-Provider-Key': apiKey,
        'X-Gemini-Model': model.providerModel,
        'Content-Type': 'application/json',
      }
    : {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      };

  const userParts: Array<
    | { readonly text: string }
    | { readonly inlineData: { readonly mimeType: string; readonly data: string } }
  > = [{ text: prompt.user }];
  if (prompt.images?.length) {
    for (const img of prompt.images) {
      userParts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
    }
  }

  const payload = {
    contents: [{ role: 'user', parts: userParts }],
    ...(prompt.system.trim()
      ? { systemInstruction: { parts: [{ text: prompt.system }] } }
      : {}),
    generationConfig: {
      ...model.providerParams,
      maxOutputTokens,
      ...(responseFormat === 'json' && model.json
        ? { responseMimeType: 'application/json' }
        : {}),
    },
  };
  const serializedBody = JSON.stringify(payload);
  if (!viaRelay && utf8ByteLength(serializedBody) > RELAY_MAX_BYTES) {
    return { ok: false, kind: 'too_large' };
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: serializedBody,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { ok: false, kind: isTimeoutError(error) ? 'timeout' : 'server' };
  }

  let rawText: string;
  try {
    rawText = await response.text();
  } catch (error) {
    return { ok: false, kind: isTimeoutError(error) ? 'timeout' : 'server' };
  }

  if (!response.ok) {
    const redacted = redactSecrets(rawText, [apiKey, env.geminiRelayToken]);
    const classified = classifyGeminiHttpError(response.status, response.headers, redacted, viaRelay);
    return {
      ok: false,
      kind: classified.kind,
      ...(classified.retryAfter !== undefined ? { retryAfter: classified.retryAfter } : {}),
    };
  }

  const parsed = safeJsonParse(rawText);
  if (!parsed) {
    return { ok: false, kind: 'invalid_provider_output' };
  }
  const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];
  const candidate =
    candidates[0] && typeof candidates[0] === 'object'
      ? (candidates[0] as Record<string, unknown>)
      : null;
  const finishReason = typeof candidate?.finishReason === 'string' ? candidate.finishReason : '';
  const content =
    candidate?.content && typeof candidate.content === 'object'
      ? (candidate.content as Record<string, unknown>)
      : null;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  const text = parts
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const rec = part as Record<string, unknown>;
      if (rec.thought === true) return '';
      return typeof rec.text === 'string' ? rec.text : '';
    })
    .join('');
  const usage = normalizeUsage(parsed?.usageMetadata as Record<string, unknown> | undefined);

  if (finishReason === 'MAX_TOKENS') {
    return { ok: true, finish: 'truncated', text, ...(usage ? { usage } : {}) };
  }
  if (finishReason === 'STOP' && text.length > 0) {
    return { ok: true, finish: 'stop', text, ...(usage ? { usage } : {}) };
  }
  return { ok: true, finish: 'blocked', text, ...(usage ? { usage } : {}) };
}

async function invokeGroq(
  args: InvokeProviderArgs,
  env: ProviderAdapterEnv,
): Promise<AdapterResult> {
  const { model, apiKey, prompt, responseFormat, maxOutputTokens } = args;
  const fetchImpl = env.fetchImpl ?? fetch;
  const timeoutMs = env.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;

  if (!apiKey) {
    return { ok: false, kind: 'config_error' };
  }

  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (prompt.system.trim()) {
    messages.push({ role: 'system', content: prompt.system });
  }
  messages.push({ role: 'user', content: prompt.user });

  const payload = {
    model: model.providerModel,
    messages,
    ...model.providerParams,
    max_tokens: maxOutputTokens,
    ...(responseFormat === 'json' && model.json
      ? { response_format: { type: 'json_object' } }
      : {}),
  };

  let response: Response;
  try {
    response = await fetchImpl(env.groqUrl ?? DEFAULT_GROQ_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { ok: false, kind: isTimeoutError(error) ? 'timeout' : 'server' };
  }

  let rawText: string;
  try {
    rawText = await response.text();
  } catch (error) {
    return { ok: false, kind: isTimeoutError(error) ? 'timeout' : 'server' };
  }

  if (!response.ok) {
    const redacted = redactSecrets(rawText, [apiKey]);
    const classified = classifyGroqHttpError(response.status, response.headers, redacted);
    return {
      ok: false,
      kind: classified.kind,
      ...(classified.retryAfter !== undefined ? { retryAfter: classified.retryAfter } : {}),
    };
  }

  const parsed = safeJsonParse(rawText);
  if (!parsed) {
    return { ok: false, kind: 'invalid_provider_output' };
  }
  const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
  const choice =
    choices[0] && typeof choices[0] === 'object'
      ? (choices[0] as Record<string, unknown>)
      : null;
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : '';
  const message =
    choice?.message && typeof choice.message === 'object'
      ? (choice.message as Record<string, unknown>)
      : null;
  const text = typeof message?.content === 'string' ? message.content : '';
  const usage = normalizeUsage(parsed?.usage as Record<string, unknown> | undefined);

  if (finishReason === 'length') {
    return { ok: true, finish: 'truncated', text, ...(usage ? { usage } : {}) };
  }
  if (finishReason === 'stop' && text.length > 0) {
    return { ok: true, finish: 'stop', text, ...(usage ? { usage } : {}) };
  }
  return { ok: true, finish: 'blocked', text, ...(usage ? { usage } : {}) };
}

async function invokeWorkersAi(
  args: InvokeProviderArgs,
  env: ProviderAdapterEnv,
): Promise<AdapterResult> {
  const { model, prompt, responseFormat, maxOutputTokens } = args;
  if (!env.aiBinding || typeof env.aiBinding.run !== 'function') {
    return { ok: false, kind: 'config_error' };
  }

  type WorkersAiMessageContent =
    | string
    | Array<
        | { readonly type: 'text'; readonly text: string }
        | { readonly type: 'image_url'; readonly image_url: { readonly url: string } }
      >;
  const messages: Array<{ role: 'system' | 'user'; content: WorkersAiMessageContent }> = [];
  if (prompt.system.trim()) {
    messages.push({ role: 'system', content: prompt.system });
  }
  const userContent: WorkersAiMessageContent = prompt.images?.length
    ? [
        { type: 'text', text: prompt.user },
        ...prompt.images.map((img) => ({
          type: 'image_url' as const,
          image_url: { url: `data:${img.mimeType};base64,${img.data}` },
        })),
      ]
    : prompt.user;
  messages.push({ role: 'user', content: userContent });

  const input: Record<string, unknown> = {
    messages,
    ...model.providerParams,
    max_completion_tokens: maxOutputTokens,
    ...(responseFormat === 'json' && model.json
      ? { response_format: { type: 'json_object' } }
      : {}),
  };

  const timeoutMs = env.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  let raw: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new Error('Workers AI request timed out');
        timeoutErr.name = 'TimeoutError';
        reject(timeoutErr);
      }, timeoutMs);
    });
    raw = await Promise.race([env.aiBinding.run(model.providerModel, input), timeoutPromise]);
  } catch (error) {
    return { ok: false, ...classifyWorkersAiError(error) };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }

  const parsed =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  if (!parsed) {
    return { ok: false, kind: 'invalid_provider_output' };
  }
  const hasChoices = Array.isArray(parsed.choices) && parsed.choices.length > 0;
  const choice =
    hasChoices && parsed.choices[0] && typeof parsed.choices[0] === 'object'
      ? (parsed.choices[0] as Record<string, unknown>)
      : null;
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : '';
  const message =
    choice?.message && typeof choice.message === 'object'
      ? (choice.message as Record<string, unknown>)
      : null;
  const usage = normalizeUsage(parsed.usage as Record<string, unknown> | undefined);

  if (hasChoices) {
    const text = typeof message?.content === 'string' ? message.content : '';
    if (finishReason === 'length') {
      return { ok: true, finish: 'truncated', text, ...(usage ? { usage } : {}) };
    }
    if (finishReason === 'stop' && text.length > 0) {
      return { ok: true, finish: 'stop', text, ...(usage ? { usage } : {}) };
    }
    return { ok: true, finish: 'blocked', text, ...(usage ? { usage } : {}) };
  }

  if (typeof parsed.response === 'string') {
    const text = parsed.response;
    if (text.length > 0) {
      return { ok: true, finish: 'stop', text, ...(usage ? { usage } : {}) };
    }
    return { ok: true, finish: 'blocked', text: '', ...(usage ? { usage } : {}) };
  }

  return { ok: false, kind: 'invalid_provider_output' };
}

export function createProviderInvoker(
  env: ProviderAdapterEnv,
): (args: InvokeProviderArgs) => Promise<AdapterResult> {
  return async (args: InvokeProviderArgs): Promise<AdapterResult> => {
    if (args.model.provider === 'gemini') {
      return invokeGemini(args, env);
    }
    if (args.model.provider === 'groq') {
      return invokeGroq(args, env);
    }
    return invokeWorkersAi(args, env);
  };
}
