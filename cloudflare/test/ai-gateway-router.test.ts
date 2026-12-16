import { describe, expect, it, vi } from 'vitest';
import {
  computeOutputTokenLimit,
  routeAiTask,
  type AcquireResult,
  type AdapterResult,
  type InvokeProviderArgs,
  type PoolLimits,
  type PoolRef,
  type ReportOutcome,
  type RouterLedger,
} from '../src/ai-gateway/router.ts';
import {
  RELAY_MAX_BYTES,
  models,
  utf8ByteLength,
  type ModelId,
  type ProviderName,
} from '../src/ai-gateway/tasks/routing.ts';
import type { TaskDefinition } from '../src/ai-gateway/tasks/types.ts';

function makeTask(overrides: Partial<TaskDefinition<string>> = {}): TaskDefinition<string> {
  return {
    id: 'test.task',
    version: 3,
    roles: ['teacher', 'super_admin'],
    route: 'light',
    responseFormat: 'json',
    minOutputTokens: 512,
    requestedOutputTokens: 4_096,
    validateInput: (raw) => (typeof raw === 'string' ? { ok: true, value: raw } : { ok: false }),
    buildPrompt: (input) => ({ system: 'System prompt.', user: input }),
    ...overrides,
  };
}

function makeSimpleLedger(
  acquireImpl: (provider: ProviderName, model: string, limits: PoolLimits) => Promise<AcquireResult> | AcquireResult,
) {
  const report = vi.fn(async (_pool: PoolRef, _outcome: ReportOutcome, retryAfter?: number) =>
    retryAfter ? { retryAfter } : undefined,
  );
  const acquire = vi.fn(async (provider: ProviderName, model: string, limits: PoolLimits) =>
    acquireImpl(provider, model, limits),
  );
  const ledger: RouterLedger = { acquire, report };
  return { ledger, acquire, report };
}

