import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AcquireOptions } from '../src/ai-gateway/router.ts';

interface KvBinding {
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
    keys: Array<{ name: string; metadata?: Record<string, unknown> }>;
    list_complete: boolean;
    cursor?: string;
  }>;
  get(key: string, type?: 'json' | 'text'): Promise<unknown>;
  put(key: string, value: string, options?: { metadata?: Record<string, unknown> }): Promise<void>;
  delete(key: string): Promise<void>;
}

interface LedgerStub {
  status(): Promise<{ ready: boolean; mode: string; sqliteOk: boolean }>;
  listKeys(isAdmin?: boolean): Promise<Array<Record<string, unknown>>>;
  createKey(input: {
    provider: 'gemini' | 'groq';
    label: string;
    key: string;
    createdBy: string;
  }): Promise<{ created: boolean; key: Record<string, unknown> }>;
  updateKey(
    id: string,
    input: { isActive: boolean },
  ): Promise<{ found: boolean; key?: Record<string, unknown>; kvUnavailable?: boolean }>;
  deleteKey(id: string): Promise<{ found: boolean; removed?: boolean }>;
  reconcileKeys(): Promise<{
    reconciled: boolean;
    added: number;
    updated: number;
    removed: number;
    total: number;
  }>;
  getSwitches(): Promise<Record<string, { disabled: boolean }>>;
  setSwitch(modelId: string, disabled: boolean): Promise<Record<string, { disabled: boolean }>>;
  acquire(
    provider: 'gemini' | 'groq' | 'workers-ai',
    model: string,
    limits?: { requestsPerMinute?: number | null; requestsPerDay?: number | null },
    keyId?: string,
    nowMs?: number,
    options?: AcquireOptions,
  ): Promise<{ keyId: string } | { error: string; retryAfter?: number }>;
  report(
    pool: { provider: 'gemini' | 'groq' | 'workers-ai'; keyId: string; model: string },
    outcome: 'rate_limited' | 'daily_exhausted' | 'auth' | 'key_unavailable',
    retryAfterSeconds?: number,
    nowMs?: number,
  ): Promise<{ cooldownUntil: number; retryAfter: number }>;
  getHealth(nowMs?: number): Promise<{
    timestamp: number;
    keys: {
      gemini: { active: number; total: number };
      groq: { active: number; total: number };
    };
    switches: Record<string, { disabled: boolean }>;
    pools: Array<Record<string, unknown>>;
  }>;
}

interface TestEnv {
  AI_KEYS: KvBinding;
  AI_QUOTA_LEDGER: {
    idFromName(name: string): unknown;
    get(id: unknown): LedgerStub;
  };
}

const typedEnv = env as unknown as TestEnv;

let caseCounter = 0;
function freshStub(prefix = 'ledger'): LedgerStub {
  caseCounter += 1;
  return typedEnv.AI_QUOTA_LEDGER.get(
    typedEnv.AI_QUOTA_LEDGER.idFromName(`${prefix}-${Date.now()}-${caseCounter}`),
  );
}

async function clearKvKeys(): Promise<void> {
  const list = await typedEnv.AI_KEYS.list({ prefix: 'ai-key:', limit: 100 });
  for (const item of list.keys) {
    await typedEnv.AI_KEYS.delete(item.name);
  }
}

beforeEach(async () => {
  await clearKvKeys();
});

