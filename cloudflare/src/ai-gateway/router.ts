import {
  RELAY_MAX_BYTES,
  TOKENS_PER_BYTE,
  models as defaultModels,
  routes as defaultRoutes,
  utf8ByteLength,
} from './tasks/routing.ts';
import type {
  ModelId,
  ModelProfile,
  ProviderName,
  RouteName,
} from './tasks/routing.ts';
import type {
  AiRunErrorResponse,
  AiRunSuccessResponse,
  AttemptOutcome,
  AttemptRecord,
  RenderedPrompt,
  ResponseFormat,
  TaskDefinition,
  TokenUsage,
} from './tasks/types.ts';

export interface PoolLimits {
  readonly requestsPerMinute: number | null;
  readonly requestsPerDay: number | null;
}

export interface PoolRef {
  readonly provider: ProviderName;
  readonly keyId: string;
  readonly model: string;
}

export type AcquireResult =
  | { readonly keyId: string }
  | { readonly error: 'no_keys' }
  | { readonly error: 'rate_limited'; readonly daily?: boolean; readonly retryAfter?: number }
  | { readonly error: 'key_unavailable' };

export type ReportOutcome =
  | 'rate_limited'
  | 'daily_exhausted'
  | 'auth'
  | 'key_unavailable';

export interface AcquireOptions {
  readonly probe?: boolean;
  readonly serverFailedKeyIds?: readonly string[];
}

export interface RouterLedger {
  acquire(
    provider: ProviderName,
    model: string,
    limits: PoolLimits,
    keyId?: string,
    nowMs?: number,
    options?: AcquireOptions,
  ): Promise<AcquireResult>;
  report(
    pool: PoolRef,
    outcome: ReportOutcome,
    retryAfterSeconds?: number,
  ): Promise<{ readonly retryAfter?: number } | void>;
}

export type AdapterErrorKind =
  | 'rate_limited'
  | 'daily_exhausted'
  | 'too_large'
  | 'auth'
  | 'invalid_provider_output'
  | 'config_error'
  | 'busy'
  | 'server'
  | 'timeout';

export type AdapterResult =
  | {
      readonly ok: true;
      readonly finish: 'stop' | 'truncated' | 'blocked';
      readonly text: string;
      readonly usage?: TokenUsage;
    }
  | {
      readonly ok: false;
      readonly kind: AdapterErrorKind;
      readonly retryAfter?: number;
    };

export interface InvokeProviderArgs {
  readonly model: ModelProfile;
  readonly apiKey: string | null;
  readonly prompt: RenderedPrompt;
  readonly responseFormat: ResponseFormat;
  readonly maxOutputTokens: number;
}

export interface RouteExecutionResult {
  readonly status: number;
  readonly body: AiRunSuccessResponse | AiRunErrorResponse;
  readonly estimatedInputTokens: number;
  readonly renderedBytes: number;
}

export interface RouteAiTaskOptions<TInput = unknown> {
  readonly task: TaskDefinition<TInput>;
  readonly prompt: RenderedPrompt;
  readonly exclude?: readonly string[];
  readonly disabledModels?: ReadonlySet<string>;
  readonly ledger: RouterLedger;
  readonly resolveKey: (provider: 'gemini' | 'groq', keyId: string) => Promise<string | null>;
  readonly invokeProvider: (args: InvokeProviderArgs) => Promise<AdapterResult>;
  readonly transportMaxBytes?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly modelsRegistry?: Readonly<Record<string, ModelProfile>>;
  readonly routesRegistry?: Readonly<Record<RouteName, readonly ModelId[]>>;
}

const MAX_UPSTREAM_ATTEMPTS = 3;
const MAX_KEY_UNAVAILABLE_SKIPS_PER_MODEL = 32;

const RATE_OR_SIZE_ONLY = new Set<AttemptOutcome>([
  'too_large',
  'rate_limited',
  'daily_exhausted',
]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = (globalThis as unknown as {
      setTimeout: (fn: () => void, delay: number) => unknown;
    }).setTimeout;
    timer(resolve, ms);
  });
}

