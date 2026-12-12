import { getAiGatewayStatus } from './ai-port/client';
export interface AIAvailability { available: boolean; inconclusive?: boolean; totalKeys: number; benchedKeys: number; shortestCooldownRemaining?: number; reason?: string; checkedAt: number }
export interface AIStatusSnapshot { loaded: boolean; details: AIAvailability | null }
const CACHE_TTL_MS = 15_000; const POLL_INTERVAL_MS = 30_000; const listeners = new Set<() => void>();
let cached: AIAvailability | null = null; let cacheAt = 0; let inFlight: Promise<AIAvailability> | null = null; let snapshot: AIStatusSnapshot = { loaded: false, details: null }; let interval: ReturnType<typeof setInterval> | null = null;
function emit() { listeners.forEach((listener) => listener()); }
async function fetchStatus(force = false): Promise<AIAvailability> {
  if (!force && cached && Date.now() - cacheAt < CACHE_TTL_MS) return cached;
  if (inFlight) return inFlight;
  inFlight = getAiGatewayStatus().then(({ available, checkedAt, shortestCooldownRemaining }) => ({
    available, checkedAt, shortestCooldownRemaining,
    // Existing banner counts one logical gateway, never physical provider keys.
    totalKeys: 1, benchedKeys: available ? 0 : 1,
    reason: available ? undefined : 'AI service is temporarily unavailable.',
  })).catch(() => ({
    available: true, inconclusive: true, totalKeys: 0, benchedKeys: 0,
    reason: 'AI availability could not be verified.', checkedAt: Date.now(),
  })).then((value) => {
    cached = value;
    cacheAt = Date.now();
    return value;
  }).finally(() => { inFlight = null; });
  return inFlight;
}
export async function getAIAvailability() { return fetchStatus(); }
export async function refreshAIStatus(options: { force?: boolean } = {}) { const details = await fetchStatus(options.force ?? true); snapshot = { loaded: true, details }; emit(); return details; }
export function subscribeAIStatus(listener: () => void) { listeners.add(listener); if (!interval) interval = setInterval(() => { void refreshAIStatus({ force: true }); }, POLL_INTERVAL_MS); return () => { listeners.delete(listener); if (!listeners.size && interval) { clearInterval(interval); interval = null; } }; }
export function getAIStatusSnapshot() { return snapshot; }
export function invalidateAIStatusCache() { cached = null; cacheAt = 0; if (listeners.size) void refreshAIStatus({ force: true }); }
