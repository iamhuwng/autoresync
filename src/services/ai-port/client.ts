import { getAuth } from 'firebase/auth';
import type {
  AiRunErrorCode,
  AiRunMetaError,
  AiRunMetaSuccess,
  AttemptRecord,
  ModelId,
  ResponseFormat,
} from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import { parseStrictJsonOutput } from './json-output';

export type AiPortErrorCode = AiRunErrorCode | 'invalid_output';

export type OutputValidatorResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message?: string };

export interface AiPortRunOptions<TOutput = string> {
  readonly exclude?: readonly string[];
  readonly responseFormat?: ResponseFormat;
  readonly validate?: (parsed: unknown) => OutputValidatorResult<TOutput>;
  readonly signal?: AbortSignal;
  /** Authenticated session supplied by a non-browser caller. */
  readonly gatewaySession?: { readonly baseUrl: string; readonly token: string };
}

export type AiPortResult<TOutput = string> =
  | {
      readonly ok: true;
      readonly data: TOutput;
      readonly text: string;
      readonly meta: AiRunMetaSuccess;
    }
  | {
      readonly ok: false;
      readonly error: AiPortErrorCode;
      readonly status?: number;
      readonly retryAfter?: number;
      readonly truncatedJson?: boolean;
      readonly message?: string;
      readonly rawText?: string;
      readonly provider?: AiRunMetaSuccess['provider'];
      readonly model?: ModelId;
      readonly meta: AiRunMetaError;
    };

export interface ModelSwitchState {
  readonly disabled: boolean;
}

export type ModelSwitchesMap = Record<ModelId, ModelSwitchState>;

export interface AiPoolHealthEntry {
  readonly provider: string;
  readonly keyId: string;
  readonly model: string;
  readonly requestsThisMinute: number;
  readonly requestsToday: number;
  readonly cooldownUntil: number | null;
  readonly cooldownRemainingSeconds: number;
  readonly cooldownReason: string | null;
}

export interface AiGatewayHealth {
  readonly timestamp: number;
  readonly keys: {
    readonly gemini: { readonly active: number; readonly total: number };
    readonly groq: { readonly active: number; readonly total: number };
  };
  readonly switches: ModelSwitchesMap;
  readonly pools: readonly AiPoolHealthEntry[];
}

export interface AiRouteAvailability {
  readonly available: boolean;
  readonly shortestCooldownRemaining?: number;
}

export interface AiGatewayStatusResponse {
  readonly available: boolean;
  readonly checkedAt: number;
  readonly shortestCooldownRemaining?: number;
  readonly routes?: {
    readonly light: AiRouteAvailability;
    readonly heavy: AiRouteAvailability;
  };
}

export interface ReconcileAiKeysResult {
  readonly reconciled: boolean;
  readonly added: number;
  readonly updated: number;
  readonly removed: number;
  readonly total: number;
}

const KNOWN_RUN_ERRORS = new Set<AiRunErrorCode>([
  'denied',
  'invalid_request',
  'too_large',
  'rate_limited',
  'unavailable',
  'truncated',
  'blocked',
]);

const VALID_PROVIDERS = new Set<AiRunMetaSuccess['provider']>(['groq', 'workers-ai', 'gemini']);

async function readJsonObjectSafely(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const raw: unknown = await response.json();
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isValidRouteAvailability(raw: unknown): raw is AiRouteAvailability {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.available !== 'boolean') return false;
  if (
    obj.shortestCooldownRemaining !== undefined
    && (typeof obj.shortestCooldownRemaining !== 'number' || !Number.isFinite(obj.shortestCooldownRemaining))
  ) {
    return false;
  }
  return true;
}

function gatewayEndpoint(): string | undefined {
  return import.meta.env.VITE_THCS_GEMMA_WORKER_URL?.trim().replace(/\/+$/, '');
}

async function getBearerToken(): Promise<{ baseUrl: string; token: string } | null> {
  const baseUrl = gatewayEndpoint();
  const user = getAuth().currentUser;
  if (!baseUrl || !user) return null;
  const token = await user.getIdToken();
  return { baseUrl, token };
}