export function computeOutputTokenLimit(
  model: ModelProfile,
  task: Pick<TaskDefinition<unknown>, 'requestedOutputTokens'>,
  estimatedInputTokens: number,
): number {
  if (model.provider === 'groq' && model.tokensPerMinute !== null) {
    return Math.min(
      task.requestedOutputTokens,
      model.maxOutputTokens,
      Math.max(1, model.tokensPerMinute - estimatedInputTokens),
    );
  }
  return Math.min(task.requestedOutputTokens, model.maxOutputTokens);
}

export function evaluateTerminalError(
  attempts: readonly AttemptRecord[],
  lastUpstreamOutcome: AttemptOutcome | undefined,
  soonestRetryAfter: number | undefined,
): { readonly status: number; readonly body: AiRunErrorResponse } {
  if (attempts.length > 0 && attempts.every((entry) => entry.outcome === 'too_large')) {
    return {
      status: 413,
      body: { error: 'too_large', meta: { attempts } },
    };
  }

  const hasRateOrDaily = attempts.some(
    (entry) => entry.outcome === 'rate_limited' || entry.outcome === 'daily_exhausted',
  );
  if (hasRateOrDaily && attempts.every((entry) => RATE_OR_SIZE_ONLY.has(entry.outcome))) {
    return {
      status: 429,
      body: {
        error: 'rate_limited',
        ...(soonestRetryAfter !== undefined ? { retryAfter: soonestRetryAfter } : {}),
        meta: { attempts },
      },
    };
  }

  if (lastUpstreamOutcome === 'blocked') {
    return {
      status: 422,
      body: { error: 'blocked', meta: { attempts } },
    };
  }

  if (lastUpstreamOutcome === 'truncated') {
    return {
      status: 422,
      body: { error: 'truncated', meta: { attempts } },
    };
  }

  if (lastUpstreamOutcome === 'timeout') {
    return {
      status: 504,
      body: { error: 'unavailable', meta: { attempts } },
    };
  }

  return {
    status: 503,
    body: { error: 'unavailable', meta: { attempts } },
  };
}

