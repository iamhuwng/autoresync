import type { WritingSuggestionTaskRunState } from '../types/ielts-writing.types';

export const WRITING_SUGGESTION_STALE_LEASE_MS = 2 * 60 * 1000;

export function isWritingSuggestionRunLeaseActive(
    runState?: WritingSuggestionTaskRunState | null,
    now = Date.now(),
): boolean {
    if (runState?.status !== 'generating' || !runState.lease) {
        return false;
    }

    return now - runState.lease.heartbeatAt <= WRITING_SUGGESTION_STALE_LEASE_MS;
}
