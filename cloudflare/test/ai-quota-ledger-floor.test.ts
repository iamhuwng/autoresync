import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import workerDefault, { AiQuotaLedger } from '../thcs-gemma-worker.js';

interface FloorEnv {
  AI_QUOTA_LEDGER: {
    idFromName(name: string): unknown;
    get(id: unknown): {
      status(): Promise<{ ready: boolean; mode: string; sqliteOk: boolean }>;
    };
  };
}

describe('AiQuotaLedger behaviour-free DO floor (Slice 2a)', () => {
  it('exports AiQuotaLedger alongside the default thcs-gemma Worker handler', () => {
    expect(typeof AiQuotaLedger).toBe('function');
    expect(typeof workerDefault.fetch).toBe('function');
  });

  it('instantiates AI_QUOTA_LEDGER with SQLite storage enabled in Miniflare', async () => {
    const typedEnv = env as unknown as FloorEnv;
    expect(typedEnv.AI_QUOTA_LEDGER).toBeDefined();
    const id = typedEnv.AI_QUOTA_LEDGER.idFromName('global');
    const stub = typedEnv.AI_QUOTA_LEDGER.get(id);
    const status = await stub.status();
    expect(status).toEqual({
      ready: true,
      mode: 'active',
      sqliteOk: true,
    });
  });
});
