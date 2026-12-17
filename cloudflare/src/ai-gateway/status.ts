import { models, routes, type ModelId } from './tasks/routing.ts';
import type { RouterLedger } from './router.ts';

interface StatusLedger extends Pick<RouterLedger, 'acquire'> {
  getSwitches(): Promise<Record<string, { disabled: boolean }>>;
}

export interface RouteStatusSummary {
  readonly available: boolean;
  readonly shortestCooldownRemaining?: number;
}

export interface ReadStatusOptions {
  readonly groqConfigured?: boolean;
}

async function probeRoute(
  ledger: StatusLedger,
  routeIds: readonly ModelId[],
  switches: Record<string, { disabled: boolean }>,
  workersAI: boolean,
  relay: boolean,
  groqConfigured: boolean,
  checkedAt: number,
): Promise<RouteStatusSummary> {
  let shortestCooldownRemaining: number | undefined;
  for (const id of routeIds) {
    const model = models[id];
    if (
      switches[id]?.disabled
      || (model.provider === 'workers-ai' && !workersAI)
      || (model.provider === 'gemini' && !relay)
      || (model.provider === 'groq' && !groqConfigured)
    ) {
      continue;
    }
    const grant = await ledger.acquire(
      model.provider,
      model.providerModel,
      { requestsPerMinute: model.requestsPerMinute, requestsPerDay: model.requestsPerDay },
      undefined,
      checkedAt,
      { probe: true },
    );
    if ('keyId' in grant) {
      return { available: true };
    }
    if (grant.error === 'rate_limited' && grant.retryAfter) {
      shortestCooldownRemaining = Math.min(shortestCooldownRemaining ?? Infinity, grant.retryAfter);
    }
  }
  return {
    available: false,
    ...(shortestCooldownRemaining !== undefined ? { shortestCooldownRemaining } : {}),
  };
}

// Inspect both light (student/teacher interactive) and heavy (Gemini-only import/parsing)
// routes with the exact same selection rules as dispatch, without charging quota.
export async function readStatus(
  ledger: StatusLedger,
  workersAI: boolean,
  relay: boolean,
  options: ReadStatusOptions = {},
) {
  const switches = await ledger.getSwitches();
  const checkedAt = Date.now();
  const groqConfigured = options.groqConfigured ?? true;
  const light = await probeRoute(
    ledger,
    routes.light,
    switches,
    workersAI,
    relay,
    groqConfigured,
    checkedAt,
  );
  const heavy = await probeRoute(
    ledger,
    routes.heavy,
    switches,
    workersAI,
    relay,
    groqConfigured,
    checkedAt,
  );
  return {
    available: light.available,
    checkedAt,
    ...(light.shortestCooldownRemaining !== undefined
      ? { shortestCooldownRemaining: light.shortestCooldownRemaining }
      : {}),
    routes: {
      light,
      heavy,
    },
  };
}

export function validStatusInput(body: Record<string, unknown>) {
  return body.exclude === undefined && body.input !== null && typeof body.input === 'object'
    && !Array.isArray(body.input) && Object.keys(body.input).length === 0;
}