export async function routeAiTask<TInput = unknown>(
  options: RouteAiTaskOptions<TInput>,
): Promise<RouteExecutionResult> {
  const {
    task,
    prompt,
    exclude = [],
    disabledModels = new Set<string>(),
    ledger,
    resolveKey,
    invokeProvider,
    transportMaxBytes = RELAY_MAX_BYTES,
    sleep = defaultSleep,
    random = Math.random,
    modelsRegistry = defaultModels,
    routesRegistry = defaultRoutes,
  } = options;

  const renderedBytes = utf8ByteLength(prompt.system) + utf8ByteLength(prompt.user);
  const estimatedInputTokens = Math.ceil(renderedBytes * TOKENS_PER_BYTE);

  const fullRouteIds = routesRegistry[task.route] ?? [];
  const fullRouteProfiles: ModelProfile[] = [];
  for (const id of fullRouteIds) {
    const profile = modelsRegistry[id];
    if (profile) fullRouteProfiles.push(profile);
  }

  // Largest-context exemption is evaluated strictly on the route's FULL model list.
  let maxContextInRoute = 0;
  for (const profile of fullRouteProfiles) {
    if (profile.maxInputTokens > maxContextInRoute) {
      maxContextInRoute = profile.maxInputTokens;
    }
  }

  const excludeSet = new Set(exclude);
  const candidates = fullRouteProfiles.filter(
    (profile) => !disabledModels.has(profile.id) && !excludeSet.has(profile.id),
  );

  if (candidates.length === 0) {
    return {
      status: 503,
      body: { error: 'unavailable', meta: { attempts: [] } },
      estimatedInputTokens,
      renderedBytes,
    };
  }

  const fittingModels = candidates.filter((profile) => {
    if (task.minOutputTokens > profile.maxOutputTokens) return false;
    if (renderedBytes > transportMaxBytes) return false;

    const isLargestContextInRoute = profile.maxInputTokens === maxContextInRoute;
    const fitsContext = estimatedInputTokens + task.minOutputTokens <= profile.maxInputTokens;
    const fitsTpm =
      profile.tokensPerMinute === null
      || estimatedInputTokens + task.minOutputTokens <= profile.tokensPerMinute;

    // Groq's tokensPerMinute headroom check is NEVER bypassed, even if larger models are disabled/excluded.
    if (profile.provider === 'groq') {
      return fitsContext && fitsTpm;
    }

    if (isLargestContextInRoute) {
      return true;
    }

    return fitsContext && fitsTpm;
  });

  if (fittingModels.length === 0) {
    return {
      status: 413,
      body: { error: 'too_large', meta: { attempts: [] } },
      estimatedInputTokens,
      renderedBytes,
    };
  }

  // Per-model cap is fixed once at dispatch start from fittingModels.length.
  const perModelCap = fittingModels.length > 1 ? 2 : 3;
  const attempts: AttemptRecord[] = [];
  const configErroredProviders = new Set<ProviderName>();
  let upstreamAttempts = 0;
  let lastUpstreamOutcome: AttemptOutcome | undefined;
  let soonestRetryAfter: number | undefined;
  const ledgerUnavailable = (): RouteExecutionResult => ({
    status: 503,
    body: { error: 'unavailable', meta: { attempts } },
    estimatedInputTokens,
    renderedBytes,
  });

  const trackRetryAfter = (seconds?: number): void => {
    if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
      const rounded = Math.ceil(seconds);
      soonestRetryAfter =
        soonestRetryAfter === undefined ? rounded : Math.min(soonestRetryAfter, rounded);
    }
  };

  for (
    let modelIdx = 0;
    modelIdx < fittingModels.length && upstreamAttempts < MAX_UPSTREAM_ATTEMPTS;
    modelIdx += 1
  ) {
    const model = fittingModels[modelIdx]!;
    if (configErroredProviders.has(model.provider)) {
      continue;
    }

    let modelUpstreamAttempts = 0;
    let kvSkipCount = 0;
    const serverFailedKeyIds: string[] = [];
    const maxOutputTokens = computeOutputTokenLimit(model, task, estimatedInputTokens);
    const limits = { requestsPerMinute: model.requestsPerMinute, requestsPerDay: model.requestsPerDay };

    while (upstreamAttempts < MAX_UPSTREAM_ATTEMPTS && modelUpstreamAttempts < perModelCap) {
      let grant: AcquireResult;
      try {
        grant = serverFailedKeyIds.length > 0
          ? await ledger.acquire(model.provider, model.providerModel, limits, undefined, undefined, { serverFailedKeyIds })
          : await ledger.acquire(model.provider, model.providerModel, limits);
      } catch {
        return ledgerUnavailable();
      }

      if ('error' in grant) {
        if (grant.error === 'no_keys' || grant.error === 'key_unavailable') {
          attempts.push({ model: model.id, outcome: 'no_keys' });
          break;
        }
        attempts.push({ model: model.id, outcome: grant.daily ? 'daily_exhausted' : 'rate_limited' });
        trackRetryAfter(grant.retryAfter);
        break;
      }

      let apiKey: string | null = null;
      if (model.provider !== 'workers-ai') {
        apiKey = await resolveKey(model.provider, grant.keyId);
        if (!apiKey) {
          attempts.push({ model: model.id, outcome: 'key_unavailable' });
          try {
            await ledger.report(
              { provider: model.provider, keyId: grant.keyId, model: model.providerModel },
              'key_unavailable',
            );
          } catch {
            return ledgerUnavailable();
          }
          kvSkipCount += 1;
          if (kvSkipCount >= MAX_KEY_UNAVAILABLE_SKIPS_PER_MODEL) {
            break;
          }
          continue;
        }
      }

      // If retrying the same model after a server error with the same key, apply 1-2s jittered backoff.
      if (serverFailedKeyIds.includes(grant.keyId)) {
        const delayMs = 1_000 + Math.floor(random() * 1_000);
        await sleep(delayMs);
      }

      upstreamAttempts += 1;
      modelUpstreamAttempts += 1;

      const result = await invokeProvider({
        model,
        apiKey,
        prompt,
        responseFormat: task.responseFormat,
        maxOutputTokens,
      });

      if (result.ok) {
        if (result.finish === 'stop') {
          attempts.push({ model: model.id, outcome: 'ok' });
          return {
            status: 200,
            body: {
              text: result.text,
              meta: {
                provider: model.provider,
                model: model.id,
                taskVersion: task.version,
                ...(result.usage ? { usage: result.usage } : {}),
                attempts,
              },
            },
            estimatedInputTokens,
            renderedBytes,
          };
        }

        if (result.finish === 'truncated') {
          attempts.push({ model: model.id, outcome: 'truncated' });
          lastUpstreamOutcome = 'truncated';
          // If this model's output budget was clamped below requestedOutputTokens (e.g. Groq 6k TPM)
          // and a subsequent candidate offers strictly higher output headroom, fall back to it.
          const hasHigherHeadroomAhead = maxOutputTokens < task.requestedOutputTokens
            && fittingModels
              .slice(modelIdx + 1)
              .some((candidate) => (
                !configErroredProviders.has(candidate.provider)
                && computeOutputTokenLimit(candidate, task, estimatedInputTokens) > maxOutputTokens
              ));
          if (hasHigherHeadroomAhead) {
            break;
          }
          return {
            status: 422,
            body: {
              error: 'truncated',
              meta: { attempts },
            },
            estimatedInputTokens,
            renderedBytes,
          };
        }

        attempts.push({ model: model.id, outcome: 'blocked' });
        lastUpstreamOutcome = 'blocked';
        break;
      }

      const pool: PoolRef = {
        provider: model.provider,
        keyId: grant.keyId,
        model: model.providerModel,
      };

      if (result.kind === 'timeout') {
        attempts.push({ model: model.id, outcome: 'timeout' });
        lastUpstreamOutcome = 'timeout';
        return {
          status: 504,
          body: {
            error: 'unavailable',
            meta: { attempts },
          },
          estimatedInputTokens,
          renderedBytes,
        };
      }

      if (result.kind === 'rate_limited' || result.kind === 'auth' || result.kind === 'daily_exhausted') {
        attempts.push({ model: model.id, outcome: result.kind });
        lastUpstreamOutcome = result.kind;
        try {
          if (result.kind === 'auth') {
            await ledger.report(pool, 'auth');
          } else {
            const reported = await ledger.report(pool, result.kind, result.retryAfter);
            trackRetryAfter(reported?.retryAfter ?? result.retryAfter);
          }
        } catch {
          return ledgerUnavailable();
        }
        if (model.provider === 'workers-ai') {
          break;
        }
        continue;
      }

      if (result.kind === 'too_large') {
        attempts.push({ model: model.id, outcome: 'too_large' });
        lastUpstreamOutcome = 'too_large';
        break;
      }

      if (result.kind === 'busy') {
        attempts.push({ model: model.id, outcome: 'busy' });
        lastUpstreamOutcome = 'busy';
        break;
      }

      if (result.kind === 'invalid_provider_output') {
        attempts.push({ model: model.id, outcome: 'invalid_provider_output' });
        lastUpstreamOutcome = 'invalid_provider_output';
        break;
      }

      if (result.kind === 'config_error') {
        attempts.push({ model: model.id, outcome: 'config_error' });
        lastUpstreamOutcome = 'config_error';
        configErroredProviders.add(model.provider);
        const hasDifferentProviderAhead = fittingModels
          .slice(modelIdx + 1)
          .some((candidate) => !configErroredProviders.has(candidate.provider));
        if (!hasDifferentProviderAhead) {
          return {
            status: 503,
            body: {
              error: 'unavailable',
              meta: { attempts },
            },
            estimatedInputTokens,
            renderedBytes,
          };
        }
        break;
      }

      // 'server' (non-timeout 5xx / transient network error)
      attempts.push({ model: model.id, outcome: 'server' });
      lastUpstreamOutcome = 'server';
      const hasUnvisitedAhead = fittingModels
        .slice(modelIdx + 1)
        .some((candidate) => !configErroredProviders.has(candidate.provider));
      if (hasUnvisitedAhead) {
        break;
      }
      serverFailedKeyIds.push(grant.keyId);
    }
  }

  const terminal = evaluateTerminalError(attempts, lastUpstreamOutcome, soonestRetryAfter);
  return {
    status: terminal.status,
    body: terminal.body,
    estimatedInputTokens,
    renderedBytes,
  };
}
