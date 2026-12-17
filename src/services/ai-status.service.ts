import { getAiGatewayStatus, type AiRouteAvailability } from './ai-port/client';
export interface AIAvailability {
  available: boolean;
  inconclusive?: boolean;
  shortestCooldownRemaining?: number;
  routes?: {
    light: AiRouteAvailability;
    heavy: AiRouteAvailability;
  };
  reason?: string;
  checkedAt: number;
}
export interface AIStatusSnapshot { loaded: boolean; details: AIAvailability | null }
const CACHE_TTL_MS = 15_000;
const POLL_INTERVAL_MS = 30_000;
const CONSECUTIVE_FAILURE_THRESHOLD = 2;
const listeners = new Set<() => void>();
let cached: AIAvailability | null = null;
let cacheAt = 0;
let consecutiveFailures = 0;
let inFlight: Promise<AIAvailability> | null = null;
let snapshot: AIStatusSnapshot = { loaded: false, details: null };
let interval: ReturnType<typeof setInterval> | null = null;
function emit() { listeners.forEach((listener) => listener()); }
async function fetchStatus(force = false): Promise<AIAvailability> {
  if (!force && cached && Date.now() - cacheAt < CACHE_TTL_MS) return cached;
  if (inFlight) return inFlight;
  inFlight = getAiGatewayStatus().then(({ available, checkedAt, shortestCooldownRemaining, routes }) => {
    consecutiveFailures = 0;
    return {
      available,
      checkedAt,
      ...(shortestCooldownRemaining !== undefined ? { shortestCooldownRemaining } : {}),
      ...(routes ? { routes } : {}),
      reason: available ? undefined : 'AI service is temporarily unavailable.',
    };
  }).catch(() => {
    consecutiveFailures += 1;
    if (consecutiveFailures >= CONSECUTIVE_FAILURE_THRESHOLD) {
      return {
        available: false,
        inconclusive: false,
        reason: 'AI service is temporarily unavailable.',
        checkedAt: Date.now(),
      };
    }
    return {
      available: true,
      inconclusive: true,
      reason: 'AI availability could not be verified.',
      checkedAt: Date.now(),
    };
  }).then((value) => {
    cached = value;
    cacheAt = Date.now();
    return value;
  }).finally(() => { inFlight = null; });
  return inFlight;
}
export function getAIAvailability() { return fetchStatus(); }

export async function refreshAIStatus(options: { force?: boolean } = {}) {
  const details = await fetchStatus(options.force ?? true);
  if (snapshot.details !== details) {
    snapshot = { loaded: true, details };
    emit();
  }
  return details;
}

export function subscribeAIStatus(listener: () => void) {
  listeners.add(listener);
  if (!interval) {
    void refreshAIStatus({ force: false });
    interval = setInterval(() => { void refreshAIStatus(); }, POLL_INTERVAL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && interval) {
      clearInterval(interval);
      interval = null;
    }
  };
}

export function getAIStatusSnapshot() { return snapshot; }

export function invalidateAIStatusCache() {
  cached = null;
  cacheAt = 0;
  consecutiveFailures = 0;
  if (listeners.size) void refreshAIStatus();
}