describe('AiQuotaLedger SQLite Durable Object', () => {
  it('bootstraps once from legacy KV (hashing secrets, preserving UUIDs) and never re-seeds ghost keys after deleting the last key', async () => {
    const legacyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const legacySecret = 'AIzaSyLegacySecretKeyValue1234';
    const legacyEntry = {
      id: legacyId,
      provider: 'gemini',
      label: 'Legacy Gemini',
      key: legacySecret,
      keyPreview: '...1234',
      isActive: true,
      createdAt: 1000,
      createdBy: 'admin-1',
    };
    await typedEnv.AI_KEYS.put(`ai-key:${legacyId}`, JSON.stringify(legacyEntry), {
      metadata: {
        id: legacyId,
        provider: 'gemini',
        label: 'Legacy Gemini',
        keyPreview: '...1234',
        isActive: true,
        createdAt: 1000,
        createdBy: 'admin-1',
      },
    });

    const stub = freshStub('bootstrap-sentinel');

    // First call bootstraps from KV and preserves existing random UUID.
    const adminKeys = await stub.listKeys(true);
    expect(adminKeys).toHaveLength(1);
    expect(adminKeys[0]).toMatchObject({
      id: legacyId,
      provider: 'gemini',
      label: 'Legacy Gemini',
      keyPreview: '...1234',
      isActive: true,
    });
    expect(JSON.stringify(adminKeys)).not.toContain(legacySecret);
    expect(adminKeys[0]).not.toHaveProperty('keyHash');
    expect(adminKeys[0]).not.toHaveProperty('key_hash');

    // Non-admin projection returns only active { id, provider }.
    const userKeys = await stub.listKeys(false);
    expect(userKeys).toEqual([{ id: legacyId, provider: 'gemini' }]);

    // Re-creating the exact same legacy secret deduplicates via (provider, keyHash) and returns existing UUID!
    const dup = await stub.createKey({
      provider: 'gemini',
      label: 'Attempted Duplicate',
      key: legacySecret,
      createdBy: 'admin-2',
    });
    expect(dup.created).toBe(false);
    expect(dup.key.id).toBe(legacyId);
    expect(dup.key.label).toBe('Legacy Gemini');

    // Delete the last key.
    const del = await stub.deleteKey(legacyId);
    expect(del).toEqual({ found: true, removed: true });
    expect(await stub.listKeys(true)).toEqual([]);

    // Simulate lagging KV still showing the old key: because bootstrapped=1 sentinel is persisted,
    // listKeys MUST NOT re-seed a ghost key!
    await typedEnv.AI_KEYS.put(`ai-key:${legacyId}`, JSON.stringify(legacyEntry), {
      metadata: { id: legacyId, provider: 'gemini', label: 'Ghost', isActive: true },
    });
    expect(await stub.listKeys(true)).toEqual([]);
  });

  it('derives deterministic 36-char UUID from keyHash, serializes concurrent mutations, and keeps update/delete idempotent', async () => {
    const stub = freshStub('deterministic-create');
    const secret = 'gsk_deterministic_secret_value_0001';

    // Concurrent creates of the same secret serialize behind the promise-chain mutex and converge to 1 row.
    const [r1, r2] = await Promise.all([
      stub.createKey({ provider: 'groq', label: 'Primary Groq', key: secret, createdBy: 'admin-1' }),
      stub.createKey({ provider: 'groq', label: 'Retry Groq', key: secret, createdBy: 'admin-1' }),
    ]);

    expect(r1.key.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(r2.key.id).toBe(r1.key.id);
    expect([r1.created, r2.created].sort()).toEqual([false, true]);
    expect(await stub.listKeys(true)).toHaveLength(1);

    // Same deterministic UUID would be produced on a fresh DO if KV succeeded before SQLite committed.
    const id = String(r1.key.id);
    const kvStored = await typedEnv.AI_KEYS.get(`ai-key:${id}`, 'json') as Record<string, unknown>;
    expect(kvStored?.key).toBe(secret);

    // Update isActive is idempotent and reflected in admin vs non-admin projections.
    const u1 = await stub.updateKey(id, { isActive: false });
    const u2 = await stub.updateKey(id, { isActive: false });
    expect(u1.found).toBe(true);
    expect(u1.key?.isActive).toBe(false);
    expect(u2.found).toBe(true);
    expect(u2.key?.isActive).toBe(false);
    expect(await stub.listKeys(false)).toEqual([]);
    expect(await stub.listKeys(true)).toHaveLength(1);

    // Delete removes both KV and DO; second delete cleanly reports found: false.
    expect(await stub.deleteKey(id)).toEqual({ found: true, removed: true });
    expect(await typedEnv.AI_KEYS.get(`ai-key:${id}`, 'json')).toBeNull();
    expect(await stub.deleteKey(id)).toEqual({ found: false });
  });

  it('rejects PATCH after DELETE even if KV still has the deleted record', async () => {
    const stub = freshStub('patch-deleted-key');
    const { key } = await stub.createKey({
      provider: 'gemini', label: 'Retired', key: 'fixture-retired-secret', createdBy: 'admin',
    });
    const id = String(key.id);
    const storageKey = `ai-key:${id}`;
    const oldEntry = await typedEnv.AI_KEYS.get(storageKey, 'json');
    expect(await stub.deleteKey(id)).toEqual({ found: true, removed: true });
    await typedEnv.AI_KEYS.put(storageKey, JSON.stringify(oldEntry));

    expect(await stub.updateKey(id, { isActive: true })).toEqual({ found: false });
    expect(await stub.listKeys(true)).toEqual([]);
    expect(await typedEnv.AI_KEYS.get(storageKey, 'json')).toEqual(oldEntry);
  });

  it('prefers an eligible key that has not failed even when it has more requests', async () => {
    const stub = freshStub('server-retry');
    const [a, b] = await Promise.all(['a', 'b'].map(async (label) => {
      const { key } = await stub.createKey({
        provider: 'gemini', label, key: `fixture-provider-secret-${label}`, createdBy: 'admin',
      });
      return String(key.id);
    }));
    const model = 'gemini-3.5-flash-lite';
    const limits = { requestsPerMinute: 15, requestsPerDay: 500 };
    const now = Date.UTC(2026, 11, 9, 12);
    for (let i = 0; i < 8; i += 1) {
      expect(await stub.acquire('gemini', model, limits, b, now)).toEqual({ keyId: b });
    }
    expect(await stub.acquire('gemini', model, limits, undefined, now)).toEqual({ keyId: a });
    const options = { serverFailedKeyIds: [a] };
    expect(await stub.acquire('gemini', model, limits, undefined, now, options)).toEqual({ keyId: b });
    await stub.report({ provider: 'gemini', model, keyId: b }, 'auth', undefined, now);
    expect(await stub.acquire('gemini', model, limits, undefined, now, options)).toEqual({ keyId: a });
  });

  it('retires duplicate legacy KV records before a later reconcile can restore a deleted credential', async () => {
    const stub = freshStub('retire-duplicate');
    const earliestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const sameDateId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const laterId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const provider = 'gemini';
    const key = 'fixture-duplicate-key-value';
    for (const [id, createdAt] of [[laterId, 2000], [sameDateId, 1000], [earliestId, 1000]] as const) {
      await typedEnv.AI_KEYS.put(`ai-key:${id}`, JSON.stringify({ id, provider, key, createdAt }));
    }

    expect(await stub.listKeys()).toEqual([{ id: earliestId, provider }]);
    expect(await typedEnv.AI_KEYS.get(`ai-key:${laterId}`)).toBeNull();
    expect(await typedEnv.AI_KEYS.get(`ai-key:${sameDateId}`)).toBeNull();
    expect(await stub.deleteKey(earliestId)).toEqual({ found: true, removed: true });
    expect(await stub.reconcileKeys()).toMatchObject({ total: 0 });
    expect(await stub.listKeys()).toEqual([]);
  });

  it('reconciles two ways against AI_KEYS KV (adding, updating, deduplicating, removing deleted keys)', async () => {
    const stub = freshStub('reconcile');
    const created = await stub.createKey({
      provider: 'gemini',
      label: 'Kept Key',
      key: 'AIzaSyKeptKeyValue111111111111',
      createdBy: 'admin',
    });
    const toDeleteOutside = await stub.createKey({
      provider: 'groq',
      label: 'Removed During Floor Rollback',
      key: 'gsk_removed_during_floor_rollback_1',
      createdBy: 'admin',
    });
    const keptId = String(created.key.id);
    const removedId = String(toDeleteOutside.key.id);

    // Simulate changes made directly in KV while rolled back to the behaviour-free floor:
    // 1. Delete one key from KV.
    await typedEnv.AI_KEYS.delete(`ai-key:${removedId}`);
    // 2. Add a brand new key directly to KV.
    const kvNewId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await typedEnv.AI_KEYS.put(
      `ai-key:${kvNewId}`,
      JSON.stringify({
        id: kvNewId,
        provider: 'groq',
        label: 'Added On Floor',
        key: 'gsk_added_while_on_floor_00001',
        keyPreview: '...0001',
        isActive: true,
        createdAt: 2000,
        createdBy: 'admin',
      }),
    );
    // 3. Add a duplicate KV entry with the exact same secret as Kept Key (different UUID).
    const dupId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    await typedEnv.AI_KEYS.put(
      `ai-key:${dupId}`,
      JSON.stringify({
        id: dupId,
        provider: 'gemini',
        label: 'Dup Kept Key',
        key: 'AIzaSyKeptKeyValue111111111111',
        keyPreview: '...1111',
        isActive: true,
        createdAt: 1000,
        createdBy: 'admin',
      }),
    );

    const summary = await stub.reconcileKeys();
    expect(summary).toEqual({
      reconciled: true,
      added: 1,
      updated: 0,
      removed: 1,
      total: 2,
    });

    const keys = await stub.listKeys(true);
    expect(keys.map((k) => k.id).sort()).toEqual([keptId, kvNewId].sort());
    expect(await typedEnv.AI_KEYS.get(`ai-key:${dupId}`)).toBeNull();
    await stub.deleteKey(keptId);
    expect(await stub.reconcileKeys()).toMatchObject({ total: 1 });
    expect(await stub.listKeys()).toEqual([{ id: kvNewId, provider: 'groq' }]);
  });

  it('persists per-model switches and reports health accurately', async () => {
    const stub = freshStub('switches-health');
    const initial = await stub.getSwitches();
    expect(initial).toEqual({
      'groq/qwen3.8-27b': { disabled: false },
      'cf/gemma-4-26b-a4b-it': { disabled: false },
      'gemini/gemini-3.5-flash-lite': { disabled: false },
    });

    const toggled = await stub.setSwitch('cf/gemma-4-26b-a4b-it', true);
    expect(toggled['cf/gemma-4-26b-a4b-it']).toEqual({ disabled: true });

    const health = await stub.getHealth(Date.UTC(2026, 11, 9, 12, 0, 0));
    expect(health.switches['cf/gemma-4-26b-a4b-it']).toEqual({ disabled: true });
    expect(health.keys).toEqual({
      gemini: { active: 0, total: 0 },
      groq: { active: 0, total: 0 },
    });
  });

  it('handles acquire/report for key-pooled /ai/run, auth/key_unavailable -> no_keys, Workers AI account pool, and legacy keyId', async () => {
    const stub = freshStub('acquire-report');
    const now = Date.UTC(2026, 11, 9, 20, 0, 0); // 12:00 PST (20:00 UTC)

    // Empty pool -> no_keys
    expect(
      await stub.acquire('gemini', 'gemini-3.5-flash-lite', { requestsPerMinute: 2, requestsPerDay: 5 }, undefined, now),
    ).toEqual({ error: 'no_keys' });

    const k1 = await stub.createKey({ provider: 'gemini', label: 'G1', key: 'AIzaSyGeminiKeyOne_11111111111', createdBy: 'a' });
    const k2 = await stub.createKey({ provider: 'gemini', label: 'G2', key: 'AIzaSyGeminiKeyTwo_22222222222', createdBy: 'a' });
    const id1 = String(k1.key.id);
    const id2 = String(k2.key.id);

    // Least-used selection alternates between G1 and G2 and charges immediately.
    const g1 = await stub.acquire('gemini', 'gemini-3.5-flash-lite', { requestsPerMinute: 2, requestsPerDay: 5 }, undefined, now);
    const g2 = await stub.acquire('gemini', 'gemini-3.5-flash-lite', { requestsPerMinute: 2, requestsPerDay: 5 }, undefined, now);
    expect(g1).toEqual({ keyId: id1 });
    expect(g2).toEqual({ keyId: id2 });

    // Report auth cooldown (24h) on G1 and key_unavailable (60s) on G2:
    // Because EVERY active key is cooling down solely for auth/key_unavailable (not quota),
    // /ai/run acquire MUST return no_keys (not false rate_limited)!
    await stub.report({ provider: 'gemini', keyId: id1, model: 'gemini-3.5-flash-lite' }, 'auth', undefined, now);
    await stub.report({ provider: 'gemini', keyId: id2, model: 'gemini-3.5-flash-lite' }, 'key_unavailable', undefined, now);
    expect(
      await stub.acquire('gemini', 'gemini-3.5-flash-lite', { requestsPerMinute: 2, requestsPerDay: 5 }, undefined, now + 10_000),
    ).toEqual({ error: 'no_keys' });

    // After 61s, G2's key_unavailable expires and becomes usable again while G1 is still in 24h auth cooldown.
    const after61s = now + 61_000;
    expect(
      await stub.acquire('gemini', 'gemini-3.5-flash-lite', { requestsPerMinute: 2, requestsPerDay: 5 }, undefined, after61s),
    ).toEqual({ keyId: id2 });

    // Report daily_exhausted on G2 -> midnight Pacific (next day 08:00 UTC in December PST = 12 hours from 20:00 UTC).
    const daily = await stub.report({ provider: 'gemini', keyId: id2, model: 'gemini-3.5-flash-lite' }, 'daily_exhausted', undefined, now);
    expect(daily.cooldownUntil).toBe(Date.UTC(2026, 11, 10, 8, 0, 0));
    // Now G1 is auth-cooled and G2 is daily_exhausted (quota!) -> acquire returns rate_limited with retryAfter.
    const quotaDenied = await stub.acquire('gemini', 'gemini-3.5-flash-lite', { requestsPerMinute: 2, requestsPerDay: 5 }, undefined, now + 1_000);
    expect(quotaDenied).toMatchObject({ error: 'rate_limited' });
    expect((quotaDenied as { retryAfter?: number }).retryAfter).toBeGreaterThan(0);

    // Workers AI account-wide branch: error 3036 daily_exhausted cools until 00:00 UTC.
    expect(await stub.acquire('workers-ai', '@cf/google/gemma-4-26b-a4b-it', {}, undefined, now)).toEqual({
      keyId: 'account',
    });
    const waiDaily = await stub.report(
      { provider: 'workers-ai', keyId: 'account', model: '@cf/google/gemma-4-26b-a4b-it' },
      'daily_exhausted',
      undefined,
      now,
    );
    expect(waiDaily.cooldownUntil).toBe(Date.UTC(2026, 11, 10, 0, 0, 0));
    const waiDenied = await stub.acquire('workers-ai', '@cf/google/gemma-4-26b-a4b-it', {}, undefined, now + 1_000);
    expect(waiDenied).toEqual({ error: 'rate_limited', daily: true, retryAfter: 4 * 3600 - 1 });

    // Legacy supplied keyId branch: DO isActive is checked first.
    await stub.updateKey(id2, { isActive: false });
    expect(
      await stub.acquire('gemini', 'gemini-3.5-flash-lite', { requestsPerMinute: 15, requestsPerDay: 500 }, id2, now),
    ).toEqual({ error: 'key_unavailable' });

    // Active legacy key in cooldown returns rate_limited.
    expect(
      await stub.acquire('gemini', 'gemini-3.5-flash-lite', { requestsPerMinute: 15, requestsPerDay: 500 }, id1, now),
    ).toMatchObject({ error: 'rate_limited' });
  });
});
