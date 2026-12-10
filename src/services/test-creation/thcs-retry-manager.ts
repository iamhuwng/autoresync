/**
 * THCS Retry Manager
 *
 * Pure orchestration module for gateway-driven THCS AI calls.
 * Manages:
 *   - Shared session-wide AI call budget (`DEFAULT_MAX_SESSION_AI_CALLS = 12`)
 *   - Cumulative deduplicated `exclude` escalation across `/ai/run` retries on:
 *       - `truncated` (422)
 *       - `invalid_output`
 *       - domain/structural candidate rejection
 *   - Session-level call logging for diagnostics
 */

import { collectExcludedModels, type AiPortResult } from '../ai-port';

// ── Types ─────────────────────────────────────────────────────

/** Mutable session state — created once per `parseThcsText()` call. */
export interface RetrySession {
    totalCalls: number;
    callLog: RetryCallEntry[];
    /** Session-wide AI call budget to prevent runaway calls across multi-section failures. */
    maxCalls: number;
}

export const DEFAULT_MAX_SESSION_AI_CALLS = 12;

/** Log entry for a single `/ai/run` call within the session. */
export interface RetryCallEntry {
    timestamp: number;
    taskId: string;
    provider?: string;
    model?: string;
    excludedModels: string[];
    outcome: string;
    verdict: 'accepted' | 'rejected' | 'failed';
}

// ── Factory ───────────────────────────────────────────────────

/** Create a new retry session. Call once per `parseThcsText()` invocation. */
export function createRetrySession(maxCalls = DEFAULT_MAX_SESSION_AI_CALLS): RetrySession {
    return {
        totalCalls: 0,
        callLog: [],
        maxCalls,
    };
}

// ── Gateway Orchestrator (§6) ─────────────────────────────────

/**
 * Execute a named THCS gateway task with cumulative deduplicated `exclude` retries
 * bounded by the shared session AI call budget (`DEFAULT_MAX_SESSION_AI_CALLS`).
 *
 * Retries with an expanded `exclude` list when:
 * - the gateway returns `truncated` or `invalid_output`, or
 * - `validate(text, model)` rejects the candidate (returning `null`).
 *
 * Stops immediately on terminal gateway errors (`unavailable`, `rate_limited`,
 * `too_large`, `blocked`, `denied`, `invalid_request`), thrown exceptions, lack of
 * newly recorded models to exclude, or session budget exhaustion.
 */
export async function executeGatewayTaskWithExclude<T>(
    session: RetrySession,
    taskId: string,
    invoke: (exclude: readonly string[]) => Promise<AiPortResult<string>>,
    validate: (text: string, model: string) => T | null,
): Promise<T | null> {
    const maxCalls = session.maxCalls ?? DEFAULT_MAX_SESSION_AI_CALLS;
    let exclude: string[] = [];

    while (session.totalCalls < maxCalls) {
        const currentExclude = [...exclude];
        session.totalCalls += 1;

        let result: AiPortResult<string>;
        try {
            result = await invoke(currentExclude);
        } catch (err) {
            console.warn(`[RetryManager] gateway call (${taskId}) threw:`, err);
            session.callLog.push({
                timestamp: Date.now(),
                taskId,
                excludedModels: currentExclude,
                outcome: 'error',
                verdict: 'failed',
            });
            return null;
        }

        if (!result.ok) {
            session.callLog.push({
                timestamp: Date.now(),
                taskId,
                excludedModels: currentExclude,
                outcome: result.error,
                verdict: 'failed',
            });

            if (result.error === 'truncated' || result.error === 'invalid_output') {
                const nextExclude = collectExcludedModels(result.meta.attempts, exclude);
                if (nextExclude.length <= exclude.length) {
                    return null;
                }
                exclude = nextExclude;
                continue;
            }

            return null;
        }

        let accepted: T | null = null;
        try {
            accepted = validate(result.text, result.meta.model);
        } catch {
            console.warn(`[RetryManager] candidate validation failed (${taskId}, ${result.meta.model})`);
        }
        if (accepted !== null) {
            session.callLog.push({
                timestamp: Date.now(),
                taskId,
                provider: result.meta.provider,
                model: result.meta.model,
                excludedModels: currentExclude,
                outcome: 'ok',
                verdict: 'accepted',
            });
            return accepted;
        }

        session.callLog.push({
            timestamp: Date.now(),
            taskId,
            provider: result.meta.provider,
            model: result.meta.model,
            excludedModels: currentExclude,
            outcome: 'rejected',
            verdict: 'rejected',
        });

        const attemptsWithWinner = result.meta.model
            ? [...result.meta.attempts, { model: result.meta.model, outcome: 'ok' as const }]
            : result.meta.attempts;
        const nextExclude = collectExcludedModels(attemptsWithWinner, exclude);
        if (nextExclude.length <= exclude.length) {
            return null;
        }
        exclude = nextExclude;
    }

    return null;
}

// ── Helpers ───────────────────────────────────────────────────

/** Compare issue counts: fewer = better. */
export function compareIssueCount(
    before: number,
    after: number,
): 'better' | 'worse' | 'same' {
    if (before === Infinity) return 'better';
    if (after < before) return 'better';
    if (after > before) return 'worse';
    return 'same';
}

/** Get diagnostic stats for the session. */
export function getSessionStats(session: RetrySession): {
    totalCalls: number;
    callLog: RetryCallEntry[];
} {
    return {
        totalCalls: session.totalCalls,
        callLog: session.callLog,
    };
}
