/**
 * Unit tests for thcs-retry-manager.ts (gateway exclude + 12-call session budget)
 */
import { describe, it, expect, vi } from 'vitest';
import type { AiPortResult } from '../ai-port';
import type { ModelId, ProviderName } from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import {
    DEFAULT_MAX_SESSION_AI_CALLS,
    createRetrySession,
    executeGatewayTaskWithExclude,
    compareIssueCount,
    getSessionStats,
} from './thcs-retry-manager';

function okResult(text: string, model: ModelId, provider: ProviderName = 'groq'): AiPortResult<string> {
    return {
        ok: true,
        data: text,
        text,
        meta: {
            provider,
            model,
            taskVersion: 1,
            attempts: [{ model, outcome: 'ok' }],
        },
    };
}

describe('createRetrySession & helpers', () => {
    it('creates session with empty state and default 12-call budget', () => {
        const s = createRetrySession();
        expect(s.totalCalls).toBe(0);
        expect(s.maxCalls).toBe(DEFAULT_MAX_SESSION_AI_CALLS);
        expect(s.maxCalls).toBe(12);
        expect(s.callLog).toEqual([]);
    });

    it('compares issue counts correctly', () => {
        expect(compareIssueCount(5, 3)).toBe('better');
        expect(compareIssueCount(3, 5)).toBe('worse');
        expect(compareIssueCount(3, 3)).toBe('same');
        expect(compareIssueCount(Infinity, 10)).toBe('better');
    });

    it('reports total calls via getSessionStats', () => {
        const s = createRetrySession();
        s.totalCalls = 2;
        expect(getSessionStats(s).totalCalls).toBe(2);
    });
});

describe('executeGatewayTaskWithExclude (§6 THCS retry contract)', () => {
    it('returns immediately when first gateway reply passes domain validation', async () => {
        const session = createRetrySession();
        const invoke = vi.fn().mockResolvedValue(okResult('valid-section', 'groq/qwen3.8-27b', 'groq'));

        const result = await executeGatewayTaskWithExclude(
            session,
            'thcs.repair',
            invoke,
            (text) => (text === 'valid-section' ? text : null),
        );

        expect(result).toBe('valid-section');
        expect(invoke).toHaveBeenCalledTimes(1);
        expect(invoke).toHaveBeenCalledWith([]);
        expect(session.totalCalls).toBe(1);
        expect(session.callLog[0]?.verdict).toBe('accepted');
    });

    it('retries with cumulative deduplicated exclude on truncated, invalid_output, and domain rejection', async () => {
        const session = createRetrySession();
        const invoke = vi.fn()
            .mockResolvedValueOnce({
                ok: false,
                error: 'truncated',
                status: 422,
                meta: {
                    attempts: [
                        { model: 'groq/qwen3.8-27b', outcome: 'rate_limited' },
                        { model: 'groq/qwen3.8-27b', outcome: 'truncated' },
                    ],
                },
            } satisfies AiPortResult<string>)
            .mockResolvedValueOnce({
                ok: false,
                error: 'invalid_output',
                truncatedJson: false,
                meta: {
                    attempts: [{ model: 'cf/gemma-4-26b-a4b-it', outcome: 'ok' }],
                },
            } satisfies AiPortResult<string>)
            .mockResolvedValueOnce(
                okResult('accepted-from-gemini', 'gemini/gemini-3.5-flash-lite', 'gemini'),
            );

        const result = await executeGatewayTaskWithExclude(
            session,
            'thcs.repair',
            invoke,
            (text) => (text === 'accepted-from-gemini' ? text : null),
        );

        expect(result).toBe('accepted-from-gemini');
        expect(invoke.mock.calls).toEqual([
            [[]],
            [['groq/qwen3.8-27b']],
            [['groq/qwen3.8-27b', 'cf/gemma-4-26b-a4b-it']],
        ]);
        expect(session.totalCalls).toBe(3);
    });

    it('retries with cumulative exclude when domain validator rejects valid 200 text, and stops on unavailable', async () => {
        const session = createRetrySession();
        const invoke = vi.fn()
            .mockResolvedValueOnce(okResult('bad-groq', 'groq/qwen3.8-27b', 'groq'))
            .mockResolvedValueOnce(okResult('bad-gemma', 'cf/gemma-4-26b-a4b-it', 'workers-ai'))
            .mockResolvedValueOnce({
                ok: false,
                error: 'unavailable',
                status: 503,
                meta: { attempts: [] },
            } satisfies AiPortResult<string>);

        const result = await executeGatewayTaskWithExclude(
            session,
            'thcs.compromise',
            invoke,
            () => null,
        );

        expect(result).toBeNull();
        expect(invoke.mock.calls).toEqual([
            [[]],
            [['groq/qwen3.8-27b']],
            [['groq/qwen3.8-27b', 'cf/gemma-4-26b-a4b-it']],
        ]);
        expect(session.totalCalls).toBe(3);
    });

    it('stops immediately on non-retryable gateway errors (rate_limited, too_large, denied, blocked) or thrown errors', async () => {
        for (const errorCode of ['rate_limited', 'too_large', 'denied', 'blocked'] as const) {
            const session = createRetrySession();
            const invoke = vi.fn().mockResolvedValue({
                ok: false,
                error: errorCode,
                meta: { attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'rate_limited' }] },
            } satisfies AiPortResult<string>);

            const res = await executeGatewayTaskWithExclude(session, 'thcs.repair', invoke, () => 'x');
            expect(res).toBeNull();
            expect(invoke).toHaveBeenCalledTimes(1);
        }

        const throwSession = createRetrySession();
        const throwInvoke = vi.fn().mockRejectedValue(new Error('network error'));
        expect(await executeGatewayTaskWithExclude(throwSession, 'thcs.repair', throwInvoke, () => 'x')).toBeNull();
        expect(throwSession.callLog[0]?.verdict).toBe('failed');
    });

    it('rejects a throwing candidate validator and retries with that model excluded', async () => {
        const session = createRetrySession();
        const invoke = vi.fn()
            .mockResolvedValueOnce(okResult('malformed section', 'groq/qwen3.8-27b'))
            .mockResolvedValueOnce(okResult('valid section', 'cf/gemma-4-26b-a4b-it', 'workers-ai'));
        const validate = vi.fn().mockImplementationOnce(() => {
            throw new Error('Failed to parse candidate');
        }).mockImplementation((text: string) => text);

        await expect(executeGatewayTaskWithExclude(session, 'thcs.repair', invoke, validate))
            .resolves.toBe('valid section');
        expect(invoke.mock.calls).toEqual([[[]], [['groq/qwen3.8-27b']]]);
        expect(session.callLog.map(entry => entry.verdict)).toEqual(['rejected', 'accepted']);
    });

    it('enforces the shared 12-call session budget across multiple THCS stages', async () => {
        const session = createRetrySession(DEFAULT_MAX_SESSION_AI_CALLS);
        let seq = 0;
        const invoke = vi.fn().mockImplementation(async () => {
            seq += 1;
            return okResult(`bad-${seq}`, `model-${seq}` as ModelId, 'groq');
        });

        // Exhaust 12 calls across two separate task invocations sharing the same session
        const r1 = await executeGatewayTaskWithExclude(session, 'thcs.compromise', invoke, () => null);
        expect(r1).toBeNull();
        expect(session.totalCalls).toBe(12);

        const r2 = await executeGatewayTaskWithExclude(session, 'thcs.repair', invoke, () => 'would-accept');
        expect(r2).toBeNull();
        expect(invoke).toHaveBeenCalledTimes(12);
        expect(session.totalCalls).toBe(12);
    });
});