describe('Pure AI Gateway router (§5.3)', () => {
  it.each(['rate_limited', 'daily_exhausted'] as const)(
    'uses the effective ledger cooldown when the provider reports %s', async (kind) => {
      const task = makeTask({ route: 'heavy' });
      const { ledger, acquire, report } = makeSimpleLedger(() => ({ keyId: 'k1' }));
      acquire.mockResolvedValueOnce({ keyId: 'k1' });
      acquire.mockResolvedValueOnce({ error: 'rate_limited', retryAfter: 3_599 });
      report.mockResolvedValueOnce({ retryAfter: 3_600 });
      const invokeProvider = vi.fn(async () => ({ ok: false as const, kind, retryAfter: 42 }));
      const result = await routeAiTask({
        task, prompt: { system: '', user: 'Test' }, ledger, resolveKey: async () => 'fixture-key', invokeProvider,
      });
      expect(report).toHaveBeenCalledWith({ provider: 'gemini', model: 'gemini-3.5-flash-lite', keyId: 'k1' }, kind, 42);
      expect(invokeProvider).toHaveBeenCalledOnce();
      expect(result.status).toBe(429);
      expect(result.body).toMatchObject({ error: 'rate_limited', retryAfter: 3_599 });
    },
  );

  it('computes UTF-8 byte length identically to TextEncoder for ASCII, Vietnamese, and emoji', () => {
    const samples = ['hello world', 'Tiếng Việt có dấu 100%', '🎉🔥🚀 surrogate pair test'];
    const enc = new TextEncoder();
    for (const s of samples) {
      expect(utf8ByteLength(s)).toBe(enc.encode(s).byteLength);
    }
  });

  it('returns 503 unavailable when all route candidates are disabled or excluded', async () => {
    const task = makeTask({ route: 'heavy' });
    const { ledger } = makeSimpleLedger(() => ({ keyId: 'k1' }));
    const res = await routeAiTask({
      task,
      prompt: { system: 'sys', user: 'hello' },
      exclude: ['gemini/gemini-3.5-flash-lite'],
      ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: true, finish: 'stop', text: 'ok' }),
    });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'unavailable', meta: { attempts: [] } });
  });

  it('never bypasses Groq TPM headroom even when larger models are disabled or excluded, and returns 413 too_large if nothing fits', async () => {
    const task = makeTask({ route: 'light', minOutputTokens: 1_000, requestedOutputTokens: 4_096 });
    const { ledger, acquire } = makeSimpleLedger(() => ({ keyId: 'k1' }));
    // 11,000 ASCII bytes -> estimate = 5,500 tokens. 5,500 + 1,000 = 6,500 > Groq 6,000 TPM!
    const largePrompt = { system: '', user: 'a'.repeat(11_000) };

    const res = await routeAiTask({
      task,
      prompt: largePrompt,
      disabledModels: new Set<ModelId>(['cf/gemma-4-26b-a4b-it', 'gemini/gemini-3.5-flash-lite']),
      ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: true, finish: 'stop', text: 'ok' }),
    });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'too_large', meta: { attempts: [] } });
    expect(acquire).not.toHaveBeenCalled();
  });

  it('skips Groq when over TPM headroom and routes directly to Gemma, computing exact output caps per provider', async () => {
    const task = makeTask({ route: 'light', minOutputTokens: 512, requestedOutputTokens: 10_000 });
    expect(computeOutputTokenLimit(models['groq/qwen3.8-27b'], task, 2_500)).toBe(3_500);
    expect(computeOutputTokenLimit(models['gemini/gemini-3.5-flash-lite'], task, 2_500)).toBe(10_000);

    const invoked: InvokeProviderArgs[] = [];
    const { ledger } = makeSimpleLedger((provider) => ({
      keyId: provider === 'workers-ai' ? 'account' : 'k1',
    }));

    const res = await routeAiTask({
      task,
      prompt: { system: '', user: 'x'.repeat(12_000) }, // estimate = 6,000 > Groq TPM
      ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async (args) => {
        invoked.push(args);
        return { ok: true, finish: 'stop', text: '{"ok":true}', usage: { totalTokens: 42 } };
      },
    });

    expect(res.status).toBe(200);
    expect(invoked).toHaveLength(1);
    expect(invoked[0]!.model.id).toBe('cf/gemma-4-26b-a4b-it');
    expect(invoked[0]!.maxOutputTokens).toBe(10_000);
    expect(res.body).toEqual({
      text: '{"ok":true}',
      meta: {
        provider: 'workers-ai',
        model: 'cf/gemma-4-26b-a4b-it',
        taskVersion: 3,
        usage: { totalTokens: 42 },
        attempts: [{ model: 'cf/gemma-4-26b-a4b-it', outcome: 'ok' }],
      },
    });
  });

  it('rejects prompts exceeding the transport cap (320 KB) with 413 too_large even for the largest-context model', async () => {
    const task = makeTask({ route: 'heavy', minOutputTokens: 100, requestedOutputTokens: 1_000 });
    const { ledger } = makeSimpleLedger(() => ({ keyId: 'k1' }));

    const res = await routeAiTask({
      task,
      prompt: { system: '', user: 'a'.repeat(RELAY_MAX_BYTES + 1) },
      ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: true, finish: 'stop', text: 'ok' }),
    });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'too_large', meta: { attempts: [] } });
  });

  it('does not count ledger denials (no_keys, rate_limited) or KV key_unavailable against the 3-attempt upstream cap', async () => {
    const task = makeTask({ route: 'light' });
    let groqAcquireCount = 0;
    const { ledger, report } = makeSimpleLedger((provider) => {
      if (provider === 'groq') {
        groqAcquireCount += 1;
        if (groqAcquireCount === 1) return { keyId: 'missing-kv-key' };
        return { error: 'no_keys' };
      }
      if (provider === 'workers-ai') {
        return { error: 'rate_limited', retryAfter: 120 };
      }
      return { keyId: 'gemini-key-1' };
    });

    const invoke = vi.fn(async (): Promise<AdapterResult> => ({
      ok: true,
      finish: 'stop',
      text: '{"done":true}',
    }));

    const res = await routeAiTask({
      task,
      prompt: { system: 's', user: 'u' },
      ledger,
      resolveKey: async (_provider, keyId) => (keyId === 'missing-kv-key' ? null : 'real-secret'),
      invokeProvider: invoke,
    });

    expect(res.status).toBe(200);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      { provider: 'groq', keyId: 'missing-kv-key', model: 'qwen/qwen3.8-27b' },
      'key_unavailable',
    );
    expect(res.body.meta.attempts).toEqual([
      { model: 'groq/qwen3.8-27b', outcome: 'key_unavailable' },
      { model: 'groq/qwen3.8-27b', outcome: 'no_keys' },
      { model: 'cf/gemma-4-26b-a4b-it', outcome: 'rate_limited' },
      { model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' },
    ]);
  });

  it('enforces per-model cap of 2 when fittingModels > 1 and 3 when fittingModels === 1, with 3 total upstream attempts max', async () => {
    // fittingModels.length > 1 (light route): Groq tries at most 2 keys before advancing to Gemma (3rd total attempt).
    let groqKeySeq = 0;
    const { ledger: multiLedger } = makeSimpleLedger((provider) => {
      if (provider === 'groq') return { keyId: `groq-${++groqKeySeq}` };
      return { keyId: 'account' };
    });
    const multiInvoke = vi.fn(async (args: InvokeProviderArgs): Promise<AdapterResult> => {
      if (args.model.provider === 'groq') return { ok: false, kind: 'rate_limited', retryAfter: 45 };
      return { ok: true, finish: 'stop', text: 'gemma-win' };
    });

    const multiRes = await routeAiTask({
      task: makeTask({ route: 'light' }),
      prompt: { system: 's', user: 'u' },
      ledger: multiLedger,
      resolveKey: async () => 'secret',
      invokeProvider: multiInvoke,
    });
    expect(multiRes.status).toBe(200);
    expect(multiInvoke).toHaveBeenCalledTimes(3);
    expect(multiRes.body.meta.attempts).toEqual([
      { model: 'groq/qwen3.8-27b', outcome: 'rate_limited' },
      { model: 'groq/qwen3.8-27b', outcome: 'rate_limited' },
      { model: 'cf/gemma-4-26b-a4b-it', outcome: 'ok' },
    ]);

    // fittingModels.length === 1 (heavy route): Gemini retries up to 3 times on server error with 1-2s backoff on same key.
    const sleeps: number[] = [];
    const { ledger: singleLedger } = makeSimpleLedger(() => ({ keyId: 'gemini-only-key' }));
    const singleInvoke = vi.fn(async (): Promise<AdapterResult> => ({ ok: false, kind: 'server' }));

    const singleRes = await routeAiTask({
      task: makeTask({ route: 'heavy' }),
      prompt: { system: 's', user: 'u' },
      ledger: singleLedger,
      resolveKey: async () => 'secret',
      invokeProvider: singleInvoke,
      sleep: async (ms) => { sleeps.push(ms); },
      random: () => 0.5,
    });
    expect(singleRes.status).toBe(503);
    expect(singleInvoke).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([1500, 1500]);
  });

  it.each([true, false])('retries another key when available (%s) and backs off on reuse', async (hasOtherKey) => {
    const acquire = vi.fn<RouterLedger['acquire']>(async (_provider, _model, _limits, _keyId, _now, options) => ({
      keyId: options?.serverFailedKeyIds?.includes('a') && hasOtherKey ? 'b' : 'a',
    }));
    const report = vi.fn<RouterLedger['report']>();
    const sleep = vi.fn(async () => {});
    const invokeProvider = vi.fn<(args: InvokeProviderArgs) => Promise<AdapterResult>>()
      .mockResolvedValueOnce({ ok: false, kind: 'server' })
      .mockResolvedValueOnce({ ok: true, finish: 'stop', text: '{}' });

    const result = await routeAiTask({
      task: makeTask({ route: 'heavy' }), prompt: { system: '', user: 'Test' },
      ledger: { acquire, report }, resolveKey: async (_provider, keyId) => keyId,
      invokeProvider, sleep, random: () => 0.5,
    });

    expect(result.status).toBe(200);
    expect(invokeProvider.mock.calls.map(([request]) => request.apiKey)).toEqual(['a', hasOtherKey ? 'b' : 'a']);
    expect(sleep.mock.calls).toEqual(hasOtherKey ? [] : [[1_500]]);
    expect(report).not.toHaveBeenCalled();
  });

  it.each(['report', 'acquire'] as const)('preserves provider attempts when ledger.%s rejects', async (failingRpc) => {
    const { ledger, acquire, report } = makeSimpleLedger(() => ({ keyId: 'a' }));
    if (failingRpc === 'report') {
      report.mockRejectedValueOnce(new Error('Ledger unavailable'));
    } else {
      acquire.mockResolvedValueOnce({ keyId: 'a' }).mockRejectedValueOnce(new Error('Ledger unavailable'));
    }
    const invokeProvider = vi.fn(async () => ({ ok: false as const, kind: 'rate_limited' as const, retryAfter: 30 }));

    const result = await routeAiTask({
      task: makeTask({ route: 'heavy' }), prompt: { system: '', user: 'Test' },
      ledger, resolveKey: async () => 'fixture-key', invokeProvider,
    });

    expect(invokeProvider).toHaveBeenCalledOnce();
    expect(result.status).toBe(503);
    expect(result.body).toEqual({
      error: 'unavailable',
      meta: { attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'rate_limited' }] },
    });
  });

  it('stops immediately on truncated (422) and timeout (504) without retrying', async () => {
    const { ledger } = makeSimpleLedger(() => ({ keyId: 'k1' }));

    const truncRes = await routeAiTask({
      task: makeTask({ route: 'light' }),
      prompt: { system: 's', user: 'u' },
      ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: true, finish: 'truncated', text: 'partial' }),
    });
    expect(truncRes.status).toBe(422);
    expect(truncRes.body).toEqual({
      error: 'truncated',
      meta: { attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'truncated' }] },
    });

    const timeoutRes = await routeAiTask({
      task: makeTask({ route: 'light' }),
      prompt: { system: 's', user: 'u' },
      ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: false, kind: 'timeout' }),
    });
    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.body).toEqual({
      error: 'unavailable',
      meta: { attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'timeout' }] },
    });
  });

  it('does not call report() on invalid_provider_output or config_error, and stops immediately on config_error if no different provider remains', async () => {
    const { ledger, report } = makeSimpleLedger(() => ({ keyId: 'k1' }));
    const invoke = vi.fn(async (): Promise<AdapterResult> => ({ ok: false, kind: 'config_error' }));

    const heavyConfigErr = await routeAiTask({
      task: makeTask({ route: 'heavy' }),
      prompt: { system: 's', user: 'u' },
      ledger,
      resolveKey: async () => 'secret',
      invokeProvider: invoke,
    });
    expect(heavyConfigErr.status).toBe(503);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();

    // On light route, Groq json_validate_failed advances without calling report().
    const lightInvoke = vi.fn(async (args: InvokeProviderArgs): Promise<AdapterResult> => {
      if (args.model.provider === 'groq') return { ok: false, kind: 'invalid_provider_output' };
      return { ok: true, finish: 'stop', text: '{"ok":true}' };
    });
    const lightRes = await routeAiTask({
      task: makeTask({ route: 'light' }),
      prompt: { system: 's', user: 'u' },
      ledger,
      resolveKey: async () => 'secret',
      invokeProvider: lightInvoke,
    });
    expect(lightRes.status).toBe(200);
    expect(report).not.toHaveBeenCalled();
  });

  it('applies exact §5.3 terminal error precedence over recorded meta.attempts', async () => {
    // 1. All too_large -> 413 too_large
    const allLarge = await routeAiTask({
      task: makeTask({ route: 'light' }),
      prompt: { system: 's', user: 'u' },
      ledger: makeSimpleLedger(() => ({ keyId: 'k1' })).ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: false, kind: 'too_large' }),
    });
    expect(allLarge.status).toBe(413);
    expect(allLarge.body.error).toBe('too_large');

    // 2. Mix of too_large + rate_limited + daily_exhausted -> 429 rate_limited with soonest retryAfter
    const rateAndSize = await routeAiTask({
      task: makeTask({ route: 'light' }),
      prompt: { system: 's', user: 'u' },
      ledger: makeSimpleLedger((provider) => {
        if (provider === 'workers-ai') return { error: 'rate_limited', retryAfter: 300 };
        return { keyId: 'k1' };
      }).ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async (args) => {
        if (args.model.provider === 'groq') return { ok: false, kind: 'too_large' };
        return { ok: false, kind: 'rate_limited', retryAfter: 25 };
      },
    });
    expect(rateAndSize.status).toBe(429);
    expect(rateAndSize.body).toMatchObject({ error: 'rate_limited', retryAfter: 25 });

    // 3. Rate limit mixed with no_keys -> MUST be 503 unavailable (not 429)
    const rateAndNoKeys = await routeAiTask({
      task: makeTask({ route: 'light' }),
      prompt: { system: 's', user: 'u' },
      ledger: makeSimpleLedger((provider) => {
        if (provider === 'groq') return { error: 'rate_limited', retryAfter: 10 };
        if (provider === 'workers-ai') return { error: 'rate_limited', retryAfter: 20 };
        return { error: 'no_keys' };
      }).ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: true, finish: 'stop', text: 'unused' }),
    });
    expect(rateAndNoKeys.status).toBe(503);
    expect(rateAndNoKeys.body.error).toBe('unavailable');

    // 4. Last UPSTREAM outcome is blocked (even if followed by ledger no_keys) -> 422 blocked!
    const blockedThenNoKeys = await routeAiTask({
      task: makeTask({ route: 'light' }),
      prompt: { system: 's', user: 'u' },
      disabledModels: new Set<ModelId>(['cf/gemma-4-26b-a4b-it']),
      ledger: makeSimpleLedger((provider) => {
        if (provider === 'groq') return { keyId: 'k1' };
        return { error: 'no_keys' };
      }).ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: true, finish: 'blocked', text: '' }),
    });
    expect(blockedThenNoKeys.status).toBe(422);
    expect(blockedThenNoKeys.body).toEqual({
      error: 'blocked',
      meta: {
        attempts: [
          { model: 'groq/qwen3.8-27b', outcome: 'blocked' },
          { model: 'gemini/gemini-3.5-flash-lite', outcome: 'no_keys' },
        ],
      },
    });
  });

  it('includes image base64 bytes in renderedBytes for transport caps while estimating 1,024 tokens per image', async () => {
    const base64Image = 'A'.repeat(200_000);
    const okResult = await routeAiTask({
      task: makeTask({ route: 'listeningPdfOcr', minOutputTokens: 64, requestedOutputTokens: 4_096 }),
      prompt: {
        system: 'Transcribe',
        user: 'Page 1',
        images: [{ mimeType: 'image/jpeg', data: base64Image }],
      },
      ledger: makeSimpleLedger(() => ({ keyId: 'k1' })).ledger,
      resolveKey: async () => 'secret',
      invokeProvider: async () => ({ ok: true, finish: 'stop', text: 'Page text' }),
      transportMaxBytes: 320_000,
    });

    expect(okResult.status).toBe(200);
    expect(okResult.renderedBytes).toBeGreaterThan(200_000);
    expect(okResult.estimatedInputTokens).toBeLessThan(1_100);
    expect(okResult.estimatedInputTokens).toBeGreaterThanOrEqual(1_024);

    // Exceeding transportMaxBytes because of attached image must return 413 too_large without invoking provider
    const invokeSpy = vi.fn();
    const tooLargeResult = await routeAiTask({
      task: makeTask({ route: 'listeningPdfOcr', minOutputTokens: 64, requestedOutputTokens: 4_096 }),
      prompt: {
        system: 'Transcribe',
        user: 'Page 1',
        images: [{ mimeType: 'image/jpeg', data: base64Image }],
      },
      ledger: makeSimpleLedger(() => ({ keyId: 'k1' })).ledger,
      resolveKey: async () => 'secret',
      invokeProvider: invokeSpy,
      transportMaxBytes: 150_000,
    });
    expect(tooLargeResult.status).toBe(413);
    expect(tooLargeResult.body).toEqual({ error: 'too_large', meta: { attempts: [] } });
    expect(invokeSpy).not.toHaveBeenCalled();
  });
});
