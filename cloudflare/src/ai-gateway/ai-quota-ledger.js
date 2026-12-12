import { DurableObject } from 'cloudflare:workers';

/**
 * Behaviour-free SQLite-backed Durable Object migration floor (Slice 2a).
 * Establishes the `AiQuotaLedger` class and `new_sqlite_classes` migration
 * before any gateway routing or quota ledger traffic routes through it.
 */
export class AiQuotaLedger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
  }

  async status() {
    const row = this.ctx.storage.sql.exec('SELECT 1 AS ok').one();
    return {
      ready: true,
      mode: 'floor',
      sqliteOk: row?.ok === 1,
    };
  }
}
