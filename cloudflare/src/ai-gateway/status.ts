import { models, routes } from './tasks/routing.ts';
import type { RouterLedger } from './router.ts';

interface StatusLedger extends Pick<RouterLedger, 'acquire'> {
  getSwitches(): Promise<Record<string, { disabled: boolean }>>;
}

// The three student-facing tasks and teacher suggestions share the light model set.
// Inspect each pool with the exact same selection rules as dispatch, without charging.
export async function readStatus(ledger: StatusLedger, workersAI: boolean, relay: boolean) {
  const switches = await ledger.getSwitches();
  const checkedAt = Date.now();
  let shortestCooldownRemaining: number | undefined;
  for (const id of routes.light) {
    const model = models[id];
    if (switches[id]?.disabled || (model.provider === 'workers-ai' && !workersAI)
      || (model.provider === 'gemini' && !relay)) continue;
    const grant = await ledger.acquire(model.provider, model.providerModel,
      { requestsPerMinute: model.requestsPerMinute, requestsPerDay: model.requestsPerDay },
      undefined, checkedAt, { probe: true });
    if ('keyId' in grant) return { available: true, checkedAt };
    if (grant.error === 'rate_limited' && grant.retryAfter) {
      shortestCooldownRemaining = Math.min(shortestCooldownRemaining ?? Infinity, grant.retryAfter);
    }
  }
  return { available: false, checkedAt, shortestCooldownRemaining };
}

export function validStatusInput(body: Record<string, unknown>) {
  return body.exclude === undefined && body.input !== null && typeof body.input === 'object'
    && !Array.isArray(body.input) && Object.keys(body.input).length === 0;
}