function normalizeAttempts(raw: unknown): AttemptRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: AttemptRecord[] = [];
  for (const item of raw) {
    if (
      item
      && typeof item === 'object'
      && typeof (item as Record<string, unknown>).model === 'string'
      && typeof (item as Record<string, unknown>).outcome === 'string'
    ) {
      out.push({
        model: (item as { model: string }).model,
        outcome: (item as { outcome: AttemptRecord['outcome'] }).outcome,
      });
    }
  }
  return out;
}

/**
 * Deduplicate model IDs from previous exclusions and `meta.attempts` for caller-driven retries.
 */
export function collectExcludedModels(
  attempts: readonly AttemptRecord[],
  existingExclude: readonly string[] = [],
): string[] {
  const set = new Set<string>(existingExclude);
  for (const entry of attempts) {
    if (entry.model) set.add(entry.model);
  }
  return [...set];
}

/**
 * Execute a named AI task through the gateway Worker (`POST /ai/run`).
 * Never loops or repairs JSON on its own.
 */
export async function run<TOutput = string>(
  taskId: string,
  input: unknown,
  opts: AiPortRunOptions<TOutput> = {},
): Promise<AiPortResult<TOutput>> {
  let response: Response;
  try {
    const auth = opts.gatewaySession ?? await getBearerToken();
    if (!auth) return { ok: false, error: 'unavailable', meta: { attempts: [] } };

    const requestBody: Record<string, unknown> = { taskId, input };
    if (opts.exclude && opts.exclude.length > 0) {
      requestBody.exclude = [...opts.exclude];
    }
    response = await fetch(`${auth.baseUrl.replace(/\/+$/, '')}/ai/run`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
  } catch {
    return {
      ok: false,
      error: 'unavailable',
      meta: { attempts: [] },
    };
  }

  const parsedBody = await readJsonObjectSafely(response);

  const metaObj =
    parsedBody?.meta && typeof parsedBody.meta === 'object'
      ? (parsedBody.meta as Record<string, unknown>)
      : null;
  const attempts = normalizeAttempts(metaObj?.attempts);

  if (!response.ok) {
    const rawError = typeof parsedBody?.error === 'string' ? parsedBody.error : '';
    const errorCode: AiRunErrorCode = KNOWN_RUN_ERRORS.has(rawError as AiRunErrorCode)
      ? (rawError as AiRunErrorCode)
      : response.status === 401 || response.status === 403
        ? 'denied'
        : response.status === 413
          ? 'too_large'
          : response.status === 429
            ? 'rate_limited'
            : 'unavailable';
    const retryAfter =
      typeof parsedBody?.retryAfter === 'number' && Number.isFinite(parsedBody.retryAfter)
        ? parsedBody.retryAfter
        : undefined;
    return {
      ok: false,
      error: errorCode,
      status: response.status,
      ...(retryAfter !== undefined ? { retryAfter } : {}),
      meta: { attempts },
    };
  }

  if (
    !parsedBody
    || typeof parsedBody.text !== 'string'
    || typeof metaObj?.provider !== 'string'
    || !VALID_PROVIDERS.has(metaObj.provider as AiRunMetaSuccess['provider'])
    || typeof metaObj.model !== 'string'
    || !metaObj.model.trim()
  ) {
    return {
      ok: false,
      error: 'unavailable',
      status: response.status,
      message: 'Invalid AI gateway response envelope',
      meta: { attempts },
    };
  }

  const text = parsedBody.text;
  const meta: AiRunMetaSuccess = {
    provider: metaObj.provider as AiRunMetaSuccess['provider'],
    model: metaObj.model as ModelId,
    taskVersion: typeof metaObj.taskVersion === 'number' ? metaObj.taskVersion : 1,
    ...(metaObj.usage && typeof metaObj.usage === 'object'
      ? { usage: metaObj.usage as AiRunMetaSuccess['usage'] }
      : {}),
    attempts,
  };

  if (opts.responseFormat === 'json') {
    const jsonOutcome = parseStrictJsonOutput(text);
    if (!jsonOutcome.ok) {
      return {
        ok: false,
        error: 'invalid_output',
        truncatedJson: jsonOutcome.truncatedJson,
        message: jsonOutcome.reason,
        rawText: text.slice(0, 4000),
        provider: meta.provider,
        model: meta.model,
        meta: { attempts },
      };
    }

    if (opts.validate) {
      const validated = opts.validate(jsonOutcome.value);
      if (!validated.ok) {
        return {
          ok: false,
          error: 'invalid_output',
          truncatedJson: false,
          ...(validated.message ? { message: validated.message } : {}),
          rawText: text.slice(0, 4000),
          provider: meta.provider,
          model: meta.model,
          meta: { attempts },
        };
      }
      return {
        ok: true,
        data: validated.value,
        text,
        meta,
      };
    }

    return {
      ok: true,
      data: jsonOutcome.value as TOutput,
      text,
      meta,
    };
  }

  // Text mode: return text untouched (optionally validated if caller provided validate).
  if (opts.validate) {
    const validated = opts.validate(text);
    if (!validated.ok) {
      return {
        ok: false,
        error: 'invalid_output',
        ...(validated.message ? { message: validated.message } : {}),
        meta: { attempts },
      };
    }
    return {
      ok: true,
      data: validated.value,
      text,
      meta,
    };
  }

  return {
    ok: true,
    data: text as TOutput,
    text,
    meta,
  };
}

async function authenticatedRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const auth = await getBearerToken();
  if (!auth) throw new Error('AI gateway unavailable');
  const response = await fetch(`${auth.baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
  const body = await readJsonObjectSafely(response);
  if (!response.ok) {
    const errorText = typeof body?.error === 'string' && body.error
      ? body.error
      : 'AI gateway request failed';
    throw new Error(`${response.status} ${errorText}`);
  }
  if (!body) {
    throw new Error('Invalid JSON response from AI gateway');
  }
  return body as T;
}

export async function getAiModelSwitches(): Promise<ModelSwitchesMap> {
  const result = await authenticatedRequest<{ switches: ModelSwitchesMap }>('/ai/switches');
  return result.switches;
}

export async function setAiModelSwitch(
  modelId: ModelId,
  disabled: boolean,
): Promise<ModelSwitchesMap> {
  const result = await authenticatedRequest<{ switches: ModelSwitchesMap }>('/ai/switches', {
    method: 'PATCH',
    body: JSON.stringify({ modelId, disabled }),
  });
  return result.switches;
}

export async function getAiGatewayStatus(): Promise<AiGatewayStatusResponse> {
  const result = await authenticatedRequest<AiGatewayStatusResponse>('/ai/run', {
    method: 'POST', body: JSON.stringify({ taskId: 'ai.status', input: {} }), signal: AbortSignal.timeout(5000),
  });
  const routesValid =
    result.routes === undefined
    || (
      result.routes !== null
      && typeof result.routes === 'object'
      && isValidRouteAvailability(result.routes.light)
      && isValidRouteAvailability(result.routes.heavy)
    );
  if (typeof result.available !== 'boolean' || !Number.isFinite(result.checkedAt)
    || (result.shortestCooldownRemaining !== undefined && !Number.isFinite(result.shortestCooldownRemaining))
    || !routesValid) {
    throw new Error('Invalid availability response');
  }
  return result;
}

export async function getAiGatewayHealth(): Promise<AiGatewayHealth> {
  return authenticatedRequest<AiGatewayHealth>('/ai/health');
}

export async function reconcileAiKeys(): Promise<ReconcileAiKeysResult> {
  return authenticatedRequest<ReconcileAiKeysResult>('/ai/keys/reconcile', {
    method: 'POST',
  });
}

export const aiPort = {
  run,
  collectExcludedModels,
  getAiModelSwitches,
  setAiModelSwitch,
  getAiGatewayHealth,
  reconcileAiKeys,
};
